import { isPhaserSceneReference, resolvePhaserBinding } from "./phaser-import.mjs";

function isPhaserGameConstruction(context, node) {
  if (node.type !== "NewExpression") return false;
  const { callee } = node;
  if (
    callee.type === "MemberExpression" &&
    callee.object.type === "Identifier" &&
    callee.property.type === "Identifier" &&
    callee.property.name === "Game"
  ) {
    return resolvePhaserBinding(context, callee.object)?.kind === "default";
  }
  if (callee.type === "Identifier") {
    const binding = resolvePhaserBinding(context, callee);
    return binding?.kind === "named" && binding.imported === "Game";
  }
  return false;
}

// Only scene.add(key, sceneDefinition, ...) takes a scene definition as an argument;
// start/switch/run/launch take a scene key plus an arbitrary init-data payload.
function isSceneManagerAddCall(node) {
  return (
    node.type === "CallExpression" &&
    node.callee.type === "MemberExpression" &&
    node.callee.object.type === "MemberExpression" &&
    node.callee.object.property.type === "Identifier" &&
    node.callee.object.property.name === "scene" &&
    node.callee.property.type === "Identifier" &&
    node.callee.property.name === "add"
  );
}

function isPhaserScenePrototypeCall(context, node) {
  return (
    node.type === "CallExpression" &&
    node.callee.type === "MemberExpression" &&
    node.callee.property.type === "Identifier" &&
    node.callee.property.name === "call" &&
    isPhaserSceneReference(context, node.callee.object)
  );
}

function isPhaserScenePrototypeMember(context, node) {
  return (
    node.type === "MemberExpression" &&
    node.property.type === "Identifier" &&
    node.property.name === "prototype" &&
    isPhaserSceneReference(context, node.object)
  );
}

function isObjectCreateFromPhaserScenePrototype(context, node) {
  if (isPhaserScenePrototypeMember(context, node)) return true;
  return (
    node.type === "CallExpression" &&
    node.callee.type === "MemberExpression" &&
    node.callee.object.type === "Identifier" &&
    node.callee.object.name === "Object" &&
    node.callee.property.type === "Identifier" &&
    node.callee.property.name === "create" &&
    node.arguments.length > 0 &&
    isPhaserScenePrototypeMember(context, node.arguments[0])
  );
}

// If node is an identifier with exactly one write, resolved to that write's initializer,
// so `const scene = { create() {} }; new Phaser.Game({ scene })` is caught like the inline form.
function resolveIdentifierInit(context, node) {
  if (!node || node.type !== "Identifier") return node;
  let scope = context.sourceCode.getScope(node);
  let variable;
  while (scope && !variable) {
    variable = scope.variables.find((candidate) => candidate.name === node.name);
    scope = scope.upper;
  }
  if (!variable) return node;
  if (variable.references.filter((reference) => reference.isWrite()).length !== 1) return node;
  const declarator = variable.defs.find((def) => def.type === "Variable")?.node;
  return declarator?.type === "VariableDeclarator" && declarator.init ? declarator.init : node;
}

function sceneConfigObjectKey(node) {
  if (node.type !== "ObjectExpression") return null;
  const keys = node.properties
    .filter((property) => property.type === "Property" && property.key.type === "Identifier")
    .map((property) => property.key.name);
  return ["create", "preload", "update"].find((key) => keys.includes(key)) ?? null;
}

export default {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow registering Phaser scenes with a plain config object or the ES5 prototype pattern; use a class extending Phaser.Scene instead.",
    },
    schema: [],
    messages: {
      configObject: "Register scenes with a class extending Phaser.Scene, not a plain config object with {{key}}().",
      prototypePattern:
        "Register scenes with a class extending Phaser.Scene (`class X extends Phaser.Scene`), not the Phaser.Scene prototype pattern.",
    },
  },
  create(context) {
    return {
      NewExpression(node) {
        if (!isPhaserGameConstruction(context, node)) return;
        const [config] = node.arguments;
        if (!config || config.type !== "ObjectExpression") return;
        const sceneProperty = config.properties.find(
          (property) =>
            property.type === "Property" && property.key.type === "Identifier" && property.key.name === "scene",
        );
        if (!sceneProperty) return;
        const resolvedSceneValue = resolveIdentifierInit(context, sceneProperty.value);
        const values =
          resolvedSceneValue.type === "ArrayExpression" ? resolvedSceneValue.elements : [resolvedSceneValue];
        for (const value of values) {
          const key = value && sceneConfigObjectKey(resolveIdentifierInit(context, value));
          if (key) {
            context.report({ node: value, messageId: "configObject", data: { key } });
          }
        }
      },
      CallExpression(node) {
        if (isSceneManagerAddCall(node)) {
          for (const arg of node.arguments) {
            const key = sceneConfigObjectKey(resolveIdentifierInit(context, arg));
            if (key) {
              context.report({ node: arg, messageId: "configObject", data: { key } });
              break;
            }
          }
        }
        if (isPhaserScenePrototypeCall(context, node)) {
          context.report({ node, messageId: "prototypePattern" });
        }
      },
      AssignmentExpression(node) {
        if (
          node.left.type === "MemberExpression" &&
          node.left.property.type === "Identifier" &&
          node.left.property.name === "prototype" &&
          isObjectCreateFromPhaserScenePrototype(context, node.right)
        ) {
          context.report({ node, messageId: "prototypePattern" });
        }
      },
    };
  },
};
