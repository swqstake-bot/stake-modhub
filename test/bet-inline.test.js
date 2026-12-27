const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { extractBetIds, normalizeBetIdForLookup } = require('../lib/bet-id-parse');
const { StakeGraphQL } = require('../lib/stake-graphql');

const context = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../renderer/bet-id-parse.js'), 'utf8'), context);
const R = context.window.BetIdParse;

test('Sport-Bet-IDs aus geteilten Links und Text', () => {
  const link = 'https://stake.com/sports/home?operation=withdraw&iid=sport%3A707964196&source=link_shared&modal=bet';
  assert.deepEqual(extractBetIds(link), ['sport:707964196']);
  assert.equal(R.extractPrimaryBetId(link), 'sport:707964196');
  assert.equal(normalizeBetIdForLookup('Sport:707964196'), 'sport:707964196');
  assert.equal(R.betRegistryKey('sport:707964196', 'eu'), 'eu|sport:707964196');
  assert.equal(R.betRegistryKey('casino:500112345678', 'com'), 'com|house:500112345678');
});

test('Sportwette wird wie eine Casino-Wette aufbereitet', () => {
  const g = new StakeGraphQL(() => ({}), () => '');
  const kombi = g.extractSportBetDetail({
    iid: 'sport:707964196',
    bet: {
      __typename: 'SportBet',
      active: true,
      amount: 9.21,
      currency: 'eur',
      payout: 0,
      potentialMultiplier: 148.23,
      payoutMultiplier: 0,
      status: 'active',
      user: { name: 'x', preferenceHideBets: false },
      outcomes: Array.from({ length: 18 }, () => ({ odds: 1.3, fixtureName: 'A - B' }))
    }
  });
  assert.equal(kombi.game, '18er-Kombi');
  assert.equal(kombi.multiplier, 148.23);
  assert.equal(kombi.status, 'pending');
  assert.equal(kombi.sport, true);
  const single = g.extractSportBetDetail({
    iid: 'sport:1',
    bet: { __typename: 'SportBet', outcomes: [{ fixtureName: 'Bayern - BVB' }], payoutMultiplier: 1.58, amount: 5 }
  });
  assert.equal(single.game, 'Bayern - BVB');
  assert.equal(single.multiplier, 1.58);
});

test('Bet-IDs im Chat werden zum Chip, Klick kopiert casino:/sport:-ID', () => {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const textFor = (k) => (k === 'com|sport:707964196' ? '18er-Kombi · 148.23× · $10.70' : '');
  const link = esc('https://stake.com/sports/home?operation=withdraw&iid=sport%3A707964196&source=link_shared&modal=bet');
  const a = R.decorateBetIdsHtml(link, { site: 'com', esc, textFor });
  assert.equal(a.count, 1);
  assert.match(a.html, /^<span class="chat-bet-chip resolved is-sport" data-bet-key="com\|sport:707964196" data-bet-copy="sport:707964196"/);
  assert.match(a.html, /><span class="chat-bet-tag">SPORT<\/span><span class="chat-bet-text">18er-Kombi · 148\.23× · \$10\.70<\/span><\/span>$/);
  // Noch nicht geladen: Original-Text bleibt sichtbar, Klick kopiert trotzdem casino:…
  const b = R.decorateBetIdsHtml(esc('schau casino:5001.1234.5678 krass'), { site: 'com', esc, textFor });
  assert.equal(b.count, 1);
  assert.match(b.html, /data-bet-key="com\|house:500112345678" data-bet-copy="casino:500112345678"/);
  assert.match(b.html, /<span class="chat-bet-tag">BET<\/span><span class="chat-bet-text">casino:5001\.1234\.5678<\/span><\/span> krass$/);
  assert.doesNotMatch(b.html, /is-sport/);
  assert.equal(R.betCopyId('https://stake.com/casino/home?iid=house%3A500112345678&amp;modal=bet'), 'casino:500112345678');
  assert.equal(R.betCopyId('#5001.4563.7313'), 'casino:500145637313');
  assert.equal(R.betCopyId('500145637313'), 'casino:500145637313');
  const uuid = 'a1b2c3d4-e5f6-4711-8899-aabbccddeeff';
  assert.equal(R.betCopyId(uuid), `casino:${uuid}`);
  const c = R.decorateBetIdsHtml(esc(`gz #5001.4563.7313 und ${uuid}`), { site: 'com', esc, textFor: () => 'Keno · 40× · $5' });
  assert.equal(c.count, 2);
  assert.equal((c.html.match(/>BET<\/span><span class="chat-bet-text">Keno · 40× · \$5<\/span>/g) || []).length, 2);
  assert.equal(R.decorateBetIdsHtml('kein bet hier 12:30 um 1.000 euro', { esc, textFor }).count, 0);
});

