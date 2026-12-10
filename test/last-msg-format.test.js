const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const F = require('../renderer/last-msg-format');
const { analyseMessages } = require('../lib/analyse/user-stats');

const NOW = new Date(2026, 11, 10, 14, 30, 0).getTime();

describe('Letzte Msg', () => {
  it('heute nur Uhrzeit, gestern „gestern“, sonst Datum, anderes Jahr mit Jahr', () => {
    assert.equal(F.formatLastMsg(new Date(2026, 11, 10, 14, 5).getTime(), NOW), '14:05');
    assert.equal(F.formatLastMsg(new Date(2026, 11, 10, 0, 1).getTime(), NOW), '00:01');
    assert.equal(F.formatLastMsg(new Date(2026, 11, 9, 22, 10).getTime(), NOW), 'gestern 22:10');
    assert.equal(F.formatLastMsg(new Date(2026, 11, 8, 13, 40).getTime(), NOW), '08.12. 13:40');
    assert.equal(F.formatLastMsg(new Date(2025, 11, 8, 13, 40).getTime(), NOW), '08.12.2025 13:40');
    assert.equal(F.formatLastMsg(new Date(2026, 0, 1, 9, 0).getTime(), new Date(2026, 0, 2, 8, 0).getTime()), 'gestern 09:00');
    assert.equal(F.formatLastMsg(new Date(2025, 11, 31, 23, 0).getTime(), new Date(2026, 0, 1, 8, 0).getTime()), 'gestern 23:00');
    assert.equal(F.formatLastMsg(NaN, NOW), '–');
  });

  it('Tooltip: volles Datum + „vor …“', () => {
    assert.equal(F.titleLastMsg(NOW - 5 * 60000, NOW), '10.12.2026, 14:25:00 · vor 5 min');
    assert.match(F.titleLastMsg(NOW - 3 * 3600000, NOW), /· vor 3 h$/);
    assert.match(F.titleLastMsg(NOW - 26 * 3600000, NOW), /· vor 1 Tag$/);
    assert.match(F.titleLastMsg(NOW - 5 * 86400000, NOW), /· vor 5 Tagen$/);
  });

  it('jede Verdacht-Zeile bringt den Zeitpunkt der letzten Nachricht mit', () => {
    const msgs = [];
    for (let i = 0; i < 20; i++) msgs.push({ username: 'Spammer', message: 'gz gz gz', timestamp: NOW - 3600000 + i * 60000 });
    const res = analyseMessages(msgs, { mutedSet: new Set(), warnedSet: new Set() });
    const row = res.rows.find((r) => r.username === 'Spammer');
    assert.equal(row.lastMessageAt, NOW - 3600000 + 19 * 60000);
    const inBucket = Object.values(res.enforcementBuckets).flat().find((r) => r.username === 'Spammer');
    assert.equal(inBucket.lastMessageAt, row.lastMessageAt);
  });
});
