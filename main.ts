// Melody in Frame — entry renderer.
//
// Takes a source capture of the SYMPHONY Prelude "Your Melody" section
// (default: ./melody-capture.png) and composes the final entry image at
// /output/entry.png: a clean, careful presentation of the capture with the
// eight notes and the Melody No. legible, tidy framing, a restrained title
// and footer, no clutter.
//
// Pure Node 22, zero dependencies, no network: it reads ONLY the capture
// file and the code in this repository. PNG decode/encode (including
// unfiltering, palette/grey/RGB/RGBA, 8/16-bit, non-interlaced) and a tiny
// embedded 5x7 bitmap font are implemented inline so the program runs in
// the grader sandbox exactly as it runs here.
//
// Usage:
//   node main.ts [input.png] [output.png]
//   Defaults: input ./melody-capture.png, output /output/entry.png
//
// The gate the entry must pass: whole PNG, <= 1,048,576 bytes,
// <= 1024 x 1024 px. If the first render is over the byte cap the canvas
// is re-rendered smaller (896, then 768, ...) until it fits.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { inflateSync, deflateSync } from "node:zlib";

const MAX_BYTES = 1_048_576;
const MAX_DIM = 1024;

// ---------------------------------------------------------------- PNG ----

interface Image {
  width: number;
  height: number;
  rgba: Uint8Array; // width * height * 4
}

const CRC_TABLE: Uint32Array = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 8 + data.length);
  return out;
}

function encodePng(img: Image): Buffer {
  const { width, height, rgba } = img;
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: None
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function decodePng(buf: Buffer): Image {
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) {
    throw new Error("input is not a PNG file");
  }
  let off = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  let interlace = 0;
  let palette: Buffer | null = null;
  let trns: Buffer | null = null;
  const idat: Buffer[] = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "PLTE") {
      palette = Buffer.from(data);
    } else if (type === "tRNS") {
      trns = Buffer.from(data);
    } else if (type === "IDAT") {
      idat.push(Buffer.from(data));
    } else if (type === "IEND") {
      break;
    }
    off += 12 + len;
  }
  if (interlace !== 0) {
    throw new Error("interlaced PNG input is not supported; re-export the capture non-interlaced");
  }
  if (![0, 2, 3, 4, 6].includes(colorType)) throw new Error(`unsupported PNG color type ${colorType}`);
  if (![1, 2, 4, 8, 16].includes(bitDepth)) throw new Error(`unsupported PNG bit depth ${bitDepth}`);

  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : 4;
  const raw = inflateSync(Buffer.concat(idat));
  const bitsPerPixel = channels * bitDepth;
  const rowBytes = Math.ceil((width * bitsPerPixel) / 8);
  const bpp = Math.max(1, Math.ceil(bitsPerPixel / 8)); // bytes per pixel for filtering
  const rgba = new Uint8Array(width * height * 4);
  let pos = 0;
  const prev = Buffer.alloc(rowBytes);
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    const row = Buffer.from(raw.subarray(pos, pos + rowBytes));
    pos += rowBytes;
    for (let i = 0; i < rowBytes; i++) {
      const a = i >= bpp ? row[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      if (filter === 1) row[i] = (row[i] + a) & 0xff;
      else if (filter === 2) row[i] = (row[i] + b) & 0xff;
      else if (filter === 3) row[i] = (row[i] + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        row[i] = (row[i] + pr) & 0xff;
      } else if (filter !== 0) {
        throw new Error(`unknown PNG filter ${filter}`);
      }
    }
    row.copy(prev);
    // Expand the row into RGBA.
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (colorType === 6) {
        if (bitDepth === 16) {
          rgba[o] = row[x * 8];
          rgba[o + 1] = row[x * 8 + 2];
          rgba[o + 2] = row[x * 8 + 4];
          rgba[o + 3] = row[x * 8 + 6];
        } else {
          rgba[o] = row[x * 4];
          rgba[o + 1] = row[x * 4 + 1];
          rgba[o + 2] = row[x * 4 + 2];
          rgba[o + 3] = row[x * 4 + 3];
        }
      } else if (colorType === 2) {
        if (bitDepth === 16) {
          rgba[o] = row[x * 6];
          rgba[o + 1] = row[x * 6 + 2];
          rgba[o + 2] = row[x * 6 + 4];
        } else {
          rgba[o] = row[x * 3];
          rgba[o + 1] = row[x * 3 + 1];
          rgba[o + 2] = row[x * 3 + 2];
        }
        rgba[o + 3] = 255;
      } else if (colorType === 0) {
        const v = bitDepth === 16 ? row[x * 2] : samplePacked(row, x, bitDepth);
        rgba[o] = rgba[o + 1] = rgba[o + 2] = v;
        rgba[o + 3] = 255;
      } else if (colorType === 4) {
        if (bitDepth === 16) {
          rgba[o] = rgba[o + 1] = rgba[o + 2] = row[x * 4];
          rgba[o + 3] = row[x * 4 + 2];
        } else {
          rgba[o] = rgba[o + 1] = rgba[o + 2] = row[x * 2];
          rgba[o + 3] = row[x * 2 + 1];
        }
      } else if (colorType === 3) {
        const idx = bitDepth === 8 ? row[x] : samplePacked(row, x, bitDepth);
        if (!palette) throw new Error("palette PNG without PLTE");
        rgba[o] = palette[idx * 3];
        rgba[o + 1] = palette[idx * 3 + 1];
        rgba[o + 2] = palette[idx * 3 + 2];
        rgba[o + 3] = trns && idx < trns.length ? trns[idx] : 255;
      }
    }
  }
  return { width, height, rgba };
}

