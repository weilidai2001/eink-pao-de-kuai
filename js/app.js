// The interface: screens, cards, taps and the room connection.
// E-ink rules of thumb: no animation, no hover, big targets, and only repaint what changed.

import {
  BIG_JOKER,
  DEFAULT_RULES,
  RANKS,
  SJ,
  RULE_CHOICES,
  SUITS,
  SUIT_NAMES,
  canBeat,
  cardName,
  describe,
  handSize,
  isJoker,
  isRed,
  normalizeRules,
  plays,
  rankOf,
  noPlayReason,
  readPlay,
  readings,
  rulesSummary,
  shapeWord,
  suitOf,
} from './rules.js';
import {
  MAX_SEATS,
  canPass,
  cleanName,
  dealSeed,
  inProgress,
  info,
  lobbyGame,
  moveProblem,
  newGame,
  nextOne,
  nextSeat,
  pass,
  play,
  seatName,
  seatOf,
  tallyAfter,
  unseen,
} from './match.js';
import { Session } from './session.js';
import { Relay } from './net.js';

const params = new URLSearchParams(location.search);
// ?seat=b keeps another copy of the game apart, so several tabs on one computer can play each other.
const KEY = 'eink-pao-de-kuai:v1' + (params.get('seat') ? ':' + params.get('seat').replace(/\W/g, '') : '');
const TEXT = '︎'; // ask for the plain glyph, not a colour emoji, after a suit symbol

const $ = (sel, root) => (root || document).querySelector(sel);

let store = load();
let session = null;
let relay = null;
let beat = null;
let view = 'home'; // outside a room: 'home' | 'join'
let helpOpen = false;
let joinCode = '';
let picked = []; // cards picked in your hand
let hintAt = -1;
let hintKey = '';
let notice = '';
let uiGid = null;
let openedAt = 0;
let wasMyTurn = false;
let wakeLock = null;
let sizes = { cw: 60, tw: 44, cols: 8, zoneH: 100, zoneW: 600 };
let autoTimer = null;

function randomId() {
  return Math.random().toString(36).slice(2, 10);
}

// ---- DOM helpers: touch the DOM only when something changed --------------------

function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

function setHTML(el, html) {
  if (el.dataset.html !== html) {
    el.innerHTML = html;
    el.dataset.html = html;
  }
}

function toggle(el, cls, on) {
  if (el.classList.contains(cls) !== Boolean(on)) el.classList.toggle(cls, Boolean(on));
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
}

// ---- storage -------------------------------------------------------------------

function load() {
  let d = null;
  try {
    d = JSON.parse(localStorage.getItem(KEY));
  } catch (err) {
    d = null;
  }
  if (d && d.v >= 1 && d.v <= 3) {
    // Older versions were for two players only (and v1/v2 also had other card rules), so their
    // games can't be carried on: keep the settings and rule choices, drop the room.
    const old = d;
    const r = old.rules || {};
    d = { v: 4, settings: old.settings, rules: old.v === 3 ? r : { deck: r.deck, must: old.v === 2 && r.must === true } };
  }
  if (!d || d.v !== 4) d = { v: 4 };
  d.name = cleanName(d.name);
  d.settings = Object.assign({ counter: false, autoPass: false }, d.settings);
  d.rules = normalizeRules(d.rules);
  if (!d.room || !d.game) {
    d.room = null;
    d.game = null;
    d.rev = 0;
  }
  return d;
}

