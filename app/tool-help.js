// The "?" of the rulers and Fibonacci, which says what they are for.
import { node } from './format.js';
import { createDetail, helpButton } from './help.js';
import { onPreferences } from './preferences.js';

/** Adds the "?" to every tool of the menus. */
export function explainTools(menus) {
  for (const menu of menus) {
    const tools = [...menu.children];
    const draw = () => {
      const detail = createDetail();
      const options = tools.map((tool) => node('div', [tool, helpButton(detail, tool.textContent, tool.dataset.tool)], 'option'));
      menu.replaceChildren(node('div', options, 'options'), detail.element);
    };
    draw();
    onPreferences(draw);
  }
}
