# myHQ Wingo

A stand-alone number-placing game for office events. No sign-up: players type their name and the room code.
(This app used to be Housie. That version is saved on the `housie` branch.)

## How Wingo works

- Everyone gets the **same 6 × 6 grid** with 6 numbers already in (one in every row and column), and the **same numbers**, dealt one at a time on a **shared timer** (12 seconds each by default).
- Players drag each number into an empty box, or tap a green box. While the number's time runs, they can move it or take it back. When time's up it's locked in.
- **Each row must go up from left to right, and each column from top to bottom.** Diagonals don't matter. A number can only go where it keeps that order (green boxes show where), and a number that fits nowhere is skipped.
- **Each full row or column is 1 point** (12 at most).
- When the timer runs out (40 numbers by default): **most points wins the 🏠 Full House (1st)**, then 🥈 2nd and 🥉 3rd. On equal points, whoever got there first (by the shared timer) is ahead.
- If someone fills the whole grid, the game ends when that number's time is up (anyone else who finishes on it still counts).
- **⚡ Lightning round** (on by default): the last 5 numbers come about twice as fast (6 s when the rest are 12 s), with a ticking sound in the last 3 seconds and a red timer.
- **🔥 Shout-outs:** the moment anyone finishes a row or column, the big screen (and the admin page) pops "Priya finished Row 2!". Phones get a 👑 pop-up when someone takes the lead.

Numbers go from 1 to 90. Each round hides a "perfect" grid: the starting numbers come from it, and the deal is its other 30 numbers plus extras that don't fit it, shuffled. So a perfect grid is always possible, but only with luck and a plan.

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

## How it plays (`npm run demo`)

Simulated games with 30 players (two thirds playing sensibly, one third putting numbers anywhere), 40 numbers each: the winner averages about 6 of 12 points, a typical player gets 3, and someone fills the whole grid in only about 2% of games. (The first version, 5 × 5 with 30 numbers, was too easy: the winner got 7–8 of 10 and a quarter of games had a perfect grid.)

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
