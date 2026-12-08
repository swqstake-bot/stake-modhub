const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  detectBotSuspects,
  analyseTiming,
  analyseRepetition,
  detectPhraseCycles,
  templateKey
} = require('../lib/analyse/bot-detect');
const { runBotScan } = require('../lib/analyse/bot-scan');

const T0 = new Date(2026, 11, 8, 8, 0, 0).getTime();

function rng(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function series(username, n, gapFn, textFn, start = T0) {
  const out = [];
  let t = start;
  for (let i = 0; i < n; i++) {
    t += gapFn(i) * 1000;
    out.push({ username, message: textFn(i), timestamp: Math.round(t / 1000) * 1000 });
  }
  return out;
}

/** Menschlicher Chatter: Gesprächs-Bursts, lange Pausen, abwechslungsreiche Texte. */
function human(username, seed, n = 80) {
  const r = rng(seed);
  const words = ['jo', 'krass', 'wer spielt was', 'gleich fußball', 'nice multi', 'heute läuft nix', 'bonus kommt', 'haha',
    'was für ein slot', 'bin gleich weg', 'wie viel hast du', 'nee lass mal', 'stark', 'puh', 'ich geh essen', 'wieder da'];
  return series(
    username,
    n,
    () => (r() < 0.6 ? 5 + r() * 60 : r() < 0.8 ? 120 + r() * 600 : 900 + r() * 3600),
    (i) => `${words[Math.floor(r() * words.length)]}${r() < 0.3 ? ' @kumpel' + i : ''}${r() < 0.4 ? ' ' + Math.floor(r() * 100) : ''}`
  );
}

describe('bot-detect: Takt', () => {
  it('erkennt exakten 5-min-Takt über Stunden', () => {
    const r = rng(1);
    const ts = series('b', 40, () => 300 + r() * 2 - 1, () => 'x').map((m) => m.timestamp);
    const t = analyseTiming(ts);
    assert.ok(t.runLength >= 30, `runLength ${t.runLength}`);
    assert.ok(Math.abs(t.runPeriodSec - 300) <= 2);
    assert.ok(t.score >= 45);
  });

  it('zählt ausgelassene Posts (2× Takt) zur Serie', () => {
    const ts = series('b', 30, (i) => (i % 5 === 2 ? 1200 : 600), () => 'x').map((m) => m.timestamp);
    const t = analyseTiming(ts);
    assert.equal(t.runLength, 29);
    assert.ok(t.runSkips >= 5);
  });

  it('erkennt Zufallstakt 18–28 min über das ±30-%-Band', () => {
    const r = rng(3);
    const ts = series('b', 22, () => 18 * 60 + r() * 600, () => 'x').map((m) => m.timestamp);
    const t = analyseTiming(ts);
    assert.ok(t.bandShare >= 0.8, `band ${t.bandShare}`);
    assert.ok(t.score >= 35);
  });

  it('bewertet menschliche Abstände nicht', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const t = analyseTiming(human('h', seed).map((m) => m.timestamp));
      assert.ok(t.score < 22, `seed ${seed}: score ${t.score}`);
    }
  });

  it('kein Urteil bei zu wenig Daten', () => {
    const ts = series('b', 6, () => 300, () => 'x').map((m) => m.timestamp);
    assert.equal(analyseTiming(ts).score, 0);
  });
});

