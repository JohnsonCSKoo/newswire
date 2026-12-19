// Copies the OFL variable fonts into public/fonts and writes src/ui/design-system/fonts.generated.ts.
// Run: npm run fonts (after changing the list or bumping a @fontsource-variable package).
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'fonts');

const FONTS = [
  { pkg: 'inter', family: 'Inter Variable', weight: '100 900', axes: 'wght' },
  { pkg: 'newsreader', family: 'Newsreader Variable', weight: '200 800', axes: 'wght' },
  { pkg: 'source-serif-4', family: 'Source Serif 4 Variable', weight: '200 900', axes: 'wght' },
  { pkg: 'jetbrains-mono', family: 'JetBrains Mono Variable', weight: '100 800', axes: 'wght' },
  {
    pkg: 'atkinson-hyperlegible-next',
    family: 'Atkinson Hyperlegible Next',
    weight: '200 800',
    axes: 'wght',
  },
];
const VARIANTS = [
  { subset: 'latin-ext', style: 'normal' },
  { subset: 'latin', style: 'normal' },
  { subset: 'latin', style: 'italic' },
];

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const faces = [];
for (const font of FONTS) {
  const dir = join(root, 'node_modules', '@fontsource-variable', font.pkg);
  const css = readFileSync(join(dir, 'index.css'), 'utf8');
  for (const v of VARIANTS) {
    const file = `${font.pkg}-${v.subset}-${font.axes}-${v.style}.woff2`;
    const ranges = new RegExp(
      `${font.pkg}-${v.subset}-wght-normal\\.woff2[^}]*?unicode-range:\\s*([^;}]+)`,
    ).exec(css);
    if (!ranges) throw new Error(`No unicode-range for ${font.pkg} ${v.subset}`);
    copyFileSync(join(dir, 'files', file), join(out, file));
    faces.push({
      family: font.family,
      style: v.style,
      weight: font.weight,
      file,
      unicodeRange: ranges[1].trim(),
    });
  }
  copyFileSync(join(dir, 'LICENSE'), join(out, `${font.pkg}-LICENSE.txt`));
}

const entries = faces
  .map(
    (f) =>
      `  {\n    family: '${f.family}',\n    style: '${f.style}',\n    weight: '${f.weight}',\n    file: '${f.file}',\n    unicodeRange:\n      '${f.unicodeRange}',\n  },`,
  )
  .join('\n');
writeFileSync(
  join(root, 'src', 'ui', 'design-system', 'fonts.generated.ts'),
  `// Written by scripts/build-fonts.mjs. Do not edit.\nexport const FONT_FACES = [\n${entries}\n] as const;\n`,
);
console.log(`${faces.length} font files -> public/fonts`);
