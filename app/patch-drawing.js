// lightweight-charts-drawing 0.12.2 extends rays a fixed distance past their second point, so a ray
// stops short or vanishes once that point is far off screen (e.g. drawn on 1d, viewed on 1h).
// This adds the distance from the points to the pane, both when drawing and when clicking the line.
import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL('./node_modules/lightweight-charts-drawing/dist/lightweight-charts-drawing.es.js', import.meta.url);
const edits = [
  ['p = x / d, y = u / d, m = (o + i) * 2,', 'p = x / d, y = u / d, m = (o + i) * 2 + Math.hypot(f.x, f.y) + Math.hypot(h.x, h.y),'],
  ['const y = (o + i) * 2;', 'const y = (o + i) * 2 + Math.hypot(a.x, a.y) + Math.hypot(f.x, f.y);'],
];

let code = readFileSync(file, 'utf8');
for (const [from, to] of edits) {
  if (code.includes(to)) continue;
  if (code.split(from).length !== 2) throw new Error(`Ray patch does not fit this version of the library: ${from}`);
  code = code.replace(from, to);
}
writeFileSync(file, code);
