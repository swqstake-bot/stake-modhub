'use strict';
/**
 * Bot-Verdacht: erkennt User mit maschinenartigem Verhalten im Live-Chat.
 *
 * Zwei unabhängige Signalgruppen (pro User, im gewählten Zeitfenster):
 *  1. Takt  — gleichmäßige Abstände zwischen Nachrichten über längere Zeit
 *             (robuster Variationskoeffizient, längste Serie im selben Takt,
 *              Vielfache des Takts = ausgelassene Posts).
 *  2. Muster — gleiche oder fast gleiche Nachrichten (Vorlagen mit wechselnden
 *             Zahlen/Namen/Emojis, Trigramm-Ähnlichkeit).
 *  + Dauerbetrieb: aktiv in fast allen 30-Minuten-Blöcken über viele Stunden.
 *
 * Reine Funktionen ohne Electron-Abhängigkeit (testbar mit node --test).
 */

const { normalizeText, isCommunityShort } = require('./dedupe');

const DEFAULTS = {
  minMessages: 8, // weniger → keine Aussage
  minSpanMinutes: 45, // Takt erst ab dieser Aktivitätsdauer bewerten
  maxGapSec: 3 * 3600, // Pausen darüber zählen nicht als Takt-Abstand
  similarity: 0.72, // Trigramm-Jaccard ab dem zwei Nachrichten als „fast gleich“ gelten
  bucketMinutes: 30,
  minScore: 35 // ab hier in der Liste
};

const SYSTEM_USERS = new Set(['trivia', 'race', 'rain-bot', 'rainbot', 'stake']);

function isSystemMessage(m) {
  const u = String(m.username || '').trim().toLowerCase();
  if (!u || SYSTEM_USERS.has(u)) return true;
  const msg = normalizeText(m.message);
  if (!msg) return true;
  if (/^\[(TIP|BOT)\]/i.test(msg)) return true;
  if (/rain-bot|Erhaltener Regen/i.test(msg)) return true;
  if (/^📜\s*Chatregeln:/i.test(msg)) return true;
  if (/^Einzahlung bestätigt\./i.test(msg)) return true;
  return false;
}

