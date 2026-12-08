const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadRankBadges() {
  const window = {};
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'rank-badges.js'), 'utf8');
  vm.runInNewContext(src, { window, fetch: () => Promise.reject(new Error('offline')) });
  return window.RankBadges;
}

test('rank fallback chips without assets', () => {
  const RB = loadRankBadges();
  const chip = (flag) => (RB.formatFlagsHtml([flag], null).match(/>([^<]*)<\/span>$/) || [])[1];
  assert.strictEqual(chip('gold'), 'G');
  assert.strictEqual(chip('wagered(500k)'), 'P2');
  assert.strictEqual(chip('wagered(50m)'), 'D2');
  assert.strictEqual(chip('wagered(1000m)'), 'O');
  assert.strictEqual(chip('wagered(2500m)'), 'O2');
  assert.strictEqual(chip('wagered(5000m)'), 'Op');
  assert.strictEqual(chip('wagered(10000m)'), 'Op2');
  assert.strictEqual(chip('wagered(25000m)'), 'Pu');
  assert.strictEqual(RB.formatFlagsHtml(['none'], null), '');
});

test('highest rank wins', () => {
  const RB = loadRankBadges();
  assert.strictEqual(RB.pickPrimaryFlag(['gold', 'wagered(1m)', 'bronze']), 'wagered(1m)');
});
