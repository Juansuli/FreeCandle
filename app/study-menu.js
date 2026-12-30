// The two menus of the left bar that choose the moving averages and the indicators.
import { node } from './format.js';
import { button, createDetail, helpButton } from './help.js';
import { t } from './i18n.js';
import { onPreferences } from './preferences.js';
import { AVERAGE_COLORS, averageColor, AVERAGES, STUDIES } from './studies.js';

const PERIODS = [9, 20, 21, 50, 100, 200];
const DEFAULT = { // for the first time the app is opened
  averages: [20, 50, 200].map((period, i) => ({ name: 'EMA', period, color: AVERAGE_COLORS[i] })),
  active: ['koncorde', 'macd', 'rsi', 'volume'],
};

function icon(paths) {
  const holder = document.createElement('div');
  holder.innerHTML = `<svg viewBox="0 0 24 24">${paths}</svg>`;
  return holder.firstChild;
}

/** onChange gets { averages: [{ name, period, color }], active: [study ids] }, now and after every change, theme and language included. Returns the function that takes everything off. */
export function createStudyMenus(averagesMenu, indicatorsMenu, onChange) {
  const chosen = JSON.parse(localStorage.getItem('studies')) ?? structuredClone(DEFAULT);
  let refresh; // updates the pressed state of every button

  function changed() {
    localStorage.setItem('studies', JSON.stringify(chosen));
    refresh.forEach((update) => update());
    onChange(chosen);
  }

  /** A row of options over a panel that drops down with the details of one of them. */
  function menu(container, entries, ...more) {
    const detail = createDetail();
    const options = entries.map(({ id, name, icon: paths, pressed, pick, values = [] }) => {
      const main = button([icon(paths), name], 'pick', '', () => pick((content) => detail.toggle(id, content)));
      refresh.push(() => main.setAttribute('aria-pressed', pressed()));
      return node('div', [main, helpButton(detail, name, id, ...values)], 'option');
    });
    container.replaceChildren(node('div', options, 'options'), detail.element, ...more);
  }

  function periods(name) {
    const list = node('div', [], 'periods');
    const find = (period) => chosen.averages.findIndex((a) => a.name === name && a.period === period);
    const toggle = (period) => {
      const at = find(period);
      if (at >= 0) chosen.averages.splice(at, 1);
      else {
        const color = AVERAGE_COLORS.find((c) => chosen.averages.every((a) => a.color !== c)) ?? AVERAGE_COLORS[chosen.averages.length % AVERAGE_COLORS.length];
        chosen.averages.push({ name, period, color });
        chosen.averages.sort((a, b) => a.period - b.period);
      }
      changed();
      draw();
    };
    function draw() {
      const own = chosen.averages.filter((a) => a.name === name);
      const all = [...new Set([...PERIODS, ...own.map((a) => a.period)])].sort((a, b) => a - b);
      list.replaceChildren(...all.map((period) => {
        const active = own.find((a) => a.period === period);
        const chip = button(String(period), 'chip', '', () => toggle(period));
        chip.setAttribute('aria-pressed', Boolean(active));
        if (active) chip.style.setProperty('--color', averageColor(active.color));
        return chip;
      }));
    }
    draw();
    const input = node('input', []);
    Object.assign(input, { type: 'number', inputMode: 'numeric', min: 1, max: 1000, required: true, placeholder: t('other'), ariaLabel: t('otherAverage', name) });
    const form = node('form', [input, node('button', t('add'), 'add')]);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (find(input.valueAsNumber) < 0) toggle(input.valueAsNumber);
      input.value = '';
    });
    return [node('h3', t('pickPeriods', name)), list, form];
  }

  function draw() {
    refresh = [];
    menu(averagesMenu, Object.entries(AVERAGES).map(([name, { icon }]) => ({
      id: name, name, icon,
      pressed: () => chosen.averages.some((a) => a.name === name),
      pick: (showDetail) => showDetail(() => periods(name)),
    })));
    menu(indicatorsMenu, Object.entries(STUDIES).map(([id, { icon }]) => ({
      id, name: t(`${id}.name`), icon,
      // The explanation of Koncorde names the colour of its zero line, the only one that changes with the theme.
      values: [t(document.documentElement.dataset.theme === 'light' ? 'black' : 'white')],
      pressed: () => chosen.active.includes(id),
      pick() {
        chosen.active = chosen.active.includes(id) ? chosen.active.filter((other) => other !== id) : [...chosen.active, id];
        changed();
      },
    })), node('p', t('enlargePane'), 'tip'));
    changed();
  }

  // The left bar closes the menus on any click it gets, and these ones stay open to change several things.
  for (const container of [averagesMenu, indicatorsMenu]) container.addEventListener('click', (event) => event.stopPropagation());
  onPreferences(draw);
  draw();
  return () => {
    Object.assign(chosen, { averages: [], active: [] });
    draw();
  };
}
