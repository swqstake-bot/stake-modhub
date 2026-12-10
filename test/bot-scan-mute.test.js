const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runBotScan, parseMuteTimestamp } = require('../lib/analyse/bot-scan');

const NOW = new Date(2026, 11, 8, 14, 0, 0).getTime();
const at = (h, m = 0) => new Date(2026, 11, 8, h, m, 0).getTime();
const de = (ms) => new Date(ms).toLocaleString('de-DE');

/** Bot-Muster: alle 5 min derselbe Text von from bis to (einschließlich) */
function botLines(user, from, to, text = 'Follow me for daily giveaways') {
  const out = [];
  for (let t = from; t <= to; t += 5 * 60000) out.push(`${de(t)};${user};${text}`);
  return out;
}

function scan(chatLines, muteLines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botscan-mute-'));
  const d = new Date(NOW);
  fs.writeFileSync(path.join(dir, `${d.getDate()}${d.getMonth() + 1}${d.getFullYear()}Chat_de.csv`), ['Date;User;Message', ...chatLines].join('\n'));
  fs.writeFileSync(path.join(dir, 'Muted_Users.csv'), ['Timestamp;User;MuteMessage;Period', ...muteLines].join('\n'));
  return runBotScan(dir, { hours: 6, nowMs: NOW });
}

const find = (res, name) => res.suspects.find((s) => s.username === name);

describe('bot-scan: Mutes', () => {
  it('liest den Zeitstempel aus Muted_Users.csv (de-DE, Ortszeit)', () => {
    assert.equal(parseMuteTimestamp('8.12.2026, 11:05:00'), at(11, 5));
    assert.equal(parseMuteTimestamp('03.07.2026, 22:44:09'), new Date(2026, 6, 3, 22, 44, 9).getTime());
    assert.equal(parseMuteTimestamp('kaputt'), null);
    assert.equal(parseMuteTimestamp(''), null);
  });

  it('(a) nach der letzten Nachricht gemutet, Mute läuft noch → erledigt, ganz unten, zählt nicht', () => {
    const res = scan(
      [...botLines('Clock', at(8, 30), at(11, 0)), ...botLines('Other', at(8, 32), at(13, 0), 'Join my referral now')],
      [`${de(at(11, 5))};Clock;Begging;1 day`]
    );
    const s = find(res, 'Clock');
    assert.ok(s, 'bleibt nachschlagbar');
    assert.equal(s.muteState, 'handled');
    assert.equal(s.mutedAt, at(11, 5));
    assert.equal(res.suspects[res.suspects.length - 1].username, 'Clock');
    assert.equal(res.handledMuted, 1);
    assert.equal(s.mutedLocal, true);
    assert.equal(find(res, 'Other').muteState, null);
  });

  it('(a2) gemutet, Mute schon abgelaufen, seitdem still → alte Nachrichten abgehakt, taucht nicht auf', () => {
    const res = scan(botLines('Clock', at(8, 30), at(11, 0)), [`${de(at(11, 5))};Clock;Begging;10 minutes`]);
    assert.equal(find(res, 'Clock'), undefined);
    assert.equal(res.handledMuted, 0);
  });

  it('(a3) dauerhaft gemutet → bleibt erledigt', () => {
    const res = scan(botLines('Clock', at(8, 30), at(11, 0)), [`${de(at(11, 5))};Clock;Begging;indefinite`]);
    assert.equal(find(res, 'Clock').muteState, 'handled');
  });

  it('(b) nach dem Mute wieder im Muster → wieder auffällig, bewertet nur die neuen Nachrichten', () => {
    const before = botLines('Clock', at(8, 30), at(10, 0));
    const after = botLines('Clock', at(10, 30), at(13, 30));
    const res = scan([...before, ...after], [`${de(at(10, 5))};Clock;Begging;10 minutes`]);
    const s = find(res, 'Clock');
    assert.ok(s, 'wieder verdächtig');
    assert.equal(s.muteState, 'again');
    assert.equal(s.messages, after.length);
    assert.ok(s.firstAt > at(10, 5));
    assert.ok(s.reasons.some((r) => /Nach dem Mute wieder auffällig/.test(r)));
    assert.equal(res.handledMuted, 0);
  });

  it('(c) nach dem Mute nur wenige normale Nachrichten → nicht verdächtig', () => {
    const normal = ['jo', 'krass multi', 'wer spielt was', 'bin gleich weg'].map((t, i) => `${de(at(12, 7 * i + 3))};Clock;${t}`);
    const res = scan([...botLines('Clock', at(8, 30), at(11, 0)), ...normal], [`${de(at(11, 5))};Clock;Begging;10 minutes`]);
    assert.equal(find(res, 'Clock'), undefined);
  });

  it('(d) alter Mute vor dem Zeitfenster → normal gezählt, nicht grau, Hinweis „Mute abgelaufen“', () => {
    const res = scan(botLines('Clock', at(8, 30), at(13, 30)), [`${de(at(8) - 2 * 86400000)};Clock;Begging;1 day`]);
    const s = find(res, 'Clock');
    assert.ok(s);
    assert.equal(s.muteState, 'earlier');
    assert.equal(s.mutedLocal, false);
    assert.equal(s.mutedEver, true);
    assert.equal(s.muteExpired, true);
    assert.equal(s.muteEndsAt, at(8) - 86400000);
    assert.equal(res.handledMuted, 0);
  });

  it('unlesbarer Zeitstempel → normal bewertet, nicht grau, nur „früher gemutet“', () => {
    const res = scan(botLines('Clock', at(8, 30), at(11, 0)), ['kaputt;Clock;Begging;10 minutes']);
    const s = find(res, 'Clock');
    assert.ok(s);
    assert.equal(s.mutedLocal, false);
    assert.equal(s.mutedEver, true);
    assert.equal(s.muteState, 'earlier');
  });
});