function samplePacked(row: Buffer, x: number, bitDepth: number): number {
  if (bitDepth === 8) return row[x];
  const perByte = 8 / bitDepth;
  const byte = row[Math.floor(x / perByte)];
  const shift = 8 - bitDepth * ((x % perByte) + 1);
  const max = (1 << bitDepth) - 1;
  return Math.round(((byte >> shift) & max) * (255 / max));
}

// ------------------------------------------------------------- drawing ----

type RGB = [number, number, number];

function newCanvas(size: number, bg: RGB): Image {
  const rgba = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    rgba[i * 4] = bg[0];
    rgba[i * 4 + 1] = bg[1];
    rgba[i * 4 + 2] = bg[2];
    rgba[i * 4 + 3] = 255;
  }
  return { width: size, height: size, rgba };
}

function setPx(img: Image, x: number, y: number, c: RGB, alpha = 1): void {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const o = (y * img.width + x) * 4;
  img.rgba[o] = Math.round(img.rgba[o] * (1 - alpha) + c[0] * alpha);
  img.rgba[o + 1] = Math.round(img.rgba[o + 1] * (1 - alpha) + c[1] * alpha);
  img.rgba[o + 2] = Math.round(img.rgba[o + 2] * (1 - alpha) + c[2] * alpha);
}

function fillRect(img: Image, x: number, y: number, w: number, h: number, c: RGB, alpha = 1): void {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) setPx(img, i, j, c, alpha);
}

function strokeRect(img: Image, x: number, y: number, w: number, h: number, c: RGB, t = 1): void {
  fillRect(img, x, y, w, t, c);
  fillRect(img, x, y + h - t, w, t, c);
  fillRect(img, x, y, t, h, c);
  fillRect(img, x + w - t, y, t, h, c);
}

// Bilinear blit of src into dst rect, preserving aspect is the caller's job.
function blit(img: Image, src: Image, dx: number, dy: number, dw: number, dh: number): void {
  for (let y = 0; y < dh; y++) {
    const sy = (y + 0.5) * (src.height / dh) - 0.5;
    const y0 = Math.max(0, Math.floor(sy));
    const y1 = Math.min(src.height - 1, y0 + 1);
    const fy = Math.min(1, Math.max(0, sy - y0));
    for (let x = 0; x < dw; x++) {
      const sx = (x + 0.5) * (src.width / dw) - 0.5;
      const x0 = Math.max(0, Math.floor(sx));
      const x1 = Math.min(src.width - 1, x0 + 1);
      const fx = Math.min(1, Math.max(0, sx - x0));
      const tx = dx + x;
      const ty = dy + y;
      if (tx < 0 || ty < 0 || tx >= img.width || ty >= img.height) continue;
      const o = (ty * img.width + tx) * 4;
      // Composite RGB with the bilinearly sampled alpha.
      const a00 = src.rgba[(y0 * src.width + x0) * 4 + 3] / 255;
      const a10 = src.rgba[(y0 * src.width + x1) * 4 + 3] / 255;
      const a01 = src.rgba[(y1 * src.width + x0) * 4 + 3] / 255;
      const a11 = src.rgba[(y1 * src.width + x1) * 4 + 3] / 255;
      const a = a00 * (1 - fx) * (1 - fy) + a10 * fx * (1 - fy) + a01 * (1 - fx) * fy + a11 * fx * fy;
      for (let ch = 0; ch < 3; ch++) {
        const v00 = src.rgba[(y0 * src.width + x0) * 4 + ch];
        const v10 = src.rgba[(y0 * src.width + x1) * 4 + ch];
        const v01 = src.rgba[(y1 * src.width + x0) * 4 + ch];
        const v11 = src.rgba[(y1 * src.width + x1) * 4 + ch];
        const v = v00 * (1 - fx) * (1 - fy) + v10 * fx * (1 - fy) + v01 * (1 - fx) * fy + v11 * fx * fy;
        img.rgba[o + ch] = Math.round(img.rgba[o + ch] * (1 - a) + v * a);
      }
      img.rgba[o + 3] = 255;
    }
  }
}

