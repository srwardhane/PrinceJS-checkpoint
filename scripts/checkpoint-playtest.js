/* eslint-disable no-console */
"use strict";

// Headless playtest for the checkpoint respawn feature.
// Requires the dev server running (npm start) and Google Chrome installed.
// Run: node scripts/checkpoint-playtest.js

const puppeteer = require("puppeteer-core");

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const URL = "http://localhost:8080/?level=1";

function fail(message) {
  console.error("FAIL: " + message);
  process.exitCode = 1;
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: "new",
    args: ["--mute-audio", "--autoplay-policy=no-user-gesture-required", "--window-size=800,600"]
  });
  try {
    const page = await browser.newPage();
    page.on("pageerror", (e) => console.log("PAGE ERROR:", e.message));

    await page.goto(URL, { waitUntil: "load" });

    // Wait for the preloader to finish ("Press to Start"), then start the game directly
    await page.waitForFunction(
      () => {
        if (!(window.Phaser && Phaser.GAMES && Phaser.GAMES[0])) {
          return false;
        }
        const g = Phaser.GAMES[0];
        if (g.state.current !== "Preloader") {
          return false;
        }
        const s = g.state.getCurrentState();
        return s.text && s.text.text === "Press to Start";
      },
      { timeout: 60000 }
    );
    await page.evaluate(() => {
      PrinceJS.SKIP_TITLE = true;
      Phaser.GAMES[0].state.getCurrentState().start();
    });
    await page.waitForFunction(
      () => {
        const g = Phaser.GAMES[0];
        const s = g.state.getCurrentState();
        return g.state.current === "Game" && s.kid && s.level && s.enemies;
      },
      { timeout: 30000 }
    );
    await new Promise((r) => setTimeout(r, 2000));

    // Mutate the world (dead guard, raising gate, damaged kid in another room),
    // then trigger a checkpoint capture.
    const setup = await page.evaluate(() => {
      const s = Phaser.GAMES[0].state.getCurrentState();
      const kid = s.kid;

      const guard = s.enemies[0];
      if (guard) {
        guard.die();
      }

      let gate = null;
      Object.keys(s.level.rooms).forEach((r) => {
        s.level.rooms[r].tiles.forEach((t, i) => {
          if (!gate && t instanceof PrinceJS.Tile.Gate && t.state === PrinceJS.Tile.Gate.STATE_CLOSED) {
            t.raise();
            gate = { room: Number(r), idx: i };
          }
        });
      });

      // Teleport the kid to a safe floor tile in a linked room
      const links = s.level.rooms[kid.room].links;
      const targetRoom = [links.left, links.right, links.up, links.down].find((r) => r > 0);
      let spot = null;
      if (targetRoom) {
        for (let y = 0; y < 3 && !spot; y++) {
          for (let x = 1; x < 9 && !spot; x++) {
            const t = s.level.rooms[targetRoom].tiles[y * 10 + x];
            if (t && t.element === PrinceJS.Level.TILE_FLOOR) {
              spot = { x, y };
            }
          }
        }
      }
      if (spot) {
        kid.room = targetRoom;
        kid.charX = PrinceJS.Utils.convertBlockXtoX(spot.x);
        kid.charY = PrinceJS.Utils.convertBlockYtoY(spot.y);
        kid.updateBase();
        kid.action = "stand";
        kid.updateBlockXY();
        s.changeRoom(kid.room);
      } else {
        PrinceJS.Checkpoint.schedule();
      }

      kid.health = 2;

      return { guardKilled: !!guard, gate, teleported: !!spot, kidRoom: kid.room };
    });
    console.log("setup:", JSON.stringify(setup));

    await page.waitForFunction(() => PrinceJS.Checkpoint.data !== null, { timeout: 15000 });
    const snapshot = await page.evaluate(() => {
      const d = PrinceJS.Checkpoint.data;
      return { room: d.kid.room, charX: d.kid.charX, charY: d.kid.charY, health: d.kid.health };
    });
    console.log("checkpoint captured:", JSON.stringify(snapshot));
    if (snapshot.room !== setup.kidRoom) {
      fail(`checkpoint room ${snapshot.room} != kid room ${setup.kidRoom}`);
    }

    // Kill the kid and continue
    await page.evaluate(() => Phaser.GAMES[0].state.getCurrentState().kid.die());
    await page.waitForFunction(
      () => Phaser.GAMES[0].state.getCurrentState().pressButtonToContinueTimer > -1,
      { timeout: 15000 }
    );
    await page.evaluate(() => Phaser.GAMES[0].state.getCurrentState().buttonPressed());

    await page.waitForFunction(
      () => {
        const s = Phaser.GAMES[0].state.getCurrentState();
        return s.checkpointRestored === true && s.kid && s.kid.alive;
      },
      { timeout: 30000 }
    );
    await new Promise((r) => setTimeout(r, 1000));

    const result = await page.evaluate((gateInfo) => {
      const s = Phaser.GAMES[0].state.getCurrentState();
      const gate = gateInfo ? s.level.rooms[gateInfo.room].tiles[gateInfo.idx] : null;
      return {
        kidRoom: s.kid.room,
        kidHealth: s.kid.health,
        kidAlive: s.kid.alive,
        currentRoom: s.currentRoom,
        guardAlive: s.enemies[0] ? s.enemies[0].alive : null,
        gatePosY: gate ? gate.posY : null,
        gateState: gate ? gate.state : null
      };
    }, setup.gate);
    console.log("after respawn:", JSON.stringify(result));

    if (result.kidRoom !== snapshot.room) {
      fail(`respawn room ${result.kidRoom} != checkpoint room ${snapshot.room}`);
    }
    if (result.kidHealth !== snapshot.health) {
      fail(`respawn health ${result.kidHealth} != checkpoint health ${snapshot.health}`);
    }
    if (setup.guardKilled && result.guardAlive !== false) {
      fail("killed guard came back to life after respawn");
    }
    if (setup.gate && !(result.gatePosY < 0)) {
      fail(`raised gate was reset (posY=${result.gatePosY})`);
    }

    // Manual full level restart (Ctrl+A path) must clear the checkpoint
    await page.evaluate(() => Phaser.GAMES[0].state.getCurrentState().restartLevel(true));
    await new Promise((r) => setTimeout(r, 2000));
    const afterRestart = await page.evaluate(() => {
      const s = Phaser.GAMES[0].state.getCurrentState();
      return { checkpointData: PrinceJS.Checkpoint.data === null, restored: s.checkpointRestored };
    });
    console.log("after manual restart:", JSON.stringify(afterRestart));
    if (!afterRestart.checkpointData) {
      fail("manual level restart did not clear the checkpoint");
    }
    if (afterRestart.restored) {
      fail("manual level restart applied a checkpoint restore");
    }

    console.log(process.exitCode === 1 ? "PLAYTEST FAILED" : "PLAYTEST PASSED");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error("PLAYTEST ERROR:", e);
  process.exit(1);
});
