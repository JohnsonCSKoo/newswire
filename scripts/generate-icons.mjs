// Generates placeholder PNG icons locally (no network, no assets). Replace later.
import { PNG } from 'pngjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icon');
mkdirSync(out, { recursive: true });

const BG = [24, 32, 40];
const FG = [255, 140, 40];

function inRoundRect(x, y, s, r) {
  const cx = Math.min(Math.max(x, r), s - r);
  const cy = Math.min(Math.max(y, r), s - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

// "N" glyph in unit space [0,1]: two stems and a diagonal.
function glyph(u, v) {
  const l = 0.26,
    r = 0.74,
    w = 0.13,
    top = 0.24,
    bot = 0.76;
  if (v < top || v > bot) return false;
  if (u >= l && u <= l + w) return true;
  if (u >= r - w && u <= r) return true;
  const t = (v - top) / (bot - top);
  const dx = l + w * 0.5 + t * (r - l - w);
  return Math.abs(u - dx) <= w * 0.6;
}

for (const size of [16, 32, 48, 96, 128]) {
  const png = new PNG({ width: size, height: size });
  const ss = 4; // supersampling for smooth edges
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let a = 0,
        g = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const px = x + (sx + 0.5) / ss,
            py = y + (sy + 0.5) / ss;
          if (inRoundRect(px, py, size, size * 0.2)) {
            a++;
            if (glyph(px / size, py / size)) g++;
          }
        }
      }
      const n = ss * ss,
        i = (y * size + x) * 4;
      const gm = a ? g / a : 0;
      png.data[i] = Math.round(BG[0] * (1 - gm) + FG[0] * gm);
      png.data[i + 1] = Math.round(BG[1] * (1 - gm) + FG[1] * gm);
      png.data[i + 2] = Math.round(BG[2] * (1 - gm) + FG[2] * gm);
      png.data[i + 3] = Math.round((a / n) * 255);
    }
  }
  writeFileSync(join(out, `${size}.png`), PNG.sync.write(png));
}
console.log('icons written to', out);
