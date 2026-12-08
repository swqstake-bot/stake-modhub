'use strict';
/** Bot-Verdacht-Scan über die Chat-CSVs der letzten N Stunden (Datengrube/<site>/). */
const { listChatLogFiles, filterFilesByRange, loadMessagesFromFiles } = require('./load-chat-logs');
const { detectBotSuspects } = require('./bot-detect');
const dataFiles = require('../data-files');

const ALLOWED_HOURS = [1, 3, 6, 12, 24, 48];

function normalizeHours(h) {
  const n = Number(h);
  return ALLOWED_HOURS.includes(n) ? n : 6;
}

function loadModContext(dir) {
  const mutedSet = new Set();
  const warnedSet = new Set();
  try {
    const { muted, warned } = dataFiles.loadMutedWarned(dir);
    for (const r of muted || []) if (r.user) mutedSet.add(String(r.user).toLowerCase());
    for (const r of warned || []) if (r.user) warnedSet.add(String(r.user).toLowerCase());
  } catch {
    /* optional */
  }
  return { mutedSet, warnedSet };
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
  const ignoreUsers = new Set((options.ignoreUsers || []).map((u) => String(u).trim().toLowerCase()).filter(Boolean));
  const res = detectBotSuspects(messages, {
    ignoreUsers,
    ...(Number.isFinite(options.minScore) ? { minScore: options.minScore } : {})
  });
  const { mutedSet, warnedSet } = loadModContext(dir);
  for (const s of res.suspects) {
    const k = s.username.toLowerCase();
    s.mutedLocal = mutedSet.has(k);
    s.warnedLocal = warnedSet.has(k);
  }
  return { ...base, ...res };
}

module.exports = { runBotScan, normalizeHours, ALLOWED_HOURS };
