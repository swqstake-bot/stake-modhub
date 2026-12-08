const { normalizeText, foldGermanUmlauts } = require('./dedupe');

function fold(text) {
  return foldGermanUmlauts(normalizeText(text));
}

const TARGET_RE = /\b(?:du|dich|dir|dein\w*|ihr|euch|eure?)\b/;
const SELF_RE =
  /\bich\s+(?:bin\s+)?(?:(?:so\s+)?(?:ein|n|nen)\s+)?(?:\w+\s+)?(?:mongo|idiot|opfer|lappen|spast|depp)\b|\bwie\s+(?:ein|n)\s+(?:idiot|mongo|opfer|depp)\b/;
const SLUR_RE = /hurr?en|hurens|hua?n?sohn|hurnsohn|spast|spasti|schwuchtel|missgeburt|\bmongo\b|behindert(?:er|e)?\s+(?:hund|kind|typ|opfer)/;
const MILD_RE =
  /\bfotz\w*|wichser|\bnutte\w*|bastard|arschloch|\bfick\w*|\w*fuck\w*|idiot|\bopfer\b|\bkacke\b|scheiss\w*|penis|\bmose\b|koep?gi|schwanz|dummer?\s+hund|\blappen\b|\bhs\b/g;

// Über Dritte: „wheely ist echt eine Fotze“, „wegen wheely der fotze“
const THIRD_RE =
  /\b(?:ist|sind|war|bleibt)\s+(?:\w+\s+){0,2}(?:eine?|n|nen|so\s+ne?)\s+(?:\w+\s+)?(?:fotze|hurensohn|wichser|bastard|arschloch|missgeburt|spast|schlampe|nutte|hurenkind)\b|\b(?:der|die|diese[rs]?)\s+(?:dreckige\s+|kleine\s+)?(?:fotze|schlampe|missgeburt|wichser|hurensohn)\b/;
// Hass/Rassismus (Mute-Timer: Racism/Hate speech)
const HATE_RE =
  /\b(?:dreckige?[rn]?|scheiss|drecks)\s*jud(?:e|en)\b|\bjuu+de|\byahudi|untermensch|\bsieg\s*heil|\bheil\s+hitler|\bkanacke?n?\b|\bneger\b|\bzigeuner\w*|\bjudensau|\bvergas(?:en|t)\b/;
// Todeswünsche/Drohungen
const THREAT_RE =
  /\bhoffentlich\b.{0,40}\b(?:stirbt|stirbst|verreckt|verreckst|unfall|verkehrsunfall|krebs)\b|\bsollst?\s+(?:\w+\s+){0,2}(?:verrecken|sterben|krebs)\b|\b(?:verreck|stirb)\s+(?:doch|endlich|einfach)\b|\btoete\s+(?:dich|euch|ihn|sie|eddie?|eddy)\b|\bkill\s+(?:yourself|urself|you)\b/;

/** Ziel direkt vor oder nach dem Wort: „du …“, „… dich“, „@Name …“. */
function nearTarget(t, idx, len) {
  const before = t.slice(Math.max(0, idx - 24), idx);
  const after = t.slice(idx + len, idx + len + 14);
  if (/\b(?:ich|i)\s+$/.test(before)) return false;
  // Ausrufe statt Angriff: „ach du Scheiße“, „oh du Kacke“, „ohne scheiss“ (= ehrlich)
  if (/\b(?:ach|oh|ohh|och)\s+du\s+$|\bohne\s+$/.test(before)) return false;
  if (TARGET_RE.test(before) || /^\W*(?:du|dich|dir|ihr|euch)\b/.test(after)) return true;
  // „@Name fucking 3 scatter“, „@Name scheissspiel“: Verstärker/Wortteil, kein Angriff auf den Namen
  if (/ing$|^scheiss\w{2,}/.test(t.slice(idx, idx + len))) return false;
  if (/^\W*(?:drauf|egal)\b/.test(after)) return false;
  return /@\w+\W*(?:\w+\W+)?$/.test(before);
}

/**
 * Kalibriert an 19 Toxic-Mutes aus Chatlogs-Studie (447k Msgs), nachgeschärft an 1,2 Mio Nachrichten (Dez. 2026).
 * Milde Wörter („scheiss“, „idiot“, „fuck“) zählen nur voll, wenn das Ziel direkt daneben steht
 * („du …“, „… dich“, „@Name …“) — ein @Name irgendwo im Satz reicht nicht mehr (Prüfrunde: 8/Tag Fehlalarme).
 * Neu: Beleidigungen über Dritte, Hass/Rassismus (Mute-Timer: Racism/Hate speech), Todeswünsche,
 * gesperrte Buchstaben („u n t e r m e n s c h“), „bist du dumm“, „deiner Mutter“.
 */
