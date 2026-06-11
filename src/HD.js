"use strict";

// HD mode: renders the game at 4x canvas resolution using xBR-upscaled
// texture atlases (assets/gfx-hd, generated via `npm run build:hd`).
//
// The HD atlases are 4x the pixel size but are loaded with the ORIGINAL
// atlas JSONs (logical pixel coordinates). After load, each base texture's
// width/height is overridden to the logical size, so normalized UVs map the
// logical frames onto the 4x image. All game logic, crop rects and bounds
// remain in original 320x200-space coordinates.
//
// URL params: ?hd=0 disables HD textures, ?fx=0 disables lighting effects.

PrinceJS.HD = {
  factor: 1,
  requestedFactor: 4,
  enabled: false,

  ATLAS_KEYS: [
    "kid",
    "princess",
    "vizier",
    "mouse",
    "guard-1",
    "guard-2",
    "guard-3",
    "guard-4",
    "guard-5",
    "guard-6",
    "guard-7",
    "fatguard",
    "jaffar",
    "skeleton",
    "shadow",
    "dungeon",
    "palace",
    "general",
    "sword",
    "title",
    "cutscene"
  ],

  init: function () {
    let query = new URLSearchParams(window.location.search);
    let hd = query.get("hd");
    this.enabled = hd !== "0" && hd !== "false";
    this.factor = this.enabled ? this.requestedFactor : 1;

    let fx = query.get("fx");
    PrinceJS.effects = fx !== "0" && fx !== "false";

    PrinceJS.SetScaleFactor(this.enabled ? 4 : 2);
  },

  // HD requires WebGL (the canvas renderer reads frame rects in real texture
  // pixels) and a GPU texture size large enough for the 4x atlases.
  verifySupport: function (game) {
    if (!this.enabled) {
      return;
    }
    let supported = game.renderType === Phaser.WEBGL;
    if (supported) {
      let gl = game.renderer.gl;
      let maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      supported = maxTextureSize >= 2048 * this.requestedFactor;
    }
    if (!supported) {
      this.enabled = false;
      this.factor = 1;
    }
  },

  assetPath: function () {
    return this.enabled ? "assets/gfx-hd/" : "assets/gfx/";
  },

  applyTextureScale: function (game) {
    if (!this.enabled) {
      return;
    }
    this.ATLAS_KEYS.forEach((key) => {
      let base = game.cache.getBaseTexture(key);
      if (base && base.source) {
        base.width = (base.source.naturalWidth || base.source.width) / this.factor;
        base.height = (base.source.naturalHeight || base.source.height) / this.factor;
      }
    });
  }
};
