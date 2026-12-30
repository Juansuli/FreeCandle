import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePrice, seekingAlphaPage } from '../format.js';

test('prices are read as each language writes them', () => {
  const read = (language, ...texts) => texts.map((text) => parsePrice(text, language));
  assert.deepEqual(read('es', '101,50', '101.50', ' 97.500 ', '1.234,5', '0.123', '1234'), [101.5, 101.5, 97500, 1234.5, 0.123, 1234]);
  assert.deepEqual(read('en', '101.50', '101,50', '97,500', '1,234.5', '0.123'), [101.5, 101.5, 97500, 1234.5, 0.123]);
  assert.deepEqual(read('es', '', '-5', 'abc', '1.2.3', '$5'), [NaN, NaN, NaN, NaN, NaN]);
});

test('the page in Seeking Alpha of stocks and of coins against the dollar, and none for other pairs', () => {
  assert.equal(seekingAlphaPage('AAPL', true), 'https://seekingalpha.com/symbol/AAPL');
  assert.equal(seekingAlphaPage('BRK.B', true), 'https://seekingalpha.com/symbol/BRK.B');
  assert.equal(seekingAlphaPage('BTCUSDT', false), 'https://seekingalpha.com/symbol/BTC-USD');
  assert.equal(seekingAlphaPage('ETHBTC', false), null);
});
