// The language of the app is the lang of <html>, which index.html sets before the first paint.
import { TEXTS } from './texts.js';

const LANGUAGES = ['es', 'en'];

export const language = () => document.documentElement.lang;

export function t(key, ...values) {
  const text = TEXTS[key][LANGUAGES.indexOf(language())];
  return typeof text === 'function' ? text(...values) : text;
}

/** An error whose message follows the language, even when that changes with the message on screen. */
export const problem = (key, ...values) => Object.defineProperty(new Error(), 'message', { get: () => t(key, ...values) });

/** The error in an answer of server.py, which sends a key of texts.js and the data that goes inside. */
export const serverProblem = ({ error, values }) => problem(error, ...values);

/** Fills the texts of index.html: data-t is the content, data-t-title the tooltip and data-t-label the aria-label. */
export function translatePage() {
  for (const element of document.querySelectorAll('[data-t]')) element.textContent = t(element.dataset.t);
  for (const element of document.querySelectorAll('[data-t-title]')) element.title = t(element.dataset.tTitle);
  for (const element of document.querySelectorAll('[data-t-label]')) element.ariaLabel = t(element.dataset.tLabel);
}
