import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import * as esbuild from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const distDir = resolve(__dirname, "dist");
const iconsDir = resolve(distDir, "icons");

// --- Valid PNG generator (zero external dependencies, crisp branded Demo Twin icon) ---

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBytes, data, crc]);
}

function generateIconPng(size) {
  // RGBA pixel buffer with 1 filter byte per scanline
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  const half = size / 2;
  const radius = size * 0.44;
  const ringOuter = size * 0.31;
  const ringInner = size * 0.19;

  for (let y = 0; y < size; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter type: None
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      const dx = x + 0.5 - half;
      const dy = y + 0.5 - half;

      // Rounded-square SDF for badge background
      const boxHalf = radius * 0.78;
      const cornerR = radius * 0.32;
      const qx = Math.abs(dx) - (boxHalf - cornerR);
      const qy = Math.abs(dy) - (boxHalf - cornerR);
      const outsideDist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - cornerR;

      if (outsideDist > 1.0) {
        // Transparent outside badge
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      const alpha = outsideDist > 0 ? Math.max(0, Math.min(255, Math.round((1 - outsideDist) * 255))) : 255;

      // Deep slate-indigo gradient background
      const gradT = (x + y) / (2 * size);
      let r = Math.round(15 + gradT * 24);
      let g = Math.round(23 + gradT * 26);
      let b = Math.round(58 + gradT * 62);

      // Glowing spotlight ring
      const dist = Math.hypot(dx, dy);
      if (dist <= ringOuter && dist >= ringInner) {
        r = 56;
        g = 189;
        b = 248;
      } else if (dist < ringInner * 0.55) {
        // Inner twin spark dot
        r = 224;
        g = 242;
        b = 254;
      } else if (Math.abs(dist - ringOuter) < size * 0.06) {
        // Soft cyan outer halo
        r = Math.min(255, r + 24);
        g = Math.min(255, g + 78);
        b = Math.min(255, b + 110);
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = alpha;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idat = deflateSync(raw, { level: 9 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

async function build() {
  mkdirSync(distDir, { recursive: true });
  mkdirSync(iconsDir, { recursive: true });

  const common = {
    bundle: true,
    platform: "browser",
    target: "chrome120",
    sourcemap: true,
    logLevel: "info",
  };

  await Promise.all([
    // MV3 Service Worker (declared with "type": "module" in manifest.json)
    esbuild.build({
      ...common,
      format: "esm",
      entryPoints: [resolve(__dirname, "src/background.ts")],
      outfile: resolve(distDir, "background.js"),
    }),
    // Content Script (must be classic IIFE script for MV3 content_scripts)
    esbuild.build({
      ...common,
      format: "iife",
      entryPoints: [resolve(__dirname, "src/content.ts")],
      outfile: resolve(distDir, "content.js"),
    }),
    // Popup Script
    esbuild.build({
      ...common,
      format: "iife",
      entryPoints: [resolve(__dirname, "src/popup.ts")],
      outfile: resolve(distDir, "popup.js"),
    }),
  ]);

  // Copy static extension assets
  copyFileSync(resolve(__dirname, "manifest.json"), resolve(distDir, "manifest.json"));
  copyFileSync(resolve(__dirname, "popup.html"), resolve(distDir, "popup.html"));

  // Generate valid PNG icons
  for (const size of [16, 48, 128]) {
    writeFileSync(resolve(iconsDir, `icon${size}.png`), generateIconPng(size));
  }

  console.log("[demo-twin/extension] Built MV3 extension into dist/");
}

build().catch((err) => {
  console.error("[demo-twin/extension] Build failed:", err);
  process.exit(1);
});
