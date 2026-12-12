# Pao De Kuai (跑得快, Run Fast) for e-ink

Pao De Kuai for 2 to 4 players over the internet, one player per device, made for black-and-white
e-ink tablets (Boox Note Air 2) and laptops, and playable in any browser. Static files, no build step,
no dependencies, no server of its own.

**Play:** https://weilidai2001.github.io/eink-pao-de-kuai/

## How it works

1. Each device types a short name once; it is kept for next time.
2. On one device tap **Host a game** and read out the four-digit room code.
3. On each other device (up to three) tap **Join a game** and type the code on the big keypad.
4. When everyone is in, the host picks the rules and taps **Start**.
5. Tap cards to pick them, then **Play**. Beat the last cards played or **Pass**. First to play
   all their cards wins.

The host can go back to **Menu → Players & rules** between games to let people join or leave.

Every device needs the internet: they meet through public MQTT relays over secure WebSockets, the
same approach as [eink-battleship](https://github.com/weilidai2001/eink-battleship) and the
[tank-wars](https://github.com/weilidai2001/tank-wars-game) LAN mode.

## The rules in short

- 50 cards (only ♠2, no ♠A, two jokers): 16 each for 2 or 3 players, 12 each for 4. The rest stay
  face down all game. The host can switch to the 15-card version (11 each for 4), or take the
  jokers out.
- 3 is lowest, then up to A, 2, the small joker and the big joker. The holder of ♠3 (or ♠4 if ♠3
  wasn't dealt) leads the first game.
- Plays: single, pair, 3+ pairs in a row, straight of 4+, three of a kind (alone, with 1 card,
  or with a pair), plane (triples in a row, alone or with 1 card or a pair each), bomb (four of a
  kind, three aces in the 16-card game, or both jokers, the biggest). An answer has the same shape
  and the same extras. Turns go round the table; when everyone else has passed, whoever played
  last leads again.
- You may always pass; the host can turn on "must beat if you can". When the next player has
  one card left, a single must be your highest card.
- Every loser pays the winner a point per card left, double if they never played, nothing for one
  card. A bomb that isn't beaten by a bigger one wins 10 from every other player. If someone gives
  up, the player with the fewest cards wins and only the one who gave up pays.
- Tribute: before the next game the player with the most cards left gives the winner a card of
  their choice, gets any card back, and leads. No tribute if they were dealt both jokers; then the
  winner leads.

[docs/research.md](docs/research.md) has the sources and where they disagree.

## Features

- Built for e-ink: pure black and white, no animation, big cards sized to the screen, and picked
  cards turn black. Only what changed is redrawn. **Menu → Clear ghosting** flashes the panel.
- **Hint** picks a legal play for you (tap again for the next one), and the line above your hand
  says what your picked cards make or why they can't be played. Good for younger players.
- Optional card counter (how many of each rank you can't see) and auto-pass.
- Survives the real world: lost or repeated messages, the tablet sleeping, or a page reload. The
  game is saved on every move and picks up where it left off. Scores carry across games. Guests
  only send their own turns; the host checks each one and sends the game to everyone.
- Laptop keys: Enter plays, P passes, H hints, Esc clears.

## On a Boox

Open the link in the browser, then use the browser menu's **Add to Home screen** for a full-screen
app. The **Normal** or **HD** refresh mode in the E-Ink Center shows the cards best.

## Development

```bash
npm test     # rules, scoring and full simulated games over a lossy relay (Node 18+)
npm start    # serves on http://localhost:8675
```

To play several seats on one computer, give each extra tab its own `?seat=` so they keep separate
saved games, e.g. `http://localhost:8675/?seat=b&join=1234`, `?seat=c&join=1234`.

| File | What it does |
|---|---|
| `js/rules.js` | Deck, deal, what cards make a play, what beats what, hints |
| `js/match.js` | One game as plain data: seats, a deal seed and a log of turns; scoring |
| `js/session.js` | Keeps every device in step over an unreliable relay, with the host as the hub |
| `js/net.js`, `js/mqtt.js` | Room topics on public MQTT brokers; a tiny MQTT client |
| `js/app.js` | Screens, cards, taps, layout |

Every device deals the same hands from a seed the host picks, so a player with developer tools
could peek at the other hands. That is fine for family games; it keeps the game simple and robust.

When you change a file the app caches, bump `CACHE` in `sw.js` so installed copies update.

## License

MIT
