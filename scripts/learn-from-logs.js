#!/usr/bin/env node
/**
 * Lernen aus den gesammelten Chat-Logs (nur Auswertung, ändert nichts in der App):
 *  - Was haben User in den 30 Minuten vor einem Mute geschrieben?
 *  - Wie oft hätte die „Auffällig“-Markierung (live-flag) das vorher erkannt?
 *  - Wie oft markiert sie normale User (Fehlalarme)?
 *  - Welche Wörter/Wortpaare kommen vor Mutes viel häufiger vor als sonst, werden aber nicht erkannt?
 *
 * node scripts/learn-from-logs.js [Datengrube/<site>-Ordner] [Ausgabe.md]
 * Standard-Ordner: %APPDATA%/stake-modhub/Datengrube/com
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { listChatLogFiles, loadMessagesFromFiles } = require('../lib/analyse/load-chat-logs');
const liveFlag = require('../lib/analyse/live-flag');
const { scoreLiveMessage } = liveFlag;
const RAW_SIGNALS = ['isCapsShout', 'isWrongLanguage', 'mentionsOtherCasino', 'hasContactOrLink', 'isAccountTradeAd', 'isHelpCry', 'isDrugTalk', 'isIllegalTalk', 'isUserTrivia'].filter((n) => typeof liveFlag[n] === 'function');
const { stripForDedupeKey, isCommunityShort } = require('../lib/analyse/dedupe');
const dataFiles = require('../lib/data-files');
require('../renderer/mod-policy'); // setzt global.StakeModPolicy (Mute-Timer 2026)
const Policy = global.StakeModPolicy;

const WINDOW_MS = 30 * 60000;
const TRIGGER_MS = 10 * 60000;
const ROLL = 30;
const MIN_SUPPORT_USERS = 6;

const MOD_MUTE_RE = /\bmuted\b|mute for|\bgemutet\b/i;
const CATS = [
  ['spam', /spam|nonsense|low\s*qu?al+i|low\s*quality|schlechte\s*chat|flood|wiederhol/i],
  ['begging', /bettel|begg|beg\b|asking for|rain|tip|betteln|schnorr/i],
  ['toxic', /toxic|toxisch|unangemessen|beleidig|insult|harass|hate|hass|rassis|racis|drohung|threat|verhalten|respect/i],
  ['werbung', /advert|werbung|promo|referral|ref\b|code|link|discord|telegram/i],
  ['caps', /caps|schrei/i],
  ['sprache', /language|sprache|english|englisch|deutsch/i],
  ['jumping', /jump/i]
];

/** Grund → Kategorie aus den Mute-Timern 2026 (wie im Mod-Fenster), sonst grobe Stichworte. */
function categorize(reason) {
  const r = String(reason || '');
  try {
    const cat = Policy && Policy.detectedReasonToCategory(r);
    if (cat) return cat;
  } catch {
    /* Fallback unten */
  }
  for (const [k, re] of CATS) if (re.test(r)) return k;
  return 'andere';
}

function keyOf(n) {
  return String(n || '')
    .replace(/^@/, '')
    .trim()
    .toLowerCase();
}

function parseDe(ts) {
  const m = String(ts || '').match(/(\d{1,2})\.(\d{1,2})\.(\d{4}),?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const t = new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0)).getTime();
  return Number.isFinite(t) ? t : null;
}

function pct(a, b) {
  if (!b) return '–';
  return `${((a / b) * 100).toFixed(1).replace('.', ',')} %`;
}

function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Wörter + Wortpaare für die Muster-Suche */
function grams(text) {
  const k = stripForDedupeKey(text).replace(/\d+/g, '#');
  const w = k.split(' ').filter((x) => x && x.length >= 2 && x !== '#');
  const out = new Set(w);
  for (let i = 0; i + 1 < w.length; i++) out.add(`${w[i]} ${w[i + 1]}`);
  return out;
}

