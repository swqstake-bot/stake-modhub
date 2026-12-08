const fs = require('fs');
const path = require('path');
const { enqueueCsvLine, flushAll } = require('./csv-write-queue');

const BETS_FILE_RE = /Bets_(de|eu)\.csv$/i;

/** File suffix: stake.com / mirrors → `_de` (legacy), stake.eu → `_eu`. */
function siteLogSuffix(site) {
  return site === 'eu' ? 'eu' : 'de';
}

function normalizeLogSite(site) {
  return site === 'eu' ? 'eu' : 'com';
}

function ensureDir(dir) {
  if (!dir) return false;
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return true;
}

function daySuffix() {
  return new Date().toLocaleDateString('de-DE').replace(/\./g, '');
}

function escCsvCell(value) {
  return String(value ?? '')
    .replace(/;/g, ',')
    .replace(/\r?\n/g, ' ');
}

function appendCsvLine(dir, filename, header, line) {
  enqueueCsvLine(dir, filename, header, line);
}

function chatLogFilename(site) {
  return `${daySuffix()}Chat_${siteLogSuffix(site)}.csv`;
}

function rainLogFilename(site) {
  return `${daySuffix()}Rain_${siteLogSuffix(site)}.csv`;
}

/** Wie StakeModHub.exe: nur Text/Bot/Tip im Chat-Log (Rain separat). Site: com→Chat_de, eu→Chat_eu. */
/** Zeitstempel der Nachricht (Stake createdAt) nutzen, wenn plausibel — sonst Empfangszeit. */
function chatLogTime(tsMs) {
  const now = Date.now();
  const ok = Number.isFinite(tsMs) && tsMs > now - 86400000 && tsMs < now + 300000;
  return new Date(ok ? tsMs : now).toLocaleString('de-DE');
}

function appendChatLog(dir, user, message, site, tsMs) {
  const ts = chatLogTime(tsMs);
  appendCsvLine(
    dir,
    chatLogFilename(site),
    'Date;User;Message',
    `${ts};${escCsvCell(user)};${escCsvCell(message)}`
  );
}

function appendRainLog(dir, payload, site) {
  const ts = new Date().toLocaleString('de-DE');
  const giver = payload.giver || payload.username || '';
  const amount = payload.amount != null ? String(payload.amount) : '';
  const currency = payload.currency || '';
  const recipients = payload.recipients || '';
  const count = payload.recipientCount != null ? String(payload.recipientCount) : '';
  const summary = payload.summary || payload.message || '';
  appendCsvLine(
    dir,
    rainLogFilename(site),
    'Date;Giver;Amount;Currency;RecipientCount;Recipients;Summary',
    `${ts};${escCsvCell(giver)};${amount};${escCsvCell(currency)};${count};${escCsvCell(recipients)};${escCsvCell(summary)}`
  );
}

function appendHashIp(dir, user, hashedIp) {
  const ts = new Date().toLocaleString('de-DE');
  appendCsvLine(dir, 'HashIP_All.csv', 'Timestamp;User;HashedIP', `${ts};${user};${hashedIp}`);
}

function appendMuted(dir, user, muteMessage, period) {
  const ts = new Date().toLocaleString('de-DE');
  appendCsvLine(dir, 'Muted_Users.csv', 'Timestamp;User;MuteMessage;Period', `${ts};${escCsvCell(user)};${escCsvCell(muteMessage)};${escCsvCell(period)}`);
}

function appendWarned(dir, user, message) {
  const ts = new Date().toLocaleString('de-DE');
  appendCsvLine(dir, 'Warned_Users.csv', 'Timestamp;User;Message', `${ts};${user};${message.replace(/;/g, ',')}`);
}

function appendSessionTxt(dir, line) {
  if (!ensureDir(dir)) return;
  const fp = path.join(dir, 'rh_session_log.txt');
  fs.appendFileSync(fp, line + '\n', 'utf8');
}

function betsLogFilename(site) {
  return `${daySuffix()}Bets_${siteLogSuffix(site)}.csv`;
}

function appendBetLog(dir, record) {
  if (!record) return;
  const site = normalizeLogSite(record.site);
  const ts = new Date(record.lastSeenAt || record.firstSeenAt || Date.now()).toLocaleString('de-DE');
  const ok = record.lookupOk ? 'ok' : 'fail';
  appendCsvLine(
    dir,
    betsLogFilename(site),
    'Timestamp;BetId;User;Game;Multiplier;Amount;Currency;Payout;Status;ChatMessage',
    `${ts};${escCsvCell(record.betId)};${escCsvCell(record.username)};${escCsvCell(record.game)};${record.multiplier || 0};${record.amount != null ? record.amount : ''};${escCsvCell(record.currency)};${record.payout != null ? record.payout : ''};${ok};${escCsvCell(record.message)}`
  );
}

