'use strict';
/**
 * Appeal-Beweise: Nachrichten eines Users aus den lokalen Chat-Logs rund um bestimmte Zeitpunkte
 * (z. B. Mutes), plus Nachrichten anderer, die ihn erwähnen.
 */
const fs = require('fs');
const path = require('path');
const { parseStakeChatCsvFile } = require('./parse-chat-csv');
const { normalizeText } = require('./dedupe');

const DAY = 86400000;

function keyOf(name) {
  return String(name || '')
    .replace(/^@/, '')
    .trim()
    .toLowerCase();
}

/** So benennt file-logs.js die Tagesdatei: toLocaleDateString('de-DE') ohne Punkte. */
function chatFileNameFor(ms, site) {
  const suffix = site === 'eu' ? 'eu' : 'de';
  return `${new Date(ms).toLocaleDateString('de-DE').replace(/\./g, '')}Chat_${suffix}.csv`;
}

/** Tagesdateien, die Nachrichten aus [fromMs, toMs] enthalten können (inkl. Vortag/Folgetag). */
function candidateFiles(dir, fromMs, toMs, site) {
  const names = new Set();
  for (let t = fromMs - DAY; t <= toMs + DAY; t += DAY) names.add(chatFileNameFor(t, site));
  names.add(chatFileNameFor(toMs + DAY, site));
  return [...names].map((n) => path.join(dir, n)).filter((p) => fs.existsSync(p));
}

function createFileCache() {
  const cache = new Map();
  return (p) => {
    if (!cache.has(p)) {
      try {
        cache.set(p, parseStakeChatCsvFile(p).messages);
      } catch {
        cache.set(p, []);
      }
    }
    return cache.get(p);
  };
}

function mentionRe(username) {
  const esc = String(username).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`@${esc}\\b`, 'i');
}

/**
 * @param {string} dir Datengrube/<site>
 * @param {string} username
 * @param {Array<{atMs:number, label?:string, beforeMin?:number, afterMin?:number}>} windows
 * @param {{ site?: string }} [opts]
 */
function getUserLogContext(dir, username, windows, opts = {}) {
  const site = opts.site === 'eu' ? 'eu' : 'com';
  const key = keyOf(username);
  const re = mentionRe(username.replace(/^@/, ''));
  const read = createFileCache();
  const out = [];
  for (const w of windows || []) {
    if (!Number.isFinite(w.atMs)) continue;
    const fromMs = w.atMs - (w.beforeMin ?? 30) * 60000;
    const toMs = w.atMs + (w.afterMin ?? 5) * 60000;
    const files = candidateFiles(dir, fromMs, toMs, site);
    const seen = new Set();
    const lines = [];
    for (const f of files) {
      for (const m of read(f)) {
        if (!Number.isFinite(m.timestamp) || m.timestamp < fromMs || m.timestamp > toMs) continue;
        const own = keyOf(m.username) === key;
        const mentions = !own && re.test(m.message || '');
        if (!own && !mentions) continue;
        const k = `${m.timestamp}|${m.username}|${m.message}`;
        if (seen.has(k)) continue;
        seen.add(k);
        lines.push({ timestamp: m.timestamp, username: m.username, message: normalizeText(m.message), own });
      }
    }
    lines.sort((a, b) => a.timestamp - b.timestamp);
    out.push({
      atMs: w.atMs,
      label: w.label || '',
      fromMs,
      toMs,
      hasLog: files.length > 0,
      lines
    });
  }
  return out;
}

module.exports = { getUserLogContext, chatFileNameFor, candidateFiles };
