/* global MODHUB_CONST, modHub, StakeModPolicy */

const C = window.MODHUB_CONST || {};
const Policy = window.StakeModPolicy || {};
const fmtMulti = (n) =>
  window.StakeMultiplier?.formatStakeMultiplier
    ? window.StakeMultiplier.formatStakeMultiplier(n)
    : (Number(n) || 0).toFixed(2);
const normMulti = (n) =>
  window.StakeMultiplier?.normalizeStakeMultiplier
    ? window.StakeMultiplier.normalizeStakeMultiplier(n)
    : Number(n) || 0;

const state = {
  settings: {},
  loggedIn: false,
  modUser: '',
  validatedUser: '',
  validatedUserId: '',
  validatedUserHashedIp: '',
  chatLines: [],
  /** @type {Map<string, { username: string, message: string }>} */
  chatMessageById: new Map(),
  rhSessions: [],
  rhHighestMultiPref: {},
  rhActiveId: null,
  rhNextId: 1,
  chatLineUid: 0,
  rhTrivia: {
    active: false,
    solution: '',
    solutionNorm: '',
    hits: []
  },
  betCache: {},
  hitKeys: new Set(),
  convRates: {},
  convRatesAt: 0,
  hubClockTimer: null,
  autoMsgTimers: {},
  autoMsgLastSent: {},
  autoMsgInflight: new Set(),
  autoMsgEditId: null,
  autoMsgSettingsId: null,
  veri2: new Set(),
  blueprints: { chat: [], mute: [], warn: [], rh: [] },
  tagged: [],
  rains: [],
  flagged: [],
  /** New live messages from users on the (per-site) watchlist — Hub "Watch" box. */
  watchIndex: [],
  liveFlagRoll: new Map(),
  mutedLocalSet: new Set(),
  warnedLocalSet: new Set(),
  allmsgUser: '',
  modMarkUser: '',
  chatFilterKeyword: '',
  /** 'com' | 'eu' — which site tab is active in the Hub */
  activeSite: 'com',
  browserVisible: false,
  rhStatusTimer: null,
  rhHiddenPollTimer: null,
  rhCrashLiveTimer: null,
  rhCrashLiveInflight: false,
  rhCrashLiveLast: null,
  /** @type {{ gameId: string|null, roster: object[], lastFullAt: number, backoffUntil: number }} */
  rhCrashLiveCache: { gameId: null, roster: [], lastFullAt: 0, backoffUntil: 0 },
  policyPending: null,
  chatHistoryLimit: 200,
  chatHistoryHighlight: '',
  muteHistoryCache: [],
  muteHistoryAvailable: false,
  bets: [],
  betByKey: {},
  selectedBetKey: null,
  betsView: {
    filterUser: '',
    filterGame: '',
    filterDateFrom: '',
    filterDateTo: '',
    filterMinMulti: '',
    filterMaxMulti: '',
    filterKind: '',
    sortCol: 'time',
    sortDir: 'desc'
  },
  liveStats: {
    wsCount: 0,
    wsEuCount: 0,
    browserCount: 0,
    lastWsAt: 0,
    lastWsEuAt: 0,
    lastBrowserAt: 0,
    wsSubscribed: false,
    wsEuSubscribed: false,
    wsHost: 'stake.bet',
    wsEuHost: 'stake.eu',
    wsTransport: 'node'
  }
};

function getActiveSite() {
  return state.activeSite === 'eu' ? 'eu' : 'com';
}

function hubSettings(site = getActiveSite()) {
  const key = site === 'eu' ? 'eu' : 'com';
  const hub = state.settings?.hubBySite?.[key];
  if (hub && typeof hub === 'object') return hub;
  /* flat fallback before migration lands in state */
  return state.settings || {};
}

/** stake.eu wird seit 0.4.106 nicht mehr unterstützt (Einstellung wird beim Laden abgeschaltet). */
function isEuSiteEnabled() {
  return false;
}

function syncSiteTabsUi() {
  const euOn = state.settings?.wsEuEnabled === true;
  const euTab = $('siteTabEu');
  const comTab = $('siteTabCom');
  if (euTab) {
    euTab.disabled = !euOn;
    euTab.title = euOn
      ? 'stake.eu Live-Chat · eigene RH/Automsg/Automute'
      : 'In Settings: „stake.eu Chat parallel“ aktivieren + EU API-Key';
  }
  if (!euOn && state.activeSite === 'eu') {
    state.activeSite = 'com';
  }
  const site = getActiveSite();
  document.body.classList.toggle('site-eu', site === 'eu');
  comTab?.classList.toggle('active', site === 'com');
  euTab?.classList.toggle('active', site === 'eu');
  const liveTitle = document.querySelector('#panel-hub .panel-head-left h2');
  if (liveTitle) {
    liveTitle.textContent = site === 'eu' ? 'Live Chat · stake.eu' : 'Live Chat';
  }
  const siteHint = $('hubSiteHint');
  if (siteHint) {
    siteHint.textContent = 'Chat-Logs, Analyse, Veri2, HashIP, Blueprints, RH/Automsg/Automute für stake.com.';
  }
}

function applyHubSettingsToUi() {
  const site = getActiveSite();
  const cur = getSelectedRhSession();
  if (!cur || (cur.site || 'com') !== site) {
    const next =
      state.rhSessions.find((s) => s.active && (s.site || 'com') === site) ||
      state.rhSessions.find((s) => (s.site || 'com') === site) ||
      null;
    state.rhActiveId = next?.id || null;
  }
  const s = state.settings || {};
  if ($('prefChatroom') && s.prefChatroom) $('prefChatroom').value = s.prefChatroom;
  applyRhDefaultGameSelection(s.rhDefaultGame);
  if ($('rhTimerMinutes')) $('rhTimerMinutes').value = String(s.rhCrashTimerMinutes ?? 60);
  if ($('rhTimerSeconds')) $('rhTimerSeconds').value = String(s.rhCrashTimerSeconds ?? 0);
  loadRhAutopostUiFromSettings();
  loadAutoMsgUiFromSettings();
  window.AutomutePanel?.loadFromSettings?.();
  renderRhSessionsList();
  updateRhGameSelectOptions();
  updateRhAutopostStatus();
  if (getSelectedRhSession()) {
    loadRhSessionSettingsUi(getSelectedRhSession());
    renderRhBets();
    refreshRhStatusLine();
  }
  syncAutoMsgTimers();
  syncRhAutopostTimer();
}

async function setActiveSite(site) {
  const next = site === 'eu' ? 'eu' : 'com';
  if (next === 'eu' && !state.settings?.wsEuEnabled) return;
  if (state.activeSite === next) return;
  state.activeSite = next;
  try {
    state.settings = await modHub.saveSettings({ activeSite: next });
  } catch (_) {
    /* ignore */
  }
  syncSiteTabsUi();
  applyHubSettingsToUi();
  await reloadSiteScopedData();
  LiveChat.invalidateChatDom();
  renderChats({ forceFull: true });
  renderHubIndexes();
  syncWatchButtonUi();
  renderWatchlistPanel();
  clearRhCrashLiveTimer();
  syncRhCrashLive();
}

async function reloadSiteScopedData() {
  const site = getActiveSite();
  try {
    await refreshBlueprints({ site });
  } catch (_) {
    /* ignore */
  }
  try {
    await refreshVeri2({ site });
  } catch (_) {
    /* ignore */
  }
  try {
    await refreshMutedWarnedSets({ site });
  } catch (_) {
    /* ignore */
  }
  try {
    const res = await modHub.loadBets({ site });
    if (res?.ok && Array.isArray(res.bets)) {
      state.bets = res.bets;
      renderBetsTable();
    }
  } catch (_) {
    /* ignore */
  }
  try {
    window.AutomutePanel?.onTabShow?.();
  } catch (_) {
    /* ignore */
  }
}

function wireSiteTabs() {
  $('siteTabCom')?.addEventListener('click', () => setActiveSite('com'));
  $('siteTabEu')?.addEventListener('click', () => {
    if ($('siteTabEu')?.disabled) return;
    setActiveSite('eu');
  });
  $('wsEuEnabled')?.addEventListener('change', () => {
    syncSiteTabsUi();
    const fields = $('euSettingsFields');
    if (fields) fields.style.opacity = $('wsEuEnabled')?.checked ? '1' : '0.55';
  });
}

const $ = (id) => document.getElementById(id);

