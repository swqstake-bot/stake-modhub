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
    lastRunAt: 0
  };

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
    return (state.data?.suspects || []).filter((s) => (LEVEL_RANK[s.level] || 0) >= min);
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
    const n = (state.data?.suspects || []).filter((s) => (LEVEL_RANK[s.level] || 0) >= 2).length;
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

  function levelChip(level, score) {
    const cls = level === 'hoch' ? 'bot-level-high' : level === 'mittel' ? 'bot-level-mid' : 'bot-level-low';
    return `<span class="bot-level ${cls}" title="Score ${score}/100">${esc(level)} · ${score}</span>`;
  }

  function renderTable() {
    const body = $('botTableBody');
    if (!body) return;
    const rows = filteredSuspects();
    if (!state.data) {
      body.innerHTML = '<tr><td colspan="7" class="hint">Noch nicht geprüft.</td></tr>';
      return;
    }
    if (!rows.length) {
      body.innerHTML = `<tr><td colspan="7" class="hint">Keine auffälligen User im Zeitfenster${
        minLevel() !== 'niedrig' ? ' (ab Stufe ' + esc(minLevel()) + ')' : ''
      }.</td></tr>`;
      return;
    }
    body.innerHTML = rows
      .map((s) => {
        const u = esc(s.username);
        const on = isWatched(s.username);
        const flags = [
          s.mutedLocal ? '<span class="analyse-chip analyse-chip-muted">gemutet</span>' : '',
          s.warnedLocal ? '<span class="analyse-chip analyse-chip-muted">gewarnt</span>' : ''
        ].join('');
        const sel = state.detail && state.detail.username.toLowerCase() === s.username.toLowerCase();
        return `<tr class="bot-row${sel ? ' is-selected' : ''}" data-user="${u}">
          <td>${levelChip(s.level, s.score)}</td>
          <td><strong>${u}</strong> ${flags}</td>
          <td class="num">${s.messages}</td>
          <td>${timingCell(s.timing)}</td>
          <td>${patternCell(s.repetition)}</td>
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
      s.mutedLocal ? '<span class="analyse-chip analyse-chip-muted">Gemutet (lokal)</span>' : '',
      s.warnedLocal ? '<span class="analyse-chip analyse-chip-muted">Gewarnt (lokal)</span>' : ''
    ].join('');
    $('botDetailReasons').innerHTML = (s.reasons || []).map((r) => `<li>${esc(r)}</li>`).join('');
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
    const n = filteredSuspects().length;
    return `<strong>${n}</strong> auffällig · ${res.analysedUsers.toLocaleString('de-DE')} User mit ≥8 Nachrichten geprüft · ${res.messages.toLocaleString(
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
    $('botHours')?.addEventListener('change', () => {
      savePrefs({ hours: Number($('botHours').value) });
      run();
    });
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
