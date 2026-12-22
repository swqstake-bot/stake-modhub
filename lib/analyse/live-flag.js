const { scoreToxicMessage } = require('./toxic-heuristics');
const { scoreBeggingMessage } = require('./begging-heuristics');
const { isLowQualitySpamMessage, isGzOrBustVariant, emojiMetrics } = require('./low-quality-spam');
const { normalizeText, stripForDedupeKey, isCommunityShort, foldGermanUmlauts } = require('./dedupe');
const { isDrugTalk, isIllegalTalk, isUserTrivia } = require('./inappropriate-talk');
const { normalizeForAutomute, mathAlphaToAscii } = require('../automute-normalize');

const SKIP_KINDS = new Set(['rain', 'tip', 'trivia', 'race', 'bot']);

function shouldSkipUser(username) {
  const u = String(username || '')
    .replace(/^@/, '')
    .trim()
    .toLowerCase();
  if (!u) return true;
  if (u === 'trivia' || u === 'race') return true;
  if (/rain-bot/i.test(u)) return true;
  return false;
}

/**
 * Hilferuf (Suizid, Selbstverletzung, Sucht). Mute-Timer 2026 führt das als eigene Kategorie (30 Tage),
 * das Tool mutet es aber nie selbst: Mods sollen hinschauen und entscheiden.
 * Lernlauf 2 (Dez. 2026) fand solche Nachrichten unmarkiert vor Mutes („bin suizid gefährdet kann wer helfen“).
 */
const HELP_RE =
  /\b(?:suizid\w*|sucizid\w*|suicid\w*|selbstmord\w*|kill\s+myself|end\s+my\s+life|want\s+to\s+die|will\s+(?:nicht\s+mehr\s+leben|sterben)|bring\w*\s+mich\s+um|mich\s+umbringen|ritze\s+mich|spielsucht\w*|gambling\s+addict\w*|bin\s+(?:spiel)?suechtig|meine\s+sucht|sucht\s+(?:helfen|hilfe))\b/;

/**
 * Account-Ankauf/-Verkauf mit Kontaktweg (Lernlauf 3, Dez. 2026: „amibo121“-Werbung, 64 Wegwerf-Accounts,
 * fast immer in Unicode-Fettschrift → vorher 0 % markiert). Text wird wie bei Automute normalisiert.
 */
function isAccountTradeAd(text) {
  const t = normalizeForAutomute(text);
  if (/\bamibo\d+\b/.test(t)) return true;
  const trade = /\b(?:buy|buying|sell|selling|kaufe|kaufen|verkaufe|verkaufen|ankauf)\b[^.!?]{0,40}\b(?:acc|accs|account|accounts|konto|konten)\b/.test(t);
  const contact = /\b(?:discord|dc|telegram|tg|whatsapp|add\s+me|add\s+on|dm\s+me|pm\s+me|schreib\s+mir)\b/.test(t);
  return trade && contact;
}

// Prüfrunde Dez. 2026: „Spielsucht“ fiel meist im Gespräch über andere („Spielsucht ist kein Witz“) →
// zählt nur in Ich-Form. Verbesserungsrunde nach 0.4.105: „Suizid“/„Selbstmord“ ebenfalls nur in Ich-Form
// („irl wäre selbstmord“, „rtp auf suizid gestellt“ waren Fehlalarme); klare Sätze („will sterben“, „bring mich um“) zählen immer.
const HELP_STRONG_RE =
  /\b(?:kill\s+myself|end\s+my\s+life|want\s+to\s+die|will\s+(?:nicht\s+mehr\s+leben|sterben)|bring\w*\s+mich\s+um|mich\s+umbringen|ritze\s+mich|bin\s+(?:spiel)?suechtig|meine\s+(?:spiel)?sucht|sucht\s+(?:helfen|hilfe))\b/;
const FIRST_PERSON_RE = /\b(?:ich|mir|mich|mein\w*|bin|i|my|me|im)\b/;

/**
 * Gesamt-Check Dez. 2026: Gründe, die bisher fast nie markiert wurden (Caps, falsche Sprache,
 * Links/Socials/Telefonnummern, andere Casinos). Gewichte vorsichtig; der Lernlauf misst sie.
 */
function capsInfo(text) {
  let up = 0;
  let letters = 0;
  for (const ch of String(text || '')) {
    const cp = ch.codePointAt(0);
    const mapped = mathAlphaToAscii(cp);
    const c = mapped || ch;
    if (/\p{L}/u.test(c)) {
      letters++;
      if (c !== c.toLowerCase() && c === c.toUpperCase()) up++;
    }
  }
  return { letters, ratio: letters ? up / letters : 0 };
}