function esc(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function setHistoryOut(html, title = 'Historie') {
  if (!html) return;
  showOverlay(title, html, { html: true });
}

function chatId(site = getActiveSite()) {
  const hub = hubSettings(site);
  const room = hub.prefChatroom || state.settings.prefChatroom || 'German';
  if (site === 'eu') {
    const eu = C.CHATROOMS_EU || {};
    return eu[room] || eu.de || eu.German || C.DEFAULT_EU_CHAT_ID || '';
  }
  return (C.CHATROOMS && C.CHATROOMS[room]) || C.CHATROOMS?.German || '';
}

async function sendChatToSite(message, site = getActiveSite()) {
  return modHub.sendChat({
    message,
    useGraphql: true,
    chatId: chatId(site),
    site
  });
}

function parseBetFromText(text) {
  if (window.BetIdParse?.extractPrimaryBetId) {
    return window.BetIdParse.extractPrimaryBetId(text);
  }
  const full = String(text || '');
  const betMatch = full.match(/(?:#|casino:|house:|bet[\s_-]*id[:\s]*)\s*([0-9][0-9.]*|[a-f0-9-]{36})/i);
  return betMatch ? betMatch[1].replace(/\s+/g, '') : '';
}

function stripAt(name) {
  return String(name || '').trim().replace(/^@+/, '');
}

const MOD_MENTION_FIELDS = ['muteMessage', 'warnMessage', 'chatMessage'];

/** Entfernt alle führenden @-Erwähnungen (auch mehrere hintereinander, z. B. @user1 @user2). */
function stripLeadingUserMention(message) {
  let msg = String(message || '').trim();
  const mentionRe = /^@+[\w][\w.-]*\s*/i;
  while (mentionRe.test(msg)) {
    const next = msg.replace(mentionRe, '').trim();
    if (next === msg) break;
    msg = next;
  }
  return msg;
}

function prependUserMentionForChat(message, username) {
  const name = stripAt(username);
  const body = stripLeadingUserMention(message);
  if (!name) return body;
  if (!body) return `@${name}`;
  return `@${name} ${body}`;
}

function syncModMessageMentions(username) {
  const name = stripAt(username);
  for (const id of MOD_MENTION_FIELDS) {
    const field = $(id);
    if (!field) continue;
    const body = stripLeadingUserMention(field.value);
    field.value = name ? (body ? `@${name} ${body}` : `@${name}`) : body;
  }
}

function copyBetId(text, statusEl) {
  const t = String(text || '').trim();
  if (!t) return;
  const done = () => {
    if (statusEl) {
      const prev = statusEl.textContent;
      statusEl.textContent = `Kopiert: ${t.length > 48 ? `${t.slice(0, 48)}…` : t}`;
      setTimeout(() => {
        if (statusEl.textContent.startsWith('Kopiert:')) statusEl.textContent = prev;
      }, 1600);
    }
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(t).then(done).catch(() => {});
  }
}

function formatBetPosterCell(b) {
  const first = esc(stripAt(b.username || '') || '—');
  const last = stripAt(b.lastUsername || '');
  const firstRaw = stripAt(b.username || '');
  if (last && last !== firstRaw) {
    return `${first} <span class="bet-seen" title="Zuletzt im Chat gepostet">→ ${esc(last)}</span>`;
  }
  return first;
}

function formatChatTime(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const tenth = Math.floor(d.getMilliseconds() / 100);
  return `${hh}:${mm}:${ss},${tenth}`;
}

function rememberChatMessageById(line) {
  const id = line?.messageId;
  if (!id) return;
  if (!(state.chatMessageById instanceof Map)) state.chatMessageById = new Map();
  state.chatMessageById.set(String(id), {
    username: line.username || '',
    message: String(line.message || '')
  });
  if (state.chatMessageById.size > 2500) {
    const oldest = state.chatMessageById.keys().next().value;
    if (oldest != null) state.chatMessageById.delete(oldest);
  }
}

function resolveChatReply(line) {
  const replyId = line?.replyChatMessageId;
  if (!replyId) return;
  const parent = state.chatMessageById?.get(String(replyId));
  line.reply = {
    id: String(replyId),
    username: parent?.username || '',
    message: parent?.message || ''
  };
}

function parseChatLine(username, message, kind, ts) {
  const multiMatch = String(message).match(/(\d+(?:[.,]\d+)?)\s*x/i);
  return {
    username: stripAt(username),
    message,
    kind: kind || 'text',
    ts: ts || Date.now(),
    betId: parseBetFromText(message),
    multiplier: multiMatch ? normMulti(multiMatch[1].replace(',', '.')) : 0,
    rhHit: false,
    modMention: false,
    idx: 0
  };
}

function buildTaggedIndexEntry(line) {
  const displayTs = line.receivedAt ?? line.ts;
  return {
    username: line.username,
    time: formatChatTime(displayTs),
    text: line.message,
    preview: line.message.slice(0, 120),
    idx: line.idx,
    uid: line.uid,
    chatSource: line.chatSource || ''
  };
}

function buildWatchIndexEntry(line) {
  const displayTs = line.receivedAt ?? line.ts;
  return {
    kind: 'watch',
    username: line.username,
    time: formatChatTime(displayTs),
    ts: displayTs,
    text: line.message,
    preview: line.message.slice(0, 160),
    idx: line.idx,
    uid: line.uid,
    chatSource: line.chatSource || ''
  };
}

function buildFlaggedIndexEntry(line, flag) {
  const displayTs = line.receivedAt ?? line.ts;
  return {
    username: line.username,
    time: formatChatTime(displayTs),
    text: line.message,
    preview: line.message.slice(0, 120),
    idx: line.idx,
    flagLabel: flag.label,
    flagPrimary: flag.primary,
    tags: flag.tags,
    chatSource: line.chatSource || ''
  };
}

const BET_CACHE_MAX = 5000;

/** Bet-Lookup-Cache begrenzen (sonst wächst er mit jeder geposteten Bet-ID). */
function rememberBetCache(key, value) {
  const cache = state.betCache;
  if (Object.prototype.hasOwnProperty.call(cache, key)) delete cache[key];
  cache[key] = value;
  const keys = Object.keys(cache);
  if (keys.length > BET_CACHE_MAX) {
    for (const k of keys.slice(0, keys.length - BET_CACHE_MAX + 500)) delete cache[k];
  }
}

const LIVE_FLAG_ROLL_MAX_USERS = 3000;

function trackLiveFlagRoll(userKey, message, atMs) {
  let roll = state.liveFlagRoll.get(userKey);
  if (roll) {
    // Zuletzt aktive User ans Ende (Map-Reihenfolge = LRU).
    state.liveFlagRoll.delete(userKey);
  } else {
    roll = [];
  }
  state.liveFlagRoll.set(userKey, roll);
  if (state.liveFlagRoll.size > LIVE_FLAG_ROLL_MAX_USERS) {
    state.liveFlagRoll.delete(state.liveFlagRoll.keys().next().value);
  }
  roll.push(message);
  if (roll.length > 30) roll.shift();
  if (!roll.times) roll.times = [];
  roll.times.push(Number.isFinite(atMs) ? atMs : Date.now());
  if (roll.times.length > 30) roll.times.shift();
  return roll;
}

function scoreIncomingFlag(line) {
  if (!modHub?.scoreLiveMessage) return null;
  const userKey = String(line.username || '').toLowerCase();
  const recentTexts = trackLiveFlagRoll(userKey, line.message, line.receivedAt ?? line.ts);
  return modHub.scoreLiveMessage({
    username: line.username,
    message: line.message,
    kind: line.kind,
    recentTexts: [...recentTexts],
    recentTimesMs: [...(recentTexts.times || [])],
    // „Repeat“ nur für User, die seit dem Update gemutet wurden und gerade (wieder) da sind (Rückfall-Radar)
    mutedLocal: isFreshRepeatOffender(line.username, line.chatSource),
    warnedLocal: false,
    veri2: isVeri2(line.username),
    isModUser: isOwnModChatUser(line.username)
  });
}

async function refreshMutedWarnedSets(opts = {}) {
  try {
    const site = opts.site || getActiveSite();
    const res = await modHub.loadMutedWarned({ site });
    if (!res?.ok) return;
    state.mutedLocalSet = new Set((res.muted || []).map((r) => String(r.user || '').toLowerCase()).filter(Boolean));
    state.warnedLocalSet = new Set((res.warned || []).map((r) => String(r.user || '').toLowerCase()).filter(Boolean));
    if (window.RepeatOffenders) {
      state.offenderIndex = state.offenderIndex || {};
      state.offenderIndex[site] = window.RepeatOffenders.buildIndex(res.muted, res.warned, { sinceMs: res.offendersSinceMs });
      const other = site === 'eu' ? 'com' : 'eu';
      if (other === 'com' || state.settings?.wsEuEnabled === true) {
        const res2 = await modHub.loadMutedWarned({ site: other });
        if (res2?.ok) state.offenderIndex[other] = window.RepeatOffenders.buildIndex(res2.muted, res2.warned, { sinceMs: res2.offendersSinceMs });
      }
      if (opts.rerender !== false && typeof LiveChat !== 'undefined') {
        LiveChat.invalidateChatDom();
        renderChats({ forceFull: true });
      }
    }
  } catch (_) {
    /* optional */
  }
}

function isFreshRepeatOffender(name, chatSource) {
  if (!window.RepeatOffenders) return false;
  const site = chatSource === undefined ? getActiveSite() : siteKeyFromChatSource(chatSource);
  const entry = state.offenderIndex?.[site]?.get(window.RepeatOffenders.keyOf(name));
  const info = entry ? window.RepeatOffenders.describe(entry) : null;
  return !!info && (info.state === 'fresh' || info.state === 'active');
}

/** Rückfall-Radar: Mute-/Warn-Historie aus den lokalen Listen für eine Chatzeile. */
function offenderInfo(name, chatSource) {
  if (state.settings?.showRepeatOffenders === false || !window.RepeatOffenders) return null;
  const site = chatSource === undefined ? getActiveSite() : siteKeyFromChatSource(chatSource);
  const entry = state.offenderIndex?.[site]?.get(window.RepeatOffenders.keyOf(name));
  return entry ? window.RepeatOffenders.describe(entry) : null;
}

function retagModMentions() {
  for (const line of state.chatLines) {
    line.modMention = isTaggedForMod(line);
  }
  state.tagged = state.chatLines
    .filter((l) => l.modMention)
    .slice(-50)
    .reverse()
    .map((line) => buildTaggedIndexEntry(line));
}

let mentionAliasPersistTimer = null;

function syncMentionAliasesFromUi({ persist = false } = {}) {
  const aliases = parseMentionAliases($('mentionAliases')?.value ?? '');
  state.settings.mentionAliases = aliases;
  retagModMentions();
  renderHubIndexes();
  LiveChat.invalidateChatDom();
  renderChats({ forceFull: true });
  if (!persist) return;
  clearTimeout(mentionAliasPersistTimer);
  mentionAliasPersistTimer = setTimeout(() => {
    persistAutoMsgSettings({ mentionAliases: aliases });
  }, 350);
}

function normalizeGameName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function isForcedHighestMultiRhGame(game) {
  return (C.HIGHEST_MULTI_RH_GAMES || []).includes(game);
}

function canOptionalHighestMultiRhGame(game) {
  return (C.HIGHEST_MULTI_RH_OPTIONAL_GAMES || []).includes(game);
}

function isHighestMultiRhGame(game) {
  return isForcedHighestMultiRhGame(game);
}

function readRhHighestMultiEnabled(game) {
  const g = game || $('rhGame')?.value || '';
  if (isForcedHighestMultiRhGame(g)) return true;
  if (canOptionalHighestMultiRhGame(g)) return !!$('rhHighestMultiMode')?.checked;
  return false;
}

function sessionUsesHighestMulti(session) {
  return session?.mode === 'highestMulti';
}

function formatRhCountdown(ms) {
  const totalSec = Math.max(0, Math.ceil(Number(ms) / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function readRhTimerDurationMs() {
  const min = Math.max(0, Number($('rhTimerMinutes')?.value) || 0);
  const sec = Math.max(0, Math.min(59, Number($('rhTimerSeconds')?.value) || 0));
  const totalMs = (min * 60 + sec) * 1000;
  return totalMs > 0 ? totalMs : null;
}

function rhTimerLabelFromMs(ms) {
  const min = Math.floor(ms / 60000);
  const sec = Math.floor((ms % 60000) / 1000);
  if (min > 0 && sec > 0) return `${min} min ${sec} sek`;
  if (min > 0) return `${min} min`;
  return `${sec} sek`;
}

function clearRhStatusTimer() {
  if (state.rhStatusTimer) {
    clearInterval(state.rhStatusTimer);
    state.rhStatusTimer = null;
  }
}

const RH_HIDDEN_POLL_MS = 30000;
let rhHiddenPollInflight = false;

function clearRhHiddenPollTimer() {
  if (state.rhHiddenPollTimer) {
    clearInterval(state.rhHiddenPollTimer);
    state.rhHiddenPollTimer = null;
  }
}

/** Active Crash/Slide (höchster Multi) sessions that still have hidden bets. */
function getActiveRhSessionsWithHiddenBets() {
  return getAllActiveRhSessions().filter(
    (s) => s.mode === 'highestMulti' && s.bets?.some((b) => b.hidden && b.betId)
  );
}

function syncRhHiddenPollTimer() {
  if (!getActiveRhSessionsWithHiddenBets().length) {
    clearRhHiddenPollTimer();
    return;
  }
  if (state.rhHiddenPollTimer) return;
  state.rhHiddenPollTimer = setInterval(() => {
    pollRhHiddenBets().catch(() => {});
  }, RH_HIDDEN_POLL_MS);
}

async function pollRhHiddenBets() {
  if (rhHiddenPollInflight) return;
  const sessions = getActiveRhSessionsWithHiddenBets();
  if (!sessions.length) {
    clearRhHiddenPollTimer();
    return;
  }
  rhHiddenPollInflight = true;
  let anyRevealed = false;
  try {
    for (const session of sessions) {
      const site = session.site === 'eu' ? 'eu' : 'com';
      for (const bet of session.bets) {
        if (!bet.hidden || !bet.betId) continue;
        const res = await modHub.betLookup(bet.betId, { site });
        if (!res.ok || !res.data) continue;
        const cacheKey = String(bet.betId).replace(/\./g, '');
        const multi = normMulti(Number(res.data.multiplier) || bet.multiplier);
        const amount = res.data.amount != null ? Number(res.data.amount) : bet.amount;
        const game = res.data.game || bet.game;
        if (res.data.hidden) {
          rememberBetCache(cacheKey, { game, multiplier: multi, amount, hidden: true });
          continue;
        }
        bet.hidden = false;
        bet.game = game;
        bet.multiplier = multi;
        bet.amount = amount;
        if (res.data.user) bet.username = res.data.user;
        rememberBetCache(cacheKey, { game, multiplier: multi, amount, hidden: false });
        anyRevealed = true;
        await modHub.appendLog(
          `${new Date().toLocaleString()} | ${session.game} RH | [sichtbar] ${fmtMulti(multi)}x | ${game} | ${
            bet.casinoId || bet.betId
          } | @${bet.username}`,
          { site }
        );
      }
    }
    if (anyRevealed) {
      renderRhSessionsList();
      renderRhBets();
      refreshRhStatusLine();
    }
  } finally {
    rhHiddenPollInflight = false;
    syncRhHiddenPollTimer();
  }
}

/** Light tick (multi + cashedOut). Full leaderboard only on new round / refresh. */
const RH_CRASH_LIVE_POLL_MS = 2500;
const RH_CRASH_LIVE_FULL_MS = 20000;
const RH_CRASH_LIVE_BACKOFF_MS = 15000;

function getActiveCrashRhSession() {
  const all = getAllActiveRhSessions().filter((s) => s.game === 'Crash');
  if (!all.length) return null;
  const site = getActiveSite();
  return all.find((s) => (s.site || 'com') === site) || all[0];
}

function clearRhCrashLiveTimer() {
  if (state.rhCrashLiveTimer) {
    clearInterval(state.rhCrashLiveTimer);
    state.rhCrashLiveTimer = null;
  }
}

function resetRhCrashLiveCache() {
  state.rhCrashLiveCache = { gameId: null, roster: [], lastFullAt: 0, backoffUntil: 0 };
  state.rhCrashLiveLast = null;
  return state.rhCrashLiveCache;
}

function setRhCrashLiveVisible(on) {
  $('rhCrashLiveSection')?.classList.toggle('hidden', !on);
}

function crashBetStillIn(bet, cashedOutIds) {
  if (!bet) return false;
  if (bet.id && cashedOutIds.has(String(bet.id))) return false;
  if (bet.payout != null && Number(bet.payout) > 0) return false;
  const multi = bet.payoutMultiplier;
  if (multi != null && Number(multi) > 0) return false;
  const result = String(bet.result || '').toLowerCase();
  if (result && result !== 'pending' && result !== 'active' && result !== 'open') return false;
  return true;
}

function buildCrashStillInList(game, roster) {
  const cashedOutIds = new Set((game?.cashedOut || []).map((b) => String(b.id)).filter(Boolean));
  const source = Array.isArray(roster) && roster.length ? roster : game?.leaderboard || [];
  return source
    .filter((b) => crashBetStillIn(b, cashedOutIds))
    .map((b) => ({
      username: stripAt(b.user?.name || '?'),
      cashoutAt: b.cashoutAt != null ? Number(b.cashoutAt) : null,
      amount: b.amount != null ? Number(b.amount) : null
    }))
    .filter((b) => b.username && b.username !== '?')
    .sort((a, b) => (b.cashoutAt || 0) - (a.cashoutAt || 0) || (b.amount || 0) - (a.amount || 0));
}

function renderRhCrashLive(game, opts = {}) {
  const multiEl = $('rhCrashLiveMulti');
  const metaEl = $('rhCrashLiveMeta');
  const statusEl = $('rhCrashLiveStatus');
  const box = $('rhCrashLivePlayers');
  if (!multiEl || !box) return;

  if (!game) {
    multiEl.textContent = '—';
    multiEl.classList.remove('is-ended');
    if (metaEl) metaEl.textContent = 'Noch drin: —';
    if (statusEl) statusEl.textContent = '—';
    box.innerHTML = '<div class="hint">Crash-RH starten für Live-Multi.</div>';
    return;
  }

  if (opts.rateLimited) {
    if (statusEl) statusEl.textContent = 'Rate-Limit — Pause';
  }

  const status = String(game.status || '').toLowerCase();
  const ended = status === 'ended' || status === 'complete' || status === 'crashed';
  const multi =
    ended && game.crashpoint != null
      ? Number(game.crashpoint)
      : game.multiplier != null
        ? Number(game.multiplier)
        : null;

  multiEl.classList.toggle('is-ended', ended);
  if (multi != null && Number.isFinite(multi) && multi > 0) {
    multiEl.textContent = `${fmtMulti(multi)}x`;
  } else if (status === 'in_progress' || status === 'progress') {
    multiEl.textContent = '…';
  } else if (game.nextRoundIn != null) {
    multiEl.textContent = '—';
  } else {
    multiEl.textContent = '—';
  }

  if (statusEl && !opts.rateLimited) {
    if (ended && game.crashpoint != null) statusEl.textContent = `Crash @ ${fmtMulti(game.crashpoint)}x`;
    else if (status === 'in_progress' || status === 'progress') statusEl.textContent = 'läuft';
    else if (game.nextRoundIn != null) {
      statusEl.textContent = `nächste in ${Math.max(0, Math.round(Number(game.nextRoundIn) / 1000))}s`;
    } else statusEl.textContent = status || '—';
  }

  const stillIn = buildCrashStillInList(game, state.rhCrashLiveCache?.roster);
  if (metaEl) metaEl.textContent = `Noch drin: ${stillIn.length}`;

  if (!stillIn.length) {
    box.innerHTML = '<div class="hint">Niemand mehr im Round — oder Runde zwischen den Rounds.</div>';
    return;
  }

  const maxRows = 80;
  const rows = stillIn.slice(0, maxRows);
  const more = stillIn.length > maxRows ? stillIn.length - maxRows : 0;
  box.innerHTML =
    rows
      .map((b) => {
        const target =
          b.cashoutAt != null && b.cashoutAt > 0 ? `<span class="cashout">@ ${fmtMulti(b.cashoutAt)}x</span>` : '';
        return `<div class="rh-crash-live-row"><span class="user">@${esc(b.username)}</span>${target}</div>`;
      })
      .join('') + (more ? `<div class="hint">+${more} weitere</div>` : '');
}

function isCrashRateLimitError(res) {
  if (!res || res.ok) return false;
  if (res.status === 429) return true;
  const msg = String(res.error || '').toLowerCase();
  return /rate.?limit|anfrage.?limit|too many|429/.test(msg);
}

async function pollRhCrashLive() {
  if (state.rhCrashLiveInflight) return;
  const session = getActiveCrashRhSession();
  if (!session) {
    clearRhCrashLiveTimer();
    setRhCrashLiveVisible(false);
    resetRhCrashLiveCache();
    renderRhCrashLive(null);
    return;
  }
  setRhCrashLiveVisible(true);

  if (!state.rhCrashLiveCache) resetRhCrashLiveCache();
  const cache = state.rhCrashLiveCache;
  const now = Date.now();
  if (cache.backoffUntil && now < cache.backoffUntil) {
    if (state.rhCrashLiveLast) renderRhCrashLive(state.rhCrashLiveLast, { rateLimited: true });
    else if ($('rhCrashLiveStatus')) $('rhCrashLiveStatus').textContent = 'Rate-Limit — Pause';
    return;
  }

  state.rhCrashLiveInflight = true;
  try {
    const site = session.site === 'eu' ? 'eu' : 'com';
    const rosterStale =
      !cache.roster.length ||
      !cache.gameId ||
      now - (cache.lastFullAt || 0) >= RH_CRASH_LIVE_FULL_MS;

    // Light tick: multi + cashedOut (small). Full board only when roster missing/stale/new round.
    const tickRes = await modHub.crashGameLive({ site, full: false });
    if (!tickRes.ok) {
      if (isCrashRateLimitError(tickRes)) {
        cache.backoffUntil = now + RH_CRASH_LIVE_BACKOFF_MS;
        if (state.rhCrashLiveLast) renderRhCrashLive(state.rhCrashLiveLast, { rateLimited: true });
        else if ($('rhCrashLiveStatus')) $('rhCrashLiveStatus').textContent = 'Rate-Limit — Pause';
      } else if ($('rhCrashLiveStatus')) {
        $('rhCrashLiveStatus').textContent = tickRes.error || 'Fehler';
      }
      return;
    }

    const tick = tickRes.data;
    const gameId = tick?.id ? String(tick.id) : null;
    const roundChanged = !!(gameId && cache.gameId && gameId !== cache.gameId);
    if (roundChanged) {
      cache.roster = [];
      cache.lastFullAt = 0;
    }
    if (gameId) cache.gameId = gameId;

    let game = { ...(state.rhCrashLiveLast || {}), ...tick };
    if (rosterStale || roundChanged || !cache.roster.length) {
      const fullRes = await modHub.crashGameLive({ site, full: true });
      if (!fullRes.ok) {
        if (isCrashRateLimitError(fullRes)) {
          cache.backoffUntil = now + RH_CRASH_LIVE_BACKOFF_MS;
          state.rhCrashLiveLast = game;
          renderRhCrashLive(game, { rateLimited: true });
          return;
        }
      } else if (fullRes.data) {
        game = { ...game, ...fullRes.data };
        if (Array.isArray(fullRes.data.leaderboard)) {
          cache.roster = fullRes.data.leaderboard;
          cache.lastFullAt = Date.now();
          cache.gameId = fullRes.data.id ? String(fullRes.data.id) : cache.gameId;
        }
      }
    }

    cache.backoffUntil = 0;
    state.rhCrashLiveLast = game;
    renderRhCrashLive(game);
  } finally {
    state.rhCrashLiveInflight = false;
  }
}

function syncRhCrashLive() {
  const session = getActiveCrashRhSession();
  if (!session) {
    clearRhCrashLiveTimer();
    setRhCrashLiveVisible(false);
    resetRhCrashLiveCache();
    renderRhCrashLive(null);
    return;
  }
  setRhCrashLiveVisible(true);
  if (!state.rhCrashLiveTimer) {
    pollRhCrashLive().catch(() => {});
    state.rhCrashLiveTimer = setInterval(() => {
      pollRhCrashLive().catch(() => {});
    }, RH_CRASH_LIVE_POLL_MS);
  }
}

function clearSessionDeadlineTimer(session) {
  if (session?.deadlineTimer) {
    clearTimeout(session.deadlineTimer);
    session.deadlineTimer = null;
  }
}

function nextRhId() {
  const id = `rh-${state.rhNextId}`;
  state.rhNextId += 1;
  return id;
}

function getRhSession(id = state.rhActiveId) {
  if (!id) return null;
  return state.rhSessions.find((s) => s.id === id) || null;
}

function getSelectedRhSession() {
  return getRhSession(state.rhActiveId);
}

function findActiveRhForGame(game, site = getActiveSite()) {
  const key = site === 'eu' ? 'eu' : 'com';
  return state.rhSessions.find((s) => s.active && s.game === game && (s.site || 'com') === key) || null;
}

function getActiveRhSessions(site = getActiveSite()) {
  const key = site === 'eu' ? 'eu' : 'com';
  return state.rhSessions.filter((s) => s.active && (s.site || 'com') === key);
}

function getAllActiveRhSessions() {
  return state.rhSessions.filter((s) => s.active);
}

function getRhLeaderBets(session) {
  if (!session?.bets?.length) return [];
  return session.bets.filter((b) => !b.hidden);
}

const RH_CHAT_MAX_LEN = 160;

/** Stabiler Schlüssel einer RH-Wette (Bet-ID bleibt gleich, auch wenn hidden aufgedeckt wird). */
function rhBetKey(b) {
  return b?.betId ? `id:${b.betId}` : `u:${b?.casinoId || ''}|${b?.username || ''}|${b?.ts || 0}`;
}

function sortRhBetsAuto(list) {
  return list.sort((a, b) => {
    const diff = (b.multiplier || 0) - (a.multiplier || 0);
    if (diff !== 0) return diff;
    return (a.ts || 0) - (b.ts || 0);
  });
}

/**
 * Platzierung: automatisch nach Multi — außer ein Mod hat Plätze manuell verschoben.
 * Dann gilt session.manualOrder; neue Wetten werden nach ihrem Multi dazwischen einsortiert.
 */
function getRhRankedBets(session) {
  const auto = sortRhBetsAuto(getRhLeaderBets(session));
  const order = Array.isArray(session?.manualOrder) ? session.manualOrder : null;
  if (!order?.length) return auto;
  const byKey = new Map(auto.map((b) => [rhBetKey(b), b]));
  const ranked = [];
  for (const key of order) {
    const b = byKey.get(key);
    if (b) {
      ranked.push(b);
      byKey.delete(key);
    }
  }
  for (const b of auto) {
    if (!byKey.has(rhBetKey(b))) continue;
    // Hinter die letzte Wette mit gleich/höherem Multi — manuell hochgeschobene bleiben oben.
    let pos = 0;
    for (let i = 0; i < ranked.length; i++) {
      if ((ranked[i].multiplier || 0) >= (b.multiplier || 0)) pos = i + 1;
    }
    ranked.splice(pos, 0, b);
  }
  return ranked;
}

function isRhBetRemoved(session, bet) {
  return Array.isArray(session?.removedBetKeys) && session.removedBetKeys.includes(rhBetKey(bet));
}

async function removeRhBet(sessionId, key) {
  const session = getRhSession(sessionId);
  if (!session?.active) return;
  const bet = session.bets.find((b) => rhBetKey(b) === key);
  if (!bet) return;
  const label = `${bet.multiplier > 0 ? `${fmtMulti(bet.multiplier)}x` : '?x'} von @${bet.username}`;
  if (!window.confirm(`Wette ${label} aus der ${session.game} RH entfernen?`)) return;
  session.bets = session.bets.filter((b) => rhBetKey(b) !== key);
  // Merken, damit dieselbe Bet-ID beim erneuten Posten nicht wieder auftaucht.
  session.removedBetKeys = [...(session.removedBetKeys || []), key];
  if (Array.isArray(session.manualOrder)) {
    session.manualOrder = session.manualOrder.filter((k) => k !== key);
  }
  await modHub.appendLog(
    `${new Date().toLocaleString()} | ${session.game} RH | [manuell entfernt] ${label} | ${bet.betId || bet.casinoId || ''}`,
    { site: session.site || getActiveSite() }
  );
  afterRhBetsEdited(session, `${session.game} RH — Wette ${label} entfernt.`);
}

async function moveRhBet(sessionId, key, delta) {
  const session = getRhSession(sessionId);
  if (!session?.active) return;
  const ranked = getRhRankedBets(session);
  const from = ranked.findIndex((b) => rhBetKey(b) === key);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= ranked.length) return;
  const [bet] = ranked.splice(from, 1);
  ranked.splice(to, 0, bet);
  session.manualOrder = ranked.map(rhBetKey);
  afterRhBetsEdited(session, `${session.game} RH — @${bet.username} auf Platz ${to + 1} verschoben.`);
  await modHub.appendLog(
    `${new Date().toLocaleString()} | ${session.game} RH | [manuell verschoben] @${bet.username} ${fmtMulti(
      bet.multiplier
    )}x -> Platz ${to + 1}`,
    { site: session.site || getActiveSite() }
  );
}

function resetRhBetOrder(sessionId = state.rhActiveId) {
  const session = getRhSession(sessionId);
  if (!session) return;
  session.manualOrder = null;
  afterRhBetsEdited(session, `${session.game} RH — Plätze wieder automatisch nach Multi.`);
}

function afterRhBetsEdited(session, statusText) {
  renderRhSessionsList();
  if (session.id === state.rhActiveId) {
    renderRhBets();
    refreshRhStatusLine();
    if (statusText && $('rhRecordStatus')) $('rhRecordStatus').textContent = statusText;
  }
}

function getRhPlaceBet(session, place) {
  const ranked = getRhRankedBets(session);
  return ranked[Math.max(1, place) - 1] || null;
}

function getRhLeader(session) {
  return getRhPlaceBet(session, 1);
}

function formatRhSessionMeta(session) {
  if (!session) return '';
  const savedMark = session.chatMessage ? ' · 💾' : '';
  if (session.mode === 'highestMulti') {
    const leader = getRhLeader(session);
    const lead = leader ? formatRhLeaderLine(leader) : 'noch kein Treffer';
    if (!session.active) return `beendet · ${lead} · ${session.bets.length} Wetten${savedMark}`;
    if (session.overtime) {
      const extra = formatRhCountdown(Math.max(0, Date.now() - (session.overtimeSince || Date.now())));
      return `Verlängerung +${extra} · ${lead} · ${session.bets.length} Wetten${savedMark}`;
    }
    const left = session.deadlineTs ? Math.max(0, session.deadlineTs - Date.now()) : 0;
    return `${formatRhCountdown(left)} · ${lead} · ${session.bets.length} Wetten${savedMark}`;
  }
  const leader = getRhLeader(session);
  const lead = leader ? formatRhLeaderLine(leader) : 'noch kein Treffer';
  return `ab ${session.minMulti}x · ${lead} · ${session.bets.length} Wetten${savedMark}`;
}

async function enterRhOvertime(sessionId) {
  const session = getRhSession(sessionId);
  if (!session?.active || session.overtime) return;
  clearSessionDeadlineTimer(session);
  session.overtime = true;
  session.overtimeSince = Date.now();
  await modHub.appendLog(`--- RH ${session.game} | Timer abgelaufen → Verlängerung bis Stop ---`, {
    site: session.site || getActiveSite()
  });
  stopRhAutopostOnHit(session, `${session.game} RH — Timer abgelaufen`);
  renderRhSessionsList();
  if (sessionId === state.rhActiveId) refreshRhStatusLine();
}

function preferredRhStartGame(preferred) {
  const games = C.STAKE_ORIGINALS || [];
  const fallback = C.DEFAULT_RH_GAME || 'Limbo';
  const pick = preferred || state.settings?.rhDefaultGame || fallback;
  if (pick && pick !== 'Mines' && games.includes(pick)) return pick;
  if (games.includes(fallback)) return fallback;
  return games.find((g) => g !== 'Mines') || games[0] || '';
}

function applyRhDefaultGameSelection(preferred) {
  const sel = $('rhGame');
  if (!sel) return;
  const pick = preferredRhStartGame(preferred);
  if (pick) sel.value = pick;
}

function firstFreeRhStartGame() {
  const sel = $('rhGame');
  if (!sel) return '';
  const preferred = preferredRhStartGame();
  const opts = [...sel.options].filter((o) => !o.disabled);
  return (
    opts.find((o) => o.value === preferred)?.value ||
    opts.find((o) => o.value !== 'Mines')?.value ||
    opts[0]?.value ||
    ''
  );
}

function updateRhGameSelectOptions() {
  const sel = $('rhGame');
  if (!sel) return;
  const activeGames = new Set(getActiveRhSessions().map((s) => s.game));
  [...sel.options].forEach((opt) => {
    opt.disabled = activeGames.has(opt.value);
  });
  const viewing = getSelectedRhSession();
  if (viewing?.active && viewing.game) {
    sel.value = viewing.game;
    updateRhGameModeUi();
    return;
  }
  const cur = sel.value;
  if (cur && activeGames.has(cur)) {
    const free = firstFreeRhStartGame();
    if (free) sel.value = free;
  }
  updateRhGameModeUi();
}

function selectRhSession(id) {
  state.rhActiveId = id;
  const session = getRhSession(id);
  if (session && $('rhGame')) {
    $('rhGame').value = session.game;
    updateRhGameModeUi();
  }
  renderRhSessionsList();
  renderRhBets();
  refreshRhStatusLine();
  loadRhSessionSettingsUi(session);
  setRhStopButtonsEnabled(!!session?.active);
}

function removeRhSession(id) {
  const session = getRhSession(id);
  if (!session) return;
  if (session.active) return;
  clearSessionDeadlineTimer(session);
  clearRhAutopostTimer(session);
  state.rhSessions = state.rhSessions.filter((s) => s.id !== id);
  if (state.rhActiveId === id) {
    const next = state.rhSessions.find((s) => s.active) || state.rhSessions[0];
    state.rhActiveId = next?.id || null;
  }
  updateRhGameSelectOptions();
  renderRhSessionsList();
  renderRhBets();
  refreshRhStatusLine();
  loadRhSessionSettingsUi(getSelectedRhSession());
  setRhStopButtonsEnabled(!!getSelectedRhSession()?.active);
}

/* ── Laufende Rollhunts als verschiebbare Box im Live-Chat (unten rechts) ── */
const RH_LIVE_BOX_KEY = 'modhub.rhLiveBox';

function loadRhLiveBoxPrefs() {
  try {
    return JSON.parse(localStorage.getItem(RH_LIVE_BOX_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

function saveRhLiveBoxPrefs(patch) {
  const next = { ...loadRhLiveBoxPrefs(), ...patch };
  try {
    localStorage.setItem(RH_LIVE_BOX_KEY, JSON.stringify(next));
  } catch {
    /* egal */
  }
  return next;
}

function applyRhLiveBoxPosition() {
  const box = $('rhLiveBox');
  const wrap = box?.parentElement;
  if (!box || !wrap) return;
  const pos = loadRhLiveBoxPrefs().pos;
  if (!pos) {
    box.style.left = '';
    box.style.top = '';
    box.style.right = '';
    box.style.bottom = '';
    return;
  }
  // Prozent statt Pixel: bleibt bei Fenstergröße-Änderung im Chat
  const maxX = Math.max(0, wrap.clientWidth - box.offsetWidth);
  const maxY = Math.max(0, wrap.clientHeight - box.offsetHeight);
  box.style.right = 'auto';
  box.style.bottom = 'auto';
  box.style.left = `${Math.round(Math.min(1, Math.max(0, pos.x)) * maxX)}px`;
  box.style.top = `${Math.round(Math.min(1, Math.max(0, pos.y)) * maxY)}px`;
}

/** Crash: Top 3 eigene Zeilen, daher Kopfzeile ohne Platz 1. Andere Spiele: wie im Rollhunt-Tab. */
function rhLiveBoxMeta(s) {
  if (s.game !== 'Crash') return formatRhSessionMeta(s);
  let head;
  if (s.mode === 'highestMulti') {
    head = s.overtime
      ? `Verlängerung +${formatRhCountdown(Math.max(0, Date.now() - (s.overtimeSince || Date.now())))}`
      : formatRhCountdown(s.deadlineTs ? Math.max(0, s.deadlineTs - Date.now()) : 0);
  } else {
    head = `ab ${s.minMulti}x`;
  }
  return `${head} · ${s.bets.length} Wetten`;
}

function rhLiveBoxTop3Html(s) {
  if (s.game !== 'Crash') return '';
  const top = getRhRankedBets(s).slice(0, 3);
  if (!top.length) return '<span class="rh-live-box-place">noch kein Treffer</span>';
  return top
    .map(
      (b, i) =>
        `<span class="rh-live-box-place"><b>${i + 1}.</b> @${esc(b.username)} <span class="rh-live-box-multi">${esc(fmtMulti(b.multiplier))}x</span></span>`
    )
    .join('');
}

function renderRhLiveBox() {
  const box = $('rhLiveBox');
  const body = $('rhLiveBoxBody');
  if (!box || !body) return;
  const active = getAllActiveRhSessions();
  if (!active.length) {
    box.classList.add('hidden');
    return;
  }
  const wasHidden = box.classList.contains('hidden');
  box.classList.remove('hidden');
  const collapsed = loadRhLiveBoxPrefs().collapsed === true;
  box.classList.toggle('collapsed', collapsed);
  const title = $('rhLiveBoxTitle');
  if (title) title.textContent = active.length > 1 ? `${active.length} Rollhunts aktiv` : 'Rollhunt aktiv';
  const toggle = $('rhLiveBoxToggle');
  if (toggle) toggle.textContent = collapsed ? '▸' : '▾';
  body.innerHTML = active
    .map((s) => {
      const cls = ['rh-live-box-row', s.overtime ? 'overtime' : '', s.id === state.rhActiveId ? 'selected' : '']
        .filter(Boolean)
        .join(' ');
      return `<button type="button" class="${cls}" data-rh-live="${esc(s.id)}" title="Klick = im Rollhunt-Tab öffnen">
        <span class="rh-live-box-game">${esc(s.game)}</span>
        <span class="rh-live-box-meta">${esc(rhLiveBoxMeta(s))}</span>${rhLiveBoxTop3Html(s)}
      </button>`;
    })
    .join('');
  if (wasHidden) applyRhLiveBoxPosition();
}

function wireRhLiveBox() {
  const box = $('rhLiveBox');
  const head = $('rhLiveBoxHead');
  if (!box || !head) return;
  $('rhLiveBoxToggle')?.addEventListener('click', (e) => {
    e.stopPropagation();
    saveRhLiveBoxPrefs({ collapsed: !box.classList.contains('collapsed') });
    renderRhLiveBox();
    applyRhLiveBoxPosition();
  });
  $('rhLiveBoxBody')?.addEventListener('click', (e) => {
    const row = e.target.closest('[data-rh-live]');
    if (!row) return;
    document.querySelector('.tab[data-tab="rh"]')?.click();
    selectRhSession(row.dataset.rhLive);
  });
  head.addEventListener('dblclick', () => {
    saveRhLiveBoxPrefs({ pos: null });
    applyRhLiveBoxPosition();
  });
  head.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    const wrap = box.parentElement;
    const startX = e.clientX;
    const startY = e.clientY;
    const startLeft = box.offsetLeft;
    const startTop = box.offsetTop;
    const maxX = Math.max(0, wrap.clientWidth - box.offsetWidth);
    const maxY = Math.max(0, wrap.clientHeight - box.offsetHeight);
    let x = startLeft;
    let y = startTop;
    head.setPointerCapture(e.pointerId);
    box.classList.add('dragging');
    const move = (ev) => {
      x = Math.min(maxX, Math.max(0, startLeft + ev.clientX - startX));
      y = Math.min(maxY, Math.max(0, startTop + ev.clientY - startY));
      box.style.right = 'auto';
      box.style.bottom = 'auto';
      box.style.left = `${x}px`;
      box.style.top = `${y}px`;
    };
    const up = () => {
      head.removeEventListener('pointermove', move);
      head.removeEventListener('pointerup', up);
      head.removeEventListener('pointercancel', up);
      box.classList.remove('dragging');
      if (x !== startLeft || y !== startTop) {
        saveRhLiveBoxPrefs({ pos: { x: maxX ? x / maxX : 1, y: maxY ? y / maxY : 1 } });
      }
    };
    head.addEventListener('pointermove', move);
    head.addEventListener('pointerup', up);
    head.addEventListener('pointercancel', up);
  });
  window.addEventListener('resize', () => {
    if (!box.classList.contains('hidden')) applyRhLiveBoxPosition();
  });
}

function renderRhSessionsList() {
  renderRhLiveBox();
  const box = $('rhSessionsList');
  const countEl = $('rhSessionCount');
  if (!box) return;
  const site = getActiveSite();
  const sessions = state.rhSessions.filter((s) => (s.site || 'com') === site);
  const activeCount = sessions.filter((s) => s.active).length;
  if (countEl) countEl.textContent = `${activeCount} aktiv · ${site === 'eu' ? 'EU' : 'COM'}`;

  if (!sessions.length) {
    box.innerHTML = `<p class="hint rh-sessions-empty">Noch keine RH auf ${
      site === 'eu' ? 'stake.eu' : 'stake.com'
    } — Spiel wählen und Start.</p>`;
    return;
  }

  box.innerHTML = sessions
    .map((s) => {
      const selected = s.id === state.rhActiveId;
      const rowCls = ['rh-session-row', s.active ? 'active' : 'ended', s.overtime ? 'overtime' : '', selected ? 'selected' : '']
        .filter(Boolean)
        .join(' ');
      const dismiss = s.active
        ? ''
        : `<button type="button" class="rh-session-dismiss sm" data-rh-dismiss="${esc(s.id)}" title="Aus Liste entfernen">×</button>`;
      return `<div class="${rowCls}">
        <button type="button" class="rh-session-item" data-rh-id="${esc(s.id)}">
          <span class="rh-session-game">${esc(s.game)}</span>
          <span class="rh-session-meta">${esc(formatRhSessionMeta(s))}</span>
        </button>
        ${dismiss}
      </div>`;
    })
    .join('');
}

function syncRhStatusTimer() {
  const needsTick = getAllActiveRhSessions().some((s) => s.mode === 'highestMulti');
  if (!needsTick) {
    clearRhStatusTimer();
    return;
  }
  if (state.rhStatusTimer) return;
  state.rhStatusTimer = setInterval(() => {
    renderRhSessionsList();
    refreshRhStatusLine();
  }, 1000);
}

function formatRhLeaderLine(leader) {
  if (!leader) return 'noch kein Treffer';
  return `@${leader.username} mit ${fmtMulti(leader.multiplier)}x`;
}

function normalizeRhCasinoTag(raw) {
  const id = String(raw || '')
    .replace(/^casino:/i, '')
    .replace(/^house:/i, '')
    .replace(/\./g, '')
    .trim();
  if (/^[a-f0-9-]{36}$/i.test(id)) return `casino:${id}`;
  const digits = id.replace(/\D/g, '');
  if (!digits) return 'casino:—';
  return `casino:${digits}`;
}

function formatRhCasinoTag(bet) {
  if (bet?.casinoId) return normalizeRhCasinoTag(bet.casinoId);
  return normalizeRhCasinoTag(bet?.betId);
}

function buildRhPlaceMessage(bet, session, place) {
  const user = stripAt(bet.username);
  const multi = fmtMulti(bet.multiplier);
  const game = String(bet.game || session?.game || '').trim();
  const casino = formatRhCasinoTag(bet);
  const gameShort = game.length > 12 ? game.slice(0, 12) : game;
  const gameLabel = game.toLowerCase();

  if (sessionUsesHighestMulti(session) && place === 1) {
    const variants = [
      `@${user} ist auf Platz 1 und hält den 🥇🥇höchsten Multi🥇🥇 mit ${multi}x — ${gameLabel} — ${casino}`,
      `@${user} ist auf Platz 1 und hält den 🥇🥇höchsten Multi🥇🥇 mit ${multi}x — ${gameShort.toLowerCase()} — ${casino}`,
      `@${user} ist auf Platz 1 und hält den 🥇🥇höchsten Multi🥇🥇 mit ${multi}x — ${casino}`,
      `@${user} ist auf Platz 1 und hält den 🥇🥇höchsten Multi🥇🥇 mit ${multi}x`
    ];
    for (const msg of variants) {
      if (msg.length <= RH_CHAT_MAX_LEN) return msg;
    }
    const shortUser = user.length > 10 ? `${user.slice(0, 10)}…` : user;
    return `@${shortUser} ist auf Platz 1 mit ${multi}x`.slice(0, RH_CHAT_MAX_LEN);
  }

  const medal = { 1: '🥇', 2: '🥈', 3: '🥉' }[place] || '🏆';
  const variants = [
    `${medal} @${user} ${multi}x — ${game} — ${casino}`,
    `${medal} @${user} ${multi}x — ${gameShort} — ${casino}`,
    `${medal} @${user} ${multi}x ${casino}`,
    `${medal} @${user} ${multi}x`
  ];
  for (const msg of variants) {
    if (msg.length <= RH_CHAT_MAX_LEN) return msg;
  }
  const shortUser = user.length > 10 ? `${user.slice(0, 10)}…` : user;
  return `${medal} @${shortUser} ${multi}x`.slice(0, RH_CHAT_MAX_LEN);
}

async function postRhPlaceAnnounce(bet, session, place) {
  if (!bet || !session) return { ok: false, error: 'Kein Treffer' };
  if (!state.loggedIn) {
    $('rhModeHint').textContent = 'Zuerst einloggen.';
    return { ok: false, error: 'Nicht eingeloggt' };
  }
  const msg = buildRhPlaceMessage(bet, session, place);
  if (msg.length > RH_CHAT_MAX_LEN) {
    $('rhModeHint').textContent = `Zu lang (${msg.length}/${RH_CHAT_MAX_LEN} Zeichen).`;
    return { ok: false, error: 'Nachricht zu lang' };
  }
  const res = await sendChatToSite(msg);
  const label = session.game ? `${session.game} RH — ` : '';
  $('rhModeHint').textContent = res.ok
    ? `${label}Platz ${place} gepostet (${msg.length}/${RH_CHAT_MAX_LEN})`
    : `${label}Fehler: ${res.error}`;
  return res;
}

async function postCurrentRhPlace() {
  const session = getSelectedRhSession();
  if (!session?.active) {
    $('rhRecordStatus').textContent = 'Keine aktive RH ausgewählt.';
    return;
  }
  const place = Number($('rhPlaceSelect')?.value) || 1;
  const bet = getRhPlaceBet(session, place);
  if (!bet) {
    $('rhRecordStatus').textContent = `${session.game}: Platz ${place} — keine zählbare Wette (hidden zählt nicht).`;
    return;
  }
  const res = await postRhPlaceAnnounce(bet, session, place);
  if (res.ok) {
    $('rhRecordStatus').textContent = `${session.game} RH | Platz ${place} gepostet: ${formatRhLeaderLine(bet)}`;
  }
}

/** STOP-Zeile aus ChatBlueprints (🛑 bevorzugt, sonst 🔴). */
function getRhStopBlueprintMessage() {
  const lines = state.blueprints.chat || [];
  const stopSign = lines.find((l) => /🛑.*STOP/i.test(l));
  if (stopSign) return stopSign;
  const redStop = lines.find((l) => /🔴.*STOP/i.test(l));
  if (redStop) return redStop;
  const anyStop = lines.find((l) => /\bSTOP\b/i.test(l));
  return anyStop || '🛑🛑 STOP! 🛑🛑';
}

function setRhStopButtonsEnabled(on) {
  ['btnRhStop', 'btnRhStopAnnounce'].forEach((id) => {
    const el = $(id);
    if (el) el.disabled = !on;
  });
  updateRhLeaderPostUi();
}

function updateRhLeaderPostUi() {
  const wrap = $('rhPostLeaderWrap');
  const btn = $('btnRhPostLeader');
  const preview = $('rhPlacePreview');
  if (!btn) return;
  const session = getSelectedRhSession();
  const show = !!session?.active;
  wrap?.classList.toggle('hidden', !show);
  const place = Number($('rhPlaceSelect')?.value) || 1;
  const bet = show ? getRhPlaceBet(session, place) : null;
  btn.disabled = !state.loggedIn || !bet;
  if (preview) {
    if (!show) {
      preview.textContent = '';
    } else if (!bet) {
      preview.textContent = `Platz ${place}: — (hidden zählt nicht)`;
    } else {
      const msg = buildRhPlaceMessage(bet, session, place);
      preview.textContent = `${msg} (${msg.length}/${RH_CHAT_MAX_LEN})`;
    }
  }
}

async function sendRhStopBlueprintToChat() {
  const msg = getRhStopBlueprintMessage();
  $('rhChatMessage').value = msg;
  const sel = $('cbRhBlueprints');
  if (sel) {
    const opt = [...sel.options].find((o) => o.value === msg);
    if (opt) sel.value = msg;
  }
  if (!state.loggedIn) {
    return { ok: false, error: 'Nicht eingeloggt' };
  }
  return sendChatToSite(msg);
}

function updateRhGameModeUi() {
  const game = $('rhGame')?.value || '';
  const optional = canOptionalHighestMultiRhGame(game);
  const highestMode = readRhHighestMultiEnabled(game);
  $('rhHighestMultiModeWrap')?.classList.toggle('hidden', !optional);
  $('rhMinMultiWrap')?.classList.toggle('hidden', highestMode);
  $('rhCrashDeadlineWrap')?.classList.toggle('hidden', !highestMode);
  if (highestMode) {
    $('rhPayoutWrap')?.classList.add('hidden');
  } else {
    RhPayoutTables?.refresh?.(game, rhPayoutElements());
  }
  const hint = $('rhModeHint');
  if (hint) {
    const payoutHint = !highestMode && RhPayoutTables?.hasGame?.(game) ? ' Payout-Tabelle unten.' : '';
    if (isForcedHighestMultiRhGame(game)) {
      hint.textContent =
        'Crash/Slide: Timer → Verlängerung bis Stop. Platz 1–3 posten (max. 160 Zeichen). ● = hidden.';
    } else if (optional && highestMode) {
      hint.textContent = `${game}: Top-Multi mit Timer (wie Crash). Platz 1–3 posten (max. 160 Zeichen). ● = hidden.`;
    } else if (optional) {
      hint.textContent = `${game}: klassisch ab Min-Multi — oder „Höchster Multi“ für Timer-Modus.${payoutHint} ● = hidden.`;
    } else {
      hint.textContent = `Klassisch: Wetten ab Min-Multi. Platz 1–3 posten (max. 160 Zeichen). Max. 1 RH/Spiel. ● = hidden.${payoutHint}`;
    }
  }
  updateRhLeaderPostUi();
}

function rhPayoutElements() {
  return {
    wrap: $('rhPayoutWrap'),
    variantEl: $('rhPayoutVariant'),
    multiEl: $('rhPayoutMulti'),
    minMultiEl: $('rhMinMulti'),
    getGame: () => $('rhGame')?.value || ''
  };
}

function refreshRhStatusLine() {
  const el = $('rhRecordStatus');
  if (!el) return;
  const s = getSelectedRhSession();
  if (!s) {
    el.textContent = getActiveRhSessions().length
      ? 'Rollhunt in der Liste auswählen.'
      : 'Session inaktiv';
    return;
  }
  if (!s.active) {
    const leader = getRhLeader(s);
    el.textContent = `${s.game} beendet · Platz 1: ${leader ? formatRhLeaderLine(leader) : '—'} · ${s.bets.length} Wetten`;
    return;
  }
  if (s.mode === 'highestMulti') {
    if (s.overtime) {
      const extra = formatRhCountdown(Math.max(0, Date.now() - (s.overtimeSince || Date.now())));
      el.textContent = `${s.game} RH | Verlängerung +${extra} (bis Stop) | Führung: ${formatRhLeaderLine(getRhLeader(s))}`;
    } else {
      const left = s.deadlineTs ? Math.max(0, s.deadlineTs - Date.now()) : 0;
      el.textContent = `${s.game} RH | Timer ${formatRhCountdown(left)} | Führung: ${formatRhLeaderLine(getRhLeader(s))}`;
    }
  } else {
    el.textContent = `Aktiv: ${s.game} ab ${s.minMulti}x · Führung: ${formatRhLeaderLine(getRhLeader(s))} · ${s.bets.length} Wetten`;
  }
}

function gameMatches(betGame, rhGame) {
  if (!betGame || !rhGame) return false;
  const bet = normalizeGameName(betGame);
  const patterns = [
    normalizeGameName(rhGame),
    ...((C.GAME_ALIASES && C.GAME_ALIASES[rhGame]) || []).map((a) => normalizeGameName(a))
  ].filter(Boolean);

  if (rhGame === 'Dice' && bet.includes('prime')) return false;

  for (const p of patterns) {
    if (bet === p) return true;
    if (p.length >= 5 && bet.startsWith(p)) return true;
    if (p.length >= 5 && bet.includes(p)) return true;
  }
  return false;
}

function rhGameSearchPatterns(game) {
  return [
    normalizeGameName(game),
    ...((C.GAME_ALIASES && C.GAME_ALIASES[game]) || []).map((a) => normalizeGameName(a))
  ].filter(Boolean);
}

function rhBlueprintMatchesGame(line, game) {
  if (!line || !game) return false;
  const text = normalizeGameName(line);
  for (const p of rhGameSearchPatterns(game)) {
    if (!p || p.length < 3) continue;
    if (game === 'Dice' && p === 'dice' && text.includes('prime')) continue;
    if (text.includes(p)) return true;
  }
  return false;
}

function findRhBlueprintForGame(game) {
  const lines = state.blueprints.rh || [];
  const candidates = lines.filter((l) => rhBlueprintMatchesGame(l, game));
  const rhAnnounce = candidates.filter((l) => /llhunt|:coin:/i.test(l));
  return rhAnnounce[0] || candidates[0] || null;
}

function loadRhSessionSettingsUi(session) {
  const label = $('rhChatSessionLabel');
  const saveBtn = $('btnRhSaveSession');
  const ta = $('rhChatMessage');
  const bpSel = $('cbRhBlueprints');

  if (!session) {
    if (label) label.textContent = '';
    if (ta) ta.value = '';
    if (bpSel) bpSel.value = '';
    if (saveBtn) saveBtn.disabled = true;
    loadRhAutopostUiFromSettings();
    return;
  }
  loadRhAutopostUiForSession(session);

  if (label) {
    label.textContent = session.active ? `— ${session.game}` : `— ${session.game} (beendet)`;
  }
  if (ta) ta.value = session.chatMessage || '';
  if (bpSel) bpSel.value = '';
  if (saveBtn) saveBtn.disabled = !session.active;

  if (session.mode === 'highestMulti') {
    if ($('rhTimerMinutes')) {
      $('rhTimerMinutes').value = String(
        session.timerMinutes ?? state.settings.rhCrashTimerMinutes ?? 60
      );
    }
    if ($('rhTimerSeconds')) {
      $('rhTimerSeconds').value = String(session.timerSeconds ?? state.settings.rhCrashTimerSeconds ?? 0);
    }
    if ($('rhHighestMultiMode') && canOptionalHighestMultiRhGame(session.game)) {
      $('rhHighestMultiMode').checked = true;
      state.rhHighestMultiPref = state.rhHighestMultiPref || {};
      state.rhHighestMultiPref[session.game] = true;
    }
  } else if ($('rhHighestMultiMode') && canOptionalHighestMultiRhGame(session.game)) {
    $('rhHighestMultiMode').checked = false;
    state.rhHighestMultiPref = state.rhHighestMultiPref || {};
    state.rhHighestMultiPref[session.game] = false;
  }
  // Mode UI / payout refresh must run before restoring minMulti — payout used to
  // overwrite the field with the first table row and then Save wrote that into the RH.
  updateRhGameModeUi();
  if (session.mode !== 'highestMulti' && $('rhMinMulti')) {
    $('rhMinMulti').value = String(session.minMulti ?? 0);
  }
}

function saveRhSessionSettings() {
  const session = getSelectedRhSession();
  if (!session?.active) {
    $('rhRecordStatus').textContent = 'Keine aktive RH ausgewählt.';
    return;
  }

  session.chatMessage = ($('rhChatMessage')?.value || '').trim();

  // Form may already be set up for a *next* RH (other game / payout multi).
  // Only apply multi/timer when the form still matches this session's game.
  const formGame = $('rhGame')?.value || '';
  const formMatchesSession = formGame === session.game;
  let savedExtra = '';
  if (formMatchesSession) {
    if (session.mode === 'highestMulti') {
      session.timerMinutes = Math.max(0, Number($('rhTimerMinutes')?.value) || 0);
      session.timerSeconds = Math.max(0, Math.min(59, Number($('rhTimerSeconds')?.value) || 0));
      savedExtra = ' & Timer';
    } else {
      session.minMulti = Number($('rhMinMulti')?.value) || session.minMulti || 0;
      savedExtra = ' & Multi';
    }
  }
  session.settingsSaved = true;

  renderRhSessionsList();
  const btn = $('btnRhSaveSession');
  if (btn) {
    btn.classList.add('saved-flash');
    setTimeout(() => btn.classList.remove('saved-flash'), 1200);
  }
  $('rhRecordStatus').textContent = formMatchesSession
    ? `${session.game} RH — Text${savedExtra} gespeichert.`
    : `${session.game} RH — Text gespeichert (Multi unverändert — Formular zeigt anderes Spiel).`;
}

/* ───────── RH-Autopost (pro RH eigener Timer / Intervall / Pause) ─────────
 * Die Formularfelder zeigen die Werte der ausgewählten RH. Änderungen gelten
 * nur für diese RH und werden zusätzlich als Vorgabe für die nächste RH gespeichert. */

function clampRhAutopostMinutes(raw) {
  return Math.max(0, Math.min(1440, Number(raw) || 0));
}

/** Formularwerte (bzw. gespeicherte Vorgaben) — Basis für neue RHs. */
function readRhAutopostForm(site = getActiveSite()) {
  const s = site === getActiveSite() ? state.settings || {} : hubSettings(site);
  const enabledEl = $('rhAutopostEnabled');
  const intervalEl = $('rhAutopostInterval');
  const stopEl = $('rhAutopostStopOnHit');
  return {
    enabled: enabledEl ? !!enabledEl.checked : !!s.rhAutopostEnabled,
    intervalMinutes: clampRhAutopostMinutes(intervalEl ? intervalEl.value : s.rhAutopostIntervalMinutes ?? 15),
    stopOnHit: stopEl ? !!stopEl.checked : s.rhAutopostStopOnHit !== false
  };
}

function ensureRhAutopostFields(session) {
  if (!session) return null;
  if (session.autopostEnabled === undefined) {
    const s = hubSettings(session.site || 'com') || {};
    session.autopostEnabled = !!s.rhAutopostEnabled;
    session.autopostIntervalMinutes = clampRhAutopostMinutes(s.rhAutopostIntervalMinutes ?? 15);
    session.autopostStopOnHit = s.rhAutopostStopOnHit !== false;
  }
  if (session.autopostLastSent === undefined) session.autopostLastSent = 0;
  if (session.autopostPaused === undefined) session.autopostPaused = false;
  return session;
}

function applyRhAutopostFormToSession(session, site = session?.site || getActiveSite()) {
  if (!session) return;
  const f = readRhAutopostForm(site);
  session.autopostEnabled = f.enabled;
  session.autopostIntervalMinutes = f.intervalMinutes;
  session.autopostStopOnHit = f.stopOnHit;
}

function isRhAutopostEnabled(session) {
  return !!ensureRhAutopostFields(session)?.autopostEnabled;
}

function getRhAutopostIntervalMinutes(session) {
  return clampRhAutopostMinutes(ensureRhAutopostFields(session)?.autopostIntervalMinutes);
}

function isRhAutopostStopOnHit(session) {
  return ensureRhAutopostFields(session)?.autopostStopOnHit !== false;
}

function isRhAutopostRunnable(session) {
  if (!session?.active) return false;
  const siteKey = session.site === 'eu' ? 'eu' : 'com';
  if (siteKey === 'eu' && !state.settings?.wsEuEnabled) return false;
  return (
    state.loggedIn &&
    isRhAutopostEnabled(session) &&
    !session.autopostPaused &&
    getRhAutopostIntervalMinutes(session) >= 1
  );
}

function loadRhAutopostUiFromSettings() {
  const session = getSelectedRhSession();
  if (session && (session.site || 'com') === getActiveSite()) {
    loadRhAutopostUiForSession(session);
    return;
  }
  const s = state.settings || {};
  if ($('rhAutopostEnabled')) $('rhAutopostEnabled').checked = !!s.rhAutopostEnabled;
  if ($('rhAutopostInterval')) $('rhAutopostInterval').value = String(s.rhAutopostIntervalMinutes ?? 15);
  if ($('rhAutopostStopOnHit')) $('rhAutopostStopOnHit').checked = s.rhAutopostStopOnHit !== false;
  updateRhAutopostStatus();
}

function loadRhAutopostUiForSession(session) {
  if (!session) {
    loadRhAutopostUiFromSettings();
    return;
  }
  ensureRhAutopostFields(session);
  if ($('rhAutopostEnabled')) $('rhAutopostEnabled').checked = !!session.autopostEnabled;
  if ($('rhAutopostInterval')) $('rhAutopostInterval').value = String(session.autopostIntervalMinutes ?? 15);
  if ($('rhAutopostStopOnHit')) $('rhAutopostStopOnHit').checked = session.autopostStopOnHit !== false;
  updateRhAutopostStatus();
}

async function persistRhAutopostSettings({ resume = false } = {}) {
  const f = readRhAutopostForm();
  const session = getSelectedRhSession();
  if (session && (session.site || 'com') === getActiveSite()) {
    applyRhAutopostFormToSession(session);
    if (resume || !session.autopostStopOnHit) resetRhAutopostHitPause(session);
    scheduleRhAutopost(session);
    renderRhSessionsList();
  }
  // Vorgabe für die nächste RH merken.
  state.settings = await modHub.saveSettings({
    rhAutopostEnabled: f.enabled,
    rhAutopostIntervalMinutes: f.intervalMinutes,
    rhAutopostStopOnHit: f.stopOnHit
  });
  updateRhAutopostStatus();
}

function resetRhAutopostHitPause(session) {
  if (session) session.autopostPaused = false;
}

function stopRhAutopostOnHit(session, statusNote = '') {
  if (!session || !isRhAutopostStopOnHit(session)) return;
  session.autopostPaused = true;
  clearRhAutopostTimer(session);
  if (session.id === state.rhActiveId) {
    updateRhAutopostStatus();
    if (statusNote && $('rhRecordStatus')) {
      $('rhRecordStatus').textContent = `${statusNote} · Autopost gestoppt (Treffer)`;
    }
  }
}

function updateRhAutopostStatus() {
  const el = $('rhAutopostStatus');
  if (!el) return;
  el.classList.remove('is-active');
  const session = getSelectedRhSession();
  const sessionOnSite = session && (session.site || 'com') === getActiveSite() ? session : null;
  const f = sessionOnSite
    ? {
        enabled: isRhAutopostEnabled(sessionOnSite),
        intervalMinutes: getRhAutopostIntervalMinutes(sessionOnSite)
      }
    : readRhAutopostForm();
  const min = f.intervalMinutes;
  const label = sessionOnSite?.game ? `${sessionOnSite.game}: ` : '';
  if (!f.enabled || min < 1) {
    el.textContent = `${label}Autopost aus`;
    return;
  }
  if (!sessionOnSite) {
    el.textContent = `Autopost alle ${min} min (±10–30s) — Vorgabe für nächste RH`;
    return;
  }
  if (!sessionOnSite.active) {
    el.textContent = `${label}Autopost alle ${min} min — RH beendet`;
    return;
  }
  if (sessionOnSite.autopostPaused) {
    el.textContent = isRhAutopostStopOnHit(sessionOnSite)
      ? `${label}Autopost pausiert — Treffer (Häkchen neu setzen zum Fortsetzen)`
      : `${label}Autopost pausiert`;
    el.classList.add('is-active');
    return;
  }
  if (!state.loggedIn) {
    el.textContent = `${label}Autopost alle ${min} min (±10–30s) — zuerst einloggen`;
    return;
  }
  const ms = min * 60 * 1000;
  const last = sessionOnSite.autopostLastSent || 0;
  const leftMs = sessionOnSite.autopostDueTs
    ? Math.max(0, sessionOnSite.autopostDueTs - Date.now())
    : last > 0
      ? Math.max(0, ms - (Date.now() - last))
      : ms;
  const leftMin = Math.ceil(leftMs / 60000);
  el.textContent = last > 0
    ? `${label}Autopost alle ${min} min (±10–30s) — nächster Post in ca. ${leftMin} min`
    : `${label}Autopost alle ${min} min (±10–30s) — erster Post in ca. ${leftMin} min`;
  el.classList.add('is-active');
}

/** Random 10–30s so RH/Automsg don't post on the exact clock minute. */
function autopostJitterMs() {
  return 10000 + Math.floor(Math.random() * 20001);
}

function withAutopostJitter(baseMs) {
  return Math.max(1000, Number(baseMs) || 0) + autopostJitterMs();
}

function clearRhAutopostTimer(session) {
  const list = session ? [session] : state.rhSessions;
  for (const s of list) {
    if (s?.autopostTimer) {
      clearTimeout(s.autopostTimer);
      s.autopostTimer = null;
    }
    if (s) s.autopostDueTs = 0;
  }
}

/** Posts mehrerer RHs auf derselben Site nicht gleichzeitig abschicken. */
const rhAutopostSendQueue = { com: Promise.resolve(), eu: Promise.resolve() };
function enqueueRhAutopostSend(site, fn) {
  const key = site === 'eu' ? 'eu' : 'com';
  const run = rhAutopostSendQueue[key].then(fn);
  rhAutopostSendQueue[key] = run.catch(() => {}).then(() => new Promise((r) => setTimeout(r, 1500)));
  return run;
}

function scheduleRhAutopost(session) {
  if (!session) return;
  clearRhAutopostTimer(session);
  if (!isRhAutopostRunnable(session)) {
    if (session.id === state.rhActiveId) updateRhAutopostStatus();
    return;
  }
  const ms = getRhAutopostIntervalMinutes(session) * 60 * 1000;
  const last = session.autopostLastSent || 0;
  const elapsed = last > 0 ? Date.now() - last : 0;
  const base = last > 0 ? Math.max(ms * 0.9, ms - elapsed) : ms;
  const delay = withAutopostJitter(base);

  session.autopostDueTs = Date.now() + delay;
  session.autopostTimer = setTimeout(async () => {
    session.autopostTimer = null;
    session.autopostDueTs = 0;
    if (!isRhAutopostRunnable(session) || getRhSession(session.id) !== session) {
      if (session.id === state.rhActiveId) updateRhAutopostStatus();
      return;
    }
    if (session.autopostInflight) return;
    session.autopostInflight = true;
    try {
      await postRhAnnouncement({ auto: true, session });
    } finally {
      session.autopostInflight = false;
    }
  }, delay);
  if (session.id === state.rhActiveId) updateRhAutopostStatus();
}

function syncRhAutopostTimer() {
  for (const session of state.rhSessions) {
    if (isRhAutopostRunnable(session)) {
      if (!session.autopostTimer) scheduleRhAutopost(session);
    } else {
      clearRhAutopostTimer(session);
    }
  }
  updateRhAutopostStatus();
}

async function postRhSessionMessage(session, message, { auto = false } = {}) {
  const msg = String(message || '').trim();
  const gameLabel = session?.game ? `${session.game} RH — ` : '';
  const site = session?.site === 'eu' ? 'eu' : 'com';
  if (!msg) {
    if (!auto) $('rhRecordStatus').textContent = `${gameLabel}RH-Nachricht fehlt.`;
    return { ok: false, error: 'empty_message' };
  }
  if (!state.loggedIn) {
    if (!auto) $('rhRecordStatus').textContent = 'Zuerst einloggen (API-Key).';
    return { ok: false, error: 'not_logged_in' };
  }
  const res = await sendChatToSite(msg, site);
  if (res.ok) {
    $('rhRecordStatus').textContent = auto
      ? `${gameLabel}Auto: RH-Ankündigung gesendet.`
      : `${gameLabel}RH-Nachricht gesendet.`;
  } else if (!auto) {
    $('rhRecordStatus').textContent = `${gameLabel}Fehler: ${res.error}`;
  }
  return res;
}

async function postRhAnnouncement({ auto = false, session = null } = {}) {
  const target = session || getSelectedRhSession();

  if (auto) {
    if (!target?.active) return { ok: false, error: 'no_active_rh' };
    // Gespeicherter Text der RH; für die gerade angezeigte RH notfalls der Text im Feld.
    let msg = (target.chatMessage || '').trim();
    if (!msg && target.id === state.rhActiveId) msg = ($('rhChatMessage')?.value || '').trim();
    const res = msg
      ? await enqueueRhAutopostSend(target.site, () => postRhSessionMessage(target, msg, { auto: true }))
      : { ok: false, error: 'empty_message' };
    if (res.ok) target.autopostLastSent = Date.now();
    scheduleRhAutopost(target);
    if (!res.ok && target.id === state.rhActiveId) {
      $('rhRecordStatus').textContent = `${target.game} RH — Auto-RH fehlgeschlagen: ${res.error} — Retry nach Intervall`;
    }
    if (target.id === state.rhActiveId) updateRhAutopostStatus();
    return res;
  }

  const msg = $('rhChatMessage')?.value.trim();
  const res = await postRhSessionMessage(target, msg, { auto: false });
  if (res.ok && target?.active) {
    target.autopostLastSent = Date.now();
    scheduleRhAutopost(target);
  }
  updateRhAutopostStatus();
  return res;
}

function isVeri2(name) {
  return state.veri2.has(String(name || '').toLowerCase());
}

/* ───────── Watchlist (pro Site) ───────── */
const WATCH_INDEX_MAX = 120;
const WATCH_SOURCE_LABEL = { hub: 'Hub', chat: 'Chat', analyse: 'Analyse', bot: 'Bot-Verdacht', manual: 'Manuell' };

function siteKeyFromChatSource(chatSource) {
  return chatSource === 'eu' ? 'eu' : 'com';
}

function normalizeWatchName(name) {
  return stripAt(String(name || '').trim()).toLowerCase();
}

function getWatchlist(site = getActiveSite()) {
  const list = hubSettings(site)?.watchlist;
  return Array.isArray(list) ? list : [];
}

/**
 * @param {string} name
 * @param {string} [chatSource] '' | 'eu' — site of the chat line; omitted → active site
 */
function isWatchedUser(name, chatSource) {
  const key = normalizeWatchName(name);
  if (!key) return false;
  const site = chatSource === undefined ? getActiveSite() : siteKeyFromChatSource(chatSource);
  const list = getWatchlist(site);
  for (let i = 0; i < list.length; i++) {
    if (normalizeWatchName(list[i]?.username) === key) return true;
  }
  return false;
}

function findWatchEntry(name, site = getActiveSite()) {
  const key = normalizeWatchName(name);
  return getWatchlist(site).find((w) => normalizeWatchName(w?.username) === key) || null;
}

async function saveWatchlist(site, list) {
  const key = site === 'eu' ? 'eu' : 'com';
  try {
    state.settings = await modHub.saveSettings({ hubBySite: { [key]: { watchlist: list } } });
  } catch (_) {
    /* ignore */
  }
  onWatchlistChanged();
}

async function addWatchUser(name, { source = 'hub', site = getActiveSite() } = {}) {
  const user = stripAt(String(name || '').trim());
  if (!user) return false;
  if (findWatchEntry(user, site)) return false;
  const list = getWatchlist(site).slice();
  list.push({ username: user, addedAt: Date.now(), source });
  await saveWatchlist(site, list);
  return true;
}

async function removeWatchUser(name, site = getActiveSite()) {
  const key = normalizeWatchName(name);
  const list = getWatchlist(site).filter((w) => normalizeWatchName(w?.username) !== key);
  await saveWatchlist(site, list);
}

/** @returns {Promise<boolean>} true = jetzt auf der Watchlist */
async function toggleWatchUser(name, opts = {}) {
  const site = opts.site || getActiveSite();
  if (findWatchEntry(name, site)) {
    await removeWatchUser(name, site);
    return false;
  }
  await addWatchUser(name, { ...opts, site });
  return true;
}

function onWatchlistChanged() {
  state.watchIndex = state.watchIndex.filter((it) => isWatchedUser(it.username, it.chatSource));
  LiveChat.invalidateChatDom();
  renderChats({ forceFull: true });
  renderHubIndexes();
  syncWatchButtonUi();
  renderAkteChips();
  renderWatchlistPanel();
  window.AnalysePanel?.onWatchlistChanged?.();
  window.BotSuspectsPanel?.onWatchlistChanged?.();
}

function syncWatchButtonUi() {
  const btn = $('btnWatchUser');
  if (!btn) return;
  const name = state.validatedUser || '';
  const on = !!name && isWatchedUser(name);
  btn.classList.toggle('is-on', on);
  btn.textContent = on ? '👁 Unwatch' : '👁 Watch';
  btn.title = on
    ? `${name} von der Watchlist entfernen`
    : 'User beobachten: neue Nachrichten landen im Radar unter Watch';
  btn.disabled = !name;
}

function formatWatchSince(ts) {
  const n = Number(ts);
  if (!n) return '—';
  const d = new Date(n);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}. ${hh}:${mi}`;
}

function collectWatchLiveStats() {
  const stats = new Map();
  for (const l of state.chatLines) {
    if (!l?.username || !indexMatchesActiveSite(l)) continue;
    const k = normalizeWatchName(l.username);
    let s = stats.get(k);
    if (!s) {
      s = { count: 0, lastTs: 0, lastMsg: '' };
      stats.set(k, s);
    }
    s.count++;
    const ts = l.receivedAt ?? l.ts ?? 0;
    if (ts >= s.lastTs) {
      s.lastTs = ts;
      s.lastMsg = l.message || '';
    }
  }
  return stats;
}

function renderWatchlistPanel() {
  const body = $('watchlistBody');
  if (!body) return;
  const site = getActiveSite();
  const list = getWatchlist(site).slice().sort((a, b) => (b?.addedAt || 0) - (a?.addedAt || 0));

  const hint = $('watchlistSiteHint');
  if (hint) hint.textContent = site === 'eu' ? 'stake.eu · getrennt von .com' : 'stake.com · getrennt von .eu';
  const tabCount = $('tabWatchCount');
  if (tabCount) {
    tabCount.textContent = String(list.length);
    tabCount.classList.toggle('hidden', list.length === 0);
  }
  $('watchlistEmpty')?.classList.toggle('hidden', list.length > 0);
  const clearAll = $('btnWatchlistClearAll');
  if (clearAll) clearAll.disabled = list.length === 0;

  const stats = collectWatchLiveStats();
  body.innerHTML = list
    .map((w) => {
      const user = stripAt(w?.username || '');
      const st = stats.get(normalizeWatchName(user));
      const lastHtml = st?.lastTs
        ? `<span class="watchlist-last-time">${esc(formatChatTime(st.lastTs))}</span> <span class="watchlist-last-msg">${esc(
            String(st.lastMsg || '').slice(0, 140)
          )}</span>`
        : '<span class="watchlist-none">—</span>';
      const src = WATCH_SOURCE_LABEL[w?.source] || WATCH_SOURCE_LABEL.manual;
      return `<tr data-user="${esc(user)}">
        <td><button type="button" class="linklike watchlist-user" data-action="hub" data-user="${esc(user)}" title="Im Hub validieren">${esc(user)}</button></td>
        <td class="watchlist-since">${esc(formatWatchSince(w?.addedAt))}</td>
        <td><span class="watchlist-src watchlist-src-${esc(w?.source || 'manual')}">${esc(src)}</span></td>
        <td class="num">${st?.count || 0}</td>
        <td class="watchlist-last">${lastHtml}</td>
        <td class="watchlist-actions">
          <button type="button" class="sm" data-action="history" data-user="${esc(user)}" title="API-Chat-Historie">History</button>
          <button type="button" class="sm danger" data-action="remove" data-user="${esc(user)}" title="Von der Watchlist entfernen">✕ Entfernen</button>
        </td>
      </tr>`;
    })
    .join('');
}

async function openWatchItem(item) {
  if (!item) return;
  if (item.uid != null && scrollToLiveChatUid(item.uid)) return;
  await openIndexChatHistory(item);
}

function wireWatchlist() {
  $('btnWatchUser')?.addEventListener('click', async () => {
    const name = state.validatedUser || stripAt($('validateUsername')?.value.trim() || '');
    if (!name) return;
    const on = await toggleWatchUser(name, { source: 'hub' });
    const status = $('validateStatus');
    if (status) {
      status.textContent = on ? `👁 ${name} wird beobachtet` : `${name} von der Watchlist entfernt`;
      status.style.color = on ? '#c084fc' : '';
    }
  });

  $('btnClearWatch')?.addEventListener('click', () => {
    state.watchIndex = [];
    renderHubIndexes();
  });

  $('btnOpenWatchlist')?.addEventListener('click', () => {
    document.querySelector('.tab[data-tab="watchlist"]')?.click();
  });

  $('watchlistAddForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('watchlistAddInput');
    const name = stripAt(input?.value.trim() || '');
    if (!name) return;
    await addWatchUser(name, { source: 'manual' });
    if (input) input.value = '';
  });

  $('btnWatchlistClearAll')?.addEventListener('click', async () => {
    const site = getActiveSite();
    const n = getWatchlist(site).length;
    if (!n) return;
    if (!window.confirm(`Alle ${n} User von der Watchlist (${site === 'eu' ? 'stake.eu' : 'stake.com'}) entfernen?`)) return;
    await saveWatchlist(site, []);
  });

  $('watchlistBody')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const user = btn.dataset.user || '';
    const action = btn.dataset.action;
    if (!user) return;
    if (action === 'remove') {
      await removeWatchUser(user);
    } else if (action === 'hub') {
      document.querySelector('.tab[data-tab="hub"]')?.click();
      fillValidateUsernameFromChat(user);
    } else if (action === 'history') {
      await validateAndOpenModAction(user, 'chat');
    }
  });
}

window.toggleWatchUser = toggleWatchUser;
window.addWatchUser = addWatchUser;
window.isWatchedUser = isWatchedUser;

function parseMentionAliases(raw) {
  if (Array.isArray(raw)) {
    return raw.map((s) => stripAt(String(s || '').trim())).filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(/[,;\n]+/)
      .map((s) => stripAt(s.trim()))
      .filter(Boolean);
  }
  return [];
}

function formatMentionAliases(aliases) {
  return parseMentionAliases(aliases).join(', ');
}

function getMentionAliasesEffective() {
  const field = $('mentionAliases');
  if (field && String(field.value ?? '').trim()) {
    return parseMentionAliases(field.value);
  }
  return parseMentionAliases(state.settings?.mentionAliases);
}

function mentionRegexAt(term) {
  const esc = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`@${esc}(?![\\w.-])`, 'i');
}

function mentionRegexBare(term) {
  const esc = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![@\\w.-])${esc}(?![\\w.-])`, 'i');
}

function getMentionWatchTerms() {
  const terms = [];
  const seen = new Set();
  const add = (name) => {
    const t = stripAt(String(name || '').trim());
    if (!t) return;
    const key = t.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    terms.push(t);
  };
  add(state.modUser);
  for (const alias of getMentionAliasesEffective()) add(alias);
  return terms;
}

function isMentionOfMod(message) {
  const msg = String(message || '');
  if (!msg) return false;

  const modTerm = stripAt(state.modUser);
  if (modTerm && mentionRegexAt(modTerm).test(msg)) return true;

  const aliasKeys = new Set(getMentionAliasesEffective().map((a) => a.toLowerCase()));
  for (const term of getMentionWatchTerms()) {
    if (modTerm && term.toLowerCase() === modTerm.toLowerCase()) continue;
    if (!aliasKeys.has(term.toLowerCase())) continue;
    if (mentionRegexAt(term).test(msg) || mentionRegexBare(term).test(msg)) return true;
  }
  return false;
}

function isOwnModChatUser(username) {
  const mod = stripAt(state.modUser);
  const u = stripAt(username);
  return Boolean(mod && u && mod.toLowerCase() === u.toLowerCase());
}

function isTaggedForMod(line) {
  if (isMentionOfMod(line.message)) return true;
  const repliedUser = stripAt(String(line.reply?.username || '').trim()).toLowerCase();
  return Boolean(repliedUser && getMentionWatchTerms().some((term) => term.toLowerCase() === repliedUser));
}

function toUsd(amount, currency) {
  if (amount == null || !currency) return null;
  const rate = state.convRates[String(currency).toLowerCase()];
  if (!rate || !rate.usd) return null;
  return Number(amount) * rate.usd;
}

function fmtUsd(n) {
  if (n == null || Number.isNaN(n)) return '—';
  return `$${n.toFixed(2)}`;
}

function fmtCrypto(amount, currency) {
  if (amount == null) return '—';
  return `${Number(amount).toFixed(8)} ${currency || ''}`.trim();
}

function fmtCryptoShort(amount, currency) {
  if (amount == null) return '—';
  const n = Number(amount);
  if (Number.isNaN(n)) return '—';
  const abs = Math.abs(n);
  const dec = abs >= 1 ? 4 : abs >= 0.01 ? 6 : 8;
  const cur = String(currency || '').toUpperCase();
  return cur ? `${n.toFixed(dec)} ${cur}` : n.toFixed(dec);
}

function fmtMoney(amount, currency) {
  if (amount == null) return '—';
  const crypto = esc(fmtCryptoShort(amount, currency));
  const usd = toUsd(amount, currency);
  if (usd != null) {
    return `${crypto}<span class="bet-usd"> · ${esc(fmtUsd(usd))}</span>`;
  }
  return crypto;
}

function isChatAutoscrollEnabled() {
  const el = $('autoscroll');
  return el ? el.checked : true;
}

function pushChatLine(line) {
  return LiveChat.pushChatLine(line);
}

function renderChats(opts) {
  LiveChat.renderChats(opts);
}

function renderRhBets() {
  renderRhLiveBox();
  const box = $('rhBetLog');
  const title = $('rhBetLogTitle');
  const resetBtn = $('btnRhResetOrder');
  const session = getSelectedRhSession();
  const manual = !!session?.manualOrder?.length;
  if (title) {
    title.textContent = session
      ? `Wetten — ${session.game}${manual ? ' (Plätze manuell)' : ''}`
      : 'Wetten (Platz 1 oben)';
  }
  resetBtn?.classList.toggle('hidden', !manual || !session?.active);
  if (!box) return;
  if (!session) {
    box.innerHTML = '<div class="hint">Rollhunt auswählen oder neue RH starten.</div>';
    return;
  }
  const editable = !!session.active;
  const ranked = getRhRankedBets(session);
  const hiddenBets = session.bets.filter((b) => b.hidden);
  const sid = esc(session.id);

  const rowHtml = (b, place) => {
    const key = esc(rhBetKey(b));
    const multi = b.multiplier > 0 ? `${fmtMulti(b.multiplier)}x` : '?x';
    const isLeader = place === 1;
    const leaderCls = isLeader ? ' bet-leader' : '';
    const hiddenCls = b.hidden ? ' bet-hidden' : '';
    const hiddenMark = b.hidden ? '<span class="bet-hidden-mark" title="Versteckte Wette (Hidden)">●</span> ' : '';
    const placeHtml = `<span class="bet-place">${place ? `${place}.` : '–'}</span>`;
    const titleAttr = b.hidden
      ? 'Versteckte Wette (zählt nicht für Führung; alle 30s erneut geprüft) — Klick = Bet-ID kopieren'
      : isLeader
        ? 'Aktuelle Führung — Klick = Bet-ID kopieren'
        : 'Klick = Bet-ID kopieren';
    let tools = '';
    if (editable) {
      const spacer = '<span class="bet-tool-spacer"></span>';
      const up =
        place > 1
          ? `<button type="button" class="bet-tool" data-rh-bet-action="up" data-key="${key}" data-sid="${sid}" title="Einen Platz hoch">▲</button>`
          : spacer;
      const down =
        place && place < ranked.length
          ? `<button type="button" class="bet-tool" data-rh-bet-action="down" data-key="${key}" data-sid="${sid}" title="Einen Platz runter">▼</button>`
          : spacer;
      const remove = `<button type="button" class="bet-tool bet-tool-remove" data-rh-bet-action="remove" data-key="${key}" data-sid="${sid}" title="Wette aus dieser RH entfernen">×</button>`;
      tools = `<span class="bet-tools">${up}${down}${remove}</span>`;
    }
    return `<div class="bet-row${leaderCls}${hiddenCls}" data-bet-id="${esc(b.betId || '')}" data-copy="${esc(b.betId || '')}" title="${esc(titleAttr)}">${placeHtml}<span class="bet-text">${hiddenMark}${multi} — ${esc(b.game)} — <span class="bet-id-label">${esc(b.betId || b.casinoId || '')}</span> — @${esc(b.username)}</span>${tools}</div>`;
  };

  const html = ranked.map((b, i) => rowHtml(b, i + 1)).join('') + hiddenBets.map((b) => rowHtml(b, 0)).join('');
  box.innerHTML = html || '<div class="hint">Keine Wetten in dieser Session.</div>';
  updateRhLeaderPostUi();
}

function isRhTriviaSolutionMatch(message, solutionNorm) {
  const msg = stripLeadingUserMention(message).trim().toLowerCase();
  return !!solutionNorm && msg === solutionNorm;
}

function processRhTriviaHit(line) {
  const t = state.rhTrivia;
  if (!t.active || !t.solutionNorm) return;
  if (line.kind !== 'text') return;
  if (isOwnModChatUser(line.username)) return;
  if (!isRhTriviaSolutionMatch(line.message, t.solutionNorm)) return;
  const userKey = stripAt(line.username).toLowerCase();
  if (t.hits.some((h) => h.username.toLowerCase() === userKey)) return;

  t.hits.push({
    username: stripAt(line.username),
    message: stripLeadingUserMention(line.message).trim(),
    ts: line.ts,
    receivedAt: line.receivedAt ?? line.ts
  });
  renderRhTriviaLog();
  updateRhTriviaUi();
}

function renderRhTriviaLog() {
  const box = $('rhTriviaLog');
  const title = $('rhTriviaLogTitle');
  const t = state.rhTrivia;
  if (title) {
    title.textContent = t.active ? `Lösungen — «${t.solution}»` : 'Lösungen';
  }
  if (!box) return;
  const rows = [...t.hits].sort((a, b) => (a.receivedAt || a.ts) - (b.receivedAt || b.ts));
  box.innerHTML =
    rows
      .map((h) => {
        const timeLabel = formatChatTime(h.receivedAt ?? h.ts);
        return `<div class="trivia-hit-row" title="${esc(timeLabel)}"><span class="chat-time">${esc(timeLabel)}</span> <span class="user">@${esc(h.username)}</span> — ${esc(h.message)}</div>`;
      })
      .join('') || '<div class="hint">Noch keine Treffer — Trivia starten und auf Chat-Antworten warten.</div>';
  box.scrollTop = box.scrollHeight;
}

function updateRhTriviaUi() {
  const t = state.rhTrivia;
  const startBtn = $('btnRhTriviaStart');
  const stopBtn = $('btnRhTriviaStop');
  const input = $('rhTriviaSolution');
  if (startBtn) startBtn.disabled = !!t.active;
  if (stopBtn) stopBtn.disabled = !t.active;
  if (input) input.disabled = !!t.active;
  const status = $('rhTriviaStatus');
  if (status) {
    if (t.active) {
      status.textContent = `Aktiv — Lösung: «${t.solution}» · ${t.hits.length} Treffer`;
    } else if (t.hits.length) {
      status.textContent = `Beendet · ${t.hits.length} Treffer`;
    } else {
      status.textContent = 'Inaktiv';
    }
  }
}

function startRhTrivia() {
  const solution = $('rhTriviaSolution')?.value?.trim();
  if (!solution) {
    $('rhTriviaStatus').textContent = 'Lösungswort eingeben.';
    return;
  }
  state.rhTrivia = {
    active: true,
    solution,
    solutionNorm: solution.toLowerCase(),
    hits: []
  };
  renderRhTriviaLog();
  updateRhTriviaUi();
}

function stopRhTrivia() {
  if (!state.rhTrivia.active) return;
  state.rhTrivia.active = false;
  updateRhTriviaUi();
}

function clearRhTrivia() {
  if (state.rhTrivia.active) return;
  state.rhTrivia.hits = [];
  state.rhTrivia.solution = '';
  state.rhTrivia.solutionNorm = '';
  if ($('rhTriviaSolution')) $('rhTriviaSolution').value = '';
  renderRhTriviaLog();
  updateRhTriviaUi();
}

function formatRainShareLabel(amount, currency) {
  if (amount == null || Number.isNaN(Number(amount))) return '?';
  const usd = toUsd(amount, currency);
  if (usd != null) return fmtUsd(usd);
  return fmtCryptoShort(amount, currency);
}

function buildRainRecipientDisplay(rain, fallbackNames) {
  if (Array.isArray(rain.recipientList) && rain.recipientList.length) {
    return rain.recipientList.map((r) => ({
      name: stripAt(r.username),
      label: formatRainShareLabel(r.amount, r.currency || rain.currency)
    }));
  }
  const names = fallbackNames || [];
  const total = rain.amount != null ? Number(rain.amount) : null;
  const cur = rain.currency || '';
  const per = total != null && names.length ? total / names.length : null;
  const label = formatRainShareLabel(per, cur);
  return names.map((name) => ({ name, label }));
}

function buildRainIndexEntry(m, line) {
  const rain = m.rain && typeof m.rain === 'object' ? m.rain : {};
  const giver = stripAt(rain.giver || line.username || '');
  let recipients = [];
  if (Array.isArray(rain.recipients)) {
    recipients = rain.recipients.map((n) => stripAt(n)).filter(Boolean);
  } else if (typeof rain.recipients === 'string' && rain.recipients.trim()) {
    recipients = rain.recipients
      .split(',')
      .map((n) => stripAt(n.trim()))
      .filter(Boolean);
  }
  const time = new Date(line.ts).toLocaleString('de-DE', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
  const shares = buildRainRecipientDisplay(rain, recipients);
  const recipientText = shares.length
    ? shares.map((s) => `${s.name}: ${s.label}`).join(' · ')
    : String(line.message || '').trim();
  const totalLabel =
    rain.amount != null
      ? `Gesamt: ${formatRainShareLabel(Number(rain.amount), rain.currency)} · ${shares.length || recipients.length} Empfänger`
      : '';
  return {
    kind: 'rain',
    username: giver,
    time,
    text: recipientText,
    preview: recipientText,
    totalLabel,
    shares,
    recipients,
    idx: line.idx,
    chatSource: line.chatSource || ''
  };
}

function isModRainRecipient(name) {
  const mod = stripAt(state.modUser).toLowerCase();
  return !!mod && stripAt(name).toLowerCase() === mod;
}

function formatRainSharesHtml(shares) {
  if (!shares?.length) return '';
  return shares
    .map((s) => {
      const modHit = isModRainRecipient(s.name);
      const cls = modHit ? 'rain-share index-rain-mod' : 'rain-share';
      return `<span class="${cls}">${esc(s.name)}: ${esc(s.label)}</span>`;
    })
    .join('<span class="rain-share-sep"> · </span>');
}

function buildRulePostMessage(extra) {
  const link = C.RULE_POST_LINK || 'https://stakecommunity.com/topic/119796-📜deutsche-chatregeln📜/';
  const linkPart = `📜 Chatregeln: ${link}`;
  const extraTrim = String(extra ?? '').trim();
  if (!extraTrim) return linkPart.slice(0, RH_CHAT_MAX_LEN);
  const sep = ' — ';
  const combined = `${extraTrim}${sep}${linkPart}`;
  if (combined.length <= RH_CHAT_MAX_LEN) return combined;
  const maxExtra = RH_CHAT_MAX_LEN - sep.length - linkPart.length;
  if (maxExtra > 4) return `${extraTrim.slice(0, maxExtra - 1)}…${sep}${linkPart}`;
  return linkPart.slice(0, RH_CHAT_MAX_LEN);
}

function newAutoMsgId() {
  return `am-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function migrateAutoMessages(settings) {
  if (Array.isArray(settings.autoMessages) && settings.autoMessages.length) {
    return settings.autoMessages.map((m) => ({
      id: m.id || newAutoMsgId(),
      label: String(m.label || 'Automsg').trim() || 'Automsg',
      text: String(m.text || ''),
      appendRulesLink: !!m.appendRulesLink,
      autoEnabled: !!m.autoEnabled,
      autoIntervalMinutes: Math.max(0, Number(m.autoIntervalMinutes) || 0)
    }));
  }
  const msgs = JSON.parse(JSON.stringify([
    {
      id: 'regelpost',
      label: 'Regelpost',
      text: '',
      appendRulesLink: true,
      autoEnabled: false,
      autoIntervalMinutes: 60
    }
  ]));
  const rules = msgs.find((m) => m.appendRulesLink) || msgs[0];
  if (rules) {
    rules.autoEnabled = !!settings.rulePostEnabled;
    rules.autoIntervalMinutes = Math.max(0, Number(settings.rulePostIntervalMinutes) || 60);
    rules.text = String(settings.rulePostExtra || '');
  }
  return msgs;
}

function getAutoMessages(site = getActiveSite()) {
  const hub = hubSettings(site);
  return Array.isArray(hub.autoMessages) ? hub.autoMessages : [];
}

function findAutoMessage(id, site = getActiveSite()) {
  return getAutoMessages(site).find((m) => m.id === id) || null;
}

function buildAutoMsgMessage(entry) {
  if (!entry) return '';
  if (entry.appendRulesLink) return buildRulePostMessage(entry.text);
  return String(entry.text || '').trim().slice(0, RH_CHAT_MAX_LEN);
}

function autoMsgPreview(entry) {
  const msg = buildAutoMsgMessage(entry);
  if (!msg) return '—';
  return msg.length > 120 ? `${msg.slice(0, 119)}…` : msg;
}

function autoMsgMetaLabel(entry) {
  if (!entry?.autoEnabled) return 'Nur manuell';
  const min = Math.max(0, Number(entry.autoIntervalMinutes) || 0);
  if (min < 1) return 'Nur manuell';
  return `Autopost alle ${min} min (±10–30s)`;
}

async function persistAutoMsgSettings(partial = {}) {
  const autoMessages = partial.autoMessages ?? getAutoMessages();
  state.settings = await modHub.saveSettings({
    autoMessages,
    mentionNotifyEnabled:
      partial.mentionNotifyEnabled ?? !!$('mentionNotifyEnabled')?.checked,
    mentionNotifySound:
      partial.mentionNotifySound ??
      $('mentionNotifySound')?.value ??
      String(state.settings.mentionNotifySound ?? '1'),
    mentionAliases:
      partial.mentionAliases ?? parseMentionAliases($('mentionAliases')?.value ?? '')
  });
  renderAutoMsgList();
  syncAutoMsgTimers();
}

function renderAutoMsgList() {
  const list = $('automsgList');
  if (!list) return;
  const msgs = getAutoMessages();
  if (!msgs.length) {
    list.innerHTML = '<p class="hint automsg-empty">Noch keine Automsg — blauen Button nutzen.</p>';
    return;
  }
  list.innerHTML = msgs
    .map((m) => {
      const activeCls = m.autoEnabled && (Number(m.autoIntervalMinutes) || 0) > 0 ? ' is-active' : '';
      const min = Math.max(0, Number(m.autoIntervalMinutes) || 0);
      const autoLabel = activeCls ? `Autopost · ${min} min` : 'Autopost aus';
      return `<div class="automsg-row" data-id="${esc(m.id)}">
        <span class="automsg-state${activeCls}" title="${esc(autoMsgMetaLabel(m))}"></span>
        <div class="automsg-row-body">
          <span class="automsg-row-title">${esc(m.label || 'Automsg')}${m.appendRulesLink ? ' <span class="hint">(Regeln)</span>' : ''}</span>
          <span class="automsg-row-preview">${esc(autoMsgPreview(m))}</span>
          <span class="automsg-row-meta">${esc(autoMsgMetaLabel(m))}</span>
        </div>
        <div class="automsg-row-actions">
          <button type="button" class="automsg-btn-send sm primary" data-action="send" title="Jetzt einmal senden">Senden</button>
          <button type="button" class="automsg-btn-settings sm${activeCls}" data-action="settings" title="Autopost-Einstellungen">${esc(autoLabel)}</button>
          <button type="button" class="automsg-btn-edit sm" data-action="edit" title="Text &amp; Titel bearbeiten">Bearbeiten</button>
        </div>
      </div>`;
    })
    .join('');
}

function setAutomsgStatus(text) {
  const el = $('automsgStatus');
  if (el) el.textContent = text || '—';
}

function clearAutoMsgTimers() {
  if (state.autoMsgTimers) {
    for (const t of Object.values(state.autoMsgTimers)) {
      clearTimeout(t);
    }
  }
  state.autoMsgTimers = {};
}

function autoMsgTimerKey(site, id) {
  return `${site === 'eu' ? 'eu' : 'com'}:${id}`;
}

function scheduleAutoMsg(entry, site = getActiveSite()) {
  if (!entry?.id || !state.loggedIn) return;
  const siteKey = site === 'eu' ? 'eu' : 'com';
  if (siteKey === 'eu' && !state.settings?.wsEuEnabled) return;
  const id = entry.id;
  const key = autoMsgTimerKey(siteKey, id);
  if (state.autoMsgTimers[key]) {
    clearTimeout(state.autoMsgTimers[key]);
    delete state.autoMsgTimers[key];
  }
  if (!entry.autoEnabled) return;
  const min = Math.max(0, Number(entry.autoIntervalMinutes) || 0);
  if (min < 1) return;

  const ms = min * 60 * 1000;
  state.autoMsgLastSent = state.autoMsgLastSent || {};
  const last = state.autoMsgLastSent[key] || 0;
  const elapsed = last > 0 ? Date.now() - last : 0;
  const base = last > 0 ? Math.max(1000, ms - elapsed) : ms;
  const delay = withAutopostJitter(base);

  state.autoMsgTimers[key] = setTimeout(async () => {
    delete state.autoMsgTimers[key];
    const current = findAutoMessage(id, siteKey);
    if (!current?.autoEnabled || !state.loggedIn) return;
    if (state.autoMsgInflight.has(key)) {
      scheduleAutoMsg(current, siteKey);
      return;
    }
    state.autoMsgInflight.add(key);
    try {
      await postAutoMessage(id, { auto: true, site: siteKey });
    } finally {
      state.autoMsgInflight.delete(key);
    }
  }, delay);
}

function syncAutoMsgTimers() {
  clearAutoMsgTimers();
  if (!state.loggedIn) return;
  state.autoMsgLastSent = state.autoMsgLastSent || {};
  state.autoMsgInflight = state.autoMsgInflight || new Set();
  const sites = ['com'];
  if (state.settings?.wsEuEnabled) sites.push('eu');
  for (const site of sites) {
    for (const m of migrateAutoMessages(hubSettings(site))) {
      scheduleAutoMsg(m, site);
    }
  }
}

async function postAutoMessage(id, { auto = false, site = getActiveSite() } = {}) {
  const siteKey = site === 'eu' ? 'eu' : 'com';
  const entry = findAutoMessage(id, siteKey);
  if (!entry) {
    setAutomsgStatus('Automsg nicht gefunden.');
    return { ok: false };
  }
  if (!state.loggedIn) {
    setAutomsgStatus('Zuerst einloggen.');
    return { ok: false };
  }
  const msg = buildAutoMsgMessage(entry);
  if (!msg) {
    setAutomsgStatus(`${entry.label || 'Automsg'} ist leer.`);
    return { ok: false };
  }
  const res = await sendChatToSite(msg, siteKey);
  const key = autoMsgTimerKey(siteKey, id);
  if (res.ok) {
    state.autoMsgLastSent[key] = Date.now();
    const current = findAutoMessage(id, siteKey) || entry;
    if (current?.autoEnabled && (Number(current.autoIntervalMinutes) || 0) > 0) {
      scheduleAutoMsg(current, siteKey);
    }
    const siteLabel = siteKey === 'eu' ? 'EU' : 'COM';
    setAutomsgStatus(
      auto
        ? `Auto [${siteLabel}]: „${entry.label}“ gesendet (${msg.length} Zeichen).`
        : `[${siteLabel}] „${entry.label}“ gesendet (${msg.length} Zeichen).`
    );
  } else {
    setAutomsgStatus(`Fehler bei „${entry.label}“: ${res.error}`);
    if (auto && entry.autoEnabled) {
      state.autoMsgTimers[key] = setTimeout(
        () => scheduleAutoMsg(findAutoMessage(id, siteKey) || entry, siteKey),
        60000
      );
    }
  }
  return res;
}

function updateAutoMsgEditPreview() {
  const preview = $('autoMsgEditPreview');
  if (!preview) return;
  const entry = {
    text: $('autoMsgEditText')?.value ?? '',
    appendRulesLink: !!$('autoMsgEditRulesLink')?.checked
  };
  const msg = buildAutoMsgMessage(entry);
  preview.textContent = msg
    ? `Vorschau (${msg.length}/${RH_CHAT_MAX_LEN}): ${msg}`
    : 'Vorschau leer';
}

function openAutoMsgEditor(id = null) {
  state.autoMsgEditId = id;
  const existing = id ? findAutoMessage(id) : null;
  $('autoMsgEditTitle').textContent = existing ? 'Automsg bearbeiten' : 'Neue Automsg';
  $('autoMsgEditLabel').value = existing?.label || '';
  $('autoMsgEditText').value = existing?.text || '';
  if ($('autoMsgEditRulesLink')) $('autoMsgEditRulesLink').checked = !!existing?.appendRulesLink;
  if ($('autoMsgRulesLinkPreview')) {
    $('autoMsgRulesLinkPreview').textContent = C.RULE_POST_LINK || '';
  }
  $('btnAutoMsgEditDelete')?.classList.toggle('hidden', !existing);
  updateAutoMsgEditPreview();
  $('autoMsgEditModal')?.classList.remove('hidden');
}

function closeAutoMsgEditor() {
  state.autoMsgEditId = null;
  $('autoMsgEditModal')?.classList.add('hidden');
}

function openAutoMsgSettings(id) {
  const entry = findAutoMessage(id);
  if (!entry) return;
  state.autoMsgSettingsId = id;
  $('autoMsgSettingsName').textContent = entry.label || 'Automsg';
  if ($('autoMsgSettingsEnabled')) $('autoMsgSettingsEnabled').checked = !!entry.autoEnabled;
  if ($('autoMsgSettingsInterval')) {
    $('autoMsgSettingsInterval').value = String(entry.autoIntervalMinutes ?? 60);
  }
  const preview = $('autoMsgSettingsPreview');
  if (preview) preview.textContent = autoMsgPreview(entry);
  $('autoMsgSettingsModal')?.classList.remove('hidden');
}

function closeAutoMsgSettings() {
  state.autoMsgSettingsId = null;
  $('autoMsgSettingsModal')?.classList.add('hidden');
}


function getCustomNotifySounds() {
  return Array.isArray(state.settings?.customNotifySounds) ? state.settings.customNotifySounds : [];
}

function fillMentionNotifySoundSelect() {
  NotifySounds?.fillSoundSelect?.($('mentionNotifySound'), getCustomNotifySounds(), state.settings.mentionNotifySound);
}

async function playMentionNotifySound(soundId) {
  if (!state.settings.mentionNotifyEnabled) return;
  const id = soundId ?? state.settings.mentionNotifySound ?? '1';
  await NotifySounds?.playNotifySound?.(id, modHub);
}

function renderCustomNotifySoundsList() {
  const list = $('customNotifySoundsList');
  if (!list) return;
  const sounds = getCustomNotifySounds();
  if (!sounds.length) {
    list.innerHTML = '<p class="hint">Noch keine eigenen Sounds.</p>';
    return;
  }
  list.innerHTML = sounds
    .map(
      (s) => `<div class="notify-sound-row" data-id="${esc(s.id)}">
        <span class="notify-sound-label">${esc(s.label || s.filename || s.id)}</span>
        <button type="button" class="sm" data-action="test">Test</button>
        <button type="button" class="sm" data-action="delete">Löschen</button>
      </div>`
    )
    .join('');
}

async function refreshNotifySoundUi() {
  fillMentionNotifySoundSelect();
  renderCustomNotifySoundsList();
  AutomutePanel?.refreshSoundSelects?.();
}

async function importCustomNotifySound() {
  const status = $('notifySoundsStatus');
  if (!modHub.notifySoundImport) return;
  try {
    if (status) status.textContent = 'Datei wählen…';
    const res = await modHub.notifySoundImport();
    if (res?.canceled) {
      if (status) status.textContent = '—';
      return;
    }
    if (!res?.ok) {
      if (status) status.textContent = res?.error === 'unsupported_format' ? 'Format nicht unterstützt' : 'Import fehlgeschlagen';
      return;
    }
    state.settings = await modHub.getSettings();
    NotifySounds?.invalidateCustomCache?.();
    await refreshNotifySoundUi();
    if (status) status.textContent = `„${res.entry?.label || 'Sound'}“ importiert`;
  } catch (e) {
    if (status) status.textContent = `Fehler: ${e.message || e}`;
  }
}

async function deleteCustomNotifySound(id) {
  if (!id || !modHub.notifySoundDelete) return;
  const entry = getCustomNotifySounds().find((s) => s.id === id);
  const label = entry?.label || id;
  if (!confirm(`Sound „${label}“ wirklich löschen?`)) return;
  const res = await modHub.notifySoundDelete(id);
  if (!res?.ok) return;
  state.settings.customNotifySounds = res.sounds || [];
  NotifySounds?.invalidateCustomCache?.(id);
  await refreshNotifySoundUi();
  const status = $('notifySoundsStatus');
  if (status) status.textContent = 'Sound gelöscht';
}

function loadAutoMsgUiFromSettings() {
  const s = state.settings;
  if ($('mentionNotifyEnabled')) $('mentionNotifyEnabled').checked = s.mentionNotifyEnabled !== false;
  fillMentionNotifySoundSelect();
  if ($('mentionAliases')) {
    $('mentionAliases').value = formatMentionAliases(s.mentionAliases);
  }
  renderAutoMsgList();
  syncAutoMsgTimers();
}

function setValidateButtonState(validated) {
  const btn = $('btnValidate');
  if (!btn) return;
  if (validated) btn.classList.add('validated');
  else btn.classList.remove('validated');
}

function formatIndexItemHtml(it, i, kindLabel = '', kind = '') {
  const user = stripAt(it.username || it.user || '');
  const time = it.time || '';
  const msg = String(it.text || it.preview || '').trim();
  const fullTitle = [user, time, it.text || it.preview].filter(Boolean).join(' · ');

  if (user || time) {
    const modRainHit = it.kind === 'rain' && it.shares?.some((s) => isModRainRecipient(s.name));
    const flagKey = String(it.flagPrimary || '').toLowerCase();
    const flagCls =
      flagKey === 'toxic'
        ? 'index-item-flag-toxic'
        : flagKey === 'bettel'
          ? 'index-item-flag-bettel'
          : flagKey === 'repeat'
            ? 'index-item-flag-repeat'
            : flagKey === 'spam'
              ? 'index-item-flag-spam'
              : flagKey === 'hilfe'
                ? 'index-item-flag-hilfe'
                : flagKey === 'werbung'
                  ? 'index-item-flag-werbung'
                  : '';
    const itemCls = [
      'index-item',
      modRainHit ? 'index-item-mod-rain' : '',
      it.kind === 'watch' ? 'index-item-watch' : '',
      flagCls
    ]
      .filter(Boolean)
      .join(' ');
    const sharesHtml = it.kind === 'rain' && it.shares?.length ? formatRainSharesHtml(it.shares) : '';
    const bodyHtml = sharesHtml || (msg ? esc(msg) : '');
    const subHtml = it.flagLabel
      ? `<div class="index-item-sub index-item-flag">${esc(it.flagLabel)}</div>`
      : it.totalLabel
        ? `<div class="index-item-sub">${esc(it.totalLabel)}</div>`
        : '';
    return `<div class="${itemCls}" data-i="${i}" title="${esc(fullTitle)}">
      <div class="index-item-meta">
        ${kindLabel ? `<span class="radar-kind radar-kind-${esc(kind)}">${esc(kindLabel)}</span>` : ''}
        ${user ? `<span class="index-item-user">${esc(user)}</span>` : '<span></span>'}
        ${time ? `<span class="index-item-time">${esc(time)}</span>` : ''}
      </div>
      ${subHtml}
      ${bodyHtml ? `<div class="index-item-msg">${bodyHtml}</div>` : ''}
    </div>`;
  }

  const head = it.time || it.label || '';
  const body = msg || '';
  if (body && body !== head) {
    return `<div class="index-item" data-i="${i}" title="${esc(body)}">
      <div class="index-item-time">${esc(head)}</div>
      <div class="index-item-msg">${esc(body)}</div>
    </div>`;
  }
  return `<div class="index-item" data-i="${i}" title="${esc(it.preview || '')}">${esc(head || body || '—')}</div>`;
}

function indexItemKey(it) {
  return [it?.kind || '', it?.uid ?? it?.idx ?? '', stripAt(it?.username || it?.user || ''), it?.time || '', String(it?.text || it?.preview || '').slice(0, 40)].join('|');
}

/** Neue Einträge seit dem letzten Rendern kurz aufleuchten lassen (nicht beim ersten Füllen) */
function markNewIndexItems(el, keys) {
  const prev = el._radarSeen;
  el._radarSeen = new Set(keys);
  if (!prev) return;
  el.querySelectorAll('.index-item').forEach((node) => {
    const k = keys[Number(node.getAttribute('data-i'))];
    if (k != null && !prev.has(k)) node.classList.add('is-new');
  });
}

/** Klick auf den Namen öffnet die Akte, Doppelklick springt wie bisher zur Stelle */
function wireIndexItems(el, getItem, onDbl) {
  el.querySelectorAll('.index-item').forEach((node) => {
    node.addEventListener('dblclick', () => {
      const it = getItem(Number(node.getAttribute('data-i')));
      if (it && onDbl) onDbl(it);
    });
    const name = node.querySelector('.index-item-user');
    if (name) {
      name.title = 'Akte öffnen';
      name.addEventListener('click', (e) => {
        e.stopPropagation();
        window.ModHubAkte?.open(name.textContent);
      });
    }
  });
}

function renderIndexList(el, items, onDbl, emptyText = 'Noch keine Einträge') {
  if (!el) return;
  el.innerHTML = items.length
    ? items.map((it, i) => formatIndexItemHtml(it, i)).join('')
    : `<div class="hint index-empty">${emptyText}</div>`;
  wireIndexItems(el, (i) => items[i], onDbl);
  markNewIndexItems(el, items.map(indexItemKey));
}

function indexMatchesActiveSite(it) {
  const euEnabled = state.settings?.wsEuEnabled === true;
  if (!euEnabled) return true;
  const site = getActiveSite();
  const isEu = it?.chatSource === 'eu';
  return site === 'eu' ? isEu : !isEu;
}

function setIndexCount(id, n) {
  const el = $(id);
  if (!el) return;
  el.textContent = String(n);
  el.classList.toggle('is-zero', n === 0);
}

function renderHubIndexes() {
  const tagged = state.tagged.filter(indexMatchesActiveSite);
  const rains = state.rains.filter(indexMatchesActiveSite);
  const flagged = state.flagged.filter(indexMatchesActiveSite);
  const watch = state.watchIndex.filter(indexMatchesActiveSite);
  renderIndexList($('tagIndex'), tagged, (it) => openTaggedItem(it), 'Noch niemand hat dich getaggt.');
  renderIndexList($('rainIndex'), rains, (it) => scrollToLine(it.idx), 'Noch keine Rains.');
  renderIndexList($('flaggedIndex'), flagged, (it) => openFlaggedChatHistory(it), 'Noch nichts auffällig.');
  const watchEl = $('watchIndex');
  if (watchEl) {
    if (!getWatchlist().length) {
      watchEl.innerHTML =
        '<div class="hint index-empty">Noch niemand auf der Watchlist.<br>👁 Watch im Mod-Panel, Rechtsklick im Chat oder aus der Analyse.</div>';
    } else {
      renderIndexList(watchEl, watch, (it) => openWatchItem(it));
      if (!watch.length) {
        watchEl.innerHTML = '<div class="hint index-empty">Noch keine neuen Nachrichten von beobachteten Usern.</div>';
      }
    }
  }
  setIndexCount('tagIndexCount', tagged.length);
  setIndexCount('rainIndexCount', rains.length);
  setIndexCount('flaggedIndexCount', flagged.length);
  setIndexCount('watchIndexCount', watch.length);
  setIndexCount('radarColTagCount', tagged.length);
  setIndexCount('radarColRainCount', rains.length);
  setIndexCount('radarColFlaggedCount', flagged.length);
  setIndexCount('radarColWatchCount', watch.length);
  renderRadarAll([
    ['flagged', flagged, (it) => openFlaggedChatHistory(it)],
    ['tag', tagged, (it) => openTaggedItem(it)],
    ['watch', watch, (it) => openWatchItem(it)],
    ['rain', rains, (it) => scrollToLine(it.idx)]
  ]);
}

function scrollToLiveChatUid(uid) {
  if (uid == null) return false;
  const el = $('liveChat')?.querySelector(`[data-uid="${uid}"]`);
  if (!el) return false;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.style.outline = '2px solid #0072ff';
  setTimeout(() => {
    el.style.outline = '';
  }, 1500);
  return true;
}

function resolveTaggedLineUid(item) {
  if (item?.uid != null) return item.uid;
  const line = state.chatLines.find(
    (l) => l.modMention && l.username === item.username && l.message === item.text
  );
  return line?.uid ?? null;
}

async function openTaggedItem(item) {
  if (!item) return;
  const uid = resolveTaggedLineUid(item);
  if (uid != null && scrollToLiveChatUid(uid)) return;
  await openIndexChatHistory(item);
}

async function openIndexChatHistory(item) {
  if (!item?.username) return;
  state.chatHistoryHighlight = item.text || item.preview || '';
  const ok = await validateAndOpenModAction(item.username, 'chat');
  if (!ok) state.chatHistoryHighlight = '';
}

function scrollToLine(idx) {
  const el = $('liveChat')?.querySelector(`[data-idx="${idx}"]`);
  if (el) {
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.style.outline = '2px solid #0072ff';
    setTimeout(() => {
      el.style.outline = '';
    }, 1500);
  }
}

function showOverlay(title, body, { html = false } = {}) {
  $('overlayTitle').textContent = title;
  const el = $('overlayBody');
  if (!el) return;
  if (html) el.innerHTML = body || '';
  else el.textContent = body || '';
  $('overlayBackdrop').classList.remove('hidden');
}

function hideOverlay() {
  $('overlayBackdrop').classList.add('hidden');
}

function setModActionsEnabled(on) {
  const ids = [
    'btnModAction',
    'btnWarn',
    'btnUserHash',
    'btnSendChat',
    'btnSendMute',
    'btnSendWarn',
    'btnAddVeri2',
    'btnMutedList',
    'btnWarnedList',
    'btnAddMuteBp',
    'btnAddWarnBp',
    'btnAddChatBp',
    'btnRhSendChat',
    'btnAddRhBp',
    'btnShowBrowser',
    'btnAllMsg',
    'btnUndoMark',
    'btnAltCheck'
  ];
  ids.forEach((id) => {
    const el = $(id);
    if (el) el.disabled = !on;
  });
}

function setUserActionsEnabled(on) {
  ['btnModAction', 'btnWarn', 'btnUserHash', 'btnAddVeri2', 'btnChatHistory', 'btnAkteUnmute', 'btnAkteChatApi'].forEach((id) => {
    const el = $(id);
    if (el) el.disabled = !on || !state.loggedIn;
  });
  /* Watch ist lokal — braucht keinen Login, nur einen validierten User. */
  syncWatchButtonUi();
}

function updateLiveStatusUi() {
  const st = state.liveStats;
  const badge = $('wsModeBadge');
  const live = $('liveStatus');
  const debug = $('wsDebug');
  if (!badge || !live || !debug) return;

  const now = Date.now();
  const wsRecent = st.wsCount > 0 && now - st.lastWsAt < 120000;
  const wsEuRecent = st.wsEuCount > 0 && now - st.lastWsEuAt < 120000;
  const anyWsRecent = wsRecent || wsEuRecent;
  const browserRecent = st.browserCount > 0 && now - st.lastBrowserAt < 120000;
  const euEnabled = state.settings?.wsEuEnabled === true;
  const wsLabelParts = [st.wsHost || 'stake.bet'];
  if (euEnabled) wsLabelParts.push(st.wsEuHost || 'stake.eu');
  const wsLabel = wsLabelParts.join(' + ');

  badge.classList.remove('warn', 'ok');
  live.classList.remove('warn');
  badge.style.display = '';

  if (anyWsRecent) {
    badge.textContent = st.wsTransport === 'chromium' ? 'WS·Chrome' : 'WS';
    badge.classList.add('ok');
    live.textContent = 'Live';
    debug.textContent =
      st.wsTransport === 'chromium'
        ? `WS (Chromium) · ${wsLabel}`
        : `Native WS · ${wsLabel}`;
  } else if (browserRecent) {
    badge.style.display = 'none';
    live.textContent = 'Live';
    debug.textContent = 'Chat-Capture im Hintergrund';
  } else if (st.wsSubscribed || (euEnabled && st.wsEuSubscribed)) {
    badge.textContent = st.wsTransport === 'chromium' ? 'WS·Chrome' : 'WS';
    badge.classList.add('warn');
    live.textContent = 'Live';
    debug.textContent = `${st.wsTransport === 'chromium' ? 'WS (Chromium)' : 'Native WS'} · ${wsLabel} · warte auf Chat…`;
  } else {
    badge.textContent = 'WS';
    live.textContent = state.loggedIn ? 'Live' : 'Live: aus';
    debug.textContent = state.loggedIn ? 'Starte Chat…' : '—';
  }
}

function updateLoginUi() {
  const badge = $('modUserBadge');
  const live = $('liveStatus');
  if (state.loggedIn && state.modUser) {
    badge.textContent = state.modUser;
    badge.classList.remove('muted');
    live.textContent = 'Live';
  } else {
    badge.textContent = 'Nicht eingeloggt';
    badge.classList.add('muted');
    live.textContent = 'Live: aus';
  }
  setModActionsEnabled(state.loggedIn);
  syncAutoMsgTimers();
  syncRhAutopostTimer();
  renderHubIndexes();
}

async function refreshVeri2(opts = {}) {
  const site = opts.site || getActiveSite();
  const res = await modHub.loadVeri2({ site });
  if (res.ok) state.veri2 = new Set((res.users || []).map((u) => u.toLowerCase()));
}

async function refreshBlueprints(opts = {}) {
  const site = opts.site || getActiveSite();
  const res = await modHub.loadBlueprints({ site });
  if (!res.ok) return;
  state.blueprints.chat = res.chat || [];
  state.blueprints.mute = res.mute || [];
  state.blueprints.warn = res.warn || [];
  state.blueprints.rh = res.rh || [];
  const pathLabel = res.rootPath || res.dataPath;
  if (pathLabel) {
    state.settings.dataPath = pathLabel;
    if ($('dataPathLabel')) $('dataPathLabel').textContent = pathLabel;
  }
  const fill = (sel, lines) => {
    const el = $(sel);
    if (!el) return;
    const cur = el.value;
    el.innerHTML = '<option value="">—</option>' + lines.map((l) => `<option value="${esc(l)}">${esc(l)}</option>`).join('');
    if (lines.includes(cur)) el.value = cur;
  };
  fill('cbChatBlueprints', state.blueprints.chat);
  fill('cbMuteBlueprints', state.blueprints.mute);
  fill('cbWarnBlueprints', state.blueprints.warn);
  fill('cbRhBlueprints', state.blueprints.rh);
}

async function refreshConvRates() {
  const res = await modHub.getConvRates();
  if (res.ok && res.rates) {
    state.convRates = res.rates;
    state.convRatesAt = Date.now();
    return true;
  }
  return false;
}

async function ensureConvRates(force = false) {
  const stale = Date.now() - (state.convRatesAt || 0) > 5 * 60 * 1000;
  const empty = !state.convRates || !Object.keys(state.convRates).length;
  if (!force && !empty && !stale) return;
  if (!state.loggedIn) return;
  await refreshConvRates();
}

function clearValidatedUser() {
  akteReset();
  state.validatedUser = '';
  state.validatedUserId = '';
  setValidateButtonState(false);
  setUserActionsEnabled(false);
  syncModMessageMentions('');
}

function fillBlueprint(selId, targetId) {
  const v = $(selId)?.value;
  if (!v) return;
  const field = $(targetId);
  if (!field) return;
  const withMention =
    (targetId === 'muteMessage' || targetId === 'warnMessage' || targetId === 'chatMessage') &&
    state.validatedUser;
  field.value = withMention ? prependUserMentionForChat(v, state.validatedUser) : v;
}

function wireBlueprintSelect(selId, targetId, afterFill) {
  const sel = $(selId);
  if (!sel) return;
  const apply = () => {
    fillBlueprint(selId, targetId);
    afterFill?.();
  };
  sel.addEventListener('change', apply);
  sel.addEventListener('mouseup', () => {
    requestAnimationFrame(() => {
      if (sel.value) apply();
    });
  });
}

const LIVE_CHAT_FONT_MIN = 10;
const LIVE_CHAT_FONT_MAX = 20;
const LIVE_CHAT_FONT_PRESETS = [11, 12, 13, 14, 16];

function applyLiveChatFontSize(sizePx) {
  const px = Math.max(LIVE_CHAT_FONT_MIN, Math.min(LIVE_CHAT_FONT_MAX, Number(sizePx) || 13));
  const el = $('liveChat');
  if (el) el.style.setProperty('--live-chat-font-size', `${px}px`);
  const label = $('liveChatFontSizeLabel');
  if (label) label.textContent = `${px}px`;
  const sel = $('liveChatFontSize');
  if (sel && [...sel.options].some((o) => o.value === String(px))) {
    sel.value = String(px);
  }
  if (state.settings) state.settings.liveChatFontSize = px;
  const down = $('btnLiveChatFontDown');
  const up = $('btnLiveChatFontUp');
  if (down) down.disabled = px <= LIVE_CHAT_FONT_MIN;
  if (up) up.disabled = px >= LIVE_CHAT_FONT_MAX;
  return px;
}

function nearestLiveChatFontPreset(px) {
  const n = Number(px) || 13;
  let best = LIVE_CHAT_FONT_PRESETS[0];
  let dist = Math.abs(n - best);
  for (const p of LIVE_CHAT_FONT_PRESETS) {
    const d = Math.abs(n - p);
    if (d < dist) {
      best = p;
      dist = d;
    }
  }
  return best;
}

async function stepLiveChatFontSize(delta) {
  const cur = Number(state.settings?.liveChatFontSize) || 13;
  let next = cur + delta;
  if (delta > 0) next = Math.min(LIVE_CHAT_FONT_MAX, next);
  else next = Math.max(LIVE_CHAT_FONT_MIN, next);
  const px = applyLiveChatFontSize(next);
  state.settings = await modHub.saveSettings({ liveChatFontSize: px });
  const sel = $('liveChatFontSize');
  if (sel) sel.value = String(nearestLiveChatFontPreset(px));
}

function syncChatDisplaySettingsUi() {
  const colorOn = state.settings?.colorChatEnabled !== false;
  const badgesOn = state.settings?.showVipRankBadges !== false;
  if ($('showRepeatOffenders')) $('showRepeatOffenders').checked = state.settings?.showRepeatOffenders !== false;
  if ($('colorChat')) $('colorChat').checked = colorOn;
  if ($('showVipRankBadges')) $('showVipRankBadges').checked = badgesOn;
  if ($('colorChatSettings')) $('colorChatSettings').checked = colorOn;
  if ($('showVipRankBadgesSettings')) $('showVipRankBadgesSettings').checked = badgesOn;
}

async function saveChatDisplaySettings(patch = {}) {
  state.settings = await modHub.saveSettings(patch);
  syncChatDisplaySettingsUi();
  LiveChat.invalidateChatDom();
  renderChats({ forceFull: true });
}

async function refreshAutomuteStatus() {
  window.AutomutePanel?.refreshStatus?.();
}

async function loadSettingsUi() {
  const s = await modHub.getSettings();
  state.settings = s;
  applyRadarView(s.radarView);
  const migrated = migrateAutoMessages(s);
  if (!Array.isArray(s.autoMessages) || s.autoMessages.length === 0) {
    state.settings = await modHub.saveSettings({ autoMessages: migrated });
  } else {
    state.settings.autoMessages = migrated;
  }
  $('stakeDomain').innerHTML = (C.STAKE_MIRRORS || []).map((d) => `<option value="${d}">${d}</option>`).join('');
  $('stakeDomain').value = s.stakeDomain || 'stake.bet';
  if ($('wsHost')) $('wsHost').value = s.wsHost || 'stake.bet';
  if ($('wsEuEnabled')) $('wsEuEnabled').checked = s.wsEuEnabled === true;
  if ($('apiKeyEu')) $('apiKeyEu').value = s.apiKeyEu || '';
  if ($('clearanceEu')) $('clearanceEu').value = s.clearanceEu || '';
  if ($('euSettingsFields')) {
    $('euSettingsFields').style.opacity = s.wsEuEnabled === true ? '1' : '0.55';
  }
  state.activeSite = s.activeSite === 'eu' && s.wsEuEnabled ? 'eu' : 'com';
  syncSiteTabsUi();
  $('prefChatroom').innerHTML = Object.keys(C.CHATROOMS || {}).map((k) => `<option value="${k}">${k}</option>`).join('');
  $('prefChatroom').value = s.prefChatroom || 'German';
  $('apiKey').value = s.apiKey || '';
  $('cookieMethod').value = s.cookieMethod || 'Non Permanent';
  $('clearance').value = s.clearance || '';
  $('logChat').checked = s.logChat !== false;
  $('logHash').checked = s.logHash !== false;
  $('useNativeWs').checked = s.useNativeWs !== false;
  $('maxChatRows').value = s.maxChatRows ?? 1000;
  if ($('liveChatFontSize')) {
    $('liveChatFontSize').value = String(applyLiveChatFontSize(s.liveChatFontSize ?? 13));
  } else {
    applyLiveChatFontSize(s.liveChatFontSize ?? 13);
  }
  syncChatDisplaySettingsUi();
  if ($('modChatEnabled')) $('modChatEnabled').checked = s.modChatEnabled !== false;
  if ($('modChatUrl')) {
    $('modChatUrl').value = s.modChatUrl || C.MOD_CHAT_DEFAULT_URL || 'wss://announcement-anaheim-filled-ripe.trycloudflare.com';
  }
  const ah = Number(s.autodelHour ?? 23);
  const am = Number(s.autodelMinute ?? 59);
  if ($('autodelTime')) {
    $('autodelTime').value = `${String(ah).padStart(2, '0')}:${String(am).padStart(2, '0')}`;
  }
  $('dataPathLabel').textContent = s.dataPath || 'Datengrube/';
  $('mutePeriod').innerHTML = (C.MUTE_PERIODS || []).map((p) => `<option value="${p}">${p}</option>`).join('');
  $('rhGame').innerHTML = (C.STAKE_ORIGINALS || []).map((g) => `<option value="${g}">${g}</option>`).join('');
  applyRhDefaultGameSelection(s.rhDefaultGame);
  if ($('rhTimerMinutes')) {
    $('rhTimerMinutes').value = String(s.rhCrashTimerMinutes ?? 60);
  }
  if ($('rhTimerSeconds')) {
    $('rhTimerSeconds').value = String(s.rhCrashTimerSeconds ?? 0);
  }
  loadRhAutopostUiFromSettings();
  updateRhGameModeUi();
  updateRhGameSelectOptions();
  await refreshBlueprints();
  if (
    state.blueprints.chat.length === 0 &&
    state.blueprints.mute.length === 0 &&
    state.blueprints.warn.length === 0 &&
    state.blueprints.rh.length === 0
  ) {
    await modHub.seedBlueprints({ force: false });
    await refreshBlueprints();
  }
  if (s.dataPath || state.settings.dataPath) {
    await refreshVeri2();
    await refreshMutedWarnedSets();
  }
  loadAutoMsgUiFromSettings();
  renderCustomNotifySoundsList();
}

async function saveSettingsFromForm() {
  const timeParts = ($('autodelTime')?.value || '23:59').split(':');
  const autodelHour = parseInt(timeParts[0], 10);
  const autodelMinute = parseInt(timeParts[1], 10);
  state.settings = await modHub.saveSettings({
    stakeDomain: $('stakeDomain').value,
    prefChatroom: $('prefChatroom').value,
    apiKey: $('apiKey').value.trim(),
    apiKeyEu: ($('apiKeyEu')?.value || '').trim(),
    cookieMethod: $('cookieMethod').value,
    clearance: $('clearance').value.trim(),
    clearanceEu: ($('clearanceEu')?.value || '').trim(),
    logChat: $('logChat').checked,
    logHash: $('logHash').checked,
    useNativeWs: $('useNativeWs').checked,
    wsHost: ($('wsHost')?.value || 'stake.bet').trim() || 'stake.bet',
    wsEuEnabled: $('wsEuEnabled')?.checked === true,
    wsEuHost: 'stake.eu',
    activeSite: getActiveSite(),
    maxChatRows: parseInt($('maxChatRows')?.value, 10) || 1000,
    liveChatFontSize: applyLiveChatFontSize($('liveChatFontSize')?.value ?? 13),
    colorChatEnabled: $('colorChatSettings')?.checked ?? $('colorChat')?.checked ?? true,
    showVipRankBadges: $('showVipRankBadgesSettings')?.checked ?? $('showVipRankBadges')?.checked ?? true,
    modChatEnabled: $('modChatEnabled')?.checked !== false,
    modChatUrl: ($('modChatUrl')?.value || C.MOD_CHAT_DEFAULT_URL || 'wss://announcement-anaheim-filled-ripe.trycloudflare.com').trim(),
    autodelHour: Number.isFinite(autodelHour) ? autodelHour : 23,
    autodelMinute: Number.isFinite(autodelMinute) ? autodelMinute : 59,
    rhCrashTimerMinutes: Math.max(0, Number($('rhTimerMinutes')?.value) || 0),
    rhCrashTimerSeconds: Math.max(0, Math.min(59, Number($('rhTimerSeconds')?.value) || 0)),
    rhDefaultGame: ($('rhGame')?.value || C.DEFAULT_RH_GAME || 'Limbo').trim()
  });
  $('dataPathLabel').textContent = state.settings.dataPath || 'Datengrube/';
  syncAutoMsgTimers();
}

async function doLogin() {
  const status = $('loginStatus');
  status.textContent = 'Login läuft…';
  await saveSettingsFromForm();
  const res = await modHub.login({ apiKey: $('apiKey').value.trim() });
  if (!res.ok) {
    const err = res.error === 'api_key_required' ? 'API-Key fehlt' : res.error || 'Fehler';
    status.textContent = `Login fehlgeschlagen: ${err}`;
    state.loggedIn = false;
    updateLoginUi();
    return;
  }
  state.loggedIn = true;
  state.modUser = stripAt(res.user) || res.user;
  if (res.convRates) {
    state.convRates = res.convRates;
    state.convRatesAt = Date.now();
  }
  await refreshConvRates();
  retagModMentions();
  await refreshMutedWarnedSets();
  status.textContent = `Eingeloggt als ${state.modUser}. Live-Chat gestartet.`;
  if (state.settings?.wsEuEnabled) {
    const euKey = String(state.settings.apiKeyEu || $('apiKeyEu')?.value || '').trim();
    const euStatus = $('euLoginStatus');
    if (euStatus) {
      euStatus.textContent = euKey
        ? 'stake.eu parallel aktiv (eigener API-Key).'
        : 'stake.eu aktiviert, aber EU API-Key fehlt.';
    }
  }
  updateLoginUi();
  renderChats();
  renderHubIndexes();
  if (state.settings.dataPath) {
    await refreshBlueprints();
    await refreshVeri2();
  }
  state.liveStats = {
    wsCount: 0,
    browserCount: 0,
    lastWsAt: 0,
    lastBrowserAt: 0,
    wsSubscribed: false,
    wsHost: $('wsHost')?.value || 'stake.bet'
  };
  updateLiveStatusUi();
  modHub.loadBets().then((res) => {
    if (res.ok) setBetsList(res.bets);
  });
}

function readBetsFiltersFromUi() {
  const v = state.betsView;
  v.filterUser = ($('betsFilterUser')?.value || '').trim();
  v.filterGame = ($('betsFilterGame')?.value || '').trim();
  v.filterDateFrom = $('betsFilterDateFrom')?.value || '';
  v.filterDateTo = $('betsFilterDateTo')?.value || '';
  v.filterMinMulti = $('betsFilterMinMulti')?.value ?? '';
  v.filterMaxMulti = $('betsFilterMaxMulti')?.value ?? '';
  v.filterKind = $('betsFilterKind')?.value || '';
}

function isSportBet(b) {
  return !!b?.sport || /(?:^|\|)sport:/i.test(String(b?.key || ''));
}

function syncBetsFiltersToUi() {
  const v = state.betsView;
  if ($('betsFilterUser')) $('betsFilterUser').value = v.filterUser;
  if ($('betsFilterGame')) $('betsFilterGame').value = v.filterGame;
  if ($('betsFilterDateFrom')) $('betsFilterDateFrom').value = v.filterDateFrom;
  if ($('betsFilterDateTo')) $('betsFilterDateTo').value = v.filterDateTo;
  if ($('betsFilterMinMulti')) $('betsFilterMinMulti').value = v.filterMinMulti;
  if ($('betsFilterMaxMulti')) $('betsFilterMaxMulti').value = v.filterMaxMulti;
  if ($('betsFilterKind')) $('betsFilterKind').value = v.filterKind || '';
}

function betRowDateIso(b) {
  const d = new Date(b.lastSeenAt || b.firstSeenAt);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function betSortMoney(b, field) {
  const amount = b[field];
  if (amount == null) return -1;
  const usd = toUsd(amount, b.currency);
  if (usd != null) return usd;
  const n = Number(amount);
  return Number.isFinite(n) ? n : -1;
}

function getFilteredSortedBets() {
  readBetsFiltersFromUi();
  const v = state.betsView;
  const site = getActiveSite();
  let rows = [...state.bets].filter((b) => (b.site || 'com') === site);

  if (v.filterUser) {
    const q = v.filterUser.replace(/^@/, '').toLowerCase();
    rows = rows.filter((b) => (b.lastUsername || b.username || '').toLowerCase().includes(q));
  }
  if (v.filterKind) {
    rows = rows.filter((b) => (v.filterKind === 'sport') === isSportBet(b));
  }
  if (v.filterGame) {
    const q = v.filterGame.toLowerCase();
    rows = rows.filter((b) => (b.game || '').toLowerCase().includes(q));
  }
  if (v.filterDateFrom) {
    rows = rows.filter((b) => betRowDateIso(b) >= v.filterDateFrom);
  }
  if (v.filterDateTo) {
    rows = rows.filter((b) => betRowDateIso(b) <= v.filterDateTo);
  }
  const minM = v.filterMinMulti !== '' ? Number(v.filterMinMulti) : null;
  const maxM = v.filterMaxMulti !== '' ? Number(v.filterMaxMulti) : null;
  if (minM != null && Number.isFinite(minM)) {
    rows = rows.filter((b) => (b.multiplier || 0) >= minM);
  }
  if (maxM != null && Number.isFinite(maxM)) {
    rows = rows.filter((b) => (b.multiplier || 0) <= maxM);
  }

  const dir = v.sortDir === 'asc' ? 1 : -1;
  const col = v.sortCol || 'time';
  rows.sort((a, b) => {
    if (col === 'user') {
      const av = (a.lastUsername || a.username || '').toLowerCase();
      const bv = (b.lastUsername || b.username || '').toLowerCase();
      return av.localeCompare(bv) * dir;
    }
    if (col === 'game') {
      const av = (a.game || '').toLowerCase();
      const bv = (b.game || '').toLowerCase();
      return av.localeCompare(bv) * dir;
    }
    if (col === 'multi') {
      return ((a.multiplier || 0) - (b.multiplier || 0)) * dir;
    }
    if (col === 'amount') {
      return (betSortMoney(a, 'amount') - betSortMoney(b, 'amount')) * dir;
    }
    if (col === 'payout') {
      return (betSortMoney(a, 'payout') - betSortMoney(b, 'payout')) * dir;
    }
    return ((a.lastSeenAt || 0) - (b.lastSeenAt || 0)) * dir;
  });
  return rows;
}

function updateBetsSortHeaders() {
  document.querySelectorAll('#betsTable .bets-sort').forEach((th) => {
    const col = th.getAttribute('data-sort');
    const base = th.textContent.replace(/[\s▲▼]+$/, '').trim();
    if (col === state.betsView.sortCol) {
      th.textContent = `${base} ${state.betsView.sortDir === 'asc' ? '▲' : '▼'}`;
      th.classList.add('bets-sort-active');
    } else {
      th.textContent = base;
      th.classList.remove('bets-sort-active');
    }
  });
}

/** Einsatz kurz für die Chat-Zeile: „$200“, „$4.50“, ohne Kurse „0.0012 BTC“. */
function betInlineMoney(amount, currency) {
  const usd = toUsd(amount, currency);
  if (usd != null) return usd >= 100 ? `$${Math.round(usd).toLocaleString('en-US')}` : `$${usd.toFixed(2)}`;
  return fmtCryptoShort(amount, currency);
}

/** Text im Chip ohne Auszahlung (die steht als eigener, farbiger Teil dahinter). */
function betInlineText(rec) {
  if (!rec || !window.BetIdParse?.formatBetInline) return '';
  return window.BetIdParse.formatBetInline(rec, {
    fmtMulti: (n) => fmtMulti(n).replace(/\.00$/, ''),
    money: betInlineMoney,
    payoutSeparate: true
  });
}

/** Auszahlung in USD wie beim Einsatz: { text: '→ $80.00', kind: 'win' | 'zero' | 'open' } oder null. */
function betPayout(rec) {
  if (!rec || !window.BetIdParse?.formatBetPayout) return null;
  return window.BetIdParse.formatBetPayout(rec, { money: betInlineMoney });
}

function betPayoutFor(key) {
  return betPayout(state.betByKey[key]);
}

function betInfoFor(m) {
  if (!m?.betId || !window.BetIdParse?.betRegistryKey) return null;
  const key = window.BetIdParse.betRegistryKey(m.betId, m.chatSource === 'eu' ? 'eu' : 'com');
  if (!key) return null;
  const rec = state.betByKey[key];
  const pay = betPayout(rec);
  return { key, text: [betInlineText(rec), pay?.text].filter(Boolean).join(' ') };
}

function betInfoText(key) {
  return betInlineText(state.betByKey[key]);
}

/** Auszahlungs-Teil im Chip setzen oder entfernen. */
function patchChipPayout(chip) {
  const pay = chip.classList.contains('resolved') ? betPayoutFor(chip.dataset.betKey) : null;
  let el = chip.querySelector('.chat-bet-pay');
  if (!pay) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement('span');
    chip.appendChild(el);
  }
  const cls = `chat-bet-pay is-${pay.kind}`;
  if (el.className !== cls) el.className = cls;
  if (el.textContent !== pay.text) el.textContent = pay.text;
}

/** Weitere Wetten einer Nachricht: erst beim Aufklappen nachschlagen (einmal pro Wette). */
const betLookupRequested = new Set();
function requestBetLookup(chip, username) {
  const key = chip?.dataset?.betKey;
  const betId = chip?.dataset?.betCopy;
  if (!key || !betId || state.betByKey[key] || betLookupRequested.has(key) || !modHub?.trackBet) return;
  betLookupRequested.add(key);
  modHub
    .trackBet({ betId, username: username || '', site: key.startsWith('eu|') ? 'eu' : 'com' })
    .then((res) => {
      if (res?.record) upsertBetRecord(res.record);
      else if (!res?.ok && !res?.pending) betLookupRequested.delete(key);
    })
    .catch(() => betLookupRequested.delete(key));
}

function toggleBetExtras(btn) {
  const line = btn.closest('.chat-line, .akte-chat-line');
  const box = line?.querySelector('.chat-bet-extras');
  if (!box) return;
  const open = box.classList.toggle('hidden') === false;
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  btn.textContent = btn.textContent.replace(/[▾▴]/, open ? '▴' : '▾');
  if (open) box.querySelectorAll('.chat-bet-chip').forEach((c) => requestBetLookup(c, box.dataset.betUser));
}

/** Bereits gerenderte Chat-Zeilen nachziehen (Lookup kommt erst nach der Nachricht). */
function patchChatBetInfo(key) {
  const k = key ? `[data-bet-key="${CSS.escape(key)}"]` : '';
  document.querySelectorAll(`.chat-bet-info${k}`).forEach((el) => {
    const text = betInfoText(el.dataset.betKey);
    if (el.textContent !== text) el.textContent = text;
  });
  document.querySelectorAll(`.chat-bet-chip${k}`).forEach((el) => {
    if (el.dataset.copied) return;
    const info = betInfoText(el.dataset.betKey);
    const text = info || el.dataset.betRaw || el.dataset.betCopy || '';
    const target = chatBetChipTextEl(el);
    if (target.textContent !== text) target.textContent = text;
    el.classList.toggle('resolved', !!info);
    patchChipPayout(el);
  });
}

/** Text-Teil des Chips (die Kennzeichnung BET/SPORT davor bleibt stehen). */
function chatBetChipTextEl(chip) {
  return chip.querySelector('.chat-bet-text') || chip;
}

/** Klick auf den Wett-Chip im Chat kopiert die echte ID (casino:… / sport:…). */
function wireChatBetChips() {
  document.addEventListener('click', (e) => {
    const more = e.target.closest?.('.chat-bet-more');
    if (more) {
      e.stopPropagation();
      toggleBetExtras(more);
      return;
    }
    const chip = e.target.closest?.('.chat-bet-chip');
    if (!chip) return;
    e.stopPropagation();
    const id = chip.dataset.betCopy || '';
    if (!id || !navigator.clipboard?.writeText) return;
    navigator.clipboard
      .writeText(id)
      .then(() => {
        const target = chatBetChipTextEl(chip);
        const prev = target.textContent;
        chip.dataset.copied = '1';
        chip.classList.add('copied');
        target.textContent = 'kopiert ✓';
        setTimeout(() => {
          delete chip.dataset.copied;
          chip.classList.remove('copied');
          target.textContent = betInfoText(chip.dataset.betKey) || prev;
        }, 900);
      })
      .catch(() => {});
  });
}

function upsertBetRecord(record) {
  if (!record?.key) return;
  const idx = state.bets.findIndex((b) => b.key === record.key);
  if (idx >= 0) state.bets[idx] = record;
  else state.bets.unshift(record);
  state.betByKey[record.key] = record;
  renderBetsTable();
  patchChatBetInfo(record.key);
  ensureConvRates().then(() => {
    renderBetsTable();
    patchChatBetInfo(record.key);
  });
}

function setBetsList(bets) {
  state.bets = Array.isArray(bets) ? [...bets] : [];
  state.betByKey = {};
  for (const b of state.bets) {
    if (b?.key) state.betByKey[b.key] = b;
  }
  renderBetsTable();
  patchChatBetInfo();
  ensureConvRates().then(() => {
    renderBetsTable();
    patchChatBetInfo();
  });
}

function renderBetsTable() {
  const body = $('betsTableBody');
  const status = $('betsStatus');
  if (!body) return;
  const total = state.bets.length;
  const rows = getFilteredSortedBets();
  updateBetsSortHeaders();
  const hasRates = state.convRates && Object.keys(state.convRates).length > 0;
  if (status) {
    const usdHint = hasRates ? ' · USD via Stake-Kurse' : state.loggedIn ? ' · USD-Kurse laden…' : ' · Login für USD-Umrechnung';
    status.textContent = total
      ? `${rows.length} / ${total} Wetten — Klick auf ID = kopieren · Doppelklick = Bet-Panel${usdHint}`
      : `Erkannte Bet-IDs werden in Datengrube/ gespeichert.${usdHint}`;
  }
  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="8" class="hint">${
      total ? 'Keine Treffer für Filter.' : 'Noch keine Wetten — Bet-IDs erscheinen automatisch im Chat.'
    }</td></tr>`;
    return;
  }
  body.innerHTML = rows
    .map((b) => {
      const ts = new Date(b.lastSeenAt || b.firstSeenAt).toLocaleString('de-DE', {
        dateStyle: 'short',
        timeStyle: 'short'
      });
      const sel = b.key === state.selectedBetKey ? ' bets-row-selected' : '';
      const sport = isSportBet(b);
      const open = sport && /pending|active|open/i.test(String(b.status || ''));
      const st = !b.lookupOk
        ? `<span class="bet-fail" title="${esc(b.lookupError || '')}">Fehler</span>`
        : open
          ? '<span class="bet-open" title="Sportwette noch nicht entschieden">offen</span>'
          : '<span class="bet-ok">OK</span>';
      const gameName = sport ? b.game || 'Sportwette' : window.BetIdParse?.prettyGameName?.(b.game) || b.game;
      const kindTag = `<span class="bets-kind${sport ? ' is-sport' : ''}">${sport ? 'SPORT' : 'BET'}</span>`;
      const amt = fmtMoney(b.amount, b.currency);
      const pay = fmtMoney(b.payout, b.currency);
      const multi = b.multiplier > 0 ? `${fmtMulti(b.multiplier)}x` : '—';
      const userCell = formatBetPosterCell(b);
      const seen = b.seenCount > 1 ? ` <span class="bet-seen">×${b.seenCount}</span>` : '';
      return `<tr class="bets-row${sel}" data-key="${esc(b.key)}" title="${esc(b.message || '')}">
        <td>${esc(ts)}</td>
        <td>${userCell}${seen}</td>
        <td><code class="bet-id-copy" title="Klick = ID kopieren">${esc(b.betId)}</code></td>
        <td class="bets-game">${kindTag}${esc(gameName || '—')}</td>
        <td>${esc(multi)}</td>
        <td>${amt}</td>
        <td>${pay}</td>
        <td>${st}</td>
      </tr>`;
    })
    .join('');
}

function wireBets() {
  const onFilterChange = () => renderBetsTable();
  [
    'betsFilterUser',
    'betsFilterGame',
    'betsFilterDateFrom',
    'betsFilterDateTo',
    'betsFilterMinMulti',
    'betsFilterMaxMulti',
    'betsFilterKind'
  ].forEach((id) => {
    $(id)?.addEventListener('input', onFilterChange);
    $(id)?.addEventListener('change', onFilterChange);
  });

  $('btnBetsResetFilters')?.addEventListener('click', () => {
    state.betsView.filterUser = '';
    state.betsView.filterGame = '';
    state.betsView.filterDateFrom = '';
    state.betsView.filterDateTo = '';
    state.betsView.filterMinMulti = '';
    state.betsView.filterMaxMulti = '';
    state.betsView.filterKind = '';
    syncBetsFiltersToUi();
    renderBetsTable();
  });

  document.querySelectorAll('#betsTable .bets-sort').forEach((th) => {
    th.addEventListener('click', () => {
      const col = th.getAttribute('data-sort');
      if (!col) return;
      if (state.betsView.sortCol === col) {
        state.betsView.sortDir = state.betsView.sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        state.betsView.sortCol = col;
        state.betsView.sortDir = col === 'user' || col === 'game' ? 'asc' : 'desc';
      }
      renderBetsTable();
    });
  });

  $('btnBetsReload')?.addEventListener('click', async () => {
    await ensureConvRates(true);
    const res = await modHub.loadBets({ site: getActiveSite() });
    if (res.ok) setBetsList(res.bets);
    else renderBetsTable();
  });

  $('btnBetsClear')?.addEventListener('click', async () => {
    const site = getActiveSite();
    await modHub.clearBets({ site });
    state.bets = state.bets.filter((b) => (b.site || 'com') !== site);
    state.betByKey = {};
    for (const b of state.bets) {
      if (b.key) state.betByKey[b.key] = b;
    }
    state.selectedBetKey = null;
    renderBetsTable();
  });

  $('btnBetsRefresh')?.addEventListener('click', async () => {
    const b = state.betByKey[state.selectedBetKey];
    if (!b?.betId) {
      if ($('betsStatus')) $('betsStatus').textContent = 'Zuerst eine Zeile anklicken, dann Lookup neu.';
      return;
    }
    if ($('betsStatus')) $('betsStatus').textContent = 'Lookup läuft…';
    await modHub.refreshBet(b.betId);
  });

  $('betsTableBody')?.addEventListener('click', (e) => {
    const code = e.target.closest('.bet-id-copy');
    const row = e.target.closest('.bets-row');
    if (!row) return;
    const b = state.betByKey[row.getAttribute('data-key')];
    if (code && b?.betId) {
      copyBetId(b.betId, $('betsStatus'));
      return;
    }
    state.selectedBetKey = row.getAttribute('data-key');
    renderBetsTable();
  });

  $('betsTableBody')?.addEventListener('dblclick', (e) => {
    const row = e.target.closest('.bets-row');
    if (!row) return;
    const b = state.betByKey[row.getAttribute('data-key')];
    if (b?.betId) openBetLookup(b.betId);
  });
}

function showBetPanel(bet, betId) {
  const panel = $('betPanel');
  const body = $('betPanelBody');
  if (!panel || !body) return;
  const usdAmt = toUsd(bet.amount, bet.currency);
  const usdPay = toUsd(bet.payout, bet.currency);
  const at = bet.updatedAt || bet.createdAt;
  const time = at ? new Date(at).toLocaleString() : '—';
  body.innerHTML = `
    <dl>
      <dt>User</dt><dd>${esc(bet.user || '—')}</dd>
      <dt>Zeit</dt><dd>${esc(time)}</dd>
      <dt>Multiplikator</dt><dd>${bet.multiplier ? fmtMulti(bet.multiplier) + 'x' : '—'}</dd>
      <dt>Einsatz</dt><dd>${fmtCrypto(bet.amount, bet.currency)} ${usdAmt != null ? `(${fmtUsd(usdAmt)})` : ''}</dd>
      <dt>Auszahlung</dt><dd>${fmtCrypto(bet.payout, bet.currency)} ${usdPay != null ? `(${fmtUsd(usdPay)})` : ''}</dd>
      <dt>Spiel</dt><dd>${esc(bet.game || '—')}</dd>
      <dt>Bet ID</dt><dd><code>${esc(betId)}</code></dd>
    </dl>`;
  panel.classList.remove('hidden');
}

async function openBetLookup(betId) {
  if (!betId) return;
  $('betPanelBody').innerHTML = '<p class="hint">Lade…</p>';
  $('betPanel').classList.remove('hidden');
  const res = await modHub.betLookup(betId);
  if (!res.ok || !res.data) {
    $('betPanelBody').textContent = `Fehler: ${res.error || 'nicht gefunden'}`;
    return;
  }
  showBetPanel(res.data, betId);
}

function closePolicyMuteModal() {
  $('mutePolicyModal')?.classList.add('hidden');
  state.policyPending = null;
  switchModTab('mute');
}

function switchModTab(tabId) {
  document.querySelectorAll('.stake-mod-tab').forEach((btn) => {
    const active = btn.dataset.modTab === tabId && !btn.disabled;
    btn.classList.toggle('active', active);
  });
  document.querySelectorAll('.stake-mod-panel').forEach((panel) => {
    const active = panel.dataset.modPanel === tabId;
    panel.classList.toggle('active', active);
    panel.hidden = !active;
  });
}

function renderPolicyMuteHistory(list) {
  const el = $('policyMuteHistory');
  if (!el) return;
  const fmt = window.HistoryFormat?.formatStakeMuteHistoryTable;
  el.innerHTML = fmt ? fmt(list) : '<p class="stake-mod-hist-empty">—</p>';
}

function initPolicyModal() {
  $('policyViolations').innerHTML = (Policy.VIOLATIONS || [])
    .map((v) => {
      const color = Policy.POLICY_CATEGORIES[v.categoryId]?.color;
      return `<label${color ? ` style="border-color:${color}"` : ''}><input type="checkbox" value="${v.id}" />${esc(v.label)}</label>`;
    })
    .join('');
  $('policyDuration').innerHTML = (Policy.DURATION_OPTIONS || C.MUTE_PERIODS || [])
    .map((d) => `<option value="${d}">${d}</option>`)
    .join('');
}

function selectedPolicyViolations() {
  return Array.from($('policyViolations').querySelectorAll('input:checked')).map((el) => el.value);
}

function detectPolicyViolations() {
  const detected = Policy.detectedReasonToViolations($('policyReason').value);
  for (const el of $('policyViolations').querySelectorAll('input')) el.checked = detected.includes(el.value);
  updatePolicySuggestion();
}

function updatePolicyNotes() {
  const message = Policy.buildMuteMessage($('policyMuteMsg').value, selectedPolicyViolations());
  $('policyNotesPreview').textContent = message ? `Wird gespeichert: ${message}` : '';
  updatePolicyApplyState();
}

function updatePolicyApplyState() {
  const ids = selectedPolicyViolations();
  const message = Policy.buildMuteMessage($('policyMuteMsg').value, ids);
  $('btnPolicyApply').disabled = !state.policyPending || !$('policyDuration').value || !message ||
    (ids.includes('chat_bot') && !$('policyBotConfirmed').checked);
}

function updatePolicySuggestion() {
  const ids = selectedPolicyViolations();
  const result = Policy.getMuteSuggestion(state.muteHistoryCache, Policy.categoriesForViolations(ids));
  const botSelected = ids.includes('chat_bot');
  $('policyBotLabel').classList.toggle('hidden', !botSelected);
  if (!botSelected) $('policyBotConfirmed').checked = false;
  $('policySuggestion').textContent = !state.muteHistoryAvailable
    ? 'Mute-Historie nicht verfügbar. Dauer manuell prüfen und auswählen.'
    : result.minutes != null ? `Vorschlag: ${Policy.minutesToLabel(result.minutes)} · längste zutreffende Dauer`
      : 'Verstöße anhaken oder Dauer manuell auswählen.';
  const reviewHistory = state.muteHistoryAvailable && result.unclassifiedCount > 0;
  $('policySuggestion').classList.toggle('policy-review-warning', reviewHistory);
  if (reviewHistory) {
    $('policySuggestion').textContent += ` · ${result.unclassifiedCount} alte Mutes ohne eindeutige Kategorie: Historie prüfen. Der Vorschlag berücksichtigt nur zugeordnete Gründe.`;
  }
  $('policyBreakdown').innerHTML = state.muteHistoryAvailable ? result.suggestions.map((s) => {
    const category = Policy.POLICY_CATEGORIES[s.categoryId];
    return `<p${category.color ? ` style="border-color:${category.color}"` : ''}>${esc(category.label)}: <strong>${esc(Policy.minutesToLabel(s.minutes))}</strong> · ${s.strikes} frühere Mutes</p>`;
  }).join('') : '';
  $('policyDuration').value = state.muteHistoryAvailable ? Policy.minutesToDurationString(result.minutes) || '' : '';
  updatePolicyNotes();
}

async function openFlaggedChatHistory(item) {
  await openIndexChatHistory(item);
}

function scrollChatHistoryHighlight() {
  const el = $('policyChatHistory');
  if (!el) return;
  const row = el.querySelector('.hist-row-highlight');
  if (!row) return;
  row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  row.style.outline = '2px solid #ffb347';
  setTimeout(() => {
    row.style.outline = '';
  }, 2500);
}

/** Mod-Modal → „Beweise“: beim Mute automatisch gesicherte Nachrichten (ab v0.4.105). */
async function loadEvidenceTab() {
  await window.MuteEvidence?.load({
    username: state.validatedUser,
    site: getActiveSite(),
    el: $('evidenceBody'),
    metaEl: $('evidenceMeta')
  });
}

async function loadPolicyChatTab(loadMore = false) {
  const el = $('policyChatHistory');
  const meta = $('policyChatHistoryMeta');
  const moreBtn = $('btnChatHistoryMore');
  if (!el || !state.validatedUser) return;

  if (!loadMore) state.chatHistoryLimit = 200;
  else state.chatHistoryLimit = Math.min(500, (state.chatHistoryLimit || 200) + 200);

  el.innerHTML = '<p class="hist-empty">Lade Chat-Historie…</p>';
  if (meta) meta.textContent = 'Lade…';
  if (moreBtn) moreBtn.disabled = true;

  const res = await modHub.chatHistory(state.validatedUser, {
    maxItems: state.chatHistoryLimit,
    site: getActiveSite()
  });
  if (!res.ok) {
    el.innerHTML = `<p class="hist-empty">Fehler: ${esc(res.error)}</p>`;
    if (meta) meta.textContent = 'Fehler';
    if (moreBtn) moreBtn.disabled = false;
    return;
  }

  const items = res.data?.user?.chatHistory || [];
  const highlightText = state.chatHistoryHighlight || '';
  el.innerHTML =
    window.HistoryFormat?.formatChatHistory(res.data, { highlightText }) || '<p class="hist-empty">—</p>';
  if (highlightText) {
    requestAnimationFrame(() => scrollChatHistoryHighlight());
    state.chatHistoryHighlight = '';
  }
  if (meta) {
    meta.textContent =
      items.length >= state.chatHistoryLimit
        ? `${items.length} Nachrichten (API, Limit ${state.chatHistoryLimit})`
        : `${items.length} Nachrichten (API, alles geladen)`;
  }
  if (moreBtn) {
    const canMore = items.length >= state.chatHistoryLimit && state.chatHistoryLimit < 500;
    moreBtn.classList.toggle('hidden', !canMore);
    moreBtn.disabled = false;
  }
}

async function loadPolicyTipsTab() {
  const el = $('policyTipHistory');
  if (!el || !state.validatedUser) return;
  el.innerHTML = '<p class="hist-empty">Lade Spenden-Historie…</p>';
  const res = await modHub.tipHistory(state.validatedUser, { site: getActiveSite() });
  if (!res.ok) {
    el.innerHTML = `<p class="hist-empty">Fehler: ${esc(res.error)}</p>`;
    return;
  }
  el.innerHTML = window.HistoryFormat?.formatTipHistory(res.data) || '<p class="hist-empty">—</p>';
}

async function openModAction(initialTab = 'mute') {
  if (!state.validatedUserId) return;
  const pending = { userId: state.validatedUserId, username: state.validatedUser, site: getActiveSite() };
  state.policyPending = pending;
  state.muteHistoryCache = [];
  state.muteHistoryAvailable = false;
  $('policyBotConfirmed').checked = false;
  const v2 = isVeri2(state.validatedUser) ? ' ★' : '';
  $('policyUserName').textContent = `${state.validatedUser}${v2}`;
  $('policyUserHash').textContent = 'Hashed IP: —';
  $('policyUserLastRain').textContent = 'Letzter Rain-Empfang: Lade…';
  $('policyReason').value = '';
  $('policyMuteMsg').value = '';
  detectPolicyViolations();
  renderPolicyMuteHistory([]);
  switchModTab(initialTab);
  $('mutePolicyModal').classList.remove('hidden');
  $('policySuggestion').textContent = 'Lade Mute-Historie…';
  let hist;
  try {
    hist = await modHub.muteHistory(pending.username, { site: pending.site });
  } catch (e) {
    hist = { ok: false, error: e.message };
  }
  if (state.policyPending !== pending) return;
  const user = hist.ok ? hist.data?.user : null;
  $('policyUserLastRain').textContent = `Letzter Rain-Empfang: ${window.HistoryFormat.formatLastRain(user?.community?.lastRain)}`;
  const hash = user?.hashedIp || state.validatedUserHashedIp || '';
  $('policyUserHash').textContent = hash ? `Hashed IP: ${hash}` : 'Hashed IP: —';
  if (user?.hashedIp) state.validatedUserHashedIp = user.hashedIp;
  state.muteHistoryCache = user?.community?.muteList || [];
  state.muteHistoryAvailable = Array.isArray(user?.community?.muteList);
  renderPolicyMuteHistory(state.muteHistoryCache);
  updatePolicySuggestion();
  switchModTab(initialTab);
  if (initialTab === 'chat') loadPolicyChatTab();
  else if (initialTab === 'tips') loadPolicyTipsTab();
  $('mutePolicyModal').classList.remove('hidden');
  if (initialTab === 'mute') $('policyMuteMsg')?.focus();
}

async function validateAndOpenModAction(username, initialTab = 'mute') {
  const name = stripAt(String(username || '').trim());
  if (!name) return false;
  document.querySelector('.tab[data-tab="hub"]')?.click();
  $('validateUsername').value = name;
  setValidateButtonState(false);
  $('validateStatus').textContent = 'Prüfe über Stake-API…';
  $('validateStatus').style.color = '';
  const res = await modHub.validateUser(name, { site: getActiveSite() });
  const u = res.data?.user;
  if (res.ok && u?.id) {
    const canonical = stripAt(u.name) || name;
    state.validatedUser = canonical;
    state.validatedUserId = u.id;
    state.validatedUserHashedIp = u.hashedIp || '';
    $('validateUsername').value = canonical;
    const v2 = isVeri2(canonical) ? ' ★ Veri2' : '';
    $('validateStatus').textContent = `OK: ${canonical}${v2}`;
    $('validateStatus').style.color = '#00e701';
    setValidateButtonState(true);
    setUserActionsEnabled(true);
    syncModMessageMentions(canonical);
    akteOnValidated(u);
    LiveChat.invalidateChatDom();
    renderChats({ forceFull: true });
    await openModAction(initialTab);
    return true;
  }
  state.validatedUser = '';
  state.validatedUserId = '';
  state.validatedUserHashedIp = '';
  $('validateStatus').textContent =
    res.error === 'user_not_found'
      ? `User „${name}“ nicht gefunden (API)`
      : `Fehler: ${res.error || 'Validate fehlgeschlagen'}`;
  $('validateStatus').style.color = '';
  setValidateButtonState(false);
  setUserActionsEnabled(false);
  return false;
}

window.openModAction = openModAction;
window.validateAndOpenModAction = validateAndOpenModAction;

async function openPolicyMute() {
  return openModAction('mute');
}

async function applyPolicyMute() {
  if (!state.policyPending || $('btnPolicyApply').disabled) return;
  const pending = state.policyPending;
  const expire = $('policyDuration').value;
  const violations = selectedPolicyViolations();
  const message = Policy.buildMuteMessage($('policyMuteMsg').value, violations);
  const chatText = Policy.buildMuteChatText(pending.username, violations, $('policyMuteMsg').value, C.RULE_POST_LINK);
  if (!message) {
    $('policySuggestion').textContent = 'Beschreibung (Mute-Grund) ist erforderlich.';
    $('policyMuteMsg')?.focus();
    return;
  }
  const btn = $('btnPolicyApply');
  if (btn) btn.disabled = true;
  try {
    const res = await modHub.muteUser({ userId: pending.userId, expire, message, site: pending.site });
    $('validateStatus').textContent = res.ok ? `Gemutet: ${pending.username}` : `Fehler: ${res.error}`;
    if (res.ok) {
      $('mutePeriod').value = expire;
      $('muteMessage').value = chatText;
      $('cbMuteBlueprints').value = '';
      if (state.policyPending === pending) closePolicyMuteModal();
      await refreshMutedWarnedSets();
      window.dispatchEvent(new CustomEvent('modhub:user-muted', { detail: { username: pending.username, site: pending.site } }));
    } else {
      $('policySuggestion').textContent = `Fehler: ${res.error}`;
    }
  } catch (e) {
    $('policySuggestion').textContent = `Fehler: ${e.message}`;
  } finally {
    updatePolicyApplyState();
  }
}

async function processBetForRh(line) {
  const site = line.chatSource === 'eu' ? 'eu' : 'com';
  const activeSessions = getActiveRhSessions(site);
  if (!activeSessions.length || !line.betId) return;
  if (isOwnModChatUser(line.username)) return;

  const cacheKey = line.betId.replace(/\./g, '');

  let game = '';
  let multiplier = line.multiplier || 0;
  let amount = null;
  let betHidden = false;
  const cached = state.betCache[cacheKey];
  if (cached) {
    game = cached.game;
    multiplier = normMulti(cached.multiplier);
    amount = cached.amount;
    betHidden = !!cached.hidden;
  } else {
    const res = await modHub.betLookup(line.betId);
    if (res.ok && res.data) {
      game = res.data.game || '';
      multiplier = normMulti(Number(res.data.multiplier) || multiplier);
      amount = res.data.amount != null ? Number(res.data.amount) : null;
      betHidden = !!res.data.hidden;
      rememberBetCache(cacheKey, { game, multiplier, amount, hidden: betHidden });
    }
  }

  if (!game) return;

  const casinoId = normalizeRhCasinoTag(line.betId);
  let anyHit = false;

  for (const session of activeSessions) {
    if (!gameMatches(game, session.game)) continue;
    const highestMode = session.mode === 'highestMulti';
    if (!highestMode && multiplier < session.minMulti) continue;
    if (highestMode && multiplier <= 0) continue;

    const hidden = betHidden;
    const bet = { username: line.username, betId: line.betId, game, multiplier, amount, hidden, casinoId, ts: line.ts };
    const dup = session.bets.some((x) => x.betId === bet.betId && x.username === bet.username);
    if (dup || isRhBetRemoved(session, bet)) continue;

    session.bets.push(bet);
    anyHit = true;
    if (!highestMode) stopRhAutopostOnHit(session, `${session.game} RH — Treffer @${line.username}`);

    const logLine = `${new Date().toLocaleString()} | ${session.game} RH | ${hidden ? '[versteckt] ' : ''}${fmtMulti(multiplier)}x | ${game} | ${casinoId} | @${line.username}`;
    await modHub.appendLog(logLine, { site: session.site || getActiveSite() });

    if (session.id === state.rhActiveId) renderRhBets();
  }

  if (anyHit) {
    line.rhHit = true;
    state.hitKeys.add(`${line.username}|${line.ts}`);
    renderRhSessionsList();
    if (getSelectedRhSession()) refreshRhStatusLine();
    if (betHidden) syncRhHiddenPollTimer();
    LiveChat.invalidateChatDom();
    renderChats({ forceFull: true });
  }
}

const rhBetQueue = [];
let rhBetDraining = false;

function enqueueRhBet(line) {
  if (!line?.betId) return;
  rhBetQueue.push(line);
  drainRhBetQueue();
}

async function drainRhBetQueue() {
  if (rhBetDraining) return;
  rhBetDraining = true;
  try {
    while (rhBetQueue.length) {
      const line = rhBetQueue.shift();
      await processBetForRh(line);
    }
  } finally {
    rhBetDraining = false;
  }
}

/* Rang und Konto-Alter je User aus dem Live-Chat (seit App-Start), für Verdacht-Tabellen und Akte */
const USER_META_MAX = 20000;
const userMeta = new Map();

function rememberUserMeta(name, flags, createdAt) {
  const key = String(stripAt(name || '')).toLowerCase();
  if (!key) return;
  const prev = userMeta.get(key);
  const created = createdAt ? (typeof createdAt === 'number' ? createdAt : Date.parse(createdAt)) : NaN;
  if (!prev && !Array.isArray(flags) && !Number.isFinite(created)) return; // nichts bekannt → „–“ statt „kein Rang“
  const entry = {
    flags: Array.isArray(flags) ? flags : prev?.flags || [],
    createdAt: Number.isFinite(created) ? created : prev?.createdAt ?? null
  };
  if (prev) userMeta.delete(key);
  userMeta.set(key, entry);
  if (userMeta.size > USER_META_MAX) userMeta.delete(userMeta.keys().next().value);
}

// Letzte Live-Nachricht je User und Site („com|name“), für „Letzte Msg“ in den Verdacht-Tabellen
const lastMsgSeen = new Map();
const LAST_MSG_MAX = 5000;
function noteLastMessage(name, ts, site) {
  const key = String(stripAt(name || '')).toLowerCase();
  if (!key || !Number.isFinite(ts)) return;
  const k = `${site === 'eu' ? 'eu' : 'com'}|${key}`;
  if ((lastMsgSeen.get(k) || 0) >= ts) return;
  lastMsgSeen.delete(k);
  lastMsgSeen.set(k, ts);
  if (lastMsgSeen.size > LAST_MSG_MAX) lastMsgSeen.delete(lastMsgSeen.keys().next().value);
}

const rainRecv = new Map();
function noteRainRecipients(names) {
  for (const n of names || []) {
    const key = String(stripAt(n || '')).toLowerCase();
    if (!key) continue;
    rainRecv.set(key, (rainRecv.get(key) || 0) + 1);
  }
  if (rainRecv.size > USER_META_MAX) rainRecv.delete(rainRecv.keys().next().value);
}

window.ModHubUserMeta = {
  lastMessageAt(name, site) {
    const key = String(stripAt(name || '')).toLowerCase();
    return lastMsgSeen.get(`${site === 'eu' ? 'eu' : 'com'}|${key}`) ?? null;
  },
  rainCount(name) {
    const key = String(stripAt(name || '')).toLowerCase();
    if (rainRecv.has(key)) return rainRecv.get(key);
    return userMeta.has(key) ? 0 : null;
  },
  get(name) {
    return userMeta.get(String(stripAt(name || '')).toLowerCase()) || null;
  },
  isRanked(name) {
    const m = this.get(name);
    if (!m) return null;
    const f = window.RankBadges?.pickPrimaryFlag?.(m.flags);
    return !!(typeof f === 'string' ? f : f?.flag);
  },
  rankHtml(name) {
    const m = this.get(name);
    if (!m) return '–';
    if (!this.isRanked(name)) return '<span class="case-norank">kein</span>';
    return window.RankBadges?.formatFlagsHtml?.(m.flags, esc) || '–';
  },
  age(name) {
    const m = this.get(name);
    return m?.createdAt ? akteAge(m.createdAt) || '–' : '–';
  },
  /** 'all' | 'none' (bekannt, ohne Rang) | 'ranked' (mit Rang) */
  matchesRankFilter(name, filter) {
    if (!filter || filter === 'all') return true;
    const ranked = this.isRanked(name);
    if (ranked == null) return false;
    return filter === 'ranked' ? ranked : !ranked;
  }
};

function ingestLiveMessageSync(m, { receivedAt, chatSource } = {}) {
  const line = parseChatLine(m.username, m.message, m.kind, m.timestamp);
  line.receivedAt = receivedAt ?? Date.now();
  if (chatSource) line.chatSource = chatSource;
  if (m.rain && typeof m.rain === 'object') line.rain = m.rain;
  if (Array.isArray(m.flags) && m.flags.length) line.flags = m.flags;
  if (Array.isArray(m.roles) && m.roles.length) line.roles = m.roles;
  else if (isOwnModChatUser(line.username)) line.roles = ['moderator'];
  if (m.messageId) line.messageId = String(m.messageId);
  if (m.replyChatMessageId) line.replyChatMessageId = String(m.replyChatMessageId);
  resolveChatReply(line);
  rememberChatMessageById(line);
  rememberUserMeta(line.username, m.flags, m.userCreatedAt);
  if (line.kind !== 'system') {
    const t = typeof m.timestamp === 'number' ? m.timestamp : Date.parse(m.timestamp);
    noteLastMessage(line.username, Number.isFinite(t) ? t : line.receivedAt, chatSource);
  }
  line.modMention = isTaggedForMod(line);
  pushChatLine(line);

  if (line.modMention) {
    state.tagged.unshift(buildTaggedIndexEntry(line));
    if (state.tagged.length > 50) state.tagged.length = 50;
    if (!isOwnModChatUser(line.username)) {
      playMentionNotifySound();
    }
  }

  if (line.kind === 'rain') {
    const rainEntry = buildRainIndexEntry(m, line);
    noteRainRecipients(rainEntry.recipients);
    state.rains.unshift(rainEntry);
    if (state.rains.length > 50) state.rains.length = 50;
  }

  if (line.username && isWatchedUser(line.username, line.chatSource)) {
    line.watched = true;
    state.watchIndex.unshift(buildWatchIndexEntry(line));
    if (state.watchIndex.length > WATCH_INDEX_MAX) state.watchIndex.length = WATCH_INDEX_MAX;
  }

  const flag = scoreIncomingFlag(line);
  if (flag) {
    state.flagged.unshift(buildFlaggedIndexEntry(line, flag));
    if (state.flagged.length > 50) state.flagged.length = 50;
  }

  processRhTriviaHit(line);
  return line;
}

function processLiveMessageBatch(messages, { baseTs, source } = {}) {
  const ts0 = baseTs ?? Date.now();
  const chatSource = source === 'ws-eu' ? 'eu' : '';
  for (let i = 0; i < messages.length; i++) {
    const line = ingestLiveMessageSync(messages[i], { receivedAt: ts0 + i, chatSource });
    if (line.betId) enqueueRhBet(line);
  }
  // Mehrere Batches pro Frame zusammenfassen statt jedes Mal sofort zu rendern.
  LiveChat.scheduleRender(renderHubIndexes);
}

function wireTabs() {
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
      document.querySelectorAll('.panel-view').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      $(`panel-${btn.dataset.tab}`).classList.add('active');
      if (btn.dataset.tab === 'hub' || btn.dataset.tab === 'rh') {
        // Chat-Box im versteckten Tab wurde nicht mitgerendert — jetzt nachholen.
        renderChats();
      }
      if (btn.dataset.tab === 'wetten') {
        ensureConvRates().then(() => renderBetsTable());
      }
      if (btn.dataset.tab === 'analyse') {
        window.AnalysePanel?.onTabShow?.();
      }
      if (btn.dataset.tab === 'bots') {
        window.BotSuspectsPanel?.onTabShow?.();
      }
      if (btn.dataset.tab === 'automute') {
        window.AutomutePanel?.onTabShow?.();
      }
      if (btn.dataset.tab === 'watchlist') {
        renderWatchlistPanel();
      }
    });
  });
}

/**
 * Seitenleiste (Redesign): wählt eine Gruppe; die alten `.tab`-Knöpfe bleiben die
 * eigentliche Umschaltung (andere Module klicken sie per `.tab[data-tab=…]`).
 */
function wireSideNav() {
  const nav = $('sideNav');
  if (!nav) return;
  // Zuletzt offener Unterbereich pro Gruppe (Knopf-Element: echte Tabs und Zusatz-Pillen)
  const lastTabByGroup = {};
  // true, solange eine Zusatz-Pille (Trivia, Spam/LQ …) den zugehörigen echten Tab klickt
  let extraClick = false;
  const tabs = () => Array.from(document.querySelectorAll('.tabs .tab[data-group]'));

  /** Zusatz-Pille: echten Tab öffnen, dann die Pille statt des Tabs markieren. */
  const openViaExtra = (pill, tabId) => {
    extraClick = true;
    try {
      document.querySelector(`.tabs .tab[data-tab="${tabId}"]`)?.click();
    } finally {
      extraClick = false;
    }
    document.querySelectorAll('.tabs .tab, .tabs .tab-extra').forEach((b) => b.classList.remove('active'));
    pill.classList.add('active');
    lastTabByGroup[pill.dataset.group] = pill;
  };

  const setGroup = (group) => {
    if (!group) return;
    document.body.dataset.navGroup = group;
    nav.querySelectorAll('.side-nav-item').forEach((item) => {
      const on = item.dataset.nav === group;
      item.classList.toggle('active', on);
      if (on) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });
  };

  tabs().forEach((btn) => {
    btn.addEventListener('click', () => {
      const group = btn.dataset.group;
      setGroup(group);
      if (extraClick) return;
      lastTabByGroup[group] = btn;
      document.querySelectorAll('.tabs .tab-extra').forEach((b) => b.classList.remove('active'));
      // „Auswertung“ direkt angeklickt (oder von anderem Code geöffnet): Friendlist zeigen
      if (btn.dataset.tab === 'analyse') window.AnalysePanel?.showCase?.('friendlist');
    });
  });

  nav.querySelectorAll('.side-nav-item').forEach((item) => {
    item.addEventListener('click', () => {
      const group = item.dataset.nav;
      const remembered = lastTabByGroup[group];
      const target =
        (remembered && document.contains(remembered) && remembered) ||
        document.querySelector(`.tabs .tab[data-group="${group}"]`);
      if (target) target.click();
      else setGroup(group);
    });
  });

  // Verdacht: Spam/LQ, Bettler, Toxic, Weitere zeigen die Analyse in dieser Kategorie
  document.querySelectorAll('.tabs .case-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      openViaExtra(pill, 'analyse');
      window.AnalysePanel?.showCase?.(pill.dataset.case);
    });
  });

  // Trivia ist seit Redesign Schritt 2 ein eigener Tab (data-tab="trivia"), kein Sprung mehr nötig.

  // Zähler „Verdacht“ = Bot-Verdacht-Zähler
  const botCount = $('tabBotCount');
  const navCount = $('sideNavCasesCount');
  if (botCount && navCount) {
    const sync = () => {
      navCount.textContent = botCount.textContent;
      navCount.classList.toggle('hidden', botCount.classList.contains('hidden'));
    };
    new MutationObserver(sync).observe(botCount, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class']
    });
    sync();
  }

  const active = document.querySelector('.tabs .tab.active[data-group]');
  setGroup(active?.dataset.group || 'live');
}

