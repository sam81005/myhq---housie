# myHQ Wingo

A stand-alone number-placing game for office events. No sign-up: players type their name and the room code.
(This app used to be Housie. That version is saved on the `housie` branch.)

## How Wingo works (v2)

- Everyone gets the **same 6 × 6 grid** with 6 fixed numbers (one in every row and column), and the **same number every 12 seconds**.
- Players **tap an empty box** to place it, or **Skip**. Once placed, a number stays. A number not placed in time is gone.
- **Each row must go up from left to right, and each column from top to bottom.** Diagonals don't count. There are **no hints**: empty boxes all look the same, a wrong box just shakes, and nobody is told when a number fits nowhere.
- **Points:** a full row or column is **50**; a row and a column with one number is **50 + 50 + 30 = 130**. Each line scores once. Nothing for placing, skipping or wrong taps; no negative points.
- **Power-ups:** ⚡ **Double Trouble** (once a game) doubles the line points of the next placement (100 or 260). It's used up by a successful placement even if it scores 0; a refused tap or a number that times out keeps it. 🧽 **Empty Cell** (twice a game) clears one of your own numbers, not a fixed one and not one in a scored line. The cleared number is gone for good, and the number being dealt can still be placed.
- **Bonuses** (once each, never doubled): 🐦 Early Bird +20 (a line within the first 10 numbers), 🎩 Hat-trick +30 (3 lines), 🧠 Mastermind +50 (5 lines), 🛡️ Untouched +30 (3+ lines at the end without using Empty Cell).
- **Live pop-ups:** the server picks at most one real event every ~17 s (Double Trouble scores, two-line moves, bonuses, a new leader, big climbs), shows it ~3.5 s on every phone and the big screen, and never features the same player twice in a row. Players see their own "+50 ROW COMPLETE" etc. as it happens.
- **Leaderboard** live on every phone and the big screen, **hidden for the final 5 numbers** (the host still sees it). At the end the podium is revealed **3rd → 2nd → 1st**.
- **Ties:** points, then lines, then two-line moves, then fewer power-ups used, then who reached their score first (server time), then a fixed random draw. So there are always 3 different winners when 3 or more people played.
- All scoring, power-ups and timing are checked on the server. The ⚡ lightning round (last 5 numbers faster) is still there but **off by default**.

Numbers go from 1 to 90. Each round hides a "perfect" grid: the starting numbers come from it, and the deal is its other 30 numbers plus extras that don't fit it, shuffled. So a perfect grid is always possible, but only with luck and a plan. To keep games about equally hard, the server makes 9 deals, plays each quickly with 12 simple bots, and keeps the middle one.

## The screens

| Who | Link | What it does |
| --- | --- | --- |
| Host | `/host` | Host PIN, game name, seconds per number, how many numbers, **Create room**. |
| Host | `/admin/ABCD` | Start game, pause/resume the timer, deal the next number now, end game, new game. Live leaderboard, anyone's grid, rejoin codes, remove players, lock room. |
| Big screen | `/screen/ABCD` | Share on Zoom or the TV. QR code and room code while people join, then the current number with the timer, the leaderboard and the starting grid, then the podium. Can read numbers aloud. |
| Players | `/join/ABCD` | Name + room code, then their grid. Fits one phone screen without scrolling. |
| Anyone | `/how-to` | A 1½-minute animated sample game with play/pause and optional voice. Also behind **▶ How to play** buttons on the join page, the player screen, the big screen's waiting page and the admin bar. |

## How to run a game

1. Open `/host`, type the host PIN, pick the timing (12 s × 40 numbers with the lightning round ≈ 7½ minutes is a good start), **Create room**.
2. Open the **presenter screen** from the admin page and share that window on Zoom (or the TV). Play the how-to video there while people join.
3. Share the **player link** in the chat, or let people scan the QR code. Press **Lock room** once everyone's in, if you like.
4. Press **Start game**. Numbers now come on their own every few seconds. **Pause timer** stops it for everyone; **Next number now** skips the wait when everyone has placed it.
5. The game ends by itself when the last number's time is up (or press **End game**). Every screen shows the podium. **New game** keeps the room code and players and deals a fresh grid.

The game runs on the server's clock, so it keeps going even if the admin tab is closed. To get back in, open `/host` → "Open a room you already made".

## How it plays (`node scripts/balance.mjs 80 300`)

300 simulated games × 80 players, 40 numbers: a typical player finishes about 4 of 12 lines and scores about 280; the winner usually has about 590 (3rd place about 540); 8% of players score nothing. About 37% of numbers fit nowhere on a player's grid when dealt. Power-ups are worth about 40 points to a careful player. Early Bird counts the first 10 numbers (about 11% of players get it); at 5 numbers only 0.3% did.

## Tests

`npm test` (rules, server, 31 attack checks, 32 edge cases), `node scripts/load.mjs 100` (100 players at once), `/api/room?selftest=1&pin=…` (a full game against the real database).

## Setup (Vercel)

- Import this repo into Vercel (framework: Vite).
- Add a Redis database: project → **Storage** → **Upstash for Redis** (free) → connect it. It adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` (`REDIS_URL` works too).
- Set `HOST_PIN` in Settings → Environment Variables (default `myhq2026`), then redeploy.

## How it works

- `lib/wingo.js`: rules shared by the server and screens (placing, lines, the shared timer, ranking, dealing).
- `lib/server.js`: every action. The server checks each move, keeps future numbers secret and works out the current number from the clock.
- `lib/store.js`: Upstash Redis / Redis / in-memory. `api/room.js`: the one Vercel Function; the public room view is cached by the CDN for 1 second.
- `src/`: React screens. Rooms are deleted 3 days after their last change.

## Local

```bash
npm install
npm test                     # rules and server tests, 31 red-team checks, 27 edge cases
npm run demo                 # simulated games
npm run build && npm start   # http://localhost:8787 with an in-memory store
```

## Security and bots

- Vercel's bot check in front of the site; join bot traps (hidden field, minimum fill time, no links/HTML/reserved names, same-site posts only); **Lock room**; removed players stay out.
- Every move is checked by the server: only the current number, only before its time is up (2 s grace), only in a box that keeps the order. Players can't see future numbers or other players' grids.
- Host PIN: 10 wrong guesses from one network lock it out for 15 minutes; the admin page uses a long secret key. Rate limits per network and per player. Strict security headers.
- `?selftest=1&pin=…` plays a full game against the live database (host PIN needed, once every 2 minutes).
