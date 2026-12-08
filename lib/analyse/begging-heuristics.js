const { normalizeText, foldGermanUmlauts } = require('./dedupe');

function fold(text) {
  return foldGermanUmlauts(normalizeText(text).toLowerCase());
}

function scoreBeggingMessage(text) {
  const raw = normalizeText(text);
  if (!raw) return { score: 0, hits: [] };
  const t = fold(raw);
  const hits = [];
  let score = 0;

  // Stichprobe Lernlauf 4 (Dez. 2026): Tip-Quittungen („Spende erhalten … Sie haben €X von … erhalten“,
  // „Gesendete Spenden“) und Leute, die selbst etwas geben, sind kein Betteln.
  if (/\bspende\w*\s+erhalten\b|\bsie\s+haben\b.{0,40}\berhalten\b|\bgesendete\s+spende|\byou\s+(?:have\s+)?received\b/.test(t)) {
    return { score: 0, hits: ['quittung'] };
  }
  const gives =
    /\b(?:i'?ll|i\s+will|i\s+can|let\s+me)\s+(?:send|tip|give)\s+(?:you|u|ya)\b/.test(t) ||
    /\bich\s+(?:schick\w*|tipp\w*|geb\w*|spend\w*|send\w*)\s+(?:dir|euch|ihm|ihr)\b/.test(t);
  if (gives) return { score: 0, hits: ['gibt-selbst'] };

  if (
    /\b(?:bitte|pls|please)\s+(?:rain|regen|tip|tips|spende|geld|coins?)\b/.test(t) ||
    /\b(?:rain|regen|tip)\s+bitte\b/.test(t)
  ) {
    score += 2;
    hits.push('rain-tip');
  }
  if (/\b(?:kann|koenn|könnt)\s+(?:mir|jemand|einer|wer)\s/.test(t) && /tip|rain|geld|spende|borg/.test(t)) {
    score += 2;
    hits.push('direkt-bettel');
  }
  if (/\b(?:borg|borgen|leihen|loan|brauche?\s+geld|kein\s+geld)\b/.test(t)) {
    score += 2;
    hits.push('geld-bettel');
  }
  if (/\bpassive\s+begging\b/.test(t)) {
    score += 3;
    hits.push('passiv');
  }
  if (/<3\s+wen?\s+du\s+tip/.test(t) || /<3\s+wenn\s+du\s+tip/.test(t)) {
    score += 2;
    hits.push('herz-tip');
  }
  if (/\b(?:jemand|wer)\s+(?:tip|rain|spend)/.test(t)) {
    score += 1;
    hits.push('crowd-tip');
  }
  if (/@\w+/.test(t) && /\b(?:tip|rain|spende|gib|geben)\b/.test(t)) {
    score += 1;
    hits.push('mention-bettel');
  }

  // Gelernt aus 1,2 Mio Chat-Nachrichten (Dez. 2026): Muster vor Mutes, die vorher nie markiert wurden
  const amount = /(?:[$€]\s?\d+(?:[.,]\d+)?|\b\d+(?:[.,]\d+)?\s?(?:[$€]|euro|eur|dollar|dollars|usd|usdt|cent|ct)(?![a-z]))/.test(t);
  const askVerb =
    /\b(?:send|give|gift|tip|spare|invest|lend|schick\w*|gift\w*|tipp\w*|ueberweis\w*|gib|geben|leih\w*|borg\w*)\b/.test(t) ||
    /\bcan\s+i\s+(?:get|have)\b/.test(t);
  const crowd = /\b(?:anyone|someone|somebody|pls|plz|please|bitte|jemand|jmd|einer|wer)\b/.test(t);
  const toMe = /\b(?:mir|me|my|mich)\b/.test(t);
  const short = t.split(/\s+/).filter(Boolean).length <= 4;
  const ask = askVerb || (crowd && (toMe || short));
  if (amount && ask) {
    score += 2;
    hits.push('betrag-bettel');
  }
  if (/\b(?:send|give|gift|tip|lend)\s+(?:me|mir)\b/.test(t) || /\b(?:help|helft|hilf)\s+(?:me|mir)\b/.test(t)) {
    score += 2;
    hits.push('en-direkt');
  }
  if (/\b(?:anyone|someone|somebody|any1)\b/.test(t) && /\b(?:send|tip|help|give|spare|invest|gift|need|money|dollar|cash)\b/.test(t)) {
    score += 2;
    hits.push('en-crowd');
  }
  if (/\b(?:i|we)\s+(?:really\s+)?need\b/.test(t) && /\b(?:money|help|tip|dollar|cash|\$|wager|wagar|medicine)\b/.test(t)) {
    score += 2;
    hits.push('en-need');
  }
  if (/\b(?:tip|tips|rain)\s+(?:pls|plz|please|bitte)\b/.test(t) || /\bneed\s+(?:a\s+|some\s+)?(?:tip|tips|rain|help)\b/.test(t)) {
    score += 2;
    hits.push('tip-bitte');
  }
  if (/\bwo\s+(?:bleibt\s+|ist\s+)?(?:die\s+|meine\s+)?rettung\b/.test(t) || /^\W*rettung\W*$/.test(t)) {
    score += 2;
    hits.push('rettung');
  }
  if (/\bspende\b/.test(t) && /\b(?:mir|jemand|jmd|wer|einer|gib|geben|kleine|bitte)\b/.test(t)) {
    score += 2;
    hits.push('spende');
  }
  if (/\bspendable\s+hosen\b/.test(t) || /\b(?:hat|haette)\s+(?:jemand|jmd|wer|einer)\b.*\b(?:geld|euro|€|\$|spendabel)/.test(t)) {
    score += 2;
    hits.push('hat-jemand');
  }
  if (/\balles\s+verloren\b/.test(t) && /\b(?:bitte|helfen|hilf|spende\w*|kann|jemand|wer|euro|€|\$)\b/.test(t)) {
    score += 2;
    hits.push('verloren-bettel');
  }

  // Lernlauf 2 (Dez. 2026): „wer schickt Geld“, „wenn mir jemand 10 Euro schickt“, „will mir wer 20 Cent schicken“
  const money = amount || /\b(?:geld|kohle|euro|cent|paar|bisschen|zehner|fuenfer|hunderter|hundert|fuenfzig|zwanzig|zehn)\b/.test(t);
  const someone = /\b(?:jemand|jmd|wer|einer|irgendwer|irgendwem)\b/.test(t);
  if (/\bschick\w*\b/.test(t) && !hits.includes('betrag-bettel') && (money ? someone || toMe : someone && toMe && /\b(?:was|etwas|bissl|bisschen)\b/.test(t))) {
    score += 2;
    hits.push('schick-bettel');
  }
  if (/\bwill\s+mir\s+(?:wer|jemand|jmd|einer)\b/.test(t) && !hits.includes('schick-bettel') && !hits.includes('betrag-bettel')) {
    score += 2;
    hits.push('will-mir-wer');
  }


  // Prüfrunde vor Upload (Dez. 2026): Muster aus Bettel-Mutes, die bisher nicht markiert wurden
  const someoneAny = /\b(?:jemand\w*|jmd|wer|einer|irgendwer|irgendwem|anyone|someone|somebody|any1)\b/.test(t);
  if (/\b(?:goennt|goennst|goenn)\s+(?:mir\s+|uns\s+)?(?:mal\s+)?(?:wer|jemand\w*|jmd|einer)\b|\bwer\s+goennt\b|\bgoennt?\s+(?:mir|uns)\s+(?:wer|jemand|jmd|einer|mal|was|nen|einen)\b/.test(t)) {
    score += 2;
    hits.push('goennt-wer');
  }
  if (/\b(?:hunni|hunderter|zehner|10er|20er|50er|fuffi|fuenfer|euro|€|\$)\s+zu\s*viel\b/.test(t)) {
    score += 2;
    hits.push('zu-viel');
  }
  // „kann mir einer sagen, ab wann man im Chat spenden kann?“ ist eine Frage, kein Betteln
  if (/\bspend\w*\b/.test(t) && toMe && someoneAny && !/\b(?:sagen|erklaeren|wie|wann|wo)\b/.test(t) &&!hits.includes('spende') && !hits.includes('betrag-bettel')) {
    score += 2;
    hits.push('spende-mir');
  }
  if (/\b(?:wer|jemand|jmd|einer)\s+(?:hat|haette)\s+(?:mal\s+)?(?:1|einen|nen|ein|nen\s+kleinen)\s+(?:euro|mark|zehner|10er|hunni|fuffi|dollar|fuenfer|5er)\b|\bwo\s+(?:nen|ein|1)\s+(?:euro|zehner|10er|dollar)\b/.test(t)) {
    score += 2;
    hits.push('wer-hat');
  }
  if (/\bich\s+nehm\w*\s+(?:auch\s+)?(?:gerne?\s+)?(?:was|etwas|einen|nen)\b/.test(t)) {
    score += 2;
    hits.push('nehme-was');
  }
  if (amount && (/\b(?:bruchen|would\s+like)\b|\bhelp\s*with\b/.test(t) || (/\b(?:brauche?|need|needs)\b/.test(t) && (crowd || someoneAny || short))) && !hits.includes('betrag-bettel')) {
    score += 2;
    hits.push('brauche-betrag');
  }
  if (/\bi\s+would\s+like\s+(?:a|one|1|some)\s+(?:dollar|euro|tip|buck)/.test(t)) {
    score += 2;
    hits.push('would-like');
  }
  return { score, hits };
}

function collectBeggingStats(messages) {
  let beggingHits = 0;
  let beggingScoreSum = 0;
  const byType = {};

  for (const m of messages) {
    const r = scoreBeggingMessage(m.message || '');
    if (r.score <= 0) continue;
    beggingHits++;
    beggingScoreSum += r.score;
    for (const h of r.hits) byType[h] = (byType[h] || 0) + 1;
  }

  const n = messages.length || 1;
  return {
    beggingHits,
    beggingScoreSum,
    beggingRatio: beggingHits / n,
    beggingTypes: byType
  };
}

function beggingRiskBonus(stats, totalMessages) {
  if (!stats || totalMessages < 4) return 0;
  let bonus = 0;
  if (stats.beggingRatio >= 0.12) bonus += 18;
  else if (stats.beggingRatio >= 0.06) bonus += 12;
  else if (stats.beggingHits >= 3) bonus += 8;
  if (stats.beggingTypes.passiv) bonus += 10;
  if (stats.beggingTypes['rain-tip'] >= 2) bonus += 6;
  return Math.min(28, bonus);
}

function isLikelyBeggar(stats, totalMessages, ruleBeggingHits = 0) {
  if (totalMessages < 5) return false;
  if (stats.beggingHits >= 2 && stats.beggingRatio >= 0.04) return true;
  if (ruleBeggingHits >= 4 && stats.beggingRatio >= 0.01) return true;
  if (stats.beggingRatio >= 0.08) return true;
  if (stats.beggingTypes.passiv) return true;
  return false;
}

module.exports = {
  scoreBeggingMessage,
  collectBeggingStats,
  beggingRiskBonus,
  isLikelyBeggar
};