/** Kopfzeilen-Chip „Automute an · N Regeln“. */
async function refreshHeaderAutomuteChip() {
  const chip = $('hdrAutomuteChip');
  if (!chip) return;
  let rules = null;
  let dryRun = false;
  try {
    const res = await modHub.automuteStatus?.();
    if (res?.ok) {
      rules = res.rules;
      dryRun = !!res.dryRun;
    }
  } catch (_) {
    /* Status bleibt unbekannt */
  }
  const box = $('automuteTabEnabled');
  const on = box ? box.checked !== false : state.settings?.automuteEnabled !== false;
  let text = on ? 'Automute an' : 'Automute aus';
  if (rules != null) text += ` · ${rules} ${rules === 1 ? 'Regel' : 'Regeln'}`;
  if (on && dryRun) text += ' · Dry-Run';
  chip.textContent = text;
  chip.classList.toggle('badge-on', on && !dryRun);
}

function wireHeaderChips() {
  const chip = $('hdrAutomuteChip');
  if (chip) {
    chip.style.cursor = 'pointer';
    chip.addEventListener('click', () => document.querySelector('.tabs .tab[data-tab="automute"]')?.click());
  }
  $('automuteTabEnabled')?.addEventListener('change', () => setTimeout(refreshHeaderAutomuteChip, 300));
  $('hdrUpdateChip')?.addEventListener('click', () => $('btnUpdateRestart')?.click());
  refreshHeaderAutomuteChip();
  setInterval(refreshHeaderAutomuteChip, 60 * 1000);
}

