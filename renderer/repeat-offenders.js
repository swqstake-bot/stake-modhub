/**
 * Rückfall-Radar: wer wurde (lokal) schon gemutet/gewarnt, und ist gerade aus dem Mute zurück?
 * Datenquelle: Muted_Users.csv / Warned_Users.csv (über modHub.loadMutedWarned).
 * Gezählt werden nur Einträge ab sinceMs (erster Start mit Rückfall-Radar), alte Mutes nicht.
 * UMD: im Renderer als window.RepeatOffenders, in Tests per require().
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.RepeatOffenders = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const MIN = 60000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;
  /** So lange nach Mute-Ende gilt jemand als „gerade zurück“. */
  const FRESH_MS = 48 * HOUR;

  const UNIT_MS = {
    minute: MIN,
    minutes: MIN,
    min: MIN,
    hour: HOUR,
    hours: HOUR,
    h: HOUR,
    day: DAY,
    days: DAY,
    d: DAY,
    week: 7 * DAY,
    weeks: 7 * DAY,
    month: 30 * DAY,
    months: 30 * DAY,
    year: 365 * DAY,
    years: 365 * DAY
  };

  /** „10 minutes“, „1 day“, „2 weeks“ … → ms; „indefinite“/„permanent“ → Infinity; unbekannt → null */
  function parsePeriodMs(text) {
    const s = String(text || '').trim().toLowerCase();
    if (!s) return null;
    if (/indefinite|permanent|perma|unbegrenzt|forever/.test(s)) return Infinity;
    const m = s.match(/^(\d+(?:[.,]\d+)?)\s*([a-z]+)/);
    if (!m) return null;
    const unit = UNIT_MS[m[2]];
    if (!unit) return null;
    return Math.round(parseFloat(m[1].replace(',', '.')) * unit);
  }

  /** „20.10.2026, 23:34:37“ → ms (lokale Zeit) */
  function parseDeTimestamp(text) {
    const m = String(text || '')
      .trim()
      .match(/^(\d{1,2})\.(\d{1,2})\.(\d{4}),?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (!m) return null;
    const t = new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0)).getTime();
    return Number.isFinite(t) ? t : null;
  }

  function keyOf(name) {
    return String(name || '')
      .replace(/^@/, '')
      .trim()
      .toLowerCase();
  }

  /**
   * @param {Array<{timestamp:string,user:string,message:string,period:string}>} muted
   * @param {Array<{timestamp:string,user:string,message:string}>} [warned]
   * @param {{sinceMs?:number}} [opts] nur Einträge ab diesem Zeitpunkt (ohne lesbaren Zeitstempel: ignoriert)
   * @returns {Map<string, {username:string, mutes:Array, warns:Array}>}
   */
  function buildIndex(muted, warned, opts = {}) {
    const index = new Map();
    const since = Number(opts.sinceMs);
    const keep = (at) => !(Number.isFinite(since) && since > 0) || (at != null && at >= since);
    const get = (name) => {
      const k = keyOf(name);
      if (!k) return null;
      if (!index.has(k)) index.set(k, { username: String(name).replace(/^@/, '').trim(), mutes: [], warns: [] });
      return index.get(k);
    };
    for (const r of muted || []) {
      const at = parseDeTimestamp(r.timestamp);
      if (!keep(at)) continue;
      const e = get(r.user);
      if (!e) continue;
      const dur = parsePeriodMs(r.period);
      e.mutes.push({
        at,
        reason: String(r.message || '').trim(),
        period: String(r.period || '').trim(),
        durationMs: dur,
        expiresAt: at != null && dur != null ? at + dur : null
      });
    }
    for (const r of warned || []) {
      const at = parseDeTimestamp(r.timestamp);
      if (!keep(at)) continue;
      const e = get(r.user);
      if (!e) continue;
      e.warns.push({ at, reason: String(r.message || '').trim() });
    }
    for (const e of index.values()) {
      e.mutes.sort((a, b) => (a.at || 0) - (b.at || 0));
      e.warns.sort((a, b) => (a.at || 0) - (b.at || 0));
    }
    return index;
  }

  function fmtDate(ms) {
    if (!Number.isFinite(ms)) return '?';
    const d = new Date(ms);
    return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.`;
  }

  function fmtAgo(ms) {
    if (!Number.isFinite(ms) || ms < 0) return '';
    if (ms < HOUR) return `${Math.max(1, Math.round(ms / MIN))} min`;
    if (ms < 2 * DAY) return `${Math.round(ms / HOUR)} h`;
    return `${Math.round(ms / DAY)} Tagen`;
  }

  /** Kurzer Grund ohne Regel-Anhang („→ 📜 Chatregeln …“) */
  function shortReason(reason) {
    return String(reason || '')
      .replace(/\s*(?:->|→).*$/, '')
      .trim()
      .slice(0, 60) || 'ohne Grund';
  }

  /**
   * Status für die Anzeige im Live-Chat.
   * @returns {null | {count:number, warns:number, state:'fresh'|'active'|'past'|'warned', badge:string, title:string}}
   */
  function describe(entry, nowMs = Date.now()) {
    if (!entry) return null;
    const count = entry.mutes.length;
    const warns = entry.warns.length;
    if (!count && !warns) return null;
    if (!count) {
      const lw = entry.warns[warns - 1];
      return {
        count: 0,
        warns,
        state: 'warned',
        badge: `W${warns}`,
        title: `${warns}× gewarnt, zuletzt ${fmtDate(lw?.at)}: ${shortReason(lw?.reason)}`
      };
    }
    const last = entry.mutes[count - 1];
    let state = 'past';
    let stateText = '';
    if (last.expiresAt === Infinity) {
      state = 'active';
      stateText = 'Mute unbefristet, schreibt trotzdem';
    } else if (last.expiresAt != null && last.expiresAt > nowMs) {
      state = 'active';
      stateText = `Mute läuft laut Liste noch ${fmtAgo(last.expiresAt - nowMs)}`;
    } else if (last.expiresAt != null && nowMs - last.expiresAt <= FRESH_MS) {
      state = 'fresh';
      stateText = `seit ${fmtAgo(nowMs - last.expiresAt)} aus dem Mute zurück`;
    } else if (last.expiresAt != null) {
      stateText = `Mute vorbei seit ${fmtAgo(nowMs - last.expiresAt)}`;
    }
    const history = entry.mutes
      .slice(-3)
      .reverse()
      .map((m) => `${fmtDate(m.at)} ${shortReason(m.reason)} (${m.period || '?'})`)
      .join('\n');
    const warnLine = warns ? `\n${warns}× gewarnt` : '';
    return {
      count,
      warns,
      state,
      badge: `↺${count}`,
      title: `${count}× von dir gemutet${stateText ? ' · ' + stateText : ''}\n${history}${warnLine}`
    };
  }

  function fmtFull(ms) {
    if (!Number.isFinite(ms)) return '?';
    const d = new Date(ms);
    return d.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  /**
   * Chip für eine Verdacht-Zeile: aktiver Mute → „gemutet“ (grau), vorbei → „Mute abgelaufen“ (neutral).
   * @param {{mutedLocal?:boolean, mutedEver?:boolean, muteExpired?:boolean, mutedAt?:number|null, muteEndsAt?:number|null, mutePeriod?:string}} row
   * @param {{ long?: boolean, esc?: (s:string)=>string }} [opts]
   */
  function muteChipHtml(row, opts = {}) {
    const esc = opts.esc || ((s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]));
    if (!row) return '';
    const parts = [];
    if (Number.isFinite(row.mutedAt)) parts.push('Gemutet am ' + fmtFull(row.mutedAt));
    if (row.mutePeriod) parts.push('Dauer ' + row.mutePeriod);
    if (Number.isFinite(row.muteEndsAt)) parts.push('Ende ' + fmtFull(row.muteEndsAt));
    else if (row.mutePeriod && parsePeriodMs(row.mutePeriod) === Infinity) parts.push('ohne Ende');
    if (row.mutedLocal) {
      return '<span class="analyse-chip analyse-chip-muted" title="' + esc(parts.join(' · ') || 'Lokal gemutet') + '">' + (opts.long ? 'Gemutet (lokal)' : 'gemutet') + '</span>';
    }
    if (row.muteExpired || row.mutedEver) {
      if (!Number.isFinite(row.mutedAt)) return '<span class="analyse-chip mute-chip-expired" title="Früher von dir gemutet (Zeitpunkt unbekannt)">früher gemutet</span>';
      const title = parts.join(' · ') + ' · ' + (Number.isFinite(row.muteEndsAt) && row.muteEndsAt > Date.now() ? 'danach wieder geschrieben (früher aufgehoben)' : 'vorbei');
      return '<span class="analyse-chip mute-chip-expired" title="' + esc(title) + '">Mute abgelaufen</span>';
    }
    return '';
  }

  return { buildIndex, describe, parsePeriodMs, parseDeTimestamp, keyOf, muteChipHtml, FRESH_MS };
});
