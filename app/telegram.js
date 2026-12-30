// The section of the menu that sets up the messages by Telegram. The key of the bot goes to the server and never comes back.
import { node } from './format.js';
import { button } from './help.js';
import { language, serverProblem, t } from './i18n.js';
import { onPreferences } from './preferences.js';
import { userData } from './user-data.js';

function link(text, address) {
  const result = node('a', text);
  Object.assign(result, { href: address, target: '_blank', rel: 'noopener' });
  return result;
}

export function createTelegram(menu, section) {
  const key = Object.assign(node('input', []), { type: 'password', autocomplete: 'off', spellcheck: false });
  let state = null; // what the server answered last: { hasKey, bot, code, chat, enabled, failure }
  let found = null; // the chat that waits for the user to say whether it is theirs: { id, name }
  let result = () => ''; // of the last thing the user did
  let failed = false;
  let busy = false;

  async function ask(method, path, body, done = () => '') {
    busy = true;
    draw();
    try {
      ({ found = null, ...state } = await userData(method, path, body));
      result = done;
      failed = false;
    } catch (error) {
      result = () => error.message;
      failed = true;
    }
    busy = false;
    draw();
  }
  const action = (text, className, ...request) => button(text, className, '', () => ask(...request));

  function steps() {
    if (!state.hasKey) {
      key.placeholder = '123456789:ABC…';
      key.ariaLabel = t('telegramKey');
      const form = node('form', [key, node('button', t('telegramSaveKey'))]);
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        await ask('POST', 'telegram/key', { key: key.value });
        if (state.hasKey) key.value = '';
      });
      const create = node('li', [t('telegramStepBot'), ' ', link('@BotFather', 'https://t.me/BotFather')]);
      return [node('ol', [create, node('li', t('telegramStepAnswers')), node('li', t('telegramStepKey'))]), form];
    }
    const remove = action(t('telegramRemoveKey'), 'danger', 'DELETE', 'telegram');
    if (found) {
      return [
        node('p', t('telegramIsItYou', found.name)),
        node('div', [
          action(t('telegramYes'), '', 'POST', 'telegram/chat', { id: found.id }, () => t('telegramReady')),
          action(t('telegramFindAgain'), '', 'POST', 'telegram/find'),
          remove,
        ]),
        node('p', t('telegramNotYou')),
      ];
    }
    if (!state.chat) {
      return [
        node('p', [t('telegramStepStart'), ' ', link(`@${state.bot}`, `https://t.me/${state.bot}?start=${state.code}`)]),
        node('p', t('telegramStepCode', state.bot, state.code)),
        node('div', [action(t('telegramFind'), '', 'POST', 'telegram/find'), remove]),
      ];
    }
    return [
      node('p', state.enabled ? t('telegramOn', state.chat) : t('telegramPaused', state.chat)),
      node('div', [
        action(state.enabled ? t('telegramPause') : t('telegramResume'), '', 'POST', 'telegram/enabled', { enabled: !state.enabled }),
        action(t('telegramTest'), '', 'POST', 'telegram/test', { language: language() }, () => t('telegramSent')),
        remove,
      ]),
    ];
  }

  function draw() {
    const outcome = result();
    const failure = !outcome && state?.failure ? t('telegramLastFailure', serverProblem(state.failure).message) : '';
    section.replaceChildren(
      node('p', t('telegramAbout')),
      ...(state ? steps() : []),
      Object.assign(node('p', outcome || failure, failed || failure ? 'error' : ''), { role: 'status' }),
      node('p', t('telegramComputerOn')),
    );
    for (const each of section.querySelectorAll('button')) each.disabled = busy;
  }

  menu.addEventListener('toggle', ({ newState }) => {
    if (newState === 'open') ask('GET', 'telegram');
  });
  onPreferences(draw);
}
