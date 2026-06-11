/* eslint-disable no-console */
"use strict";

// Headless playtest for HD mode: boots the game in HD (?hd=1) and SD (?hd=0),
// captures screenshots, and asserts that world-space metrics (kid size, gate
// bounds/crop) are identical in both modes, that HD textures and lighting are
// active, and that the checkpoint respawn flow still works in HD.
// Requires the dev server running (npm start) and Google Chrome installed.
// Run: node scripts/hd-playtest.js

const puppeteer = require("puppeteer-core");

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

let failed = false;
function fail(message) {
  console.error("FAIL: " + message);
  failed = true;
}

function assertEqual(label, a, b) {
  if (a !== b) {
    fail(`${label}: ${a} !== ${b}`);
  }
}

async function bootGame(browser, urlParams) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  page.on("pageerror", (e) => console.log("PAGE ERROR:", e.message));
  await page.goto("http://localhost:8080/?level=1&" + urlParams, { waitUntil: "load" });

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
  await new Promise((r) => setTimeout(r, 1500));
  return page;
}

function collectMetrics() {
  const s = Phaser.GAMES[0].state.getCurrentState();
  const kid = s.kid;

  let gate = null;
  let gateInfo = null;
  Object.keys(s.level.rooms).forEach((r) => {
    s.level.rooms[r].tiles.forEach((t, i) => {
      if (!gate && t instanceof PrinceJS.Tile.Gate) {
        gate = t;
        gateInfo = { room: Number(r), idx: i };
      }
    });
  });

  let torch = null;
  Object.keys(s.level.rooms).forEach((r) => {
    s.level.rooms[r].tiles.forEach((t) => {
      if (!torch && t instanceof PrinceJS.Tile.Torch) {
        torch = t;
      }
    });
  });

  return {
    scaleFactor: PrinceJS.SCALE_FACTOR,
    hdEnabled: PrinceJS.HD.enabled,
    canvasWidth: Phaser.GAMES[0].canvas.width,
    canvasHeight: Phaser.GAMES[0].canvas.height,
    kidWidth: kid.texture.frame.width,
    kidHeight: kid.texture.frame.height,
    kidBaseTextureWidth: kid.texture.baseTexture.width,
    kidSourceWidth: kid.texture.baseTexture.source.naturalWidth,
    gateInfo,
    gateBoundsHeight: gate ? gate.getBounds().height : null,
    gateBackHeight: gate ? gate.tileChildBack.height : null,
    torchHasGlow: torch ? !!torch.glow : null,
    hasVignette: !!s.vignette,
    renderType: Phaser.GAMES[0].renderType
  };
}

async function exerciseGate(page, gateInfo) {
  // Raise the gate, let it animate, then check crop stays in logical pixels
  return page.evaluate(async (info) => {
    const s = Phaser.GAMES[0].state.getCurrentState();
    const gate = s.level.rooms[info.room].tiles[info.idx];
    gate.raise();
    await new Promise((r) => setTimeout(r, 2000));
    return {
      posY: gate.posY,
      state: gate.state,
      cropHeight: gate.tileChildBack.texture.crop.height,
      visibleHeight: gate.tileChildBack.height
    };
  }, gateInfo);
}

