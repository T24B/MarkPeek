const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const SIZE = 512;

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const smooth = (edge0, edge1, x) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

function roundedRectSdf(x, y, cx, cy, half, r) {
  const qx = Math.abs(x - cx) - (half - r);
  const qy = Math.abs(y - cy) - (half - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

const cx = SIZE / 2;
const cy = SIZE / 2;

// eye (vesica) = intersection of two circles offset vertically
const eyeR = 182;
const eyeD = 87;
const c1y = cy - eyeD;
const c2y = cy + eyeD;
const pupilR = 64;
const glintR = 20;
const glintX = cx - 24;
const glintY = cy - 28;

const inset = 28;
const half = SIZE / 2 - inset;
const radius = 104;

const rgba = Buffer.alloc(SIZE * SIZE * 4);

for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    let r = 0, g = 0, b = 0, a = 0;

    const bgDist = roundedRectSdf(x + 0.5, y + 0.5, cx, cy, half, radius);
    const bgAlpha = 1 - smooth(-0.75, 0.75, bgDist);
    if (bgAlpha > 0) {
      const t = y / SIZE;
      // indigo gradient: #6366f1 -> #4338ca
      r = 99 + (67 - 99) * t;
      g = 102 + (56 - 102) * t;
      b = 241 + (202 - 241) * t;
      a = bgAlpha;

      // white eye
      const lensD = Math.max(Math.hypot(x + 0.5 - cx, y + 0.5 - c1y) - eyeR, Math.hypot(x + 0.5 - cx, y + 0.5 - c2y) - eyeR);
      const eyeAlpha = 1 - smooth(-0.75, 0.75, lensD);
      if (eyeAlpha > 0) {
        r = r + (255 - r) * eyeAlpha;
        g = g + (255 - g) * eyeAlpha;
        b = b + (255 - b) * eyeAlpha;
      }

      // dark pupil
      const pupilD = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - pupilR;
      const pupilAlpha = 1 - smooth(-0.75, 0.75, pupilD);
      if (pupilAlpha > 0) {
        r = r + (30 - r) * pupilAlpha;
        g = g + (27 - g) * pupilAlpha;
        b = b + (75 - b) * pupilAlpha;
      }

      // white glint
      const glintD = Math.hypot(x + 0.5 - glintX, y + 0.5 - glintY) - glintR;
      const glintAlpha = 1 - smooth(-0.75, 0.75, glintD);
      if (glintAlpha > 0) {
        r = r + (255 - r) * glintAlpha;
        g = g + (255 - g) * glintAlpha;
        b = b + (255 - b) * glintAlpha;
      }
    }

    const i = (y * SIZE + x) * 4;
    rgba[i] = Math.round(clamp(r, 0, 255));
    rgba[i + 1] = Math.round(clamp(g, 0, 255));
    rgba[i + 2] = Math.round(clamp(b, 0, 255));
    rgba[i + 3] = Math.round(clamp(a * 255, 0, 255));
  }
}

const outDir = path.resolve(__dirname, '..', 'build');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'icon.png');
fs.writeFileSync(outFile, encodePng(SIZE, SIZE, rgba));
console.log('icon written ->', outFile);