function save() {
  if (session) {
    store.game = session.game;
    store.rev = session.rev;
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch (err) {
    // private mode or full storage: the game still works, it just won't survive a reload
  }
}

// ---- room ------------------------------------------------------------------------

function role() {
  return store.room ? store.room.role : 'h';
}

function game() {
  return session ? session.game : store.game;
}

// This device's seat at the table, or -1 before the host has given it one.
function mySeat() {
  const g = game();
  return g && store.room ? seatOf(g, store.room.id) : -1;
}

function nameOf(g, s, me) {
  return s === me ? 'You' : seatName(g, s);
}

// 'Ann', 'Ann and Bo', 'Ann, Bo and Cy'
function nameList(names) {
  if (names.length < 2) return names.join('');
  return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
}

async function hostGame() {
  if (!store.name && !(await askName('What’s your name?'))) return;
  const seed = Math.floor(Math.random() * 2147483647);
  const code = String(1000 + Math.floor(Math.random() * 9000));
  store.room = { code, role: 'h', id: 'h' + randomId(), seed };
  store.game = lobbyGame(1, store.rules, [{ id: store.room.id, name: store.name }]);
  store.rev = 0;
  save();
  openRoom();
}

function joinGame(code) {
  store.room = { code, role: 'g', id: 'g' + randomId(), seed: 0 };
  store.game = lobbyGame(0, DEFAULT_RULES, []); // game 0: waiting to hear from the host
  store.rev = 0;
  save();
  openRoom();
}

function openRoom() {
  closeRoom();
  const room = store.room;
  picked = [];
  notice = '';
  openedAt = Date.now();
  uiGid = store.game.gid;
  session = new Session({
    role: room.role,
    id: room.id,
    name: store.name,
    seed: room.seed,
    game: store.game,
    rev: store.rev,
    send: (msg) => {
      if (relay) relay.send(msg);
    },
    onChange: onSessionChange,
  });
  relay = new Relay({
    code: room.code,
    role: room.role,
    id: room.id,
    onMessage: onNet,
    onStatus: () => render(),
    onUp: () => {
      if (!session) return;
      session.tick();
      session.push();
    },
  });
  relay.start();
  beat = setInterval(() => {
    if (!session) return;
    session.tick();
    render();
  }, 3000);
  requestWakeLock();
  render();
}

function closeRoom() {
  if (beat) clearInterval(beat);
  beat = null;
  if (relay) relay.stop();
  relay = null;
  session = null;
  releaseWakeLock();
}

function leaveRoom(sayBye) {
  const r = relay;
  if (r && sayBye !== false) r.send({ t: 'bye' });
  relay = null;
  closeRoom();
  if (r) setTimeout(() => r.stop(), 500);
  store.room = null;
  store.game = null;
  store.rev = 0;
  save();
  view = 'home';
  helpOpen = false;
  if (location.search) history.replaceState(null, '', location.pathname + (params.get('seat') ? '?seat=' + params.get('seat') : ''));
  render();
}

function onNet(msg) {
  if (!session || !store.room) return;
  const room = store.room;
  if (msg.to && msg.to !== room.id) return;
  if (msg.t === 'full') {
    if (room.role === 'g' && mySeat() < 0) {
      const code = room.code;
      leaveRoom(false);
      openModal({
        title: 'No free seat',
        body:
          '<p>Room ' + esc(code) + ' already has ' + MAX_SEATS + ' players, or its game has started. To let you in, the ' +
          'host can open <b>Menu → Players &amp; rules</b>. Then join again.</p>' +
          '<p class="small">Or check the code on the host device.</p>',
        buttons: [{ label: 'OK', value: true, primary: true }],
      });
    }
    return;
  }
  if (msg.t === 'bye') {
    if (room.role === 'h') session.left(msg.from);
    else {
      session.host.lastSeen = 0;
      render();
    }
    return;
  }
  session.handle(msg);
}

function onSessionChange(e) {
  if (!e || !e.presence) save();
  const g = session.game;
  if (g.gid !== uiGid) {
    uiGid = g.gid;
    picked = [];
    notice = '';
  }
  render();
}

// ---- cards -----------------------------------------------------------------------

// A joker can't rely on colour (e-ink is grey): the big joker has a solid star and says BIG, the
// small joker an outline star and says small.
const STAR =
  '<svg class="star" viewBox="0 0 24 24" aria-hidden="true">' +
  '<path d="M12 2l2.9 6.6 7.1.7-5.4 4.8 1.6 7.1L12 17.5l-6.2 3.7 1.6-7.1L2 9.3l7.1-.7z"/></svg>';

function cardHTML(c, extra) {
  if (isJoker(c)) {
    const big = c === BIG_JOKER;
    return (
      '<div class="card joker ' + (big ? 'big red' : 'small') + (extra || '') + '" data-c="' + c + '" aria-label="' +
      RANKS[rankOf(c)] + '"><span class="r">' + (big ? 'BIG' : 'small') + '</span><span class="b">' + STAR +
      '</span></div>'
    );
  }
  const red = isRed(c);
  const suit = SUITS[suitOf(c)] + TEXT;
  return (
    '<div class="card' + (red ? ' red' : '') + (extra || '') + '" data-c="' + c + '" aria-label="' +
    esc(RANKS[rankOf(c)] + ' of ' + SUIT_NAMES[suitOf(c)]) + '">' +
    '<span class="r">' + RANKS[rankOf(c)] + '</span><span class="s">' + suit + '</span><span class="b">' + suit + '</span></div>'
  );
}

// Split cards into `rows` rows as evenly as possible.
function rowsHTML(cards, rows, style, extra) {
  const per = Math.ceil(cards.length / rows);
  let html = '';
  for (let i = 0; i < cards.length; i += per) {
    html += '<div class="row"' + (style || '') + '>' + cards.slice(i, i + per).map((c) => cardHTML(c, extra)).join('') + '</div>';
  }
  return html;
}

function sizeStyle(w) {
  const h = Math.round(w * 1.4);
  return (
    ' style="--w:' + w + 'px;--h:' + h + 'px;--rf:' + Math.round(w * 0.44) + 'px;--sf:' + Math.round(w * 0.34) +
    'px;--bf:' + Math.round(w * 0.5) + 'px"'
  );
}

// ---- screens -----------------------------------------------------------------------

function screenName() {
  if (helpOpen) return 'help';
  if (!store.room) return view;
  const g = game();
  return g.started && mySeat() >= 0 ? 'play' : 'lobby';
}

function connText() {
  if (!relay || relay.up() === 0) return 'offline, reconnecting';
  if (role() === 'g') return session.hostOnline() ? 'connected' : 'host away';
  const g = game();
  if (g.seats.length < 2) return 'waiting for players';
  let away = 0;
  for (let s = 1; s < g.seats.length; s++) if (!session.online(g.seats[s].id)) away++;
  if (!away) return 'connected';
  return away === 1 ? '1 player away' : away + ' players away';
}

function render() {
  const name = screenName();
  ['home', 'join', 'lobby', 'play', 'help'].forEach((s) => {
    const el = $('#' + s);
    if (el.hidden !== (s !== name)) el.hidden = s !== name;
  });
  const menu = $('#menu-btn');
  if (menu.hidden !== !store.room) menu.hidden = !store.room;
  const bar = $('#bar');
  if (bar.hidden !== !store.room) bar.hidden = !store.room;
  setText($('#room-line'), store.room ? 'Room ' + store.room.code + ' · ' + connText() : '');

  let status = '';
  let on = false;
  let actions = [];
  frame();
  if (name === 'home') renderHome();
  else if (name === 'join') renderJoin();
  else if (name === 'help') status = 'How to play';
  else if (name === 'lobby') status = renderLobby();
  else if (name === 'play') {
    const out = renderPlay();
    status = out.status;
    on = out.on;
    actions = out.actions;
  }
  setText($('#status'), status);
  toggle($('#bar'), 'on', on);
  renderActions(actions);
  document.title = (on ? '● ' : '') + 'Pao De Kuai';
}

function nameLine() {
  return store.name
    ? 'You are <b>' + esc(store.name) + '</b> <button type="button" class="link" data-go="name">Change name</button>'
    : '<button type="button" class="link" data-go="name">Type your name</button>';
}

function renderHome() {
  setHTML($('#home-name'), nameLine());
}

function renderJoin() {
  let boxes = '';
  for (let k = 0; k < 4; k++) boxes += '<span class="digit">' + (joinCode[k] || '') + '</span>';
  setHTML($('#code-boxes'), boxes);
  const go = $('[data-key="join"]');
  if (go) go.disabled = joinCode.length !== 4;
}

// n: players at the table, since four get smaller hands.
function rulesPicker(rules, n) {
  let html = '';
  for (const key of ['deck', 'jokers', 'must']) {
    html += '<div class="seg">';
    for (const choice of RULE_CHOICES[key]) {
      const onCls = rules[key] === choice[0] ? ' class="on"' : '';
      html +=
        '<button type="button"' + onCls + ' data-rule="' + key + '" data-val="' + String(choice[0]) + '">' +
        esc(key === 'deck' ? handSize({ deck: choice[0] }, n) + ' cards each' : choice[1]) + '</button>';
    }
    html += '</div>';
  }
  return html;
}

function ruleFromButton(btn, rules) {
  const key = btn.dataset.rule;
  const raw = btn.dataset.val;
  const value = key === 'deck' ? raw : raw === 'true';
  const next = Object.assign({}, rules);
  next[key] = value;
  return normalizeRules(next);
}

function seatsHTML(g, me) {
  const n = g.seats.length;
  let html = '<h3>Players: ' + n + ' of ' + MAX_SEATS + '</h3><ol class="seats">';
  for (let s = 0; s < n; s++) {
    const tags = [];
    if (s === me) tags.push('you');
    if (s === 0) tags.push('host');
    if (!session.online(g.seats[s].id)) tags.push('away');
    html += '<li><b>' + esc(seatName(g, s)) + '</b>' + (tags.length ? ' <span>(' + tags.join(', ') + ')</span>' : '') + '</li>';
  }
  for (let s = n; s < MAX_SEATS; s++) html += '<li class="free">free seat</li>';
  return html + '</ol>';
}

function renderLobby() {
  const room = store.room;
  const host = room.role === 'h';
  const g = game();
  const me = mySeat();
  $('#lobby-host').hidden = !host;
  $('#lobby-guest').hidden = host;
  const seated = me >= 0;
  $('#lobby-seats').hidden = !seated;
  $('#lobby-rules-box').hidden = !seated;
  $('#start-btn').hidden = !host;
  if (seated) {
    setHTML($('#lobby-seats'), seatsHTML(g, me) + '<p class="small">' + nameLine() + '</p>');
    setHTML($('#lobby-rules'), host ? rulesPicker(g.rules, g.seats.length) : '<p>' + esc(rulesSummary(g.rules, g.seats.length)) + '</p>');
  }
  if (host) {
    setText($('#lobby-url'), location.host + location.pathname.replace(/index\.html$/, ''));
    setText($('#lobby-code'), room.code);
    const n = g.seats.length;
    const btn = $('#start-btn');
    btn.disabled = n < 2;
    setText(btn, n < 2 ? 'Start (needs 2 or more players)' : 'Start the game: ' + n + ' players');
    if (!relay || !relay.up()) return 'Opening room…';
    return n < 2 ? 'Waiting for players' : 'Ready when you are';
  }
  setText($('#guest-code'), room.code);
  const slow = Date.now() - openedAt > 12000;
  let note;
  if (!relay || relay.up() === 0) note = 'Connecting to the relay…';
  else if (seated) note = 'You’re in! Waiting for ' + seatName(g, 0) + ' to start the game.';
  else if (slow) note = 'No host answering yet. Check that the other device shows room ' + room.code + '.';
  else note = 'Looking for the host…';
  setText($('#guest-note'), note);
  return seated ? 'Waiting for the host' : 'Joining room ' + room.code;
}

function signed(n) {
  return n > 0 ? '+' + n : n < 0 ? '−' + -n : '0';
}

function renderPlay() {
  const g = game();
  const d = info(g);
  const me = mySeat();
  const hand = d.hands[me];
  const tr = g.tribute;
  const nm = (s) => nameOf(g, s, me);
  picked = picked.filter((c) => hand.indexOf(c) >= 0);
  const myTurn = d.phase !== 'over' && d.turn === me;
  const table = d.table ? d.table.play : null;
  const one = nextOne(d, me);
  const touched = !navigator.userActivation || navigator.userActivation.hasBeenActive;
  if (myTurn && !wasMyTurn && navigator.vibrate && touched) navigator.vibrate(80);
  wasMyTurn = myTurn;

  layout(g);
  renderSeats(g, d, me);
  renderCounter(g, d, me);
  renderZones(g, d, me);
  renderHand(hand);

  // What the picked cards add up to.
  let pick = '';
  let pickOk = false;
  if (d.phase === 'tribute') {
    const paying = tr.from === me;
    const to = paying ? tr.to : tr.from;
    if (picked.length && myTurn) {
      const why = moveProblem(g, me, picked);
      pickOk = !why;
      pick = why ? '✗ ' + why : '✓ Give ' + nm(to) + ' the ' + cardWord(picked[0]) + '.';
    } else if (myTurn && paying) pick = 'You lost the most last game: pick a card to give ' + nm(tr.to) + '.';
    else if (myTurn) pick = nm(tr.from) + ' gave you the ' + cardWord(d.gave[tr.from]) + '. Pick a card to give back.';
    else if (paying) pick = 'Waiting for ' + nm(tr.to) + ' to give a card back.';
    else if (tr.to === me) pick = 'You won last game: ' + nm(tr.from) + ' is picking a card for you.';
    else pick = nm(tr.from) + ' lost the most last game, so ' + nm(tr.from) + ' and ' + nm(tr.to) + ' swap a card.';
  } else if (d.phase === 'play') {
    if (picked.length) {
      if (myTurn) {
        const why = moveProblem(g, me, picked);
        pickOk = !why;
        pick = why ? '✗ ' + why : '✓ ' + describe(readPlay(picked, g.rules, table));
      } else {
        const rs = readings(picked, g.rules);
        pick = rs.length ? describe(rs[0]) + ' (play it on your turn)' : '✗ ' + noPlayReason(picked);
      }
    } else if (notice) pick = notice;
    else if (myTurn) {
      if (!table) pick = one ? 'Lead anything. ' + nm(nextSeat(d, me)) + ' has 1 card: a single must be your highest.' : 'Tap cards to lead with, or tap Hint.';
      else if (!canBeat(hand, g.rules, table, one)) pick = 'Nothing in your hand beats it. Tap Pass.';
      else pick = 'Beat it with ' + shapeWord(table) + ' (higher), or a bomb.' + (g.rules.must ? ' Must-beat rule: no passing.' : ' Or pass.');
    } else if (role() === 'g' && !session.hostOnline()) pick = 'The host is away. The game carries on when they are back.';
    else if (!session.online(g.seats[d.turn].id)) pick = nm(d.turn) + ' is away. The game carries on when they are back.';
    else pick = 'You can pick cards while you wait.';
  } else {
    const waiting = [];
    const ready = [];
    for (let s = 0; s < d.n; s++) if (s !== me) (g.again[s] ? ready : waiting).push(nm(s));
    if (notice) pick = notice;
    else if (g.again[me]) pick = 'Waiting for ' + nameList(waiting) + ' to tap Play again.';
    else if (ready.length) pick = nameList(ready) + (ready.length === 1 ? ' wants' : ' want') + ' to play again.';
  }
  setText($('#pick-line'), pick);
  toggle($('#pick-line'), 'bad', pick.charAt(0) === '✗');

  let status = '';
  let on = false;
  let actions = [];
  if (d.phase === 'tribute') {
    on = myTurn;
    if (!myTurn) status = 'Waiting for ' + nm(d.turn) + '…';
    else status = tr.from === me ? 'Give ' + nm(tr.to) + ' a card' : 'Give ' + nm(tr.from) + ' a card back';
    actions = [
      { act: 'hint', label: 'Hint', disabled: !myTurn },
      { act: 'clear', label: 'Clear', disabled: picked.length === 0 },
      { act: 'pass', label: 'Pass', disabled: true },
      { act: 'play', label: 'Give', disabled: !myTurn || !pickOk, primary: true },
    ];
    scheduleAutoPass(false);
  } else if (d.phase === 'play') {
    const mayPass = canPass(g, d, me);
    const stuck = myTurn && table && !canBeat(hand, g.rules, table, one);
    if (myTurn) {
      on = true;
      status = !table ? 'Your lead!' : stuck ? 'Can’t beat it: pass' : 'Your turn: beat it!';
    } else status = nm(d.turn) + '’s turn…';
    actions = [
      { act: 'hint', label: 'Hint', disabled: !myTurn || stuck },
      { act: 'clear', label: 'Clear', disabled: picked.length === 0 },
      { act: 'pass', label: 'Pass', disabled: !mayPass, primary: Boolean(stuck) },
      { act: 'play', label: 'Play', disabled: !myTurn || !pickOk, primary: !stuck },
    ];
    scheduleAutoPass(stuck && mayPass);
  } else {
    scheduleAutoPass(false);
    const r = d.result;
    on = r.winner === me;
    const net = r.net[me] ? ' ' + signed(r.net[me]) : '';
    if (r.quit && g.resign === me) status = 'You gave up.' + net;
    else if (r.quit) status = nm(g.resign) + ' gave up.' + (r.winner === me ? ' You win!' : '') + net;
    else status = r.winner === me ? 'You won!' + net : nm(r.winner) + ' won.' + net;
    actions = [
      g.again[me]
        ? { act: 'again', label: 'Waiting…', disabled: true }
        : { act: 'again', label: 'Play again', primary: true },
    ];
    if (role() === 'h') actions.push({ act: 'lobby', label: 'Players & rules' });
    actions.push({ act: 'leave', label: 'Leave' });
  }
  return { status, on, actions };
}

// One box per other player, in turn order from the one after you, then your own score.
function renderSeats(g, d, me) {
  const t = d.phase === 'over' ? tallyAfter(g) : g.tally;
  const r = d.result;
  let html = '';
  for (let k = 1; k < d.n; k++) {
    const s = (me + k) % d.n;
    const n = d.hands[s].length;
    const turn = d.phase !== 'over' && d.turn === s;
    const away = !session.online(g.seats[s].id);
    let line = '';
    if (r) line = s === r.winner ? 'won!' : signed(r.net[s]) + ' this game';
    else if (d.phase === 'play' && n === 1) line = '<span class="warn">1 card left!</span>';
    else if (away) line = 'away';
    else if (turn) line = d.phase === 'tribute' ? 'picking a card…' : 'thinking…';
    else if (d.phase === 'play' && d.last[s]) line = d.last[s].pass ? 'passed' : esc(describe(d.last[s].play));
    html +=
      '<div class="seat' + (turn ? ' turn' : '') + '"><span class="back">' + n + '</span><span class="seat-text">' +
      '<span class="nm">' + esc(seatName(g, s)) + '</span><span class="pts">' + signed(t.pts[s]) + '</span>' +
      '<span class="did">' + (line || '&nbsp;') + '</span></span></div>';
  }
  html += '<div class="seat me"><span class="seat-text"><span class="nm">You</span><span class="did">' + signed(t.pts[me]) + '</span></span></div>';
  const el = $('#opp');
  setHTML(el, html);
  const cols = 'repeat(' + (d.n - 1) + ', minmax(0, 1fr)) auto';
  if (el.style.gridTemplateColumns !== cols) el.style.gridTemplateColumns = cols;
}

function renderCounter(g, d, me) {
  const el = $('#counter');
  const show = store.settings.counter && d.phase !== 'over';
  if (el.hidden !== !show) el.hidden = !show;
  if (!show) return;
  const n = unseen(g, d, me);
  const ranks = g.rules.jokers ? RANKS.length : SJ;
  const cols = 'repeat(' + ranks + ', minmax(0, 1fr))';
  if (el.style.gridTemplateColumns !== cols) el.style.gridTemplateColumns = cols;
  let html = '';
  for (let r = 0; r < ranks; r++) {
    const label = r < SJ ? RANKS[r] : '<b class="' + (r === SJ ? 'small' : 'big') + '">' + STAR + '</b>';
    html += '<span' + (n[r] ? '' : ' class="zero"') + '>' + label + '<i>' + n[r] + '</i></span>';
  }
  setHTML(el, html);
}

function zoneCards(cards, label) {
  // Shrink the table cards to fit a long play on one line.
  const avail = (sizes.zoneW || 600) - 20;
  const w = Math.max(26, Math.min(sizes.tw, Math.floor(avail / cards.length) - 6));
  return '<div class="who">' + esc(label) + '</div><div class="row"' + sizeStyle(w) + '>' + cards.map((c) => cardHTML(c)).join('') + '</div>';
}

function emptyHTML(text) {
  return '<div class="empty">' + esc(text) + '</div>';
}

// The top zone shows the latest play by someone else in this round (the cards to beat, when it
// is your turn); the bottom one what you did last.
function renderZones(g, d, me) {
  const top = $('#their-zone');
  const mine = $('#my-zone');
  const nm = (s) => nameOf(g, s, me);
  const tr = g.tribute;
  let a = '';
  let b = '';
  let lastOther = null;
  if (d.phase === 'over') {
    a = resultsHTML(g, d, me);
    b = outHTML(g, d, me);
  } else if (tr && (d.phase === 'tribute' || g.log.length === 2) && (me === tr.from || me === tr.to)) {
    // The tribute, shown until the first play.
    const paying = me === tr.from;
    const them = paying ? tr.to : tr.from;
    a = giftHTML(d.gave[them], nm(them) + (paying ? ' gave back:' : ' gave you:'),
      paying ? nm(them) + ' won last game and gives you a card back.' : nm(them) + ' lost the most last game, so they give you a card.');
    b = giftHTML(d.gave[me], paying ? 'You gave ' + nm(them) + ':' : 'You gave back:',
      paying ? 'You lost the most last game: give ' + nm(them) + ' a card.' : 'You won last game: give ' + nm(them) + ' a card back.');
  } else if (d.phase === 'tribute') {
    a = emptyHTML(nm(tr.from) + ' gives ' + nm(tr.to) + ' a card and gets one back.');
    b = emptyHTML('Then ' + nm(tr.from) + ' leads.');
  } else {
    for (let i = d.round.length - 1; i >= 0 && !lastOther; i--) if (d.round[i].by !== me) lastOther = d.round[i];
    if (lastOther) {
      let label = nm(lastOther.by) + ': ' + describe(lastOther.play);
      if (lastOther !== d.round[d.round.length - 1]) label += ' (you beat it)';
      else if (!d.table) label += ' (nobody beat it)';
      a = zoneCards(lastOther.cards, label);
    } else if (d.turn === me) a = emptyHTML(d.round.length ? 'Nobody beat you. Your lead!' : 'Your lead: play any cards.');
    else a = emptyHTML('Waiting for ' + nm(d.turn) + '.');
    b = zoneHTML(d.last[me], 'You', 'Your cards will show here.');
  }
  setHTML(top, a);
  setHTML(mine, b);
  toggle(top, 'beat', d.phase === 'play' && Boolean(d.table) && d.table === lastOther && d.turn === me);
  toggle(top, 'quiet', d.phase === 'play' && !lastOther);
  toggle(mine, 'quiet', d.phase === 'play' && !d.last[me]);
}

function giftHTML(c, label, empty) {
  return c === null ? emptyHTML(empty) : zoneCards([c], label);
}

// 'Queen of hearts', 'big joker': for sentences.
function cardWord(c) {
  return isJoker(c) ? RANKS[rankOf(c)].toLowerCase() : RANKS[rankOf(c)] + ' of ' + SUIT_NAMES[suitOf(c)];
}

function zoneHTML(last, who, empty) {
  if (!last) return emptyHTML(empty);
  if (last.pass) return '<div class="who">' + esc(who) + '</div><div class="pass">PASS</div>';
  return zoneCards(last.cards, who + ': ' + describe(last.play));
}

// Game over: what each player pays, winner first.
function resultsHTML(g, d, me) {
  const r = d.result;
  const t = tallyAfter(g);
  let rows = '';
  for (let k = 0; k < d.n; k++) {
    const s = (r.winner + k) % d.n;
    let note;
    if (s === r.winner) note = r.quit ? 'fewest cards' : 'out first';
    else {
      const left = r.left[s];
      note = left + (left === 1 ? ' card' : ' cards');
      if (r.quit && s !== g.resign) note += ', pays nothing';
      else if (left === 1) note += ': free';
      else if (r.spring[s]) note += ', never played: ×2';
    }
    if (r.bomb[s]) note += (r.bomb[s] > (d.n - 1) * 10 ? ', bombs ' : ', bomb ') + '+' + r.bomb[s];
    rows +=
      '<tr' + (s === me ? ' class="me"' : '') + '><td>' + esc(nameOf(g, s, me)) + '</td><td>' + esc(note) + '</td><td>' +
      signed(r.net[s]) + '</td><td>' + signed(t.pts[s]) + '</td></tr>';
  }
  return '<table class="results"><tr><th>Player</th><th>Cards left</th><th>Game</th><th>Total</th></tr>' + rows + '</table>';
}

function outHTML(g, d, me) {
  const r = d.result;
  const who = nameOf(g, r.winner, me);
  if (r.quit) {
    const quitter = g.resign === me ? 'You' : seatName(g, g.resign);
    return '<div class="over-line">' + esc(quitter + ' gave up.') + '</div><div class="over-sub">' +
      esc(who + ' had the fewest cards, so ' + (r.winner === me ? 'you win.' : 'they win.')) + '</div>';
  }
  const last = d.last[r.winner];
  if (last && last.cards) return zoneCards(last.cards, who + ' went out with: ' + describe(last.play));
  return '<div class="over-line">' + esc(who + ' went out first!') + '</div>';
}

function renderHand(hand) {
  const el = $('#hand');
  const sorted = hand.slice().sort((a, b) => a - b);
  const rows = Math.ceil(sorted.length / sizes.cols) || 1;
  setHTML(el, sorted.length ? rowsHTML(sorted, rows, sizeStyle(sizes.cw)) : '');
  const cards = el.querySelectorAll('.card');
  for (let i = 0; i < cards.length; i++) {
    const on = picked.indexOf(Number(cards[i].dataset.c)) >= 0;
    toggle(cards[i], 'sel', on);
    if (cards[i].getAttribute('aria-pressed') !== String(on)) cards[i].setAttribute('aria-pressed', String(on));
  }
}

function renderActions(actions) {
  let html = '';
  for (const a of actions) {
    html +=
      '<button type="button" data-act="' + a.act + '"' + (a.primary ? ' class="primary"' : '') +
      (a.disabled ? ' disabled' : '') + '>' + esc(a.label) + '</button>';
  }
  const nav = $('#actions');
  setHTML(nav, html);
  if (nav.hidden !== (actions.length === 0)) nav.hidden = actions.length === 0;
  [1, 2, 3, 4].forEach((n) => toggle(nav, 'n' + n, n === actions.length));
}

// ---- layout ----------------------------------------------------------------------

function frame() {
  const app = $('#app');
  const W = window.innerWidth;
  const H = window.innerHeight;
  document.documentElement.style.setProperty('--app-h', H + 'px');
  const landscape = W > H * 1.15;
  toggle(app, 'landscape', landscape);
  toggle(app, 'portrait', !landscape);
}

// Size the cards from the space left once the fixed parts are placed. The hand keeps the same
// size for a whole game (sized for a full hand), so cards don't jump about as they are played.
function layout(g) {
  const play = $('#play');
  if (play.hidden) return;
  const landscape = $('#app').classList.contains('landscape');
  const W = window.innerWidth;
  const H = window.innerHeight;
  const bar = $('#bar').offsetHeight;
  const acts = 70;
  const availW = Math.min(W, 1500) - 2 * 8 - 8;
  const availH = H - bar - acts - 2 * 8 - 2 * 8;
  const over = info(g).phase === 'over';
  const counter = store.settings.counter && !over ? 58 : 0;
  const fixed = 64 + counter + 52 + 8 * (counter ? 5 : 4); // players, pick line, margins
  const zoneChrome = 6 + 12 + 24; // borders, padding, label
  const zonesN = landscape ? 1 : 2;
  const n = handSize(g.rules, g.seats.length) + (g.tribute ? 1 : 0); // the winner holds one more during the tribute
  let best = 0;
  let bestCols = n;
  for (let rows = 1; rows <= 4; rows++) {
    const cols = Math.ceil(n / rows);
    const byW = (availW - cols * 6) / cols;
    // The table cards are 0.7 of the hand cards.
    const byH = (availH - fixed - zonesN * zoneChrome - (zonesN - 1) * 8 - (rows - 1) * 8) / (rows * 1.4 + zonesN * 1.4 * 0.7);
    const w = Math.min(byW, byH, 132);
    if (w > best + 2) {
      best = w;
      bestCols = cols;
    }
  }
  const cw = Math.max(34, Math.floor(best));
  // Give any height the hand doesn't need to the table cards, up to the size of the hand cards.
  const handRows = Math.ceil(n / bestCols);
  const handH = handRows * Math.round(cw * 1.4) + (handRows - 1) * 8;
  const spare = availH - fixed - zonesN * zoneChrome - (zonesN - 1) * 8 - handH;
  const tw = Math.max(28, Math.min(cw, Math.floor(spare / (zonesN * 1.4))));
  const zoneH = Math.round(tw * 1.4) + zoneChrome;
  sizes = { cw, tw, cols: bestCols, zoneH, zoneW: landscape ? (availW - 8) / 2 : availW };
  toggle($('#zones'), 'side', landscape);
  // At the end of a game the results table may need more room than a row of cards.
  const height = over ? '' : zoneH + 'px';
  const minHeight = over ? zoneH + 'px' : '';
  ['#their-zone', '#my-zone'].forEach((id) => {
    const el = $(id);
    if (el.style.height !== height) el.style.height = height;
    if (el.style.minHeight !== minHeight) el.style.minHeight = minHeight;
  });
}

// ---- playing -------------------------------------------------------------------------

function tapCard(c) {
  if (!session) return;
  const d = info(session.game);
  if (d.phase === 'over') return;
  notice = '';
  const i = picked.indexOf(c);
  if (i >= 0) picked.splice(i, 1);
  else picked.push(c);
  render();
}

function doPlay() {
  if (!session || !picked.length) return;
  const me = mySeat();
  const cards = picked.slice();
  const ok = session.update((g) => (play(g, me, cards) ? undefined : false));
  if (ok) {
    picked = [];
    notice = '';
  }
  render();
}

function doPass() {
  if (!session) return;
  const me = mySeat();
  const ok = session.update((g) => (pass(g, me) ? undefined : false));
  if (ok) {
    picked = [];
    notice = '';
  } else {
    const g = session.game;
    const d = info(g);
    if (d.turn === me && !d.table) notice = 'You are leading: you can’t pass.';
    else if (d.turn === me && g.rules.must) notice = 'Must-beat rule: you can beat it, so you have to. Tap Hint.';
  }
  render();
}

function doHint() {
  if (!session) return;
  const g = session.game;
  const d = info(g);
  const me = mySeat();
  if (d.phase === 'over' || d.phase === 'lobby' || d.turn !== me) return;
  // Tribute: suggest the lowest cards first, one at a time.
  const options =
    d.phase === 'tribute'
      ? d.hands[me].slice().sort((a, b) => a - b).map((c) => ({ cards: [c] }))
      : plays(d.hands[me], g.rules, d.table ? d.table.play : null, nextOne(d, me));
  if (!options.length) {
    notice = 'Nothing in your hand beats it. Tap Pass.';
    picked = [];
    render();
    return;
  }
  const key = g.gid + ':' + g.log.length;
  if (key !== hintKey) {
    hintKey = key;
    hintAt = -1;
  }
  hintAt = (hintAt + 1) % options.length;
  picked = options[hintAt].cards.slice();
  notice = '';
  render();
}

function scheduleAutoPass(want) {
  if (!want || !store.settings.autoPass) {
    if (autoTimer) clearTimeout(autoTimer);
    autoTimer = null;
    return;
  }
  if (autoTimer) return;
  autoTimer = setTimeout(() => {
    autoTimer = null;
    if (!session) return;
    const g = session.game;
    const d = info(g);
    const me = mySeat();
    if (d.turn === me && d.table && canPass(g, d, me) && !canBeat(d.hands[me], g.rules, d.table.play, nextOne(d, me))) doPass();
  }, 1500);
}

function onKey(event) {
  if (!$('#modal').hidden) {
    if (event.key === 'Escape') closeModal(null);
    else if (event.key === 'Enter' && event.target && event.target.id === 'name-input') {
      event.preventDefault();
      closeModal(true);
    }
    return;
  }
  const name = screenName();
  if (name === 'join') {
    if (/^[0-9]$/.test(event.key)) pressKey(event.key);
    else if (event.key === 'Backspace') pressKey('del');
    else if (event.key === 'Enter') pressKey('join');
    return;
  }
  if (name !== 'play' || !session || event.ctrlKey || event.metaKey || event.altKey) return;
  const k = event.key.toLowerCase();
  if (k === 'enter') {
    event.preventDefault();
    if (!actionDisabled('play')) doPlay();
  } else if (k === 'p') {
    if (!actionDisabled('pass')) doPass();
  } else if (k === 'h') doHint();
  else if (k === 'escape') {
    picked = [];
    render();
  }
}

function actionDisabled(act) {
  const b = $('#actions [data-act="' + act + '"]');
  return !b || b.disabled;
}

// ---- actions ---------------------------------------------------------------------

function onAction(act) {
  if (!session) return;
  if (act === 'play') doPlay();
  else if (act === 'pass') doPass();
  else if (act === 'hint') doHint();
  else if (act === 'clear') {
    picked = [];
    notice = '';
    render();
  } else if (act === 'again') {
    const me = mySeat();
    session.update((g) => {
      if (me < 0 || g.again[me] || info(g).phase !== 'over') return false;
      g.again[me] = true;
      return undefined;
    });
  } else if (act === 'lobby') backToLobby();
  else if (act === 'leave') confirmLeave();
}

// Host: deal the first game for everyone in the lobby.
function startGame() {
  if (!session || role() !== 'h') return;
  const seed = store.room.seed;
  session.update((g) => {
    if (g.started || g.seats.length < 2) return false;
    return newGame(g.gid + 1, g.rules, dealSeed(seed, g.gid + 1), g.seats, null);
  });
}

// Host: back to the lobby, where players can join or leave and the rules can change.
async function backToLobby() {
  const g = session.game;
  const ok = await openModal({
    title: 'Players & rules',
    body:
      '<p>Go back to the lobby, where players can join or leave and you can change the rules.</p>' +
      (inProgress(g) ? '<p>This ends the current game for everyone.</p>' : '') +
      '<p class="small">Scores start again from zero.</p>',
    buttons: [
      { label: 'Cancel', value: false },
      { label: 'Go to the lobby', value: true, primary: true },
    ],
  });
  if (!ok || !session || role() !== 'h') return;
  session.update((gg) => lobbyGame(gg.gid + 1, gg.rules, gg.seats));
}

async function confirmLeave() {
  const g = game();
  const busy = g && inProgress(g);
  const ok = await openModal({
    title: 'Leave room ' + store.room.code + '?',
    body: busy
      ? '<p>The game is not finished. ' + (role() === 'h' ? 'Nobody can carry on without the host.' : 'The others can’t carry on without you.') + '</p>'
      : '<p>You can host or join another game after.</p>',
    buttons: [
      { label: 'Stay', value: false },
      { label: 'Leave', value: true, primary: true },
    ],
  });
  if (ok) leaveRoom();
}

async function resign() {
  const ok = await openModal({
    title: 'Give up this game?',
    body: '<p>Whoever has the fewest cards wins this game. You pay them for the cards in your hand.</p>',
    buttons: [
      { label: 'Keep playing', value: false },
      { label: 'Give up', value: true, primary: true },
    ],
  });
  if (ok && session) {
    const me = mySeat();
    session.update((g) => {
      if (me < 0 || g.resign !== null || info(g).phase === 'over' || !g.started) return false;
      g.resign = me;
      return undefined;
    });
  }
}

// Ask for this device's player name; it is kept for next time. Resolves true unless cancelled.
async function askName(title) {
  const pending = openModal({
    title: title || 'Your name',
    body:
      '<p>The other players see it next to your cards and score.</p>' +
      '<input id="name-input" type="text" maxlength="12" autocomplete="off" autocapitalize="words" spellcheck="false" value="' +
      esc(store.name) + '">',
    buttons: [
      { label: 'Cancel', value: false },
      { label: 'OK', value: true, primary: true },
    ],
  });
  const input = $('#name-input');
  setTimeout(() => {
    try {
      input.focus();
      input.select();
    } catch (err) {
      // no keyboard focus here: they can still tap the field
    }
  }, 60);
  const ok = await pending;
  if (!ok) return false;
  store.name = cleanName(input.value);
  save();
  if (session) session.setName(store.name);
  render();
  return true;
}

async function openMenu() {
  if (!session) return;
  const d = info(session.game);
  const host = role() === 'h';
  const playing = screenName() === 'play';
  const items = [['help', 'How to play']];
  if (host && playing) items.push(['lobby', 'Players & rules']);
  if (playing && d.phase !== 'over') items.push(['resign', 'Give up this game']);
  items.push(['name', 'Your name: ' + (store.name || 'none')]);
  items.push(['counter', 'Card counter: ' + (store.settings.counter ? 'on' : 'off')]);
  items.push(['auto', 'Pass for me when I can’t beat: ' + (store.settings.autoPass ? 'on' : 'off')]);
  items.push(['flash', 'Clear ghosting']);
  items.push(['leave', 'Leave room']);
  const body =
    '<div class="menu-list">' +
    items.map((it) => '<button type="button" data-value="' + it[0] + '">' + esc(it[1]) + '</button>').join('') +
    '</div>' +
    '<p class="small">' + esc(rulesSummary(session.game.rules, session.game.seats.length)) + '</p>';
  const pick = await openModal({ title: 'Menu', body, buttons: [{ label: 'Close', value: null }] });
  if (pick === 'help') {
    helpOpen = true;
    render();
  } else if (pick === 'lobby') backToLobby();
  else if (pick === 'resign') resign();
  else if (pick === 'name') askName();
  else if (pick === 'counter' || pick === 'auto') {
    if (pick === 'counter') store.settings.counter = !store.settings.counter;
    else store.settings.autoPass = !store.settings.autoPass;
    save();
    render();
  } else if (pick === 'flash') flashScreen();
  else if (pick === 'leave') confirmLeave();
}

// ---- join keypad -------------------------------------------------------------------

function buildKeypad() {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'join'];
  $('#keypad').innerHTML = keys
    .map((k) => {
      const label = k === 'del' ? 'Delete' : k === 'join' ? 'Join' : k;
      return '<button type="button" data-key="' + k + '"' + (k === 'join' ? ' class="primary"' : '') + '>' + label + '</button>';
    })
    .join('');
}

