const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scoreBeggingMessage } = require('../lib/analyse/begging-heuristics');
const { scoreToxicMessage } = require('../lib/analyse/toxic-heuristics');
const { scoreLiveMessage, floodLevel } = require('../lib/analyse/live-flag');
const fileLogs = require('../lib/file-logs');
const { parseChatMessage } = require('../lib/chat-message-parse');

test('schicken-Betteln, aber kein Link/Bild schicken', () => {
  assert.ok(scoreBeggingMessage('jungs wer schickt geld').hits.includes('schick-bettel'));
  assert.ok(scoreBeggingMessage('kann mir wer was schicken').hits.includes('schick-bettel'));
  assert.strictEqual(scoreBeggingMessage('schick mir mal den link').score, 0);
  assert.strictEqual(scoreBeggingMessage('wer schickt mir den slot namen?').score, 0);
});

test('Hund als Beleidigung nur gerichtet', () => {
  assert.ok(scoreToxicMessage('Du kleiner gottloser Hund').hits.includes('hund'));
  assert.ok(scoreToxicMessage('ihr hunde').hits.includes('hund'));
  assert.strictEqual(scoreToxicMessage('mein hund ist krank').score, 0);
  assert.strictEqual(scoreToxicMessage('hast du einen hund?').score, 0);
});

test('Hilferuf wird markiert (Mod entscheidet)', () => {
  const f = scoreLiveMessage({ username: 'a', message: 'bin suizid gefährdet kann wer helfen', kind: 'text' });
  assert.strictEqual(f.primary, 'Hilfe');
  assert.strictEqual(scoreLiveMessage({ username: 'a', message: 'er sucht noch nen slot', kind: 'text' }), null);
});

test('Flut: viele Nachrichten in einer Minute', () => {
  const t0 = 1_000_000;
  assert.strictEqual(floodLevel([0, 10, 20, 30].map((x) => t0 + x * 1000)), 0);
  assert.strictEqual(floodLevel([0, 10, 20, 30, 40].map((x) => t0 + x * 1000)), 1);
  assert.strictEqual(floodLevel([0, 5, 10, 15, 20, 25, 30, 35].map((x) => t0 + x * 1000)), 2);
  assert.strictEqual(floodLevel([0, 100, 200, 300, 400].map((x) => t0 + x * 1000)), 0);
});

test('Rang und Konto-Alter landen in User_Tags, einmal pro Tag', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usertags-'));
  const m = parseChatMessage({
    id: '1',
    createdAt: new Date().toISOString(),
    user: { name: 'Tester', createdAt: '2026-12-01T10:00:00.000Z', isHighroller: false, flags: [{ flag: 'gold', rank: 3 }, { flag: 'bronze', rank: 1 }], roles: [] },
    data: { __typename: 'ChatMessageDataText', message: 'hallo' }
  });
  assert.strictEqual(fileLogs.primaryRankFlag(m.flags), 'gold');
  assert.strictEqual(fileLogs.appendUserTags(dir, m, 'com'), true);
  assert.strictEqual(fileLogs.appendUserTags(dir, m, 'com'), false);
  fileLogs.flushAll();
  await new Promise((r) => setTimeout(r, 50));
  const fp = path.join(dir, fileLogs.userTagsFilename('com'));
  const text = fs.readFileSync(fp, 'utf8');
  assert.match(text, /Date;User;Rank;AccountCreated;Roles;Highroller/);
  assert.match(text, /;Tester;gold;2026-12-01;;/);
  assert.doesNotMatch(fileLogs.userTagsFilename('com'), /Chat_|Rain_/);
});

