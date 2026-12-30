import { phone, swipeToClose } from './phone.js';

const shows = [];

/** A panel that slides out of the bar on the right, with its button there. Opening one closes the others, and the browser
    remembers it, except on a phone, where they are sheets over the chart that a tap outside closes. onOpen runs each time it opens. Returns the function that opens or closes it. */
export function createPanel(panel, toggle, onOpen = () => {}) {
  const key = `${panel.id}-open`;
  function show(visible) {
    if (visible) shows.filter((other) => other !== show).forEach((other) => other(false));
    panel.inert = !visible;
    toggle.setAttribute('aria-expanded', visible);
    if (!phone.matches) localStorage.setItem(key, visible);
    if (visible) onOpen();
  }
  shows.push(show);
  toggle.addEventListener('click', () => show(panel.inert));
  swipeToClose(panel, () => show(false));
  document.addEventListener('pointerdown', ({ target }) => {
    if (phone.matches && !panel.inert && !panel.contains(target) && !toggle.contains(target) && !target.closest('dialog, #fired')) show(false);
  });
  show(!phone.matches && (JSON.parse(localStorage.getItem(key)) ?? false));
  panel.getAnimations().forEach((transition) => transition.finish()); // it only slides when the user opens it
  return show;
}
