'use strict';
/**
 * Beweise beim Mute sichern: Was hat der User in den 30 Minuten davor geschrieben
 * (plus Nachrichten anderer, die ihn erwähnen)? Wird im Moment des Mutes aus dem
 * laufenden Chat-Log gelesen und in Datengrube/<site>/Mute_Evidence.jsonl angehängt.
 * Ältere Mutes werden bewusst NICHT nachträglich befüllt.
 */
const fs = require('fs');
const path = require('path');
const { getUserLogContext } = require('./analyse/user-log-context');

const FILE = 'Mute_Evidence.jsonl';
const BEFORE_MIN = 30;
const MAX_LINES = 80;

function keyOf(name) {
  return String(name || '')
    .replace(/^@/, '')
    .trim()
    .toLowerCase();
}

/**
 * @param {string} dir Datengrube/<site>
 * @param {{ username:string, reason?:string, period?:string, source?:string, site?:string, atMs?:number }} info
 */
function captureMuteEvidence(dir, info) {
  if (!dir || !info?.username) return null;
  const atMs = Number.isFinite(info.atMs) ? info.atMs : Date.now();
  let lines = [];
  let hasLog = false;
  try {
    const [w] = getUserLogContext(dir, info.username, [{ atMs, beforeMin: BEFORE_MIN, afterMin: 0 }], {
      site: info.site
    });
    hasLog = !!w?.hasLog;
    lines = (w?.lines || []).slice(-MAX_LINES);
  } catch {
    /* Beweis ist optional — Mute darf daran nie scheitern */
  }
  const entry = {
    at: atMs,
    username: String(info.username).replace(/^@/, '').trim(),
    reason: String(info.reason || '').trim(),
    period: String(info.period || '').trim(),
    source: info.source || 'hub',
    beforeMin: BEFORE_MIN,
    hasLog,
    lines
  };
  try {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, FILE), JSON.stringify(entry) + '\n', 'utf8');
  } catch {
    return null;
  }
  return entry;
}

/** Gespeicherte Beweise eines Users, neueste zuerst. */
function listMuteEvidence(dir, username, limit = 50) {
  const fp = path.join(dir || '', FILE);
  if (!dir || !fs.existsSync(fp)) return [];
  const key = keyOf(username);
  const out = [];
  for (const line of fs.readFileSync(fp, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (keyOf(e.username) === key) out.push(e);
    } catch {
      /* kaputte Zeile überspringen */
    }
  }
  out.sort((a, b) => (b.at || 0) - (a.at || 0));
  return out.slice(0, limit);
}

module.exports = { captureMuteEvidence, listMuteEvidence, FILE, BEFORE_MIN };