function renderHeaderUpdateChip(p) {
  const chip = $('hdrUpdateChip');
  if (!chip) return;
  const st = p?.state;
  if (st === 'ready') {
    chip.textContent = 'Update bereit · neu starten';
    chip.disabled = false;
    chip.classList.remove('hidden');
  } else if (st === 'downloading') {
    chip.textContent = `Update lädt ${Math.round(p.percent ?? 0)} %`;
    chip.disabled = true;
    chip.classList.remove('hidden');
  } else {
    chip.classList.add('hidden');
  }
}

/* ───────────── Redesign Schritt 2: Radar (eine Liste) + User-Akte ───────────── */

const RADAR_KINDS = {
  flagged: { label: 'Auffällig', clear: 'btnClearFlagged' },
  tag: { label: '@ Getaggt', clear: 'btnClearTagged' },
  watch: { label: 'Watch', clear: 'btnClearWatch' },
  rain: { label: 'Rain', clear: 'btnClearRains' }
};

function radarActiveKind() {
  return document.querySelector('.radar-pill.active')?.dataset.radar || 'all';
}

function renderRadarAll(lists) {
  const el = $('radarAllIndex');
  if (!el) return;
  const merged = [];
  for (const [kind, items, onDbl] of lists) {
    for (const it of items) merged.push({ kind, it, onDbl });
  }
  merged.sort((a, b) => (Number(b.it.idx) || 0) - (Number(a.it.idx) || 0));
  const shown = merged.slice(0, 200);
  setIndexCount('radarAllCount', merged.length);
  if (!shown.length) {
    el.innerHTML = '<div class="hint index-empty">Noch nichts im Radar. Auffällige Nachrichten, @-Erwähnungen, Watch-User und Rains landen hier.</div>';
    return;
  }
  el.innerHTML = shown.map((m, i) => formatIndexItemHtml(m.it, i, RADAR_KINDS[m.kind]?.label || '', m.kind)).join('');
  wireIndexItems(el, (i) => shown[i], (m) => m?.onDbl?.(m.it));
  markNewIndexItems(el, shown.map((m) => `${m.kind}|${indexItemKey(m.it)}`));
}