function parseBetsCsvLines(lines, byKey, site = 'com') {
  const { registryKey } = require('./bet-registry');
  const siteKey = site === 'eu' ? 'eu' : 'com';
  for (const line of lines) {
    const cols = line.split(';');
    if (cols.length < 4) continue;
    const betId = cols[1] || '';
    if (!betId) continue;
    const key = registryKey(betId, siteKey);
    const ts = Date.parse(cols[0]) || Date.now();
    const chatUser = cols[2] || '';
    const existing = byKey.get(key);
    if (existing) {
      existing.lastSeenAt = Math.max(existing.lastSeenAt, ts);
      if (chatUser) {
        existing.lastUsername = chatUser;
        if (!existing.username) existing.username = chatUser;
      }
      existing.seenCount = (existing.seenCount || 1) + 1;
      if (cols[9]) existing.message = cols[9];
      continue;
    }
    byKey.set(key, {
      key,
      betId,
      username: chatUser,
      lastUsername: chatUser,
      game: cols[3] || '',
      multiplier: Number(cols[4]) || 0,
      amount: cols[5] !== '' ? Number(cols[5]) : null,
      currency: cols[6] || '',
      payout: cols[7] !== '' ? Number(cols[7]) : null,
      lookupOk: (cols[8] || '').toLowerCase() === 'ok',
      message: cols[9] || '',
      firstSeenAt: ts,
      lastSeenAt: ts,
      seenCount: 1,
      lookupError: (cols[8] || '').toLowerCase() === 'ok' ? '' : cols[8] || 'fail',
      site: siteKey
    });
  }
}

function listBetsLogFiles(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => BETS_FILE_RE.test(f))
    .sort();
}

function loadBetsLog(dir, limit = 3000, site = 'com') {
  if (!dir) return [];
  const files = listBetsLogFiles(dir);
  if (!files.length) return [];
  const siteKey = site === 'eu' ? 'eu' : 'com';

  const byKey = new Map();
  for (const filename of files) {
    const fp = path.join(dir, filename);
    if (!fs.existsSync(fp)) continue;
    const raw = fs.readFileSync(fp, 'utf8');
    const lines = raw.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length <= 1) continue;
    const fileSite = /Bets_eu\.csv$/i.test(filename) ? 'eu' : siteKey;
    parseBetsCsvLines(lines.slice(1), byKey, fileSite);
  }

  const all = [...byKey.values()].sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  return Number.isFinite(limit) ? all.slice(0, limit) : all;
}

/** Höchster VIP-Rang als roher Stake-Flag (z. B. gold, wagered(1m)); leer = kein Rang. */
function primaryRankFlag(flags) {
  let best = '';
  let bestRank = -1;
  for (const f of Array.isArray(flags) ? flags : []) {
    const name = String(typeof f === 'string' ? f : f?.flag || '').trim().toLowerCase();
    if (!name || name === 'none') continue;
    const r = typeof f === 'object' && Number.isFinite(Number(f?.rank)) ? Number(f.rank) : 0;
    if (r > bestRank || (r === bestRank && !best)) {
      best = name;
      bestRank = r;
    }
  }
  return best;
}

function userTagsFilename(site) {
  return `${daySuffix()}User_Tags_${siteLogSuffix(site)}.csv`;
}

const userTagsSeen = new Map();

/**
 * Rang, Konto-Alter, Rollen und Highroller einmal pro User und Tag (oder bei Änderung) mitschreiben.
 * Die Chat-CSV bleibt unverändert (Date;User;Message), damit alte Leser und Logs passen.
 */
function appendUserTags(dir, m, site) {
  if (!dir || !m?.username) return false;
  const rank = primaryRankFlag(m.flags);
  const created = Number.isFinite(m.userCreatedAt) ? new Date(m.userCreatedAt).toISOString().slice(0, 10) : '';
  const roles = (Array.isArray(m.roles) ? m.roles : []).map((r) => escCsvCell(r)).join(',');
  const hr = m.highroller ? '1' : '';
  const sig = `${rank}|${created}|${roles}|${hr}`;
  const key = `${userTagsFilename(site)}|${String(m.username).toLowerCase()}`;
  if (userTagsSeen.get(key) === sig) return false;
  if (userTagsSeen.size > 50000) userTagsSeen.clear();
  userTagsSeen.set(key, sig);
  const ts = chatLogTime(Number(m.timestamp));
  appendCsvLine(
    dir,
    userTagsFilename(site),
    'Date;User;Rank;AccountCreated;Roles;Highroller',
    `${ts};${escCsvCell(m.username)};${escCsvCell(rank)};${created};${roles};${hr}`
  );
  return true;
}

function logLiveMessage(dir, m, site) {
  if (!m || !m.username) return;
  const siteKey = normalizeLogSite(site || m.site || m.chatSource);
  const kind = m.kind || 'text';
  if (kind === 'rain') {
    appendRainLog(dir, m.rain || { username: m.username, message: m.message }, siteKey);
    return;
  }
  let line = m.message || '';
  if (kind === 'tip') line = line.startsWith('[TIP]') ? line : `[TIP] ${line}`;
  if (kind === 'bot') line = `[BOT] ${line}`;
  appendChatLog(dir, m.username, line, siteKey, Number(m.timestamp));
  if (kind === 'text') appendUserTags(dir, m, siteKey);
}

module.exports = {
  appendChatLog,
  appendRainLog,
  appendHashIp,
  appendMuted,
  appendWarned,
  appendSessionTxt,
  logLiveMessage,
  appendUserTags,
  primaryRankFlag,
  userTagsFilename,
  appendBetLog,
  loadBetsLog,
  listBetsLogFiles,
  betsLogFilename,
  chatLogFilename,
  rainLogFilename,
  siteLogSuffix,
  normalizeLogSite,
  flushAll
};