function pressKey(k) {
  if (k === 'del') joinCode = joinCode.slice(0, -1);
  else if (k === 'join') {
    if (joinCode.length === 4) {
      const code = joinCode;
      joinCode = '';
      joinGame(code);
      return;
    }
  } else if (joinCode.length < 4) joinCode += k;
  render();
}

// ---- modal -----------------------------------------------------------------------

let modalDone = null;
let modalClick = null;

function openModal(opts) {
  if (modalDone) closeModal(null);
  const modal = $('#modal');
  setText($('#modal-title'), opts.title);
  $('.modal-body', modal).innerHTML = opts.body || '';
  $('.modal-buttons', modal).innerHTML = (opts.buttons || [])
    .map(
      (b, k) =>
        '<button type="button" data-btn="' + k + '"' + (b.primary ? ' class="primary"' : '') + '>' + esc(b.label) + '</button>',
    )
    .join('');
  modal.hidden = false;
  modalClick = opts.onClick || null;
  return new Promise((resolve) => {
    modalDone = (value) => resolve(value);
    modal._buttons = opts.buttons || [];
  });
}

function closeModal(value) {
  const modal = $('#modal');
  modal.hidden = true;
  const done = modalDone;
  modalDone = null;
  modalClick = null;
  if (done) done(value);
}

