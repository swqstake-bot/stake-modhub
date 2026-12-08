'use strict';
/**
 * Mehrtages-Verlauf für den Bot-Verdacht: Score je Kalendertag (lokal) für die letzten N Tage.
 * Vergangene Tage ändern sich nicht mehr → Ergebnis je Tag wird zwischengespeichert.
 */
const { listChatLogFiles, filterFilesByRange, loadMessagesFromFiles } = require('./load-chat-logs');
const { detectBotSuspects, isSystemMessage, levelFor } = require('./bot-detect');

const DAY_MS = 86400000;
const MAX_DAYS = 14;
const cache = new Map(); // `${dir}|${dateKey}` → { users: Map<lower,{score,messages}>, counts: Map<lower,n> }

function dayStart(ms) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function dateKeyOf(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function analyseDay(dir, startMs, allFiles) {
  const endMs = startMs + DAY_MS - 1;
  const files = filterFilesByRange(allFiles, startMs - DAY_MS, endMs);
  const counts = new Map();
  const users = new Map();
  if (!files.length) return { users, counts, hasLog: false };
  const { messages } = loadMessagesFromFiles(files, { fromMs: startMs, toMs: endMs });
  for (const m of messages) {
    if (!m || isSystemMessage(m)) continue;
    const k = String(m.username || '').trim().toLowerCase();
    if (k) counts.set(k, (counts.get(k) || 0) + 1);
  }
  const res = detectBotSuspects(messages, { minScore: 0 });
  for (const s of res.suspects) users.set(s.username.toLowerCase(), { score: s.score, messages: s.messages });
  return { users, counts, hasLog: messages.length > 0 };
}

/**
 * @param {string} dir Datengrube-Ordner der Site
 * @param {string[]} usernames
 * @param {{ days?: number, nowMs?: number }} [opts]
 * @returns {{ ok:true, days: Array<{dateKey:string,startMs:number,hasLog:boolean}>, users: Record<string, Array<{score:number|null,level:string|null,messages:number}>> }}
 */
function botHistory(dir, usernames, opts = {}) {
  if (!dir) return { ok: false, error: 'no_data_dir' };
  const days = Math.max(1, Math.min(MAX_DAYS, Number(opts.days) || 7));
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const today = dayStart(nowMs);
  const allFiles = listChatLogFiles(dir);
  const keys = [...new Set((usernames || []).map((u) => String(u).replace(/^@/, '').trim().toLowerCase()).filter(Boolean))].slice(0, 60);
  const dayList = [];
  const users = {};
  for (const k of keys) users[k] = [];
  for (let i = days - 1; i >= 0; i--) {
    // über Sommer-/Winterzeit hinweg: Mittag des Tages nehmen und auf Tagesanfang runden
    const startMs = dayStart(today - i * DAY_MS + DAY_MS / 2);
    const dateKey = dateKeyOf(startMs);
    const ck = `${dir}|${dateKey}`;
    let day = startMs < today ? cache.get(ck) : null;
    if (!day) {
      day = analyseDay(dir, startMs, allFiles);
      if (startMs < today) cache.set(ck, day);
    }
    dayList.push({ dateKey, startMs, hasLog: day.hasLog });
    for (const k of keys) {
      const hit = day.users.get(k);
      users[k].push({
        score: hit ? hit.score : null,
        level: hit ? levelFor(hit.score) : null,
        messages: day.counts.get(k) || 0
      });
    }
  }
  if (cache.size > 200) cache.clear();
  return { ok: true, days: dayList, users };
}

function clearBotHistoryCache() {
  cache.clear();
}

module.exports = { botHistory, clearBotHistoryCache, dayStart };
