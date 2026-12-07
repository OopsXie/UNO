'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { UnoGame, buildDeck } = require('../uno');

function gameWithHands(aHand, bHand, currentColor = 'red') {
  const game = new UnoGame([
    { id: 'a', nickname: 'A' },
    { id: 'b', nickname: 'B' },
  ]);
  game.phase = 'playing';
  game.currentTurn = 0;
  game.direction = 1;
  game.currentColor = currentColor;
  game.discard = [{ id: 900, color: currentColor, value: '5' }];
  game.deck = Array.from({ length: 30 }, (_, i) => ({ id: 1000 + i, color: 'green', value: '1' }));
  game.players[0].hand = aHand;
  game.players[1].hand = bHand;
  return game;
}

test('Wild Draw Four challenge uses the color before the card was played', () => {
  const wild4 = { id: 1, color: null, value: 'wild4' };
  const blueSeven = { id: 2, color: 'blue', value: '7' };
  const game = gameWithHands([wild4, blueSeven], []);
  assert.equal(game.play('a', wild4.id, 'blue').ok, true);
  assert.equal(game.currentColor, 'blue');
  const result = game.challenge('b');
  assert.equal(result.ok, true);
  assert.equal(result.guilty, false, 'blue card must not make the +4 illegal when the prior color was red');
  assert.equal(game.players[1].hand.length, 6);
});

test('Wild Draw Four challenge detects a matching prior-color card', () => {
  const wild4 = { id: 11, color: null, value: 'wild4' };
  const redSeven = { id: 12, color: 'red', value: '7' };
  const game = gameWithHands([wild4, redSeven], []);
  // Simulate an illegal +4 commit so the challenge path can be verified independently.
  game.commitPlay(game.players[0], wild4, 'blue');
  const result = game.challenge('b');
  assert.equal(result.ok, true);
  assert.equal(result.guilty, true);
  assert.equal(game.players[0].hand.length, 5, 'offender draws four cards');
  assert.equal(game.currentTurn, 1, 'successful challenger gets the next turn');
  assert.deepEqual(result.reveal.hand.map(card => card.id), [12]);
});

test('UNO can only be called during the one-card catch window', () => {
  const game = gameWithHands([{ id: 21, color: 'red', value: '1' }], []);
  assert.equal(game.callUno('a').ok, false);
  game.unoWindow = { playerId: 'a', saidUno: false };
  assert.equal(game.callUno('a').ok, true);
  assert.equal(game.callUno('a').ok, false);
});

test('UNO catch cannot target yourself and applies four-card penalty', () => {
  const game = gameWithHands([{ id: 31, color: 'red', value: '1' }], []);
  game.unoWindow = { playerId: 'a', saidUno: false };
  assert.equal(game.catchUno('a', 'a').ok, false);
  assert.equal(game.catchUno('b', 'a').ok, true);
  assert.equal(game.players[0].hand.length, 5);
  assert.equal(game.unoWindow, null);
});

test('standard UNO deck contains exactly 108 playable cards and no blank cards', () => {
  const deck = buildDeck();
  assert.equal(deck.length, 108);
  assert.equal(deck.some(card => card.value === 'blank'), false);
  assert.equal(deck.filter(card => card.value === 'wild').length, 4);
  assert.equal(deck.filter(card => card.value === 'wild4').length, 4);
});

test('a round starts with the full 108-card deck and ends immediately when a player empties their hand', () => {
  const game = new UnoGame([
    { id: 'a', nickname: 'A' },
    { id: 'b', nickname: 'B' },
  ]);
  assert.equal(game.start().ok, true);
  const winner = game.players[0];
  winner.hand = [{ id: 999, color: 'red', value: '1' }];
  game.currentTurn = 0;
  assert.equal(game.play(winner.id, 999).ok, true);
  assert.equal(game.phase, 'ended');
  assert.equal(game.winner.id, winner.id);
});