test('Account-Werbung in Unicode-Fettschrift wird erkannt', () => {
  const f = scoreLiveMessage({ username: 'a', kind: 'text', message: '𝗕𝗨𝗬𝗜𝗡𝗚 𝗦𝗧𝗔𝗞𝗘 𝗔𝗖𝗖𝗢𝗨𝗡𝗧𝗦, 𝗔𝗗𝗗 𝗢𝗡 𝗗𝗜𝗦𝗖𝗢𝗥𝗗: amibo121' });
  assert.strictEqual(f.primary, 'Werbung');
  assert.strictEqual(scoreLiveMessage({ username: 'a', kind: 'text', message: 'amibo läuft bei ihm jede stunde neuer account' }), null);
});

test('Automute: Erkennungen nur als Vorschlag, Betteln optional selbst', async () => {
  const { AutoMuteEngine } = require('../lib/automute-engine');
  const settings = { automuteEnabled: true, automuteDryRun: true, autoMuteRules: [{ id: 'r', label: 'R', enabled: false, patterns: ['xyz'] }] };
  const logged = [];
  const engine = new AutoMuteEngine({
    getSettings: () => settings,
    getDataDir: () => null,
    getModNames: () => [],
    scoreLive: (input) => scoreLiveMessage(input),
    onAction: (e) => logged.push(e)
  });
  engine.processMessage({ username: 'bettler', message: 'bitte rain, kann mir jemand 5€ tippen pls', kind: 'text' });
  assert.strictEqual(logged.length, 1);
  assert.strictEqual(logged[0].suggestion, true);
  assert.strictEqual(logged[0].ok, false);
  engine.processMessage({ username: 'bettler', message: 'bitte rain, kann mir jemand 5€ tippen pls', kind: 'text' });
  assert.strictEqual(logged.length, 1, 'Cooldown: kein zweiter Vorschlag');
  engine.processMessage({ username: 'sad', message: 'ich will nicht mehr leben', kind: 'text' });
  assert.ok(logged[1].suggestion && /Suizid/.test(logged[1].ruleLabel));

  settings.automuteLearnedBegging = true;
  engine.processMessage({ username: 'bettler2', message: 'bitte rain, kann mir jemand 5€ tippen pls', kind: 'text' });
  await new Promise((r) => setTimeout(r, 50));
  const last = logged[logged.length - 1];
  assert.strictEqual(last.ruleId, 'learned-begging');
  assert.strictEqual(last.dryRun, true, 'Dry-Run gilt auch für Erkennung');
  engine.processMessage({ username: 'sad2', message: 'ich will nicht mehr leben', kind: 'text' });
  assert.ok(logged[logged.length - 1].suggestion, 'Suizid/Sucht wird nie selbst gemutet');
});

test('Stichprobe Lernlauf 4: Quittungen, Geber und Wortteile sind keine Treffer', () => {
  assert.strictEqual(scoreBeggingMessage('Spende erhalten Sie haben $99.76 von M @x erhalten Danke').score, 0);
  assert.strictEqual(scoreBeggingMessage('25.10.2026 -€5.00 Gesendete Spenden').score, 0);
  assert.strictEqual(scoreBeggingMessage("@x I'll send you a 20 cent tip, buddy.").score, 0);
  assert.strictEqual(scoreBeggingMessage('blut spenden im Krankenhaus 50€').score, 0);
  assert.ok(scoreBeggingMessage('kann mir jemand 5€ spenden').score >= 2);
  assert.strictEqual(scoreToxicMessage('kann klappen muss aber nicht').score, 0);
  assert.strictEqual(scoreToxicMessage('bei den ganzen jammerlappen').score, 0);
  assert.ok(scoreToxicMessage('halt die klappe').hits.includes('aggressiv'));
  assert.deepStrictEqual(scoreToxicMessage('10 zahken fotzenkeno').hits, ['mild']);
});

