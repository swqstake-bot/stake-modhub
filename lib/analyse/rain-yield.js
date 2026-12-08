'use strict';
/**
 * Rain-Ausbeute: wie viele Rains ein User pro geschriebener Nachricht bekommt.
 * Quelle: <Tag>Rain_de|eu.csv (und ältere Rain_de.csv ohne Datum) in Datengrube/<site>/.
 * Spalten laut Header, Standard: Date;Giver;Amount;Currency;RecipientCount;Recipients;Summary
 */
const fs = require('fs');
const path = require('path');
const { parseFilenameDayKey } = require('./load-chat-logs');
const { parseGermanChatDateTime } = require('./parse-chat-csv');

const RAIN_FILE_RE = /^(\d*)Rain_(de|eu)\.csv$/i;
const DEFAULT_COLS = { date: 0, giver: 1, recipients: 5 };

function keyOf(name) {
  return String(name || '')
    .replace(/^@/, '')
    .trim()
    .toLowerCase();
}

function listRainFiles(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  const out = [];
  for (const f of fs.readdirSync(dir)) {
    const m = f.match(RAIN_FILE_RE);
    if (!m) continue;
    const full = path.join(dir, f);
    if (!m[1]) {
      out.push({ basename: f, path: full, startMs: -Infinity, endMs: Infinity });
      continue;
    }
    let mtimeMs;
    try {
      mtimeMs = fs.statSync(full).mtimeMs;
    } catch {
      mtimeMs = undefined;
    }
    const meta = parseFilenameDayKey(f.replace(/Rain_/i, 'Chat_'), mtimeMs);
    if (meta) out.push({ basename: f, path: full, startMs: meta.startMs, endMs: meta.endMs });
  }
  return out;
}

function colsFromHeader(line) {
  const h = String(line || '')
    .replace(/^﻿/, '')
    .split(';')
    .map((c) => c.trim().toLowerCase());
  if (h[0] !== 'date' || !h.includes('giver')) return null;
  const idx = (n) => h.indexOf(n);
  return {
    date: Math.max(0, idx('date')),
    giver: idx('giver'),
    recipients: idx('recipients')
  };
}

/** @returns {Array<{timestamp:number|null, giver:string, recipients:string[]}>} recipients in Kleinschreibung */
function parseRainCsv(text) {
  const lines = String(text || '').split(/\r?\n/);
  let cols = DEFAULT_COLS;
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (/^\uFEFF?date;/i.test(line)) {
      const c = colsFromHeader(line);
      if (c) {
        cols = c;
        continue;
      }
    }
    const cells = line.split(';');
    const dm = String(cells[cols.date] || '').match(/(\d{1,2}\.\d{1,2}\.\d{4}),?\s*(\d{1,2}:\d{1,2}:\d{1,2})/);
    const ts = dm ? parseGermanChatDateTime(dm[1], dm[2]) : NaN;
    const recips = cols.recipients >= 0 ? String(cells[cols.recipients] || '') : '';
    out.push({
      timestamp: Number.isFinite(ts) ? ts : null,
      giver: String(cells[cols.giver] || '').trim(),
      recipients: recips
        .split(',')
        .map(keyOf)
        .filter(Boolean)
    });
  }
  return out;
}

/**
 * Rains je Empfänger im Zeitfenster.
 * @returns {{ rains:number, byUser: Map<string, number>, files:string[] }}
 */
function loadRainsReceived(dir, fromMs, toMs) {
  const files = listRainFiles(dir).filter((f) => f.endMs >= fromMs - 86400000 && f.startMs <= toMs + 86400000);
  const byUser = new Map();
  const seen = new Set();
  let rains = 0;
  for (const f of files) {
    let rows;
    try {
      rows = parseRainCsv(fs.readFileSync(f.path, 'utf8'));
    } catch {
      continue;
    }
    for (const r of rows) {
      if (!Number.isFinite(r.timestamp) || r.timestamp < fromMs || r.timestamp > toMs) continue;
      // gleicher Rain kann in alter und neuer Datei stehen
      const k = `${r.timestamp}|${r.giver}|${r.recipients.length}`;
      if (seen.has(k)) continue;
      seen.add(k);
      rains++;
      for (const u of new Set(r.recipients)) byUser.set(u, (byUser.get(u) || 0) + 1);
    }
  }
  return { rains, byUser, files: files.map((f) => f.basename) };
}

function median(nums) {
  if (!nums.length) return null;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * @param {Map<string, number>} msgCounts Nachrichten je User (lowercase)
 * @param {Map<string, number>} rainsByUser
 * @param {number} minMessages nur User mit so vielen Nachrichten zählen für den Median
 */
function rainYieldMedian(msgCounts, rainsByUser, minMessages = 8) {
  const vals = [];
  for (const [u, n] of msgCounts) {
    if (n >= minMessages) vals.push((rainsByUser.get(u) || 0) / n);
  }
  const med = median(vals);
  // Kurze Fenster: die meisten haben 0 Rains → Median 0; dann den Durchschnitt nehmen
  if (med === 0 && vals.length) {
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    return mean > 0 ? mean : 0;
  }
  return med;
}

/** Ab diesem Vielfachen des Chat-Medians gilt die Ausbeute als auffällig. */
const HIGH_RATIO = 2.5;
const MIN_RAINS_FOR_FLAG = 3;

function describeYield(received, messages, med) {
  const perMsg = messages > 0 ? received / messages : 0;
  const ratio = med && med > 0 ? perMsg / med : null;
  const high = received >= MIN_RAINS_FOR_FLAG && ratio != null && ratio >= HIGH_RATIO;
  return {
    received,
    perMsg: Math.round(perMsg * 1000) / 1000,
    ratio: ratio == null ? null : Math.round(ratio * 10) / 10,
    high
  };
}

module.exports = {
  listRainFiles,
  parseRainCsv,
  loadRainsReceived,
  rainYieldMedian,
  describeYield,
  HIGH_RATIO
};
