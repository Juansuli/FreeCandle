// What a phone needs besides its layout, which is in style.css under the same three conditions.

/** The window has the size of a phone, upright or on its side. */
export const phone = matchMedia('(max-width: 600px), (max-height: 480px)');
/** On its side, where the sheets come from the right instead of from below. */
const sideways = matchMedia('(max-height: 480px) and (orientation: landscape)');
/** The main pointer is a finger: phones and tablets. */
export const touch = matchMedia('(pointer: coarse)');

/** Keeps an element somewhere else while the window is a phone, so that no button is written twice. put(element) moves it there. */
export function moveOnPhone(element, put) {
  const home = document.createComment('');
  element.before(home);
  const settle = () => (phone.matches ? put(element) : home.after(element));
  phone.addEventListener('change', settle);
  settle();
}

const DECIDED = 6; // px before knowing whether the finger scrolls the sheet or takes it away
const FAR_ENOUGH = 70;

/** Lets a finger take the sheet away by the side it came from. What is inside keeps scrolling. */
export function swipeToClose(sheet, close) {
  let start = null;
  let away = 0; // px the sheet has followed the finger
  const scrolled = (element) => element !== sheet.parentElement && (element.scrollTop > 0 || scrolled(element.parentElement));

  function follow(distance) {
    away = distance;
    sheet.style.transition = distance ? 'none' : '';
    sheet.style.transform = distance ? `translate${sideways.matches ? 'X' : 'Y'}(${distance}px)` : '';
    sheet.style.clipPath = distance ? `inset(${sideways.matches ? `0 ${distance}px 0 -30px` : `-30px 0 ${distance}px`})` : '';
  }
  sheet.addEventListener('touchstart', ({ touches, target }) => {
    start = phone.matches && touches.length === 1 && (sideways.matches || !scrolled(target)) ? touches[0] : null;
  }, { passive: true });
  sheet.addEventListener('touchmove', (event) => {
    if (!start) return;
    const right = event.touches[0].clientX - start.clientX;
    const down = event.touches[0].clientY - start.clientY;
    const [towards, across] = sideways.matches ? [right, down] : [down, right];
    if (!away) {
      if (Math.hypot(right, down) < DECIDED) return;
      if (towards < Math.abs(across)) { start = null; return; }
    }
    event.preventDefault();
    follow(Math.max(1, towards));
  }, { passive: false });
  const release = () => {
    const closes = away > FAR_ENOUGH;
    start = null;
    if (away) follow(0);
    if (closes) close();
  };
  sheet.addEventListener('touchend', release);
  sheet.addEventListener('touchcancel', () => { away = 0; follow(0); start = null; });
}

/** --keyboard is the height that the keyboard on the screen covers. Browsers put it over the page without telling the layout. */
export function followKeyboard() {
  const seen = window.visualViewport;
  const measure = () => {
    const covered = seen.scale > 1 ? 0 : Math.max(0, Math.round(innerHeight - seen.height - seen.offsetTop));
    document.documentElement.style.setProperty('--keyboard', `${covered}px`);
  };
  seen.addEventListener('resize', measure);
  seen.addEventListener('scroll', measure);
}
