/**
 * Mute-Stand je User aus Muted_Users.csv: letzter Mute, Dauer, Ende, aktiv oder abgelaufen.
 * Zeitstempel und Dauer werden wie im Rückfall-Radar gelesen (renderer/repeat-offenders.js).
 */
const RO = require('../../renderer/repeat-offenders');

// Nachrichten bis kurz nach dem Mute können noch unterwegs gewesen sein
const MUTE_GRACE_MS = 15000;

/** ISO-Zeitstempel als Rückfallebene, sonst wie im Rückfall-Radar (de-DE, Ortszeit) */
function parseMuteTimestamp(text) {
  const at = RO.parseDeTimestamp(text);
  if (at != null) return at;
  const t = String(text || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}/.test(t)) return null;
  const ms = Date.parse(t);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * @param {Array<{timestamp:string,user:string,period:string,message?:string}>} muted
 * @returns {Map<string, { ever: true, at: number|null, period: string, durationMs: number|null, endsAt: number|null }>}
 *   je User der letzte Mute mit lesbarem Zeitstempel (ohne lesbaren Zeitstempel: at = null)
 */
function buildMuteIndex(muted) {
  const index = new Map();
  for (const r of muted || []) {
    const k = RO.keyOf(r.user);
    if (!k) continue;
    const at = parseMuteTimestamp(r.timestamp);
    const prev = index.get(k);
    if (prev && prev.at != null && (at == null || at < prev.at)) continue;
    const durationMs = RO.parsePeriodMs(r.period);
    index.set(k, {
      ever: true,
      at,
      period: String(r.period || '').trim(),
      durationMs,
      endsAt: at != null && durationMs != null ? at + durationMs : null
    });
  }
  return index;
}

/**
 * Ist der letzte Mute noch aktiv?
 * - nach dem Mute wieder geschrieben → vorbei (abgelaufen oder früh aufgehoben)
 * - Dauer vorbei → abgelaufen; dauerhaft → aktiv
 * - Dauer oder Zeitpunkt unlesbar → nur aktiv, wenn danach nichts mehr kam und der Zeitpunkt bekannt ist
 * @param {{ at: number|null, durationMs: number|null, endsAt: number|null }|undefined} entry
 * @param {{ nowMs?: number, lastMessageAt?: number }} [opts]
 */
function isMuteActive(entry, opts = {}) {
  if (!entry || entry.at == null) return false;
  const now = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  if (Number.isFinite(opts.lastMessageAt) && opts.lastMessageAt > entry.at + MUTE_GRACE_MS) return false;
  if (entry.durationMs === Infinity) return true;
  if (entry.endsAt != null) return entry.endsAt > now;
  return true;
}

/**
 * Felder für eine Zeile: mutedLocal = aktiver Mute (grau, ans Ende), mutedEver = jemals gemutet
 * (Wiederholungstäter), muteExpired = gemutet, aber vorbei.
 */
function muteFields(entry, opts = {}) {
  if (!entry) return { mutedLocal: false, mutedEver: false, muteExpired: false, mutedAt: null, muteEndsAt: null, mutePeriod: '' };
  const active = isMuteActive(entry, opts);
  return {
    mutedLocal: active,
    mutedEver: true,
    muteExpired: !active,
    mutedAt: entry.at,
    muteEndsAt: entry.durationMs === Infinity ? null : entry.endsAt,
    mutePeriod: entry.period
  };
}

module.exports = { buildMuteIndex, isMuteActive, muteFields, parseMuteTimestamp, MUTE_GRACE_MS };
