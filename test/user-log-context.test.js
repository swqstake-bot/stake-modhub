const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { getUserLogContext, chatFileNameFor } = require('../lib/analyse/user-log-context');
const { captureMuteEvidence, listMuteEvidence } = require('../lib/mute-evidence-store');
const { parseFilenameDayKey, listChatLogFiles } = require('../lib/analyse/load-chat-logs');
const ME = require('../renderer/mute-evidence');

function writeDay(dir, dayMs, rows) {
  const lines = ['Date;User;Message', ...rows.map(([ms, u, m]) => `${new Date(ms).toLocaleString('de-DE')};${u};${m}`)];
  fs.writeFileSync(path.join(dir, chatFileNameFor(dayMs, 'com')), lines.join('\n'));
}

describe('user-log-context (Appeal-Beweise)', () => {
  it('liefert Nachrichten des Users und Erwähnungen im Fenster vor dem Mute', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ulc-'));
    const mute = new Date(2026, 11, 1, 14, 0, 0).getTime(); // 1.12. → Datei „1122026“ (mehrdeutig mit 11.2.)
    writeDay(dir, mute, [
      [mute - 40 * 60000, 'Spammer', 'zu früh'],
      [mute - 20 * 60000, 'Spammer', 'gib mir rain bitte'],
      [mute - 15 * 60000, 'Anna', '@Spammer hör auf zu betteln'],
      [mute - 10 * 60000, 'Bob', 'egal'],
      [mute - 5 * 60000, 'spammer', 'bitte bitte'],
      [mute + 60 * 60000, 'Spammer', 'nach dem fenster']
    ]);
    const [w] = getUserLogContext(dir, 'Spammer', [{ atMs: mute, beforeMin: 30, afterMin: 5 }]);
    assert.equal(w.hasLog, true);
    assert.deepEqual(w.lines.map((l) => l.message), ['gib mir rain bitte', '@Spammer hör auf zu betteln', 'bitte bitte']);
    assert.equal(w.lines[1].own, false);
    // Beweis beim Mute sichern und wieder auflisten
    const saved = captureMuteEvidence(dir, { username: '@Spammer', reason: 'Begging', period: '1 hour', atMs: mute, site: 'com' });
    assert.equal(saved.lines.length, 3);
    assert.equal(saved.hasLog, true);
    const list = listMuteEvidence(dir, 'spammer');
    assert.equal(list.length, 1);
    assert.equal(list[0].reason, 'Begging');
    const text = ME.entryToText(list[0]);
    assert.match(text, /^Mute 01\.12\.2026 14:00 · Begging · 1 hour · Hub — Spammer/);
    assert.match(text, /\[Anna\] @Spammer hör auf zu betteln/);
    assert.equal(listMuteEvidence(dir, 'Anna').length, 0);
    const none = getUserLogContext(dir, 'Spammer', [{ atMs: mute + 30 * 86400000 }]);
    assert.equal(none[0].hasLog, false);
  });

  it('mehrdeutige Dateinamen werden über das Änderungsdatum aufgelöst', () => {
    const nov1 = new Date(2026, 10, 1, 22, 0).getTime();
    const jan11 = new Date(2026, 0, 11, 22, 0).getTime();
    assert.equal(parseFilenameDayKey('1112026Chat_de.csv', nov1).dateKey, '2026-11-01');
    assert.equal(parseFilenameDayKey('1112026Chat_de.csv', jan11).dateKey, '2026-01-11');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amb-'));
    const f = path.join(dir, '1122026Chat_de.csv');
    fs.writeFileSync(f, 'Date;User;Message\n');
    const dec1 = new Date(2026, 11, 1, 23, 0).getTime() / 1000;
    fs.utimesSync(f, dec1, dec1);
    assert.equal(listChatLogFiles(dir)[0].dateKey, '2026-12-01');
  });

  it('ohne Chat-Log wird trotzdem ein Eintrag gespeichert', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ev-'));
    const e = captureMuteEvidence(dir, { username: 'X', reason: 'Spam', period: '1 day', site: 'com' });
    assert.equal(e.hasLog, false);
    assert.match(ME.entryToText(e), /Chat-Log war aus/);
  });
});
