import { isPhaserSceneReference } from "./phaser-import.mjs";

const SCENE_FILE_PATH = /(^|[/\\])src[/\\](?:(?:templates|engine)[/\\]phaser[/\\])?scenes[/\\][^/\\]+\.scene\.ts$/;
const SCENE_FILE_NAME = /([^/\\]+)\.scene\.ts$/;

function firstStatementSuperCall(constructorBody) {
  const [first] = constructorBody;
  if (
    first &&
    first.type === "ExpressionStatement" &&
    first.expression.type === "CallExpression" &&
    first.expression.callee.type === "Super"
  ) {
    return first.expression;
  }
  return null;
}

export default {
  meta: {
    type: "problem",
    docs: {
      description:
        'Enforce that every file in src/scenes matches <scene-id>.scene.ts and default-exports a single class extending Phaser.Scene whose constructor calls super("<scene-id>").',
    },
    schema: [],
    messages: {
      missingSceneClass:
        "Scene file must default-export a class that extends Phaser.Scene (export default class ... extends Phaser.Scene).",
      notDefaultExport:
        "The scene class must be the file's default export (export default class ... extends Phaser.Scene).",
      multipleSceneClasses: "Only one class extending Phaser.Scene is allowed per scene file; found another one here.",
      missingConstructor: 'Scene class must define a constructor that calls super("{{expected}}").',
      missingSuperCall: 'Scene class constructor must call super("{{expected}}") as its first statement.',
      superCallNotLiteral: 'super() must be called with a string literal scene id, e.g. super("{{expected}}").',
      superCallMismatch: 'Scene id "{{actual}}" must match the file name: expected super("{{expected}}").',
    },
  },
  create(context) {
    const filename = context.filename ?? context.getFilename();
    if (!SCENE_FILE_PATH.test(filename)) return {};

    const nameMatch = SCENE_FILE_NAME.exec(filename);
    const expected = nameMatch[1];
    let sceneClassCount = 0;
    let sceneClass = null;
    let defaultExportedName = null;

    function checkSceneClass(node) {
      if (!node.superClass || !isPhaserSceneReference(context, node.superClass)) return;
      sceneClassCount += 1;
      sceneClass ??= node;
      if (sceneClassCount > 1) {
        context.report({ node, messageId: "multipleSceneClasses" });
        return;
      }

      const constructor = node.body.body.find(
        (member) => member.type === "MethodDefinition" && member.kind === "constructor",
      );
      if (!constructor) {
        context.report({ node, messageId: "missingConstructor", data: { expected } });
        return;
      }

      const superCall = firstStatementSuperCall(constructor.value.body.body);
      if (!superCall) {
        context.report({ node: constructor, messageId: "missingSuperCall", data: { expected } });
        return;
      }

      const [firstArg] = superCall.arguments;
      if (!firstArg || firstArg.type !== "Literal" || typeof firstArg.value !== "string") {
        context.report({ node: superCall, messageId: "superCallNotLiteral", data: { expected } });
        return;
      }

      if (firstArg.value !== expected) {
        context.report({
          node: firstArg,
          messageId: "superCallMismatch",
          data: { expected, actual: firstArg.value },
        });
      }
    }

    return {
      "Program:exit"(program) {
        if (!sceneClass) {
          context.report({ node: program, messageId: "missingSceneClass", data: { expected } });
          return;
        }
        const binding =
          sceneClass.type === "ClassDeclaration"
            ? (sceneClass.id?.name ?? null)
            : sceneClass.parent.type === "VariableDeclarator" && sceneClass.parent.id.type === "Identifier"
              ? sceneClass.parent.id.name
              : null;
        const defaultExported =
          sceneClass.parent.type === "ExportDefaultDeclaration" ||
          (binding !== null && binding === defaultExportedName);
        if (!defaultExported) context.report({ node: sceneClass, messageId: "notDefaultExport" });
      },
      ExportDefaultDeclaration(node) {
        if (node.declaration.type === "Identifier") defaultExportedName = node.declaration.name;
      },
      ClassDeclaration: checkSceneClass,
      ClassExpression: checkSceneClass,
    };
  },
};