test('Betteln selbst muten nur mit klarer Bitte', () => {
  const { AutoMuteEngine } = require('../lib/automute-engine');
  const settings = { automuteEnabled: true, automuteDryRun: true, automuteLearnedBegging: true, autoMuteRules: [{ id: 'r', label: 'R', enabled: false, patterns: ['xyz'] }] };
  const logged = [];
  const engine = new AutoMuteEngine({ getSettings: () => settings, getDataDir: () => null, getModNames: () => [], scoreLive: (i) => scoreLiveMessage(i), onAction: (e) => logged.push(e) });
  // Spielfrage mit @ und Betrag: höchstens Vorschlag, nie selbst muten
  engine.processMessage({ username: 'q', message: '@kel würde er geben auch wenn er 5 euro gemacht hat', kind: 'text' });
  assert.ok(logged.every((e) => e.ruleId !== 'learned-begging'));
});

// ---- Prüfrunde vor Upload (Dez. 2026, 1,2 Mio Nachrichten) ----
const { scoreRollingSignals, isHelpCry } = require('../lib/analyse/live-flag');

test('Toxic: Ziel muss direkt am Schimpfwort stehen, Verstärker nach @Name zählen nicht voll', () => {
  assert.ok(scoreToxicMessage('@x du hurensohn').hits.includes('beleidigung'));
  assert.ok(scoreToxicMessage('@x idiot').hits.includes('beleidigung'));
  assert.ok(scoreToxicMessage('@x fucking 3 scatter bonus').score < 2);
  assert.ok(scoreToxicMessage('@x scheissspiel heute').score < 2);
  assert.ok(scoreToxicMessage('@x scheiss drauf').score < 2);
  assert.strictEqual(scoreToxicMessage('ich mongo hab vergessen').score, 0);
  assert.ok(scoreToxicMessage('ach leck mich keno').score < 2);
});

test('Toxic: Dritte, Hass, Drohung, gesperrte Buchstaben', () => {
  assert.ok(scoreToxicMessage('wheely ist echt eine Fotze').hits.includes('beleidigung'));
  assert.ok(scoreToxicMessage('bist du dumm?').hits.includes('beleidigung'));
  assert.ok(scoreToxicMessage('U n t e r m e n s c h').hits.includes('hass'));
  assert.ok(scoreToxicMessage('hoffentlich stirbt der').hits.includes('drohung'));
  assert.ok(scoreToxicMessage('@x deine mudder').hits.includes('aggressiv'));
  assert.ok(!scoreToxicMessage('ich töte fruchtfliegen').hits.includes('drohung'));
  assert.ok(!scoreToxicMessage('666 heil satan').hits.includes('hass'));
});

test('Bettel: neue Muster aus verpassten Bettel-Mutes', () => {
  assert.ok(scoreBeggingMessage('gönnt mir wer nen zehner').hits.includes('goennt-wer'));
  assert.ok(scoreBeggingMessage('hat wer nen hunni zu viel?').hits.includes('zu-viel'));
  assert.ok(scoreBeggingMessage('wer hat mal 1 euro').hits.includes('wer-hat'));
  assert.ok(scoreBeggingMessage('ich nehm auch gerne was').hits.includes('nehme-was'));
  assert.ok(scoreBeggingMessage('i would like a dollar').hits.includes('would-like'));
  assert.strictEqual(scoreBeggingMessage('gönn dir').score, 0);
  assert.strictEqual(scoreBeggingMessage('hanna gönnt nicht').score, 0);
});

test('Wdh nur, wenn die aktuelle Nachricht sich in 30 Min. 3× wiederholt', () => {
  const now = Date.now();
  const same = ['hallo leute ihr', 'hallo leute ihr', 'hallo leute ihr'];
  assert.ok(scoreRollingSignals(same, [now - 60000, now - 30000, now]).tags.includes('Wdh'));
  assert.ok(!scoreRollingSignals([...same, 'was geht'], [now - 60000, now - 50000, now - 40000, now]).tags.includes('Wdh'));
  assert.ok(!scoreRollingSignals(same, [now - 3600000, now - 1800000, now]).tags.includes('Wdh'));
});

test('Hilfe: Spielsucht nur in Ich-Form, Suizid immer', () => {
  assert.ok(!isHelpCry('spielsucht ist kein witz'));
  assert.ok(isHelpCry('ich hab spielsucht'));
  assert.ok(isHelpCry('bin suizid gefährdet kann wer helfen'));
});

