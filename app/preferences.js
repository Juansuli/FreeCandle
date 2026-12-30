// Theme and language: the menu that changes them, and what the rest of the app needs to follow them.
// Both live in <html>, as data-theme and lang. A script in index.html sets them before the first paint.
import { translatePage } from './i18n.js';

const listeners = [];

/** A colour of the theme, from the variables of style.css. For what is painted on canvas, where CSS does not reach. */
export const color = (name) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();

/** Runs the callback after the theme or the language changes. */
export const onPreferences = (callback) => listeners.push(callback);

/** Each button of the menu has data-theme or data-language. */
export function createPreferences(menu) {
  const root = document.documentElement;
  function press() {
    document.querySelector('meta[name=theme-color]').content = color('page');
    for (const button of menu.querySelectorAll('[data-theme], [data-language]')) {
      const { theme, language } = button.dataset;
      button.setAttribute('aria-pressed', theme === root.dataset.theme || language === root.lang);
    }
  }
  menu.addEventListener('click', ({ target }) => {
    const { theme, language } = target.dataset;
    if (!theme && !language) return;
    if (theme) root.dataset.theme = theme;
    if (language) root.lang = language;
    localStorage.setItem('theme', root.dataset.theme);
    localStorage.setItem('language', root.lang);
    press();
    translatePage();
    listeners.forEach((callback) => callback());
  });
  press();
}
