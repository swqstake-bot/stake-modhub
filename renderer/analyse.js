/* global modHub, StakeModPolicy */
(function () {
  'use strict';

  const MAX_PICKS = 2;

  const state = {
    data: null,
    detailUser: null,
    picks: [],
    picksMonth: '',
    loading: false,
    enforcementBucket: 'spam',
    sort: {
      friendlist: { col: 'friendMatchScore', dir: 'desc' },
      enforcement: {
        spam: { col: 'spamMatch', dir: 'desc' },
        toxic: { col: 'toxicMatch', dir: 'desc' },
        bot: { col: 'muteMatchScore', dir: 'desc' },
        begging: { col: 'beggingMatch', dir: 'desc' },
        other: { col: 'muteMatchScore', dir: 'desc' }
      }
    }
  };

  const STAT_HELP = {
    rank: 'Position nach aktueller Sortierung.',
    user: 'Stake-Username im gewählten Zeitraum.',
    pick: 'Max. 2 Kandidaten für die Friendlist markieren.',
    activeDays: 'Kalendertage mit mindestens einer Nachricht — zeigt Regelmäßigkeit.',
    totalMessages: 'Anzahl ausgewerteter Chat-Nachrichten im Zeitraum.',
    friendMatchScore:
      '0–100: Nähe zu aktiven Stammchattern laut Mod-Studie. Höher = besserer Friendlist-Kandidat.',
    qualityScore:
      '0–100: Engagement-Score aus Regelmäßigkeit, Wortlänge, Vielfalt und @-Replies; sinkt bei Spam-Mustern.',
    avgWordsPerMessage: 'Durchschnittliche Wörter pro Nachricht — Unterhaltung vs. Ein-Wort-Spam.',
    lowQualityRatio:
      'Anteil Low-Quality-Nachrichten: gz, bust, Kurztext, Emoji-Flut, Community-Kürzel.',
    replyRatio: 'Anteil Nachrichten mit @-Erwähnung — echtes Gespräch statt Ein-Weg-Spam.',
    spamMatch:
      '0–100: Ähnlichkeit mit echten Spam-Mutes (LQ, GZ-Anteil am Chat, Kurztext). Kalibriert an 45 Fälle.',
    toxicMatch: '0–100: Ähnlichkeit mit echten Toxic-Mutes (Beleidigungen, Hass). Kalibriert an 14 Fälle.',
    muteMatchScore: '0–100: Höchster kalibrierter Match-Score der zugeordneten Kategorie.',
    beggingMatch:
      '0–100: Bettel-/Rain-/Tip-Muster — Rain-Bitten, Spendenfragen, @-Tip-Druck.',
    beggingRatio: 'Anteil Nachrichten mit Bettel-Heuristik (Rain, Tip, Spende, Borgen).',
    toxicRatio: 'Anteil Nachrichten mit Toxic-Heuristik (Beleidigung, Aggression, Hass).',
    gzBustRatio:
      'Anteil gz/bust an allen Nachrichten — relativ zur Chat-Aktivität. Wichtiger als gz× absolut.',
    enforcementTier:
      'Zuordnung: Spam, Toxic, Bot, Bettel, Multi, Flood oder Grenzfall (unscharfe Signale, manuell prüfen).',
    flags: 'Kurzsignale (Chips) — vor allem bei Grenzfällen. User anklicken für Beispiel-Nachrichten.',
    action: 'Hub öffnet den User direkt im Mod Action Modal.',
    vip: 'VIP-Rang aus dem Live-Chat (seit App-Start). – = User hat seitdem nicht geschrieben.',
    age: 'Konto-Alter aus dem Live-Chat (seit App-Start). – = unbekannt.',
    why: 'Warum der User in dieser Liste steht: Anteile der Heuristiken bzw. Signale.',
    rain: 'Rains empfangen, seit die App läuft (aus dem Live-Chat). – = User seitdem nicht gesehen.',
    lastAt: 'Letzte Chat-Nachricht des Users: aus den Chat-Logs, neuer aus dem Live-Chat seit dem Laden. Heute nur Uhrzeit, gestern „gestern“, sonst Datum. Tooltip: genaues Datum.',
    hist: 'Chat-Aktivität der letzten 7 Tage aus den Chat-Logs (ein Balken pro Tag, Höhe = Nachrichten).'
  };

  const FRIENDLIST_COLS = [
    { key: 'pick', label: '☑', helpKey: 'pick' },
    { key: 'rank', label: '#', helpKey: 'rank' },
    { key: 'user', label: 'User', sortKey: 'username', helpKey: 'user' },
    { key: 'activeDays', label: 'Tage', sortKey: 'activeDays', num: true, helpKey: 'activeDays' },
    { key: 'totalMessages', label: 'Msgs', sortKey: 'totalMessages', num: true, helpKey: 'totalMessages' },
    {
      key: 'friendMatchScore',
      label: 'Match',
      sortKey: 'friendMatchScore',
      num: true,
      helpKey: 'friendMatchScore'
    },
    { key: 'qualityScore', label: 'Qualität', sortKey: 'qualityScore', num: true, helpKey: 'qualityScore' },
    {
      key: 'avgWordsPerMessage',
      label: 'Ø Wörter',
      sortKey: 'avgWordsPerMessage',
      num: true,
      helpKey: 'avgWordsPerMessage'
    },
    { key: 'lowQualityRatio', label: 'LQ', sortKey: 'lowQualityRatio', num: true, helpKey: 'lowQualityRatio' },
    { key: 'replyRatio', label: '@Reply', sortKey: 'replyRatio', num: true, helpKey: 'replyRatio' },
    { key: 'lastAt', label: 'Letzte Msg', sortKey: 'lastMessageAt', num: true, helpKey: 'lastAt' },
    { key: 'action', label: 'Aktion', helpKey: 'action' }
  ];

  const TIER_SORT = { bot: 0, spam: 1, toxic: 2, begging: 3, coord: 4, flood: 5, review: 6 };

  function enforcementCols(bucket) {
    const matchKey =
      bucket === 'spam'
        ? 'spamMatch'
        : bucket === 'toxic'
          ? 'toxicMatch'
          : bucket === 'begging'
            ? 'beggingMatch'
            : 'muteMatchScore';
    const matchHelp =
      bucket === 'spam'
        ? 'spamMatch'
        : bucket === 'toxic'
          ? 'toxicMatch'
          : bucket === 'begging'
            ? 'beggingMatch'
            : 'muteMatchScore';
    return [
      { key: 'match', label: 'Stufe · Score', sortKey: matchKey, num: false, helpKey: matchHelp },
      { key: 'vip', label: 'Rang', helpKey: 'vip' },
      { key: 'user', label: 'User', sortKey: 'username', helpKey: 'user' },
      { key: 'age', label: 'Konto', helpKey: 'age' },
      { key: 'why', label: 'Warum', helpKey: 'why' },
      { key: 'rain', label: 'Rain', num: true, helpKey: 'rain' },
      { key: 'hist', label: '7 Tage', helpKey: 'hist' },
      { key: 'lastAt', label: 'Letzte Msg', sortKey: 'lastMessageAt', num: true, helpKey: 'lastAt' },
      { key: 'totalMessages', label: 'Msgs', sortKey: 'totalMessages', num: true, helpKey: 'totalMessages' },
      { key: 'action', label: 'Aktion', helpKey: 'action' }
    ];
  }

  /** Letzte Nachricht: aus den Chat-Logs, neuer aus dem Live-Chat seit dem Laden */
  function lastMsgAt(row) {
    const fromLogs = Number(row?.lastMessageAt);
    const live = window.ModHubUserMeta?.lastMessageAt?.(row?.username, state.analyseSite);
    const vals = [fromLogs, Number(live)].filter((v) => Number.isFinite(v) && v > 0);
    return vals.length ? Math.max(...vals) : NaN;
  }

  function lastMsgCell(row) {
    const ts = lastMsgAt(row);
    const f = window.LastMsgFormat;
    if (!f || !Number.isFinite(ts)) return '–';
    return `<span title="${esc(f.titleLastMsg(ts))}">${esc(f.formatLastMsg(ts))}</span>`;
  }

  const ENF_BUCKET_META = {
    spam: {
      label: 'Spam / LQ',
      hint: 'gz-Wiederholer, Kurztext, hoher LQ-Anteil — kalibriert an Spam-Mutes.',
      matchLabel: 'Spam-Match',
      cols: 8
    },
    toxic: {
      label: 'Toxic',
      hint: 'Beleidigungen, Hass, Eskalation — kalibriert an Toxic-Mutes.',
      matchLabel: 'Toxic-Match',
      cols: 7
    },
    bot: {
      label: 'Bot-Verdacht',
      hint: 'Rhythmus, Flood-Muster, Bot-Signale.',
      matchLabel: 'Match',
      cols: 7
    },
    begging: {
      label: 'Bettler',
      hint: 'Rain-/Tip-Bitten, Spendenfragen, @-Druck — Bettel-Match.',
      matchLabel: 'Bettel-Match',
      cols: 7
    },
    other: {
      label: 'Weitere',
      hint: 'Multi-Account, Grenzfälle — unscharfe Signale manuell prüfen.',
      matchLabel: 'Match',
      cols: 7
    }
  };

  function $(id) {
    return document.getElementById(id);
  }

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function attrEsc(s) {
    return String(s ?? '').replace(/"/g, '&quot;');
  }

  function pct(v) {
    return `${Math.round((Number(v) || 0) * 100)}%`;
  }

  function flagsSortKey(row) {
    const chips = row.chips || [];
    const labels = chips.map((c) => c.label).join(' ');
    return `${String(chips.length).padStart(2, '0')}|${labels.toLowerCase()}`;
  }

  function sortValue(row, col, bucket) {
    if (col === 'username') return (row.username || '').toLowerCase();
    if (col === 'flags') return flagsSortKey(row);
    if (col === 'enforcementTier') return TIER_SORT[row.enforcementTier] ?? 9;
    if (col === 'spamMatch' || col === 'toxicMatch' || col === 'beggingMatch' || col === 'muteMatchScore') {
      return Number(row[col]) || 0;
    }
    if (col === 'match') return bucketMatchValue(row, bucket);
    if (col === 'lastMessageAt') {
      const t = lastMsgAt(row);
      return Number.isFinite(t) ? t : 0;
    }
    const v = row[col];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    return Number(v) || 0;
  }

  function sortRows(rows, col, dir, bucket) {
    const list = [...rows];
    const mult = dir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      const av = sortValue(a, col, bucket);
      const bv = sortValue(b, col, bucket);
      if (typeof av === 'string' && typeof bv === 'string') {
        return av.localeCompare(bv, 'de') * mult;
      }
      return (av - bv) * mult;
    });
    return list;
  }

  function renderTableHead(theadId, cols, sortState, tableId) {
    const head = $(theadId);
    if (!head) return;
    head.innerHTML = `<tr>${cols
      .map((c) => {
        if (!c.sortKey) {
          return `<th${c.num ? ' class="num"' : ''} title="${esc(STAT_HELP[c.helpKey] || '')}">${esc(c.label)}</th>`;
        }
        const active = sortState.col === c.sortKey;
        const arrow = active ? (sortState.dir === 'asc' ? ' ▲' : ' ▼') : '';
        const cls = ['analyse-sort', c.num ? 'num' : '', active ? 'analyse-sort-active' : '']
          .filter(Boolean)
          .join(' ');
        return `<th class="${cls}" data-sort="${esc(c.sortKey)}" data-table="${esc(tableId)}" title="${esc(STAT_HELP[c.helpKey] || '')} — Klicken zum Sortieren">${esc(c.label)}${arrow}</th>`;
      })
      .join('')}</tr>`;
  }

  function renderStatLegend(cols, bodyId) {
    const el = $(bodyId);
    if (!el) return;
    el.innerHTML = cols
      .filter((c) => c.helpKey && STAT_HELP[c.helpKey])
      .map(
        (c) =>
          `<dt>${esc(c.label)}</dt><dd>${esc(STAT_HELP[c.helpKey])}</dd>`
      )
      .join('');
  }

  function colSpanFor(cols) {
    return cols.length;
  }

  function handleSortClick(tableId, sortKey) {
    if (!sortKey) return;
    if (tableId === 'friendlist') {
      const s = state.sort.friendlist;
      if (s.col === sortKey) s.dir = s.dir === 'asc' ? 'desc' : 'asc';
      else {
        s.col = sortKey;
        s.dir = sortKey === 'username' ? 'asc' : 'desc';
      }
      renderFriendlist();
      return;
    }
    const bucket = state.enforcementBucket || 'spam';
    const s = state.sort.enforcement[bucket];
    if (!s) return;
    if (s.col === sortKey) s.dir = s.dir === 'asc' ? 'desc' : 'asc';
    else {
      s.col = sortKey;
      s.dir = sortKey === 'username' || sortKey === 'enforcementTier' || sortKey === 'flags' ? 'asc' : 'desc';
    }
    renderEnforcement();
  }

  function picksStorageKey(monthKey) {
    const site = document.body.classList.contains('site-eu') ? 'eu' : 'com';
    return `modhub-friendlist-picks-${site}-${monthKey || 'default'}`;
  }

  function getAnalyseSite() {
    return document.body.classList.contains('site-eu') ? 'eu' : 'com';
  }

  function currentMonthKey() {
    const r = state.data?.range;
    if (r?.fromMs) {
      const d = new Date(r.fromMs);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    }
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}`;
  }

  function loadPicks(monthKey) {
    try {
      const raw = localStorage.getItem(picksStorageKey(monthKey));
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.slice(0, MAX_PICKS) : [];
    } catch (_) {
      return [];
    }
  }

  function savePicks() {
    localStorage.setItem(picksStorageKey(state.picksMonth), JSON.stringify(state.picks));
    renderPicksBar();
  }

  function renderPicksBar() {
    const el = $('analysePicksLabel');
    if (!el) return;
    if (!state.picks.length) {
      el.textContent = 'Auswahl: noch niemand (0/2)';
      return;
    }
    el.innerHTML = `Auswahl <strong>${state.picks.length}/${MAX_PICKS}</strong>: ${state.picks.map((u) => esc(u)).join(', ')}`;
  }

  function isWatched(username) {
    return typeof window.isWatchedUser === 'function' && window.isWatchedUser(username);
  }

  /** Hub + 👁 Watch buttons for a table row. `u` is attr-escaped, `username` raw. */
  function actionButtonsHtml(u, username) {
    const on = isWatched(username);
    return `<button type="button" class="sm analyse-validate" data-user="${u}" title="Im Hub validieren / Mod Action">Hub</button>
      <button type="button" class="sm analyse-watch hub-watch-btn${on ? ' is-on' : ''}" data-user="${u}" title="${
        on ? 'Von der Watchlist entfernen' : 'Auf die Watchlist — neue Nachrichten landen in der Hub Watch-Box'
      }">👁</button>`;
  }

  function syncDetailWatchButton() {
    const btn = $('btnAnalyseWatch');
    if (!btn) return;
    const name = state.detailUser?.username || '';
    const on = !!name && isWatched(name);
    btn.classList.toggle('is-on', on);
    btn.textContent = on ? '👁 Auf Watchlist' : '👁 Watchlist';
    btn.title = on ? 'Von der Watchlist entfernen' : 'Auf die Watchlist — neue Nachrichten landen in der Hub Watch-Box';
  }

  function openHubModModal(name) {
    if (!name) return;
    const user = name.replace(/^@/, '');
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

  function findRow(username) {
    if (!username || !state.data?.userIndex) return null;
    return state.data.userIndex[username.toLowerCase()] || null;
  }

  function showDetail(row) {
    state.detailUser = row;
    const box = $('analyseDetail');
    if (!box) return;
    box.classList.remove('hidden');
    $('analyseDetailTitle').textContent = row.username;
    const chips = $('analyseDetailChips');
    chips.innerHTML = (row.chips || [])
      .map((c) => `<span class="analyse-chip analyse-chip-${c.severity || 'med'}">${esc(c.label)}</span>`)
      .join('');
    chips.innerHTML += window.RepeatOffenders?.muteChipHtml(row, { long: true, esc }) || '';
    if (row.warnedLocal) chips.innerHTML += '<span class="analyse-chip analyse-chip-muted">Gewarnt (lokal)</span>';
    if (row.veri2) chips.innerHTML += '<span class="analyse-chip">Veri2</span>';
    if (row.duplicateIpWith?.length) {
      chips.innerHTML += `<span class="analyse-chip analyse-chip-med">IP-Dup: ${esc(row.duplicateIpWith.join(', '))}</span>`;
    }
    if (row.topRepeatText) {
      chips.innerHTML += `<span class="analyse-chip">Top-Wdh: ${esc(row.topRepeatText.slice(0, 40))}</span>`;
    }
    if (row.coordPartners?.length) {
      chips.innerHTML += `<span class="analyse-chip analyse-chip-med">Multi mit: ${esc(row.coordPartners.join(', '))}</span>`;
    }
    if (row.friendMatchScore != null) {
      chips.innerHTML += `<span class="analyse-chip analyse-chip-good">Friend-Match ${row.friendMatchScore}</span>`;
      chips.innerHTML += `<span class="analyse-chip">LQ ${pct(row.lowQualityRatio || 0)} · @ ${pct(row.replyRatio || 0)} · Ø ${row.avgWordsPerMessage ?? '—'} Wörter</span>`;
    }
    if (row.firstDaySuspicious) {
      chips.innerHTML += `<span class="analyse-chip analyse-chip-med">Ersttag: ${row.firstDayMessages} Msgs, LQ ${Math.round((row.firstDayLowQualityRatio || 0) * 100)}%</span>`;
    }
    const ul = $('analyseDetailMsgs');
    const samples = row.sampleMessages || [];
    const flagged = samples.filter((m) => m.reason).length;
    const hintEl = $('analyseDetailMsgsHint');
    if (hintEl) {
      if (!samples.length) {
        hintEl.textContent = 'Keine Nachrichten im Zeitraum.';
      } else if (flagged) {
        hintEl.textContent = `${flagged} auffällige Beispiele (markiert) — Rest = Kontext, neueste zuerst.`;
      } else {
        hintEl.textContent = 'Keine klaren Treffer isoliert — zeigt die neuesten Nachrichten als Kontext.';
      }
    }
    ul.innerHTML = samples
      .map((m) => {
        const gap = m.gapSec != null ? ` <span class="analyse-gap">+${m.gapSec}s</span>` : '';
        const tag = m.reason
          ? ` <span class="analyse-msg-tag" title="Warum diese Nachricht gewählt wurde">${esc(m.reason)}</span>`
          : '';
        return `<li><time>${esc(m.time)}</time>${gap}${tag}<span>${esc(m.message)}</span></li>`;
      })
      .join('');
    syncDetailWatchButton();
  }

  function hideDetail() {
    state.detailUser = null;
    $('analyseDetail')?.classList.add('hidden');
  }

  function setPick(username, checked) {
    const key = username.toLowerCase();
    const idx = state.picks.findIndex((p) => p.toLowerCase() === key);
    if (checked && idx < 0 && state.picks.length < MAX_PICKS) {
      state.picks.push(username);
    } else if (!checked && idx >= 0) {
      state.picks.splice(idx, 1);
    }
    savePicks();
    renderFriendlist();
  }

  function tierLabel(tier) {
    return (
      {
        bot: 'Bot',
        coord: 'Multi',
        begging: 'Bettel',
        flood: 'Flood',
        toxic: 'Toxic',
        spam: 'Spam',
        review: 'Grenzfall'
      }[tier] || tier
    );
  }

  function resolvePreset() {
    return $('analysePreset')?.value || 'month';
  }

  function syncPresetUi() {
    const mode = $('analyseMode')?.value || 'friendlist';
    const presetEl = $('analysePreset');
    const labelEl = $('analysePresetLabel');
    if (!presetEl) return;
    if (mode === 'friendlist') {
      presetEl.value = 'month';
      presetEl.disabled = true;
      if (labelEl) labelEl.title = 'Friendlist nutzt immer den Kalendermonat';
    } else {
      presetEl.disabled = false;
      if (labelEl) labelEl.title = '';
    }
  }

  function syncLoadButton() {
    const btn = $('btnAnalyseReload');
    if (!btn) return;
    btn.textContent = state.data?.ok ? 'Neu laden' : 'Laden';
  }

  function renderFriendlist() {
    const tbody = $('analyseFriendlistBody');
    const cols = FRIENDLIST_COLS;
    const colSpan = colSpanFor(cols);
    renderTableHead('analyseFriendlistHead', cols, state.sort.friendlist, 'friendlist');
    renderStatLegend(cols, 'analyseFriendlistLegendBody');
    if (!tbody) return;
    if (!state.data?.ok) {
      tbody.innerHTML = `<tr><td colspan="${colSpan}" class="hint">Auf „Laden“ klicken…</td></tr>`;
      return;
    }
    const raw = state.data?.friendlist || [];
    if (!raw.length) {
      tbody.innerHTML = `<tr><td colspan="${colSpan}" class="hint">Keine Kandidaten — Filter lockern oder mehr Chat-Tage loggen.</td></tr>`;
      return;
    }
    const rows = sortRows(raw, state.sort.friendlist.col, state.sort.friendlist.dir, null);
    tbody.innerHTML = rows
      .map((r, i) => {
        const picked = state.picks.some((p) => p.toLowerCase() === r.username.toLowerCase());
        const disabled = !picked && state.picks.length >= MAX_PICKS;
        const muteCls = r.mutedLocal || r.warnedLocal ? ' analyse-row-muted' : '';
        const u = attrEsc(r.username);
        return `<tr class="analyse-row${muteCls}">
          <td><input type="checkbox" class="analyse-pick" data-user="${u}" ${picked ? 'checked' : ''} ${disabled ? 'disabled' : ''} /></td>
          <td class="num">${i + 1}</td>
          <td><button type="button" class="linklike analyse-user-btn" data-user="${u}">${esc(r.username)}</button></td>
          <td class="num">${r.activeDays}</td>
          <td class="num">${r.totalMessages}</td>
          <td class="num analyse-good">${r.friendMatchScore ?? '—'}</td>
          <td class="num">${r.qualityScore}</td>
          <td class="num">${r.avgWordsPerMessage ?? '—'}</td>
          <td class="num">${pct(r.lowQualityRatio || 0)}</td>
          <td class="num">${pct(r.replyRatio || 0)}</td>
          <td class="num case-last">${lastMsgCell(r)}</td>
          <td class="analyse-act">${actionButtonsHtml(u, r.username)}</td>
        </tr>`;
      })
      .join('');
    renderPicksBar();
  }

  function bucketRows(bucket) {
    const buckets = state.data?.enforcementBuckets;
    if (buckets?.[bucket]?.length) return buckets[bucket];
    if (!bucket || bucket === 'spam') return state.data?.enforcement || [];
    return [];
  }

  function bucketMatchValue(row, bucket) {
    if (bucket === 'spam') return row.spamMatch ?? row.muteMatchScore ?? row.riskScore;
    if (bucket === 'toxic') return row.toxicMatch ?? row.muteMatchScore ?? row.riskScore;
    if (bucket === 'begging') return row.beggingMatch ?? row.muteMatchScore ?? row.riskScore;
    return row.muteMatchScore ?? row.riskScore;
  }

  function renderEnforcementHead(bucket) {
    const cols = enforcementCols(bucket);
    const sortState = state.sort.enforcement[bucket] || state.sort.enforcement.spam;
    renderTableHead('analyseEnforcementHead', cols, sortState, 'enforcement');
    renderStatLegend(cols, 'analyseEnforcementLegendBody');
    return cols;
  }

  function caseLevel(score) {
    const n = Number(score) || 0;
    if (n >= 70) return { label: 'hoch', cls: 'bot-level-high' };
    if (n >= 45) return { label: 'mittel', cls: 'bot-level-mid' };
    return { label: 'niedrig', cls: 'bot-level-low' };
  }

  function caseWhy(r, bucket) {
    const parts = [];
    const add = (label, v) => {
      if (v != null && Number(v) > 0) parts.push(`${label} ${pct(v)}`);
    };
    if (bucket === 'toxic') {
      add('Toxic', r.toxicRatio);
      add('LQ', r.lowQualityRatio);
    } else if (bucket === 'begging') {
      add('Bettel', r.beggingRatio);
      add('@Reply', r.replyRatio);
    } else if (bucket === 'other') {
      if (r.enforcementTier) parts.push(tierLabel(r.enforcementTier));
    } else {
      add('LQ', r.lowQualityRatio);
      add('GZ', r.gzBustRatio);
      add('Toxic', r.toxicRatio);
    }
    const chips = (r.chips || []).slice(0, 3).map((c) => c.label);
    return [...parts, ...chips].map((x) => esc(x)).join(' · ') || '—';
  }

  const HIST_TTL_MS = 10 * 60 * 1000;
  const histState = { key: '', at: 0, data: null, loading: false };

  function caseRainCell(username) {
    const n = window.ModHubUserMeta?.rainCount?.(username);
    if (n == null) return '<span class="hint">–</span>';
    return n ? `<span class="case-rain" title="${n} Rains empfangen seit App-Start">${n}</span>` : '<span class="hint">0</span>';
  }

  function caseHistCell(username) {
    const users = histState.data?.users;
    if (!users) return `<span class="hint">${histState.loading ? '…' : '–'}</span>`;
    const rows = users[String(username).toLowerCase()];
    if (!rows) return '<span class="hint">–</span>';
    const days = histState.data.days || [];
    const max = Math.max(1, ...rows.map((x) => x.messages || 0));
    const bars = rows
      .map((x, i) => {
        const d = days[i];
        const label = d ? new Date(d.startMs).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' }) : '';
        if (d && !d.hasLog) return `<i class="bot-hbar bot-hbar-nolog" style="height:2px" title="${esc(label)}: kein Log"></i>`;
        const m = x.messages || 0;
        const h = m ? Math.max(3, Math.round((m / max) * 18)) : 2;
        return `<i class="bot-hbar bot-hbar-${m ? 'ok' : 'none'}" style="height:${h}px" title="${esc(label)}: ${m} Nachrichten"></i>`;
      })
      .join('');
    const active = rows.filter((x) => x.messages > 0).length;
    return `<span class="bot-history" title="An ${active} von ${rows.length} Tagen im Chat">${bars}</span>`;
  }

  async function loadCaseHistory(rows) {
    if (!modHub?.botScanHistory || !rows?.length || histState.loading) return;
    const names = rows.slice(0, 60).map((r) => r.username);
    const site = state.analyseSite || getAnalyseSite();
    const known = histState.data?.users;
    const missing = !known || names.some((n) => !known[String(n).toLowerCase()]);
    const key = `${site}`;
    if (histState.key === key && Date.now() - histState.at < HIST_TTL_MS && !missing) return;
    histState.loading = true;
    try {
      const want = new Set(names.map((n) => String(n).toLowerCase()));
      if (known && histState.key === key && Date.now() - histState.at < HIST_TTL_MS) Object.keys(known).forEach((k) => want.add(k));
      const res = await modHub.botScanHistory({ site, usernames: [...want].slice(0, 200), days: 7 });
      if (res?.ok) {
        histState.data = res;
        histState.key = key;
        histState.at = Date.now();
      }
    } catch {
      /* Verlauf ist optional */
    } finally {
      histState.loading = false;
    }
    if (histState.data) renderEnforcement();
  }

  function renderEnforcementRow(r, i, bucket) {
    const muteCls = r.mutedLocal ? ' analyse-row-muted' : '';
    const u = attrEsc(r.username);
    const match = bucketMatchValue(r, bucket);
    const lvl = caseLevel(match);
    const meta = window.ModHubUserMeta;
    return `<tr class="analyse-row${muteCls}">
          <td><span class="bot-level ${lvl.cls}" title="Match ${esc(match)}/100">${lvl.label} · ${esc(match)}</span></td>
          <td class="case-rank">${meta?.rankHtml(r.username) || '–'}</td>
          <td><button type="button" class="linklike analyse-user-btn" data-user="${u}">${esc(r.username)}</button> ${window.RepeatOffenders?.muteChipHtml(r, { esc }) || ''}</td>
          <td class="case-age">${esc(meta?.age(r.username) || '–')}</td>
          <td class="case-why">${caseWhy(r, bucket)}</td>
          <td class="num">${caseRainCell(r.username)}</td>
          <td>${caseHistCell(r.username)}</td>
          <td class="num case-last">${lastMsgCell(r)}</td>
          <td class="num">${r.totalMessages}</td>
          <td class="analyse-act">${actionButtonsHtml(u, r.username)}</td>
        </tr>`;
  }

  function updateEnforcementTabs() {
    const buckets = state.data?.enforcementBuckets;
    for (const key of ['spam', 'toxic', 'bot', 'begging', 'other']) {
      const el = $(`analyseEnfCount${key.charAt(0).toUpperCase()}${key.slice(1)}`);
      // aktiv Gemutete zählen nicht mit (wie im Bot-Tab)
      if (el) el.textContent = String((buckets?.[key] || []).filter((r) => !r.mutedLocal).length);
    }
    document.querySelectorAll('.analyse-enf-tab').forEach((btn) => {
      const active = btn.dataset.bucket === state.enforcementBucket;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  }

  function setEnforcementBucket(bucket) {
    if (!ENF_BUCKET_META[bucket]) return;
    state.enforcementBucket = bucket;
    updateEnforcementTabs();
    renderEnforcement();
  }

  function renderEnforcement() {
    const tbody = $('analyseEnforcementBody');
    const bucket = state.enforcementBucket || 'spam';
    const cols = renderEnforcementHead(bucket) || enforcementCols(bucket);
    const colSpan = colSpanFor(cols);
    if (!tbody) return;
    if (!state.data?.ok) {
      tbody.innerHTML = `<tr><td colspan="${colSpan}" class="hint">Auf „Laden“ klicken…</td></tr>`;
      updateEnforcementTabs();
      return;
    }
    updateEnforcementTabs();
    const sortState = state.sort.enforcement[bucket] || state.sort.enforcement.spam;
    const raw = bucketRows(bucket);
    if (!raw.length) {
      tbody.innerHTML = `<tr><td colspan="${colSpan}" class="hint">Keine Kandidaten in dieser Kategorie.</td></tr>`;
      return;
    }
    const rankFilter = $('analyseRankFilter')?.value || 'all';
    const meta = window.ModHubUserMeta;
    const sorted = sortRows(raw, sortState.col, sortState.dir, bucket).filter(
      (r) => !meta || meta.matchesRankFilter(r.username, rankFilter)
    );
    // Aktiv Gemutete (grau) immer ans Ende, abgelaufene Mutes ganz normal einsortiert
    const rows = [...sorted.filter((r) => !r.mutedLocal), ...sorted.filter((r) => r.mutedLocal)];
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="${colSpan}" class="hint">Keine Kandidaten mit diesem Rang-Filter.</td></tr>`;
      return;
    }
    tbody.innerHTML = rows.map((r, i) => renderEnforcementRow(r, i, bucket)).join('');
    if (!histState.loading) void loadCaseHistory(rows);
  }

  function updateModeUi() {
    const mode = $('analyseMode')?.value || 'friendlist';
    $('analyseFriendlistBlock')?.classList.toggle('hidden', mode !== 'friendlist');
    $('analyseEnforcementBlock')?.classList.toggle('hidden', mode !== 'enforcement');
    $('analysePicksBar')?.classList.toggle('hidden', mode !== 'friendlist');
    syncPresetUi();
  }

  function setStatus(text, isError) {
    const el = $('analyseStatus');
    if (!el) return;
    el.innerHTML = text;
    el.classList.toggle('warn', !!isError);
  }

  function setProgress(percent, detail) {
    const wrap = $('analyseProgress');
    const bar = $('analyseProgressBar');
    const pct = $('analyseProgressPct');
    const label = $('analyseProgressLabel');
    if (!wrap || !bar) return;
    wrap.classList.remove('hidden');
    const p = Math.max(0, Math.min(100, percent || 0));
    bar.style.width = `${p}%`;
    if (pct) pct.textContent = `${p}%`;
    if (label) label.textContent = detail || '';
  }

  function hideProgress() {
    $('analyseProgress')?.classList.add('hidden');
    const bar = $('analyseProgressBar');
    if (bar) bar.style.width = '0%';
    $('analyseProgressPct') && ($('analyseProgressPct').textContent = '0%');
    $('analyseProgressLabel') && ($('analyseProgressLabel').textContent = '');
  }

  function setLoadingUi(active) {
    $('panel-analyse')?.querySelector('.analyse-panel')?.classList.toggle('is-loading', !!active);
  }

  function setMeta() {
    const el = $('analyseMeta');
    if (!el || !state.data?.ok) {
      if (el) el.textContent = '';
      return;
    }
    const d = state.data;
    if (d.empty) {
      el.textContent = '';
      return;
    }
    el.innerHTML = [
      `<span><strong>${d.site === 'eu' ? 'stake.eu' : 'stake.com'}</strong></span>`,
      `<span><strong>${d.messagesUsed}</strong> ausgewertet</span>`,
      `<span>${d.messagesRaw} roh</span>`,
      `<span><strong>${d.users}</strong> User</span>`,
      `<span>${esc(d.rangeLabel || '')}: ${esc(d.range?.from || '')} – ${esc(d.range?.to || '')}</span>`,
      `<span>${(d.files || []).length} CSV</span>`
    ].join(' · ');
  }

  function flushUi() {
    return new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
  }

  async function runAnalyse() {
    if (state.loading) {
      setStatus('Analyse läuft bereits…', false);
      return;
    }
    if (!modHub?.analyseRun) {
      setStatus('Analyse-API nicht verfügbar — App neu starten.', true);
      return;
    }
    const mode = $('analyseMode')?.value || 'friendlist';
    const preset = resolvePreset();
    state.loading = true;
    const btn = $('btnAnalyseReload');
    if (btn) btn.disabled = true;
    setLoadingUi(true);
    setStatus(preset === 'month' ? 'Monatsdaten werden geladen…' : 'Chat-Logs werden geladen…');
    setProgress(3, 'Start…');
    hideDetail();
    await flushUi();
    const offProgress = modHub.onAnalyseProgress?.((p) => {
      setProgress(p.percent, p.detail || p.phase);
    });
    try {
      const site = getAnalyseSite();
      const res = await modHub.analyseRun({ preset, site });
      state.data = res;
      state.analyseSite = site;
      if (!res || typeof res !== 'object') {
        setStatus('Fehler: Leere Antwort vom Analyse-Backend.', true);
        return;
      }
      if (!res.ok) {
        if (res.aborted) return;
        setStatus(`Fehler: ${esc(res.error || 'unbekannt')}`, true);
        return;
      }
      if (res.empty) {
        setStatus(esc(res.message || 'Keine Daten.'), true);
        $('analyseFriendlistBody').innerHTML = '<tr><td colspan="11" class="hint">—</td></tr>';
        $('analyseEnforcementBody').innerHTML = '<tr><td colspan="9" class="hint">—</td></tr>';
        setMeta();
        return;
      }
      state.picksMonth = currentMonthKey();
      state.picks = loadPicks(state.picksMonth);
      let status = `Analyse fertig — <strong>${esc(res.rangeLabel || mode)}</strong>`;
      setStatus(status);
      setMeta();
      renderFriendlist();
      renderEnforcement();
      syncLoadButton();
      setProgress(100, 'Fertig');
      await flushUi();
    } catch (err) {
      setStatus(`Fehler: ${esc(err?.message || err)}`, true);
    } finally {
      offProgress?.();
      setLoadingUi(false);
      state.loading = false;
      if (btn) btn.disabled = false;
      if (state.data?.ok) {
        setTimeout(() => hideProgress(), 800);
      } else {
        hideProgress();
      }
    }
  }

  let wired = false;

  function wire() {
    if (wired) return;
    wired = true;
    $('btnAnalyseReload')?.addEventListener('click', () => runAnalyse());
    $('analyseMode')?.addEventListener('change', () => {
      updateModeUi();
      if (state.data?.ok) {
        renderFriendlist();
        renderEnforcement();
      }
    });
    document.querySelectorAll('.analyse-enf-tab').forEach((btn) => {
      btn.addEventListener('click', () => setEnforcementBucket(btn.dataset.bucket));
    });
    $('analyseRankFilter')?.addEventListener('change', () => renderEnforcement());
    $('analysePreset')?.addEventListener('change', () => {
      if (state.data?.ok) {
        setStatus('Zeitraum geändert — bitte erneut <strong>Laden</strong>.', true);
        state.data = null;
        $('analyseMeta').textContent = '';
        renderFriendlist();
        renderEnforcement();
        syncLoadButton();
      }
    });
    $('btnAnalyseDetailClose')?.addEventListener('click', hideDetail);
    $('btnAnalyseClearPicks')?.addEventListener('click', () => {
      state.picks = [];
      savePicks();
      renderFriendlist();
    });

    $('btnAnalyseModAction')?.addEventListener('click', () => {
      if (state.detailUser) openHubModModal(state.detailUser.username);
    });
    $('btnAnalyseWatch')?.addEventListener('click', async () => {
      const name = state.detailUser?.username;
      if (!name || typeof window.toggleWatchUser !== 'function') return;
      await window.toggleWatchUser(name, { source: 'analyse' });
    });

    const panel = $('panel-analyse');
    panel?.addEventListener('change', (e) => {
      const pick = e.target.closest('.analyse-pick');
      if (pick) setPick(pick.dataset.user, pick.checked);
    });
    panel?.addEventListener('click', (e) => {
      const sortTh = e.target.closest('.analyse-sort');
      if (sortTh) {
        handleSortClick(sortTh.dataset.table, sortTh.dataset.sort);
        return;
      }
      const userBtn = e.target.closest('.analyse-user-btn');
      if (userBtn) {
        const row = findRow(userBtn.dataset.user);
        if (row) showDetail(row);
        return;
      }
      const val = e.target.closest('.analyse-validate');
      if (val) {
        openHubModModal(val.dataset.user);
        return;
      }
      const watch = e.target.closest('.analyse-watch');
      if (watch && typeof window.toggleWatchUser === 'function') {
        void window.toggleWatchUser(watch.dataset.user, { source: 'analyse' });
      }
    });
  }

  /** Called from app.js whenever the watchlist changes — refresh 👁 states. */
  function onWatchlistChanged() {
    const panel = $('panel-analyse');
    panel?.querySelectorAll('.analyse-watch').forEach((btn) => {
      const on = isWatched(btn.dataset.user || '');
      btn.classList.toggle('is-on', on);
      btn.title = on ? 'Von der Watchlist entfernen' : 'Auf die Watchlist — neue Nachrichten landen in der Hub Watch-Box';
    });
    syncDetailWatchButton();
  }

  async function init() {
    wire();
    updateModeUi();
    syncLoadButton();
    renderTableHead('analyseFriendlistHead', FRIENDLIST_COLS, state.sort.friendlist, 'friendlist');
    renderStatLegend(FRIENDLIST_COLS, 'analyseFriendlistLegendBody');
    const bucket = state.enforcementBucket || 'spam';
    renderTableHead(
      'analyseEnforcementHead',
      enforcementCols(bucket),
      state.sort.enforcement[bucket],
      'enforcement'
    );
    renderStatLegend(enforcementCols(bucket), 'analyseEnforcementLegendBody');
    if (!modHub?.analyseRun) {
      setStatus('Analyse-API nicht verfügbar — App neu starten.', true);
      return;
    }
  }

  const CASE_TITLES = { spam: 'Spam / LQ', begging: 'Bettler', toxic: 'Toxic', other: 'Weitere', bot: 'Bot-Verdacht', friendlist: 'Auswertung · Friendlist' };

  /** Pillen unter „Verdacht“: Kategorie direkt anzeigen (friendlist oder Enforcement-Bucket). */
  function showCase(kind) {
    const mode = kind === 'friendlist' ? 'friendlist' : 'enforcement';
    const sel = $('analyseMode');
    if (sel && sel.value !== mode) sel.value = mode;
    updateModeUi();
    if (mode === 'enforcement') setEnforcementBucket(kind);
    else if (state.data?.ok) renderFriendlist();
    if ($('analyseTitle')) $('analyseTitle').textContent = CASE_TITLES[kind] || 'Analyse';
    $('panel-analyse')?.setAttribute('data-case', kind);
  }

  window.AnalysePanel = {
    showCase,
    init,
    refresh: runAnalyse,
    onWatchlistChanged,
    onTabShow() {
      updateModeUi();
      const site = getAnalyseSite();
      if (state.data?.ok && state.analyseSite && state.analyseSite !== site) {
        state.data = null;
        setStatus(`Site gewechselt → ${site === 'eu' ? 'stake.eu' : 'stake.com'}. Bitte Analyse neu laden.`);
        setMeta();
        return;
      }
      if (state.data?.ok) {
        renderFriendlist();
        renderEnforcement();
        setMeta();
      }
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
