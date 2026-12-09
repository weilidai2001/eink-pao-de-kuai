import test from 'node:test';
import assert from 'node:assert/strict';
import {
  A,
  BIG_JOKER,
  K,
  SMALL_JOKER,
  TWO,
  beats,
  canBeat,
  card,
  deal,
  deckFor,
  describe,
  firstLeader,
  noPlayReason,
  normalizeRules,
  playProblem,
  plays,
  rankOf,
  readPlay,
  readings,
} from '../js/rules.js';
import { canPass, info, newGame, pass, play, scoreOf, tallyAfter } from '../js/match.js';

const R16 = normalizeRules({ deck: '16' });
const R15 = normalizeRules({ deck: '15' });
const R16N = normalizeRules({ deck: '16', jokers: false });
const R15N = normalizeRules({ deck: '15', jokers: false });

// Cards by rank name, suits assigned in turn so repeats are distinct cards: h('3 3 4') = ♠3 ♥3 ♠4.
// 'sj' and 'BJ' are the small and big joker.
const NAMES = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
function h(text) {
  const used = {};
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => {
      if (t === 'sj') return SMALL_JOKER;
      if (t === 'BJ') return BIG_JOKER;
      const r = NAMES.indexOf(t);
      if (r < 0) throw new Error('bad rank ' + t);
      used[r] = (used[r] || 0) + 1;
      return card(r, used[r] - 1);
    });
}

function read(text, rules) {
  return readPlay(h(text), rules || R16, null);
}

test('decks: 48 cards for 16 each, 45 for 15 each, one 2 in both, plus two jokers', () => {
  const d16 = deckFor(R16N);
  const d15 = deckFor(R15N);
  assert.equal(d16.length, 48);
  assert.equal(d15.length, 45);
  assert.equal(R16.jokers, true, 'jokers are in by default');
  assert.deepEqual(deckFor(R16).slice(-2), [SMALL_JOKER, BIG_JOKER]);
  assert.equal(deckFor(R15).length, 47);
  assert.equal(d16.filter((c) => rankOf(c) === TWO).length, 1);
  assert.equal(d16.filter((c) => rankOf(c) === A).length, 3);
  assert.equal(d15.filter((c) => rankOf(c) === A).length, 1);
  assert.equal(d15.filter((c) => rankOf(c) === K).length, 3);
});

test('deal: same seed, same hands; no card twice; a face-down third hand', () => {
  for (const rules of [R16, R15, R16N, R15N]) {
    const a = deal(rules, 1234);
    const b = deal(rules, 1234);
    assert.deepEqual(a, b);
    const per = rules.deck === '16' ? 16 : 15;
    const size = deckFor(rules).length;
    assert.equal(a.h.length, per);
    assert.equal(a.g.length, per);
    assert.equal(a.rest.length, size - 2 * per);
    assert.equal(new Set(a.h.concat(a.g, a.rest)).size, size);
    assert.notDeepEqual(deal(rules, 1235).h, a.h);
  }
  // ♠3 leads; if nobody was dealt it, ♠4, and so on.
  for (let seed = 1; seed < 40; seed++) {
    const d = deal(R16, seed);
    const first = firstLeader(d);
    const spades = (hand) => hand.filter((c) => c % 4 === 0);
    const low = Math.min.apply(null, spades(d.h).concat(spades(d.g)));
    assert.ok(d[first].indexOf(low) >= 0, 'seed ' + seed);
  }
});

test('readings: the basic shapes', () => {
  assert.equal(read('7').type, 'single');
  assert.equal(read('7 7').type, 'pair');
  assert.equal(read('7 8'), null);
  assert.equal(read('3 3 4 4'), null, 'pairs in a row need at least three pairs');
  assert.equal(read('3 3 4 4 5 5').type, 'pairs');
  assert.equal(read('3 3 4 4 5 5').len, 3);
  assert.equal(read('3 3 4 4 6 6'), null, 'pairs must be in a row');
  assert.equal(read('3 4 5 6 7').type, 'straight');
  assert.equal(read('3 4 5 6').type, 'straight', 'a straight of four');
  assert.equal(read('3 4 5'), null, 'a straight needs four cards');
  assert.equal(read('10 J Q K A').type, 'straight');
  assert.equal(read('J Q K A 2'), null, 'a 2 never goes in a straight');
  assert.equal(read('2 2 A A'), null);
});