test('Kurzinfo hinter der Bet-ID im Chat', () => {
  const opts = { fmtMulti: (n) => n.toFixed(2).replace(/\.00$/, ''), money: (a) => `$${a}` };
  assert.equal(R.formatBetInline({ lookupOk: true, game: 'Plinko', multiplier: 2000, amount: 200 }, opts), 'Plinko · 2000× · $200');
  assert.equal(
    R.formatBetInline({ lookupOk: true, game: '18er-Kombi', multiplier: 148.23, amount: 9.21, sport: true, status: 'pending' }, opts),
    '18er-Kombi · 148.23× · $9.21 · offen'
  );
  assert.equal(R.formatBetInline({ lookupOk: true, game: 'Keno', multiplier: 0, amount: 1, hidden: true }, opts), 'Keno · $1 · versteckt');
  assert.equal(R.formatBetInline({ lookupOk: false, game: 'Plinko' }, opts), '');
  assert.equal(R.formatBetInline(undefined, opts), '');
  // Spielnamen groß
  assert.equal(R.formatBetInline({ lookupOk: true, game: 'keno', multiplier: 40, amount: 5 }, opts), 'Keno · 40× · $5');
  assert.equal(R.prettyGameName('dragon-tower'), 'Dragon Tower');
  assert.equal(R.prettyGameName('Bayern - BVB'), 'Bayern - BVB');
  assert.equal(R.prettyGameName('18er-Kombi'), '18er-Kombi');
});

test('Kennzeichnung BET / SPORT vorne im Chip', () => {
  assert.equal(R.betChipTag('com|sport:707964196'), 'SPORT');
  assert.equal(R.betChipTag('com|house:500112345678'), 'BET');
  assert.equal(R.betChipTag(''), 'BET');
});

test('Auszahlung im Chip: Gewinn, Verlust, offene Sportwette', () => {
  const money = (a) => `$${Number(a).toFixed(2)}`;
  assert.deepEqual(
    { ...R.formatBetPayout({ lookupOk: true, game: 'keno', multiplier: 400, amount: 0.2, payout: 80 }, { money }) },
    { text: '→ $80.00', kind: 'win' }
  );
  assert.deepEqual({ ...R.formatBetPayout({ lookupOk: true, multiplier: 0, amount: 5, payout: 0 }, { money }) }, { text: '→ $0', kind: 'zero' });
  // ohne payout-Feld: Einsatz × Multi
  assert.equal(R.formatBetPayout({ lookupOk: true, multiplier: 2, amount: 5 }, { money }).text, '→ $10.00');
  const open = R.formatBetPayout({ lookupOk: true, sport: true, status: 'pending', multiplier: 148.23, amount: 10.7, payout: 0 }, { money });
  assert.equal(open.kind, 'open');
  assert.equal(open.text, '→ ~$1586.06 offen');
  // abgerechnete Sportwette: echte Auszahlung
  assert.equal(R.formatBetPayout({ lookupOk: true, sport: true, status: 'settled', multiplier: 1.58, amount: 5, payout: 7.9 }, { money }).text, '→ $7.90');
  assert.equal(R.formatBetPayout({ lookupOk: true, sport: true, status: 'settled', multiplier: 1.58, amount: 5 }, { money }), null);
  assert.equal(R.formatBetPayout({ lookupOk: true, hidden: true, amount: null }, { money }), null);
  assert.equal(R.formatBetPayout({ lookupOk: false, payout: 5 }, { money }), null);
  // im Chip-Text steht „offen“ dann nicht doppelt
  const opts = { fmtMulti: (n) => String(n), money: (a) => `$${a}`, payoutSeparate: true };
  assert.equal(
    R.formatBetInline({ lookupOk: true, game: '18er-Kombi', multiplier: 148.23, amount: 9.21, sport: true, status: 'pending' }, opts),
    '18er-Kombi · 148.23× · $9.21'
  );
});

test('Auszahlung erscheint hinten im Chip', () => {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const a = R.decorateBetIdsHtml('casino:500112345678', {
    site: 'com',
    esc,
    textFor: () => 'Keno · 400× · $0.20',
    payoutFor: () => ({ text: '→ $80.00', kind: 'win' })
  });
  assert.match(a.html, /<span class="chat-bet-text">Keno · 400× · \$0\.20<\/span><span class="chat-bet-pay is-win">→ \$80\.00<\/span><\/span>$/);
  // noch nicht geladen → keine Auszahlung
  const b = R.decorateBetIdsHtml('casino:500112345678', { site: 'com', esc, textFor: () => '', payoutFor: () => ({ text: 'x', kind: 'win' }) });
  assert.doesNotMatch(b.html, /chat-bet-pay/);
});

