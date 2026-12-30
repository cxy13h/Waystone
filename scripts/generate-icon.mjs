import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePngRgba(size, pixels) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function signedRoundRectDist(px, py, half, radius) {
  const dx = Math.abs(px) - (half - radius);
  const dy = Math.abs(py) - (half - radius);
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return outside + inside - radius;
}

// Mirrors src/main/icon.ts so the .exe icon matches the tray & window icon
function renderIconPng(size) {
  const pixels = new Uint8Array(size * size * 4);
  const half = size * 0.44;
  const radius = size * 0.23;
  const cx = size / 2;
  const cy = size / 2;
  const orbR = size * 0.175;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5 - cx;
      const py = y + 0.5 - cy;
      const d = signedRoundRectDist(px, py, half, radius);
      const alphaBg = Math.max(0, Math.min(1, 0.5 - d));
      if (alphaBg <= 0) continue;

      const t = (x + y) / (2 * size);
      let r = 37 + (99 - 37) * t;
      let g = 99 + (102 - 99) * t;
      let b = 235 + (241 - 235) * t;

      const distOrb = Math.hypot(px, py);
      const orbAlpha = Math.max(0, Math.min(1, 0.5 - (distOrb - orbR)));
      r = r * (1 - orbAlpha) + 255 * orbAlpha;
      g = g * (1 - orbAlpha) + 255 * orbAlpha;
      b = b * (1 - orbAlpha) + 255 * orbAlpha;

      const idx = (y * size + x) * 4;
      pixels[idx] = Math.round(r);
      pixels[idx + 1] = Math.round(g);
      pixels[idx + 2] = Math.round(b);
      pixels[idx + 3] = Math.round(alphaBg * 255);
    }
  }
  return encodePngRgba(size, pixels);
}

function encodeIco(sizes) {
  const images = sizes.map((size) => ({ size, png: renderIconPng(size) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);

  const dirEntries = Buffer.alloc(16 * images.length);
  let offset = header.length + dirEntries.length;

  for (let i = 0; i < images.length; i++) {
    const { size, png } = images[i];
    const base = i * 16;
    dirEntries[base] = size >= 256 ? 0 : size;
    dirEntries[base + 1] = size >= 256 ? 0 : size;
    dirEntries[base + 2] = 0; // palette
    dirEntries[base + 3] = 0; // reserved
    dirEntries.writeUInt16LE(1, base + 4); // planes
    dirEntries.writeUInt16LE(32, base + 6); // bit count
    dirEntries.writeUInt32LE(png.length, base + 8);
    dirEntries.writeUInt32LE(offset, base + 12);
    offset += png.length;
  }

  return Buffer.concat([header, dirEntries, ...images.map((im) => im.png)]);
}

const outPath = resolve('build/icon.ico');
mkdirSync(dirname(outPath), { recursive: true });
const ico = encodeIco([16, 32, 48, 64, 128, 256]);
writeFileSync(outPath, ico);
console.log(`Generated ${outPath} (${ico.length} bytes)`);
