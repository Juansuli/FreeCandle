import assert from 'node:assert/strict';
import test from 'node:test';
import { moveAim, nearest, pinchRange } from '../gestures.js';

const pane = { width: 300, height: 200 };
const at = (x, y = 100) => ({ x, y });

test('the aim moves as much as the finger, wherever it touches, and stays in the pane', () => {
  assert.deepEqual(moveAim(at(150), at(20, 180), at(60, 150), pane), { x: 190, y: 70 });
  assert.deepEqual(moveAim(at(150), at(20), at(290, -90), pane), { x: 300, y: 0 });
});

test('opening two fingers to twice the distance shows half of the candles, with the same one between them', () => {
  const range = pinchRange({ from: 100, to: 200 }, 300, [at(100), at(200)], [at(50), at(250)]);
  assert.deepEqual(range, { from: 125, to: 175 });
});

test('two fingers that move together drag the candles with them', () => {
  assert.deepEqual(pinchRange({ from: 100, to: 200 }, 300, [at(60), at(120)], [at(120), at(180)]), { from: 80, to: 180 });
});

test('two fingers one over the other do not break the zoom', () => {
  const { from, to } = pinchRange({ from: 100, to: 200 }, 300, [at(150, 50), at(150, 50)], [at(150, 50), at(150, 50)]);
  assert.deepEqual([from, to], [100, 200]);
});

test('a finger takes the closest point within its reach', () => {
  assert.deepEqual(nearest([at(10), at(40), at(200)], at(30), 22), at(40));
  assert.equal(nearest([at(10), at(200)], at(100), 22), null);
});