const RADAR_HINT = {
  list: 'eine Liste statt vier Kästen · Doppelklick springt zur Stelle im Chat',
  columns: 'vier Spalten · Doppelklick springt zur Stelle im Chat · Name öffnet die Akte'
};

function radarView() {
  return $('radarCard')?.classList.contains('radar-columns') ? 'columns' : 'list';
}

/** Ansicht umschalten: Liste (Pillen) oder vier Spalten; gleiche Listen, nur anders angeordnet */
function applyRadarView(view) {
  const v = view === 'columns' ? 'columns' : 'list';
  const card = $('radarCard');
  if (!card) return v;
  card.classList.toggle('radar-columns', v === 'columns');
  card.querySelectorAll('.radar-view-btn').forEach((b) => {
    const on = b.dataset.radarView === v;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  if ($('radarHint')) $('radarHint').textContent = RADAR_HINT[v];
  const clear = $('btnRadarClear');
  if (clear) {
    clear.textContent = v === 'columns' ? 'Alle leeren' : 'Liste leeren';
    clear.title = v === 'columns' ? 'Alle vier Spalten leeren' : 'Angezeigte Liste leeren';
  }
  // in der Spaltenansicht sitzt „Watchlist verwalten“ als ⚙ im Kopf der Watch-Spalte
  $('btnOpenWatchlist')?.classList.toggle('hidden', v === 'columns' || radarActiveKind() !== 'watch');
  return v;
}

async function setRadarView(view) {
  const v = applyRadarView(view);
  if (state.settings?.radarView === v) return;
  try {
    state.settings = await modHub.saveSettings({ radarView: v });
  } catch {
    /* Ansicht gilt trotzdem für diese Sitzung */
  }
}

function setRadarKind(kind) {
  document.querySelectorAll('.radar-pill').forEach((p) => p.classList.toggle('active', p.dataset.radar === kind));
  document.querySelectorAll('.radar-list').forEach((l) => l.classList.toggle('active', l.dataset.radarList === kind));
  $('btnOpenWatchlist')?.classList.toggle('hidden', kind !== 'watch' || radarView() === 'columns');
}

function wireRadar() {
  document.querySelectorAll('.radar-pill').forEach((pill) => {
    pill.addEventListener('click', () => setRadarKind(pill.dataset.radar));
  });
  $('btnRadarClear')?.addEventListener('click', () => {
    const kind = radarView() === 'columns' ? 'all' : radarActiveKind();
    const ids = kind === 'all' ? Object.values(RADAR_KINDS).map((k) => k.clear) : [RADAR_KINDS[kind]?.clear];
    ids.filter(Boolean).forEach((id) => $(id)?.click());
  });
  document.querySelectorAll('.radar-col-clear[data-radar-clear]').forEach((btn) => {
    btn.addEventListener('click', () => $(RADAR_KINDS[btn.dataset.radarClear]?.clear)?.click());
  });
  document.querySelector('[data-radar-watchlist]')?.addEventListener('click', () => $('btnOpenWatchlist')?.click());
  document.querySelectorAll('.radar-view-btn').forEach((btn) => {
    btn.addEventListener('click', () => void setRadarView(btn.dataset.radarView));
  });
}

/* ── User-Akte ── */

const AKTE_POLICY_PILLS = [
  { violation: 'begging', label: 'Betteln' },
  { violation: 'spam', label: 'Spam / Caps' },
  { violation: 'low_quality', label: 'Low Quality' },
  { violation: 'racism_hate', label: 'Toxic / Hate' },
  { violation: 'other_casinos', label: 'Andere Casinos' },
  { violation: 'wrong_language', label: 'Falsche Sprache' },
  { violation: 'chat_bot', label: 'Chat Bot' }
];

const AKTE_HASH_CACHE_MS = 5 * 60 * 1000;

function akteDate(value, withTime = false) {
  if (!value) return '–';
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return '–';
  return d.toLocaleString('de-DE', withTime
    ? { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function akteAge(value) {
  if (!value) return '';
  const ms = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '';
  const days = Math.floor(ms / 86400000);
  if (days < 1) return 'heute erstellt';
  if (days < 60) return `${days} ${days === 1 ? 'Tag' : 'Tage'}`;
  const months = Math.floor(days / 30.44);
  if (months < 24) return `${months} Monate`;
  const years = Math.floor(days / 365.25);
  return `${years} Jahre`;
}

function aktePrimaryFlag(u) {
  const flags = Array.isArray(u?.flags) ? u.flags : [];
  const primary = window.RankBadges?.pickPrimaryFlag?.(flags);
  const name = typeof primary === 'string' ? primary : primary?.flag;
  if (!name) return null;
  const entry = flags.find((f) => (f?.flag || '') === name) || null;
  return { name, label: name.charAt(0).toUpperCase() + name.slice(1), since: entry?.createdAt || null };
}

function akteOffender() {
  if (!state.validatedUser) return null;
  const site = getActiveSite();
  const entry = state.offenderIndex?.[site]?.get(window.RepeatOffenders?.keyOf(state.validatedUser));
  return entry || null;
}

function switchAkteTab(tab) {
  document.querySelectorAll('.akte-tab').forEach((b) => b.classList.toggle('active', b.dataset.akte === tab));
  document.querySelectorAll('.akte-pane').forEach((p) => {
    const on = p.dataset.aktePane === tab;
    p.classList.toggle('active', on);
    p.hidden = !on;
  });
  state.akteTab = tab;
  if (tab === 'chat') renderAkteChat();
  if (tab === 'beweise') loadAkteEvidence();
  if (tab === 'verlauf') renderAkteVerlauf();
  if (tab === 'konto') renderAkteKonto();
}

function akteReset() {
  state.akte = null;
  const placeholder = '<p class="hint">User prüfen.</p>';
  if ($('akteChips')) $('akteChips').innerHTML = '';
  for (const id of ['akteVerlauf', 'akteChat', 'akteKonto', 'akteEvidenceBody']) {
    if ($(id)) $(id).innerHTML = placeholder;
  }
  renderAktePolicyHint();
}

function akteOnValidated(user) {
  const u = user || {};
  const akte = { user: u, name: state.validatedUser, muteList: null, muteListError: '', hash: null };
  if (u.flags || u.createdAt) rememberUserMeta(akte.name, u.flags, u.createdAt);
  state.akte = akte;
  renderAkteChips();
  renderAktePolicyHint();
  switchAkteTab(state.akteTab || 'mod');
  // Stake-Mute-Historie (nur lesen) für „Stufe n → Dauer“ und den Verlauf
  modHub
    .muteHistory(akte.name, { site: getActiveSite() })
    .then((hist) => {
      if (state.akte !== akte) return;
      const list = hist?.ok ? hist.data?.user?.community?.muteList : null;
      akte.muteList = Array.isArray(list) ? list : null;
      akte.muteListError = akte.muteList ? '' : hist?.error || 'nicht verfügbar';
      if (hist?.ok && hist.data?.user?.hashedIp) state.validatedUserHashedIp = hist.data.user.hashedIp;
      renderAktePolicyHint();
      if (state.akteTab === 'verlauf') renderAkteVerlauf();
    })
    .catch(() => {});
  akteLoadHashGroup(akte);
}

async function akteHashGroups() {
  const site = getActiveSite();
  const cache = state.akteHashCache;
  if (cache && cache.site === site && Date.now() - cache.at < AKTE_HASH_CACHE_MS) return cache.groups;
  const res = await modHub.duplicateIps({ site });
  const groups = res?.ok && Array.isArray(res.groups) ? res.groups : [];
  state.akteHashCache = { site, at: Date.now(), groups };
  return groups;
}

async function akteLoadHashGroup(akte) {
  try {
    const groups = await akteHashGroups();
    if (state.akte !== akte) return;
    const key = String(akte.name || '').toLowerCase();
    const ip = state.validatedUserHashedIp || akte.user?.hashedIp || '';
    const group =
      groups.find((g) => (ip && g.ip === ip) || (g.users || []).some((x) => String(x?.name || x).toLowerCase() === key)) || null;
    akte.hash = group
      ? { count: group.users.length, users: group.users.map((x) => x?.name || x) }
      : { count: ip ? 1 : 0, users: [] };
    renderAkteChips();
    if (state.akteTab === 'konto') renderAkteKonto();
  } catch (_) {
    /* Hash-Gruppe bleibt unbekannt */
  }
}

function akteHashText(hash) {
  if (!hash || !hash.count) return { text: '– (IP Hash noch nicht abgefragt)', cls: '' };
  if (hash.count === 1) return { text: 'nur dieser Account', cls: '' };
  if (hash.count <= 5) return { text: `${hash.count} Accounts · kleine Gruppe, Alt-Verdacht`, cls: 'akte-warn' };
  return { text: `${hash.count} Accounts · vermutlich VPN oder geteilt, zählt nicht als Alt`, cls: 'akte-dim' };
}

function renderAkteChips() {
  const el = $('akteChips');
  if (!el) return;
  const akte = state.akte;
  if (!akte) {
    el.innerHTML = '';
    return;
  }
  const u = akte.user || {};
  const chips = [];
  const rank = aktePrimaryFlag(u);
  if (rank) chips.push({ html: `${window.RankBadges?.formatFlagsHtml?.(u.flags, esc) || ''} ${esc(rank.label)}`, cls: 'akte-chip-rank' });
  else chips.push({ html: 'kein Rang', cls: 'akte-chip-dim' });
  const age = akteAge(u.createdAt);
  if (age) chips.push({ html: `Konto: ${esc(age)}`, cls: /Tag|heute/.test(age) ? 'akte-chip-warn' : '' });
  const info = akteOffender() ? window.RepeatOffenders.describe(akteOffender()) : null;
  if (info?.count) chips.push({ html: `↺${info.count} gemutet`, cls: 'akte-chip-bad', title: info.title });
  if (info?.warns) chips.push({ html: `W ${info.warns}× gewarnt`, cls: 'akte-chip-warn', title: info.title });
  if (u.isMuted) chips.push({ html: 'gerade gemutet', cls: 'akte-chip-bad' });
  if (isVeri2(akte.name)) chips.push({ html: '★ Veri2', cls: 'akte-chip-ok' });
  if (isWatchedUser(akte.name)) chips.push({ html: '👁 Watch', cls: 'akte-chip-watch' });
  if (u.isHighroller || u.isSportHighroller) chips.push({ html: 'Highroller', cls: '' });
  if (u.isRainproof) chips.push({ html: 'Rainproof', cls: '' });
  const key = String(akte.name || '').toLowerCase();
  const flagged = (state.flagged || []).filter((f) => f.flagLabel && String(f.username || '').toLowerCase() === key);
  if (flagged.length) chips.push({ html: `Auffällig: ${esc(flagged[0].flagLabel || '')}${flagged.length > 1 ? ` (+${flagged.length - 1})` : ''}`, cls: 'akte-chip-warn' });
  if (akte.hash?.count > 1) chips.push({ html: `IP-Gruppe ${akte.hash.count}`, cls: akte.hash.count <= 5 ? 'akte-chip-warn' : 'akte-chip-dim' });
  el.innerHTML = chips
    .map((c) => `<span class="akte-chip ${c.cls}"${c.title ? ` title="${esc(c.title)}"` : ''}>${c.html}</span>`)
    .join('');
}

function renderAktePolicyHint() {
  const pills = $('aktePolicyPills');
  const hint = $('aktePolicyHint');
  const akte = state.akte;
  if (pills && !pills.dataset.built) {
    pills.innerHTML = AKTE_POLICY_PILLS.map((p) => {
      const v = (Policy.VIOLATIONS || []).find((x) => x.id === p.violation);
      const color = v ? Policy.POLICY_CATEGORIES[v.categoryId]?.color : '';
      return `<button type="button" class="akte-pill" data-violation="${esc(p.violation)}"${color ? ` style="--pill-color:${color}"` : ''}>${esc(p.label)}</button>`;
    }).join('');
    pills.dataset.built = '1';
  }
  if (!hint) return;
  if (!akte) {
    hint.textContent = 'User prüfen, dann Verstoß wählen.';
    return;
  }
  if (!akte.muteList) {
    hint.textContent = akte.muteListError ? `Stake-Mute-Historie: ${akte.muteListError}. Dauer im Dialog prüfen.` : 'Lade Stake-Mute-Historie…';
    return;
  }
  const parts = AKTE_POLICY_PILLS.slice(0, 4).map((p) => {
    const v = (Policy.VIOLATIONS || []).find((x) => x.id === p.violation);
    if (!v) return '';
    const res = Policy.getMuteSuggestion(akte.muteList, [v.categoryId]);
    const s = res.suggestions?.[0];
    if (!s) return '';
    return `${p.label}: Stufe ${s.strikes + 1} → ${Policy.minutesToLabel(s.minutes)}`;
  });
  hint.textContent = `${parts.filter(Boolean).join(' · ')} · ${akte.muteList.length} Mutes bei Stake`;
}

/** Für das Automute-Log: Vorschlag → Akte bzw. Mute-Dialog (mutet nie selbst, du bestätigst im Dialog). */
window.ModHubAkte = {
  open(name) {
    const n = stripAt(String(name || '').trim());
    if (!n) return;
    document.querySelector('.tab[data-tab="hub"]')?.click();
    $('validateUsername').value = n;
    $('btnValidate')?.click();
  },
  async muteSuggest(name, violationId) {
    const ok = await validateAndOpenModAction(name, 'mute');
    if (!ok || !violationId) return ok;
    const box = $('policyViolations')?.querySelector(`input[value="${CSS.escape(violationId)}"]`);
    if (box && !box.checked) {
      box.checked = true;
      updatePolicySuggestion();
    }
    return true;
  }
};

async function akteOpenPolicy(violationId) {
  if (!state.validatedUserId) {
    $('validateStatus').textContent = 'Zuerst User prüfen.';
    return;
  }
  await openModAction('mute');
  const box = $('policyViolations')?.querySelector(`input[value="${CSS.escape(violationId)}"]`);
  if (box) {
    box.checked = true;
    updatePolicySuggestion();
  }
}

function renderAkteVerlauf() {
  const el = $('akteVerlauf');
  if (!el) return;
  const akte = state.akte;
  if (!akte) {
    el.innerHTML = '<p class="hint">User prüfen.</p>';
    return;
  }
  const entry = akteOffender();
  const info = entry ? window.RepeatOffenders.describe(entry) : null;
  const own = [];
  if (entry) {
    for (const m of entry.mutes) own.push({ at: m.at, text: `Mute · ${m.reason || 'ohne Grund'}`, extra: m.period || '' });
    for (const w of entry.warns) own.push({ at: w.at, text: `Warnung · ${w.reason || 'ohne Grund'}`, extra: '' });
  }
  own.sort((a, b) => (b.at || 0) - (a.at || 0));
  const ownHtml = own.length
    ? own
        .map((r) => `<div class="akte-row"><span>${esc(akteDate(r.at, true))} · ${esc(r.text)}</span><span class="akte-row-extra">${esc(r.extra)}</span></div>`)
        .join('')
    : '<p class="hint">Noch keine (gezählt werden Mutes und Warnungen ab 0.4.105).</p>';
  let stakeHtml;
  if (akte.muteList) {
    stakeHtml = akte.muteList.length
      ? window.HistoryFormat?.formatStakeMuteHistoryTable?.(akte.muteList) || ''
      : '<p class="hint">Keine Mutes bei Stake.</p>';
  } else {
    stakeHtml = `<p class="hint">${akte.muteListError ? `Nicht verfügbar: ${esc(akte.muteListError)}` : 'Lade…'}</p>`;
  }
  el.innerHTML = `
    <div class="akte-stat-grid">
      <div class="akte-stat"><span class="akte-label">Rückfall</span><strong>${info ? esc(info.badge) : '–'}</strong><span class="hint">${info ? esc(info.title.split('\n')[0]) : 'von dir nicht gemutet oder gewarnt'}</span></div>
      <div class="akte-stat"><span class="akte-label">Stake-Mutes (alle Mods)</span><strong>${akte.muteList ? akte.muteList.length : '–'}</strong><span class="hint">laut Stake-Mute-Historie</span></div>
    </div>
    <span class="akte-label">Deine Mutes und Verwarnungen seit dem Update</span>
    ${ownHtml}
    <span class="akte-label">Stake-Mute-Historie</span>
    <div class="akte-stake-hist">${stakeHtml}</div>`;
}

function akteMessageHtml(l) {
  const html = esc(l.message || '');
  if (!l.betId || !window.BetIdParse?.decorateBetIdsHtml) return html;
  const dec = window.BetIdParse.decorateBetIdsHtml(html, {
    site: l.chatSource === 'eu' ? 'eu' : 'com',
    esc,
    textFor: betInfoText,
    payoutFor: betPayoutFor,
    collapse: true
  });
  const extras = dec.extras?.length
    ? `<div class="chat-bet-extras hidden" data-bet-user="${esc(l.username || '')}">${dec.extras.join('')}</div>`
    : '';
  return dec.html + extras;
}

function renderAkteChat() {
  const el = $('akteChat');
  if (!el) return;
  const akte = state.akte;
  if (!akte) {
    el.innerHTML = '<p class="hint">User prüfen.</p>';
    return;
  }
  const key = String(akte.name || '').toLowerCase();
  const lines = [];
  for (let i = state.chatLines.length - 1; i >= 0 && lines.length < 40; i--) {
    const l = state.chatLines[i];
    if (String(l?.username || '').toLowerCase() === key) lines.push(l);
  }
  el.innerHTML = lines.length
    ? lines
        .map((l) => `<div class="akte-chat-line" data-uid="${esc(l.uid ?? '')}" title="Doppelklick = zur Stelle im Live-Chat"><span class="akte-chat-time">${esc(formatChatTime(l.receivedAt ?? l.ts))}</span> ${akteMessageHtml(l)}</div>`)
        .join('')
    : '<p class="hint">Seit dem App-Start nichts im Live-Chat geschrieben. „Stake-Verlauf laden“ zeigt die Nachrichten von Stake.</p>';
}

async function loadAkteEvidence() {
  const akte = state.akte;
  if (!akte || !window.MuteEvidence?.load) return;
  await window.MuteEvidence.load({
    username: akte.name,
    site: getActiveSite(),
    el: $('akteEvidenceBody'),
    metaEl: $('akteEvidenceMeta')
  });
}

function renderAkteKonto() {
  const el = $('akteKonto');
  if (!el) return;
  const akte = state.akte;
  if (!akte) {
    el.innerHTML = '<p class="hint">User prüfen.</p>';
    return;
  }
  const u = akte.user || {};
  const rank = aktePrimaryFlag(u);
  const st = u.statistic || null;
  let wagered = '–';
  if (st && st.betAmount != null) {
    const usd = toUsd(st.betAmount, st.currency);
    wagered = usd != null ? fmtUsd(usd) : `${st.betAmount} ${String(st.currency || '').toUpperCase()}`;
  }
  const lb = [
    u.leaderboardDailyWageredRank ? `Tag Umsatz #${u.leaderboardDailyWageredRank}` : '',
    u.leaderboardDailyProfitRank ? `Tag Profit #${u.leaderboardDailyProfitRank}` : '',
    u.leaderboardWeeklyWageredRank ? `Woche Umsatz #${u.leaderboardWeeklyWageredRank}` : '',
    u.leaderboardWeeklyProfitRank ? `Woche Profit #${u.leaderboardWeeklyProfitRank}` : ''
  ].filter(Boolean);
  const key = String(akte.name || '').toLowerCase();
  const gaveRain = (state.rains || []).find((r) => String(r.username || '').toLowerCase() === key);
  const hash = akteHashText(akte.hash);
  const yesNo = (v) => (v == null ? '–' : v ? 'ja' : 'nein');
  const rows = [
    ['VIP-Rang', rank ? `${rank.label}${rank.since ? ` · seit ${akteDate(rank.since)}` : ''}` : 'kein Rang'],
    ['Konto erstellt', u.createdAt ? `${akteDate(u.createdAt)} · ${akteAge(u.createdAt)}` : '–'],
    ['Wetten / Umsatz', st ? `${st.bets ?? '–'} Wetten · ${wagered}` : '–'],
    ['Highroller · Rainproof', `${yesNo('isHighroller' in u ? !!(u.isHighroller || u.isSportHighroller) : null)} · ${yesNo(u.isRainproof)}`],
    ['Leaderboard', lb.length ? lb.join(' · ') : '–'],
    ['Gerade gemutet', yesNo(u.isMuted)],
    ['Letzter Rain-Empfang', u.community && 'lastRain' in u.community ? window.HistoryFormat?.formatLastRain?.(u.community.lastRain) || '–' : '–'],
    ['Letzter Rain gegeben', gaveRain ? `${gaveRain.time}${gaveRain.totalLabel ? ` · ${gaveRain.totalLabel}` : ''} (seit App-Start)` : '– (seit App-Start keiner)'],
    ['IP-Hash-Gruppe', hash.text, hash.cls]
  ];
  const others = akte.hash?.count > 1 ? akte.hash.users.filter((n) => String(n).toLowerCase() !== key).slice(0, 12) : [];
  el.innerHTML = `${rows
    .map(([k, v, cls]) => `<div class="akte-kv"><span class="akte-label">${esc(k)}</span><span class="${cls || ''}">${esc(v)}</span></div>`)
    .join('')}
    ${others.length ? `<p class="hint">Gleicher IP-Hash (HashIP_All.csv): ${others.map((n) => esc(n)).join(', ')}${akte.hash.users.length - 1 > others.length ? ' …' : ''}</p>` : ''}
    <div class="row-inline akte-konto-actions">
      <button type="button" id="btnAkteTips" class="sm"${state.validatedUserId ? '' : ' disabled'}>Spenden (Tips) laden</button>
    </div>`;
  $('btnAkteTips')?.addEventListener('click', () => openModAction('tips'));
}

function wireAkte() {
  document.querySelectorAll('.akte-tab').forEach((btn) => btn.addEventListener('click', () => switchAkteTab(btn.dataset.akte)));
  renderAktePolicyHint();
  $('aktePolicyPills')?.addEventListener('click', (e) => {
    const pill = e.target.closest('.akte-pill');
    if (pill) akteOpenPolicy(pill.dataset.violation);
  });
  $('btnAkteUnmute')?.addEventListener('click', () => $('btnPolicyUnmute')?.click());
  $('btnAkteChatApi')?.addEventListener('click', () => openModAction('chat'));
  $('akteChat')?.addEventListener('dblclick', (e) => {
    const row = e.target.closest('.akte-chat-line');
    if (row && row.dataset.uid !== '') scrollToLiveChatUid(Number(row.dataset.uid));
  });
  $('akteEvidenceBody')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.evidence-copy');
    if (!btn) return;
    const ok = await window.MuteEvidence?.copy(Number(btn.dataset.idx));
    btn.textContent = ok ? '✓ Kopiert' : 'Kopieren fehlgeschlagen';
    setTimeout(() => {
      btn.textContent = '📋 Kopieren';
    }, 1500);
  });
}

function fillValidateUsernameFromChat(username) {
  const u = stripAt(username);
  if (!u) return;
  const field = $('validateUsername');
  if (!field) return;
  field.value = u;
  field.focus();
  if (typeof field.select === 'function') field.select();
  $('btnValidate')?.click();
}

function wireChatBoxDblClick(el) {
  el?.addEventListener('dblclick', (e) => {
    const userEl = e.target.closest('.user');
    if (userEl) {
      fillValidateUsernameFromChat(userEl.dataset.username || userEl.textContent);
      return;
    }
    const row = e.target.closest('[data-bet]');
    if (row) openBetLookup(row.getAttribute('data-bet'));
  });
}

function ensureCtxMenu() {
  if ($('ctxMenu')) return;
  const menu = document.createElement('div');
  menu.id = 'ctxMenu';
  menu.innerHTML =
    '<button type="button" data-action="bet">Bet Lookup</button>' +
    '<button type="button" data-action="validate">Validate User</button>' +
    '<button type="button" data-action="watch" class="ctx-watch">👁 Watch User</button>';
  document.body.appendChild(menu);
  menu.addEventListener('click', (e) => {
    const action = e.target.closest('button')?.dataset?.action;
    const betId = menu.dataset.betId;
    const user = menu.dataset.user;
    menu.style.display = 'none';
    if (action === 'bet' && betId) openBetLookup(betId);
    if (action === 'validate' && user) {
      $('validateUsername').value = user;
      $('btnValidate').click();
    }
    if (action === 'watch' && user) {
      void toggleWatchUser(user, { source: 'chat' });
    }
  });
  document.addEventListener('click', () => {
    menu.style.display = 'none';
  });
}

function wireHub() {
  ensureCtxMenu();

  $('autoscroll')?.addEventListener('change', () => {
    LiveChat.invalidateChatDom();
    if (isChatAutoscrollEnabled()) {
      const max = Number(state.settings.maxChatRows) || 1000;
      const trimSite = (site) => {
        const wantEu = site === 'eu';
        const idxs = [];
        for (let i = 0; i < state.chatLines.length; i++) {
          const isEu = state.chatLines[i].chatSource === 'eu';
          if (wantEu ? isEu : !isEu) idxs.push(i);
        }
        if (idxs.length <= max) return;
        const drop = new Set(idxs.slice(0, idxs.length - max));
        state.chatLines = state.chatLines.filter((_, i) => !drop.has(i));
      };
      trimSite('com');
      trimSite('eu');
      state.chatLines.forEach((l, i) => {
        l.idx = i;
      });
    }
    renderChats({ forceFull: true });
  });

  $('colorChat')?.addEventListener('change', async (e) => {
    await saveChatDisplaySettings({ colorChatEnabled: !!e.target.checked });
  });
  $('showVipRankBadges')?.addEventListener('change', async (e) => {
    await saveChatDisplaySettings({ showVipRankBadges: !!e.target.checked });
  });
  $('showRepeatOffenders')?.addEventListener('change', async (e) => {
    await saveChatDisplaySettings({ showRepeatOffenders: !!e.target.checked });
  });
  $('colorChatSettings')?.addEventListener('change', async (e) => {
    await saveChatDisplaySettings({ colorChatEnabled: !!e.target.checked });
  });
  $('showVipRankBadgesSettings')?.addEventListener('change', async (e) => {
    await saveChatDisplaySettings({ showVipRankBadges: !!e.target.checked });
  });

  $('btnClearLive')?.addEventListener('click', () => {
    const site = getActiveSite();
    state.chatLines = state.chatLines.filter((l) =>
      site === 'eu' ? l.chatSource !== 'eu' : l.chatSource === 'eu'
    );
    state.chatLines.forEach((l, i) => {
      l.idx = i;
    });
    const keepOther = (t) => (site === 'eu' ? t.chatSource !== 'eu' : t.chatSource === 'eu');
    state.tagged = (state.tagged || []).filter(keepOther);
    state.rains = (state.rains || []).filter(keepOther);
    state.flagged = (state.flagged || []).filter(keepOther);
    LiveChat.invalidateChatDom();
    renderChats({ forceFull: true });
    renderHubIndexes();
  });

  $('btnClearTagged')?.addEventListener('click', () => {
    state.tagged = [];
    renderHubIndexes();
  });
  $('btnClearRains')?.addEventListener('click', () => {
    state.rains = [];
    renderHubIndexes();
  });
  $('btnClearFlagged')?.addEventListener('click', () => {
    state.flagged = [];
    renderHubIndexes();
  });

  $('btnLiveChatFontDown')?.addEventListener('click', () => stepLiveChatFontSize(-1));
  $('btnLiveChatFontUp')?.addEventListener('click', () => stepLiveChatFontSize(1));

  let liveChatFilterTimer = null;
  function applyLiveChatFilter() {
    state.chatFilterKeyword = $('liveChatFilter')?.value?.trim() || '';
    LiveChat.invalidateChatDom();
    renderChats({ forceFull: true });
  }
  $('liveChatFilter')?.addEventListener('input', () => {
    clearTimeout(liveChatFilterTimer);
    liveChatFilterTimer = setTimeout(applyLiveChatFilter, 120);
  });
  $('liveChatFilter')?.addEventListener('search', applyLiveChatFilter);
  $('liveChatFilter')?.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const input = $('liveChatFilter');
      if (!input?.value) return;
      input.value = '';
      applyLiveChatFilter();
    }
  });

  $('liveChat')?.addEventListener('contextmenu', (e) => {
    const row = e.target.closest('.chat-line');
    if (!row) return;
    e.preventDefault();
    const menu = $('ctxMenu');
    menu.dataset.betId = row.getAttribute('data-bet') || '';
    const userEl = row.querySelector('.user');
    const ctxUser = userEl ? (userEl.dataset.username || userEl.textContent).replace(/^@/, '').trim() : '';
    menu.dataset.user = ctxUser;
    const betBtn = menu.querySelector('[data-action="bet"]');
    if (betBtn) betBtn.style.display = menu.dataset.betId ? '' : 'none';
    const watchBtn = menu.querySelector('[data-action="watch"]');
    if (watchBtn) {
      const on = ctxUser && isWatchedUser(ctxUser, row.classList.contains('chat-source-eu') ? 'eu' : '');
      watchBtn.textContent = on ? `👁 Unwatch ${ctxUser}` : `👁 Watch ${ctxUser}`;
      watchBtn.classList.toggle('is-on', !!on);
      watchBtn.style.display = ctxUser ? '' : 'none';
    }
    menu.style.display = 'block';
    menu.style.left = `${e.clientX}px`;
    menu.style.top = `${e.clientY}px`;
  });

  wireChatBoxDblClick($('liveChat'));
  wireChatBoxDblClick($('rhLiveChat'));

  $('btnCloseBet')?.addEventListener('click', () => $('betPanel').classList.add('hidden'));
  $('btnCloseOverlay')?.addEventListener('click', hideOverlay);

  wireBlueprintSelect('cbChatBlueprints', 'chatMessage');
  wireBlueprintSelect('cbMuteBlueprints', 'muteMessage');
  wireBlueprintSelect('cbWarnBlueprints', 'warnMessage');
  wireBlueprintSelect('cbRhBlueprints', 'rhChatMessage');

  $('btnAddChatBp')?.addEventListener('click', async () => {
    const line = $('chatMessage').value.trim();
    if (!line) return;
    await modHub.appendBlueprint({ type: 'chat', line });
    await refreshBlueprints();
    $('cbChatBlueprints').value = line;
  });

  $('btnAddMuteBp')?.addEventListener('click', async () => {
    const line = $('muteMessage').value.trim();
    if (!line) return;
    await modHub.appendBlueprint({ type: 'mute', line });
    await refreshBlueprints();
    $('cbMuteBlueprints').value = line;
  });

  $('btnAddWarnBp')?.addEventListener('click', async () => {
    const line = $('warnMessage').value.trim();
    if (!line) return;
    await modHub.appendBlueprint({ type: 'warn', line });
    await refreshBlueprints();
    $('cbWarnBlueprints').value = line;
  });

  $('btnValidate')?.addEventListener('click', async () => {
    const name = stripAt($('validateUsername').value.trim());
    if (!name) return;
    $('validateUsername').value = name;
    setValidateButtonState(false);
    $('validateStatus').textContent = 'Prüfe über Stake-API…';
    $('validateStatus').style.color = '';
    const res = await modHub.validateUser(name, { site: getActiveSite() });
    const u = res.data?.user;
    if (res.ok && u?.id) {
      const canonical = stripAt(u.name) || name;
      state.validatedUser = canonical;
      state.validatedUserId = u.id;
      state.validatedUserHashedIp = u.hashedIp || '';
      $('validateUsername').value = canonical;
      const v2 = isVeri2(canonical) ? ' ★ Veri2' : '';
      const siteLabel = getActiveSite() === 'eu' ? ' · EU' : '';
      $('validateStatus').textContent = `OK: ${canonical}${v2}${siteLabel}`;
      $('validateStatus').style.color = '#00e701';
      setValidateButtonState(true);
      setUserActionsEnabled(true);
      syncModMessageMentions(canonical);
      akteOnValidated(u);
    } else {
      state.validatedUser = '';
      state.validatedUserId = '';
      state.validatedUserHashedIp = '';
      $('validateStatus').textContent =
        res.error === 'user_not_found'
          ? `User „${name}“ nicht gefunden (API${getActiveSite() === 'eu' ? ' EU' : ''})`
          : `Fehler: ${res.error || 'Validate fehlgeschlagen'}`;
      $('validateStatus').style.color = '';
      setValidateButtonState(false);
      setUserActionsEnabled(false);
      akteReset();
    }
    LiveChat.invalidateChatDom();
    renderChats({ forceFull: true });
  });

  $('validateUsername')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('btnValidate')?.click();
    }
  });

  $('validateUsername')?.addEventListener('input', () => {
    const name = stripAt($('validateUsername').value.trim());
    if (!name) {
      clearValidatedUser();
      $('validateStatus').textContent = '—';
      $('validateStatus').style.color = '';
      return;
    }
    if (name.toLowerCase() !== stripAt(state.validatedUser).toLowerCase()) {
      clearValidatedUser();
      if ($('validateStatus').textContent.startsWith('OK:')) {
        $('validateStatus').textContent = '—';
        $('validateStatus').style.color = '';
      }
    }
  });

  $('btnModAction')?.addEventListener('click', () => openModAction('mute'));
  $('btnChatHistory')?.addEventListener('click', () => {
    if (!state.validatedUserId) {
      $('validateStatus').textContent = 'Zuerst User validieren für History.';
      return;
    }
    openModAction('chat');
  });
  $('btnPolicyApply')?.addEventListener('click', () => applyPolicyMute());
  $('btnPolicyUnmute')?.addEventListener('click', async () => {
    if (!state.validatedUserId) return;
    const res = await modHub.unmuteUser({ userId: state.validatedUserId, site: getActiveSite() });
    $('validateStatus').textContent = res.ok
      ? `Unmute: ${state.validatedUser}`
      : `Fehler: ${res.error}`;
    if (res.ok) {
      const hist = await modHub.muteHistory(state.validatedUser, { site: getActiveSite() });
      const user = hist.ok ? hist.data?.user : null;
      state.muteHistoryCache = user?.community?.muteList || [];
      renderPolicyMuteHistory(state.muteHistoryCache);
    }
  });
  $('btnPolicyClose')?.addEventListener('click', () => closePolicyMuteModal());
  $('mutePolicyModal')?.addEventListener('click', (e) => {
    if (e.target === $('mutePolicyModal')) closePolicyMuteModal();
  });
  document.querySelectorAll('.stake-mod-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      const tab = btn.dataset.modTab;
      switchModTab(tab);
      if (tab === 'chat') loadPolicyChatTab();
      if (tab === 'evidence') loadEvidenceTab();
      else if (tab === 'tips') loadPolicyTipsTab();
    });
  });
  $('btnChatHistoryMore')?.addEventListener('click', () => loadPolicyChatTab(true));
  $('evidenceBody')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.evidence-copy');
    if (!btn) return;
    const ok = await window.MuteEvidence?.copy(Number(btn.dataset.idx));
    btn.textContent = ok ? '✓ Kopiert' : 'Kopieren fehlgeschlagen';
    setTimeout(() => {
      btn.textContent = '📋 Kopieren';
    }, 1500);
  });
  $('policyReason')?.addEventListener('input', detectPolicyViolations);
  $('policyMuteMsg')?.addEventListener('input', () => {
    if (!selectedPolicyViolations().length) {
      $('policyReason').value = $('policyMuteMsg').value;
      detectPolicyViolations();
    } else {
      updatePolicyNotes();
    }
  });
  $('policyViolations')?.addEventListener('change', updatePolicySuggestion);
  $('policyDuration')?.addEventListener('change', updatePolicyApplyState);
  $('policyBotConfirmed')?.addEventListener('change', updatePolicyApplyState);
  $('policyMuteMsg')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyPolicyMute();
    }
  });

  $('btnWarn')?.addEventListener('click', async () => {
    if (!state.validatedUser) return;
    const rawMsg = $('warnMessage').value.trim();
    if (!rawMsg) {
      $('validateStatus').textContent = 'Warn-Nachricht fehlt (Blueprint wählen).';
      return;
    }
    const msg = prependUserMentionForChat(rawMsg, state.validatedUser);
    const res = await modHub.warnUser({
      username: state.validatedUser,
      message: msg,
      site: getActiveSite()
    });
    $('validateStatus').textContent = res.ok
      ? `Warnung an @${state.validatedUser} gesendet`
      : `Fehler: ${res.error}`;
    if (res.ok) await refreshMutedWarnedSets();
  });

  $('btnUserHash')?.addEventListener('click', async () => {
    const name = state.validatedUser || $('validateUsername').value.trim();
    if (!name) return;
    const res = await modHub.userHash(name, { site: getActiveSite() });
    if (res.ok && res.data?.user) {
      setHistoryOut(HistoryFormat.formatUserDetails(res.data), 'User-Details');
      $('validateStatus').textContent = `Hash: ${res.data.user.hashedIp || '—'}`;
    } else {
      $('validateStatus').textContent = `Fehler: ${res.error}`;
    }
  });

  $('btnAddVeri2')?.addEventListener('click', async () => {
    const name = state.validatedUser || $('validateUsername').value.trim();
    if (!name) return;
    await modHub.addVeri2(name);
    await refreshVeri2();
    $('validateStatus').textContent = `Veri2: ${name} hinzugefügt`;
    renderChats();
  });

  $('btnMutedList')?.addEventListener('click', async () => {
    const res = await modHub.loadMutedWarned();
    if (!res.ok) {
      showOverlay('Muted Users', 'Kein Datenordner.');
      return;
    }
    const lines = (res.muted || []).map((r) => `${r.timestamp}\t${r.user}\t${r.period}\t${r.message}`);
    showOverlay('Muted Users', lines.join('\n') || '(leer)');
  });

  $('btnWarnedList')?.addEventListener('click', async () => {
    const res = await modHub.loadMutedWarned();
    if (!res.ok) {
      showOverlay('Warned Users', 'Kein Datenordner.');
      return;
    }
    const lines = (res.warned || []).map((r) => `${r.timestamp}\t${r.user}\t${r.message}`);
    showOverlay('Warned Users', lines.join('\n') || '(leer)');
  });

  $('btnAltCheck')?.addEventListener('click', async () => {
    const res = await modHub.duplicateIps();
    if (!res.ok || !res.groups?.length) {
      showOverlay('Alt-Check (Duplicate IP)', res.groups ? 'Keine Duplikate.' : 'Kein Datenordner / keine HashIP_All.csv');
      return;
    }
    const text = res.groups
      .map((g) => {
        const users = g.users.map((u) => (u.veri2 ? `★${u.name}` : u.name)).join(', ');
        return `IP ${g.ip}\n  ${users}`;
      })
      .join('\n\n');
    showOverlay('Alt-Check — Duplicate IPs', text);
  });

  $('btnAllMsg')?.addEventListener('click', () => {
    const name = state.validatedUser || $('validateUsername').value.trim();
    if (!name) {
      $('validateStatus').textContent = 'Zuerst User validieren für Allmsg.';
      return;
    }
    state.allmsgUser = name;
    const matches = state.chatLines.filter((l) => l.username.toLowerCase() === name.toLowerCase());
    LiveChat.invalidateChatDom();
    renderChats({ forceFull: true });
    $('validateStatus').textContent = `Allmsg: ${matches.length} Zeilen für ${name}`;
  });

  $('btnUndoMark')?.addEventListener('click', () => {
    state.allmsgUser = '';
    state.modMarkUser = state.modUser || '';
    LiveChat.invalidateChatDom();
    renderChats({ forceFull: true });
    $('validateStatus').textContent = state.modMarkUser ? `Undo mark: ${state.modMarkUser}` : 'Mod-User unbekannt';
  });

  $('btnShowBrowser')?.addEventListener('click', async () => {
    state.browserVisible = !state.browserVisible;
    await modHub.toggleBrowser(state.browserVisible);
    $('btnShowBrowser').textContent = state.browserVisible ? 'Browser verbergen' : 'Browser anzeigen';
  });

  $('btnHideToTray')?.addEventListener('click', () => {
    modHub.hideToTray?.();
  });

  async function sendModChatField(inputId, label, { mentionUser = false } = {}) {
    const raw = $(inputId)?.value?.trim();
    if (!raw) {
      $('validateStatus').textContent = `${label}: Text fehlt.`;
      return;
    }
    if (!state.loggedIn) {
      $('validateStatus').textContent = 'Zuerst einloggen.';
      return;
    }
    const msg =
      mentionUser && state.validatedUser ? prependUserMentionForChat(raw, state.validatedUser) : raw;
    const res = await sendChatToSite(msg);
    if (res.ok) {
      const el = $(inputId);
      if (el) el.value = '';
    }
    $('validateStatus').textContent = res.ok ? `${label} gesendet` : `${label}: ${res.error}`;
  }

  $('btnSendMute')?.addEventListener('click', () =>
    sendModChatField('muteMessage', 'Mute-Text', { mentionUser: true })
  );
  $('btnSendWarn')?.addEventListener('click', () =>
    sendModChatField('warnMessage', 'Warn-Text', { mentionUser: true })
  );
  $('btnSendChat')?.addEventListener('click', () =>
    sendModChatField('chatMessage', 'Chat-Text', { mentionUser: false })
  );

  $('chatMessage')?.addEventListener('keydown', (e) => {
    if (MentionAutocomplete?.isOpen?.() || Emotes?.isAutocompleteOpen?.()) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!$('btnSendChat')?.disabled) $('btnSendChat').click();
    }
  });

  $('btnAddRhBp')?.addEventListener('click', async () => {
    const line = $('rhChatMessage').value.trim();
    if (!line) return;
    await modHub.appendBlueprint({ type: 'rh', line });
    await refreshBlueprints();
    $('cbRhBlueprints').value = line;
  });

  $('btnRhSendChat')?.addEventListener('click', () => postRhAnnouncement());
  $('btnRhSaveSession')?.addEventListener('click', () => saveRhSessionSettings());

  $('rhAutopostEnabled')?.addEventListener('change', () =>
    persistRhAutopostSettings({ resume: !!$('rhAutopostEnabled')?.checked })
  );
  $('rhAutopostInterval')?.addEventListener('change', () => persistRhAutopostSettings());
  $('rhAutopostStopOnHit')?.addEventListener('change', () => persistRhAutopostSettings());
}