function onModalClick(event) {
  const btn = event.target.closest('button');
  if (!btn) return;
  if (modalClick && modalClick(btn)) return;
  if (btn.dataset.btn !== undefined) {
    const b = $('#modal')._buttons[Number(btn.dataset.btn)];
    closeModal(b ? b.value : null);
  } else if (btn.dataset.value !== undefined) closeModal(btn.dataset.value);
}

// ---- e-ink helpers ---------------------------------------------------------------

// Full-screen black then white: clears ghosting on e-ink panels.
function flashScreen() {
  const flash = $('#flash');
  flash.className = '';
  flash.hidden = false;
  setTimeout(() => {
    flash.className = 'white';
    setTimeout(() => {
      flash.hidden = true;
    }, 250);
  }, 250);
}

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible' && store.room) {
      wakeLock = await navigator.wakeLock.request('screen');
    }
  } catch (err) {
    wakeLock = null;
  }
}

function releaseWakeLock() {
  if (wakeLock) wakeLock.release().catch(() => {});
  wakeLock = null;
}

// ---- start -----------------------------------------------------------------------

function onGo(go) {
  if (go === 'host') hostGame();
  else if (go === 'join') {
    view = 'join';
    joinCode = '';
    render();
  } else if (go === 'home') {
    view = 'home';
    render();
  } else if (go === 'help') {
    helpOpen = true;
    render();
  } else if (go === 'back') {
    helpOpen = false;
    render();
  } else if (go === 'leave') leaveRoom();
  else if (go === 'name') askName();
  else if (go === 'start') startGame();
}

