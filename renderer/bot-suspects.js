/* global modHub */
/**
 * Tab „Bot-Verdacht“: listet User mit maschinenartigem Chat-Verhalten
 * (fester Takt, gleiche Nachrichten, Satzlisten) aus den Chat-Logs der letzten Stunden.
 */
(function () {
  'use strict';

  const FOREGROUND_MS = 2 * 60 * 1000;
  const BACKGROUND_MS = 10 * 60 * 1000;
  const LEVEL_RANK = { niedrig: 1, mittel: 2, hoch: 3 };
  const PREFS_KEY = 'modhub.botSuspects.prefs';

  const state = {
    data: null,
    site: 'com',
    loading: false,
    detail: null,
    timer: null,
    lastRunAt: 0,
    history: null,
    historyAt: 0,
    historyKey: ''
  };
  const HISTORY_TTL_MS = 10 * 60 * 1000;
  const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

  const $ = (id) => document.getElementById(id);

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getSite() {
    return document.body.classList.contains('site-eu') ? 'eu' : 'com';
  }

  function loadPrefs() {
    try {
      return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') || {};
    } catch {
      return {};
    }
  }

  function savePrefs(patch) {
    const p = { ...loadPrefs(), ...patch };
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(p));
    } catch {
      /* ignore */
    }
    return p;
  }

  function ignoreKey(site) {
    return `modhub.botSuspects.ignore.${site === 'eu' ? 'eu' : 'com'}`;
  }

  function getIgnoreList(site = getSite()) {
    try {
      const arr = JSON.parse(localStorage.getItem(ignoreKey(site)) || '[]');
      return Array.isArray(arr) ? arr.filter(Boolean) : [];
    } catch {
      return [];
    }
  }

  function setIgnoreList(list, site = getSite()) {
    const uniq = [];
    const seen = new Set();
    for (const u of list) {
      const k = String(u).trim().toLowerCase();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      uniq.push(String(u).trim());
    }
    localStorage.setItem(ignoreKey(site), JSON.stringify(uniq));
    return uniq;
  }

  function fmtTime(ts) {
    if (!Number.isFinite(ts)) return '—';
    const d = new Date(ts);
    const time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    if (d.toDateString() === new Date().toDateString()) return time;
    return `${d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })} ${time}`;
  }

  function agoText(ts) {
    if (!Number.isFinite(ts)) return '';
    const min = Math.max(0, Math.round((Date.now() - ts) / 60000));
    if (min < 1) return 'gerade eben';
    if (min < 60) return `vor ${min} min`;
    const h = Math.round(min / 60);
    if (h < 24) return `vor ${h} h`;
    return `am ${new Date(ts).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })}`;
  }

  /** Nach der letzten Nachricht gemutet → erledigt, zählt nicht mit */
  function isHandled(s) {
    return s?.muteState === 'handled';
  }

  function muteChip(s, long = false) {
    if (s.muteState === 'handled') {
      return `<span class="analyse-chip analyse-chip-muted" title="Nach seiner letzten Nachricht gemutet – zählt nicht mit. Schreibt er nach dem Mute wieder im alten Muster, taucht er wieder auf.">gemutet · ${esc(agoText(s.mutedAt))}</span>`;
    }
    if (s.muteState === 'again') {
      return `<span class="analyse-chip bot-chip-again" title="Gemutet ${esc(fmtTime(s.mutedAt))} – bewertet werden nur die Nachrichten nach dem Mute">wieder auffällig nach Mute</span>`;
    }
    if (s.muteState === 'earlier') {
      return `<span class="analyse-chip analyse-chip-muted" title="Letzter Mute ${esc(new Date(s.mutedAt).toLocaleString('de-DE'))} – vor dem Zeitfenster">früher gemutet</span>`;
    }
    return s.mutedLocal ? `<span class="analyse-chip analyse-chip-muted">${long ? 'Gemutet (lokal)' : 'gemutet'}</span>` : '';
  }

  function fmtDur(sec) {
    if (!Number.isFinite(sec)) return '';
    if (sec >= 3600) return `${(Math.round(sec / 360) / 10).toString().replace('.', ',')} h`;
    if (sec >= 120) return `${(Math.round(sec / 6) / 10).toString().replace('.', ',')} min`;
    return `${Math.round(sec)} s`;
  }

  function isWatched(username) {
    return typeof window.isWatchedUser === 'function' && window.isWatchedUser(username);
  }

  function minLevel() {
    return $('botMinLevel')?.value || 'niedrig';
  }

  function filteredSuspects() {
    const min = LEVEL_RANK[minLevel()] || 1;
    const rankFilter = $('botRankFilter')?.value || 'all';
    const meta = window.ModHubUserMeta;
    const rows = (state.data?.suspects || []).filter(
      (s) => (LEVEL_RANK[s.level] || 0) >= min && (!meta || meta.matchesRankFilter(s.username, rankFilter))
    );
    // Erledigte (gemutet) immer ganz unten
    return [...rows.filter((s) => !isHandled(s)), ...rows.filter(isHandled)];
  }

  function setStatus(html, isError = false) {
    const el = $('botStatus');
    if (!el) return;
    el.innerHTML = html;
    el.classList.toggle('warn', !!isError);
  }

  function updateTabBadge() {
    const badge = $('tabBotCount');
    if (!badge) return;
    const n = (state.data?.suspects || []).filter((s) => !isHandled(s) && (LEVEL_RANK[s.level] || 0) >= 2).length;
    badge.textContent = String(n);
    badge.classList.toggle('hidden', n === 0);
    badge.title = n ? `${n} User mit mittlerem oder hohem Bot-Verdacht` : '';
  }

  function timingCell(t) {
    if (!t) return '—';
    const parts = [];
    if (t.runLength >= 6 && t.runDurationMin >= 20) {
      parts.push(`alle ${fmtDur(t.runPeriodSec)} · ${t.runLength + 1}× in Folge`);
    }
    if (t.bandShare >= 0.5 && t.score >= 12) {
      parts.push(`${Math.round(t.bandShare * 100)} % in ${fmtDur(t.bandLoSec)}–${fmtDur(t.bandHiSec)}`);
    }
    return parts.length ? esc(parts.join(' / ')) : '<span class="hint">unauffällig</span>';
  }

  function patternCell(r) {
    if (!r) return '—';
    const parts = [];
    if (r.clusterScore > 0 && r.topClusterSize >= 3) {
      parts.push(`${r.topClusterSize}× gleich (${Math.round(r.topClusterShare * 100)} %)`);
    }
    if (r.cycleRepeats >= 2) parts.push(`Satzliste ${r.cycleRepeats}×`);
    return parts.length ? esc(parts.join(' / ')) : '<span class="hint">unauffällig</span>';
  }

  function fmtNum(n, digits = 3) {
    if (!Number.isFinite(n)) return '–';
    return String(Math.round(n * 10 ** digits) / 10 ** digits).replace('.', ',');
  }

  function rainCell(r) {
    if (!r) return '<span class="hint">–</span>';
    if (!r.received) return '<span class="hint">0</span>';
    const med = state.data?.rainMedian;
    const title = `${r.received} Rains bei den Nachrichten im Zeitfenster = ${fmtNum(r.perMsg)} pro Nachricht${
      r.ratio != null ? ` · ${fmtNum(r.ratio, 1)}× Chat-Median (${fmtNum(med)})` : ''
    }`;
    return `<span class="bot-rain${r.high ? ' is-high' : ''}" title="${esc(title)}">${r.received}${
      r.ratio != null ? ` · ${fmtNum(r.ratio, 1)}×` : ''
    }</span>`;
  }

  function historyFor(username) {
    const h = state.history;
    if (!h?.users) return null;
    return h.users[String(username).toLowerCase()] || null;
  }

  function dayLabel(d) {
    const dt = new Date(d.startMs);
    return `${WEEKDAYS[dt.getDay()]} ${String(dt.getDate()).padStart(2, '0')}.${String(dt.getMonth() + 1).padStart(2, '0')}.`;
  }

  function historyCell(username) {
    const rows = historyFor(username);
    if (!rows) return '<span class="hint">…</span>';
    const days = state.history.days || [];
    const bars = rows
      .map((r, i) => {
        const d = days[i];
        let cls = 'none';
        let h = 2;
        let tip = `${d ? dayLabel(d) : ''}: `;
        if (d && !d.hasLog) {
          cls = 'nolog';
          tip += 'kein Log';
        } else if (r.score == null) {
          cls = r.messages ? 'few' : 'none';
          tip += r.messages ? `${r.messages} Nachrichten (zu wenig)` : 'nicht im Chat';
        } else {
          h = Math.max(3, Math.round((r.score / 100) * 18));
          cls = r.score >= 70 ? 'high' : r.score >= 50 ? 'mid' : r.score >= 35 ? 'low' : 'ok';
          tip += `Score ${r.score} · ${r.messages} Nachrichten`;
        }
        return `<i class="bot-hbar bot-hbar-${cls}" style="height:${h}px" title="${esc(tip)}"></i>`;
      })
      .join('');
    const flagged = rows.filter((r) => r.score != null && r.score >= 35).length;
    return `<span class="bot-history" title="An ${flagged} von ${rows.length} Tagen auffällig">${bars}</span>`;
  }

  function renderHistoryDetail(s) {
    const box = $('botDetailHistory');
    if (!box) return;
    const rows = historyFor(s.username);
    if (!rows) {
      box.innerHTML = state.history ? '' : '<p class="hint">Verlauf wird geladen…</p>';
      return;
    }
    const days = state.history.days || [];
    const flagged = rows.filter((r) => r.score != null && r.score >= 35).length;
    box.innerHTML = `<p class="hint">Letzte ${rows.length} Tage: an <strong>${flagged}</strong> Tagen auffällig.</p><div class="bot-history-days">${rows
      .map((r, i) => {
        const d = days[i];
        const val = d && !d.hasLog ? 'kein Log' : r.score == null ? (r.messages ? `${r.messages} Msgs` : '–') : `${r.score}`;
        const cls = r.score == null ? '' : r.score >= 70 ? 'high' : r.score >= 50 ? 'mid' : r.score >= 35 ? 'low' : '';
        return `<div class="bot-hday ${cls}"><span>${esc(d ? dayLabel(d) : '')}</span><strong>${esc(val)}</strong>${
          r.score != null ? `<em>${r.messages} Msgs</em>` : ''
        }</div>`;
      })
      .join('')}</div>`;
  }

  async function loadHistory(force = false) {
    if (!modHub?.botScanHistory || !state.data?.suspects?.length) return;
    const names = state.data.suspects.slice(0, 60).map((s) => s.username);
    const key = `${state.site}|${names.map((n) => n.toLowerCase()).sort().join(',')}`;
    if (!force && state.history && state.historyKey === key && Date.now() - state.historyAt < HISTORY_TTL_MS) return;
    try {
      const res = await modHub.botScanHistory({ site: state.site, usernames: names, days: 7 });
      if (!res?.ok) return;
      state.history = res;
      state.historyKey = key;
      state.historyAt = Date.now();
      renderTable();
      renderDetail();
    } catch {
      /* Verlauf ist optional */
    }
  }

  function levelChip(level, score) {
    const cls = level === 'hoch' ? 'bot-level-high' : level === 'mittel' ? 'bot-level-mid' : 'bot-level-low';
    return `<span class="bot-level ${cls}" title="Score ${score}/100">${esc(level)} · ${score}</span>`;
  }

  function renderTable() {
    const body = $('botTableBody');
    if (!body) return;
    const rows = filteredSuspects();
    if (!state.data) {
      body.innerHTML = '<tr><td colspan="9" class="hint">Noch nicht geprüft.</td></tr>';
      return;
    }
    if (!rows.length) {
      body.innerHTML = `<tr><td colspan="9" class="hint">Keine auffälligen User im Zeitfenster${
        minLevel() !== 'niedrig' ? ' (ab Stufe ' + esc(minLevel()) + ')' : ''
      }.</td></tr>`;
      return;
    }
    body.innerHTML = rows
      .map((s) => {
        const u = esc(s.username);
        const on = isWatched(s.username);
        const flags = [
          muteChip(s),
          s.warnedLocal ? '<span class="analyse-chip analyse-chip-muted">gewarnt</span>' : ''
        ].join('');
        const sel = state.detail && state.detail.username.toLowerCase() === s.username.toLowerCase();
        return `<tr class="bot-row${sel ? ' is-selected' : ''}${isHandled(s) ? ' is-muted-handled' : ''}" data-user="${u}">
          <td>${levelChip(s.level, s.score)}</td>
          <td class="case-rank">${window.ModHubUserMeta?.rankHtml(s.username) || '–'}</td>
          <td><strong>${u}</strong> ${flags}<div class="case-sub">${s.messages} Nachrichten</div></td>
          <td class="case-age">${esc(window.ModHubUserMeta?.age(s.username) || '–')}</td>
          <td class="case-why"><div>${timingCell(s.timing)}</div><div>${patternCell(s.repetition)}</div></td>
          <td class="num">${rainCell(s.rain)}</td>
          <td>${historyCell(s.username)}</td>
          <td class="num">${esc(fmtTime(s.lastAt))}</td>
          <td class="bot-actions">
            <button type="button" class="sm bot-hub" data-user="${u}" title="Im Hub validieren / Mod Action">Hub</button>
            <button type="button" class="sm bot-watch hub-watch-btn${on ? ' is-on' : ''}" data-user="${u}" title="${
              on ? 'Von der Watchlist entfernen' : 'Auf die Watchlist'
            }">👁</button>
            <button type="button" class="sm bot-ignore" data-user="${u}" title="Diesen User im Bot-Verdacht nicht mehr anzeigen">Ignorieren</button>
          </td>
        </tr>`;
      })
      .join('');
  }

  function renderDetail() {
    const box = $('botDetail');
    if (!box) return;
    const s = state.detail
      ? (state.data?.suspects || []).find((x) => x.username.toLowerCase() === state.detail.username.toLowerCase())
      : null;
    if (!s) {
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    $('botDetailTitle').textContent = s.username;
    $('botDetailChips').innerHTML = [
      levelChip(s.level, s.score),
      `<span class="analyse-chip">${s.messages} Nachrichten</span>`,
      `<span class="analyse-chip">${esc(fmtTime(s.firstAt))} – ${esc(fmtTime(s.lastAt))}</span>`,
      s.timing?.medianGapSec ? `<span class="analyse-chip">Median-Abstand ${esc(fmtDur(s.timing.medianGapSec))}</span>` : '',
      s.rain?.received
        ? `<span class="analyse-chip${s.rain.high ? ' analyse-chip-muted' : ''}">${s.rain.received} Rains · ${esc(fmtNum(s.rain.perMsg))}/Msg</span>`
        : '',
      muteChip(s, true),
      s.warnedLocal ? '<span class="analyse-chip analyse-chip-muted">Gewarnt (lokal)</span>' : ''
    ].join('');
    $('botDetailReasons').innerHTML = (s.reasons || []).map((r) => `<li>${esc(r)}</li>`).join('');
    renderHistoryDetail(s);
    const samples = [...(s.samples || [])].reverse();
    $('botDetailMsgs').innerHTML = samples
      .map(
        (m) =>
          `<li><time>${esc(fmtTime(m.timestamp))}</time>${
            m.gapSec != null ? `<span class="analyse-gap" title="Abstand zur vorigen Nachricht">+${esc(fmtDur(m.gapSec))}</span>` : ''
          }${esc(m.message)}</li>`
      )
      .join('');
    const wb = $('btnBotDetailWatch');
    if (wb) {
      const on = isWatched(s.username);
      wb.classList.toggle('is-on', on);
      wb.textContent = on ? '👁 Auf Watchlist' : '👁 Watchlist';
    }
  }

  function renderIgnoreList() {
    const list = getIgnoreList();
    const el = $('botIgnoreList');
    const cnt = $('botIgnoreCount');
    if (cnt) cnt.textContent = String(list.length);
    if (!el) return;
    el.innerHTML = list.length
      ? list
          .map(
            (u) =>
              `<span class="analyse-chip bot-ignored">${esc(u)} <button type="button" class="bot-unignore" data-user="${esc(u)}" title="Wieder prüfen">×</button></span>`
          )
          .join(' ')
      : '<span class="hint">Niemand ignoriert.</span>';
  }

  function renderAll() {
    renderTable();
    renderDetail();
    renderIgnoreList();
    updateTabBadge();
  }

  function statusText(res) {
    const at = new Date(state.lastRunAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    const site = res.site === 'eu' ? 'stake.eu' : 'stake.com';
    if (res.empty) {
      return `Keine Chat-Logs für die letzten ${res.hours} h (${site}). „Chat-Log“ in den Settings muss an sein. · Stand ${at}`;
    }
    const all = filteredSuspects();
    const handled = all.filter(isHandled).length;
    const n = all.length - handled;
    return `<strong>${n}</strong> auffällig${handled ? ` · ${handled} gemutet (erledigt, zählt nicht)` : ''} · ${res.analysedUsers.toLocaleString('de-DE')} User mit ≥8 Nachrichten geprüft · ${res.messages.toLocaleString(
      'de-DE'
    )} Nachrichten der letzten ${res.hours} h (${site}) · Stand ${at}`;
  }

  async function run({ silent = false } = {}) {
    if (state.loading || !modHub?.botScanRun) return;
    state.loading = true;
    const site = getSite();
    const btn = $('btnBotScan');
    if (btn) btn.disabled = true;
    if (!silent) setStatus('Prüfe Chat-Logs…');
    try {
      const res = await modHub.botScanRun({
        site,
        hours: Number($('botHours')?.value) || 6,
        ignoreUsers: getIgnoreList(site)
      });
      if (!res?.ok) {
        setStatus(`Fehler: ${esc(res?.error || 'unbekannt')}`, true);
        return;
      }
      res.site = site;
      state.data = res;
      state.site = site;
      state.lastRunAt = Date.now();
      setStatus(statusText(res));
      renderAll();
      void loadHistory();
    } catch (e) {
      setStatus(`Fehler: ${esc(e?.message || e)}`, true);
    } finally {
      state.loading = false;
      if (btn) btn.disabled = false;
    }
  }

  function isVisible() {
    return !!$('panel-bots')?.classList.contains('active');
  }

  function schedule() {
    clearTimeout(state.timer);
    const auto = $('botAuto')?.checked !== false;
    const wait = isVisible() && auto ? FOREGROUND_MS : BACKGROUND_MS;
    state.timer = setTimeout(async () => {
      await run({ silent: true });
      schedule();
    }, wait);
  }

  function ignoreUser(name) {
    if (!name) return;
    setIgnoreList([...getIgnoreList(), name]);
    if (state.data?.suspects) {
      state.data.suspects = state.data.suspects.filter((s) => s.username.toLowerCase() !== name.toLowerCase());
    }
    if (state.detail?.username.toLowerCase() === name.toLowerCase()) state.detail = null;
    renderAll();
    if (state.data) setStatus(statusText(state.data));
  }

  function openHub(name) {
    const user = String(name || '').replace(/^@/, '');
    if (!user) return;
    if (typeof window.validateAndOpenModAction === 'function') {
      window.validateAndOpenModAction(user, 'mute');
      return;
    }
    const field = $('validateUsername');
    if (field) {
      field.value = user;
      document.querySelector('.tab[data-tab="hub"]')?.click();
      $('btnValidate')?.click();
    }
  }

  function wire() {
    const prefs = loadPrefs();
    if (prefs.hours && $('botHours')) $('botHours').value = String(prefs.hours);
    if (prefs.minLevel && $('botMinLevel')) $('botMinLevel').value = prefs.minLevel;
    if (typeof prefs.auto === 'boolean' && $('botAuto')) $('botAuto').checked = prefs.auto;

    $('btnBotScan')?.addEventListener('click', () => run());
    // Mute aus dem Hub: sofort als erledigt markieren, danach neu prüfen
    window.addEventListener('modhub:user-muted', (e) => {
      const name = String(e.detail?.username || '').toLowerCase();
      const site = e.detail?.site === 'eu' ? 'eu' : 'com';
      const s = name && state.site === site ? (state.data?.suspects || []).find((x) => x.username.toLowerCase() === name) : null;
      if (s) {
        s.muteState = 'handled';
        s.mutedAt = Date.now();
        s.mutedLocal = true;
        setStatus(statusText(state.data));
        renderAll();
      }
      clearTimeout(state.muteRescan);
      state.muteRescan = setTimeout(() => void run({ silent: true }), 3000);
    });
    $('botHours')?.addEventListener('change', () => {
      savePrefs({ hours: Number($('botHours').value) });
      run();
    });
    $('botRankFilter')?.addEventListener('change', () => renderAll());
    $('botMinLevel')?.addEventListener('change', () => {
      savePrefs({ minLevel: $('botMinLevel').value });
      renderAll();
      if (state.data) setStatus(statusText(state.data));
    });
    $('botAuto')?.addEventListener('change', () => {
      savePrefs({ auto: $('botAuto').checked });
      schedule();
    });
    $('btnBotDetailClose')?.addEventListener('click', () => {
      state.detail = null;
      renderAll();
    });
    $('btnBotDetailHub')?.addEventListener('click', () => state.detail && openHub(state.detail.username));
    $('btnBotDetailWatch')?.addEventListener('click', () => {
      if (state.detail && typeof window.toggleWatchUser === 'function') {
        void window.toggleWatchUser(state.detail.username, { source: 'bot' });
      }
    });
    $('btnBotDetailIgnore')?.addEventListener('click', () => state.detail && ignoreUser(state.detail.username));

    $('panel-bots')?.addEventListener('click', (e) => {
      const hub = e.target.closest('.bot-hub');
      if (hub) {
        openHub(hub.dataset.user);
        return;
      }
      const watch = e.target.closest('.bot-watch');
      if (watch) {
        if (typeof window.toggleWatchUser === 'function') void window.toggleWatchUser(watch.dataset.user, { source: 'bot' });
        return;
      }
      const ign = e.target.closest('.bot-ignore');
      if (ign) {
        ignoreUser(ign.dataset.user);
        return;
      }
      const un = e.target.closest('.bot-unignore');
      if (un) {
        const name = un.dataset.user.toLowerCase();
        setIgnoreList(getIgnoreList().filter((u) => u.toLowerCase() !== name));
        renderIgnoreList();
        run({ silent: true });
        return;
      }
      const row = e.target.closest('.bot-row');
      if (row) {
        state.detail = { username: row.dataset.user };
        renderAll();
      }
    });
  }

  function init() {
    wire();
    renderAll();
    if (!modHub?.botScanRun) {
      setStatus('Bot-Verdacht-API nicht verfügbar — App neu starten.', true);
      return;
    }
    // erster Hintergrund-Scan kurz nach dem Start, damit der Tab-Zähler stimmt
    state.timer = setTimeout(async () => {
      await run({ silent: true });
      schedule();
    }, 20000);
  }

  window.BotSuspectsPanel = {
    init,
    refresh: run,
    onTabShow() {
      const site = getSite();
      const stale = !state.data || state.site !== site || Date.now() - state.lastRunAt > 60000;
      if (stale) run();
      else renderAll();
      schedule();
    },
    onWatchlistChanged() {
      renderTable();
      renderDetail();
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
