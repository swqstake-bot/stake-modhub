const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseRainCsv, loadRainsReceived, rainYieldMedian, describeYield } = require('../lib/analyse/rain-yield');
const { runBotScan } = require('../lib/analyse/bot-scan');
const { botHistory, clearBotHistoryCache } = require('../lib/analyse/bot-history');

const de = (ms) => new Date(ms).toLocaleString('de-DE');
const fileDay = (ms) => new Date(ms).toLocaleDateString('de-DE').replace(/\./g, '');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-rain-'));
}

describe('rain-yield', () => {
  it('parst Rain-CSV nach Header, Empfänger klein und ohne @', () => {
    const rows = parseRainCsv(
      'Date;Giver;Amount;Currency;RecipientCount;Recipients;Summary\n' +
        '8.12.2026, 10:00:00;Max;5;usdt;2;@Anna, Bob;Max (5 USD)\n'
    );
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0].recipients, ['anna', 'bob']);
    assert.ok(Number.isFinite(rows[0].timestamp));
  });

  it('Median und Auffälligkeit', () => {
    const counts = new Map([
      ['a', 100],
      ['b', 100],
      ['c', 100],
      ['farm', 50],
      ['kurz', 2]
    ]);
    const rains = new Map([
      ['a', 4],
      ['b', 5],
      ['c', 6],
      ['farm', 10],
      ['kurz', 2]
    ]);
    const med = rainYieldMedian(counts, rains, 8);
    assert.equal(med, 0.055);
    const y = describeYield(10, 50, med);
    assert.equal(y.high, true);
    assert.equal(describeYield(5, 100, med).high, false);
  });

  it('lädt Rains im Zeitfenster, doppelte Zeilen nur einmal', () => {
    const dir = tmpDir();
    const now = Date.now();
    const body =
      'Date;Giver;Amount;Currency;RecipientCount;Recipients;Summary\n' +
      `${de(now - 3600000)};Max;5;usdt;2;Anna, Bob;x\n` +
      `${de(now - 5 * 86400000)};Max;5;usdt;1;Anna;alt\n`;
    fs.writeFileSync(path.join(dir, `${fileDay(now)}Rain_de.csv`), body);
    fs.writeFileSync(path.join(dir, 'Rain_de.csv'), body);
    const r = loadRainsReceived(dir, now - 6 * 3600000, now);
    assert.equal(r.rains, 1);
    assert.equal(r.byUser.get('anna'), 1);
  });
});

describe('Bot-Scan mit Rain und Verlauf', () => {
  function writeBotDay(dir, endMs) {
    const lines = ['Date;User;Message'];
    // Bot: alle 120 s die gleiche Nachricht über 3 h
    for (let t = endMs - 3 * 3600000; t <= endMs - 60000; t += 120000) lines.push(`${de(t)};Botty;wer will rain? ich bin da`);
    // Menschen: unregelmäßig
    let t = endMs - 3 * 3600000;
    let i = 0;
    while (t < endMs - 60000) {
      t += 30000 + ((i * 7919) % 400) * 1000;
      lines.push(`${de(t)};Mensch${i % 3};nachricht nummer ${i} über ${['slots', 'bonus', 'fußball', 'wetter'][i % 4]} ${i * 13}`);
      i++;
    }
    fs.writeFileSync(path.join(dir, `${fileDay(endMs - 60000)}Chat_de.csv`), lines.join('\n'));
  }

  it('Rain-Spalte und 7-Tage-Verlauf', () => {
    const dir = tmpDir();
    const now = new Date();
    now.setHours(20, 0, 0, 0);
    const nowMs = now.getTime();
    writeBotDay(dir, nowMs);
    writeBotDay(dir, nowMs - 86400000);
    const rainLines = ['Date;Giver;Amount;Currency;RecipientCount;Recipients;Summary'];
    for (let k = 0; k < 30; k++) {
      const recips = k < 1 ? 'Botty, Mensch0, Mensch1, Mensch2' : 'Botty';
      rainLines.push(`${de(nowMs - (k + 1) * 300000)};Giver;1;usdt;1;${recips};x`);
    }
    fs.writeFileSync(path.join(dir, `${fileDay(nowMs)}Rain_de.csv`), rainLines.join('\n'));

    const res = runBotScan(dir, { hours: 6, nowMs });
    const bot = res.suspects.find((s) => s.username === 'Botty');
    assert.ok(bot, 'Bot erkannt');
    assert.equal(bot.rain.received, 30);
    assert.ok(Number.isFinite(res.rainMedian));
    assert.equal(bot.rain.high, true);
    assert.ok(bot.reasons.some((r) => /Rain-Ausbeute/.test(r)));

    clearBotHistoryCache();
    const h = botHistory(dir, ['Botty', 'Mensch0', 'Niemand'], { days: 7, nowMs });
    assert.equal(h.days.length, 7);
    const b = h.users.botty;
    assert.ok(b[6].score >= 35, 'heute auffällig');
    assert.ok(b[5].score >= 35, 'gestern auffällig');
    assert.equal(b[4].score, null);
    assert.equal(h.days[4].hasLog, false);
    assert.equal(h.users.niemand[6].messages, 0);
  });
});