async function stopRhWithAnnounce(reason = 'manuell', sessionId = state.rhActiveId) {
  const session = getRhSession(sessionId);
  if (!session?.active) {
    $('rhRecordStatus').textContent = 'Keine aktive RH für diese Auswahl.';
    return;
  }
  const game = session.game;
  if (state.loggedIn) {
    const res = await sendRhStopBlueprintToChat();
    if (!res.ok) {
      $('rhRecordStatus').textContent = `${game} RH — Stop-Nachricht fehlgeschlagen: ${res.error}`;
      return;
    }
  }
  await finishRhSession(sessionId, reason, { announced: true });
}

async function finishRhSession(sessionId, reason, opts = {}) {
  const session = getRhSession(sessionId);
  if (!session?.active) return;
  session.active = false;
  clearSessionDeadlineTimer(session);
  syncRhStatusTimer();
  syncRhHiddenPollTimer();
  syncRhCrashLive();

  const leader = getRhLeader(session);
  let summary;
  if (session.mode === 'highestMulti') {
    summary = leader
      ? `${session.game} beendet (${reason}). Gewinner: ${formatRhLeaderLine(leader)} — ${session.bets.length} Wetten.`
      : `${session.game} beendet (${reason}). Keine Wetten — ${session.bets.length} Einträge.`;
    const timerNote = session.overtime
      ? `Timer ${session.deadlineLabel} + Verlängerung`
      : `Timer ${session.deadlineLabel}`;
    await modHub.appendLog(
      `--- RH STOP ${session.game} höchster Multi | ${timerNote} | ${reason} | Gewinner: ${leader ? formatRhLeaderLine(leader) : '—'} ---`,
      { site: session.site || getActiveSite() }
    );
  } else {
    summary = `${session.game} gestoppt (${reason}). ${session.bets.length} Wetten geloggt.`;
    await modHub.appendLog(`--- RH STOP ${session.game} >= ${session.minMulti}x (${session.bets.length} bets) ---`, {
      site: session.site || getActiveSite()
    });
  }
  if (opts.announced) {
    summary = `${session.game} RH — STOP gesendet · ${summary}`;
  }

  updateRhGameSelectOptions();
  renderRhSessionsList();
  if (sessionId === state.rhActiveId) {
    $('rhRecordStatus').textContent = summary;
    setRhStopButtonsEnabled(false);
    renderRhBets();
    loadRhSessionSettingsUi(session);
  }
  syncRhAutopostTimer();
}