describe('bot-detect: Muster', () => {
  it('Vorlage vereinheitlicht Zahlen, Mentions, Bet-IDs und Emojis', () => {
    assert.equal(templateKey('Free 150$ code SPIN123 🔥🔥'), templateKey('free 990$ code SPIN77'));
    assert.equal(templateKey('@max gz zum 500x'), templateKey('@moritz gz zum 1200x'));
    assert.equal(templateKey('casino:123456789012'), '#bet');
  });

  it('erkennt fast gleiche Nachrichten als eine Vorlage', () => {
    const msgs = series('b', 12, () => 60, (i) =>
      i % 2 ? 'Wer mag mir 5$ tippen bitte bin pleite' : 'Wer mag mir 5 $ tippen? bitte, bin pleite!!'
    );
    const r = analyseRepetition(msgs);
    assert.equal(r.topClusterSize, 12);
    assert.ok(r.score >= 40);
  });

  it('ignoriert gz/gg/moin und reine Bet-Shares', () => {
    const msgs = series('h', 20, () => 60, (i) => (i % 2 ? 'gz' : `casino:${100000000000 + i}`));
    assert.equal(analyseRepetition(msgs).score, 0);
  });

  it('erkennt abgearbeitete Satzlisten', () => {
    const list = ['Schmutz ey', 'eh nech', 'gz', 'geht so', 'viel glück'];
    const msgs = series('b', 20, () => 1300, (i) => list[i % list.length]);
    const c = detectPhraseCycles(msgs);
    assert.ok(c.repeats >= 4, `repeats ${c.repeats}`);
  });
});

describe('bot-detect: Gesamt', () => {
  it('findet Bots zwischen echten Usern und keine Menschen', () => {
    const r = rng(9);
    const msgs = [];
    for (let i = 0; i < 40; i++) msgs.push(...human(`user${i}`, 100 + i));
    msgs.push(...series('PromoBot', 90, () => 60 + r() * 30, () => `Free ${Math.floor(r() * 900)}$ bonus code SPIN${Math.floor(r() * 9999)}`));
    msgs.push(...series('Farmer', 22, () => 18 * 60 + r() * 600, (i) => ['moin', 'läuft heute', 'gz', 'na wie läufts', 'gute nacht bald'][i % 5]));
    msgs.push(...series('Clock', 40, () => 300 + r() * 2, (i) => ['lets go', 'wer zockt was', 'bin dabei', 'hoffe auf rain'][i % 4]));
    const res = detectBotSuspects(msgs);
    const names = res.suspects.map((s) => s.username);
    assert.deepEqual([...names].sort(), ['Clock', 'Farmer', 'PromoBot']);
    for (const s of res.suspects) {
      assert.ok(['mittel', 'hoch'].includes(s.level), `${s.username}: ${s.level}`);
      assert.ok(s.reasons.length >= 1);
      assert.ok(s.samples.length >= 1);
    }
  });

  it('überspringt System-Nachrichten und ignorierte User', () => {
    const msgs = [
      ...series('Trivia', 40, () => 300, () => 'Frage 1'),
      ...series('x', 40, () => 300, () => '[BOT] something'),
      ...series('Clock', 40, () => 300, () => 'same text here')
    ];
    assert.equal(detectBotSuspects(msgs, { ignoreUsers: new Set(['clock']) }).suspects.length, 0);
    assert.equal(detectBotSuspects(msgs).suspects.length, 1);
  });
});

describe('bot-scan: Chat-CSV', () => {
  it('liest die letzten N Stunden aus Datengrube', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botscan-'));
    const now = new Date(2026, 11, 8, 14, 0, 0).getTime();
    const day = new Date(now);
    const fname = `${day.getDate()}${day.getMonth() + 1}${day.getFullYear()}Chat_de.csv`;
    const lines = ['Date;User;Message'];
    for (let i = 0; i < 30; i++) {
      const ts = new Date(now - 5 * 3600000 + i * 600000);
      lines.push(`${ts.toLocaleString('de-DE')};Clock;Follow me for daily giveaways`);
    }
    lines.push(`${new Date(now - 30 * 3600000).toLocaleString('de-DE')};Alt;zu alt`);
    fs.writeFileSync(path.join(dir, fname), lines.join('\n'));
    const res = runBotScan(dir, { hours: 6, nowMs: now });
    assert.equal(res.ok, true);
    assert.equal(res.messages, 30);
    assert.equal(res.suspects[0]?.username, 'Clock');
    const empty = runBotScan(dir, { hours: 1, nowMs: now + 48 * 3600000 });
    assert.equal(empty.suspects.length, 0);
  });
});