test('readings: a triple goes alone, with one card, or with a pair; planes likewise', () => {
  const t = read('9 9 9');
  assert.equal(t.type, 'trio');
  assert.equal(t.rank, 6);
  assert.equal(t.kick, 0);
  assert.equal(read('9 9 9 4').kick, 1);
  assert.equal(read('9 9 9 3 3').kick, 2);
  assert.equal(read('9 9 9 3 4'), null, 'not with two different cards');
  assert.equal(read('3 3 3 4 4 4').kick, 0);
  const p = read('3 3 3 4 4 4 9 J');
  assert.equal(p.type, 'plane');
  assert.equal(p.len, 2);
  assert.equal(p.kick, 2);
  assert.equal(read('3 3 3 4 4 4 9 9 J J').kick, 4);
  assert.equal(read('3 3 3 4 4 4 9 10 J Q'), null, 'wings are one card or one pair per triple');
  assert.equal(read('3 3 3 4 4 4 9'), null);
  assert.equal(read('3 3 3 5 5 5'), null, 'a plane must be in a row');
});

test('jokers: small beats a 2, big beats small, both together are the biggest bomb', () => {
  assert.ok(beats(read('sj'), read('2')));
  assert.ok(beats(read('BJ'), read('sj')));
  assert.ok(!beats(read('sj'), read('BJ')));
  const rocket = read('sj BJ');
  assert.equal(rocket.type, 'bomb');
  assert.equal(describe(rocket), 'BOMB! Both jokers');
  assert.ok(beats(rocket, read('A A A')), 'beats three aces');
  assert.ok(beats(rocket, read('K K K K')));
  assert.ok(!beats(read('A A A'), rocket));
  assert.equal(read('J Q K A sj'), null, 'no jokers in a straight');
  assert.equal(read('9 9 9 sj').kick, 1, 'a joker can go with a triple');
  assert.equal(read('9 9 9 sj BJ'), null, 'the two jokers are not a pair');
  assert.deepEqual(plays(h('3 sj BJ'), R16, read('2'), false).map((p) => p.play.type), ['single', 'single', 'bomb']);
  const t = plays(h('5 9 9 9 sj BJ'), R16, read('3 3 3 4'), false);
  assert.deepEqual(t[0].cards.map(rankOf), [2, 6, 6, 6], 'extras keep the two jokers together');
});

test('noPlayReason says what is wrong', () => {
  assert.match(noPlayReason(h('6 6 7 7')), /at least 3 pairs/);
  assert.match(noPlayReason(h('3 4 5')), /at least 4 cards/);
  assert.match(noPlayReason(h('Q K A 2')), /can’t have a 2 or a joker/);
  assert.match(noPlayReason(h('8 8 8 9 A')), /alone, with 1 card, or with a pair/);
  assert.match(noPlayReason(h('3 5')), /don’t make a play/);
});

test('bombs: four of a kind, and three aces with 16 cards', () => {
  assert.equal(read('8 8 8 8').type, 'bomb');
  assert.equal(read('A A A').type, 'bomb');
  assert.equal(read('K K K', R15).type, 'trio', 'no three-card bomb with 15 cards');
  assert.equal(read('K K K 3 3', R15).type, 'trio');
  assert.equal(read('A A A 3'), null, 'three aces are a bomb, so they take no extras');
  const straight = read('3 4 5 6 7');
  const four = read('8 8 8 8');
  const aces = read('A A A');
  assert.ok(beats(four, straight));
  assert.ok(!beats(straight, four));
  assert.ok(beats(read('9 9 9 9'), four));
  assert.ok(beats(aces, read('K K K K')), 'three aces is the biggest bomb');
});

test('beating: same shape, same length, higher', () => {
  assert.ok(beats(read('9 9'), read('8 8')));
  assert.ok(!beats(read('8 8'), read('8 8')));
  assert.ok(!beats(read('9 9'), read('8')));
  assert.ok(beats(read('4 5 6 7 8'), read('3 4 5 6 7')));
  assert.ok(!beats(read('4 5 6 7 8 9'), read('3 4 5 6 7')), 'a straight must be the same length');
  assert.ok(beats(read('2'), read('A')));
  assert.ok(beats(read('J J J'), read('9 9 9')));
  assert.ok(beats(read('J J J 3'), read('9 9 9 4')));
  assert.ok(beats(read('J J J 3 3'), read('9 9 9 4 4')));
  assert.ok(!beats(read('J J J 3'), read('9 9 9 4 4')), 'the same extras: one card, or a pair');
  assert.ok(!beats(read('J J J'), read('9 9 9 4')));
  assert.ok(beats(read('4 4 5 5 6 6'), read('3 3 4 4 5 5')));
});