function wireRh() {
  $('rhGame')?.addEventListener('change', () => {
    const game = $('rhGame')?.value || '';
    if (canOptionalHighestMultiRhGame(game) && $('rhHighestMultiMode')) {
      state.rhHighestMultiPref = state.rhHighestMultiPref || {};
      $('rhHighestMultiMode').checked = !!state.rhHighestMultiPref[game];
    }
    updateRhGameModeUi();
    // Switching game = prepare next RH: take payout suggestion into min-multi field.
    const multiVal = $('rhPayoutMulti')?.value;
    if (multiVal && $('rhMinMulti') && !$('rhMinMultiWrap')?.classList.contains('hidden')) {
      $('rhMinMulti').value = multiVal;
    }
    const defaultGame = game && game !== 'Mines' ? game : C.DEFAULT_RH_GAME || 'Limbo';
    modHub.saveSettings({ rhDefaultGame: defaultGame }).then((s) => {
      state.settings = s;
    });
  });

  $('rhHighestMultiMode')?.addEventListener('change', () => {
    const game = $('rhGame')?.value || '';
    if (canOptionalHighestMultiRhGame(game)) {
      state.rhHighestMultiPref = state.rhHighestMultiPref || {};
      state.rhHighestMultiPref[game] = !!$('rhHighestMultiMode')?.checked;
    }
    updateRhGameModeUi();
  });

  $('rhSessionsList')?.addEventListener('click', (e) => {
    const dismiss = e.target.closest('[data-rh-dismiss]');
    if (dismiss) {
      removeRhSession(dismiss.getAttribute('data-rh-dismiss'));
      return;
    }
    const item = e.target.closest('[data-rh-id]');
    if (item) selectRhSession(item.getAttribute('data-rh-id'));
  });

  $('btnRhStart')?.addEventListener('click', async () => {
    if (!state.loggedIn) {
      $('rhRecordStatus').textContent = 'Zuerst einloggen (API-Key).';
      return;
    }
    const game = $('rhGame').value;
    if (findActiveRhForGame(game)) {
      $('rhRecordStatus').textContent = `${game} läuft bereits — max. 1 RH pro Spiel.`;
      return;
    }

    const highestMode = readRhHighestMultiEnabled(game);
    const session = {
      id: nextRhId(),
      site: getActiveSite(),
      active: true,
      game,
      mode: highestMode ? 'highestMulti' : 'minMulti',
      minMulti: highestMode ? 0 : Number($('rhMinMulti').value) || 0,
      bets: [],
      startedAt: Date.now(),
      chatMessage: ($('rhChatMessage')?.value || '').trim()
    };
    // Eigener Autopost-Timer pro RH (Werte aus dem Formular übernehmen).
    applyRhAutopostFormToSession(session);
    session.autopostLastSent = 0;
    session.autopostPaused = false;

    if (highestMode) {
      session.timerMinutes = Math.max(0, Number($('rhTimerMinutes')?.value) || 0);
      session.timerSeconds = Math.max(0, Math.min(59, Number($('rhTimerSeconds')?.value) || 0));
      const durationMs = readRhTimerDurationMs();
      if (!durationMs) {
        $('rhRecordStatus').textContent = 'Timer: mindestens 1 Sekunde (Min/Sek) einstellen.';
        return;
      }
      session.durationMs = durationMs;
      session.deadlineLabel = rhTimerLabelFromMs(durationMs);
      session.deadlineTs = Date.now() + durationMs;
      await modHub.saveSettings({
        rhCrashTimerMinutes: Math.max(0, Number($('rhTimerMinutes')?.value) || 0),
        rhCrashTimerSeconds: Math.max(0, Math.min(59, Number($('rhTimerSeconds')?.value) || 0))
      });
      await modHub.appendLog(`--- RH START ${game} | höchster Multi | Timer ${session.deadlineLabel} ---`, {
        site: session.site || getActiveSite()
      });
      session.deadlineTimer = setTimeout(() => {
        if (getRhSession(session.id)?.active) enterRhOvertime(session.id);
      }, durationMs);
    } else {
      await modHub.appendLog(`--- RH START ${game} >= ${session.minMulti}x ---`, {
        site: session.site || getActiveSite()
      });
    }

    state.rhSessions.push(session);
    selectRhSession(session.id);
    updateRhGameSelectOptions();
    syncRhStatusTimer();
    syncRhCrashLive();
    refreshRhStatusLine();
    setRhStopButtonsEnabled(true);
    syncRhAutopostTimer();
  });

  $('btnRhStop')?.addEventListener('click', () => {
    const session = getSelectedRhSession();
    if (!session?.active) {
      $('rhRecordStatus').textContent = 'Keine aktive RH für diese Auswahl.';
      return;
    }
    finishRhSession(session.id, 'manuell');
  });
  $('btnRhStopAnnounce')?.addEventListener('click', () => stopRhWithAnnounce('manuell'));

  $('rhPlaceSelect')?.addEventListener('change', () => updateRhLeaderPostUi());
  $('btnRhPostLeader')?.addEventListener('click', () => postCurrentRhPlace());

  $('btnRhClear')?.addEventListener('click', () => {
    const session = getSelectedRhSession();
    if (!session) return;
    session.bets = [];
    renderRhBets();
    renderRhSessionsList();
    refreshRhStatusLine();
  });

  $('btnRhResetOrder')?.addEventListener('click', () => resetRhBetOrder());

  $('rhBetLog')?.addEventListener('click', (e) => {
    const tool = e.target.closest('[data-rh-bet-action]');
    if (tool) {
      e.stopPropagation();
      const sid = tool.getAttribute('data-sid');
      const key = tool.getAttribute('data-key');
      const action = tool.getAttribute('data-rh-bet-action');
      if (action === 'remove') void removeRhBet(sid, key);
      else if (action === 'up') void moveRhBet(sid, key, -1);
      else if (action === 'down') void moveRhBet(sid, key, 1);
      return;
    }
    const row = e.target.closest('.bet-row');
    if (!row) return;
    const t = row.getAttribute('data-copy');
    if (t) copyBetId(t, $('rhModeHint'));
  });

  $('btnRhTriviaStart')?.addEventListener('click', () => startRhTrivia());
  $('btnRhTriviaStop')?.addEventListener('click', () => stopRhTrivia());
  $('btnRhTriviaClear')?.addEventListener('click', () => clearRhTrivia());
  $('rhTriviaSolution')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !state.rhTrivia.active) {
      e.preventDefault();
      startRhTrivia();
    }
  });

  updateRhTriviaUi();
  renderRhTriviaLog();
}

