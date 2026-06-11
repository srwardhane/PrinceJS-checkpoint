"use strict";

PrinceJS.Tile.Torch = function (game, element, modifier, type) {
  PrinceJS.Tile.Base.call(this, game, element, modifier, type);

  this.tileChild = this.game.make.sprite(40, 18, "general");
  this.back.addChild(this.tileChild);

  this.step = this.game.rnd.between(0, 8);

  if (PrinceJS.effects !== false) {
    this.glow = this.game.make.sprite(44, 26, PrinceJS.Tile.Torch.glowTexture(this.game));
    this.glow.anchor.setTo(0.5, 0.5);
    this.glow.scale.setTo(0.5);
    this.glow.blendMode = Phaser.blendModes.ADD;
    this.glow.alpha = 0.3;
    this.back.addChild(this.glow);
  }
};

PrinceJS.Tile.Torch.frames = Phaser.Animation.generateFrameNames("fire_", 1, 9, "", 1);

// Shared radial-gradient glow texture, generated at 2x logical size so it
// stays smooth at high world scale; sprites display it at scale 0.5.
PrinceJS.Tile.Torch.glowTexture = function (game) {
  if (!PrinceJS.Tile.Torch._glowTexture) {
    let size = 160;
    let bmd = game.make.bitmapData(size, size);
    let ctx = bmd.context;
    let gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, "rgba(255, 180, 80, 0.85)");
    gradient.addColorStop(0.35, "rgba(255, 140, 50, 0.35)");
    gradient.addColorStop(0.7, "rgba(200, 90, 30, 0.1)");
    gradient.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
    PrinceJS.Tile.Torch._glowTexture = bmd;
  }
  return PrinceJS.Tile.Torch._glowTexture;
};

PrinceJS.Tile.Torch.prototype = Object.create(PrinceJS.Tile.Base.prototype);
PrinceJS.Tile.Torch.prototype.constructor = PrinceJS.Tile.Torch;

PrinceJS.Tile.Torch.prototype.update = function () {
  this.tileChild.frameName = PrinceJS.Tile.Torch.frames[this.step];
  this.step = (this.step + 1) % PrinceJS.Tile.Torch.frames.length;

  if (this.glow) {
    this.glow.alpha = 0.24 + this.game.rnd.frac() * 0.16;
    let flickerScale = 0.48 + this.game.rnd.frac() * 0.06;
    this.glow.scale.setTo(flickerScale);
  }
};
