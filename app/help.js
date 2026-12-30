// The "?" of the options in the left bar, and the panel under them where it writes.
import { node } from './format.js';
import { t } from './i18n.js';

export function button(content, className, label, onClick) {
  const result = node('button', content, className);
  result.type = 'button';
  if (label) result.title = result.ariaLabel = label;
  result.addEventListener('click', onClick);
  return result;
}

/** A panel that drops down with the details of one option at a time. */
export function createDetail() {
  const element = node('div', [], 'detail');
  let shown = null;
  function toggle(key, content) {
    shown = shown === key ? null : key;
    if (shown) element.replaceChildren(node('div', content()));
    element.classList.toggle('open', shown !== null);
  }
  return { element, toggle };
}

/** id is how texts.js calls the option, and values are what its reading needs inside. */
export const helpButton = (detail, name, id, ...values) =>
  button('?', 'help', t('whatIs', name), () => detail.toggle(`${id}?`, () => [
    node('h3', `${name}: ${t(`${id}.title`)}`),
    node('p', t(`${id}.about`)),
    node('p', [node('span', t('howToRead'), 'label'), t(`${id}.reading`, ...values)]),
  ]));
