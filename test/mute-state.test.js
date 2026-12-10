const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { buildMuteIndex, isMuteActive, muteFields } = require('../lib/analyse/mute-state');
const { analyseMessages } = require('../lib/analyse/user-stats');
const RO = require('../renderer/repeat-offenders');

const NOW = new Date(2026, 11, 10, 14, 0, 0).getTime();
const H = 3600000;
const de = (ms) => new Date(ms).toLocaleString('de-DE');
const row = (user, atMs, period) => ({ timestamp: de(atMs), user, message: 'Spam', period });

describe('mute-state', () => {
  it('liest alle Dauern, die in Muted_Users.csv vorkommen', () => {
    const periods = {
      '10 minutes': 10 * 60000, '30 minutes': 30 * 60000, '1 hour': H, '2 hours': 2 * H, '4 hours': 4 * H,
      '1 day': 24 * H, '2 days': 48 * H, '3 days': 72 * H, '5 days': 120 * H, '7 days': 168 * H, '30 days': 720 * H,
      '1 week': 168 * H, '2 weeks': 336 * H, '1 month': 720 * H, '3 months': 3 * 720 * H, '6 months': 6 * 720 * H,
      '1 year': 365 * 24 * H, indefinite: Infinity
    };
    for (const [p, ms] of Object.entries(periods)) assert.equal(RO.parsePeriodMs(p), ms, p);
  });

  it('nimmt je User den letzten Mute und berechnet das Ende', () => {
    const idx = buildMuteIndex([row('Gizi177', NOW - 48 * H, '1 week'), row('gizi177', NOW - 5 * H, '1 hour'), row('Gizi177', NOW - 30 * H, '1 day')]);
    const e = idx.get('gizi177');
    assert.equal(e.at, Math.floor((NOW - 5 * H) / 1000) * 1000);
    assert.equal(e.period, '1 hour');
    assert.equal(e.endsAt, e.at + H);
  });

  it('aktiv nur solange die Dauer läuft und danach nichts mehr geschrieben wurde', () => {
    const idx = buildMuteIndex([
      row('Aktiv', NOW - H, '1 day'),
      row('Vorbei', NOW - 5 * H, '1 hour'),
      row('Frueh', NOW - H, '1 day'),
      row('Perma', NOW - 300 * 24 * H, 'indefinite'),
      { timestamp: de(NOW - H), user: 'Unklar', message: '', period: '' }
    ]);
    assert.equal(isMuteActive(idx.get('aktiv'), { nowMs: NOW }), true);
    assert.equal(isMuteActive(idx.get('vorbei'), { nowMs: NOW }), false);
    assert.equal(isMuteActive(idx.get('frueh'), { nowMs: NOW, lastMessageAt: NOW - 10 * 60000 }), false, 'frühes Unmute');
    assert.equal(isMuteActive(idx.get('perma'), { nowMs: NOW }), true);
    assert.equal(isMuteActive(idx.get('unklar'), { nowMs: NOW }), true, 'Dauer unlesbar, still → aktiv');
    assert.equal(isMuteActive(idx.get('unklar'), { nowMs: NOW, lastMessageAt: NOW - 60000 }), false, 'Dauer unlesbar, schreibt wieder → vorbei');
    assert.equal(isMuteActive(undefined, { nowMs: NOW }), false);
    const f = muteFields(idx.get('vorbei'), { nowMs: NOW });
    assert.deepEqual([f.mutedLocal, f.mutedEver, f.muteExpired, f.mutePeriod], [false, true, true, '1 hour']);
  });

  it('Verdacht-Listen: abgelaufener Mute → normale Zeile, aktiver Mute → grau ans Ende; Wiederholungstäter bleibt', () => {
    const msgs = [];
    const spam = (user, start) => {
      for (let i = 0; i < 20; i++) msgs.push({ username: user, message: 'gz gz gz', timestamp: start + i * 60000 });
    };
    spam('mexxzi', NOW - 3 * H);
    spam('Smokahontas13', NOW - 3 * H + 1000);
    spam('Stumm', NOW - 6 * H);
    const muted = [row('mexxzi', NOW - 50 * H, '1 day'), row('Smokahontas13', NOW - 4 * H, '1 week'), row('Stumm', NOW - 2 * H, '1 week')];
    const opts = { mutedSet: new Set(muted.map((r) => r.user.toLowerCase())), warnedSet: new Set(), muteIndex: buildMuteIndex(muted), nowMs: NOW };
    const res = analyseMessages(msgs, opts);
    const by = Object.fromEntries(res.rows.map((r) => [r.username, r]));
    assert.equal(by.mexxzi.mutedLocal, false, 'Dauer vorbei');
    assert.equal(by.mexxzi.muteExpired, true);
    assert.equal(by.Smokahontas13.mutedLocal, false, 'schreibt nach dem Mute wieder → vorbei');
    assert.equal(by.Stumm.mutedLocal, true, 'Mute läuft, seitdem still');
    for (const r of [by.mexxzi, by.Smokahontas13, by.Stumm]) {
      assert.equal(r.repeatOffender, true);
      assert.equal(r.mutedEver, true);
    }
    assert.ok(by.mexxzi.chips.some((c) => c.label === 'Wiederholung (Mute)'));
    // gleiche Fälle landen im Bot-Bucket: nur der aktiv Gemutete rutscht ans Ende
    assert.deepEqual(res.enforcementBuckets.bot.map((r) => r.username), ['mexxzi', 'Smokahontas13', 'Stumm']);
    assert.equal(res.enforcementBuckets.bot[2].mutedLocal, true);
  });

  it('Chip: aktiv → „gemutet“, vorbei → „Mute abgelaufen“ mit Zeitpunkt, Dauer und Ende', () => {
    const active = RO.muteChipHtml({ mutedLocal: true, mutedEver: true, mutedAt: NOW - H, muteEndsAt: NOW + H, mutePeriod: '2 hours' });
    assert.match(active, /analyse-chip-muted/);
    assert.match(active, />gemutet</);
    const expired = RO.muteChipHtml({ mutedLocal: false, mutedEver: true, muteExpired: true, mutedAt: NOW - 50 * H, muteEndsAt: NOW - 26 * H, mutePeriod: '1 day' });
    assert.match(expired, /Mute abgelaufen/);
    assert.doesNotMatch(expired, /analyse-chip-muted/);
    assert.match(expired, /Gemutet am .* · Dauer 1 day · Ende /);
    assert.match(RO.muteChipHtml({ mutedEver: true, muteExpired: true, mutedAt: null }), /früher gemutet/);
    assert.equal(RO.muteChipHtml({ mutedLocal: false }), '');
  });
});
