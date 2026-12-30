// The alerts and the Telegram settings, which the local server keeps because it works with the page closed.
import { problem, serverProblem } from './i18n.js';

/** Resolves to how things are after the request. */
export async function userData(method, path, body) {
  const response = await fetch(`/api/${path}`, { method, body: body && JSON.stringify(body) }).catch(() => null);
  const answer = await response?.json().catch(() => null);
  if (!answer) throw problem(response ? 'serverOld' : 'serverDown');
  if (!response.ok) throw serverProblem(answer);
  return answer;
}
