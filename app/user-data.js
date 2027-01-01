// What the local server keeps: the alerts and the Telegram settings, because it works with the page closed, and the drawings,
// so that every device shows the same ones.
import { problem, serverProblem } from './i18n.js';

/** Resolves to how things are after the request. options are those of fetch. An error with refused means that nothing was done. */
export async function userData(method, path, body, options) {
  const response = await fetch(`/api/${path}`, { method, body: body && JSON.stringify(body), ...options }).catch(() => null);
  const answer = await response?.json().catch(() => null);
  if (!answer) throw problem(response ? 'serverOld' : 'serverDown');
  if (!response.ok) throw Object.assign(serverProblem(answer), { refused: true });
  return answer;
}