function init() {
  buildKeypad();
  document.addEventListener('click', (event) => {
    const cardEl = event.target.closest('#hand .card');
    if (cardEl) {
      tapCard(Number(cardEl.dataset.c));
      return;
    }
    const t = event.target.closest('button');
    if (!t || t.closest('#modal')) return;
    if (t.dataset.go) onGo(t.dataset.go);
    else if (t.dataset.act) onAction(t.dataset.act);
    else if (t.dataset.key) pressKey(t.dataset.key);
    else if (t.dataset.rule && session && role() === 'h' && screenName() === 'lobby') {
      const rules = normalizeRules(ruleFromButton(t, session.game.rules));
      store.rules = rules;
      save();
      session.update((g) => {
        if (g.started) return false;
        g.rules = rules;
        return undefined;
      });
    } else if (t.id === 'menu-btn') openMenu();
  });
  $('#modal').addEventListener('click', onModalClick);
  document.addEventListener('keydown', onKey);

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(render, 120);
  });
  const wake = () => {
    if (relay) relay.wake();
    if (session) {
      session.tick();
      session.push();
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      wake();
      requestWakeLock();
      render();
    }
  });
  window.addEventListener('online', wake);
  window.addEventListener('pageshow', wake);

  const join = (params.get('join') || '').replace(/\D/g, '');
  if (store.room) {
    if (join && join !== store.room.code && store.room.role === 'g') joinGame(join.slice(0, 4));
    else openRoom();
  } else if (join.length === 4) joinGame(join);
  else render();

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // When a new version takes over, reload once so every player runs the same rules. The game is
    // saved, so a reload mid-game is safe. No reload on the very first visit (no old version).
    if (navigator.serviceWorker.controller) {
      let reloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloading) return;
        reloading = true;
        location.reload();
      });
    }
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

init();

// For debugging in the console: what the cards in your hand are called.
window.paoDeKuai = { cardName };