function main() {
  const dir =
    process.argv[2] || path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'stake-modhub', 'Datengrube', 'com');
  const outFile = process.argv[3] || path.join(process.cwd(), `learn-report-${new Date().toISOString().slice(0, 10)}.md`);
  const t0 = Date.now();
  const files = listChatLogFiles(dir);
  if (!files.length) {
    console.error('Keine Chat-Logs in', dir);
    process.exit(1);
  }
  console.error(`${files.length} Log-Dateien, lade…`);
  const { messages } = loadMessagesFromFiles(files, {});
  const msgs = messages.filter((m) => Number.isFinite(m.timestamp) && m.username);
  msgs.sort((a, b) => a.timestamp - b.timestamp);
  console.error(`${msgs.length} Nachrichten geladen (${((Date.now() - t0) / 1000).toFixed(0)} s)`);

  // ---- Mutes sammeln ----
  const mutes = [];
  const { muted } = dataFiles.loadMutedWarned(dir);
  for (const r of muted) {
    const at = parseDe(r.timestamp);
    if (at && r.user) mutes.push({ user: keyOf(r.user), at, reason: r.message, cat: categorize(r.message), source: 'hub' });
  }
  // Mute-Ankündigungen von Mods im Chat („@user muted … for spam“)
  const modNames = new Set();
  for (const m of msgs) {
    const txt = String(m.message || '');
    if (!MOD_MUTE_RE.test(txt)) continue;
    const at = txt.match(/@([\wÀ-ɏ\d_]{2,})/);
    if (!at) continue;
    modNames.add(keyOf(m.username));
    mutes.push({ user: keyOf(at[1]), at: m.timestamp, reason: txt, cat: categorize(txt), source: 'chat', mod: keyOf(m.username) });
  }
  // Mods/Ankündiger nicht als normale User werten
  const announcers = new Map();
  for (const m of mutes) if (m.mod) announcers.set(m.mod, (announcers.get(m.mod) || 0) + 1);
  const mods = new Set([...announcers].filter(([, n]) => n >= 3).map(([k]) => k));
  const mutesClean = mutes.filter((m) => !mods.has(m.user) && (m.source === 'hub' || mods.has(m.mod)));
  // gleiche Person + fast gleiche Zeit (Hub + Ankündigung) nur einmal
  mutesClean.sort((a, b) => a.at - b.at);
  const dedup = [];
  const lastBy = new Map();
  for (const m of mutesClean) {
    const prev = lastBy.get(m.user);
    if (prev != null && m.at - prev < 5 * 60000) continue;
    lastBy.set(m.user, m.at);
    dedup.push(m);
  }
  const mutedUsers = new Set(dedup.map((m) => m.user));

  // ---- Live-Markierung für jede Nachricht (wie im Hub, mit Verlauf der letzten 30 Texte) ----
  const roll = new Map();
  const byUser = new Map();
  const flags = new Array(msgs.length);
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    const k = keyOf(m.username);
    let r = roll.get(k);
    if (!r) roll.set(k, (r = []));
    r.push(m.message);
    if (r.length > ROLL) r.shift();
    if (!r.times) r.times = [];
    r.times.push(m.timestamp);
    if (r.times.length > ROLL) r.times.shift();
    flags[i] = scoreLiveMessage({ username: m.username, message: m.message, kind: 'text', recentTexts: r, recentTimesMs: r.times, isModUser: mods.has(k) });
    if (!byUser.has(k)) byUser.set(k, []);
    byUser.get(k).push(i);
    if (i % 200000 === 0 && i) console.error(`  ${i} bewertet…`);
  }
  console.error(`Bewertung fertig (${((Date.now() - t0) / 1000).toFixed(0)} s)`);

  // ---- Grundrate: User, die nie gemutet wurden ----
  const tagClean = new Map();
  let cleanMsgs = 0;
  let cleanFlagged = 0;
  const cleanFlaggedUsers = new Set();
  const cleanUsers = new Set();
  for (let i = 0; i < msgs.length; i++) {
    const k = keyOf(msgs[i].username);
    if (mutedUsers.has(k) || mods.has(k)) continue;
    cleanMsgs++;
    cleanUsers.add(k);
    const f = flags[i];
    if (f) {
      cleanFlagged++;
      cleanFlaggedUsers.add(k);
      for (const t of f.tags) tagClean.set(t, (tagClean.get(t) || 0) + 1);
    }
  }

  // ---- Vor dem Mute ----
  const perCat = new Map();
  const tagPre = new Map();
  let preMsgs = 0;
  const leadMin = [];
  const preIdx = [];
  const catOfIdx = new Map();
  for (const mu of dedup) {
    const idx = byUser.get(mu.user) || [];
    const win = idx.filter((i) => msgs[i].timestamp <= mu.at + 60000 && msgs[i].timestamp >= mu.at - WINDOW_MS);
    const c = perCat.get(mu.cat) || { mutes: 0, covered: 0, windowHit: 0, triggerHit: 0, hasTrigger: 0 };
    c.mutes++;
    if (win.length) {
      c.covered++;
      const flagged = win.filter((i) => flags[i]);
      if (flagged.length) {
        c.windowHit++;
        leadMin.push((mu.at - msgs[flagged[0]].timestamp) / 60000);
      }
      const last = win[win.length - 1];
      if (mu.at - msgs[last].timestamp <= TRIGGER_MS) {
        c.hasTrigger++;
        if (flags[last]) c.triggerHit++;
      }
      for (const i of win) {
        preMsgs++;
        preIdx.push(i);
        catOfIdx.set(i, mu.cat);
        const f = flags[i];
        if (f) for (const t of f.tags) tagPre.set(t, (tagPre.get(t) || 0) + 1);
      }
    }
    perCat.set(mu.cat, c);
  }

  // ---- Rohsignale: einzelne Erkenner direkt an jeder Nachricht messen (auch wenn sie allein nicht markieren) ----
  const rawPre = new Map();
  const rawClean = new Map();
  const rawCatHit = new Map(); // signal → Map(cat → Set(muteKey))
  const rawExPre = new Map();
  const rawExClean = new Map();
  const preIdxSet = new Set(preIdx);
  const rawOf = (text) => RAW_SIGNALS.filter((n) => {
    try { return !!liveFlag[n](text); } catch { return false; }
  });
  for (const i of preIdx) {
    const m = msgs[i];
    for (const n of rawOf(m.message)) {
      rawPre.set(n, (rawPre.get(n) || 0) + 1);
      const cat = catOfIdx.get(i);
      if (!rawCatHit.has(n)) rawCatHit.set(n, new Map());
      const cm = rawCatHit.get(n);
      if (!cm.has(cat)) cm.set(cat, new Set());
      cm.get(cat).add(keyOf(m.username));
      if (!rawExPre.has(n)) rawExPre.set(n, []);
      if (rawExPre.get(n).length < 20) rawExPre.get(n).push(`${cat}: ${String(m.message).slice(0, 110)}`);
    }
  }
  for (let i = 0; i < msgs.length; i++) {
    if (preIdxSet.has(i)) continue;
    const k = keyOf(msgs[i].username);
    if (mutedUsers.has(k) || mods.has(k)) continue;
    for (const n of rawOf(msgs[i].message)) {
      rawClean.set(n, (rawClean.get(n) || 0) + 1);
      if (!rawExClean.has(n)) rawExClean.set(n, []);
      const ex = rawExClean.get(n);
      // gleichmäßig über die Zeit verteilt: jede 50. Fundstelle, max. 20
      const cnt = rawClean.get(n);
      if (ex.length < 20 && (cnt <= 5 || cnt % 50 === 0)) ex.push(String(msgs[i].message).slice(0, 110));
    }
  }
  const catMutes = new Map([...perCat].map(([k, c]) => [k, c.covered]));

  // ---- Muster-Suche: was steht vor Mutes oft, sonst selten? ----
  const preCount = new Map(); // gram → { n, users:Set, flagged, ex:[] }
  for (const i of preIdx) {
    const m = msgs[i];
    if (isCommunityShort(m.message)) continue;
    for (const g of grams(m.message)) {
      let e = preCount.get(g);
      if (!e) preCount.set(g, (e = { n: 0, users: new Set(), flagged: 0, ex: [], cats: new Map() }));
      e.n++;
      e.users.add(keyOf(m.username));
      if (flags[i]) e.flagged++;
      const cat = catOfIdx.get(i);
      e.cats.set(cat, (e.cats.get(cat) || 0) + 1);
      if (e.ex.length < 3 && String(m.message).length <= 120) e.ex.push(String(m.message).replace(/\|/g, '/'));
    }
  }
  const candidates = [...preCount].filter(([, e]) => e.users.size >= MIN_SUPPORT_USERS);
  const candSet = new Set(candidates.map(([g]) => g));
  const cleanCount = new Map();
  for (let i = 0; i < msgs.length; i++) {
    const k = keyOf(msgs[i].username);
    if (mutedUsers.has(k) || mods.has(k)) continue;
    if (isCommunityShort(msgs[i].message)) continue;
    for (const g of grams(msgs[i].message)) if (candSet.has(g)) cleanCount.set(g, (cleanCount.get(g) || 0) + 1);
  }
  const patterns = candidates
    .map(([g, e]) => {
      const pPre = (e.n + 0.5) / (preMsgs + 1);
      const pClean = ((cleanCount.get(g) || 0) + 0.5) / (cleanMsgs + 1);
      const topCat = [...e.cats].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
      return { g, n: e.n, users: e.users.size, clean: cleanCount.get(g) || 0, lift: pPre / pClean, flaggedShare: e.flagged / e.n, ex: e.ex, topCat };
    })
    .filter((p) => p.lift >= 4)
    .sort((a, b) => b.lift * Math.log(b.users) - a.lift * Math.log(a.users));
  const gaps = patterns.filter((p) => p.flaggedShare < 0.3).slice(0, 50);
  const known = patterns.filter((p) => p.flaggedShare >= 0.3).slice(0, 20);

  // ---- Bericht ----
  const days = new Set(msgs.map((m) => new Date(m.timestamp).toDateString())).size;
  const L = [];
  L.push(`# Lernbericht Chat-Logs (${new Date().toLocaleDateString('de-DE')})`, '');
  L.push(`Ordner: \`${dir}\``, '');
  L.push(
    `- **${msgs.length.toLocaleString('de-DE')}** Nachrichten an ${days} Tagen, ${new Date(msgs[0].timestamp).toLocaleDateString('de-DE')} bis ${new Date(
      msgs[msgs.length - 1].timestamp
    ).toLocaleDateString('de-DE')}`
  );
  L.push(
    `- **${dedup.length}** Mutes (${dedup.filter((m) => m.source === 'hub').length} aus der Mute-Liste, ${dedup.filter((m) => m.source === 'chat').length} aus Mod-Ankündigungen im Chat), ${mutedUsers.size} verschiedene User`
  );
  L.push(`- Erkannte Mods (Ankündiger): ${[...mods].join(', ') || '–'}`, '');

  L.push('## Hätte die „Auffällig“-Markierung es vorher gesehen?', '');
  L.push('| Grund | Mutes | mit Log davor | ≥1 Nachricht markiert (30 min) | letzte Nachricht markiert |');
  L.push('|---|---:|---:|---:|---:|');
  const catRows = [...perCat].sort((a, b) => b[1].mutes - a[1].mutes);
  let tot = { mutes: 0, covered: 0, windowHit: 0, triggerHit: 0, hasTrigger: 0 };
  for (const [k, c] of catRows) {
    L.push(`| ${k} | ${c.mutes} | ${c.covered} | ${pct(c.windowHit, c.covered)} | ${pct(c.triggerHit, c.hasTrigger)} |`);
    for (const f of Object.keys(tot)) tot[f] += c[f];
  }
  L.push(`| **alle** | ${tot.mutes} | ${tot.covered} | ${pct(tot.windowHit, tot.covered)} | ${pct(tot.triggerHit, tot.hasTrigger)} |`, '');
  const lm = median(leadMin);
  if (lm != null) L.push(`Wenn markiert: erste Markierung im Median **${lm.toFixed(1).replace('.', ',')} min** vor dem Mute.`, '');

  L.push('## Fehlalarme bei nie gemuteten Usern', '');
  L.push(
    `- ${pct(cleanFlagged, cleanMsgs)} ihrer Nachrichten werden markiert (${cleanFlagged.toLocaleString('de-DE')} von ${cleanMsgs.toLocaleString('de-DE')}), das sind ${(
      cleanFlagged / days
    ).toFixed(0)} pro Tag`
  );
  L.push(`- ${pct(cleanFlaggedUsers.size, cleanUsers.size)} dieser User werden mindestens einmal markiert`, '');

  L.push('## Markierungen im Vergleich', '');
  L.push('Wie viel häufiger ein Tag vor Mutes vorkommt als bei normalen Usern (Trefferquote je Nachricht).', '');
  L.push('| Tag | vor Mute | normal | Faktor |');
  L.push('|---|---:|---:|---:|');
  const tags = new Set([...tagPre.keys(), ...tagClean.keys()]);
  for (const t of [...tags].sort((a, b) => (tagPre.get(b) || 0) - (tagPre.get(a) || 0))) {
    const a = (tagPre.get(t) || 0) / Math.max(1, preMsgs);
    const b = (tagClean.get(t) || 0) / Math.max(1, cleanMsgs);
    L.push(`| ${t} | ${pct(tagPre.get(t) || 0, preMsgs)} | ${pct(tagClean.get(t) || 0, cleanMsgs)} | ${b ? (a / b).toFixed(1).replace('.', ',') : '∞'}× |`);
  }
  L.push('');

  L.push('## Rohsignale (einzelne Erkenner, auch ohne Markierung)', '');
  L.push('Jeder Erkenner direkt an jeder Nachricht: Anteil vor Mutes (30 min) gegen nie gemutete User, dazu Treffer pro Tag bei normalen Usern.', '');
  L.push('| Erkenner | vor Mute | normal | Faktor | normal/Tag | stärkste Gründe (User mit Treffer / Mutes mit Log) |');
  L.push('|---|---:|---:|---:|---:|---|');
  for (const n of RAW_SIGNALS) {
    const a = (rawPre.get(n) || 0) / Math.max(1, preMsgs);
    const b = (rawClean.get(n) || 0) / Math.max(1, cleanMsgs);
    const cats = [...(rawCatHit.get(n) || new Map())]
      .map(([c, set]) => [c, set.size, catMutes.get(c) || 0])
      .sort((x, y) => y[1] - x[1])
      .slice(0, 4)
      .map(([c, h, t]) => `${c} ${h}/${t}`)
      .join(', ');
    L.push(`| ${n} | ${rawPre.get(n) || 0} (${pct(rawPre.get(n) || 0, preMsgs)}) | ${rawClean.get(n) || 0} (${pct(rawClean.get(n) || 0, cleanMsgs)}) | ${b ? (a / b).toFixed(1).replace('.', ',') : '∞'}× | ${((rawClean.get(n) || 0) / days).toFixed(1).replace('.', ',')} | ${cats || '–'} |`);
  }
  L.push('');
  for (const n of RAW_SIGNALS) {
    L.push(`### ${n}: Beispiele vor Mute`, '');
    for (const x of rawExPre.get(n) || []) L.push(`- ${x.replace(/\|/g, '/')}`);
    L.push('', `### ${n}: Beispiele bei normalen Usern`, '');
    for (const x of rawExClean.get(n) || []) L.push(`- ${x.replace(/\|/g, '/')}`);
    L.push('');
  }

  L.push('## Unerkannte Muster vor Mutes', '');
  L.push(
    `Wörter/Wortpaare, die vor Mutes mindestens 4× häufiger sind als sonst, bei ≥ ${MIN_SUPPORT_USERS} verschiedenen gemuteten Usern vorkommen und heute zu < 30 % markiert werden.`,
    ''
  );
  L.push('| Muster | Faktor | User | vor Mute | normal | markiert | häufigster Grund | Beispiele |');
  L.push('|---|---:|---:|---:|---:|---:|---|---|');
  for (const p of gaps) {
    L.push(
      `| \`${p.g}\` | ${p.lift.toFixed(0)}× | ${p.users} | ${p.n} | ${p.clean} | ${pct(p.flaggedShare * p.n, p.n)} | ${p.topCat} | ${p.ex.map((x) => x.slice(0, 70)).join(' / ')} |`
    );
  }
  L.push('', '## Schon gut erkannte Muster', '');
  L.push('| Muster | Faktor | User | markiert |');
  L.push('|---|---:|---:|---:|');
  for (const p of known) L.push(`| \`${p.g}\` | ${p.lift.toFixed(0)}× | ${p.users} | ${pct(p.flaggedShare * p.n, p.n)} |`);
  L.push('', `_Laufzeit ${((Date.now() - t0) / 1000).toFixed(0)} s_`);

  fs.writeFileSync(outFile, L.join('\n'), 'utf8');
  const json = {
    messages: msgs.length,
    days,
    mutes: dedup.length,
    perCat: Object.fromEntries(perCat),
    cleanMsgs,
    cleanFlagged,
    preMsgs,
    tagPre: Object.fromEntries(tagPre),
    tagClean: Object.fromEntries(tagClean),
    rawPre: Object.fromEntries(rawPre),
    rawClean: Object.fromEntries(rawClean),
    gaps: gaps.map(({ ex, ...p }) => p)
  };
  fs.writeFileSync(outFile.replace(/\.md$/, '.json'), JSON.stringify(json, null, 2), 'utf8');
  console.error(`Fertig: ${outFile}`);
}

main();
