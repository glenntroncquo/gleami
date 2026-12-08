import { writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { categoryIconPaths } from '../../marketplace-web/src/components/marketplace/category-icons.ts';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '../assets/map-pins');
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
mkdirSync(outDir, { recursive: true });

function circle(active) {
  const fill = active ? '#0b1c3f' : '#ffffff';
  const stroke = active ? '#0b1c3f' : '#d3d8e6';
  const ink = active ? '#ffffff' : '#0b1c3f';
  return { fill, stroke, ink };
}

function pinSvg(paths, active) {
  const { fill, stroke, ink } = circle(active);
  const glyphs = paths.map((d) => `<path d="${d}"/>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="114" height="114" viewBox="0 0 38 38">
  <circle cx="19" cy="19" r="17.5" fill="${fill}" stroke="${stroke}" stroke-width="1"/>
  <svg x="9" y="9" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="${ink}" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${glyphs}</svg>
</svg>`;
}

function dotSvg(active) {
  const fill = active ? '#5b7cf0' : '#0b1c3f';
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72" viewBox="0 0 24 24">
  <circle cx="12" cy="12" r="5" fill="${fill}" stroke="#ffffff" stroke-width="2"/>
</svg>`;
}

function raster(name, svg, size) {
  const svgPath = join(outDir, `${name}.svg`);
  const pngPath = join(outDir, `${name}.png`);
  writeFileSync(svgPath, svg);
  const result = spawnSync(chrome, [
    '--headless',
    '--disable-gpu',
    '--hide-scrollbars',
    `--window-size=${size},${size}`,
    '--default-background-color=00000000',
    `--screenshot=${pngPath}`,
    svgPath,
  ], { stdio: 'pipe' });
  if (result.status !== 0) {
    throw new Error(`${name}: ${result.stderr?.toString() || result.stdout?.toString()}`);
  }
}

for (const [key, paths] of Object.entries(categoryIconPaths)) {
  raster(key, pinSvg(paths, false), 114);
  raster(`${key}-on`, pinSvg(paths, true), 114);
}
raster('dot', dotSvg(false), 72);
raster('dot-on', dotSvg(true), 72);
console.log('pins written');
