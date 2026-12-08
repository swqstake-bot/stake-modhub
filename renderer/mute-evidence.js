/* global modHub */
/**
 * Mod-Modal → Tab „Beweise“: zeigt die beim Mute automatisch gesicherten Nachrichten
 * (was der User in den 30 Minuten davor geschrieben hat). Nur Mutes ab v0.4.105 — nichts rückwirkend.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MuteEvidence = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  function fmtDateTime(ms) {
    if (!Number.isFinite(ms)) return '?';
    const d = new Date(ms);
    return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()} ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`;
  }

  function fmtTime(ms) {
    return Number.isFinite(ms) ? new Date(ms).toLocaleTimeString('de-DE') : '?';
  }

  function sourceLabel(src) {
    return src === 'automute' ? 'Automute' : src === 'warn' ? 'Warnung' : 'Hub';
  }

  function entryTitle(e) {
    return [fmtDateTime(e.at), e.reason || 'ohne Grund', e.period, sourceLabel(e.source)].filter(Boolean).join(' · ');
  }

  /** Klartext für Appeal-Antworten / Notizen. */
  function entryToText(e) {
    const head = `${e.source === 'warn' ? 'Warnung' : 'Mute'} ${entryTitle(e)} — ${e.username}`;
    if (!e.hasLog) return `${head}\n(Chat-Log war aus, keine Nachrichten gesichert)`;
    if (!e.lines?.length) return `${head}\n(keine Nachrichten in den ${e.beforeMin || 30} min davor)`;
    const body = e.lines.map((l) => `${fmtTime(l.timestamp)} ${l.own ? '' : `[${l.username}] `}${l.message}`).join('\n');
    return `${head}\n${body}`;
  }

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  const state = { texts: [] };

  function render(entries, { el, metaEl, username }) {
    state.texts = entries.map(entryToText);
    if (!entries.length) {
      el.innerHTML = `<p class="hint">Für ${esc(username)} sind noch keine Beweise gespeichert. Ab jetzt wird bei jedem Mute und jeder Warnung automatisch gesichert, was der User in den 30 min davor geschrieben hat.</p>`;
      if (metaEl) metaEl.textContent = '0 gesicherte Mutes';
      return;
    }
    el.innerHTML = entries
      .map((e, i) => {
        const lines = !e.hasLog
          ? '<p class="hint">Chat-Log war beim Mute aus — nichts gesichert.</p>'
          : !e.lines?.length
            ? `<p class="hint">Keine Nachrichten in den ${esc(e.beforeMin || 30)} min vor dem Mute.</p>`
            : `<ul class="analyse-msg-list evidence-lines">${e.lines
                .map(
                  (l) =>
                    `<li class="${l.own ? 'own' : 'other'}"><time>${esc(fmtTime(l.timestamp))}</time>${
                      l.own ? '' : `<span class="evidence-other">${esc(l.username)}:</span> `
                    }${esc(l.message)}</li>`
                )
                .join('')}</ul>`;
        return `<section class="evidence-block">
          <div class="evidence-head row-inline">
            <strong>${esc(entryTitle(e))}</strong>
            <button type="button" class="sm evidence-copy" data-idx="${i}" title="Als Text in die Zwischenablage">📋 Kopieren</button>
          </div>
          ${lines}
        </section>`;
      })
      .join('');
    if (metaEl) metaEl.textContent = `${entries.length} gesicherte Mutes/Warnungen · jeweils 30 min davor`;
  }

  async function load({ username, site, el, metaEl }) {
    if (!el) return;
    if (!username || !modHub?.muteEvidenceList) {
      el.innerHTML = '<p class="hist-empty">Zuerst User validieren.</p>';
      return;
    }
    el.innerHTML = '<p class="hist-empty">Lade…</p>';
    const res = await modHub.muteEvidenceList({ site, username });
    if (!res?.ok) {
      el.innerHTML = `<p class="hist-empty">Fehler: ${esc(res?.error || 'unbekannt')}</p>`;
      if (metaEl) metaEl.textContent = 'Fehler';
      return;
    }
    render(res.entries || [], { el, metaEl, username });
  }

  async function copy(idx) {
    const text = state.texts[idx];
    if (!text) return false;
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  return { load, copy, entryToText, render };
});
