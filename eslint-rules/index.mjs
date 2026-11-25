import sceneClassConvention from "./scene-class-convention.mjs";
import noSceneConfigObject from "./no-scene-config-object.mjs";
import noRemovedPhaserApis from "./no-removed-phaser-apis.mjs";

export const gameixPlugin = {
  meta: { name: "eslint-plugin-gameix-scenes" },
  rules: {
    "scene-class-convention": sceneClassConvention,
    "no-scene-config-object": noSceneConfigObject,
    "no-removed-phaser-apis": noRemovedPhaserApis,
  },
};
