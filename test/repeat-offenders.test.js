const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const RO = require('../renderer/repeat-offenders');

const at = (d, mo, h = 12, mi = 0) => new Date(2026, mo - 1, d, h, mi, 0).getTime();
const de = (ms) => new Date(ms).toLocaleString('de-DE');

describe('repeat-offenders', () => {
  it('parst Mute-Dauern', () => {
    assert.equal(RO.parsePeriodMs('10 minutes'), 600000);
    assert.equal(RO.parsePeriodMs('1 day'), 86400000);
    assert.equal(RO.parsePeriodMs('2 weeks'), 14 * 86400000);
    assert.equal(RO.parsePeriodMs('3 months'), 90 * 86400000);
    assert.equal(RO.parsePeriodMs('indefinite'), Infinity);
    assert.equal(RO.parsePeriodMs(' Chat Jumping'), null);
  });

  it('erkennt „gerade aus dem Mute zurück“ und zählt Mutes', () => {
    const idx = RO.buildIndex(
      [
        { timestamp: de(at(1, 12)), user: 'Dennis', message: 'Low Quality Chat → 📜 Chatregeln', period: '1 hour' },
        { timestamp: de(at(7, 12, 10)), user: 'dennis', message: 'Begging', period: '1 day' }
      ],
      [{ timestamp: de(at(30, 11)), user: 'Dennis', message: 'bitte nicht betteln' }]
    );
    const e = idx.get('dennis');
    assert.equal(e.mutes.length, 2);
    const fresh = RO.describe(e, at(8, 12, 20));
    assert.equal(fresh.state, 'fresh');
    assert.equal(fresh.badge, '↺2');
    assert.match(fresh.title, /Begging \(1 day\)/);
    assert.match(fresh.title, /Low Quality Chat \(1 hour\)/);
    assert.doesNotMatch(fresh.title, /Chatregeln/);
    assert.match(fresh.title, /1× gewarnt/);
    assert.equal(RO.describe(e, at(7, 12, 30)).state, 'active');
    assert.equal(RO.describe(e, at(20, 12)).state, 'past');
  });

  it('nur gewarnt → W-Badge, unbekannt → null', () => {
    const idx = RO.buildIndex([], [{ timestamp: de(at(2, 12)), user: '@Max', message: 'Caps' }]);
    const d = RO.describe(idx.get('max'), at(3, 12));
    assert.equal(d.state, 'warned');
    assert.equal(d.badge, 'W1');
    assert.equal(RO.describe(idx.get('niemand')), null);
  });
  it('zählt nur Mutes/Warns ab sinceMs (alte Einträge zählen nicht)', () => {
    const idx = RO.buildIndex(
      [
        { timestamp: de(at(1, 12)), user: 'Alt', message: 'Spam', period: '1 hour' },
        { timestamp: de(at(9, 12)), user: 'Neu', message: 'Begging', period: '1 day' },
        { timestamp: 'kaputt', user: 'Neu', message: 'x', period: '1 hour' }
      ],
      [{ timestamp: de(at(2, 12)), user: 'Alt', message: 'Caps' }],
      { sinceMs: at(8, 12) }
    );
    assert.equal(idx.has('alt'), false);
    assert.equal(idx.get('neu').mutes.length, 1);
    assert.equal(RO.describe(idx.get('neu'), at(9, 13)).badge, '↺1');
  });
});