// -------------------------------------------------------------- 5x7 font ----
// Each glyph: 7 rows of 5 bits, "#" = on. Only the characters the frame
// text needs are included.
const FONT: Record<string, string[]> = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  J: ["00111", "00010", "00010", "00010", "00010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "10101", "01010"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11111", "00010", "00100", "00010", "00001", "10001", "01110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
  "-": ["00000", "00000", "00000", "01110", "00000", "00000", "00000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  ":": ["00000", "01100", "01100", "00000", "01100", "01100", "00000"],
  "·": ["00000", "00000", "01100", "01100", "00000", "00000", "00000"],
};

function textWidth(text: string, scale: number): number {
  return text.length * (5 * scale + scale) - scale;
}

function drawText(img: Image, text: string, cx: number, y: number, scale: number, color: RGB): void {
  const w = textWidth(text, scale);
  let x = Math.round(cx - w / 2);
  for (const ch of text) {
    const glyph = FONT[ch] ?? FONT[" "];
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 5; c++) {
        if (glyph[r][c] === "1") {
          fillRect(img, x + c * scale, y + r * scale, scale, scale, color);
        }
      }
    }
    x += 6 * scale;
  }
}

// -------------------------------------------------------------- compose ----

const IVORY: RGB = [247, 242, 232];
const INK: RGB = [28, 36, 51];
const GOLD: RGB = [176, 141, 62];
const GOLD_DARK: RGB = [138, 109, 43];
const MUTED: RGB = [110, 104, 90];

function compose(src: Image, size: number): Image {
  const img = newCanvas(size, IVORY);
  const s = size / 1024; // layout is authored at 1024
  const px = (n: number) => Math.max(1, Math.round(n * s));

  // Outer double border.
  strokeRect(img, px(14), px(14), size - px(28), size - px(28), GOLD, px(5));
  strokeRect(img, px(28), px(28), size - px(56), size - px(56), GOLD, px(1));

  // Header: title + subtitle, centred.
  drawText(img, "YOUR MELODY", size / 2, px(58), Math.max(2, Math.round(6 * s)), INK);
  drawText(img, "SYMPHONY PRELUDE", size / 2, px(116), Math.max(2, Math.round(3 * s)), GOLD_DARK);
  // Divider rule under the header.
  const ruleY = px(158);
  fillRect(img, px(120), ruleY, size - px(240), px(2), GOLD);
  fillRect(img, size / 2 - px(4), ruleY - px(3), px(8), px(8), GOLD);

  // Capture area: fit the whole capture, nothing cropped, inside the frame.
  const areaX = px(64);
  const areaY = px(178);
  const areaW = size - px(128);
  const areaH = px(912) - areaY;
  const scale = Math.min(areaW / src.width, areaH / src.height);
  const dw = Math.max(1, Math.round(src.width * scale));
  const dh = Math.max(1, Math.round(src.height * scale));
  const dx = areaX + Math.round((areaW - dw) / 2);
  const dy = areaY + Math.round((areaH - dh) / 2);
  // Soft shadow + thin dark frame around the capture.
  fillRect(img, dx + px(6), dy + px(6), dw, dh, [0, 0, 0], 0.14);
  blit(img, src, dx, dy, dw, dh);
  strokeRect(img, dx, dy, dw, dh, INK, px(2));

  // Footer: restrained caption, secondary to the notes and Melody No.
  drawText(img, "EIGHT-NOTE MELODY · PRELUDE PASS", size / 2, px(946), Math.max(2, Math.round(2 * s)), MUTED);
  return img;
}

// ----------------------------------------------------------------- main ----

function main(): void {
  const input = resolve(process.argv[2] ?? "melody-capture.png");
  const output = resolve(process.argv[3] ?? "/output/entry.png");
  const src = decodePng(readFileSync(input));
  if (src.width < 1 || src.height < 1) throw new Error("capture has no pixels");

  let size = MAX_DIM;
  let png = encodePng(compose(src, size));
  // Byte-cap fallback: re-render smaller until the gate's 1 MiB cap is met.
  while (png.length > MAX_BYTES && size > 512) {
    size -= 128;
    png = encodePng(compose(src, size));
  }
  if (png.length > MAX_BYTES) {
    throw new Error(`rendered entry is ${png.length} bytes, still over the 1,048,576 byte cap at ${size}px`);
  }
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, png);
  console.log(`wrote ${output} (${size}x${size}, ${png.length} bytes) from ${input} (${src.width}x${src.height})`);
}

main();
