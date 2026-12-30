import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { AVERAGES, STUDIES } from '../studies.js';
import { TEXTS } from '../texts.js';

const app = new URL('../', import.meta.url);
const read = (name) => readFileSync(new URL(name, app), 'utf8');
const found = (code, pattern) => [...code.matchAll(pattern)].map((match) => match[1]);
const html = read('index.html');

test('every text is in both languages and takes the same data', () => {
  for (const [key, languages] of Object.entries(TEXTS)) {
    assert.equal(languages.length, 2, key);
    const [spanish, english] = languages;
    assert.ok(spanish && english, `${key} lacks a translation`);
    assert.equal(typeof english, typeof spanish, key);
    if (typeof spanish === 'function') assert.equal(english.length, spanish.length, key);
  }
});

test('every text the app asks for exists', () => {
  const asked = found(html, /data-t(?:-title|-label)?="([^"]+)"/g);
  for (const name of readdirSync(app)) {
    if (name.endsWith('.js')) asked.push(...found(read(name), /\b(?:t|problem)\('([^']+)'/g));
    if (name.endsWith('.py')) asked.push(...found(read(name), /\bproblem\("([^"]+)"/g));
  }
  const explained = [...Object.keys(AVERAGES), ...Object.keys(STUDIES), ...found(html.match(/explained[^]*?<hr>/)[0], /data-tool="([^"]+)"/g)];
  asked.push(...explained.flatMap((id) => ['title', 'about', 'reading'].map((part) => `${id}.${part}`)));
  asked.push(...Object.keys(STUDIES).map((id) => `${id}.name`));
  assert.ok(asked.length > 150);
  assert.deepEqual(asked.filter((key) => !(key in TEXTS)), []);
});

test('the four themes of the menu have their colours', () => {
  const css = read('style.css');
  const names = (block) => found(block, /--([\w-]+):/g);
  const base = names(css.match(/:root \{[^}]*\}/)[0]);
  for (const theme of found(html, /data-theme="(\w+)"/g).filter((name) => name !== 'dark')) {
    const block = css.match(new RegExp(`:root\\[data-theme=${theme}\\] \\{[^}]*\\}`));
    assert.ok(block, theme);
    assert.deepEqual(names(block[0]).filter((name) => !base.includes(name)), [], theme);
  }
  const used = names(css).length && [...found(css, /var\(--([\w-]+)\)/g), ...readdirSync(app).filter((n) => n.endsWith('.js')).flatMap((n) => found(read(n), /\bcolor\('([\w-]+)'\)/g))];
  // Those of the phone layout are measures, not colours. --keyboard is set by phone.js and --color by study-menu.js.
  const measures = [...names(css.slice(css.indexOf('/* Phones, upright'))), 'keyboard', 'color'];
  assert.deepEqual(used.filter((name) => !measures.includes(name) && !base.includes(name)), []);
});