function isCapsShout(rawText) {
  const text = String(rawText || '').replace(/@\S+/g, ' '); // Namen zählen nicht mit
  const { letters, ratio } = capsInfo(text);
  if (letters < 12 || ratio < 0.75) return false;
  // Lachen/Buchstabenflut („HAHAHAHA“, „100KKKKAAAA“) und Kontostand-Zeilen („€0.00 USDT …“) sind kein Schreien
  const word = normalizeForAutomute(text).replace(/[^a-z]/g, '');
  if (new Set(word).size < 6) return false;
  if (/(?:\d[.,]\d{2}\s*(?:usdt|btc|eth|ltc|sol|doge|bch|xrp|trx|eos)\b.*){3,}/i.test(String(text))) return false;
  return true;
}

// „ne“, „amk“, „ben“, „bu“, „ama“ bewusst nicht: im deutschen Chat Alltagswörter.
// Schriften, die im deutschen Chat nie Deutsch sind (Kyrillisch, Arabisch, Hebräisch, Thai, CJK, Devanagari)
const FOREIGN_SCRIPT_RE = /[\u0400-\u04FF\u0590-\u05FF\u0600-\u06FF\u0900-\u097F\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/g;
const TURKISH_RE = /[şğıİŞĞ]/g;
const TURKISH_WORDS_RE = /\b(?:abi|kardes|kardeş|nasil|nasıl|neden|tamam|evet|hayir|hayır|kanka|bir|iyi|cok|çok|yok|şu|değil|degil|lan|gardaş|gardas)\b/gi;

function isWrongLanguage(text) {
  const raw = String(text || '');
  const foreign = (raw.match(FOREIGN_SCRIPT_RE) || []).length;
  if (foreign >= 3) return true;
  const tr = (raw.match(TURKISH_RE) || []).length;
  const trWords = (raw.match(TURKISH_WORDS_RE) || []).length;
  return tr >= 2 || (tr >= 1 && trWords >= 2) || trWords >= 4;
}

const OTHER_CASINO_RE =
  /\b(?:roobet|rollbit|bc\.?game|bcgame|duelbits|gamdom|rainbet|metaspins|thunderpick|cloudbet|1xbet|mystake|bitstarz|csgo500|chips\.gg|shuffle\.com|winna|razed\.com|jackbit|betfury|bustabit|wildcoins|vave|crashino|lucky\s*block|solcasino|tg\.casino|empire\.io|csgoempire)\b/;

function mentionsOtherCasino(text) {
  return OTHER_CASINO_RE.test(normalizeForAutomute(text));
}

// Lernlauf 6: 86 % der Link-Treffer waren harmlos (stakecommunity.com, Wett-Links „casino:5001…“,
// Screenshots, YouTube) → ausgenommen; Lernlauf 7: auch Spiel-Replays, Stake-Spiegel, Audio, Reddit, X; Telefonnummern brauchen eine Grenze davor.
const HARMLESS_HOST_RE =
  /^(?:[\w-]+\.)*(?:stake\.(?:com|bet|eu|us|ac|games|pet)|stakecommunity\.com|prnt\.sc|prntscr\.com|gyazo\.com|ibb\.co|i\.ibb\.co|imgur\.com|i\.imgur\.com|youtube\.com|youtu\.be|m\.youtube\.com|lightshot\.com|kick\.com|twitch\.tv|ppreplaylink\.net|nolimitcity\.com|hacksawgaming\.com|stake\d*\.com|staketr\.com|itsallatstake\.com|stakearchive\.com|stakecruncher\.com|soundcloud\.com|on\.soundcloud\.com|vocaroo\.com|voca\.ro|open\.spotify\.com|spotify\.com|suno\.com|reddit\.com|i\.redd\.it|redd\.it|x\.com|twitter\.com|directupload\.eu)$/;
const CONTACT_HOST_RE = /^(?:t\.me|telegram\.me|discord\.gg|discord\.com|wa\.me|chat\.whatsapp\.com|bit\.ly|tinyurl\.com)$/;

function hostsIn(t) {
  const out = [];
  const re = /\b(?:https?:\/\/|www\.)([^\s/?#]+)/g;
  let m;
  while ((m = re.exec(t))) out.push(m[1].replace(/^www\./, '').replace(/[),.!?]+$/, ''));
  return out;
}

function hasContactOrLink(text) {
  // „00000000000000“ ist keine Telefonnummer: Ziffernketten aus nur einer Ziffer vorher entfernen
  const t = normalizeForAutomute(text).replace(/\bcasino:\d{6,}\b/g, ' ').replace(/\b(\d)\1{6,}\b/g, ' ');
  const hosts = hostsIn(t);
  if (hosts.some((h) => CONTACT_HOST_RE.test(h) || !HARMLESS_HOST_RE.test(h))) return true;
  if (/(?:^|[\s(])(?:t\.me|wa\.me|discord\.gg|bit\.ly)\/\S+/.test(t)) return true;
  if (/(?:^|[\s:(])(?:\+|00)\d{2}[\s-]?\d{2,4}[\s-]?\d{3,}[\s-]?\d{2,}/.test(t) || /(?:^|[\s:(])01[5-7]\d[\s-]?\d{6,8}\b/.test(t)) return true;
  return /\b(?:telegram|insta(?:gram)?|snap(?:chat)?|whatsapp|tiktok|onlyfans|discord)\b[^.!?]{0,25}(?:@\w{3,}|:\s*\w{4,}|\badd\b|\bschreib\b|\bmelde?\b)/.test(t);
}

function isHelpCry(text) {
  const t = foldGermanUmlauts(String(text || '').toLowerCase());
  if (HELP_STRONG_RE.test(t)) return true;
  return HELP_RE.test(t) && FIRST_PERSON_RE.test(t);
}

/** Viele Nachrichten in kurzer Zeit (Flut), unabhängig vom Inhalt. */
function floodLevel(recentTimesMs) {
  const times = (recentTimesMs || []).filter((x) => Number.isFinite(x));
  if (times.length < 5) return 0;
  const last = times[times.length - 1];
  const in60 = times.filter((x) => last - x <= 60000).length;
  if (in60 >= 8) return 2;
  if (in60 >= 5) return 1;
  return 0;
}

const REPEAT_WINDOW_MS = 30 * 60 * 1000;

/** Wie oft der Text der letzten (aktuellen) Zeile im Zeitfenster vorkommt, ihn selbst eingeschlossen. */
function repeatsCurrent(recentTexts, recentTimesMs) {
  const list = recentTexts || [];
  if (list.length < 3) return 0;
  const last = list.length - 1;
  const cur = normalizeText(list[last]);
  if (!cur || isCommunityShort(cur)) return 0;
  const key = stripForDedupeKey(cur);
  if (!key) return 0;
  const times = recentTimesMs || [];
  const aligned = times.length === list.length;
  const now = aligned ? times[last] : NaN;
  let n = 0;
  for (let i = 0; i <= last; i++) {
    if (Number.isFinite(now) && Number.isFinite(times[i]) && now - times[i] > REPEAT_WINDOW_MS) continue;
    const t = normalizeText(list[i]);
    if (t && stripForDedupeKey(t) === key) n++;
  }
  return n;
}

function scoreRollingSignals(recentTexts, recentTimesMs) {
  const texts = (recentTexts || []).map((t) => normalizeText(t)).filter(Boolean);
  const tags = [];
  let score = 0;

  const flood = floodLevel(recentTimesMs);
  if (flood) {
    tags.push('Flut');
    score += flood === 2 ? 4 : 2;
  }
  // Wdh: nur wenn die AKTUELLE Nachricht sich in den letzten 30 Min. mind. 3× wiederholt (30 Min. getestet: gleiche Fehlalarme wie 10 Min., etwas mehr Treffer).
  // Prüfrunde Dez. 2026: die alte Regel (irgendein Text 3× in den letzten 30 Zeilen, egal wann) markierte
  // Stammuser stundenlang weiter (~45 Fehlalarme/Tag bei nie gemuteten Usern).
  if (repeatsCurrent(recentTexts, recentTimesMs) >= 3) {
    tags.push('Wdh');
    score += 3;
  }
  if (texts.length < 4) return { tags, score };

  let gz = 0;
  for (const text of texts) {
    if (isGzOrBustVariant(text)) gz++;
  }
  const gzRatio = gz / texts.length;
  // Auswertung Dez. 2026: GZ-Flut allein ist vor Mutes kaum häufiger als sonst (1,5×) → zählt nur zusammen mit anderem
  if (gz >= 4 && gzRatio >= 0.35) {
    tags.push('GZ-Spam');
    score += gz >= 6 && gzRatio >= 0.6 ? 4 : 3;
  }

  return { tags, score };
}

/**
 * Live-Heuristik für einzelne Chat-Zeilen (Hub-Spalte „Auffällig“).
 * @param {object} input
 * @returns {null|{ tags: string[], score: number, primary: string, label: string }}
 */
function scoreLiveMessage(input = {}) {
  const {
    username,
    message,
    kind,
    recentTexts = [],
    recentTimesMs = [],
    mutedLocal = false,
    warnedLocal = false,
    veri2 = false,
    isModUser = false
  } = input;

  if (isModUser || shouldSkipUser(username)) return null;
  if (SKIP_KINDS.has(kind)) return null;

  const text = normalizeText(message);
  if (!text) return null;

  const tags = [];
  let score = 0;
  let primary = '';

  if (isAccountTradeAd(text)) {
    tags.push('Werbung');
    score += 6;
    primary = 'Werbung';
  }

  if (!tags.includes('Werbung') && hasContactOrLink(text)) {
    tags.push('Link');
    score += 4;
    if (!primary) primary = 'Werbung';
  }
  if (mentionsOtherCasino(text)) {
    tags.push('Casino');
    score += 4; // nach 0.4.105: 32× häufiger vor Mutes, 0,1/Tag sonst → allein markierbar
    if (!primary) primary = 'Werbung';
  }
  if (isWrongLanguage(text)) {
    tags.push('Sprache');
    score += 4; // nach 0.4.105: mit +3 blieb der Tag allein immer unter der Schwelle
    if (!primary) primary = 'Sprache';
  }
  if (isCapsShout(text)) {
    tags.push('Caps');
    score += 2;
  }

  if (isHelpCry(text)) {
    tags.push('Hilfe');
    score += 4;
    if (!primary) primary = 'Hilfe';
  }

  const tox = scoreToxicMessage(text);
  // Nach 0.4.105: „mild“ + „rtp-rant“/„negativ“ („30% rtp ist doch frech scheisse“) reicht nicht mehr,
  // es braucht einen echten Angriff, Hass oder eine Drohung.
  const TOX_STRONG = ['beleidigung', 'aggressiv', 'eddie-toxic', 'hund', 'schwere-beleidigung', 'hass', 'drohung'];
  if ((tox.score >= 2 && tox.hits.some((h) => TOX_STRONG.includes(h))) || tox.hits.includes('schwere-beleidigung')) {
    tags.push('Toxic');
    score += Math.max(4, tox.score * 4);
    if (!primary || primary === 'Toxic') primary = 'Toxic';
  }

  const beg = scoreBeggingMessage(text);
  if (beg.score >= 2) {
    tags.push('Bettel');
    score += beg.score * 3;
    if (!primary || (primary === 'Toxic' && beg.score * 3 >= score / 2)) primary = 'Bettel';
  }

  // Mute-Timer 2026: Drogen-/Illegales-Talk (ab 1 Tag) und Fake Trivia (ab 1 Std); nur Hinweis, Mod entscheidet
  for (const [tag, hit] of [['Drogen', isDrugTalk(text)], ['Illegal', isIllegalTalk(text)], ['Trivia', isUserTrivia(text)]]) {
    if (!hit) continue;
    tags.push(tag);
    score += 4;
    if (!primary) primary = 'Talk';
  }

  const em = emojiMetrics(text);
  if (em.isFlood) {
    tags.push('Emoji');
    score += 3;
    if (!primary) primary = 'Spam';
  }

  if (isLowQualitySpamMessage(text) && !isCommunityShort(text) && !isGzOrBustVariant(text)) {
    if (text.length <= 5) {
      tags.push('Kurz');
      score += 2;
      if (!primary) primary = 'Spam';
    }
  }

  const rolling = scoreRollingSignals(recentTexts, recentTimesMs);
  for (const t of rolling.tags) {
    if (!tags.includes(t)) tags.push(t);
  }
  score += rolling.score;
  if (rolling.tags.includes('GZ-Spam') && !primary) primary = 'Spam';
  if (rolling.tags.includes('Wdh') && !primary) primary = 'Spam';
  if (rolling.tags.includes('Flut') && !primary) primary = 'Spam';
  if (tags.includes('Caps') && !primary) primary = 'Spam';

  if (mutedLocal || warnedLocal) {
    tags.push('Repeat');
    score += 5;
    if (!primary) primary = 'Repeat';
  }

  if (veri2 && tags.length) score += 1;

  if (!tags.length || score < 4) return null;

  return {
    tags,
    score,
    primary: primary || tags[0],
    label: tags.slice(0, 3).join(' · ')
  };
}

module.exports = {
  scoreLiveMessage,
  shouldSkipUser,
  scoreRollingSignals,
  isHelpCry,
  isAccountTradeAd,
  isDrugTalk,
  isIllegalTalk,
  isUserTrivia,
  isCapsShout,
  isWrongLanguage,
  mentionsOtherCasino,
  hasContactOrLink,
  floodLevel
};
