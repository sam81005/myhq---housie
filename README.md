# myHQ Housie

A stand-alone Housie (Tambola) game for office events. No sign-up: players type their name and the room code. Built from the Housie Rush game in `myhq-games-platform`, without the platform's login and database.

## The three screens

| Who | Link | What it does |
| --- | --- | --- |
| Host | `/host` | Type the host PIN, pick the prizes, **Create room**. You land on the admin page. |
| Host | `/admin/ABCD` | Call numbers (or auto-call), check claims, announce winners, remove players, new game, end game. |
| Big screen | `/screen/ABCD` | Share this on Zoom or the projector. Shows the QR code and room code while people join, then the current number, the 1–90 board, prizes and winner pop-ups. Can read numbers aloud. |
| Players | `/join/ABCD` (or the home page + code) | Name + room code, then their ticket, auto-marking, and Claim buttons. |

## How-to video

A 1-minute animated sample game (ticket, numbers being called and marked, an Early Five claim and win, each prize pattern, the rules) with play/pause, a progress bar and optional voice. Open it from **▶ How to play** on the join page and player screen, **▶ Play how-to video** on the big screen's waiting page, or at `/how-to` (good for screen-sharing before the game).

## How to run a game (Friday)

1. Open `/host` on your laptop, type the host PIN, pick prizes, press **Create room**.
2. On the admin page, copy the **Presenter screen** link and open it in another window. Share that window on Zoom (or put it on the TV).
3. Share the **Player link** in the chat (or let people scan the QR code on the big screen). Watch names appear.
4. When everyone's in, press **Start game**. Press **Call next number** each time, or set **Auto-call** (for example every 10 s). Auto-call pauses by itself when someone claims or a winner is being announced.
5. When a player claims, a pop-up opens on the admin page with their ticket already checked (✓ or ✗). Press **Announce** to make them the winner (everyone sees a winner pop-up with confetti) or **Reject** (that player can't claim that prize again). If two people complete a prize on the same number, the pop-up offers to announce both.
6. **Players → Ticket** shows anyone's ticket and which prizes it has, with **Award** if someone shouted instead of tapping Claim.
7. **Remove** takes a player out (they see a "you've been removed" screen). **Add back** undoes it.
8. **End game & show results** shows the winners on every screen. **New game** keeps the same room code and players and deals everyone a fresh ticket.

If you close the admin tab, open `/host` → "Open a room you already made" with the room code and PIN. You can also run the admin page on a second laptop that way.

## Prizes

**One prize per player** is on by default (tick box when you create a room or start a new game). Once someone wins, they can't claim another prize and get a "you've already won" note, so more people go home with something. When everyone still playing has a prize, winners may win again, so no prize is ever stuck. In 1,000 demo games with 30 players this gave 6–7 different winners every game and no unwon prizes (`npm run demo`).

Early Five, Top Line, Middle Line, Bottom Line, Four Corners (first and last numbers of the top and bottom rows) and Full House. Untick any you don't want when you create the room or start a new game.

## Setup (Vercel)

- Import this repo into Vercel (framework: Vite, no settings to change).
- Add a Redis database: project → **Storage** → **Create Database** → **Upstash for Redis** (free) → connect it to the project. It adds `KV_REST_API_URL` and `KV_REST_API_TOKEN`. Any Redis with `REDIS_URL` works too.
- Optional: set `HOST_PIN` in Settings → Environment Variables to change the host PIN (default `myhq2026`), then redeploy.
- Without a database the app still loads, but rooms live in memory and break across Vercel's servers, so always add Redis before a real game.

## How it works

- `lib/game.js`: rules (tickets, prizes, number calls) shared by the server and screens.
- `lib/server.js`: every action (create, join, claim, call, decide, remove, …). The server checks each claim against the numbers called and keeps the calling order secret.
- `lib/store.js`: Upstash Redis / Redis / in-memory.
- `api/room.js`: the one Vercel Function. The public room view is cached by Vercel's CDN for 1 second, so 100 phones polling every second cost about one database read per second.
- `src/`: React screens (`pages/Join`, `Player`, `Host`, `Admin`, `Screen`).

Rooms are deleted automatically 3 days after their last change.

## Local

```bash
npm install
npm test                 # server tests (tickets, claims, removal, 90 calls, new game)
npm run build && npm start   # http://localhost:8787 with an in-memory store
```

## Security and bots (red-team pass, 15 Dec 2026)

`npm test` runs `scripts/redteam.mjs`: 27 attacks a troll or bot would try. What protects the game:

- **Vercel's bot check** sits in front of the site and turns away automated browsers.
- **Join bot traps:** a hidden form field people never see, a minimum fill time, no links/HTML/reserved names ("Host", "Admin"), and only this site's own pages can post.
- **Lock room** (admin top bar): once everyone's in, no new player can join. Players already in can still reload.
- **Remove** blocks that name and that phone from coming back. **Add back** undoes it.
- **Claims are checked by the server:** an incomplete claim is rejected at once (the player sees why, the host gets a small note, no pop-up), and each player gets one claim per prize, so claim spam is impossible.
- **Host PIN:** 10 wrong guesses from one network lock it out for 15 minutes. The admin page uses a long secret key, not the PIN, so a lockout never kicks out a host who's already in. **Set your own `HOST_PIN`** in Vercel → Settings → Environment Variables, then redeploy, because the default is written in this README.
- **Rate limits** on joins and requests per network, sized for a whole office on one wifi.
- **Nothing secret in the public view:** no player keys, admin key, tickets or upcoming numbers.
- **Security headers:** strict Content-Security-Policy, no framing, no sniffing, HTTPS only.
- `?selftest=1&pin=…` plays a full game against the live database (needs the host PIN, at most once every 2 minutes).
