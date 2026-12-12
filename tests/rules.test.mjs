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
  handSize,
  noPlayReason,
  normalizeRules,
  playProblem,
  plays,
  rankOf,
  readPlay,
  readings,
} from '../js/rules.js';
import {
  admit,
  biggestLoser,
  canPass,
  dropSeats,
  hostMerge,
  info,
  lobbyGame,
  newGame,
  nextOne,
  nextSeat,
  pass,
  play,
  scoreOf,
  tallyAfter,
} from '../js/match.js';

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

test('deal: same seed, same hands; no card twice; the rest face down', () => {
  for (const rules of [R16, R15, R16N, R15N]) {
    for (const n of [2, 3, 4]) {
      const a = deal(rules, 1234, n);
      assert.deepEqual(a, deal(rules, 1234, n));
      const full = rules.deck === '16' ? 16 : 15;
      const per = n === 4 ? full - 4 : full;
      assert.equal(handSize(rules, n), per);
      const size = deckFor(rules).length;
      assert.equal(a.hands.length, n);
      a.hands.forEach((hand) => assert.equal(hand.length, per));
      assert.equal(a.rest.length, size - n * per);
      assert.equal(new Set([].concat.apply(a.rest, a.hands)).size, size);
      assert.notDeepEqual(deal(rules, 1235, n).hands[0], a.hands[0]);
    }
  }
  assert.deepEqual(deal(R16, 99), deal(R16, 99, 2), 'two players by default');
  // ♠3 leads; if nobody was dealt it, ♠4, and so on.
  for (const n of [2, 3, 4]) {
    for (let seed = 1; seed < 40; seed++) {
      const d = deal(R16, seed, n);
      const first = firstLeader(d);
      const spades = [].concat.apply([], d.hands).filter((c) => c % 4 === 0 && c < 52);
      assert.ok(d.hands[first].indexOf(Math.min.apply(null, spades)) >= 0, 'seed ' + seed);
    }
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

const seats = (n) => ['h', 'b', 'c', 'd'].slice(0, n).map((id) => ({ id, name: '' }));

// Play a game out with the cheapest hint, passing whenever allowed.
function playOut(g) {
  for (let guard = 0; guard < 400 && info(g).phase !== 'over'; guard++) {
    const d = info(g);
    const me = d.turn;
    if (d.phase === 'tribute') {
      assert.ok(play(g, me, [d.hands[me][0]]));
      continue;
    }
    const opts = plays(d.hands[me], g.rules, d.table ? d.table.play : null, nextOne(d, me));
    if (d.table && (!opts.length || canPass(g, d, me))) assert.ok(pass(g, me));
    else assert.ok(play(g, me, opts[0].cards));
  }
  return info(g);
}

test('must-beat is off unless the host turns it on', () => {
  assert.equal(R16.must, false);
  const strict = normalizeRules({ deck: '16', must: true });
  for (const rules of [R16, strict]) {
    const g = newGame(1, rules, 42, seats(2), 0);
    assert.ok(play(g, 0, [info(g).hands[0][0]]), 'lead the lowest card');
    const d = info(g);
    assert.ok(canBeat(d.hands[1], rules, d.table.play, false), 'the other player can beat it');
    assert.equal(pass(g, 1), !rules.must, rules.must ? 'must beat' : 'may pass anyway');
  }
});

for (const n of [2, 3, 4]) {
  test(`tribute with ${n} players: the loser gives a card of their choice, gets one back, and leads`, () => {
    const from = n - 1;
    const to = n === 2 ? 0 : 1;
    let seed = 1;
    const both = (s) => {
      const hand = deal(R16, s, n).hands[from];
      return hand.indexOf(SMALL_JOKER) >= 0 && hand.indexOf(BIG_JOKER) >= 0;
    };
    while (both(seed)) seed++;
    const g = newGame(2, R16, seed, seats(n), to, null, { from, to });
    assert.deepEqual(g.tribute, { from, to });
    assert.equal(g.first, from, 'the loser leads');
    let d = info(g);
    const per = handSize(R16, n);
    assert.equal(d.phase, 'tribute');
    assert.equal(d.turn, from);
    assert.ok(!pass(g, from), 'no passing the tribute');
    assert.ok(!play(g, to, [d.hands[to][0]]), 'the winner waits for the tribute');
    assert.ok(!play(g, from, d.hands[from].slice(0, 2)), 'one card only');
    const gift = d.hands[from][3];
    assert.ok(play(g, from, [gift]));
    d = info(g);
    assert.equal(d.phase, 'tribute');
    assert.equal(d.turn, to);
    assert.equal(d.hands[to].length, per + 1);
    assert.ok(d.hands[to].indexOf(gift) >= 0);
    assert.equal(d.gave[from], gift);
    const back = d.hands[to][0];
    assert.ok(play(g, to, [back]));
    d = info(g);
    assert.equal(d.phase, 'play');
    assert.equal(d.turn, from);
    assert.equal(d.table, null);
    d.hands.forEach((hand) => assert.equal(hand.length, per));
    assert.ok(d.hands[from].indexOf(back) >= 0);
    assert.equal(d.played[from], 0, 'a tribute card is not a play (for the never-played double)');
  });
}

test('no tribute when the loser was dealt both jokers; then the winner leads', () => {
  let seed = 1;
  const both = (s) => {
    const hand = deal(R16, s, 3).hands[2];
    return hand.indexOf(SMALL_JOKER) >= 0 && hand.indexOf(BIG_JOKER) >= 0;
  };
  while (!both(seed)) seed++;
  const g = newGame(2, R16, seed, seats(3), 1, null, { from: 2, to: 1 });
  assert.equal(g.tribute, null);
  assert.equal(g.first, 1);
  assert.equal(info(g).phase, 'play');
});

test('turns go round the table; a round ends when everyone else passes', () => {
  const g = newGame(1, R16, 42, seats(3), 0);
  const d0 = info(g);
  assert.equal(d0.turn, 0);
  assert.equal(d0.hands[0].length, 16);
  assert.ok(!pass(g, 0), 'cannot pass when leading');
  assert.ok(play(g, 0, [d0.hands[0][0]]));
  assert.ok(!play(g, 0, [d0.hands[0][1]]), 'not your turn');
  assert.ok(!play(g, 2, [d0.hands[2][15]]), 'not your turn either');
  assert.equal(info(g).turn, 1);
  assert.ok(pass(g, 1));
  let d = info(g);
  assert.equal(d.turn, 2);
  assert.ok(d.table, 'one pass does not end the round with three players');
  assert.ok(pass(g, 2));
  d = info(g);
  assert.equal(d.turn, 0, 'everyone else passed: the one who played leads');
  assert.equal(d.table, null);
  assert.equal(d.round.length, 1);
  assert.ok(d.last[1].pass && d.last[2].pass);
  assert.ok(play(g, 0, [d.hands[0][0]]));
  d = info(g);
  assert.equal(d.round.length, 1, 'a new round');
  assert.equal(d.last[1], null);
});

test('the one-card rule looks at the next player', () => {
  const hand = h('3 4 9 K');
  const single = readPlay(h('3'), R16, null);
  assert.ok(single);
  // The next player has one card: a single must be your highest.
  assert.ok(playProblem(hand, [hand[0]], R16, null, true));
  assert.equal(playProblem(hand, [hand[3]], R16, null, true), '');
  // With three, seat 2 is followed by seat 0.
  const g = newGame(1, R16, 3, seats(3), 0);
  const d = info(g);
  assert.equal(nextSeat(d, 2), 0);
  d.hands[1] = h('3');
  assert.equal(nextOne(d, 0), true);
  assert.equal(nextOne(d, 1), false);
});

for (const n of [2, 3, 4]) {
  test(`scoring with ${n} players: every loser pays the winner`, () => {
    for (let seed = 1; seed <= 10; seed++) {
      const g = newGame(1, R16, seed * 31, seats(n), null);
      const d = playOut(g);
      assert.equal(d.phase, 'over');
      const r = d.result;
      assert.equal(d.hands[r.winner].length, 0);
      let paid = 0;
      for (let s = 0; s < n; s++) {
        if (s === r.winner) continue;
        const left = d.hands[s].length;
        assert.equal(r.left[s], left);
        assert.equal(r.pay[s], left === 1 ? 0 : left * (d.played[s] === 0 ? 2 : 1));
        paid += r.pay[s];
      }
      const t = tallyAfter(g);
      assert.equal(t.pts.reduce((x, y) => x + y, 0), 0, 'scores always add up to zero');
      assert.equal(t.n, 1);
      const bombs = d.bombs.reduce((x, y) => x + y, 0);
      if (!bombs) assert.equal(t.pts[r.winner], paid);
    }
  });
}

test('scoring rules: one card left is free, never played is double, bombs win 10 from everyone', () => {
  const g = newGame(1, R16, 7, seats(3), 0);
  const base = { n: 3, hands: [[], [], []], played: [5, 5, 5], bombs: [0, 0, 0], winner: 0 };
  const sc = (over) => scoreOf(Object.assign({}, base, over), g);
  assert.deepEqual(sc({ hands: [[], h('3'), h('3 4 5')] }).net, [3, 0, -3]);
  assert.deepEqual(sc({ hands: [[], h('3 4'), h('3 4 5')], played: [13, 0, 5] }).net, [7, -4, -3]);
  const b = sc({ hands: [[], h('3 4'), h('3 4 5')], bombs: [0, 0, 1] });
  assert.deepEqual(b.net, [5 - 10, -2 - 10, -3 + 20]);
  assert.deepEqual(b.bomb, [0, 0, 20]);
});

test('giving up: the fewest cards wins and only the one who gave up pays', () => {
  const g = newGame(1, R16, 5, seats(3), 0);
  assert.ok(play(g, 0, [info(g).hands[0][0]]));
  g.resign = 1;
  const d = info(g);
  assert.equal(d.phase, 'over');
  assert.equal(d.winner, 0, 'seat 0 played a card, so it has the fewest');
  assert.deepEqual(d.result.net, [16, -16, 0]);
  assert.equal(biggestLoser(d, g), 1, 'and pays the tribute');
});

test('the biggest loser pays the tribute', () => {
  const g = newGame(1, R16, 5, seats(4), 0);
  const d = { n: 4, winner: 2, hands: [h('3 4'), h('3 4 5 6'), [], h('3 4 5 6')] };
  assert.equal(biggestLoser(d, g), 3, 'a tie goes to the first after the winner');
  d.hands[1] = h('3 4 5 6 7');
  assert.equal(biggestLoser(d, g), 1);
});

test('a bomb beaten by a bigger bomb scores nothing', () => {
  // Find a deal where two players in a row each hold a four-of-a-kind, then play them.
  for (let seed = 1; seed < 5000; seed++) {
    const g = newGame(1, R16, seed, seats(2), null);
    const d = info(g);
    const quad = (hand) => {
      const n = {};
      hand.forEach((c) => (n[rankOf(c)] = (n[rankOf(c)] || 0) + 1));
      const r = Object.keys(n).find((k) => n[k] === 4);
      return r === undefined ? null : hand.filter((c) => rankOf(c) === Number(r));
    };
    const one = g.first;
    const two = 1 - one;
    const a = quad(d.hands[one]);
    const b = quad(d.hands[two]);
    if (!a || !b || rankOf(b[0]) < rankOf(a[0])) continue;
    assert.ok(play(g, one, a));
    assert.equal(info(g).bombs[one], 1);
    assert.ok(play(g, two, b));
    assert.equal(info(g).bombs[one], 0, 'beaten');
    assert.equal(info(g).bombs[two], 1);
    return;
  }
  assert.fail('no deal with two bombs found');
});

test('seats: up to four before the deal; afterwards only an empty seat', () => {
  const g = lobbyGame(1, R16, [{ id: 'h', name: 'Host' }]);
  assert.equal(admit(g, 'b', 'Ann', () => true), 1);
  assert.equal(admit(g, 'c', '  Bo <b> ', () => true), 2);
  assert.equal(g.seats[2].name, 'Bo b');
  assert.equal(admit(g, 'd', 'Cy', () => true), 3);
  assert.equal(admit(g, 'e', 'Di', () => true), -1, 'full');
  assert.equal(g.tally.pts.length, 4);
  assert.ok(dropSeats(g, (id) => id === 'c'));
  assert.deepEqual(g.seats.map((p) => p.id), ['h', 'b', 'd']);
  const started = newGame(2, R16, 9, g.seats, null);
  assert.equal(admit(started, 'e', 'Di', () => true), -1, 'no seat while everyone is here');
  assert.equal(admit(started, 'e', 'Di', (id) => id !== 'd'), 2, 'takes the seat of a player who left');
  assert.ok(!dropSeats(started, () => true), 'nobody is dropped once the cards are dealt');
});

test('the host only takes a guest’s own turns', () => {
  const g = newGame(1, R16, 42, seats(3), 0);
  const d = info(g);
  // Seat 2 tries to play for seat 0, then out of turn.
  assert.ok(!hostMerge(g, 2, { gid: 1, log: [{ by: 0, cards: [d.hands[0][0]] }] }));
  assert.ok(!hostMerge(g, 2, { gid: 1, log: [{ by: 2, cards: [d.hands[2][0]] }] }));
  assert.equal(g.log.length, 0);
  assert.ok(play(g, 0, [d.hands[0][0]]));
  // Seat 1 plays a card it holds: taken. Then a card it doesn't: ignored.
  const mine = info(g).hands[1].slice(-1);
  assert.ok(hostMerge(g, 1, { gid: 1, log: g.log.concat([{ by: 1, cards: mine }]) }));
  assert.equal(g.log.length, 2);
  assert.ok(!hostMerge(g, 2, { gid: 1, log: g.log.concat([{ by: 2, cards: [d.hands[0][1]] }]) }));
  assert.equal(g.log.length, 2);
  // A wrong game id changes nothing but the name.
  assert.ok(hostMerge(g, 2, { gid: 7, name: 'Bo', again: true }));
  assert.equal(g.seats[2].name, 'Bo');
  assert.ok(!g.again[2]);
});