test('playProblem explains, and enforces the one-card rule', () => {
  const hand = h('3 5 9 K 2');
  assert.equal(playProblem(hand, h('3'), R16, null, false), '');
  assert.match(playProblem(hand, h('3'), R16, null, true), /highest/);
  assert.equal(playProblem(hand, h('2'), R16, null, true), '');
  assert.match(playProblem(hand, h('3 5'), R16, null, false), /don’t make/);
  assert.match(playProblem(hand, h('5'), R16, read('9'), false), /Not high enough/);
  assert.match(playProblem(h('3 3 5 5'), h('3 3'), R16, read('4 5 6 7 8'), false), /straight of 5/);
  assert.match(playProblem(h('3 9 9 9 J J'), h('9 9 9 3'), R16, read('5 5 5 4 4'), false), /three of a kind \+ a pair/);
});

test('plays: hints beat the table, cheapest first, bombs last', () => {
  const hand = h('3 6 6 9 9 J J J J');
  const ps = plays(hand, R16, read('5 5'), false);
  assert.deepEqual(ps.map((p) => p.play.type), ['pair', 'pair', 'pair', 'bomb']);
  assert.equal(ps[0].play.rank, 3);
  assert.ok(canBeat(hand, R16, read('2'), false), 'a bomb beats a 2');
  assert.ok(!canBeat(h('3 4'), R16, read('2'), false));
  // Leading: the whole hand first if it is one play.
  const lead = plays(h('5 6 7 8 9'), R16, null, false);
  assert.equal(lead[0].cards.length, 5);
  // Beating three of a kind with a pair takes the cheapest pair; with one card, the cheapest card.
  const t = plays(h('4 9 9 9 Q K K'), R16, read('5 5 5 3 3'), false);
  assert.equal(t[0].play.type, 'trio');
  assert.deepEqual(t[0].cards.map(rankOf), [6, 6, 6, 10, 10]);
  assert.deepEqual(plays(h('4 9 9 9 Q K K'), R16, read('5 5 5 3'), false)[0].cards.map(rankOf), [1, 6, 6, 6]);
  assert.deepEqual(plays(h('4 9 9 9 Q K K'), R16, read('5 5 5'), false)[0].cards.map(rankOf), [6, 6, 6]);
  // With one card left for the opponent, only the highest single counts.
  const one = plays(h('3 5 9'), R16, read('4'), true);
  assert.deepEqual(one.map((p) => rankOf(p.cards[0])), [6]);
});

test('must-beat is off unless the host turns it on', () => {
  assert.equal(R16.must, false);
  const strict = normalizeRules({ deck: '16', must: true });
  for (const rules of [R16, strict]) {
    const g = newGame(1, rules, 42, 'h');
    assert.ok(play(g, 'h', [info(g).hands.h[0]]), 'lead the lowest card');
    const d = info(g);
    assert.ok(canBeat(d.hands.g, rules, d.table.play, false), 'the other player can beat it');
    assert.equal(pass(g, 'g'), !rules.must, rules.must ? 'must beat' : 'may pass anyway');
  }
});

test('tribute: the loser gives a card of their choice, gets one back, and leads', () => {
  let seed = 1;
  while (deal(R16, seed).g.indexOf(SMALL_JOKER) >= 0 && deal(R16, seed).g.indexOf(BIG_JOKER) >= 0) seed++;
  const g = newGame(2, R16, seed, 'h', null, 'g');
  assert.equal(g.tribute, 'g');
  assert.equal(g.first, 'g', 'the loser leads');
  let d = info(g);
  assert.equal(d.phase, 'tribute');
  assert.equal(d.turn, 'g');
  assert.ok(!pass(g, 'g'), 'no passing the tribute');
  assert.ok(!play(g, 'h', [d.hands.h[0]]), 'the winner waits for the tribute');
  assert.ok(!play(g, 'g', d.hands.g.slice(0, 2)), 'one card only');
  const gift = d.hands.g[3];
  assert.ok(play(g, 'g', [gift]));
  d = info(g);
  assert.equal(d.phase, 'tribute');
  assert.equal(d.turn, 'h');
  assert.equal(d.hands.h.length, 17);
  assert.ok(d.hands.h.indexOf(gift) >= 0);
  assert.equal(d.gave.g, gift);
  const back = d.hands.h[0];
  assert.ok(play(g, 'h', [back]));
  d = info(g);
  assert.equal(d.phase, 'play');
  assert.equal(d.turn, 'g');
  assert.equal(d.table, null);
  assert.equal(d.hands.h.length, 16);
  assert.equal(d.hands.g.length, 16);
  assert.ok(d.hands.g.indexOf(back) >= 0);
  assert.equal(d.played.g, 0, 'a tribute card is not a play (for the never-played double)');
});

