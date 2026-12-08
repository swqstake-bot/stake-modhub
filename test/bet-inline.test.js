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
