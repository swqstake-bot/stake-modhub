const { normalizeForAutomute } = require('../automute-normalize');
const { foldGermanUmlauts } = require('./dedupe');

/**
 * Mute-Timer 2026 „Inappropriate talk (drug talk, talking about illegal activities …)“ und „Fake trivia“.
 * Wörter an rund 1,28 Mio. Chat-Nachrichten geprüft (Juni–Dez. 2026). Bewusst NICHT dabei, weil fast immer
 * harmlos: high, breit, dicht, drauf, stoff, ziehen, dealer, trip, pilze, speed, keta allein (Spitzname),
 * klauen, hacken, Waffen, Sex-Wörter. Es wird nur markiert, muten entscheidet immer der Mod.
 */
function prepare(text) {
  // Umlaute vor dem Normalisieren falten, NFKD würde aus „ä“ ein „a“ machen
  return normalizeForAutomute(foldGermanUmlauts(String(text || '').toLowerCase().normalize('NFC')))
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/@[\w.-]+/g, ' ');
}

// Spiele, Namen und klare Absagen, die sonst mitzählen würden
const HARMLESS_RE =
  /\b(?:bekiffte\w*|kiffer\w*)\s+(?:\w+\s+)?schnecke\w*|\bkeine\s+macht\s+den\s+drogen\b|\bweed\s*coins?\b|\bheroin\s*hero\w*|\bkerstin\s+ott\b|\bcrystal\s*ball\w*|\bpep\s+guardiola\b|\bjoint\s+(?:venture|mein\w*|den|dem|unse\w*|discord|dc)\b|\b(?:nein\s+zu|sag\s+nein\s+zu|kein\w*|ohne|gegen|no|say\s+no\s+to)\s+(?:drogen|drugs?)\b/g;

const DRUG_RE = new RegExp(
  [
    '\\bdrogen\\w*', '\\bdrugs?\\b', '\\b(?:be)?kiff(?:e|en|er|t|te|ten|st|a|n)?\\b', '\\bgekifft\\b',
    '\\bkoks(?:en|er|t|nase|nasen)?\\b', '\\bgekokst\\b', '\\bkokain\\w*', '\\bcocain\\w*', '\\bjoints?\\b', '\\bweed\\b', '\\bstoned\\b',
    '\\bhasch?isch\\b', '\\bhaschich\\b', '\\bhaschkeks\\w*', '\\bcannabis\\w*', '\\bmarihuana\\b', '\\bmarijuana\\b', '\\bthc\\b',
    '\\bbubatz\\w*', '\\bott\\b', '\\bmdma\\b', '\\bxtc\\b', '\\becstasy\\b', '\\blsd\\b', '\\bheroin\\b',
    '\\b(?:crystal\\s*)?meth\\b', '\\bamphe\\w*', '\\bpep\\b', '\\bketamin\\b', '\\b(?:auf|bisschen|paar)\\s+keta\\b', '\\bketa\\s+lines?\\b',
    '\\bxanax\\b', '\\bxannys?\\b', '\\bbenzos?\\b', '\\btilidin\\w*', '\\btramadol\\b',
    '\\bnase\\s+(?:ziehen|gezogen|zieh)\\b', '\\blines?\\s+(?:ziehen|gezogen|zieh|koks|speed)\\b',
    '\\bgras\\s+(?:rauchen|geraucht|gekauft|kaufen|holen)\\b', '\\brauch\\w*\\s+(?:\\w+\\s+){0,2}gras\\b'
  ].join('|')
);

// „Falschgeld“ allein ist meist Erzählung oder Witz → nur mit eigener Absicht (bezahlen, kaufen, mein …)
const ILLEGAL_RE =
  /\b(?:mein|unser)\w*\s+falschgeld\b|\b(?:bezahl\w*|zahlst?|zahlen|ausgeben|kauf\w*|verkauf\w*|besorg\w*)\b.{0,40}\bfalschgeld\b|\bfalschgeld\b.{0,20}\b(?:bezahl\w*|ausgeben|kaufen|verkauf\w*|besorg\w*|loswerden)\b|\b(?:mein|unser)\w*\s+schwarzgeld\b|\bschwarzgeld\s+(?:los\w*|wasch\w*)|\b(?:gestohlene|geklaute)\w*\s+(?:kredit)?karten?\b|\bcarding\b/;

function isDrugTalk(text) {
  return DRUG_RE.test(prepare(text).replace(HARMLESS_RE, ' '));
}

function isIllegalTalk(text) {
  return ILLEGAL_RE.test(prepare(text));
}

/** User ruft selbst eine Trivia mit Preis aus („10 Euro Trivia - …“). Ob gezahlt wird, muss der Mod prüfen. */
const AMOUNT = '(?:\\d+(?:[.,]\\d+)?\\s*(?:€|\\$|euro|eur|dollar|usd)|[€$]\\s*\\d+(?:[.,]\\d+)?)';
const USER_TRIVIA_RE = new RegExp(`(?:^\\W*|[.!]\\s*)${AMOUNT}\\s*trivia+\\b|^\\W*trivia+\\s*:?\\s*${AMOUNT}`);

function isUserTrivia(text) {
  const t = prepare(text).trim();
  if (!USER_TRIVIA_RE.test(t)) return false;
  // Ausrufung = danach folgt noch die Frage; „5€ trivia gewonnen“, „10$ trivia?“ sind keine
  const rest = t.replace(USER_TRIVIA_RE, ' ').replace(/[^\p{L}\d\s]/gu, ' ').trim();
  return rest.split(/\s+/).length >= 3 && !/\b(?:gewonnen|won|verpasst|gabs|gab|danke|bekommen|war\s+(?:das|die|eine?))\b/.test(rest);
}

module.exports = { isDrugTalk, isIllegalTalk, isUserTrivia };