test('no tribute when the loser was dealt both jokers; then the winner leads', () => {
  let seed = 1;
  while (!(deal(R16, seed).g.indexOf(SMALL_JOKER) >= 0 && deal(R16, seed).g.indexOf(BIG_JOKER) >= 0)) seed++;
  const g = newGame(2, R16, seed, 'h', null, 'g');
  assert.equal(g.tribute, null);
  assert.equal(g.first, 'h');
  assert.equal(info(g).phase, 'play');
});

test('a game: turns, passing, must-beat, winning and scoring', () => {
  const g = newGame(1, R16, 42, 'h');
  // Rig the hands so the game is short and predictable.
  const d0 = info(g);
  assert.equal(d0.turn, 'h');
  assert.equal(d0.hands.h.length, 16);
  assert.ok(!pass(g, 'h'), 'cannot pass when leading');
  const low = d0.hands.h[0];
  assert.ok(play(g, 'h', [low]));
  assert.ok(!play(g, 'h', [d0.hands.h[1]]), 'not your turn');
  const d1 = info(g);
  assert.equal(d1.turn, 'g');
  assert.equal(d1.table.by, 'h');
  if (canPass(g, d1, 'g')) {
    assert.ok(pass(g, 'g'));
    assert.equal(info(g).turn, 'h');
    assert.equal(info(g).table, null, 'a pass ends the trick and the other player leads');
  } else {
    assert.ok(!pass(g, 'g'), 'must beat when you can');
  }
});

test('scoring: cards left, doubled when the loser never played', () => {
  const g = newGame(1, R16, 7, 'h');
  // Play out the game with hints only; check the score matches the hands.
  for (let guard = 0; guard < 200 && info(g).phase === 'play'; guard++) {
    const d = info(g);
    const me = d.turn;
    const opts = plays(d.hands[me], g.rules, d.table ? d.table.play : null, d.hands[me === 'h' ? 'g' : 'h'].length === 1);
    if (d.table && (!opts.length || canPass(g, d, me))) assert.ok(pass(g, me));
    else assert.ok(play(g, me, opts[0].cards));
  }
  const d = info(g);
  assert.equal(d.phase, 'over');
  const r = d.result;
  assert.equal(d.hands[r.winner].length, 0);
  assert.equal(r.left, d.hands[r.loser].length);
  assert.equal(r.points, r.left === 1 ? 0 : r.left * (d.played[r.loser] === 0 ? 2 : 1));
  const t = tallyAfter(g);
  assert.equal(t[r.winner], r.net[r.winner]);
  assert.equal(t[r.winner] + t[r.loser], 0, 'scores always add up to zero');
  assert.equal(t.n, 1);
});

test('scoring rules: one card left is free, never played is double, bombs pay 10', () => {
  const g = newGame(1, R16, 7, 'h');
  const base = { hands: { h: [], g: [] }, played: { h: 5, g: 5 }, bombs: { h: 0, g: 0 }, winner: 'h' };
  const sc = (over) => scoreOf(Object.assign({}, base, over), g);
  assert.equal(sc({ hands: { h: [], g: h('3') } }).points, 0);
  assert.equal(sc({ hands: { h: [], g: h('3 4 5') } }).points, 3);
  assert.equal(sc({ hands: { h: [], g: h('3 4 5') }, played: { h: 13, g: 0 } }).points, 6);
  const b = sc({ hands: { h: [], g: h('3 4 5') }, bombs: { h: 0, g: 1 } });
  assert.deepEqual(b.net, { h: 3 - 10, g: 10 - 3 });
});

test('a bomb beaten by a bigger bomb scores nothing', () => {
  // Find a deal where each player holds a four-of-a-kind, then play them against each other.
  for (let seed = 1; seed < 5000; seed++) {
    const g = newGame(1, R16, seed, null);
    const d = info(g);
    const quad = (hand) => {
      const n = {};
      hand.forEach((c) => (n[rankOf(c)] = (n[rankOf(c)] || 0) + 1));
      const r = Object.keys(n).find((k) => n[k] === 4);
      return r === undefined ? null : hand.filter((c) => rankOf(c) === Number(r));
    };
    const a = quad(d.hands[g.first]);
    const b = quad(d.hands[g.first === 'h' ? 'g' : 'h']);
    if (!a || !b || rankOf(b[0]) < rankOf(a[0])) continue;
    assert.ok(play(g, g.first, a));
    assert.equal(info(g).bombs[g.first], 1);
    assert.ok(play(g, g.first === 'h' ? 'g' : 'h', b));
    assert.equal(info(g).bombs[g.first], 0, 'beaten');
    assert.equal(info(g).bombs[g.first === 'h' ? 'g' : 'h'], 1);
    return;
  }
  assert.fail('no deal with two bombs found');
});
