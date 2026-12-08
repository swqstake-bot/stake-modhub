const test = require('node:test');
const assert = require('node:assert');
const { isCapsShout, isWrongLanguage, mentionsOtherCasino, hasContactOrLink } = require('../lib/analyse/live-flag');

test('Caps: nur lange Großschrift', () => {
  assert.ok(isCapsShout('WARUM GEWINNE ICH NIE WAS HIER'));
  assert.ok(!isCapsShout('GZ GZ'));
  assert.ok(!isCapsShout('Warum gewinne ich nie was hier'));
});

test('Sprache: fremde Schrift und Türkisch, deutsche Alltagswörter nicht', () => {
  assert.ok(isWrongLanguage('привет всем как дела'));
  assert.ok(isWrongLanguage('kanka nasıl gidiyor abi'));
  assert.ok(!isWrongLanguage('ne bro amk ich bin raus, ben ist auch weg'));
  assert.ok(!isWrongLanguage('Hallo zusammen, wie läuft es?'));
});

test('Casino: andere Casinos, Stake nicht', () => {
  assert.ok(mentionsOtherCasino('auf roobet gibts mehr rakeback'));
  assert.ok(mentionsOtherCasino('geh auf bc.game'));
  assert.ok(!mentionsOtherCasino('stake ist das beste'));
});

test('Link/Kontakt: fremde Links, Telegram, Nummern; Stake-Links nicht', () => {
  assert.ok(hasContactOrLink('schau mal https://example.org/bonus'));
  assert.ok(hasContactOrLink('t.me/freecoins'));
  assert.ok(hasContactOrLink('schreib mir +49 151 23456789'));
  assert.ok(hasContactOrLink('telegram: luckyspinner'));
  assert.ok(!hasContactOrLink('https://stake.com/casino/games/plinko'));
  assert.ok(!hasContactOrLink('ich hab 500 euro verloren'));
});

test('Link/Kontakt: harmlose Links aus Lernlauf 6 nicht', () => {
  for (const x of [
    'casino:500145637313 :(',
    'casino:500070198402',
    'hier haste mehr infos dazu @Redlegacy23 https://stakecommunity.com/topic/155107-regen-erkl%C3%A4rt/',
    '66% gewinnchance... https://prnt.sc/ysN5ggWiyKWn',
    'https://youtu.be/PU5xxh5UX4U?is=ZKcS1QBS_QwrUcwE',
    '@Steven1899 https://www.youtube.com/shorts/rKG5PVeDQWo?feature=share',
    '@Aeternityyy https://gyazo.com/55b7fad9bc9036b05637a6eeae41534b',
    'streit mit support https://ibb.co/XZS76WRC'
  ]) assert.ok(!hasContactOrLink(x), x);
  for (const x of [
    'https://pastebin.com/W9w6P6CZ Link',
    'https://crypto-car-rental-pl-aeu7.bolt.host',
    'Can get upto 140$ free +919137009183 msg me on Whatsapp',
    'join https://discord.gg/abc123'
  ]) assert.ok(hasContactOrLink(x), x);
});

test('Caps: Lachen, Buchstabenflut und Kontostand nicht', () => {
  for (const x of ['@Kadir42 HAHAHAHAHAHA', '100KKKKKKKKKKKKKKKKKKKKKKKKKAAAAAAAAAAAAAA', '€0.00 USDT  €0.00 BTC  €0.00 ETH  €0.00 LTC  €0.00 SOL'])
    assert.ok(!isCapsShout(x), x);
  assert.ok(isCapsShout('ICH SCHEISSE AUF STAKE'));
  assert.ok(isCapsShout('BEI GOTT ICH SCHLITZ ALLE'));
});

test('Link/Kontakt: Replays, Stake-Spiegel, Audio, Reddit, X aus Lernlauf 7 nicht', () => {
  for (const x of [
    'https://nolimitcity.com/replay/idakeyapobunonohuu',
    'Hier https://www.ppreplaylink.net/aJH8E0h9jX',
    'https://replay.hacksawgaming.com/abc',
    'https://staketr.com/de/casino/games/primedice',
    'https://stake3106.com/casino',
    'Tiefgang https://on.soundcloud.com/evychB1FRtwpgbaBKq',
    '@hecke https://vocaroo.com/1jA8RcD7N0sQ',
    'https://www.reddit.com/r/Stake/comments/1vr1wjv/x/ KEKW',
    'https://i.redd.it/4i0q3qtxi8dg1.png',
    'https://x.com/someone/status/2086416093501906989?s=46'
  ]) assert.ok(!hasContactOrLink(x), x);
  assert.ok(hasContactOrLink('https://workupload.com/file/Sm3wGLtKY2q'));
  assert.ok(hasContactOrLink('0167222637 ruf an'));
});
