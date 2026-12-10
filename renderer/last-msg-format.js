/**
 * „Letzte Msg“ in den Verdacht-Tabellen: heute „14:05“, gestern „gestern 22:10“, sonst „08.12. 13:40“,
 * aus einem anderen Jahr „08.12.2025 13:40“. Tooltip: volles Datum + „vor X min/h/Tagen“.
 * UMD: im Renderer als window.LastMsgFormat, in Tests per require().
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LastMsgFormat = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const pad = (n) => String(n).padStart(2, '0');

  function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  /** @param {number} ts  @param {number} [nowMs] */
  function formatLastMsg(ts, nowMs = Date.now()) {
    if (!Number.isFinite(ts)) return '–';
    const d = new Date(ts);
    const now = new Date(nowMs);
    const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    if (sameDay(d, now)) return time;
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (sameDay(d, yesterday)) return `gestern ${time}`;
    const date = `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.`;
    return d.getFullYear() === now.getFullYear() ? `${date} ${time}` : `${date}${d.getFullYear()} ${time}`;
  }

  /** „vor 5 min“, „vor 3 h“, „vor 2 Tagen“ */
  function agoText(ts, nowMs = Date.now()) {
    if (!Number.isFinite(ts)) return '';
    const min = Math.max(0, Math.floor((nowMs - ts) / 60000));
    if (min < 1) return 'gerade eben';
    if (min < 60) return `vor ${min} min`;
    const h = Math.floor(min / 60);
    if (h < 24) return `vor ${h} h`;
    const days = Math.floor(h / 24);
    return days === 1 ? 'vor 1 Tag' : `vor ${days} Tagen`;
  }

  function titleLastMsg(ts, nowMs = Date.now()) {
    if (!Number.isFinite(ts)) return 'Keine Nachricht in den Chat-Logs';
    const d = new Date(ts);
    const full = `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    return `${full} · ${agoText(ts, nowMs)}`;
  }

  return { formatLastMsg, titleLastMsg, agoText };
});
