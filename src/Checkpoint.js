"use strict";

PrinceJS.Checkpoint = {
  data: null,
  restoreRequested: false,
  capturePending: false,

  SAFE_ACTIONS: ["stand", "running", "runstop", "walk", "turn"],

  LEVEL_FLAGS: [
    "exitDoorOpen",
    "mirrorDetected",
    "shadowOutOfMirror",
    "shadowDetected",
    "shadowMerge",
    "leapOfFaith",
    "leapOfFaithSetup",
    "waitForMouse",
    "waitedForMouse",
    "triggerOpenExitDoor"
  ],

  clear: function () {
    this.data = null;
    this.restoreRequested = false;
    this.capturePending = false;
  },

  requestRestore: function () {
    this.restoreRequested = !!this.data;
  },

  isRestorePending: function (levelNumber) {
    return this.restoreRequested && !!this.data && this.data.level === levelNumber;
  },

  schedule: function () {
    this.capturePending = true;
  },

  captureIfPending: function (state) {
    if (!this.capturePending) {
      return;
    }
    let kid = state.kid;
    if (!kid || !kid.alive || !this.SAFE_ACTIONS.includes(kid.action)) {
      return;
    }
    if (kid.distanceToFloor() !== 0) {
      return;
    }
    let tile = state.level.getTileAt(kid.charBlockX, kid.charBlockY, kid.room);
    if (!tile.isSafeWalkable()) {
      return;
    }
    this.capturePending = false;
    this.capture(state);
  },

  capture: function (state) {
    let kid = state.kid;
    let level = state.level;
    this.data = {
      level: level.number,
      kid: {
        room: kid.room,
        charX: kid.charX,
        charY: kid.charY,
        charFace: kid.charFace,
        health: kid.health,
        maxHealth: kid.maxHealth,
        hasSword: kid.hasSword
      },
      enemies: state.enemies.map((enemy) => ({
        room: enemy.room,
        charX: enemy.charX,
        charY: enemy.charY,
        charFace: enemy.charFace,
        health: enemy.health,
        alive: enemy.alive,
        active: enemy.active,
        visible: enemy.visible,
        sneakUp: enemy.sneakUp
      })),
      levelFlags: this.captureLevelFlags(level),
      visitedRooms: Object.assign({}, state.visitedRooms),
      tiles: this.captureTiles(level)
    };
  },

  captureLevelFlags: function (level) {
    let flags = {};
    this.LEVEL_FLAGS.forEach((flag) => {
      if (level[flag] !== undefined) {
        flags[flag] = level[flag];
      }
    });
    return flags;
  },

  captureTiles: function (level) {
    let tiles = [];
    Object.keys(level.rooms).forEach((room) => {
      let roomTiles = level.rooms[room].tiles;
      for (let idx = 0; idx < 30; idx++) {
        let tile = roomTiles[idx];
        if (!tile || tile.element === undefined) {
          continue;
        }
        let entry = { room: Number(room), idx: idx };
        if (tile instanceof PrinceJS.Tile.Gate) {
          entry.kind = "gate";
          entry.state = tile.state;
          entry.step = tile.step;
          entry.posY = tile.posY;
          entry.closedFast = tile.closedFast;
        } else if (tile instanceof PrinceJS.Tile.ExitDoor) {
          entry.kind = "exitDoor";
          entry.open = tile.state !== PrinceJS.Tile.ExitDoor.STATE_CLOSED;
        } else {
          entry.kind = "base";
          entry.element = tile.element;
          entry.debris = !!tile.debris;
        }
        tiles.push(entry);
      }
    });
    return tiles;
  },

  // Returns true if a checkpoint was applied to the freshly built level.
  restore: function (state) {
    if (!this.restoreRequested) {
      return false;
    }
    this.restoreRequested = false;
    this.capturePending = false;
    let data = this.data;
    if (!data || data.level !== state.level.number) {
      return false;
    }

    // Suppress sounds triggered by replaying world mutations (debris, doors, ...)
    let soundPlay = state.game.sound.play;
    state.game.sound.play = function () {};
    try {
      this.restoreTiles(state, data);
      this.restoreLevelFlags(state.level, data);
      this.restoreEnemies(state, data);
      this.restoreKid(state, data);
    } finally {
      state.game.sound.play = soundPlay;
    }

    state.currentRoom = data.kid.room;
    state.visitedRooms = Object.assign({}, data.visitedRooms);
    return true;
  },

  restoreLevelFlags: function (level, data) {
    Object.keys(data.levelFlags).forEach((flag) => {
      level[flag] = data.levelFlags[flag];
    });
  },

  restoreTiles: function (state, data) {
    let level = state.level;
    data.tiles.forEach((entry) => {
      let room = level.rooms[entry.room];
      let tile = room && room.tiles[entry.idx];
      if (!tile || tile.element === undefined) {
        return;
      }
      switch (entry.kind) {
        case "gate":
          if (tile instanceof PrinceJS.Tile.Gate) {
            this.restoreGate(tile, entry);
          }
          break;
        case "exitDoor":
          if (entry.open && tile instanceof PrinceJS.Tile.ExitDoor) {
            tile.open = true;
            tile.initCrop();
          }
          break;
        default:
          this.restoreBaseTile(level, tile, entry);
          break;
      }
    });
  },

  restoreBaseTile: function (level, tile, entry) {
    let x = entry.idx % 10;
    let y = Math.floor(entry.idx / 10);
    if (entry.element !== tile.element) {
      if (entry.element === PrinceJS.Level.TILE_SPACE && tile.element === PrinceJS.Level.TILE_LOOSE_BOARD) {
        this.dropLooseBoard(level, tile);
      } else if (
        tile.removeObject &&
        [PrinceJS.Level.TILE_POTION, PrinceJS.Level.TILE_SWORD, PrinceJS.Level.TILE_SKELETON].includes(tile.element)
      ) {
        level.removeObject(x, y, entry.room);
      }
    }
    if (entry.debris) {
      let current = level.rooms[entry.room].tiles[entry.idx];
      if (current && current.addDebris && !current.debris && current.element !== PrinceJS.Level.TILE_LOOSE_BOARD) {
        current.addDebris();
      }
    }
  },

  // Mimics Level.floorStartFall: replace the loose board with a space tile
  dropLooseBoard: function (level, tile) {
    let space = new PrinceJS.Tile.Base(level.game, PrinceJS.Level.TILE_SPACE, 0, tile.type);
    if (tile.type === PrinceJS.Level.TYPE_PALACE) {
      space.back.frameName = tile.key + "_0_1";
    }
    level.addTile(tile.roomX, tile.roomY, tile.room, space);
    let idx = level.trobs.indexOf(tile);
    if (idx > -1) {
      level.trobs.splice(idx, 1);
    }
    tile.destroy();
  },

  restoreGate: function (gate, entry) {
    // Sprites are freshly built, so full texture height = current height - current crop offset
    let fullHeightBack = gate.tileChildBack.height - gate.posY;
    let fullHeightFront = gate.tileChildFront.height - gate.posY;
    gate.state = entry.state;
    gate.step = entry.step;
    gate.closedFast = entry.closedFast;
    gate.posY = entry.posY;
    if (gate.posY < 0) {
      gate.tileChildBack.crop(
        new Phaser.Rectangle(0, -gate.posY, gate.tileChildBack.width, fullHeightBack + gate.posY)
      );
      gate.tileChildFront.crop(
        new Phaser.Rectangle(0, -gate.posY, gate.tileChildFront.width, fullHeightFront + gate.posY)
      );
    } else {
      gate.tileChildBack.crop(null);
      gate.tileChildFront.crop(null);
    }
  },

  restoreEnemies: function (state, data) {
    state.enemies.forEach((enemy, i) => {
      let snap = data.enemies[i];
      if (!snap) {
        return;
      }
      enemy.room = snap.room;
      enemy.charX = snap.charX;
      enemy.charY = snap.charY;
      if (enemy.charFace !== snap.charFace) {
        enemy.changeFace();
      }
      enemy.updateBase();
      enemy.updateBlockXY();
      enemy.health = snap.health;
      enemy.sneakUp = snap.sneakUp;
      if (!snap.alive) {
        enemy.alive = false;
        enemy.swordDrawn = false;
        enemy.setInactive();
        enemy.action = "dropdead";
        enemy.sword.visible = false;
        if (!snap.visible) {
          enemy.setInvisible();
        }
      } else {
        if (snap.visible) {
          enemy.setVisible();
        } else {
          enemy.setInvisible();
        }
        // Avoid setActive/setInactive for live actors: they trigger skeleton animations
        enemy.active = snap.active;
        if (enemy.charName === "skeleton" && !snap.active) {
          enemy.setInactive();
        }
      }
    });
  },

  restoreKid: function (state, data) {
    let kid = state.kid;
    let snap = data.kid;
    kid.room = snap.room;
    kid.charX = snap.charX;
    kid.charY = snap.charY;
    if (kid.charFace !== snap.charFace) {
      kid.changeFace();
    }
    kid.updateBase();
    kid.action = "stand";
    kid.updateBlockXY();
    kid.maxHealth = snap.maxHealth;
    kid.health = snap.health;
    kid.hasSword = snap.hasSword;
  }
};
