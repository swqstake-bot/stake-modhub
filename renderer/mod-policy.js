/* Mute Timers 2026: Google Doc + Mladen's shared-category clarification. */
(function (global) {
  'use strict';

  const DAY = 1440;
  const MONTH = 30 * DAY;
  const STANDARD = [10, 60, 240, DAY, 2 * DAY, 3 * DAY, 5 * DAY, 7 * DAY];
  const CHAT_MAX_LEN = 160; // Stake-Limit je Chat-Nachricht
  // Zero represents permanent. null represents a manual decision.
  const POLICY_CATEGORIES = {
    begging: { id: 'begging', label: 'Passive Begging / Begging / Tag Spamming / Commenting Rains / Missed Raintalk', minutes: STANDARD, color: '#e06666' },
    minor_spam_caps: { id: 'minor_spam_caps', label: 'Caps / Spam / Chat Abuse', minutes: STANDARD, color: '#6d9eeb' },
    low_quality: { id: 'low_quality', label: 'Low Quality Chat', minutes: STANDARD, color: '#93c47d' },
    wrong_language: { id: 'wrong_language', label: 'Wrong Language / Falsche Sprache', minutes: STANDARD },
    scam_social: { id: 'scam_social', label: 'Scam-Links / Social-Spam / Telegram / Telefonnummer', minutes: [DAY, 6 * MONTH, 0] },
    telegram_connect: { id: 'telegram_connect', label: 'Socials / Codes / Wallet teilen (normal)', minutes: [DAY, 7 * DAY] },
    selling_accounts: { id: 'selling_accounts', label: 'Account-Verkauf', minutes: [30 * DAY, 3 * MONTH, 6 * MONTH, 0] },
    racism_hate: { id: 'racism_hate', label: 'Rassismus / Hate Speech / Toxic', minutes: [DAY, 30 * DAY, 3 * MONTH, 6 * MONTH, 0], color: '#f6b26b' },
    inappropriate_talk: { id: 'inappropriate_talk', label: 'Unangemessener Talk (Drogen / Illegales / unpassende Witze)', minutes: [DAY, 7 * DAY, 14 * DAY, 30 * DAY], color: '#d5a6e6' },
    fake_trivia: { id: 'fake_trivia', label: 'Fake Trivia', minutes: [60, DAY, 7 * DAY] },
    chat_jumping: { id: 'chat_jumping', label: 'Chat Jumping', minutes: [DAY, 7 * DAY, 30 * DAY] },
    suicidal_addiction: { id: 'suicidal_addiction', label: 'Suizid / Sucht', minutes: [30 * DAY], color: '#5fd4c4' },
    advertising_streamers: { id: 'advertising_streamers', label: 'Streamer-Werbung', minutes: [DAY, 7 * DAY] },
    politics_religion: { id: 'politics_religion', label: 'Politik / Religion', minutes: [DAY, 7 * DAY], color: '#b7a57a' },
    other_casinos: { id: 'other_casinos', label: 'Andere Casinos erwähnen / bewerben', minutes: [DAY, 7 * DAY, 14 * DAY, MONTH, 2 * MONTH, 3 * MONTH, 6 * MONTH] },
    chat_bot: { id: 'chat_bot', label: 'Chat Bot (nur bei sicherem Nachweis)', minutes: [DAY, 6 * MONTH, 0] },
    fake_information: { id: 'fake_information', label: 'Sharing fake information / Falschinformationen', minutes: [60, 240, DAY, 7 * DAY, MONTH] },
    // Steht im Doc ohne eigene Zeiten eingerückt unter „Sharing fake information“ (andere Farbe):
    // gleiche Stufen, aber eigene Historie, so wie Low Quality / Wrong Language unter Begging.
    account_sharing: { id: 'account_sharing', label: 'Account Sharing / Account-Daten weitergeben', minutes: [60, 240, DAY, 7 * DAY, MONTH] }
  };

  // Violations remain separate checkboxes; categoryId controls shared history.
  const VIOLATIONS = [
    { id: 'passive_begging', label: 'Passive Begging', categoryId: 'begging' },
    { id: 'begging', label: 'Begging', categoryId: 'begging' },
    { id: 'tag_spamming', label: 'Tag Spamming', categoryId: 'begging' },
    { id: 'commenting_rains', label: 'Commenting Rains', categoryId: 'begging' },
    { id: 'missed_raintalk', label: 'Missed Raintalk', categoryId: 'begging' },
    { id: 'caps', label: 'Caps', categoryId: 'minor_spam_caps' },
    { id: 'spam', label: 'Spam', categoryId: 'minor_spam_caps' },
    { id: 'chat_abuse', label: 'Chat Abuse', categoryId: 'minor_spam_caps' },
    { id: 'low_quality', label: 'Low Quality Chat', categoryId: 'low_quality' },
    { id: 'wrong_language', label: 'Wrong Language', categoryId: 'wrong_language' },
    // Einzelne Gründe statt Sammel-Häkchen (swq, 22.12.2026): kurze Texte, Stufen und Historie bleiben je Gruppe gemeinsam.
    { id: 'toxic', label: 'Toxic', categoryId: 'racism_hate' },
    { id: 'racism', label: 'Rassismus', categoryId: 'racism_hate' },
    { id: 'hate_speech', label: 'Hate Speech', categoryId: 'racism_hate' },
    { id: 'drug_talk', label: 'Drogen-Talk', categoryId: 'inappropriate_talk' },
    { id: 'illegal_talk', label: 'Illegales', categoryId: 'inappropriate_talk' },
    { id: 'inappropriate_talk', label: 'Unpassender Talk', categoryId: 'inappropriate_talk' },
    { id: 'politics', label: 'Politik', categoryId: 'politics_religion' },
    { id: 'religion', label: 'Religion', categoryId: 'politics_religion' },
    { id: 'suicidal', label: 'Suizid', categoryId: 'suicidal_addiction' },
    { id: 'addiction', label: 'Sucht', categoryId: 'suicidal_addiction' },
    { id: 'scam_social', label: 'Scam / Social-Spam', categoryId: 'scam_social' },
    { id: 'telegram_connect', label: 'Socials / Codes / Wallet', categoryId: 'telegram_connect' },
    { id: 'selling_accounts', label: 'Account-Verkauf', categoryId: 'selling_accounts' },
    { id: 'account_sharing', label: 'Account Sharing', categoryId: 'account_sharing' },
    { id: 'chat_jumping', label: 'Chat Jumping', categoryId: 'chat_jumping' },
    { id: 'fake_trivia', label: 'Fake Trivia', categoryId: 'fake_trivia' },
    { id: 'fake_information', label: 'Fake-Info', categoryId: 'fake_information' },
    { id: 'advertising_streamers', label: 'Streamer-Werbung', categoryId: 'advertising_streamers' },
    { id: 'other_casinos', label: 'Andere Casinos', categoryId: 'other_casinos' },
    { id: 'chat_bot', label: 'Chat Bot', categoryId: 'chat_bot' }
  ];

  const DURATION_OPTIONS = [
    '10 minutes', '30 minutes', '1 hour', '2 hours', '4 hours', '1 day', '2 days', '3 days',
    '5 days', '7 days', '14 days', '30 days', '2 months', '3 months', '6 months', '1 year', 'indefinite'
  ];

  function minutesToLabel(mins) {
    if (mins == null) return 'manuell';
    if (mins === 0) return 'permanent';
    if (mins < 60) return mins + ' Minuten';
    if (mins < DAY) return mins / 60 + (mins === 60 ? ' Stunde' : ' Stunden');
    if (mins > MONTH && mins % MONTH === 0) return mins / MONTH + ' Monate';
    return mins / DAY + (mins === DAY ? ' Tag' : ' Tage');
  }

  function minutesToDurationString(mins) {
    if (mins == null) return null;
    if (mins === 0) return 'indefinite';
    if (mins < 60) return mins + ' minutes';
    if (mins < DAY) return mins / 60 + (mins === 60 ? ' hour' : ' hours');
    if (mins > MONTH && mins % MONTH === 0) return mins / MONTH + ' months';
    return mins / DAY + (mins === DAY ? ' day' : ' days');
  }

  function getSuggestedMinutes(categoryId, strikeIndex) {
    const steps = POLICY_CATEGORIES[categoryId]?.minutes;
    if (!steps) return null;
    const index = Math.max(0, Math.floor(Number(strikeIndex) || 0));
    return steps[Math.min(index, steps.length - 1)];
  }

  function normalizeReasonText(text) {
    return String(text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/ß/g, 'ss').replace(/https?:\/\/\S+|@[\w.-]+|:[a-z0-9_]+:/g, ' ')
      .replace(/(?:->|→)\s*(?:📜\s*)?(?:deutsche\s*chat\s*regeln|chat\s*rules).*$/i, ' ')
      .replace(/[-_]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  /** Gespeicherter Grund → Verstoß; bis 0.4.115 stand dort der Gruppen-Name („Rassismus / Hate Speech / Toxic“). */
  function violationForSavedLabel(rule) {
    const key = normalizeReasonText(rule);
    const exact = VIOLATIONS.find((v) => normalizeReasonText(v.label) === key);
    if (exact) return exact;
    const group = Object.values(POLICY_CATEGORIES).find((c) => normalizeReasonText(c.label) === key);
    return group ? VIOLATIONS.find((v) => v.categoryId === group.id) : undefined;
  }

  function detectedReasonToViolations(text) {
    // Exact saved checkbox labels are authoritative. Parse each selected rule
    // separately so e.g. a scam rule cannot suppress a sharing rule beside it.
    const savedRules = savedMuteMessageParts(text);
    if (savedRules) {
      return [...new Set(savedRules.rules.split(';').flatMap((rule) => {
        const exact = violationForSavedLabel(rule);
        return exact ? [exact.id] : detectReasonClause(normalizeReasonText(rule));
      }))];
    }
    // URLs are removed before splitting, including query-string ampersands.
    return [...new Set(normalizeReasonText(text).split(/[;&+|]/).flatMap(detectReasonClause))];
  }

  function savedMuteMessageParts(message) {
    const text = String(message || '').trim();
    // Keep reading notes saved by earlier versions with the explicit prefix.
    const old = text.match(/^(?:(.*?)\s*\|\s*)?Regeln:\s*(.*)$/is);
    if (old) return { note: (old[1] || '').trim(), rules: old[2] };
    // New notes end in the exact selected labels, without a visible prefix.
    const separator = text.lastIndexOf('|');
    const rules = (separator < 0 ? text : text.slice(separator + 1)).trim();
    const labels = rules.split(';').map((rule) => rule.trim());
    if (labels.every((rule) => violationForSavedLabel(rule))) {
      return { note: separator < 0 ? '' : text.slice(0, separator).trim(), rules };
    }
    return null;
  }

  function detectReasonClause(t) {
    t = t.trim();
    if (!t) return [];
    const ids = new Set();
    const add = (id, test) => { if (test) ids.add(id); };
    const missedRain = /\bmi+s+ed\s*rain(?:\s*talk)?\b|verpass\w*\s*(?:regen|rain)/.test(t);
    const passive = /passiv\w*\s*(?:beg+ing|begg|bettel|slotcall|call)|spenden\s*kommentar|commenting\s*tips|\bfragen\s*(?:nach|um)\s*(?:regen|rain|rh)\b|\basking\s+(?:for\s+)?(?:rain|rh)\b/.test(t) || (!missedRain && /\brain\s*talk\b/.test(t));
    const rainComment = !missedRain && /\bcomment\w*\s*(?:(?:on|about|the)\s+)*(?:rains?(?:\s*bot)?|regen)\b|\bkommentier\w*\s*(?:(?:von|der|des|den|zum|zu)\s+)*(?:rains?|regens?)\b|\b(?:rains?(?:\s*bot)?|regens?)\s*(?:kommentar\w*|kommentier\w*|comment\w*)/.test(t);
    const tagPattern = /(?:tagg?|mention)\w*\s*spam\w*|spam\w*\s*(?:tagg?|mention)\w*|(?:nonsens(?:e)?|sinnlos\w*)\s*(?:tagg?|mention)\w*/;
    const tagSpam = tagPattern.test(t);
    const normalTelegram = /telegram\s*(?:\(\s*)?(?:connect|nur zum vernetzen|zum vernetzen)|(?:sharing|teilen|vernetzen|normal)[^/]*telegram/.test(t);
    const socialSpam = /scam|phish|fraud|betrug|phone\s*(?:number|nr)|telefon\s*(?:nummer|nr)|spam\w*[^/]*social|social[^/]*spam/.test(t) || (/telegram/.test(t) && !normalTelegram);
    add('passive_begging', passive);
    add('begging', /begg|\bbeging\b|bettel|gebettel|\bloan\b|\bborrow\w*|\blend\w*|leihen/.test(t.replace(/passiv\w*\s*(beg+\w*|bettel\w*)/g, '')));
    add('tag_spamming', tagSpam);
    add('missed_raintalk', missedRain);
    add('commenting_rains', rainComment);
    const spamText = t.replace(new RegExp(tagPattern.source, 'g'), '');
    add('caps', /\bcaps(?:lock)?\b|gross\s*schreibung/.test(t));
    add('spam', !socialSpam && /\bspam\w*|\bflood\w*/.test(spamText));
    add('chat_abuse', /chat\s*(?:abuse|missbrauch)/.test(t));
    // Includes real old notes: low Qualität, Low Qualli, Low Quallity, chat quality.
    add('low_quality', /\b(?:low|poor|bad)\s*(?:chat\s*)?qual{1,2}(?:ity|itat|itaet|i|y)\b|\blq\s*chat\b|schlechte\w*\s*chat\s*qualit(?:at|aet)|nonsens(?:e)?\s*(?:im\s*)?chat|^(?:(?:muted?|warnung|warning)\W*)?nonsens(?:e)?(?:\s*talk)?\W*$/.test(t) || /^(?:(?:muted|warnung|warning)(?:\s+\d+\s+\w+)?\s*!?\s*)?chat\s*(?:quality|qualitat|qualitaet)$/.test(t));
    add('wrong_language', /wrong\s*(?:chat\s*)?lang|falsche?\s*sprache|fremdsprache/.test(t));
    add('scam_social', socialSpam);
    add('telegram_connect', !socialSpam && (normalTelegram || /social|sozial|twitter|instagram|wallet|drop\s*code|sharing[^/]*codes|codes?\s*(?:teilen|sharing)|kontakt(?:versuch|aufnahme|aufname)|personal contact/.test(t)));
    add('selling_accounts', /(?:sell\w*|trad(?:e|ing)|resell\w*|verkauf\w*)\s*(?:stake\s*)?(?:ac+ounts?|acc\b|kont[oe]n?)|(?:ac+ounts?|\bacc|kont[oe]n?)\s*(?:selling|sell|trading|trade|sale|verkauf\w*|handel\w*|transfer)/.test(t));
    // „Unangemessenes Verhalten“ bleibt Toxic; „unangemessene Themen/Witze“ und Drogen/Illegales sind die eigene Regel.
    const talkPattern = /(?:inappropriate|unangemess\w*|unpassend\w*)\s*(?:chat\s*)?(?:talk\w*|jokes?|topics?|content|conversations?|gesprach\w*|gespraech\w*|them(?:a|en)|witz\w*|inhalt\w*)/;
    add('drug_talk', /\bdrogen\w*|\bdrugs?\b|\bdrug\s*talk/.test(t));
    add('illegal_talk', /\billegal\w*/.test(t));
    add('inappropriate_talk', talkPattern.test(t));
    add('fake_trivia', /\b(?:fake|false|falsche?\w*)\s*trivias?\b|\btrivia\s*fake\b/.test(t));
    add('account_sharing', /\b(?:shar(?:e|ing)|teilen|weiterga\w*|weitergeb\w*)\s*(?:(?:of|von|des|the)\s+)?(?:stake\s*)?(?:ac+ounts?|acc|kont[oe]n?)\b|\b(?:ac+ounts?|acc|kont[oe]n?)\s*(?:daten\s*)?(?:shar(?:e|ing)|teilen|weiterga\w*|weitergeb\w*)/.test(t));
    const behaviour = t.replace(new RegExp(talkPattern.source, 'g'), '');
    add('toxic', /toxic|toxisch|beleid\w*|insult|harass|unangemessen|inappropriate\s*behavio[u]?r/.test(behaviour));
    add('racism', /raci(?:s|al)|rassis|slur|rightist extremist|rechtsextrem|rechtsradikal|verbotene\s*parole/.test(t));
    add('hate_speech', /\bhate\b|hatespeech|\bhass\b|hassrede/.test(t));
    add('chat_jumping', /chat\s*jump/.test(t));
    add('suicidal', /suicid|suizid|selbstmord/.test(t));
    add('addiction', /addict|\bsucht\b|spielsucht/.test(t));
    add('advertising_streamers', /streamer/.test(t));
    add('politics', /politic|politik|politisch/.test(t));
    add('religion', /religio/.test(t));
    add('other_casinos', /(?:other|another)\s*casinos?|ander(?:e|en|es|er)\s*casinos?|fremd\w*\s*casinos?/.test(t));
    add('chat_bot', /chat\s*bot|\bbot\s*(?:usage|using|nutzung)/.test(t));
    add('fake_information', /\b(?:fake|false)\s*(?:info(?:rmation)?s?|news)\b|\b(?:misinformation|disinformation)\b|\bfalschinformationen?\b|\bfalsch\w*\s+informationen?\b/.test(t));
    return [...ids];
  }

  function classifyHistoricalReason(text) {
    const categoryIds = detectedReasonsToCategories(text);
    if (categoryIds.length) return { status: 'matched', categoryIds };
    const voluntary = /user\s*wish|userwunsch|nutzerwunsch|auf eigenen wunsch/.test(normalizeReasonText(text));
    return { status: voluntary ? 'voluntary' : 'manual', categoryIds };
  }

  function categoriesForViolations(ids) {
    return [...new Set(VIOLATIONS.filter((v) => ids.includes(v.id)).map((v) => v.categoryId))];
  }

  function detectedReasonsToCategories(text) {
    return categoriesForViolations(detectedReasonToViolations(text));
  }

  function detectedReasonToCategory(text) {
    return detectedReasonsToCategories(text)[0] || null;
  }

  function countStrikesInCategory(muteList, categoryId) {
    return (Array.isArray(muteList) ? muteList : []).filter((m) =>
      detectedReasonsToCategories(m.message).includes(categoryId)).length;
  }

  function historyDurationMinutes(mute) {
    if (mute.expireAt === null) return 0;
    const start = Date.parse(mute.createdAt);
    if (!Number.isFinite(start)) return null;
    const end = Date.parse(mute.expireAt);
    if (!Number.isFinite(end) || end <= start) return null;
    // Old "1/2/3 months" timers may be calendar months (28–31 days),
    // including month-end clamping. Map these back to the policy's month steps.
    const from = new Date(start);
    for (const months of [1, 2, 3, 6, 12]) {
      const until = new Date(start);
      until.setUTCDate(1);
      until.setUTCMonth(until.getUTCMonth() + months);
      const lastDay = new Date(Date.UTC(until.getUTCFullYear(), until.getUTCMonth() + 1, 0)).getUTCDate();
      until.setUTCDate(Math.min(from.getUTCDate(), lastDay));
      if (Math.abs(end - until.getTime()) <= 60000) return months === 12 ? 525600 : months * MONTH;
    }
    return Math.round((end - start) / 60000);
  }

  function getCategorySuggestion(muteList, categoryId) {
    const steps = POLICY_CATEGORIES[categoryId]?.minutes;
    if (!steps) return { categoryId, strikes: 0, minutes: null };
    const history = (Array.isArray(muteList) ? muteList : [])
      .filter((m) => detectedReasonsToCategories(m.message).includes(categoryId));
    const latest = history.sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))[0];
    let index = history.length;
    if (latest) {
      const previous = historyDurationMinutes(latest);
      if (categoryId === 'low_quality') {
        // Count visible Low Quality mutes unless the latest already reached the cap.
        if (previous === steps.at(-1)) index = steps.length - 1;
      } else if (previous != null) {
        // Other categories continue from the latest actual duration.
        const next = previous === 0 ? steps.length - 1 : steps.findIndex((n) => n === 0 || n > previous + 1);
        index = next < 0 ? steps.length - 1 : next;
      }
    }
    return { categoryId, strikes: history.length, minutes: getSuggestedMinutes(categoryId, index) };
  }

  function getMuteSuggestion(muteList, categoryIds) {
    const suggestions = [...new Set(categoryIds)].map((id) => getCategorySuggestion(muteList, id));
    const known = suggestions.filter((s) => s.minutes != null);
    const longest = known.reduce((best, s) => !best || s.minutes === 0 || (best.minutes !== 0 && s.minutes > best.minutes) ? s : best, null);
    const unclassifiedCount = (Array.isArray(muteList) ? muteList : [])
      .filter((m) => classifyHistoricalReason(m.message).status === 'manual').length;
    return { suggestions, minutes: longest?.minutes ?? null, categoryId: longest?.categoryId ?? null, unclassifiedCount };
  }

  function buildMuteMessage(message, violationIds) {
    const labels = VIOLATIONS.filter((v) => violationIds.includes(v.id)).map((v) => v.label);
    // Replace our own rules suffix so edited checkbox selections cannot leave stale rules.
    const saved = savedMuteMessageParts(message);
    const base = (saved ? saved.note : String(message || ''))
      .replace(/^Muted\s+\d+\s*(minutes?|hours?|days?|weeks?|months?|years?)\s*!?/i, 'Muted!').trim();
    return labels.length ? [base, labels.join('; ')].filter(Boolean).join(' | ') : base;
  }

  function buildMuteChatText(username, violationIds, reason, rulesLink) {
    const chatLabels = {
      passive_begging: 'Passives Betteln im Chat', begging: 'Betteln im Chat',
      tag_spamming: 'Tag-Spamming', commenting_rains: 'Kommentieren von Rains', missed_raintalk: 'Missed Raintalk', caps: 'Caps im Chat', spam: 'Spam im Chat',
      chat_abuse: 'Chat-Missbrauch', low_quality: 'Low Quality Chat-Talk/Spam',
      wrong_language: 'Falsche Sprache im Chat', scam_social: 'Scam / Social-Spam',
      telegram_connect: 'Teilen von Socials / Codes / Wallet', selling_accounts: 'Account-Verkauf',
      toxic: 'Toxisches Verhalten', racism: 'Rassismus', hate_speech: 'Hate Speech', chat_jumping: 'Chat Jumping',
      drug_talk: 'Drogen-Talk', illegal_talk: 'Illegale Themen', inappropriate_talk: 'Unangemessene Themen', fake_trivia: 'Fake Trivia',
      suicidal: 'Suizid-Thema', addiction: 'Sucht-Thema', advertising_streamers: 'Streamer-Werbung',
      politics: 'Politik im Chat', religion: 'Religion im Chat', other_casinos: 'Nennen anderer Casinos',
      chat_bot: 'Chat-Bot-Nutzung', fake_information: 'Verbreiten von Falschinformationen',
      account_sharing: 'Account Sharing'
    };
    // Kurzformen, wenn die Zeile mit mehreren Gründen sonst nicht in den Chat passt
    const shortLabels = {
      passive_begging: 'Passives Betteln', begging: 'Betteln', tag_spamming: 'Tag-Spam', commenting_rains: 'Rain-Kommentar',
      caps: 'Caps', spam: 'Spam', low_quality: 'Low Quality Chat', wrong_language: 'Falsche Sprache',
      telegram_connect: 'Socials / Codes', toxic: 'Toxic', drug_talk: 'Drogen', illegal_talk: 'Illegales', inappropriate_talk: 'Unangemessener Talk',
      suicidal: 'Suizid', addiction: 'Sucht', politics: 'Politik', religion: 'Religion', other_casinos: 'Andere Casinos',
      chat_bot: 'Chat Bot', fake_information: 'Fake-Info'
    };
    const selected = VIOLATIONS.filter((v) => violationIds.includes(v.id) &&
      !(v.id === 'spam' && violationIds.includes('low_quality')));
    const labels = selected.map((v) => chatLabels[v.id] || v.label);
    // Private extra notes stay in mute history when checkbox reasons are available.
    const saved = savedMuteMessageParts(reason);
    const manualReason = saved ? [saved.note, saved.rules].filter(Boolean).join(' | ') : String(reason || '');
    const fallback = manualReason.replace(/^@[\w.-]+\s*/, '').replace(/^Muted!\s*/i, '')
      .replace(/\s*[-→]+>?.*Deutsche Chatregeln.*$/i, '').trim();
    const body = labels.join('; ') || fallback;
    const user = String(username || '').replace(/^@+/, '').trim();
    const link = rulesLink || 'https://stakecommunity.com/topic/119796-deutsche-chat-regeln/#comment-2423075';
    const arrow = violationIds.includes('low_quality') ? '->' : ' ->';
    const line = (text, title = '📜Deutsche Chatregeln📜 ') => `${user ? '@' + user + ' ' : ''}Muted! ${text}${arrow} ${title}${link}`;
    const full = line(body);
    if (full.length <= CHAT_MAX_LEN || !labels.length) return full;
    // Zu lang: erst kürzere Gründe, dann ohne Titel vor dem Link, zuletzt hintere Gründe weglassen.
    // Im gespeicherten Mute-Grund stehen immer alle.
    const short = selected.map((v) => shortLabels[v.id] || chatLabels[v.id] || v.label);
    if (line(short.join('; ')).length <= CHAT_MAX_LEN) return line(short.join('; '));
    for (let n = short.length; n > 1; n--) {
      const text = short.slice(0, n).join('; ') + (n < short.length ? ' u. a.' : '');
      if (line(text, '').length <= CHAT_MAX_LEN) return line(text, '');
    }
    return line(short[0] + (short.length > 1 ? ' u. a.' : ''), '');
  }

  global.StakeModPolicy = {
    POLICY_CATEGORIES, VIOLATIONS, DURATION_OPTIONS, minutesToLabel, minutesToDurationString,
    getSuggestedMinutes, detectedReasonToViolations, categoriesForViolations,
    detectedReasonsToCategories, detectedReasonToCategory, countStrikesInCategory,
    classifyHistoricalReason, historyDurationMinutes, getCategorySuggestion, getMuteSuggestion, buildMuteMessage, buildMuteChatText
  };
})(typeof window !== 'undefined' ? window : global);