test('Bettel: Frage nach der Spendenfunktion ist kein spende-mir', () => {
  assert.ok(!scoreBeggingMessage('Jo, kann mir einer sagen wie oder ab wann man im Chat spenden kann?').hits.includes('spende-mir'));
  assert.ok(scoreBeggingMessage('wer spendet mir was').hits.includes('spende-mir'));
});

// ---- Verbesserungsrunde nach 0.4.105 ----
test('Bettel nach 0.4.105: Wetter, Fahrräder, kein Geld frei; Rettung bitte, Moneten übrig, Unterstützung erkannt', () => {
  assert.strictEqual(scoreBeggingMessage('nicht mehr rain bitte... fur 3 tage nur regen drausen').score, 0);
  assert.strictEqual(scoreBeggingMessage('wir borgen uns die fahrräder darum? @Reebo').score, 0);
  assert.strictEqual(scoreBeggingMessage('hab trotzdem kein Geld... naja Hauptsache mir gehts gut').score, 0);
  assert.ok(scoreBeggingMessage('kann mir wer 10 euro borgen').hits.includes('geld-bettel'));
  assert.ok(scoreBeggingMessage('Rettung bitte😭').hits.includes('rettung'));
  assert.ok(scoreBeggingMessage('wo kleine rettung').hits.includes('rettung'));
  assert.strictEqual(scoreBeggingMessage('die rettung kam zu spät').score, 0);
  assert.ok(scoreBeggingMessage('Hat jemand paar moneten für arme mann übrig').hits.includes('uebrig'));
  assert.ok(scoreBeggingMessage('Mir könnte nicht zufällig jemand bisschen Unterstützung beitragen? Ich revanchiere mich').hits.includes('unterstuetzung'));
  assert.strictEqual(scoreBeggingMessage('danke für die unterstützung jungs').score, 0);
});

test('Toxic/Hilfe/Sprache/Casino/Link nach 0.4.105', () => {
  const live = (s) => scoreLiveMessage({ username: 'u', message: s, recentTexts: [s], recentTimesMs: [Date.now()] });
  assert.strictEqual(live('Ach du Scheiße autsch'), null);
  assert.strictEqual(live('@Zotti ohne scheiss. Gorgonzola sosse wars'), null);
  assert.strictEqual(live('30% rtp bei keno ist doch frech scheisse'), null);
  assert.ok(live('@x du hurensohn').tags.includes('Toxic'));
  assert.ok(scoreToxicMessage('du bist so dumm').hits.includes('beleidigung'));
  assert.ok(!isHelpCry('irl wäre selbstmord'));
  assert.ok(!isHelpCry('Reden die da über suizid ? @droz'));
  assert.ok(isHelpCry('Bin sucizid gefährdet kann wer helfen'));
  assert.ok(live('İngilizce yok yok çok iyi değil').tags.includes('Sprache'));
  assert.ok(live('auf roobet gibts mehr rakeback').tags.includes('Casino'));
  assert.strictEqual(live('00000000000000'), null);
  assert.strictEqual(live('https://www.directupload.eu/file/d/9350/b3uip7fx_jpg.htm'), null);
});

test('Betteln: Rain-Frage und Funktionstest sind kein Betteln (Schalter-Stichprobe)', () => {
  assert.strictEqual(scoreBeggingMessage('Was ist denn Rain bitte schön?').score, 0);
  assert.strictEqual(
    scoreBeggingMessage('ich konnte nicht spenden vorhinn wollte testen ob mir einer was schicken kann trick17, spenden sind nun raus').score,
    0
  );
  assert.ok(scoreBeggingMessage('rain bitte').hits.includes('rain-tip'));
  assert.ok(scoreBeggingMessage('kann mir jemand was schicken bitte').hits.includes('schick-bettel'));
});
