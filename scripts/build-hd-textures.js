/* eslint-disable no-console */
"use strict";

// Builds HD (4x) versions of all sprite atlases in assets/gfx using the xBR
// pixel-art upscaling algorithm. Each atlas frame is upscaled independently
// (upscaling the packed atlas as a whole would bleed colors between adjacent
// frames) and pasted at 4x coordinates into assets/gfx-hd/<name>.png.
//
// The atlas JSONs are NOT modified: at runtime the game loads the HD PNG with
// the original (logical-pixel) JSON and overrides baseTexture.width/height to
// the logical size, so UVs map onto the 4x image while all game logic remains
// in original coordinates.
//
// Run: npm run build:hd

const fs = require("fs");
const path = require("path");
const { PNG } = require("pngjs");

// xbr-js ships ESM only; resolved via dynamic import in main()
let xbr4x;

const FACTOR = 4;
const SRC_DIR = path.join(__dirname, "..", "assets", "gfx");
const OUT_DIR = path.join(__dirname, "..", "assets", "gfx-hd");

function readPNG(file) {
  return PNG.sync.read(fs.readFileSync(file));
}

function extractRegion(png, x, y, w, h) {
  const out = new Uint32Array(w * h);
  const src = new Uint32Array(png.data.buffer, png.data.byteOffset, png.width * png.height);
  for (let row = 0; row < h; row++) {
    const srcStart = (y + row) * png.width + x;
    out.set(src.subarray(srcStart, srcStart + w), row * w);
  }
  return out;
}

function pasteRegion(dst, dstWidth, pixels, x, y, w, h) {
  for (let row = 0; row < h; row++) {
    dst.set(pixels.subarray(row * w, (row + 1) * w), (y + row) * dstWidth + x);
  }
}

function buildAtlas(jsonFile) {
  const name = path.basename(jsonFile, ".json");
  const atlas = JSON.parse(fs.readFileSync(jsonFile, "utf8"));
  const pngFile = path.join(SRC_DIR, name + ".png");
  if (!fs.existsSync(pngFile)) {
    console.log(`skip ${name} (no PNG)`);
    return;
  }
  const src = readPNG(pngFile);
  const outWidth = src.width * FACTOR;
  const outHeight = src.height * FACTOR;
  const out = new PNG({ width: outWidth, height: outHeight });
  const dst = new Uint32Array(out.data.buffer, out.data.byteOffset, outWidth * outHeight);

  const frames = atlas.frames;
  let count = 0;
  Object.keys(frames).forEach((key) => {
    const f = frames[key].frame;
    if (!f.w || !f.h) {
      return;
    }
    const region = extractRegion(src, f.x, f.y, f.w, f.h);
    const scaled = xbr4x(region, f.w, f.h, { blendColors: true, scaleAlpha: true });
    pasteRegion(dst, outWidth, scaled, f.x * FACTOR, f.y * FACTOR, f.w * FACTOR, f.h * FACTOR);
    count++;
  });

  fs.writeFileSync(path.join(OUT_DIR, name + ".png"), PNG.sync.write(out));
  console.log(`${name}: ${count} frames -> ${outWidth}x${outHeight}`);
}

async function main() {
  xbr4x = (await import("xbr-js/src/index.js")).xbr4x;
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const jsons = fs
    .readdirSync(SRC_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => path.join(SRC_DIR, f));
  console.log(`Upscaling ${jsons.length} atlases ${FACTOR}x with xBR...`);
  const start = Date.now();
  jsons.forEach(buildAtlas);
  console.log(`Done in ${((Date.now() - start) / 1000).toFixed(1)}s`);
}

main();
