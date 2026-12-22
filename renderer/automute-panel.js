(function (global) {
  'use strict';

  let ctx = null;
  let editId = null;

  function $(id) {
    return ctx?.$?.(id);
  }

  function esc(s) {
    return ctx?.esc ? ctx.esc(s) : String(s ?? '');
  }

  function activeHub() {
    const site = ctx?.state?.activeSite === 'eu' ? 'eu' : 'com';
    const hub = ctx?.state?.settings?.hubBySite?.[site];
    return hub && typeof hub === 'object' ? hub : ctx?.state?.settings || {};
  }

  function getRules() {
    const raw = activeHub().autoMuteRules;
    if (Array.isArray(raw) && raw.length) return raw;
    return null;
  }

  function ensureRulesLoaded() {
    const s = ctx.state.settings;
    const site = s?.activeSite === 'eu' ? 'eu' : 'com';
    if (!s.hubBySite) s.hubBySite = { com: {}, eu: {} };
    if (!s.hubBySite[site]) s.hubBySite[site] = {};
    const hub = s.hubBySite[site];
    if (!Array.isArray(hub.autoMuteRules) || !hub.autoMuteRules.length) {
      hub.autoMuteRules = global.AutomuteDefaults?.DEFAULT_AUTOMUTE_RULES?.map((r) => ({
        ...r,
        patterns: [...r.patterns]
      })) || [];
    }
    s.autoMuteRules = hub.autoMuteRules;
    return hub.autoMuteRules;
  }

  function mutePeriodOptions() {
    return ctx?.C?.MUTE_PERIODS || [];
  }

  function defaultStrikePeriods() {
    return global.AutomuteDefaults?.DEFAULT_STRIKE_PERIODS || ['10 minutes', '1 hour', '1 day', '1 week'];
  }

  function ruleMutePeriods(rule) {
    if (Array.isArray(rule?.mutePeriods) && rule.mutePeriods.length) return rule.mutePeriods;
    return defaultStrikePeriods();
  }

  function fillPeriodSelect(id, value) {
    const el = $(id);
    if (!el) return;
    const periods = mutePeriodOptions();
    el.innerHTML = periods.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
    const v = String(value || periods[0] || '10 minutes');
    el.value = periods.includes(v) ? v : periods[0] || '10 minutes';
  }

  const PERIOD_SHORT = [
    [/^(\d+) minutes?$/, '$1 min'],
    [/^(\d+) hours?$/, '$1 Std'],
    [/^1 day$/, '1 Tag'],
    [/^(\d+) days$/, '$1 Tage'],
    [/^1 week$/, '1 Woche'],
    [/^(\d+) weeks$/, '$1 Wochen'],
    [/^1 month$/, '1 Monat'],
    [/^(\d+) months$/, '$1 Monate'],
    [/^1 year$/, '1 Jahr'],
    [/^indefinite$/, 'dauerhaft']
  ];

  function shortPeriod(p) {
    const s = String(p || '').trim();
    for (const [re, out] of PERIOD_SHORT) if (re.test(s)) return s.replace(re, out);
    return s || '—';
  }

  /** Dauer je Strike wie im Backend: Strike n → periods[min(n-1, len-1)]. */
  function strikeLadder(rule) {
    const p = ruleMutePeriods(rule);
    const at = (i) => p[Math.min(i, p.length - 1)];
    return [at(0), at(1), at(2), at(3)];
  }

  function ruleExtras(rule) {
    const x = [];
    x.push(rule.notifyEnabled === false ? 'kein Ton' : 'Ton');
    if (rule.chatNotifyEnabled) x.push('Chat-Text');
    if (Number(rule.minLength) > 0) x.push(`ab ${Number(rule.minLength)} Zeichen`);
    return x.join(' · ');
  }

  function ruleMeta(rule) {
    const d = ruleMutePeriods(rule).join(' → ');
    const pCount = (rule.patterns || []).length;
    const snd = rule.notifyEnabled === false ? ' · kein Sound' : ' · Sound';
    const chat = rule.chatNotifyEnabled ? ' · Chat' : '';
    return `${pCount} Pattern · ${d || '—'}${snd}${chat}`;
  }

  function fillNotifySoundSelect(el, selected) {
    const custom = ctx?.state?.settings?.customNotifySounds || [];
    global.NotifySounds?.fillSoundSelect?.(el, custom, selected);
  }

  async function persistRules(rules) {
    ctx.state.settings = await ctx.modHub.saveSettings({ autoMuteRules: rules });
    renderRuleList();
    refreshStatus();
  }

  async function persistToggles() {
    ctx.state.settings = await ctx.modHub.saveSettings({
      automuteEnabled: $('automuteTabEnabled')?.checked !== false,
      automuteDryRun: $('automuteTabDryRun')?.checked !== false,
      automuteLearnedBegging: $('automuteTabLearnedBegging')?.checked === true
    });
    refreshStatus();
  }

  function setStatus(text) {
    const el = $('automuteTabStatus');
    if (el) el.textContent = text || '—';
  }

  async function refreshStatus() {
    const el = $('automuteTabStatus');
    if (!el || !ctx?.modHub?.automuteStatus) return;
    try {
      const res = await ctx.modHub.automuteStatus();
      if (!res?.ok) {
        el.textContent = '—';
        return;
      }
      const mode = res.dryRun ? 'Dry-Run' : 'Live-Mute';
      const on = $('automuteTabEnabled')?.checked !== false ? 'an' : 'aus';
      el.textContent = `${mode} · ${on} · ${res.rules} Regel(n) · ${res.todayCount} Treffer heute`;
    } catch (_) {
      el.textContent = '—';
    }
  }

  function renderRuleList() {
    const list = $('automuteRuleList');
    if (!list) return;
    const rules = ensureRulesLoaded();
    if (!rules.length) {
      list.innerHTML = '<p class="hint automute-empty">Noch keine Regeln.</p>';
      return;
    }
    const on = rules.filter((r) => r.enabled !== false).length;
    const countEl = $('automuteRuleCount');
    if (countEl) countEl.textContent = `${on} von ${rules.length} an`;
    const head = `<div class="automute-list-head" aria-hidden="true">
        <span>An/Aus</span><span>Regel · Patterns</span><span class="automute-strike-head"><em>Strike 1</em><em>2</em><em>3</em><em>4+</em></span><span>Extras</span><span></span>
      </div>`;
    list.innerHTML =
      head +
      rules
        .map((r) => {
          const enabled = r.enabled !== false;
          const pats = r.patterns || [];
          const chips = pats
            .slice(0, 4)
            .map((p) => `<code class="automute-pat">${esc(p)}</code>`)
            .join('');
          const more = pats.length > 4 ? `<span class="hint">+${pats.length - 4}</span>` : '';
          const ladder = strikeLadder(r)
            .map((p, i) => `<span class="automute-strike" title="Strike ${i === 3 ? '4+' : i + 1}: ${esc(p)}">${esc(shortPeriod(p))}</span>`)
            .join('');
          return `<div class="automute-row${enabled ? '' : ' is-off'}" data-id="${esc(r.id)}" title="${esc(ruleMeta(r))}">
          <label class="automute-row-toggle automute-pill-toggle" title="Regel an/aus"><input type="checkbox" data-action="toggle" ${enabled ? 'checked' : ''} /><span>${enabled ? 'an' : 'aus'}</span></label>
          <div class="automute-row-body">
            <span class="automute-row-title">${esc(r.label || 'Regel')}</span>
            <span class="automute-row-preview">${chips || '<span class="hint">keine Patterns</span>'}${more}</span>
          </div>
          <div class="automute-strikes">${ladder}</div>
          <span class="automute-row-meta">${esc(ruleExtras(r))}</span>
          <button type="button" class="sm automute-row-edit" data-action="edit">Bearbeiten</button>
        </div>`;
        })
        .join('');
  }

  /* ---- Letzte Automutes: Filter, Vorschlag-Aktionen ---- */
  const IGNORE_KEY = 'modhub.automuteSuggestIgnored';
  const SUGGEST_VIOLATION = {
    'suggest-bettel': 'begging',
    'suggest-toxic': 'toxic',
    'suggest-werbung': 'selling_accounts',
    'suggest-hilfe': 'suicidal',
    'suggest-talk': 'drug_talk',
    'suggest-illegal': 'illegal_talk',
    'suggest-trivia': 'fake_trivia'
  };
  let recentFilter = 'all';
  let recentLog = [];

  function entryKey(e) {
    return `${e.at}|${String(e.username || '').toLowerCase()}|${e.ruleId || ''}`;
  }

  function loadIgnored() {
    try {
      const v = JSON.parse(localStorage.getItem(IGNORE_KEY) || '[]');
      return new Set(Array.isArray(v) ? v : []);
    } catch (_) {
      return new Set();
    }
  }

  function saveIgnored(set) {
    try {
      localStorage.setItem(IGNORE_KEY, JSON.stringify([...set].slice(-500)));
    } catch (_) {
      /* egal */
    }
  }

  function entryMode(e) {
    return e.suggestion ? 'suggest' : e.dryRun ? 'dry' : 'live';
  }

  /** Stufe 1 nach Mute-Timer (ohne Verlauf); die echte Dauer rechnet der Mute-Dialog mit dem Stake-Verlauf. */
  function firstStageLabel(violationId) {
    const P = global.StakeModPolicy;
    const v = P?.VIOLATIONS?.find((x) => x.id === violationId);
    const cat = v ? P?.POLICY_CATEGORIES?.[v.categoryId] : null;
    const m = cat?.minutes?.[0];
    return m != null && P?.minutesToLabel ? P.minutesToLabel(m) : '';
  }

  function renderRecent() {
    const el = $('automuteRecentList');
    if (!el) return;
    const ignored = loadIgnored();
    const visible = recentLog.filter((e) => !ignored.has(entryKey(e)));
    const counts = { all: visible.length, live: 0, suggest: 0, dry: 0 };
    visible.forEach((e) => counts[entryMode(e)]++);
    document.querySelectorAll('#automuteRecentFilters [data-count]').forEach((s) => {
      s.textContent = String(counts[s.dataset.count] ?? 0);
    });
    document.querySelectorAll('#automuteRecentFilters .automute-filter').forEach((b) => {
      b.classList.toggle('active', b.dataset.filter === recentFilter);
    });
    const list = recentFilter === 'all' ? visible : visible.filter((e) => entryMode(e) === recentFilter);
    if (!list.length) {
      el.innerHTML = `<p class="hint">${recentLog.length ? 'Keine Einträge in diesem Filter.' : 'Noch keine Automutes.'}</p>`;
      return;
    }
    el.innerHTML = list
      .map((e) => {
        const ts = new Date(e.at || Date.now()).toLocaleString('de-DE', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit'
        });
        const mode = entryMode(e);
        const modeLabel = mode === 'suggest' ? 'Vorschlag' : mode === 'dry' ? 'Dry-Run' : 'Gemutet';
        const duration = mode === 'suggest' ? 'nicht gemutet' : e.expire || '—';
        const strike = e.strike != null ? `Strike ${e.strike}` : '';
        const msg = e.preview || '—';
        const key = esc(entryKey(e));
        const u = esc(e.username);
        let actions = '';
        if (mode === 'suggest') {
          const vio = SUGGEST_VIOLATION[e.ruleId] || 'begging';
          const first = firstStageLabel(vio);
          actions = `<div class="automute-recent-actions">
              <button type="button" class="sm danger" data-act="mute" data-user="${u}" data-violation="${esc(vio)}" title="Prüft den User und öffnet den Mute-Dialog mit diesem Verstoß. Dauer nach Mute-Timer aus dem Stake-Verlauf, du bestätigst selbst.">Muten${first ? ` · ab ${esc(first)}` : ''}</button>
              <button type="button" class="sm" data-act="akte" data-user="${u}">Akte öffnen</button>
              <button type="button" class="sm ghost" data-act="ignore" data-key="${key}" title="Nur hier ausblenden, lernt nichts">Ignorieren</button>
            </div>`;
        } else {
          actions = `<div class="automute-recent-actions"><button type="button" class="sm ghost" data-act="akte" data-user="${u}">Akte öffnen</button></div>`;
        }
        return `<div class="automute-recent-item automute-recent-item--${mode}">
            <div class="automute-recent-top">
              <span class="automute-recent-user">@${u}</span>
              <span class="automute-recent-badge">${esc(modeLabel)}</span>
            </div>
            <div class="automute-recent-meta">${esc(strike)}${strike && duration ? ' · ' : ''}${esc(duration)}</div>
            <div class="automute-recent-msg">${esc(msg)}</div>
            <div class="automute-recent-foot">
              <span class="automute-recent-rule">${esc(e.ruleLabel || e.ruleId)}</span>
              <span class="automute-recent-time">${esc(ts)}</span>
            </div>
            ${actions}
          </div>`;
      })
      .join('');
  }

  async function refreshRecentMutes() {
    const el = $('automuteRecentList');
    if (!el || !ctx?.modHub?.automuteLog) return;
    try {
      const res = await ctx.modHub.automuteLog(60, {
        site: ctx.state?.activeSite === 'eu' ? 'eu' : 'com'
      });
      recentLog = (res?.log || []).filter((e) => (e.ok || e.dryRun || e.suggestion) && (e.preview || e.username));
      renderRecent();
    } catch (_) {
      el.innerHTML = '<p class="hint">Feed nicht ladbar.</p>';
    }
  }

  async function refreshLog() {
    await refreshRecentMutes();
  }

  function readEditorRule() {
    const parseLines = (ta) =>
      String(ta?.value || '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
    const periods = defaultStrikePeriods();
    return {
      label: ($('automuteEditLabel')?.value || '').trim() || 'Regel',
      enabled: $('automuteEditEnabled')?.checked !== false,
      matchAll: !!$('automuteEditMatchAll')?.checked,
      patterns: parseLines($('automuteEditPatterns')),
      minLength: Math.max(0, Number($('automuteEditMinLength')?.value) || 0),
      muteReason: ($('automuteEditReason')?.value || '').trim() || 'low quality chat / spam',
      mutePeriods: [
        $('automuteEditDur1')?.value || periods[0],
        $('automuteEditDur2')?.value || periods[1],
        $('automuteEditDur3')?.value || periods[2],
        $('automuteEditDur4')?.value || periods[3]
      ],
      chatNotifyEnabled: !!$('automuteEditChatNotifyEnabled')?.checked,
      chatNotifyText: ($('automuteEditChatNotifyText')?.value || '').trim(),
      notifyEnabled: $('automuteEditNotifyEnabled')?.checked !== false,
      notifySound: $('automuteEditNotifySound')?.value || '5'
    };
  }

  function fillEditor(rule) {
    $('automuteEditLabel').value = rule?.label || '';
    $('automuteEditEnabled').checked = rule?.enabled !== false;
    $('automuteEditMatchAll').checked = !!rule?.matchAll;
    $('automuteEditPatterns').value = (rule?.patterns || []).join('\n');
    $('automuteEditMinLength').value = String(rule?.minLength ?? 0);
    $('automuteEditReason').value = rule?.muteReason || 'low quality chat / spam';
    const d = ruleMutePeriods(rule);
    fillPeriodSelect('automuteEditDur1', d[0]);
    fillPeriodSelect('automuteEditDur2', d[1]);
    fillPeriodSelect('automuteEditDur3', d[2]);
    fillPeriodSelect('automuteEditDur4', d[3]);
    if ($('automuteEditChatNotifyEnabled')) {
      $('automuteEditChatNotifyEnabled').checked = !!rule?.chatNotifyEnabled;
    }
    if ($('automuteEditChatNotifyText')) {
      $('automuteEditChatNotifyText').value =
        rule?.chatNotifyText || '@user Muted - Account Trading - Deutsche Chatregeln';
    }
    if ($('automuteEditNotifyEnabled')) {
      $('automuteEditNotifyEnabled').checked = rule?.notifyEnabled !== false;
    }
    fillNotifySoundSelect($('automuteEditNotifySound'), rule?.notifySound || '5');
    updateTestPreview();
  }

  async function updateTestPreview() {
    const out = $('automuteTestResult');
    if (!out) return;
    const sample = ($('automuteTestText')?.value || '').trim();
    if (!sample) {
      out.textContent = 'Beispieltext eingeben und Test klicken.';
      return;
    }
    const draft = readEditorRule();
    const username = ($('automuteTestUser')?.value || '').trim();
    const rules = editId
      ? [{ ...draft, id: editId, matchMode: 'contains' }]
      : ensureRulesLoaded();
    try {
      const res = await ctx.modHub.automuteTest({
        message: sample,
        username,
        rules,
        site: ctx.state?.activeSite === 'eu' ? 'eu' : 'com'
      });
      const r = res?.result;
      const ladderEl = $('automuteTestLadder');
      if (!r?.match) {
        out.textContent = 'Kein Treffer.';
        ladderEl?.classList.add('hidden');
        return;
      }
      out.textContent = `Treffer: „${r.ruleLabel}“ · Strike ${r.strike} → ${r.expire} (${r.muteReason})${r.chatNotifyText ? ` · Chat: ${r.chatNotifyText}` : ''}`;
      const rule = rules.find((x) => (r.ruleId && x.id === r.ruleId) || x.label === r.ruleLabel) || rules[0];
      if (ladderEl && rule) {
        const cur = Math.min(Math.max(Number(r.strike) || 1, 1), 4);
        ladderEl.innerHTML =
          `<span class="automute-ladder-label">${username ? `Strike-Vorschau für @${esc(username)}` : 'Strike-Vorschau (ohne User = Strike 1)'}</span>` +
          strikeLadder(rule)
            .map(
              (p, i) =>
                `<span class="automute-ladder-step${i + 1 === cur ? ' is-current' : ''}${i + 1 < cur ? ' is-past' : ''}"><em>${i === 3 ? '4+' : i + 1}</em>${esc(shortPeriod(p))}</span>`
            )
            .join('');
        ladderEl.classList.remove('hidden');
      }
    } catch (e) {
      out.textContent = `Fehler: ${e.message || e}`;
    }
  }

  function openEditor(id) {
    editId = id || null;
    const rules = ensureRulesLoaded();
    const existing = id ? rules.find((r) => r.id === id) : null;
    $('automuteEditTitle').textContent = existing ? 'Regel bearbeiten' : 'Neue Regel';
    $('btnAutomuteEditDelete')?.classList.toggle('hidden', !existing);
    fillEditor(
      existing || {
        label: '',
        enabled: false,
        patterns: [],
        minLength: 20,
        muteReason: 'low quality chat / spam',
        mutePeriods: defaultStrikePeriods(),
        chatNotifyEnabled: false,
        chatNotifyText: '@user Muted - Account Trading - Deutsche Chatregeln',
        notifyEnabled: true,
        notifySound: '5'
      }
    );
    $('automuteEditModal')?.classList.remove('hidden');
  }

  function closeEditor() {
    editId = null;
    $('automuteEditModal')?.classList.add('hidden');
  }

  function loadFromSettings() {
    const s = activeHub();
    if ($('automuteTabEnabled')) $('automuteTabEnabled').checked = s.automuteEnabled !== false;
    if ($('automuteTabDryRun')) $('automuteTabDryRun').checked = s.automuteDryRun !== false;
    // automuteLearnedBegging ist eine globale Einstellung (kein Hub-Schlüssel pro Seite) → flach lesen
    const learned = ctx?.state?.settings?.automuteLearnedBegging ?? s.automuteLearnedBegging;
    if ($('automuteTabLearnedBegging')) $('automuteTabLearnedBegging').checked = learned === true;
    ensureRulesLoaded();
    renderRuleList();
    refreshStatus();
    refreshLog();
  }

  function wire() {
    $('btnAddAutomuteRule')?.addEventListener('click', () => openEditor(null));
    $('btnAutomuteRefreshRecent')?.addEventListener('click', () => refreshRecentMutes());
    $('automuteRecentFilters')?.addEventListener('click', (e) => {
      const b = e.target.closest('.automute-filter');
      if (!b) return;
      recentFilter = b.dataset.filter || 'all';
      renderRecent();
    });
    $('automuteRecentList')?.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      if (act === 'ignore') {
        const set = loadIgnored();
        set.add(b.dataset.key);
        saveIgnored(set);
        renderRecent();
      } else if (act === 'akte') {
        global.ModHubAkte?.open?.(b.dataset.user);
      } else if (act === 'mute') {
        global.ModHubAkte?.muteSuggest?.(b.dataset.user, b.dataset.violation);
      }
    });
    $('btnAutomuteRefreshLog')?.addEventListener('click', () => refreshRecentMutes());
    $('btnAutomuteTest')?.addEventListener('click', () => updateTestPreview());
    $('automuteTestText')?.addEventListener('input', () => {
      if (($('automuteTestText')?.value || '').length > 20) updateTestPreview();
    });

    $('automuteTabEnabled')?.addEventListener('change', () => persistToggles());
    $('automuteTabDryRun')?.addEventListener('change', () => persistToggles());
    $('automuteTabLearnedBegging')?.addEventListener('change', () => persistToggles());

    $('automuteRuleList')?.addEventListener('click', async (e) => {
      const row = e.target.closest('.automute-row');
      if (!row) return;
      const id = row.getAttribute('data-id');
      if (e.target.matches('input[data-action="toggle"]')) {
        const rules = ensureRulesLoaded().map((r) =>
          r.id === id ? { ...r, enabled: e.target.checked } : r
        );
        await persistRules(rules);
        return;
      }
      if (!e.target.closest('label')) openEditor(id);
    });

    $('automuteRuleList')?.addEventListener('dblclick', (e) => {
      const row = e.target.closest('.automute-row');
      if (!row || e.target.closest('input')) return;
      openEditor(row.getAttribute('data-id'));
    });

    $('btnAutomuteEditCancel')?.addEventListener('click', () => closeEditor());
    $('automuteEditModal')?.addEventListener('click', (e) => {
      if (e.target === $('automuteEditModal')) closeEditor();
    });

    $('btnAutomuteEditSave')?.addEventListener('click', async () => {
      const draft = readEditorRule();
      if (!draft.patterns.length) {
        setStatus('Mindestens ein Pattern angeben.');
        return;
      }
      const rules = ensureRulesLoaded().slice();
      if (editId) {
        const idx = rules.findIndex((r) => r.id === editId);
        if (idx >= 0) rules[idx] = { ...rules[idx], ...draft, matchMode: 'contains' };
      } else {
        rules.push({
          id: global.AutomuteDefaults?.newAutoMuteRuleId?.() || `am-${Date.now()}`,
          ...draft,
          matchMode: 'contains'
        });
      }
      await persistRules(rules);
      closeEditor();
      setStatus(`„${draft.label}“ gespeichert.`);
    });

    $('btnAutomuteEditDelete')?.addEventListener('click', async () => {
      if (!editId) return;
      const rules = ensureRulesLoaded().filter((r) => r.id !== editId);
      await persistRules(rules);
      closeEditor();
      setStatus('Regel gelöscht.');
    });

    $('btnAutomuteResetDefaults')?.addEventListener('click', async () => {
      const defs = global.AutomuteDefaults?.DEFAULT_AUTOMUTE_RULES?.map((r) => ({
        ...r,
        patterns: [...r.patterns]
      }));
      if (!defs?.length) return;
      await persistRules(defs);
      setStatus('Standard-Regeln wiederhergestellt.');
    });

    $('btnAutomuteTestNotifySound')?.addEventListener('click', () => {
      const sound = $('automuteEditNotifySound')?.value || '5';
      global.NotifySounds?.playNotifySound?.(sound, ctx.modHub);
    });
  }

  function onTabShow() {
    loadFromSettings();
  }

  function onAutomuteAction(entry) {
    refreshStatus();
    refreshLog();
    if (entry?.notifyEnabled !== false && entry?.ok) {
      global.NotifySounds?.playNotifySound?.(entry.notifySound || '5', ctx?.modHub);
    }
  }

  function refreshSoundSelects() {
    fillNotifySoundSelect($('automuteEditNotifySound'), $('automuteEditNotifySound')?.value);
  }

  function init(context) {
    ctx = context;
    wire();
    loadFromSettings();
  }

  global.AutomutePanel = {
    init,
    onTabShow,
    onAutomuteAction,
    refreshStatus,
    refreshSoundSelects,
    loadFromSettings
  };
})(typeof window !== 'undefined' ? window : global);
