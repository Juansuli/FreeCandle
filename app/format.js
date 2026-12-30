import { language, t } from './i18n.js';

export const number = (value, digits = 2) => value.toLocaleString(language(), { minimumFractionDigits: 2, maximumFractionDigits: digits });
export const money = (value, currency, digits) => (value == null ? t('noData') : `${number(value, digits)} ${currency}`);
export const compact = (value, currency) =>
  value == null ? t('noData') : `${value.toLocaleString(language(), { notation: 'compact', maximumFractionDigits: 2 })} ${currency}`;
export const day = (iso, options) =>
  iso ? new Date(iso).toLocaleDateString(language(), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC', ...options }) : t('noData');
export const today = () => new Date().toLocaleDateString('sv', { timeZone: 'America/New_York' }); // sv formats as YYYY-MM-DD

// Enough decimals for coins worth fractions of a dollar.
export const precisionOf = (isStock, price) => (isStock && price >= 1 ? 2 : Math.max(2, 4 - Math.floor(Math.log10(price))));

/** The page of a symbol in Seeking Alpha, or null for a pair that is not against the dollar, which may have none. */
export function seekingAlphaPage(symbol, isStock) {
  const page = isStock ? symbol : symbol.replace(/USDT$/, '-USD');
  return isStock || page !== symbol ? `https://seekingalpha.com/symbol/${page}` : null;
}

export function node(tag, content, className = '') {
  const result = document.createElement(tag);
  result.className = className;
  result.append(...[content].flat());
  return result;
}

/** The number in a price written like the app does, 1.234,50 in Spanish and 1,234.50 in English. NaN if it is not one.
    A dot or a comma that cannot separate thousands separates decimals, so 101.50 is also valid in Spanish. */
export function parsePrice(text, language) {
  const [thousands, decimal] = language === 'es' ? ['.', ','] : [',', '.'];
  const grouped = new RegExp(`^[1-9]\\d{0,2}(\\${thousands}\\d{3})+(\\${decimal}\\d+)?$`);
  const written = text.trim();
  const plain = (grouped.test(written) ? written.replaceAll(thousands, '') : written).replace(',', '.');
  return /^\d+(\.\d+)?$/.test(plain) ? Number(plain) : NaN;
}
