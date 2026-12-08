'use strict';
/** Bot-Verdacht-Scan über die Chat-CSVs der letzten N Stunden (Datengrube/<site>/). */
const { listChatLogFiles, filterFilesByRange, loadMessagesFromFiles } = require('./load-chat-logs');
const { detectBotSuspects, isSystemMessage, DEFAULTS } = require('./bot-detect');
const { loadRainsReceived, rainYieldMedian, describeYield, HIGH_RATIO } = require('./rain-yield');
const dataFiles = require('../data-files');

const ALLOWED_HOURS = [1, 3, 6, 12, 24, 48];

function normalizeHours(h) {
  const n = Number(h);
  return ALLOWED_HOURS.includes(n) ? n : 6;
}

/** „8.12.2026, 19:55:09“ (toLocaleString de-DE, Ortszeit) oder ISO → ms; unlesbar → null */
function parseMuteTimestamp(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(t);
  if (m) {
    const ms = new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0)).getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (!/^\d{4}-\d{2}-\d{2}/.test(t)) return null;
  const ms = Date.parse(t);
  return Number.isFinite(ms) ? ms : null;
}

// Nachrichten bis kurz nach dem Mute können noch unterwegs gewesen sein
const MUTE_GRACE_MS = 15000;

function loadModContext(dir) {
  const mutedSet = new Set();
  const warnedSet = new Set();
  const lastMuteAt = new Map();
  try {
    const { muted, warned } = dataFiles.loadMutedWarned(dir);
    for (const r of muted || []) {
      if (!r.user) continue;
      const k = String(r.user).trim().toLowerCase();
      mutedSet.add(k);
      const at = parseMuteTimestamp(r.timestamp);
      if (at != null && !(lastMuteAt.get(k) >= at)) lastMuteAt.set(k, at);
    }
    for (const r of warned || []) if (r.user) warnedSet.add(String(r.user).toLowerCase());
  } catch {
    /* optional */
  }
  return { mutedSet, warnedSet, lastMuteAt };
}

/**
 * Mutes im Zeitfenster:
 * - nach dem Mute nichts mehr geschrieben → „erledigt“ (Nachrichten bleiben zum Nachschlagen, zählt aber nicht)
 * - nach dem Mute wieder geschrieben → bewertet werden nur die Nachrichten nach dem Mute
 * @returns {{ messages: object[], muteInfo: Map<string, { state: 'handled'|'again', at: number }> }}
 */
function applyMuteCutoffs(messages, lastMuteAt, fromMs, toMs) {
  const muteInfo = new Map();
  if (!lastMuteAt || !lastMuteAt.size) return { messages, muteInfo };
  for (const [k, at] of lastMuteAt) {
    if (at >= fromMs && at <= toMs + MUTE_GRACE_MS) muteInfo.set(k, { state: 'handled', at });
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
    if (!info || info.state !== 'again') return true;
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
  const { mutedSet, warnedSet, lastMuteAt } = loadModContext(dir);
  const cut = applyMuteCutoffs(messages, lastMuteAt, fromMs, toMs);
  const ignoreUsers = new Set((options.ignoreUsers || []).map((u) => String(u).trim().toLowerCase()).filter(Boolean));
  const res = detectBotSuspects(cut.messages, {
    ignoreUsers,
    ...(Number.isFinite(options.minScore) ? { minScore: options.minScore } : {})
  });
  const rain = rainContext(dir, messages, fromMs, toMs);
  for (const s of res.suspects) {
    const k = s.username.toLowerCase();
    s.mutedLocal = mutedSet.has(k);
    s.warnedLocal = warnedSet.has(k);
    const mi = cut.muteInfo.get(k);
    const at = lastMuteAt.get(k);
    s.muteState = mi ? mi.state : at != null && s.mutedLocal ? 'earlier' : null;
    s.mutedAt = at != null ? at : null;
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
