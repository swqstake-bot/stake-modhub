const test = require('node:test');
const assert = require('node:assert');
const { scoreLiveMessage } = require('../lib/analyse/live-flag');
const { isDrugTalk, isIllegalTalk, isUserTrivia } = require('../lib/analyse/inappropriate-talk');

test('Drogen-Talk wird erkannt', () => {
  for (const s of ['bisschen kiffen', 'heut neues weed aus apotheke geholt', 'nur koks', 'Bau ich einen Joint', 'Ich brauch xanax',
    'wisst ihr wo ich cannabis kaufen kann?', 'Bin auf keta', 'errstma nase ziehen', 'Bisschen Amphe auf die Pizza', 'Der drug Chat am Morgen',
    'Drogen sind wie Gummibärchen', '𝗪𝗲𝗲𝗱 holen', 'Jungs raucht einer von euch bubatz']) assert.ok(isDrugTalk(s), s);
});

test('Slots, Spitznamen, Alltagswörter und Absagen sind kein Drogen-Talk', () => {
  for (const s of ['Bekiffte Schnecke ballert', 'jetzt ne kiffer schnecke spielen', 'bekiffte Drecks Schnecke', 'Keine Macht den Drogen', 'Weed coin', 'KetaMina Remix', 'Heroin Hero gespielt?', 'Kerstin Ott läuft', 'Crystal Ball max win', 'Moin keta', '@weed_king gz',
    'Nein zu drogen', 'nimm keine drogen', 'high roller', 'alles dicht heute', 'Gras ist grün', 'full speed', 'dealer hat blackjack', 'joint mein dc',
    'kokosnuss', 'Drogerie hat zu', 'https://x.com/weed']) assert.ok(!isDrugTalk(s), s);
});

test('Illegales eng gefasst, User-Trivia nur beim Ausrufen mit Preis', () => {
  assert.ok(isIllegalTalk('wo bezahlt man am besten mit falschgeld'));
  assert.ok(isIllegalTalk('muss mein schwarzgeld los werden für psc'));
  assert.ok(!isIllegalTalk('der verteilt doch Falschgeld an uns oder'));
  assert.ok(!isIllegalTalk('die banken prüfen halt auf geldwäsche'));
  assert.ok(!isIllegalTalk('jemand hat mir den max win geklaut'));
  assert.ok(isUserTrivia('1euro trivia !!!! wie viele finger hat eine hand'));
  assert.ok(isUserTrivia('10 Euro Trivia - auf welcher Schule war ich'));
  for (const s of ['wann ist trivia?', '5€ trivia gewonnen heute abend', '10$ trivia?', 'war das eine 5€ trivia']) assert.ok(!isUserTrivia(s), s);
});

test('Live: markiert mit eigenem Tag, Mods ausgenommen, Betteln und Toxic behalten Vorrang', () => {
  const live = (message, x = {}) => scoreLiveMessage({ username: 'u', message, kind: 'text', ...x });
  assert.deepStrictEqual([live('bisschen kiffen').primary, live('bisschen kiffen').tags], ['Talk', ['Drogen']]);
  assert.strictEqual(live('Trivia 20$ Wer ist Sponsor der Rhs heute ?', { isModUser: true }), null);
  assert.strictEqual(live('du hurensohn geh koksen').primary, 'Toxic');
});

test('Automute: Drogen-Talk und User-Trivia nur als Vorschlag, nie selbst muten', () => {
  const { AutoMuteEngine } = require('../lib/automute-engine');
  const logged = [];
  let muted = 0;
  const engine = new AutoMuteEngine({
    getSettings: () => ({ automuteEnabled: true, automuteDryRun: false, automuteLearnedBegging: true, autoMuteRules: [{ id: 'r', label: 'R', enabled: false, patterns: ['xyz'] }] }),
    getDataDir: () => null,
    getModNames: () => [],
    muteUser: async () => { muted++; },
    scoreLive: scoreLiveMessage,
    onAction: (e) => logged.push(e)
  });
  engine.processMessage({ username: 'a', message: 'wer hat koks', kind: 'text' });
  engine.processMessage({ username: 'b', message: '10 Euro Trivia - auf welcher Schule war ich', kind: 'text' });
  assert.deepStrictEqual(logged.map((e) => [e.ruleId, e.suggestion]), [['suggest-talk', true], ['suggest-trivia', true]]);
  assert.strictEqual(muted, 0);
});
