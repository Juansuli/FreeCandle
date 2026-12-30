// Plain JavaScript port of a free Rosen Chart (https://rosencharts.com, MIT, see LICENSE-rosencharts.md):
// closeChart comes from area-charts/4_AreaChartSemiFilled.tsx.
// The original uses React, D3 and Tailwind. Only their linear scales and ticks were needed, so those are written here.

import { language } from './i18n.js';
import { isIntraday } from './time-scale.js';

const scale = (min, max) => (value) => (max === min ? 50 : 100 - (100 * (value - min)) / (max - min));

function ticks(min, max) {
  if (max === min) return [min];
  const rough = (max - min) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].find((n) => n * power >= rough) * power;
  const first = Math.ceil(min / step);
  return Array.from({ length: Math.floor(max / step) - first + 1 }, (_, i) => (first + i) * step);
}

function frame(bars, interval, y, values, format, content) {
  const options = isIntraday(interval) ? { hour: '2-digit', minute: '2-digit' } : { year: '2-digit', timeZone: 'UTC' };
  const date = (bar) =>
    new Date(bar.time * 1000).toLocaleString(language(), { day: '2-digit', month: '2-digit', ...options });
  return `
    <div class="plot">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">
        ${values.map((v) => `<line class="grid" x1="0" x2="100" y1="${y(v)}" y2="${y(v)}"/>`).join('')}
        ${content}
      </svg>
      ${values.map((v) => `<span class="tick" style="top:${y(v)}%">${format(v)}</span>`).join('')}
    </div>
    <div class="dates"><span>${date(bars[0])}</span><span>${date(bars.at(-1))}</span></div>`;
}

export function closeChart(bars, interval, format) {
  const close = bars.map((b) => b.close);
  const min = Math.min(...close);
  const max = Math.max(...close);
  const y = scale(min, max);
  const line = close.map((v, i) => `${(100 * i) / Math.max(1, close.length - 1)},${y(v)}`).join('L');
  return frame(bars, interval, y, ticks(min, max), format, `
    <defs><linearGradient id="fade" x1="0" x2="0" y1="0" y2="1">
      <stop offset="0%" class="fade-from"/><stop offset="90%" class="fade-to"/>
    </linearGradient></defs>
    <path d="M0,100L${line}L100,100Z" fill="url(#fade)"/>
    <path class="line" d="M${line}"/>`);
}
