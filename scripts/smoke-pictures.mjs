// Pictures for the browser smoke tests that train a head on a picture encoder, made here so the tests need no files of their own.
//
// There are two kinds, in a folder each as an ImageFolder has them: "marked", a mid-grey picture with a saturated red square near its top left corner, and "plain", the same grey
// with no square. The square is what tells them apart, and where it is is known, so a test of Explain by region can check the regions that moved the answer are the ones over the square.
import { deflateSync } from 'node:zlib';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = bytes => { let c = 0xffffffff; for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]); const length = Buffer.alloc(4); length.writeUInt32BE(data.length); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body)); return Buffer.concat([length, body, crc]); };

/** A PNG of `width` × `height`, each pixel from `pixel(x, y)` as [r, g, b]. */
export function png(width, height, pixel) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      const at = y * (width * 3 + 1) + 1 + x * 3;
      raw[at] = r; raw[at + 1] = g; raw[at + 2] = b;
    }
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

let seed = 11;
const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

export const SIZE = 96;
/** The square's edges: pixels 4 to 32 in both directions. A patch two cells wide on a grid of 6 by 6 (16 pixels a cell) covers pixels 0 to 32, so the patch at the top left covers all of it. */
export const SQUARE = { from: 4, to: 32 };

/** One picture: grey with a little noise, and the red square when `marked`. */
export function picture(marked) {
  const jitter = marked ? Math.floor(next() * 3) - 1 : 0;
  return png(SIZE, SIZE, (x, y) => {
    const inSquare = marked && x >= SQUARE.from + jitter && x < SQUARE.to + jitter && y >= SQUARE.from + jitter && y < SQUARE.to + jitter;
    if (inSquare) return [215 + Math.floor(next() * 30), 20 + Math.floor(next() * 25), 20 + Math.floor(next() * 25)];
    const grey = 118 + Math.floor(next() * 24);
    return [grey, grey, grey];
  });
}

/** Two class folders of `each` pictures on disk, named for what is in them, and one more of each to use on their own. Returns the folder to drop and those two pictures' paths. */
export function writePictureFolders(each = 24, folderName = 'animals') {
  const root = mkdtempSync(join(tmpdir(), 'dlway-pictures-'));
  const folder = join(root, folderName);
  for (const label of ['marked', 'plain']) {
    mkdirSync(join(folder, label), { recursive: true });
    for (let i = 0; i < each; i++) writeFileSync(join(folder, label, `${label}-${i}.png`), picture(label === 'marked'));
  }
  const markedPicture = join(root, 'a-marked-picture.png');
  writeFileSync(markedPicture, picture(true));
  const plainPicture = join(root, 'a-plain-picture.png');
  writeFileSync(plainPicture, picture(false));
  return { root, folder, markedPicture, plainPicture };
}