async function checkpointFlow(page) {
  await page.evaluate(() => {
    const s = Phaser.GAMES[0].state.getCurrentState();
    const kid = s.kid;
    const links = s.level.rooms[kid.room].links;
    const targetRoom = [links.left, links.right, links.up, links.down].find((r) => r > 0);
    let spot = null;
    for (let y = 0; y < 3 && !spot; y++) {
      for (let x = 1; x < 9 && !spot; x++) {
        const t = s.level.rooms[targetRoom].tiles[y * 10 + x];
        if (t && t.element === PrinceJS.Level.TILE_FLOOR) {
          spot = { x, y };
        }
      }
    }
    kid.room = targetRoom;
    kid.charX = PrinceJS.Utils.convertBlockXtoX(spot.x);
    kid.charY = PrinceJS.Utils.convertBlockYtoY(spot.y);
    kid.updateBase();
    kid.action = "stand";
    kid.updateBlockXY();
    s.changeRoom(kid.room);
  });
  await page.waitForFunction(() => PrinceJS.Checkpoint.data !== null, { timeout: 15000 });
  const cpRoom = await page.evaluate(() => PrinceJS.Checkpoint.data.kid.room);

  await page.evaluate(() => Phaser.GAMES[0].state.getCurrentState().kid.die());
  await page.waitForFunction(() => Phaser.GAMES[0].state.getCurrentState().pressButtonToContinueTimer > -1, {
    timeout: 15000
  });
  await page.evaluate(() => Phaser.GAMES[0].state.getCurrentState().buttonPressed());
  await page.waitForFunction(
    () => {
      const s = Phaser.GAMES[0].state.getCurrentState();
      return s.checkpointRestored === true && s.kid && s.kid.alive;
    },
    { timeout: 30000 }
  );
  const respawnRoom = await page.evaluate(() => Phaser.GAMES[0].state.getCurrentState().kid.room);
  return { cpRoom, respawnRoom };
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: "new",
    args: ["--mute-audio", "--autoplay-policy=no-user-gesture-required", "--window-size=1450,950"]
  });
  try {
    // SD baseline
    const sdPage = await bootGame(browser, "hd=0");
    const sd = await sdPage.evaluate(collectMetrics);
    console.log("SD:", JSON.stringify(sd));
    await sdPage.screenshot({ path: "scripts/screenshot-sd.png" });

    // HD run
    const hdPage = await bootGame(browser, "hd=1");
    const hd = await hdPage.evaluate(collectMetrics);
    console.log("HD:", JSON.stringify(hd));
    await hdPage.screenshot({ path: "scripts/screenshot-hd.png" });

    // Mode assertions
    assertEqual("SD scaleFactor", sd.scaleFactor, 2);
    assertEqual("HD scaleFactor", hd.scaleFactor, 4);
    assertEqual("HD enabled", hd.hdEnabled, true);
    assertEqual("HD canvas width", hd.canvasWidth, 1280);
    assertEqual("HD canvas height", hd.canvasHeight, 800);
    if (hd.renderType !== 2) {
      // Phaser.WEBGL === 2
      fail(`HD requires WebGL renderer (renderType=${hd.renderType})`);
    }

    // HD texture actually loaded (source 4x, logical width overridden)
    if (hd.kidSourceWidth !== sd.kidSourceWidth * 4) {
      fail(`HD kid atlas not 4x: ${hd.kidSourceWidth} vs SD ${sd.kidSourceWidth}`);
    }
    assertEqual("kid baseTexture logical width", hd.kidBaseTextureWidth, sd.kidBaseTextureWidth);

    // World-space metrics identical (hitboxes/logic unchanged)
    assertEqual("kid frame width", hd.kidWidth, sd.kidWidth);
    assertEqual("kid frame height", hd.kidHeight, sd.kidHeight);
    assertEqual("gate bounds height", hd.gateBoundsHeight, sd.gateBoundsHeight);
    assertEqual("gate sprite height", hd.gateBackHeight, sd.gateBackHeight);

    // Lighting active in both modes (fx defaults on)
    assertEqual("torch glow", hd.torchHasGlow, true);
    assertEqual("vignette", hd.hasVignette, true);

    // Gate raise/crop in HD stays in logical pixels
    const gateResult = await exerciseGate(hdPage, hd.gateInfo);
    console.log("HD gate after raise:", JSON.stringify(gateResult));
    if (!(gateResult.posY < 0)) {
      fail(`gate did not raise (posY=${gateResult.posY})`);
    }
    if (gateResult.visibleHeight > sd.gateBackHeight) {
      fail(`gate crop exceeded logical size: ${gateResult.visibleHeight} > ${sd.gateBackHeight}`);
    }
    await hdPage.screenshot({ path: "scripts/screenshot-hd-gate.png" });

    // Checkpoint respawn still works in HD
    const cp = await checkpointFlow(hdPage);
    console.log("HD checkpoint:", JSON.stringify(cp));
    assertEqual("checkpoint respawn room", cp.respawnRoom, cp.cpRoom);

    console.log(failed ? "HD PLAYTEST FAILED" : "HD PLAYTEST PASSED");
    process.exitCode = failed ? 1 : 0;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error("PLAYTEST ERROR:", e);
  process.exit(1);
});
