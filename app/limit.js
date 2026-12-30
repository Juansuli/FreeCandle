// Window shown when Alpaca's requests per minute run out. Everything that is waiting shares it.
const SECONDS = 60;
let waiting = null;

/** Resolves when the minute is over, even if the user closes the window before. */
export function waitForLimit() {
  waiting ??= new Promise((resolve) => {
    const dialog = document.querySelector('#limit');
    const end = Date.now() + SECONDS * 1000;
    const tick = () => {
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      dialog.querySelector('#limit-seconds').textContent = left;
      dialog.querySelector('progress').value = 1 - left / SECONDS;
      if (left > 0) return;
      clearInterval(timer);
      dialog.close();
      waiting = null;
      resolve();
    };
    const timer = setInterval(tick, 250);
    dialog.showModal();
    tick();
  });
  return waiting;
}
