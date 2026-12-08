const fs = require('fs');
const path = require('path');
const { parseStakeChatCsvFile } = require('./parse-chat-csv');

const CHAT_FILE_RE = /^(\d+)Chat_(de|eu)\.csv$/i;

/**
 * Dateinamen kommen aus toLocaleDateString('de-DE') ohne Punkte und sind teils mehrdeutig:
 * „1112026“ = 1.11.2026 ODER 11.1.2026. Mit mtimeMs (letzte Änderung der Datei) wird die
 * Lesart gewählt, deren Tag am nächsten an der letzten Änderung liegt.
 */
function parseFilenameDayKey(basename, mtimeMs) {
  const m = basename.match(CHAT_FILE_RE);
  if (!m) return null;
  const digits = m[1];
  const siteSuffix = String(m[2] || 'de').toLowerCase();
  const site = siteSuffix === 'eu' ? 'eu' : 'com';
  const year = parseInt(digits.slice(-4), 10);
  if (!Number.isFinite(year) || year < 2000) return null;
  const rest = digits.slice(0, -4);
  if (!rest.length) return null;

  let day;
  let month;
  if (rest.length <= 2) {
    day = parseInt(rest[0], 10);
    month = parseInt(rest.slice(1), 10);
  } else if (rest.length === 3) {
    const asDDm = parseInt(rest.slice(0, 2), 10);
    const m1 = parseInt(rest.slice(2), 10);
    const d1 = parseInt(rest[0], 10);
    const mm = parseInt(rest.slice(1), 10);
    const candDDm = asDDm >= 10 && asDDm <= 31 && m1 >= 1 && m1 <= 12 ? { day: asDDm, month: m1 } : null;
    const candDmm = d1 >= 1 && mm >= 1 && mm <= 12 ? { day: d1, month: mm } : null;
    let pick = candDDm || candDmm;
    if (candDDm && candDmm && Number.isFinite(mtimeMs)) {
      const dist = (c) => Math.abs(mtimeMs - (new Date(year, c.month - 1, c.day).getTime() + 43200000));
      pick = dist(candDmm) < dist(candDDm) ? candDmm : candDDm;
    }
    if (pick) {
      day = pick.day;
      month = pick.month;
    }
  } else {
    day = parseInt(rest.slice(0, rest.length - 2), 10);
    month = parseInt(rest.slice(-2), 10);
  }
  if (!day || !month || month < 1 || month > 12) return null;
  const date = new Date(year, month - 1, day);
  return {
    basename,
    site,
    siteSuffix,
    year,
    month,
    day,
    dateKey: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    startMs: date.getTime(),
    endMs: date.getTime() + 86400000 - 1
  };
}

function listChatLogFilesFromDirs(dirs) {
  const map = new Map();
  for (const dir of (Array.isArray(dirs) ? dirs : [dirs]).filter(Boolean)) {
    for (const f of listChatLogFiles(dir)) {
      if (!map.has(f.basename)) {
        map.set(f.basename, { ...f, paths: [f.path] });
      } else {
        map.get(f.basename).paths.push(f.path);
      }
    }
  }
  return [...map.values()].sort((a, b) => a.startMs - b.startMs);
}

function dedupeMessages(messages) {
  const seen = new Set();
  const out = [];
  for (const m of messages) {
    const key = `${m.timestamp}|${m.username}|${String(m.message || '').trim().toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(m);
  }
  return out;
}

function listChatLogFiles(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => CHAT_FILE_RE.test(f))
    .map((f) => {
      const full = path.join(dir, f);
      let mtimeMs;
      try {
        mtimeMs = fs.statSync(full).mtimeMs;
      } catch {
        mtimeMs = undefined;
      }
      const meta = parseFilenameDayKey(f, mtimeMs);
      if (!meta) return null;
      return { ...meta, path: full };
    })
    .filter(Boolean)
    .sort((a, b) => a.startMs - b.startMs);
}

function filterFilesByRange(files, fromMs, toMs) {
  return files.filter((f) => f.endMs >= fromMs && f.startMs <= toMs);
}

function loadMessagesFromFiles(files, opts = {}) {
  const all = [];
  const fileStats = [];
  const total = files.length;
  for (let fi = 0; fi < files.length; fi++) {
    const f = files[fi];
    const paths = f.paths || [f.path];
    let totalParsed = 0;
    const batch = [];
    const errors = [];
    for (const p of paths) {
      try {
        const { messages } = parseStakeChatCsvFile(p);
        totalParsed += messages.length;
        for (const m of messages) {
          if (opts.filterMessage && !opts.filterMessage(m)) continue;
          if (typeof m.timestamp === 'number' && Number.isFinite(m.timestamp)) {
            if (opts.fromMs != null && m.timestamp < opts.fromMs) continue;
            if (opts.toMs != null && m.timestamp > opts.toMs) continue;
          }
          if (f.site && !m.site) m.site = f.site;
          batch.push(m);
        }
      } catch (e) {
        errors.push(e.message);
      }
    }
    const kept = dedupeMessages(batch);
    all.push(...kept);
    const stat = {
      file: f.basename,
      count: totalParsed,
      kept: kept.length,
      sources: paths.length,
      error: errors.length ? errors.join('; ') : undefined
    };
    fileStats.push(stat);
    if (typeof opts.onFileLoaded === 'function') {
      opts.onFileLoaded(fi + 1, total, stat, all.length);
    }
  }
  return { messages: all, fileStats };
}

function monthRangeMs(refDate = new Date()) {
  const y = refDate.getFullYear();
  const m = refDate.getMonth();
  return {
    fromMs: new Date(y, m, 1).getTime(),
    toMs: new Date(y, m + 1, 0, 23, 59, 59, 999).getTime()
  };
}

function todayRangeMs(refDate = new Date()) {
  const y = refDate.getFullYear();
  const m = refDate.getMonth();
  const d = refDate.getDate();
  return {
    fromMs: new Date(y, m, d).getTime(),
    toMs: new Date(y, m, d, 23, 59, 59, 999).getTime()
  };
}

/** Strikter Zeitraum — kein Fallback auf andere Tage/Monate. */
function resolveRange(preset, refDate = new Date()) {
  if (preset === 'month') {
    return { ...monthRangeMs(refDate), label: 'Monat' };
  }
  if (preset === 'today') {
    return { ...todayRangeMs(refDate), label: 'Heute' };
  }
  return { ...todayRangeMs(refDate), label: 'Heute' };
}

module.exports = {
  listChatLogFiles,
  listChatLogFilesFromDirs,
  dedupeMessages,
  filterFilesByRange,
  loadMessagesFromFiles,
  monthRangeMs,
  todayRangeMs,
  parseFilenameDayKey,
  resolveRange
};
