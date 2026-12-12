const { test } = require('node:test');
const assert = require('node:assert/strict');
const { gameMatches, normalizeGameName } = require('../renderer/rh-game-match');
const { GAME_ALIASES } = require('../lib/stake-constants');

const m = (bet, rh) => gameMatches(bet, rh, GAME_ALIASES);

test('andere Slots mit gleichem Wort zählen nicht (Samurai Frogs ≠ Blue Samurai)', () => {
  assert.equal(m('Samurai Frogs', 'Blue Samurai'), false);
  assert.equal(m('Pumpkin Patch', 'Pump'), false);
  assert.equal(m('Drill That Gold', 'Drill'), false);
  assert.equal(m('Tome of Madness', 'Tome of Life'), false);
  assert.equal(m('Chicken Drop', 'Chicken'), false);
  assert.equal(m('Snakes and Ladders Megadice', 'Snakes'), false);
  assert.equal(m('Prime Dice', 'Dice'), false);
  assert.equal(m('Crash Royale', 'Crash'), false);
});

test('richtiges Spiel und Aliase zählen weiterhin', () => {
  assert.equal(m('Blue Samurai', 'Blue Samurai'), true);
  assert.equal(m('blue-samurai', 'Blue Samurai'), true);
  assert.equal(m('slotsSamurai', 'Blue Samurai'), true);
  assert.equal(m('slots-samurai', 'Blue Samurai'), true);
  assert.equal(m('Dragon Tower', 'Dragon Tower'), true);
  assert.equal(m('dragontower', 'Dragon Tower'), true);
  assert.equal(m('primedice', 'Prime Dice'), true);
  assert.equal(m('Multiplayer Crash', 'Crash'), true);
  assert.equal(m('Stake Packs', 'Packs'), true);
  assert.equal(m('Dice', 'Dice'), true);
  assert.equal(m('', 'Dice'), false);
});

test('normalizeGameName trennt camelCase', () => {
  assert.equal(normalizeGameName('slotsSamurai'), 'slots samurai');
  assert.equal(normalizeGameName('  Rock-Paper-Scissors '), 'rock paper scissors');
});