function median(nums) {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Erlaubte Abweichung vom Takt: mind. 2 s (Sekunden-Log + Empfangsjitter), sonst 8 %. */
function tolFor(period) {
  return Math.max(2, period * 0.08);
}

/**
 * Längste Folge aufeinanderfolgender Abstände, die (als 1×–3× Vielfaches) zum selben Takt passen.
 * Der Takt wird aus der Serie selbst geschätzt (laufender Median der Einfach-Abstände).
 */
function longestRhythmRun(ts, gaps, maxGapSec) {
  let best = { length: 0, period: 0, startIdx: 0, endIdx: 0, skips: 0 };
  // Kandidaten-Takte: häufige Abstände (gerundet) — max. 6 Kandidaten testen
  const counts = new Map();
  for (const g of gaps) {
    if (g < 5 || g > maxGapSec) continue;
    const key = Math.round(g / Math.max(1, tolFor(g))) * Math.max(1, tolFor(g));
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const candidates = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([k]) => k);

  for (const cand of candidates) {
    // Takt verfeinern: Median aller Abstände nahe am Kandidaten
    const near = gaps.filter((g) => Math.abs(g - cand) <= tolFor(cand) * 1.5);
    if (near.length < 3) continue;
    const period = median(near);
    const tol = tolFor(period);
    let runLen = 0;
    let runStart = 0;
    let runSkips = 0;
    for (let i = 0; i < gaps.length; i++) {
      const g = gaps[i];
      let fits = false;
      let isSkip = false;
      for (let k = 1; k <= 3; k++) {
        if (Math.abs(g - k * period) <= tol * (k === 1 ? 1 : 1.5)) {
          fits = true;
          isSkip = k > 1;
          break;
        }
      }
      if (fits) {
        if (runLen === 0) {
          runStart = i;
          runSkips = 0;
        }
        runLen++;
        if (isSkip) runSkips++;
        if (runLen > best.length) {
          best = { length: runLen, period, startIdx: runStart, endIdx: i + 1, skips: runSkips };
        }
      } else {
        runLen = 0;
      }
    }
  }
  if (best.length) {
    best.durationSec = (ts[best.endIdx] - ts[best.startIdx]) / 1000;
  } else {
    best.durationSec = 0;
  }
  return best;
}

function analyseTiming(timestamps, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const ts = timestamps.filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
  const out = {
    gaps: 0,
    medianGapSec: 0,
    robustCv: null,
    runLength: 0,
    runPeriodSec: 0,
    runDurationMin: 0,
    runSkips: 0,
    runShare: 0,
    score: 0
  };
  if (ts.length < o.minMessages) return out;
  const spanMin = (ts[ts.length - 1] - ts[0]) / 60000;
  if (spanMin < o.minSpanMinutes) return out;

  const gaps = [];
  for (let i = 1; i < ts.length; i++) gaps.push((ts[i] - ts[i - 1]) / 1000);
  const usable = gaps.filter((g) => g > 0 && g <= o.maxGapSec);
  if (usable.length < o.minMessages - 1) return out;

  const med = median(usable);
  const mad = median(usable.map((g) => Math.abs(g - med)));
  const robustCv = med > 0 ? (1.4826 * mad) / med : 9;
  const run = longestRhythmRun(ts, gaps, o.maxGapSec);

  out.gaps = usable.length;
  out.medianGapSec = Math.round(med * 10) / 10;
  out.robustCv = Math.round(robustCv * 1000) / 1000;
  out.runLength = run.length;
  out.runPeriodSec = Math.round(run.period * 10) / 10;
  out.runDurationMin = Math.round(run.durationSec / 60);
  out.runSkips = run.skips;
  out.runShare = gaps.length ? Math.round((run.length / gaps.length) * 1000) / 1000 : 0;

  // Band: Anteil der Abstände im Bereich ±30 % um den Median (fängt Bots mit Zufalls-Jitter)
  const lo = med * 0.7;
  const hi = med * 1.3;
  const bandShare = usable.filter((g) => g >= lo && g <= hi).length / usable.length;
  out.bandShare = Math.round(bandShare * 1000) / 1000;
  out.bandLoSec = Math.round(lo);
  out.bandHiSec = Math.round(hi);
  out.spanMinutes = Math.round(spanMin);

  // Punkte (max. 60)
  // a) exakter Takt: lange Serie gleicher Abstände (±max(2 s, 8 %)), auch mit ausgelassenen Posts
  let runPts = 0;
  const runMin = run.durationSec / 60;
  if (run.length >= 6 && run.period >= 5 && runMin >= 20) {
    if (run.length >= 20 && runMin >= 90) runPts = 45;
    else if (run.length >= 12 && runMin >= 45) runPts = 35;
    else if (run.length >= 8) runPts = 22;
    else runPts = 10;
    if (out.runShare >= 0.6) runPts += 10;
    else if (out.runShare >= 0.35) runPts += 5;
  }
  // b) Takt mit Streuung: fast alle Abstände im ±30-%-Band, über mehrere Stunden
  let bandPts = 0;
  if (med >= 5 && ((usable.length >= 12 && spanMin >= 120) || (usable.length >= 30 && spanMin >= 45))) {
    if (bandShare >= 0.8) bandPts = 35;
    else if (bandShare >= 0.65) bandPts = 22;
    else if (bandShare >= 0.5 && usable.length >= 20) bandPts = 12;
  }
  let score = Math.max(runPts, bandPts);
  if (usable.length >= 12) {
    if (robustCv < 0.12) score += 10;
    else if (robustCv < 0.25) score += 5;
  }
  out.score = Math.min(60, score);
  return out;
}

/** Vorlage: Zahlen, Mentions, Links, Bet-IDs, Emojis, Wiederholungsbuchstaben vereinheitlichen. */
function templateKey(text) {
  let t = normalizeText(text).toLowerCase();
  t = t.replace(/casino:\d+|sports?:\d+/gi, ' #bet ');
  t = t.replace(/https?:\/\/\S+/gi, ' #url ');
  t = t.replace(/@[\wÀ-ɏ.-]{2,}/g, ' @u ');
  t = t.replace(/:[\w-]+:/g, ' ');
  t = t.replace(/\p{Extended_Pictographic}|️/gu, ' ');
  t = t.replace(/\d+([.,]\d+)?/g, '#');
  t = t.replace(/(.)\1{2,}/g, '$1$1');
  t = t.replace(/[^\p{L}\p{N}#@\s]/gu, ' ');
  return t.replace(/\s+/g, ' ').trim();
}

function isBetShareOnly(text) {
  const k = templateKey(text);
  return !k || /^(#bet\s*)+$/.test(k) || k === '#url';
}

function trigrams(s) {
  const set = new Set();
  const p = ` ${s} `;
  for (let i = 0; i < p.length - 2; i++) set.add(p.slice(i, i + 3));
  return set;
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  for (const x of small) if (big.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/**
 * Gruppiert Nachrichten eines Users in Vorlagen (gleich oder ≥ similarity ähnlich).
 * Kurze Community-Nachrichten (gz, gg, moin …) und reine Bet-Shares zählen nicht mit.
 */
function analyseRepetition(messages, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const texts = [];
  for (const m of messages) {
    if (isCommunityShort(m.message) || isBetShareOnly(m.message)) continue;
    const key = templateKey(m.message);
    if (key.length < 4) continue;
    texts.push({ key, raw: normalizeText(m.message) });
  }
  const out = {
    considered: texts.length,
    clusters: 0,
    topClusterSize: 0,
    topClusterShare: 0,
    repeatedShare: 0,
    exactRepeats: 0,
    topExample: '',
    cycleRepeats: 0,
    cycleExample: '',
    score: 0
  };
  const cyc = detectPhraseCycles(messages);
  out.cycleRepeats = cyc.repeats;
  out.cycleExample = cyc.example;
  const cyclePts = cyc.repeats >= 4 ? 15 : cyc.repeats >= 2 ? 8 : 0;
  if (texts.length < 4) {
    out.score = cyclePts;
    return out;
  }

  // exakte Vorlagen zuerst bündeln
  const byKey = new Map();
  for (const t of texts) {
    if (!byKey.has(t.key)) byKey.set(t.key, { key: t.key, count: 0, example: t.raw, grams: trigrams(t.key) });
    byKey.get(t.key).count++;
  }
  out.exactRepeats = [...byKey.values()].reduce((s, g) => s + (g.count - 1), 0);

  // ähnliche Vorlagen zusammenführen (greedy, größte zuerst)
  const groups = [...byKey.values()].sort((a, b) => b.count - a.count);
  const clusters = [];
  for (const g of groups) {
    let target = null;
    for (const c of clusters) {
      if (jaccard(c.grams, g.grams) >= o.similarity) {
        target = c;
        break;
      }
    }
    if (target) {
      target.count += g.count;
      target.variants++;
    } else {
      clusters.push({ grams: g.grams, count: g.count, example: g.example, variants: 1 });
    }
    if (clusters.length > 400) break;
  }
  clusters.sort((a, b) => b.count - a.count);
  const top = clusters[0];
  const repeated = clusters.filter((c) => c.count >= 2).reduce((s, c) => s + c.count, 0);

  out.clusters = clusters.length;
  out.topClusterSize = top.count;
  out.topClusterShare = Math.round((top.count / texts.length) * 1000) / 1000;
  out.repeatedShare = Math.round((repeated / texts.length) * 1000) / 1000;
  out.topExample = top.example.slice(0, 160);
  out.topVariants = top.variants;

  let score = 0;
  if (top.count >= 5) {
    if (out.topClusterShare >= 0.6) score += 40;
    else if (out.topClusterShare >= 0.4) score += 30;
    else if (out.topClusterShare >= 0.25) score += 18;
    else score += 8;
  } else if (top.count >= 3 && out.topClusterShare >= 0.5) {
    score += 12;
  }
  if (out.topClusterShare >= 0.25 && texts.length >= 8) {
    if (out.repeatedShare >= 0.8) score += 10;
    else if (out.repeatedShare >= 0.6) score += 5;
  }
  out.clusterScore = Math.min(50, score);
  score += cyclePts;
  out.score = Math.min(50, score);
  return out;
}

/**
 * Wiederkehrende Phrasen-Folgen (A → B kommt mehrfach in derselben Reihenfolge):
 * typisch für Bots, die eine Satzliste abarbeiten. Paare aus reinen Kurzwörtern (gz, gg …) zählen nicht.
 */
function detectPhraseCycles(messages) {
  const keys = [];
  for (const m of messages) {
    if (isBetShareOnly(m.message)) continue;
    const k = templateKey(m.message);
    if (k) keys.push({ k, short: isCommunityShort(m.message), raw: normalizeText(m.message) });
  }
  // Kurzwörter dazwischen überspringen (Bot streut oft „gz“ ein)
  const seq = keys.filter((x) => !x.short);
  const pairs = new Map();
  for (let i = 1; i < seq.length; i++) {
    if (seq[i].k === seq[i - 1].k) continue;
    if (jaccard(trigrams(seq[i].k), trigrams(seq[i - 1].k)) >= DEFAULTS.similarity) continue;
    const key = `${seq[i - 1].k}\u0000${seq[i].k}`;
    if (!pairs.has(key)) pairs.set(key, { n: 0, ex: `${seq[i - 1].raw} → ${seq[i].raw}` });
    pairs.get(key).n++;
  }
  let repeats = 0;
  let best = null;
  for (const p of pairs.values()) {
    if (p.n >= 2) {
      repeats += p.n - 1;
      if (!best || p.n > best.n) best = p;
    }
  }
  // Zufällige Wiederholungen bei kleinem Wortschatz kommen vor → erst ab 10 % der Übergänge werten
  const transitions = Math.max(1, seq.length - 1);
  const significant = repeats >= 2 && repeats / transitions >= 0.1;
  return { repeats: significant ? repeats : 0, rawRepeats: repeats, example: best ? best.ex.slice(0, 160) : '' };
}

/** Anteil der 30-min-Blöcke zwischen erster und letzter Nachricht, in denen der User schrieb. */
function analyseCoverage(timestamps, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const ts = timestamps.filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
  if (ts.length < 2) return { spanHours: 0, coverage: 0, score: 0 };
  const bucketMs = o.bucketMinutes * 60000;
  const first = Math.floor(ts[0] / bucketMs);
  const last = Math.floor(ts[ts.length - 1] / bucketMs);
  const total = last - first + 1;
  const seen = new Set(ts.map((t) => Math.floor(t / bucketMs)));
  const spanHours = (ts[ts.length - 1] - ts[0]) / 3600000;
  const coverage = total ? seen.size / total : 0;
  let score = 0;
  if (spanHours >= 6 && coverage >= 0.9) score = 10;
  else if (spanHours >= 4 && coverage >= 0.85) score = 6;
  return {
    spanHours: Math.round(spanHours * 10) / 10,
    coverage: Math.round(coverage * 1000) / 1000,
    score
  };
}

function levelFor(score) {
  if (score >= 70) return 'hoch';
  if (score >= 50) return 'mittel';
  if (score >= 35) return 'niedrig';
  return '';
}

function fmtSec(sec) {
  if (sec >= 120) {
    const m = sec / 60;
    return `${Number.isInteger(Math.round(m * 10) / 10) ? Math.round(m) : (Math.round(m * 10) / 10).toString().replace('.', ',')} min`;
  }
  return `${Math.round(sec)} s`;
}

function buildReasons(timing, rep, cov) {
  const reasons = [];
  if (timing.runLength >= 6) {
    const skip = timing.runSkips ? `, ${timing.runSkips}× ausgelassen` : '';
    reasons.push(
      `Takt alle ${fmtSec(timing.runPeriodSec)} (±${fmtSec(tolFor(timing.runPeriodSec))}): ${timing.runLength + 1} Nachrichten in Folge über ${timing.runDurationMin} min${skip}`
    );
  }
  if (timing.bandShare >= 0.5 && timing.score >= 12) {
    reasons.push(
      `${Math.round(timing.bandShare * 100)} % der Abstände zwischen ${fmtSec(timing.bandLoSec)} und ${fmtSec(timing.bandHiSec)} (${timing.gaps} Abstände über ${String(Math.round(timing.spanMinutes / 6) / 10).replace('.', ',')} h)`
    );
  }
  if (rep.topClusterSize >= 3 && rep.clusterScore > 0 && rep.topClusterShare >= 0.25) {
    const vari = rep.topVariants > 1 ? ` in ${rep.topVariants} Varianten` : '';
    reasons.push(
      `${rep.topClusterSize}× gleiche Nachricht${vari} (${Math.round(rep.topClusterShare * 100)} % seiner Texte): „${rep.topExample}“`
    );
  }
  if (rep.cycleRepeats >= 2) {
    reasons.push(`Phrasen wiederholen sich in gleicher Reihenfolge (${rep.cycleRepeats}×): „${rep.cycleExample}“`);
  }
  if (cov.score > 0) {
    reasons.push(
      `Dauerbetrieb: ${String(cov.spanHours).replace('.', ',')} h aktiv, in ${Math.round(cov.coverage * 100)} % aller 30-min-Blöcke`
    );
  }
  return reasons;
}

/**
 * @param {Array<{username:string,message:string,timestamp:number|null}>} messages
 * @param {object} [opts] DEFAULTS überschreiben; ignoreUsers: Set<string> (lowercase)
 */
function detectBotSuspects(messages, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const ignore = o.ignoreUsers instanceof Set ? o.ignoreUsers : new Set();
  const byUser = new Map();
  for (const m of messages) {
    if (!m || isSystemMessage(m)) continue;
    const key = String(m.username).trim().toLowerCase();
    if (ignore.has(key)) continue;
    if (!byUser.has(key)) byUser.set(key, { username: String(m.username).trim(), messages: [] });
    byUser.get(key).messages.push(m);
  }

  const suspects = [];
  let analysedUsers = 0;
  for (const u of byUser.values()) {
    if (u.messages.length < o.minMessages) continue;
    analysedUsers++;
    const ts = u.messages.map((m) => m.timestamp).filter((t) => Number.isFinite(t));
    const timing = analyseTiming(ts, o);
    const rep = analyseRepetition(u.messages, o);
    const cov = analyseCoverage(ts, o);

    const replyShare =
      u.messages.filter((m) => /@[\w\u00C0-\u024f]{2,}/.test(String(m.message || ''))).length / u.messages.length;
    const strongTiming = timing.score >= 22;
    const strongRep = (rep.clusterScore >= 18 && rep.topClusterShare >= 0.25) || rep.cycleRepeats >= 2;
    // Dauerbetrieb allein ist normal für Vielschreiber → zählt nur zusammen mit Takt oder Muster
    if (!strongTiming && !strongRep) cov.score = 0;
    let score = timing.score + rep.score + cov.score;
    // Beide Signalgruppen zusammen sind deutlich aussagekräftiger als eine allein
    if (strongTiming && strongRep) score += 15;
    // Kein Gespräch (fast nie @-Antworten) bei festem Takt
    const noConversation = strongTiming && replyShare < 0.05;
    if (noConversation) score += 5;
    score = Math.min(100, score);
    if (score < o.minScore) continue;

    const sorted = [...u.messages].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    suspects.push({
      username: u.username,
      score,
      level: levelFor(score),
      messages: u.messages.length,
      firstAt: sorted[0]?.timestamp || null,
      lastAt: sorted[sorted.length - 1]?.timestamp || null,
      timing,
      repetition: rep,
      coverage: cov,
      replyShare: Math.round(replyShare * 1000) / 1000,
      reasons: buildReasons(timing, rep, cov).concat(noConversation ? ['Antwortet nie auf andere (keine @-Erwähnungen)'] : []),
      samples: sorted.slice(-40).map((m, i, arr) => {
        const prev = i > 0 ? arr[i - 1] : sorted[sorted.length - arr.length - 1];
        const gapSec =
          prev && Number.isFinite(prev.timestamp) && Number.isFinite(m.timestamp)
            ? Math.round((m.timestamp - prev.timestamp) / 1000)
            : null;
        return { timestamp: m.timestamp, gapSec, message: normalizeText(m.message).slice(0, 200) };
      })
    });
  }
  suspects.sort((a, b) => b.score - a.score || b.messages - a.messages);
  return { suspects, analysedUsers, totalUsers: byUser.size, messages: messages.length };
}

module.exports = {
  DEFAULTS,
  detectBotSuspects,
  analyseTiming,
  analyseRepetition,
  analyseCoverage,
  detectPhraseCycles,
  templateKey,
  isSystemMessage,
  levelFor,
  tolFor
};
