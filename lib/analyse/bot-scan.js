'use strict';
/** Bot-Verdacht-Scan über die Chat-CSVs der letzten N Stunden (Datengrube/<site>/). */
const { listChatLogFiles, filterFilesByRange, loadMessagesFromFiles } = require('./load-chat-logs');
const { detectBotSuspects, isSystemMessage, DEFAULTS } = require('./bot-detect');
const { loadRainsReceived, rainYieldMedian, describeYield, HIGH_RATIO } = require('./rain-yield');
const dataFiles = require('../data-files');
const { buildMuteIndex, isMuteActive, muteFields, parseMuteTimestamp, MUTE_GRACE_MS } = require('./mute-state');

const ALLOWED_HOURS = [1, 3, 6, 12, 24, 48];

function normalizeHours(h) {
  const n = Number(h);
  return ALLOWED_HOURS.includes(n) ? n : 6;
}

function loadModContext(dir) {
  const mutedSet = new Set();
  const warnedSet = new Set();
  let muteIndex = new Map();
  try {
    const { muted, warned } = dataFiles.loadMutedWarned(dir);
    for (const r of muted || []) if (r.user) mutedSet.add(String(r.user).trim().toLowerCase());
    for (const r of warned || []) if (r.user) warnedSet.add(String(r.user).toLowerCase());
    muteIndex = buildMuteIndex(muted);
  } catch {
    /* optional */
  }
  return { mutedSet, warnedSet, muteIndex };
}

/**
 * Mutes im Zeitfenster:
 * - nach dem Mute wieder geschrieben → bewertet werden nur die Nachrichten nach dem Mute ('again')
 * - nichts mehr geschrieben, Mute läuft noch → „erledigt“ ('handled'): Nachrichten bleiben zum Nachschlagen, zählt nicht
 * - nichts mehr geschrieben, Mute schon abgelaufen → die alten Nachrichten sind abgehakt, er taucht nicht auf
 * @returns {{ messages: object[], muteInfo: Map<string, { state: 'handled'|'again'|'done', at: number }> }}
 */
function applyMuteCutoffs(messages, muteIndex, fromMs, toMs) {
  const muteInfo = new Map();
  if (!muteIndex || !muteIndex.size) return { messages, muteInfo };
  for (const [k, e] of muteIndex) {
    if (e.at != null && e.at >= fromMs && e.at <= toMs + MUTE_GRACE_MS) {
      muteInfo.set(k, { state: isMuteActive(e, { nowMs: toMs }) ? 'handled' : 'done', at: e.at });
    }
  }
  if (!muteInfo.size) return { messages, muteInfo };
  for (const m of messages) {
    if (!m || !Number.isFinite(m.timestamp)) continue;
    const info = muteInfo.get(String(m.username || '').trim().toLowerCase());
    if (info && m.timestamp > info.at + MUTE_GRACE_MS) info.state = 'again';
  }
  const kept = messages.filter((m) => {
    if (!m) return false;
    const info = muteInfo.get(String(m.username || '').trim().toLowerCase());
    if (!info || info.state === 'handled') return true;
    return Number.isFinite(m.timestamp) && m.timestamp > info.at + MUTE_GRACE_MS;
  });
  return { messages: kept, muteInfo };
}

function fmtNum(n) {
  return Number.isFinite(n) ? String(Math.round(n * 1000) / 1000).replace('.', ',') : '?';
}

/** Rains je User im Fenster + Median „Rains pro Nachricht“ über alle aktiven Chatter. */
function rainContext(dir, messages, fromMs, toMs) {
  try {
    const { rains, byUser } = loadRainsReceived(dir, fromMs, toMs);
    if (!rains) return { rains: 0, byUser, median: null };
    const counts = new Map();
    for (const m of messages) {
      if (!m || isSystemMessage(m)) continue;
      const k = String(m.username || '').trim().toLowerCase();
      if (k) counts.set(k, (counts.get(k) || 0) + 1);
    }
    return { rains, byUser, median: rainYieldMedian(counts, byUser, DEFAULTS.minMessages) };
  } catch {
    return { rains: 0, byUser: new Map(), median: null };
  }
}

/**
 * @param {string} dir Datengrube-Ordner der Site
 * @param {{ hours?: number, ignoreUsers?: string[], minScore?: number, nowMs?: number }} options
 */
function runBotScan(dir, options = {}) {
  if (!dir) return { ok: false, error: 'no_data_dir' };
  const hours = normalizeHours(options.hours);
  const toMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const fromMs = toMs - hours * 3600000;
  const allFiles = listChatLogFiles(dir);
  // Dateiname = Tag des Schreibens; einen Tag Puffer, gefiltert wird über den Zeitstempel
  const files = filterFilesByRange(allFiles, fromMs - 86400000, toMs);
  const base = { ok: true, hours, fromMs, toMs, files: files.map((f) => f.basename) };
  if (!files.length) {
    return { ...base, empty: true, suspects: [], analysedUsers: 0, totalUsers: 0, messages: 0 };
  }
  const { messages } = loadMessagesFromFiles(files, { fromMs, toMs });
  const { mutedSet, warnedSet, muteIndex } = loadModContext(dir);
  const cut = applyMuteCutoffs(messages, muteIndex, fromMs, toMs);
  const ignoreUsers = new Set((options.ignoreUsers || []).map((u) => String(u).trim().toLowerCase()).filter(Boolean));
  const res = detectBotSuspects(cut.messages, {
    ignoreUsers,
    ...(Number.isFinite(options.minScore) ? { minScore: options.minScore } : {})
  });
  const rain = rainContext(dir, messages, fromMs, toMs);
  for (const s of res.suspects) {
    const k = s.username.toLowerCase();
    const entry = muteIndex.get(k);
    const mi = cut.muteInfo.get(k);
    // mutedLocal = Mute läuft noch; abgelaufene Mutes nur als Hinweis
    Object.assign(s, muteFields(entry, { nowMs: toMs, lastMessageAt: s.lastAt }));
    if (!entry && mutedSet.has(k)) Object.assign(s, { mutedEver: true, muteExpired: true });
    s.warnedLocal = warnedSet.has(k);
    s.muteState = mi && mi.state !== 'done' ? mi.state : s.mutedEver ? (s.mutedLocal ? 'active' : 'earlier') : null;
    if (mi && mi.state === 'again') s.reasons.push('Nach dem Mute wieder auffällig (bewertet nur Nachrichten nach dem Mute)');
    s.rain = describeYield(rain.byUser.get(k) || 0, s.messages, rain.median);
    if (s.rain.high) {
      s.reasons.push(
        `Rain-Ausbeute ${fmtNum(s.rain.perMsg)} pro Nachricht (${fmtNum(s.rain.ratio)}× Chat-Median ${fmtNum(rain.median)}) · ${s.rain.received} Rains`
      );
    }
  }
  // Erledigte (nach letzter Nachricht gemutet) ans Ende, Reihenfolge sonst unverändert
  res.suspects = [...res.suspects.filter((s) => s.muteState !== 'handled'), ...res.suspects.filter((s) => s.muteState === 'handled')];
  const handled = res.suspects.filter((s) => s.muteState === 'handled').length;
  return { ...base, ...res, handledMuted: handled, rainMedian: rain.median, rains: rain.rains, rainHighRatio: HIGH_RATIO };
}

module.exports = { runBotScan, normalizeHours, ALLOWED_HOURS, parseMuteTimestamp, applyMuteCutoffs };