test('Mehrere Wetten in einer Nachricht: 1 Chip + „+N ▾“, Rest aufklappbar', () => {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const msg = esc('meine wins casino:500111111111 und casino:500122222222 und sport:707964196 gg');
  const d = R.decorateBetIdsHtml(msg, { site: 'com', esc, textFor: () => '', collapse: true });
  assert.equal(d.count, 3);
  assert.equal((d.html.match(/class="chat-bet-chip/g) || []).length, 1);
  assert.match(d.html, /data-bet-copy="casino:500111111111"/);
  assert.match(d.html, /<button type="button" class="chat-bet-more" aria-expanded="false"[^>]*>\+2 ▾<\/button>/);
  assert.match(d.html, /gg$/);
  assert.doesNotMatch(d.html, /500122222222|707964196/);
  assert.equal(d.extras.length, 2);
  assert.match(d.extras[0], /class="chat-bet-chip is-extra" data-bet-key="com\|house:500122222222" data-bet-copy="casino:500122222222"/);
  assert.match(d.extras[1], /is-sport is-extra" data-bet-key="com\|sport:707964196"/);
  // eine Wette → kein Knopf, kein Platzhalter
  const one = R.decorateBetIdsHtml(esc('nur casino:500111111111'), { site: 'com', esc, textFor: () => '', collapse: true });
  assert.doesNotMatch(one.html, /chat-bet-more|\u0000/);
  assert.equal(one.extras.length, 0);
  // dieselbe Wette zweimal zählt nicht als weitere
  const same = R.decorateBetIdsHtml(esc('#5001.1111.1111 casino:500111111111'), { site: 'com', esc, textFor: () => '', collapse: true });
  assert.equal(same.extras.length, 0);
  assert.doesNotMatch(same.html, /chat-bet-more/);
});

test('Alle Wetten einer Nachricht werden sofort nachgeschlagen, jede nur einmal, und landen in der Wetten-Liste', async () => {
  const { extractBetIdsInOrder } = require('../lib/bet-id-parse');
  const { createBetRegistry } = require('../lib/bet-registry');
  const t = 'erst sport:707964196 dann house:500133334444 und 500133334444 und casino:500155556666';
  const ids = extractBetIdsInOrder(t);
  assert.deepEqual(ids, ['sport:707964196', 'house:500133334444', 'casino:500155556666']);
  assert.deepEqual(extractBetIdsInOrder('https://stake.com/sports/home?iid=sport%3A707964196&modal=bet'), ['sport:707964196']);
  assert.deepEqual(extractBetIdsInOrder('nix'), []);
  // wie trackBetsInMessages in main.js: jede ID sofort an die Registry
  const lookups = [];
  const reg = createBetRegistry({ lookupBet: async (id) => (lookups.push(id), { game: 'x', multiplier: 2, amount: 1, payout: 2, currency: 'usd' }) });
  await Promise.all(ids.map((betId) => reg.track({ betId, username: 'u', message: t, site: 'com' })));
  assert.equal(lookups.length, 3);
  assert.deepEqual(reg.list('com').map((r) => r.key).sort(), ['com|house:500133334444', 'com|house:500155556666', 'com|sport:707964196']);
  // Aufklappen später: Daten liegen schon vor, keine neue Abfrage
  const again = await reg.track({ betId: 'casino:500155556666', username: 'u', site: 'com' });
  assert.equal(again.duplicate, true);
  assert.equal(lookups.length, 3);
});

test('Casino-Lookup fragt keine von Stake entfernten Typen ab', async () => {
  const g = new StakeGraphQL(() => ({}), () => '');
  let sent = '';
  g.query = async (query) => {
    sent = query;
    return {
      bet: {
        iid: 'house:546514844385',
        game: { name: 'Japanese Baccarat' },
        bet: { amount: 1, payout: 2, payoutMultiplier: 2, currency: 'usdt', user: { name: 'x', preferenceHideBets: false } }
      }
    };
  };
  const d = await g.getBetLookup('casino:546514844385');
  // Ein unbekannter Typ lässt bei Stake die komplette Abfrage scheitern (EvolutionBet, Dezember 2026).
  assert.doesNotMatch(sent, /EvolutionBet/);
  // Evolution-Live-Spiele kommen seitdem als ThirdPartyBet.
  assert.match(sent, /\.\.\. on ThirdPartyBet/);
  const defined = [...sent.matchAll(/fragment (\w+) on/g)].map((m) => m[1]).sort();
  const used = [...new Set([...sent.matchAll(/\.\.\.(\w+)/g)].map((m) => m[1]))].sort();
  assert.deepEqual(used, defined);
  assert.equal(d.game, 'Japanese Baccarat');
});
