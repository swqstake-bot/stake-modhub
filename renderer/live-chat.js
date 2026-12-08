/**
 * Live-Chat-Rendering — aus app.js ausgelagert (inkrementell + Voll-Render).
 */
(function (global) {
  /** @type {object | null} */
  let ctx = null;

  function getCtx() {
    if (!ctx) throw new Error('LiveChat.init() required');
    return ctx;
  }

  function init(context) {
    ctx = context;
  }

  function isChatAutoscrollEnabled() {
    const el = getCtx().$('autoscroll');
    return el ? el.checked : true;
  }

  function getConfiguredChatMax() {
    return Number(getCtx().state.settings.maxChatRows) || 1000;
  }

  /**
   * Speicher-Obergrenze pro Site. Ohne Autoscroll (Chat pausiert zum Lesen) etwas
   * großzügiger, aber nie unbegrenzt — sonst wächst Speicher + DOM über Stunden.
   */
  function getEffectiveChatStoreMax() {
    const max = getConfiguredChatMax();
    if (!isChatAutoscrollEnabled()) return Math.max(max * 3, 3000);
    return max;
  }

  function lineSiteKey(line) {
    return line?.chatSource === 'eu' ? 'eu' : 'com';
  }

  function matchesActiveSite(line) {
    const site = getCtx().state.activeSite === 'eu' ? 'eu' : 'com';
    const euEnabled = getCtx().state.settings?.wsEuEnabled === true;
    if (!euEnabled) return true;
    if (site === 'eu') return line.chatSource === 'eu';
    return line.chatSource !== 'eu';
  }

  /** Site zuerst filtern, dann kappen — sonst frisst .com den EU-Chat. */
  function getSiteChatLines(lines) {
    const list = Array.isArray(lines) ? lines : [];
    return list.filter(matchesActiveSite);
  }

  function getChatLinesForDisplay(lines) {
    const siteLines = getSiteChatLines(lines);
    const max = getEffectiveChatStoreMax();
    if (!Number.isFinite(max) || siteLines.length <= max) return siteLines;
    return siteLines.slice(-max);
  }

  function getChatFilterKeyword() {
    return String(getCtx().state.chatFilterKeyword || '').trim();
  }

  function matchesChatFilter(line, keyword) {
    if (!keyword) return true;
    const { stripAt } = getCtx();
    const lower = keyword.toLowerCase();
    const user = stripAt(line.username || '').toLowerCase();
    const msg = String(line.message || '').toLowerCase();
    if (user.includes(lower) || msg.includes(lower)) return true;
    const replyUser = stripAt(line.reply?.username || '').toLowerCase();
    const replyMsg = String(line.reply?.message || '').toLowerCase();
    return replyUser.includes(lower) || replyMsg.includes(lower);
  }

  function getDisplayChatLines(lines) {
    const slice = getChatLinesForDisplay(lines);
    const keyword = getChatFilterKeyword();
    if (!keyword) {
      return { lines: slice, keyword: '', matchCount: slice.length, totalCount: slice.length };
    }
    const filtered = slice.filter((line) => matchesChatFilter(line, keyword));
    return {
      lines: filtered,
      keyword,
      matchCount: filtered.length,
      totalCount: slice.length
    };
  }

  function formatChatFilterEmptyHtml(keyword) {
    const { esc } = getCtx();
    return `<p class="hint chat-filter-empty">Keine Treffer für „${esc(keyword)}“ in den angezeigten Zeilen.</p>`;
  }

  function updateChatFilterStatus(meta) {
    const { $ } = getCtx();
    const el = $('liveChatFilterStatus');
    if (!el) return;
    if (!meta.keyword) {
      el.textContent = '';
      el.classList.add('hidden');
      return;
    }
    el.textContent = `${meta.matchCount} / ${meta.totalCount}`;
    el.classList.remove('hidden');
  }

  function trimChatStoreForSite(site, max) {
    const { state } = getCtx();
    if (!Number.isFinite(max) || max <= 0) return;
    const wantEu = site === 'eu';
    const siteIdx = [];
    for (let i = 0; i < state.chatLines.length; i++) {
      const isEu = state.chatLines[i].chatSource === 'eu';
      if (wantEu ? isEu : !isEu) siteIdx.push(i);
    }
    if (siteIdx.length <= max) return;
    const dropIdx = new Set(siteIdx.slice(0, siteIdx.length - max));
    state.chatLines = state.chatLines.filter((_, i) => !dropIdx.has(i));
    state.chatLines.forEach((l, i) => {
      l.idx = i;
    });
  }

  function ensureLineUid(line) {
    const { state } = getCtx();
    if (line.uid == null) {
      state.chatLineUid += 1;
      line.uid = state.chatLineUid;
    }
    return line.uid;
  }

  function pushChatLine(line) {
    const { state } = getCtx();
    ensureLineUid(line);
    line.idx = state.chatLines.length;
    state.chatLines.push(line);
    // Nicht bei jeder Nachricht das ganze Array umbauen: erst ab +25 Zeilen kappen.
    // Die Anzeige ist trotzdem exakt begrenzt (getChatLinesForDisplay schneidet).
    const site = lineSiteKey(line);
    if (!state.chatPushSinceTrim) state.chatPushSinceTrim = { com: 0, eu: 0 };
    state.chatPushSinceTrim[site] += 1;
    if (state.chatPushSinceTrim[site] >= 25) {
      state.chatPushSinceTrim[site] = 0;
      trimChatStoreForSite(site, getEffectiveChatStoreMax());
    }
    return line;
  }

  /** Rückfall-Radar-Info (pro Render einmal je Zeile, kein Caching nötig — Map-Lookup). */
  function offenderFor(m) {
    const fn = getCtx().offenderInfo;
    if (typeof fn !== 'function' || !m?.username || (m.kind && m.kind !== 'text')) return null;
    return fn(m.username, m.chatSource);
  }

  /** Wett-Kurzinfo hinter der Bet-ID („Plinko · 2000× · $200“); wird nachträglich gefüllt, sobald der Lookup da ist. */
  function betInfoHtml(m) {
    const fn = getCtx().betInfoFor;
    if (!m?.betId || typeof fn !== 'function') return '';
    const info = fn(m);
    if (!info?.key) return '';
    const { esc } = getCtx();
    return ` <span class="chat-bet-info" data-bet-key="${esc(info.key)}">${esc(info.text || '')}</span>`;
  }

  function lineClasses(m) {
    const { state, isVeri2, isOwnModChatUser, isWatched } = getCtx();
    const parts = ['chat-line'];
    if (m.kind === 'tip') parts.push('kind-tip');
    if (m.kind === 'rain') parts.push('kind-rain');
    if (m.kind === 'trivia') parts.push('kind-trivia');
    if (m.kind === 'race') parts.push('kind-race');
    if (m.kind === 'bot') parts.push('kind-bot');
    if (m.rhHit) parts.push('rh-hit');
    if (isVeri2(m.username)) parts.push('veri2');
    if (typeof isWatched === 'function' && isWatched(m.username, m.chatSource)) parts.push('mark-watch');
    const off = offenderFor(m);
    if (off) parts.push(`mark-offender offender-${off.state}`);
    if (m.modMention) parts.push('mark-tagged');
    if (state.allmsgUser && m.username.toLowerCase() === state.allmsgUser.toLowerCase()) parts.push('mark-yellow');
    if (state.modMarkUser && m.username.toLowerCase() === state.modMarkUser.toLowerCase()) parts.push('mark-mod');
    if (typeof isOwnModChatUser === 'function' && isOwnModChatUser(m.username)) parts.push('is-self');
    if (m.chatSource === 'eu') parts.push('chat-source-eu');
    return parts.join(' ');
  }

  function formatChatLineHtml(m) {
    const { esc, stripAt, formatChatTime, state } = getCtx();
    const cls = lineClasses(m);
    const betAttr = m.betId ? ` data-bet="${esc(m.betId)}" title="Bet-ID: ${esc(m.betId)} — Doppelklick = Lookup"` : '';
    const idxAttr = ` data-idx="${m.idx}" data-uid="${m.uid}"`;
    const msgCls = m.betId ? ' has-bet-id' : '';
    const replyCls = m.replyChatMessageId || m.reply ? ' has-reply' : '';
    const displayTs = m.receivedAt ?? m.ts;
    const timeLabel = formatChatTime(displayTs);
    const serverLabel = m.receivedAt && m.ts !== m.receivedAt ? formatChatTime(m.ts) : '';
    const timeTitle = serverLabel ? `Empfang ${timeLabel} · Server ${serverLabel}` : timeLabel;
    const msgHtml = window.Emotes?.formatMessageHtml
      ? window.Emotes.formatMessageHtml(m.message, esc)
      : esc(m.message);

    const userName = stripAt(m.username);
    const colorEnabled = state?.settings?.colorChatEnabled !== false;
    const badgesEnabled = state?.settings?.showVipRankBadges !== false;
    const isSelf = typeof getCtx().isOwnModChatUser === 'function' && getCtx().isOwnModChatUser(userName);

    const badgeHtml = window.RankBadges?.formatUserBadgesHtml
      ? window.RankBadges.formatUserBadgesHtml({ flags: m.flags, roles: m.roles }, esc, { enabled: badgesEnabled })
      : window.RankBadges?.formatFlagsHtml
        ? window.RankBadges.formatFlagsHtml(m.flags, esc, { enabled: badgesEnabled })
        : '';

    const userHtml = window.ChatColors?.formatUserHtml
      ? window.ChatColors.formatUserHtml(userName, { isSelf, esc, colorEnabled })
      : `<span class="user" data-username="${esc(userName)}">${esc(userName)}</span>`;

    const euMark = '';
    const off = offenderFor(m);
    const offenderHtml = off
      ? `<span class="chat-offender chat-offender-${esc(off.state)}" title="${esc(off.title)}">${esc(off.badge)}</span>`
      : '';

    let replyHtml = '';
    if (m.replyChatMessageId || m.reply) {
      const replyUser = stripAt(m.reply?.username || '');
      const replyMsg = String(m.reply?.message || '');
      const replyTarget = replyUser
        ? `Antwort an <span class="chat-reply-user">@${esc(replyUser)}</span>`
        : 'Antwort';
      const quoteHtml = replyUser || replyMsg
        ? `<div class="chat-reply-quote"><span class="chat-reply-quote-user">${esc(
            replyUser || '?'
          )}:</span> ${
            window.Emotes?.formatMessageHtml
              ? window.Emotes.formatMessageHtml(replyMsg, esc)
              : esc(replyMsg)
          }</div>`
        : '';
      replyHtml = `<div class="chat-reply-block"><div class="chat-reply-meta"><span class="chat-reply-icon" aria-hidden="true">↩</span> ${replyTarget}</div><div class="chat-reply-body">${msgHtml}</div>${quoteHtml}</div>`;
    }

    let bodyHtml = replyHtml || msgHtml;
    // Bet-IDs direkt als „Plinko · 2000× · $200“ zeigen (Klick kopiert die ID); sonst Info hinten anhängen
    let chips = 0;
    let extrasHtml = '';
    const textFor = getCtx().betInfoText;
    if (m.betId && typeof textFor === 'function' && window.BetIdParse?.decorateBetIdsHtml) {
      const dec = window.BetIdParse.decorateBetIdsHtml(bodyHtml, {
        site: m.chatSource === 'eu' ? 'eu' : 'com',
        esc,
        textFor,
        payoutFor: getCtx().betPayoutFor,
        collapse: true
      });
      bodyHtml = dec.html;
      chips = dec.count;
      if (dec.extras?.length) {
        extrasHtml = `<div class="chat-bet-extras hidden" data-bet-user="${esc(m.username || '')}">${dec.extras.join('')}</div>`;
      }
    }
    return `<div class="${cls}${msgCls}${replyCls}"${idxAttr}${betAttr}>${euMark}<span class="chat-time" title="${esc(timeTitle)}">${esc(timeLabel)}</span>${badgeHtml}${offenderHtml}<span class="chat-user-wrap">${userHtml}</span>: ${bodyHtml}${chips ? '' : betInfoHtml(m)}${extrasHtml}</div>`;
  }

  /* ── DOM-Zustand pro Chat-Box (Hub + Rollhunt) ──
   * uids steigen monoton. Neue Zeilen werden nur angehängt, alte oben entfernt —
   * ein Voll-Render passiert nur bei Filter, forceFull, invalidate oder Lücken.
   * Boxen in nicht sichtbaren Tabs werden gar nicht gerendert, nur als "dirty" markiert. */
  function boxState(el) {
    if (!el._chatDom) el._chatDom = { firstUid: null, lastUid: null, count: 0, dirty: true };
    return el._chatDom;
  }

  function isBoxVisible(el) {
    const panel = el.closest('.panel-view');
    return !panel || panel.classList.contains('active');
  }

  function renderChatBox(el, meta) {
    if (!el) return;
    const autoscroll = isChatAutoscrollEnabled();
    const prevTop = el.scrollTop;
    let anchorUid = null;
    let anchorOffset = 0;
    if (!autoscroll) {
      for (const child of el.children) {
        const top = child.offsetTop;
        if (top + child.offsetHeight > prevTop + 1) {
          anchorUid = child.getAttribute('data-uid');
          anchorOffset = top - prevTop;
          break;
        }
      }
    }
    const slice = meta.lines;
    if (!slice.length && meta.keyword) {
      el.innerHTML = formatChatFilterEmptyHtml(meta.keyword);
    } else {
      el.innerHTML = slice.map((m) => formatChatLineHtml(m)).join('');
    }
    const st = boxState(el);
    st.firstUid = slice[0]?.uid ?? null;
    st.lastUid = slice.length ? slice[slice.length - 1].uid : null;
    st.count = slice.length;
    st.dirty = false;
    if (autoscroll) {
      el.scrollTop = el.scrollHeight;
    } else if (anchorUid != null) {
      const anchor = el.querySelector(`[data-uid="${anchorUid}"]`);
      el.scrollTop = anchor ? Math.max(0, anchor.offsetTop - anchorOffset) : prevTop;
    } else {
      el.scrollTop = prevTop;
    }
  }

  /** true = inkrementell möglich (DOM passt noch zur Liste). */
  function canAppend(st, displayLines) {
    if (st.dirty || st.lastUid == null || st.count === 0 || !displayLines.length) return false;
    const first = displayLines[0].uid;
    const last = displayLines[displayLines.length - 1].uid;
    // Letzte gerenderte Zeile muss noch in der Liste sein (sonst kam mehr als ein ganzer Puffer neu).
    return st.lastUid >= first && st.lastUid <= last;
  }

  function appendChatBoxLines(el, displayLines) {
    const st = boxState(el);
    const autoscroll = isChatAutoscrollEnabled();
    const firstUid = displayLines[0].uid;

    // Neue Zeilen = alles nach der zuletzt gerenderten uid (von hinten suchen).
    let i = displayLines.length;
    while (i > 0 && displayLines[i - 1].uid > st.lastUid) i--;
    const newLines = displayLines.slice(i);

    // Oben herausgefallene Zeilen aus dem DOM entfernen.
    let removed = 0;
    if (st.firstUid != null && st.firstUid < firstUid) {
      const h0 = autoscroll ? 0 : el.scrollHeight;
      let child = el.firstElementChild;
      while (child) {
        const uid = Number(child.getAttribute('data-uid'));
        if (!(uid < firstUid)) break;
        const next = child.nextElementSibling;
        child.remove();
        removed++;
        child = next;
      }
      if (!autoscroll && removed) {
        // Lesestelle halten, wenn oben Zeilen wegfallen.
        el.scrollTop = Math.max(0, el.scrollTop - (h0 - el.scrollHeight));
      }
    }

    if (newLines.length) {
      const tpl = document.createElement('template');
      tpl.innerHTML = newLines.map((m) => formatChatLineHtml(m)).join('');
      el.appendChild(tpl.content);
    }

    st.firstUid = firstUid;
    st.lastUid = displayLines[displayLines.length - 1].uid;
    st.count = st.count - removed + newLines.length;

    if (autoscroll && (newLines.length || removed)) {
      el.scrollTop = el.scrollHeight;
    }
  }

  function renderOneBox(el, meta, forceFull) {
    if (!el) return;
    const st = boxState(el);
    if (!isBoxVisible(el)) {
      st.dirty = true; // beim nächsten Anzeigen voll rendern
      return;
    }
    if (forceFull || !canAppend(st, meta.lines)) {
      renderChatBox(el, meta);
      return;
    }
    appendChatBoxLines(el, meta.lines);
  }

  function renderChats(opts = {}) {
    const { $, state } = getCtx();
    if (renderScheduled) {
      cancelScheduled();
    }
    const meta = getDisplayChatLines(state.chatLines);
    meta.lines.forEach(ensureLineUid);
    updateChatFilterStatus(meta);
    const forceFull = !!opts.forceFull || !!meta.keyword;
    renderOneBox($('liveChat'), meta, forceFull);
    renderOneBox($('rhLiveChat'), meta, forceFull);
  }

  /* Live-Batches zusammenfassen: höchstens ein Render pro Frame. */
  let renderScheduled = null;
  function cancelScheduled() {
    if (renderScheduled == null) return;
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(renderScheduled.raf);
    clearTimeout(renderScheduled.timeout);
    renderScheduled = null;
  }

  function scheduleRender(after) {
    if (after) pendingAfter.add(after);
    if (renderScheduled) return;
    const run = () => {
      cancelScheduled();
      renderChats();
      const fns = [...pendingAfter];
      pendingAfter.clear();
      for (const fn of fns) {
        try {
          fn();
        } catch (e) {
          console.error('[LiveChat] after-render failed', e);
        }
      }
    };
    renderScheduled = {
      raf: typeof requestAnimationFrame === 'function' ? requestAnimationFrame(run) : null,
      // Fallback, falls das Fenster im Hintergrund ist und rAF pausiert.
      timeout: setTimeout(run, 1000)
    };
  }
  const pendingAfter = new Set();

  function invalidateChatDom() {
    const { $ } = getCtx();
    for (const id of ['liveChat', 'rhLiveChat']) {
      const el = $(id);
      if (el) boxState(el).dirty = true;
    }
  }

  global.LiveChat = {
    init,
    pushChatLine,
    renderChats,
    scheduleRender,
    invalidateChatDom,
    getChatLinesForDisplay,
    getDisplayChatLines
  };
})(window);
