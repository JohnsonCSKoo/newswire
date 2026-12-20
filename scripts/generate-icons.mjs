// Generates Newswire toolbar PNG icons locally (matches BrandMark geometry and palette).
import { PNG } from 'pngjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icon');
mkdirSync(out, { recursive: true });

// Vermilion #C93B00 square with crisp #FFFFFF geometric "N"
const BG = [201, 59, 0];
const FG = [255, 255, 255];

function inRoundRect(x, y, s, r) {
  const cx = Math.min(Math.max(x, r), s - r);
  const cy = Math.min(Math.max(y, r), s - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

// Geometric "N" glyph in unit space [0,1] matching BrandMark's 24x24 SVG path.
function glyph(u, v) {
  const l = 5.5 / 24;
  const r = 18.5 / 24;
  const w = 3.5 / 24;
  const top = 5 / 24;
  const bot = 19 / 24;
  if (v < top || v > bot) return false;
  if (u >= l && u <= l + w) return true;
  if (u >= r - w && u <= r) return true;
  // Diagonal parallelogram from (l, top)..(l+w, top) to (r-w, bot)..(r, bot)
  const t = (v - top) / (bot - top);
  const leftEdge = l + t * (r - w - l);
  const rightEdge = l + w + t * (r - (l + w));
  return u >= leftEdge && u <= rightEdge;
}

for (const size of [16, 32, 48, 96, 128]) {
  const png = new PNG({ width: size, height: size });
  const ss = 4; // supersampling for smooth edges
  const radius = size * 0.14;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let a = 0;
      let g = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const px = x + (sx + 0.5) / ss;
          const py = y + (sy + 0.5) / ss;
          if (inRoundRect(px, py, size, radius)) {
            a++;
            if (glyph(px / size, py / size)) g++;
          }
        }
      }
      const n = ss * ss;
      const i = (y * size + x) * 4;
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
