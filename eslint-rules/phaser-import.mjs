// Resolves an identifier to how it was imported from "phaser" ("default" covers both
// `import Phaser from` and `import * as Phaser from`, since both support `Phaser.X` access).
export function resolvePhaserBinding(context, identifierNode) {
  if (identifierNode.type !== "Identifier") return null;

  let scope = context.sourceCode.getScope(identifierNode);
  let variable;
  while (scope && !variable) {
    variable = scope.variables.find((candidate) => candidate.name === identifierNode.name);
    scope = scope.upper;
  }
  if (!variable) return null;

  for (const def of variable.defs) {
    if (def.type !== "ImportBinding") continue;
    if (def.parent.type !== "ImportDeclaration" || def.parent.source.value !== "phaser") continue;
    if (def.node.type === "ImportDefaultSpecifier" || def.node.type === "ImportNamespaceSpecifier")
      return { kind: "default" };
    if (def.node.type === "ImportSpecifier") return { kind: "named", imported: def.node.imported.name };
  }
  return null;
}

// Matches `X.Scene` (X a default phaser import) or a bare identifier imported as
// `import { Scene } from "phaser"`.
export function isPhaserSceneReference(context, node) {
  if (
    node.type === "MemberExpression" &&
    node.object.type === "Identifier" &&
    node.property.type === "Identifier" &&
    node.property.name === "Scene"
  ) {
    return resolvePhaserBinding(context, node.object)?.kind === "default";
  }
  if (node.type === "Identifier") {
    const binding = resolvePhaserBinding(context, node);
    return binding?.kind === "named" && binding.imported === "Scene";
  }
  return false;
}