function scoreToxicMessage(text) {
  const raw = normalizeText(text);
  if (!raw) return { score: 0, hits: [] };
  // „U n t e r m e n s c h“ → „untermensch“ (Buchstaben mit Leerzeichen dazwischen)
  const t = fold(raw).replace(/\b(?:\w\s){3,}\w\b/g, (m) => m.replace(/\s/g, ''));
  const hits = [];
  let score = 0;

  const self = SELF_RE.test(t);
  if (SLUR_RE.test(t) && !self) {
    score += 2;
    hits.push('beleidigung');
  } else if (THIRD_RE.test(t) || /\bbist\s+du\s+(?:so\s+|echt\s+|eigentlich\s+)?(?:dumm|behindert|bescheuert|bloed|hohl)\b|\bdu\s+bist\s+(?:(?:so|echt|eigentlich|ja|doch|einfach|voll|richtig)\s+)*(?:dumm|behindert|bescheuert|bloed|hohl)\b/.test(t)) {
    score += 2;
    hits.push('beleidigung');
  } else {
    MILD_RE.lastIndex = 0;
    let m;
    let found = false;
    let dir = false;
    while ((m = MILD_RE.exec(t))) {
      found = true;
      if (nearTarget(t, m.index, m[0].length)) dir = true;
    }
    if (dir && !self) {
      score += 2;
      hits.push('beleidigung');
    } else if (found || /\bamk\b|\bleck\s+mich\b/.test(t)) {
      score += 1;
      hits.push('mild');
    }
  }
  if (
    /\bstfu\b|halt(?:\s+(?:dein|die|deine))?\s*(?:maul|fresse|schnauze|klappe)\b|\bfresse\s+du\b|\bklappe\s+(?:zu|halten)\b|verpiss|hau\s+ab|leck.*eier|elendiger|fick\s+(?:dich|deine|eure)|fickt\s+eure|fuck\s+(?:you|u|off)|(?:deine[rm]?|eure[rm]?)\s+(?:mutter|mudda|mudder|mum|mama)\b/i.test(
      t
    )
  ) {
    score += 2;
    hits.push('aggressiv');
  }
  if (/\beddie\b/.test(t) && /huren|bastard|scheis|fick|idiot|nutte/.test(t)) {
    score += 2;
    hits.push('eddie-toxic');
  }
  if (!hits.includes('beleidigung') && /\b(?:du|ihr)\s+(?:(?!(?:ein|eine|einen|den|deinen|nen|n|keinen|kein|meinen|auch|einen|hast|habt|hattest|bist|seid|mit|wie)\b)\w+\s+){0,2}hunde?\b|\bso\s+ein\s+hund\b/.test(t)) {
    score += 2;
    hits.push('hund');
  }
  if (/\bhundesohn|kleinene?\s+huren|gesindel/.test(t)) {
    score += 2;
    hits.push('schwere-beleidigung');
  }
  if (HATE_RE.test(t)) {
    score += 2;
    hits.push('hass');
  }
  if (THREAT_RE.test(t)) {
    score += 2;
    hits.push('drohung');
  }
  if (/\brtp\b/.test(t) && /scheis|betrug|fake|abzock|manip/.test(t)) {
    score += 1;
    hits.push('rtp-rant');
  }
  if (/\bnix\s+geht|nichts\s+geht|alles\s+schrott|so\s+ein\s+dreck|ekelhaft/.test(t)) {
    score += 1;
    hits.push('negativ');
  }
  if (/@\w+/.test(t) && score > 0) hits.push('mention+insult');

  return { score, hits };
}

function collectToxicStats(messages) {
  let toxicHits = 0;
  let toxicScoreSum = 0;
  const byType = {};

  for (const m of messages) {
    const r = scoreToxicMessage(m.message || '');
    if (r.score <= 0) continue;
    toxicHits++;
    toxicScoreSum += r.score;
    for (const h of r.hits) byType[h] = (byType[h] || 0) + 1;
  }

  const n = messages.length || 1;
  return {
    toxicHits,
    toxicScoreSum,
    toxicRatio: toxicHits / n,
    toxicTypes: byType
  };
}

/** Risiko-Zuschlag 0–32 (kalibriert: toxic p50 ~5.5%, p75 ~12.5%). */
function toxicRiskBonus(stats, totalMessages) {
  if (!stats || totalMessages < 6) return 0;
  let bonus = 0;

  if (stats.toxicRatio >= 0.12) bonus += 22;
  else if (stats.toxicRatio >= 0.06) bonus += 14;
  else if (stats.toxicRatio >= 0.03 && stats.toxicHits >= 2) bonus += 8;

  if (stats.toxicHits >= 4) bonus += 12;
  else if (stats.toxicHits >= 2) bonus += 6;

  if (stats.toxicTypes['schwere-beleidigung']) bonus += 15;
  else if (stats.toxicTypes.beleidigung >= 2) bonus += 8;

  return Math.min(32, bonus);
}

function isLikelyToxicUser(stats, totalMessages) {
  if (totalMessages < 8) return false;
  if (stats.toxicHits >= 2 && stats.toxicRatio >= 0.05) return true;
  if (stats.toxicRatio >= 0.1) return true;
  if (stats.toxicTypes['schwere-beleidigung']) return true;
  return false;
}

module.exports = {
  scoreToxicMessage,
  collectToxicStats,
  toxicRiskBonus,
  isLikelyToxicUser
};
