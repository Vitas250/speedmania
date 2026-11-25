import { resolvePhaserBinding } from "./phaser-import.mjs";

// `Phaser.Geom.Point` is the one removed namespace member worth naming; tsc's hint for it points to `POINT`.
const GEOM_POINT = { name: "Geom.Point", replacement: "Phaser.Math.Vector2" };

const MASK_FILTER =
  "a mask filter: obj.enableFilters().filters!.internal.addMask(shape), camera.filters.internal.addMask(shape), or Phaser.Actions.AddMaskShape";
const PIPELINES = "Pipelines were removed in Phaser 4; use setLighting(true) for Light2D, or filters for effects.";
const FX =
  "preFX and postFX were removed in Phaser 4; use obj.enableFilters().filters!.internal (or .external for screen-space), e.g. addGlow(); cameras use camera.filters directly; bloom and shine are Phaser.Actions.AddEffectBloom and AddEffectShine.";

// Phaser 3 methods and properties, on any object, that Phaser 4.2.1 lacks or only stubs.
const REMOVED_MEMBERS = new Map([
  [
    "setTintFill",
    "setTintFill does nothing in Phaser 4 (it only logs an error); use setTint(color).setTintMode(Phaser.TintModes.FILL), and clearTint() to restore.",
  ],
  ["tintFill", "tintFill was removed in Phaser 4; use setTintMode(Phaser.TintModes.FILL), and clearTint() to restore."],
  ["setMask", `setMask does nothing in Phaser 4's WebGL renderer; use ${MASK_FILTER}.`],
  [
    "createGeometryMask",
    `Geometry masks only work in Phaser 4's Canvas renderer; pass the Graphics to ${MASK_FILTER}.`,
  ],
  ["createBitmapMask", `Bitmap masks were removed in Phaser 4; use ${MASK_FILTER}.`],
  ["preFX", FX],
  ["postFX", FX],
  ["setPipeline", PIPELINES],
  ["setPostPipeline", PIPELINES],
  ["resetPipeline", PIPELINES],
  ["resetPostPipeline", PIPELINES],
  ["removePostPipeline", PIPELINES],
  ["getPostPipeline", PIPELINES],
  [
    "createEmitter",
    "createEmitter was removed in Phaser 3.60; this.add.particles(x, y, key, config) returns the emitter.",
  ],
]);

// Phaser 3's Structs.Set API on `group.children` and `world.bodies`/`staticBodies`, which are native Sets in Phaser 4.
const SET_RECEIVERS = new Set(["children", "bodies", "staticBodies"]);
const SET_MEMBERS = new Set(["iterate", "each", "entries", "getArray", "contains"]);
const SET_MESSAGE =
  "{{receiver}} is a native Set in Phaser 4, with no {{member}}; use group.getChildren() or for...of.";

// An unbound `Phaser` reference is Phaser's global namespace.
function isGlobalPhaser(context, identifier) {
  if (identifier.name !== "Phaser") return false;
  return context.sourceCode.scopeManager.globalScope.through.some((reference) => reference.identifier === identifier);
}

// Names the namespace a reference reaches: `Phaser.Geom` (default import) or `Geom` (named import).
function phaserNamespace(context, node) {
  if (node.type === "Identifier") {
    const binding = resolvePhaserBinding(context, node);
    return binding?.kind === "named" ? binding.imported : null;
  }
  const isMember = node.type === "MemberExpression" && !node.computed;
  if (!isMember && node.type !== "TSQualifiedName") return null;
  const [object, property] = isMember ? [node.object, node.property] : [node.left, node.right];
  if (object.type !== "Identifier" || property.type !== "Identifier") return null;
  const isPhaser = resolvePhaserBinding(context, object)?.kind === "default" || isGlobalPhaser(context, object);
  return isPhaser ? property.name : null;
}

// Phaser files import it, or use its global `Phaser` namespace for types.
function usesPhaser(sourceCode) {
  const imports = sourceCode.ast.body.some(
    (statement) => statement.type === "ImportDeclaration" && statement.source.value === "phaser",
  );
  return imports || sourceCode.scopeManager.globalScope.through.some(({ identifier }) => identifier.name === "Phaser");
}

function superclassName(node) {
  const superClass = node?.superClass;
  if (superClass?.type === "Identifier") return superClass.name;
  return superClass?.type === "MemberExpression" ? superClass.property.name : null;
}

// A scene's `this.children` is its DisplayList, whose `each` is still valid; a Group's is a native Set.
function isDisplayList(sourceCode, children) {
  const owner = children.object;
  if (owner.type === "ThisExpression") {
    const isClass = (node) => node.type === "ClassDeclaration" || node.type === "ClassExpression";
    const owningClass = sourceCode.getAncestors(children).findLast(isClass);
    return !/Group$/.test(superclassName(owningClass) ?? "");
  }
  const name = owner.type === "Identifier" ? owner.name : owner.property?.name;
  return name === "scene";
}

function setMisuse(sourceCode, node) {
  const member = node.property.name;
  const receiver = node.object;
  if (!SET_MEMBERS.has(member) || receiver.type !== "MemberExpression" || receiver.computed) return null;
  if (receiver.property.type !== "Identifier" || !SET_RECEIVERS.has(receiver.property.name)) return null;
  // Native Sets have entries(); only Phaser 3's entries array is gone.
  if (member === "entries" && node.parent.type === "CallExpression" && node.parent.callee === node) return null;
  if (member === "each" && receiver.property.name === "children" && isDisplayList(sourceCode, receiver)) return null;
  return { receiver: receiver.property.name, member };
}

export default {
  meta: {
    type: "problem",
    docs: { description: "Disallow Phaser 3 APIs that Phaser 4.2.1 removed or only stubs." },
    schema: [],
    messages: {
      removed: "Phaser 4 removed Phaser.{{name}}; use {{replacement}}.",
      member: "{{message}}",
      set: SET_MESSAGE,
    },
  },
  create(context) {
    const memberChecks = usesPhaser(context.sourceCode);
    function checkNamespace(node, object, member) {
      if (member === "Point" && phaserNamespace(context, object) === "Geom") {
        context.report({ node, messageId: "removed", data: GEOM_POINT });
      }
    }
    return {
      MemberExpression(node) {
        if (node.computed || node.property.type !== "Identifier") return;
        checkNamespace(node, node.object, node.property.name);
        if (!memberChecks) return;
        const message = REMOVED_MEMBERS.get(node.property.name);
        if (message) {
          context.report({ node: node.property, messageId: "member", data: { message } });
          return;
        }
        const misuse = setMisuse(context.sourceCode, node);
        if (misuse) context.report({ node: node.property, messageId: "set", data: misuse });
      },
      TSQualifiedName(node) {
        checkNamespace(node, node.left, node.right.name);
      },
      // `const { Point } = Phaser.Geom`
      VariableDeclarator(node) {
        if (node.id.type !== "ObjectPattern" || !node.init) return;
        for (const property of node.id.properties) {
          if (property.type === "Property" && !property.computed && property.key.type === "Identifier") {
            checkNamespace(property, node.init, property.key.name);
          }
        }
      },
    };
  },
};