function updateStatusLabel(p) {
  const el = $('updateStatus');
  if (!el || !p?.state) return;
  const labels = {
    checking: 'Suche Updates…',
    available: `Update v${p.version || '?'} — Download…`,
    downloading: `Download ${p.percent ?? 0}%`,
    ready: `Update v${p.version || '?'} bereit — Neustart`,
    none: 'Keine Updates',
    error: `Update-Fehler: ${p.message || '?'}`
  };
  el.textContent = labels[p.state] || '—';
  renderUpdaterToast(p);
}

function renderUpdaterToast(p) {
  renderHeaderUpdateChip(p);
  const box = $('updateToast');
  if (!box) return;
  const state = p?.state;
  const title = $('updateToastTitle');
  const body = $('updateToastBody');
  const progress = $('updateToastProgress');
  const bar = $('updateToastBar');
  const percent = $('updateToastPercent');
  const btnDl = $('btnUpdateDownload');
  const btnRestart = $('btnUpdateRestart');
  const btnDismiss = $('btnUpdateDismiss');
  const curVer = modHub.version || $('appVersion')?.textContent || '?';

  const hideActions = () => {
    btnDl?.classList.add('hidden');
    btnRestart?.classList.add('hidden');
    btnDismiss?.classList.add('hidden');
    progress?.classList.add('hidden');
  };

  if (!state || state === 'checking' || state === 'none') {
    box.classList.add('hidden');
    box.classList.remove('is-error');
    return;
  }

  box.classList.remove('hidden');
  box.classList.toggle('is-error', state === 'error');
  hideActions();

  if (state === 'available') {
    if (title) title.textContent = 'Update verfügbar';
    if (body) {
      body.textContent = `Version ${p.version || '?'} auf GitHub. Aktuell: v${curVer}. Download startet automatisch — oder manuell:`;
    }
    btnDl?.classList.remove('hidden');
    btnDismiss?.classList.remove('hidden');
    return;
  }

  if (state === 'downloading') {
    if (title) title.textContent = 'Update wird geladen…';
    if (body) body.textContent = `Stake Mod Hub v${p.version || '?'}`;
    progress?.classList.remove('hidden');
    const pct = Math.round(p.percent ?? 0);
    if (bar) bar.style.width = `${pct}%`;
    if (percent) percent.textContent = `${pct}%`;
    return;
  }

  if (state === 'ready') {
    if (title) title.textContent = 'Update bereit';
    if (body) body.textContent = `Version ${p.version || '?'} installieren und neu starten?`;
    btnRestart?.classList.remove('hidden');
    btnDismiss?.classList.remove('hidden');
    return;
  }

  if (state === 'error') {
    if (title) title.textContent = 'Update-Fehler';
    if (body) body.textContent = String(p.message || 'Unbekannter Fehler');
    btnDismiss?.classList.remove('hidden');
  }
}

const UPDATE_UI_CHECK_MS = 4 * 60 * 60 * 1000;

function wireUpdates() {
  let updateUiTimer = null;

  const triggerCheck = () => {
    modHub.checkForUpdates?.().catch(() => {});
  };

  modHub.onUpdateStatus?.((p) => updateStatusLabel(p));

  $('btnCheckUpdate')?.addEventListener('click', async () => {
    $('updateStatus').textContent = 'Prüfe…';
    const res = await modHub.checkForUpdates();
    if (res?.error === 'dev_mode') {
      $('updateStatus').textContent = 'Nur in installierter EXE (nicht npm start)';
      return;
    }
    if (!res?.ok) {
      $('updateStatus').textContent = `Fehler: ${res.error || 'unbekannt'}`;
      return;
    }
    if (res.updateInfo?.version) {
      $('updateStatus').textContent = `Release v${res.updateInfo.version} gefunden`;
    } else {
      $('updateStatus').textContent = 'Prüfung gestartet…';
    }
  });

  $('btnUpdateDownload')?.addEventListener('click', () => {
    modHub.startUpdateDownload?.();
    $('updateStatus').textContent = 'Download gestartet…';
  });

  $('btnUpdateRestart')?.addEventListener('click', () => {
    modHub.quitAndInstallUpdate?.();
  });

  $('btnUpdateDismiss')?.addEventListener('click', () => {
    $('updateToast')?.classList.add('hidden');
  });

  setTimeout(triggerCheck, 2000);
  if (updateUiTimer) clearInterval(updateUiTimer);
  updateUiTimer = setInterval(triggerCheck, UPDATE_UI_CHECK_MS);
}

function wireAutomsg() {
  $('btnAddAutoMsg')?.addEventListener('click', () => openAutoMsgEditor(null));

  $('automsgList')?.addEventListener('click', (e) => {
    const row = e.target.closest('.automsg-row');
    if (!row) return;
    const id = row.getAttribute('data-id');
    const btn = e.target.closest('button[data-action]');
    if (!btn || !id) return;
    if (btn.dataset.action === 'send') postAutoMessage(id, { auto: false });
    else if (btn.dataset.action === 'edit') openAutoMsgEditor(id);
    else if (btn.dataset.action === 'settings') openAutoMsgSettings(id);
  });

  $('automsgList')?.addEventListener('dblclick', (e) => {
    const row = e.target.closest('.automsg-row');
    if (!row || e.target.closest('button')) return;
    openAutoMsgEditor(row.getAttribute('data-id'));
  });

  $('autoMsgEditText')?.addEventListener('input', () => updateAutoMsgEditPreview());
  $('autoMsgEditRulesLink')?.addEventListener('change', () => updateAutoMsgEditPreview());

  $('btnAutoMsgEditCancel')?.addEventListener('click', () => closeAutoMsgEditor());
  $('autoMsgEditModal')?.addEventListener('click', (e) => {
    if (e.target === $('autoMsgEditModal')) closeAutoMsgEditor();
  });

  $('btnAutoMsgEditSave')?.addEventListener('click', async () => {
    const label = ($('autoMsgEditLabel')?.value || '').trim() || 'Automsg';
    const text = ($('autoMsgEditText')?.value || '').trim();
    const appendRulesLink = !!$('autoMsgEditRulesLink')?.checked;
    const msgs = getAutoMessages().slice();
    const existingId = state.autoMsgEditId;
    if (existingId) {
      const idx = msgs.findIndex((m) => m.id === existingId);
      if (idx >= 0) {
        msgs[idx] = { ...msgs[idx], label, text, appendRulesLink };
      }
    } else {
      msgs.push({
        id: newAutoMsgId(),
        label,
        text,
        appendRulesLink,
        autoEnabled: false,
        autoIntervalMinutes: 60
      });
    }
    await persistAutoMsgSettings({ autoMessages: msgs });
    closeAutoMsgEditor();
    setAutomsgStatus(`„${label}“ gespeichert.`);
  });

  $('btnAutoMsgEditDelete')?.addEventListener('click', async () => {
    const id = state.autoMsgEditId;
    if (!id) return;
    const msgs = getAutoMessages().filter((m) => m.id !== id);
    await persistAutoMsgSettings({ autoMessages: msgs });
    closeAutoMsgEditor();
    setAutomsgStatus('Automsg gelöscht.');
  });

  $('btnAutoMsgSettingsCancel')?.addEventListener('click', () => closeAutoMsgSettings());
  $('autoMsgSettingsModal')?.addEventListener('click', (e) => {
    if (e.target === $('autoMsgSettingsModal')) closeAutoMsgSettings();
  });

  $('btnAutoMsgSettingsSave')?.addEventListener('click', async () => {
    const id = state.autoMsgSettingsId;
    if (!id) return;
    const msgs = getAutoMessages().map((m) => {
      if (m.id !== id) return m;
      return {
        ...m,
        autoEnabled: !!$('autoMsgSettingsEnabled')?.checked,
        autoIntervalMinutes: Math.max(0, Number($('autoMsgSettingsInterval')?.value) || 0)
      };
    });
    await persistAutoMsgSettings({ autoMessages: msgs });
    closeAutoMsgSettings();
    const entry = findAutoMessage(id);
    setAutomsgStatus(`Autopost für „${entry?.label || 'Automsg'}“ gespeichert.`);
  });

  $('mentionNotifyEnabled')?.addEventListener('change', () => {
    persistAutoMsgSettings({
      mentionNotifyEnabled: !!$('mentionNotifyEnabled')?.checked
    });
  });

  $('mentionNotifySound')?.addEventListener('change', () => {
    persistAutoMsgSettings({
      mentionNotifySound: $('mentionNotifySound')?.value || '1'
    });
  });

  $('mentionAliases')?.addEventListener('input', () => syncMentionAliasesFromUi({ persist: false }));
  $('mentionAliases')?.addEventListener('change', () => syncMentionAliasesFromUi({ persist: true }));
  $('mentionAliases')?.addEventListener('blur', () => syncMentionAliasesFromUi({ persist: true }));

  $('btnTestMentionSound')?.addEventListener('click', () => {
    playMentionNotifySound($('mentionNotifySound')?.value || '1');
  });
}

function wireNotifySounds() {
  $('btnImportNotifySound')?.addEventListener('click', () => importCustomNotifySound());

  $('customNotifySoundsList')?.addEventListener('click', async (e) => {
    const row = e.target.closest('.notify-sound-row');
    if (!row) return;
    const id = row.getAttribute('data-id');
    const action = e.target.closest('button')?.dataset?.action;
    if (action === 'test') {
      await NotifySounds?.playNotifySound?.(`custom:${id}`, modHub);
      return;
    }
    if (action === 'delete') {
      await deleteCustomNotifySound(id);
    }
  });
}

function wireSettings() {
  $('liveChatFontSize')?.addEventListener('change', async () => {
    const px = applyLiveChatFontSize($('liveChatFontSize').value);
    state.settings = await modHub.saveSettings({ liveChatFontSize: px });
  });

  $('btnSaveSettings')?.addEventListener('click', async () => {
    await saveSettingsFromForm();
    syncSiteTabsUi();
    $('loginStatus').textContent = 'Einstellungen gespeichert.';
    if (state.settings.dataPath) {
      await refreshBlueprints();
      await refreshVeri2();
    }
  });

  $('btnLogin')?.addEventListener('click', () => doLogin());

  $('btnStakeLogin')?.addEventListener('click', async () => {
    $('loginStatus').textContent = 'Browser öffnen… (optional)';
    await saveSettingsFromForm();
    const res = await modHub.stakeLogin({ stakeDomain: $('stakeDomain').value });
    if (res.ok) {
      const s = await modHub.getSettings();
      state.settings = s;
      $('clearance').value = s.clearance || res.clearance || '';
      $('loginStatus').textContent = s.clearance
        ? 'Cookies aktualisiert. CF-Wert übernommen.'
        : 'Browser geschlossen. Kein CF-Cookie gefunden — API-Key reicht oft trotzdem.';
    } else {
      $('loginStatus').textContent = `Cookie-Update: ${res.error}`;
    }
  });

  $('btnStakeLoginEu')?.addEventListener('click', async () => {
    const status = $('euLoginStatus');
    if (status) status.textContent = 'Browser stake.eu öffnen…';
    await saveSettingsFromForm();
    const res = await modHub.stakeLogin({ stakeDomain: 'stake.eu', site: 'eu' });
    if (res.ok) {
      const s = await modHub.getSettings();
      state.settings = s;
      if ($('clearanceEu')) $('clearanceEu').value = s.clearanceEu || res.clearance || '';
      if (status) {
        status.textContent = s.clearanceEu || res.clearance
          ? 'EU-Cookies aktualisiert.'
          : 'Browser geschlossen. Kein CF-Cookie — EU API-Key reicht oft trotzdem.';
      }
      syncSiteTabsUi();
    } else if (status) {
      status.textContent = `EU Cookie-Update: ${res.error}`;
    }
  });

  $('btnPickPath')?.addEventListener('click', async () => {
    const res = await modHub.pickDataPath();
    if (res.ok) {
      state.settings.dataPath = res.dataPath;
      $('dataPathLabel').textContent = res.dataPath;
      await modHub.seedBlueprints();
      await refreshBlueprints();
      await refreshVeri2();
    }
  });

  $('modChatEnabled')?.addEventListener('change', () => saveSettingsFromForm());
  $('modChatUrl')?.addEventListener('change', () => saveSettingsFromForm());

  $('btnSeedBlueprints')?.addEventListener('click', async () => {
    const res = await modHub.seedBlueprints({ force: true });
    if (!res.ok) {
      $('loginStatus').textContent = res.error ? `Blueprint-Import: ${res.error}` : 'Import fehlgeschlagen.';
      return;
    }
    if (res.dataPath) {
      state.settings.dataPath = res.dataPath;
      $('dataPathLabel').textContent = res.dataPath;
    }
    await refreshBlueprints();
    const nChat = state.blueprints.chat.length;
    const nMute = state.blueprints.mute.length;
    const nRh = state.blueprints.rh.length;
    $('loginStatus').textContent = `Blueprints: ${nChat} Chat, ${nMute} Mute, ${nRh} RH${res.bundledOk === false ? ' (defaults fehlen!)' : ''}.`;
  });
}

function startHubClock() {
  const el = $('hubClock');
  if (!el) return;
  const tick = () => {
    const now = new Date();
    const text = now.toLocaleTimeString('de-DE', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
    el.textContent = text;
    el.setAttribute('datetime', now.toISOString());
  };
  tick();
  if (state.hubClockTimer) clearInterval(state.hubClockTimer);
  state.hubClockTimer = setInterval(tick, 1000);
}

function initWindowControls() {
  const wrap = $('windowControls');
  if (!wrap || !modHub.isFrameless) return;
  wrap.hidden = false;

  const maxBtn = wrap.querySelector('[data-action="maximize"]');
  const setMaxIcon = async () => {
    const res = await modHub.windowIsMaximized?.();
    const maximized = !!res?.maximized;
    if (!maxBtn) return;
    maxBtn.innerHTML = maximized
      ? '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 0.5h5v2h2.5v7h-7.5v-9zm1 1v7h5.5v-5.5h-1.5v-1h-4z" fill="currentColor" /></svg>'
      : '<svg viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1" /></svg>';
    maxBtn.setAttribute('aria-label', maximized ? 'Restore window' : 'Maximize window');
  };

  wrap.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-action');
    if (action === 'minimize') void modHub.windowMinimize();
    if (action === 'maximize') void modHub.windowMaximize().then(() => setMaxIcon());
    if (action === 'close') void modHub.windowClose();
  });

  window.addEventListener('resize', () => {
    void setMaxIcon();
  });
  void setMaxIcon();
}

async function init() {
  if (!window.modHub) {
    document.body.innerHTML = '<p>modHub bridge missing — preload error</p>';
    return;
  }
  initWindowControls();
  $('appVersion').textContent = modHub.version || '0.3';
  LiveChat.init({
    state,
    $,
    esc,
    stripAt,
    formatChatTime,
    isVeri2,
    isOwnModChatUser,
    isWatched: isWatchedUser,
    offenderInfo,
    betInfoFor,
    betInfoText,
    betPayoutFor
  });
  await Promise.all([
    Emotes?.init({
      button: $('btnEmotePicker'),
      panel: $('emotePicker'),
      textarea: $('chatMessage'),
      autocompletePanel: $('emoteAutocomplete'),
      esc
    }),
    RankBadges?.load(),
    RhPayoutTables?.init(rhPayoutElements())
  ]);
  MentionAutocomplete?.init?.({
    state,
    textarea: $('chatMessage'),
    panel: $('mentionAutocomplete'),
    esc,
    stripAt
  });
  startHubClock();
  initPolicyModal();
  wireTabs();
  wireSideNav();
  wireRadar();
  wireAkte();
  wireSiteTabs();
  wireHub();
  wireWatchlist();
  wireRh();
  wireRhLiveBox();
  wireChatBetChips();
  wireBets();
  wireAutomsg();
  wireNotifySounds();
  AutomutePanel?.init?.({ $, esc, modHub, state, C });
  wireHeaderChips();
  wireSettings();
  wireUpdates();
  await loadSettingsUi();
  refreshHeaderAutomuteChip();
  updateLoginUi();
  setUserActionsEnabled(false);
  renderWatchlistPanel();
  renderHubIndexes();

  modHub.onSessionUpdated((s) => {
    state.settings = { ...state.settings, ...s };
    if (s.clearance) $('clearance').value = s.clearance;
    if (s.clearanceEu && $('clearanceEu')) $('clearanceEu').value = s.clearanceEu;
    syncSiteTabsUi();
  });

  modHub.onLiveMessages((payload) => {
    const messages = Array.isArray(payload?.messages) ? payload.messages : [];
    if (!messages.length) return;
    const src = payload?.source || '';
    if (src === 'ws') {
      state.liveStats.wsCount += messages.length;
      state.liveStats.lastWsAt = Date.now();
    } else if (src === 'ws-eu') {
      state.liveStats.wsEuCount += messages.length;
      state.liveStats.lastWsEuAt = Date.now();
    } else if (src === 'browser' || src === 'inject') {
      state.liveStats.browserCount += messages.length;
      state.liveStats.lastBrowserAt = Date.now();
    }
    const baseTs = Date.now();
    processLiveMessageBatch(messages, { baseTs, source: src });
    updateLiveStatusUi();
  });

  modHub.onAutomuteAction?.((entry) => {
    AutomutePanel?.onAutomuteAction?.(entry);
  });

  modHub.onWsStatus((st) => {
    const phase = st?.phase || '';
    const isEu = st.stream === 'eu';
    if (st.transport) state.liveStats.wsTransport = st.transport;
    if (st.wsHost) {
      if (isEu) state.liveStats.wsEuHost = st.wsHost;
      else state.liveStats.wsHost = st.wsHost;
    }
    if (st.subscribed) {
      if (isEu) state.liveStats.wsEuSubscribed = true;
      else state.liveStats.wsSubscribed = true;
    }
    if (phase === 'stopped') {
      if (isEu) state.liveStats.wsEuSubscribed = false;
      else state.liveStats.wsSubscribed = false;
    }

    if (phase === 'message') {
      if (isEu) {
        state.liveStats.wsEuCount = st.msgCount || state.liveStats.wsEuCount;
        state.liveStats.lastWsEuAt = Date.now();
      } else {
        state.liveStats.wsCount = st.msgCount || state.liveStats.wsCount;
        state.liveStats.lastWsAt = Date.now();
      }
      updateLiveStatusUi();
      return;
    }

    if (phase === 'graphql_error') {
      const err = st.error || st.lastError || '';
      if (err && !isEu) {
        const badge = $('wsModeBadge');
        if (badge) {
          badge.style.display = '';
          badge.textContent = 'WS: GQL';
          badge.classList.add('warn');
        }
        if ($('wsDebug')) $('wsDebug').textContent = String(err).slice(0, 220);
      }
      return;
    }

    if (phase === 'reconnecting' || phase === 'error' || phase === 'closed') {
      if (isEu) {
        updateLiveStatusUi();
        return;
      }
      if (state.liveStats.browserCount > 0 && Date.now() - state.liveStats.lastBrowserAt < 120000) {
        updateLiveStatusUi();
        return;
      }
      if (phase === 'closed' && state.liveStats.lastWsAt > Date.now() - 30000) {
        updateLiveStatusUi();
        return;
      }
      const err = st.error || st.reason || st.lastError || '';
      const badge = $('wsModeBadge');
      if (badge) {
        badge.style.display = '';
        badge.textContent = phase === 'error' ? 'WS: Fehler' : 'WS: reconnect';
        badge.classList.add('warn');
      }
      $('liveStatus').textContent = 'Live';
      $('wsDebug').textContent = err ? String(err).slice(0, 220) : 'WS verbindet neu…';
      return;
    }

    if (phase === 'subscribed') {
      if (isEu) state.liveStats.wsEuSubscribed = true;
      else state.liveStats.wsSubscribed = true;
      updateLiveStatusUi();
      return;
    }

    if (phase === 'connecting' || phase === 'open') {
      if (isEu) return;
      if (!state.liveStats.wsCount && !state.liveStats.injectCount) {
        $('wsModeBadge').textContent = phase === 'connecting' ? 'WS: verbinde…' : 'WS: handshake';
        $('wsDebug').textContent =
          phase === 'connecting'
            ? `Verbinde ${st.wsHost || 'stake.bet'}…`
            : 'WS offen, warte auf connection_ack…';
      }
    }
  });

  modHub.onLiveDebug(() => {});

  modHub.onBetRecord((record) => upsertBetRecord(record));
  modHub.onBetsLoaded((payload) => {
    if (payload?.bets) setBetsList(payload.bets);
  });

  if (state.settings.apiKey) {
    $('loginStatus').textContent = 'API-Key gespeichert — Login klicken.';
    modHub.loadBets().then((res) => {
      if (res.ok) setBetsList(res.bets);
    });
  }
}

init();
