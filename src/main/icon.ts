import { deflateSync } from 'node:zlib';
import { nativeImage } from 'electron';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePngRgba(size: number, pixels: Uint8Array): Buffer {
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
    raw[y * (stride + 1)] = 0; // filter none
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

function signedRoundRectDist(px: number, py: number, half: number, radius: number): number {
  const dx = Math.abs(px) - (half - radius);
  const dy = Math.abs(py) - (half - radius);
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return outside + inside - radius;
}

function renderLumenIconPng(size: number): Buffer {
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

      // Crisp cobalt-to-indigo squircle gradient so it pops clearly on both dark & light trays
      const t = (x + y) / (2 * size);
      let r = 37 + (99 - 37) * t;
      let g = 99 + (102 - 99) * t;
      let b = 235 + (241 - 235) * t;

      // Soft bright inner luminous dot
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

export function createTrayNativeImage(): Electron.NativeImage {
  const img = nativeImage.createEmpty();
  img.addRepresentation({
    scaleFactor: 1,
    width: 16,
    height: 16,
    buffer: renderLumenIconPng(16),
  });
  img.addRepresentation({
    scaleFactor: 2,
    width: 32,
    height: 32,
    buffer: renderLumenIconPng(32),
  });
  return img;
}

export function createWindowNativeImage(): Electron.NativeImage {
  return nativeImage.createFromBuffer(renderLumenIconPng(64));
}
