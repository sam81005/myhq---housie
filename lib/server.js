// The game server. Every screen talks to it through /api/room (see api/room.js).
// Rooms live in the store (Redis on Vercel). The host's secret admin key protects host actions.

import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { ACHIEVEMENTS, CODE_LETTERS, DEFAULT_PER, DEFAULT_TOTAL, GRACE_MS, HIDE_LAST, LINES, PER_CHOICES, POWER, TOTAL_CHOICES, canPlace, cleanCode, cleanName, clock, drawFor, earnedLabel, fastFor, inScoredLine, makeFairRound, rank, scorePlacement, untouched, windowEnd, botPick, makeLivelyPracticeRound } from './wingo.js'
import { getStore } from './store.js'

const MAX_PLAYERS = 400
const DEFAULT_PIN = 'myhq2026'
const hostPin = () => process.env.HOST_PIN || DEFAULT_PIN

// v2 keys start with w2: so this version never reads or changes rooms of the earlier version (same database).
const K = {
  meta: (c) => `w2:${c}:meta`,
  players: (c) => `w2:${c}:players`,
  grids: (c, r) => `w2:${c}:grids:${r}`,
  scores: (c, r) => `w2:${c}:scores:${r}`,
  seen: (c) => `w2:${c}:seen`,
  feat: (c, r) => `w2:${c}:feat:${r}`,
  featSlot: (c, r, b) => `w2:${c}:featslot:${r}:${b}`,
  lock: (c, p) => `w2:${c}:lock:${p}`,
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status }
}
const fail = (status, message) => { throw new HttpError(status, message) }
const token = (n = 16) => randomBytes(n).toString('base64url')
const str = (v, max = 64) => (typeof v === 'string' ? v.slice(0, max) : '')

// Per-server-instance rate limits (cost nothing in the database). Generous enough for a whole office
// behind one wifi IP, tight enough to stop a script hammering the game.
const buckets = new Map()
function limit(key, max, windowMs) {
  if (process.env.WINGO_NO_LIMITS === '1') return // local demo scripts only
  const now = Date.now()
  let b = buckets.get(key)
  if (!b || now > b.reset) { b = { n: 0, reset: now + windowMs }; buckets.set(key, b) }
  b.n += 1
  if (buckets.size > 5000) for (const [k, v] of buckets) if (now > v.reset) buckets.delete(k)
  if (b.n > max) fail(429, 'Too many tries. Wait a minute and try again.')
}

// Wrong host PINs are counted in the database per IP, so guessing is slow across every server.
async function checkPin(pin, ip) {
  const s = getStore()
  const key = `wg:pinfail:${ip || 'unknown'}`
  const fails = Number(await s.get(key) || 0)
  if (fails >= 30) fail(429, 'Too many wrong PINs from this network. Wait 15 minutes.')
  if (!same(String(pin || '').trim(), hostPin())) {
    await s.incr(key)
    await s.expireIn(key, 15 * 60)
    fail(403, 'Wrong host PIN.')
  }
}

const BAD_NAME = /(https?:|www\.|\.(com|in|net|org|io|xyz|ly)\b|<|>|@everyone)/i
const RESERVED = new Set(['host', 'admin', 'administrator', 'moderator', 'system', 'myhq'])
const safe = (f, fallback) => { try { return f() } catch { return fallback } }
const parse = (s, fallback = null) => { try { return s == null ? fallback : JSON.parse(s) } catch { return fallback } }
const same = (a, b) => {
  const x = Buffer.from(String(a || '')); const y = Buffer.from(String(b || ''))
  return x.length === y.length && timingSafeEqual(x, y)
}

async function loadMeta(code) {
  const meta = parse(await getStore().get(K.meta(code)))
  if (!meta) fail(404, 'Room not found. Check the room code with your host.')
  return meta
}
const saveMeta = (meta) => getStore().set(K.meta(meta.code), JSON.stringify(meta))

async function players(code) {
  const all = await getStore().hgetall(K.players(code))
  return Object.values(all).map((s) => parse(s)).filter(Boolean).sort((a, b) => a.joinedAt - b.joinedAt)
}

async function touch(code, round) {
  const s = getStore()
  await Promise.all([s.expire(K.players(code)), s.expire(K.grids(code, round)), s.expire(K.scores(code, round)), s.expire(K.seen(code))])
}

async function player(code, pid, tok) {
  const p = parse(await getStore().hget(K.players(code), str(pid, 32)))
  if (!p || !same(p.token, tok)) fail(403, 'We couldn’t find you in this room. Join again with your name.')
  return p
}

function requireAdmin(meta, key) {
  if (!same(meta.adminKey, key)) fail(403, 'This admin link isn’t valid for this room. Open the room from the host page with the host PIN.')
}

const publicPlayer = (p) => ({ id: p.id, name: p.name, removed: !!p.removed, joinedAt: p.joinedAt, ...(p.bot ? { bot: true } : {}) })

/** A player's grid for this round: the shared starting numbers, their moves, points and power-ups. */
async function gridFor(meta, pid) {
  const s = getStore()
  const key = K.grids(meta.code, meta.round)
  let g = parse(await s.hget(key, pid))
  if (!g) {
    g = freshGrid(meta)
    await s.hset(key, pid, JSON.stringify(g))
    await s.expire(key)
  }
  return g
}
const freshGrid = (meta) => ({
  cells: meta.start.slice(), placed: {}, skipped: {}, removed: [],
  scored: { rows: [], cols: [] }, lines: 0, ach: {}, points: 0, doubles: 0,
  double: 0, empty: 0, moves: 0, at: 0, last: null,
})
const powersLeft = (g) => ({ double: POWER.double - (g.double || 0), empty: POWER.empty - (g.empty || 0) })
/** What a player sees of their own grid and score (also restores everything after a refresh). */
const publicGrid = (g, ended) => ({
  cells: g.cells, placed: g.placed, skipped: g.skipped || {}, scored: g.scored, lines: g.lines,
  points: g.points + (ended && untouched(g) ? ACHIEVEMENTS.untouched.pts : 0),
  ach: { ...g.ach, ...(ended && untouched(g) ? { untouched: true } : {}) },
  powers: powersLeft(g), doubles: g.doubles,
})
const scoreOf = (g) => ({ points: g.points, lines: g.lines, doubles: g.doubles, powers: (g.double || 0) + (g.empty || 0), empty: g.empty || 0, ach: Object.keys(g.ach || {}), at: g.at, played: g.moves > 0, last: g.last })

/** Where the game stands right now, worked out from the shared timer. */
function phase(meta, now = Date.now()) {
  const c = clock(meta.timing, now)
  let status = meta.status
  if (status === 'playing' && c.over) status = 'ended'
  const endN = meta.timing.endN || meta.timing.total
  const finalStretch = status === 'playing' && c.n > meta.timing.total - HIDE_LAST && c.n <= endN
  // The host decides: 'auto' hides the scores for the final numbers, 'hidden' hides them until the end, 'shown' never hides them.
  const board = meta.board || 'auto'
  const hidden = status !== 'ended' && (board === 'hidden' || (board === 'auto' && finalStretch))
  return { ...c, status, hidden, hiddenBy: hidden ? (board === 'hidden' ? 'host' : 'final') : null }
}

/** Every player's score, ranked. Untouched is added once the game is over. */
async function scoreTable(meta, ended) {
  const [all, ps] = await Promise.all([getStore().hgetall(K.scores(meta.code, meta.round)), players(meta.code)])
  const rows = ps.filter((p) => !p.removed).map((p) => {
    const sc = parse(all[p.id]) || {}
    const bonus = ended && untouched(sc) ? ACHIEVEMENTS.untouched.pts : 0
    return {
      id: p.id, name: p.name, points: (sc.points || 0) + bonus, lines: sc.lines || 0, doubles: sc.doubles || 0,
      powers: sc.powers || 0, at: sc.at || 0, played: !!sc.played, draw: drawFor(meta.seed, p.id),
      ach: [...(sc.ach || []), ...(bonus ? ['untouched'] : [])], last: sc.last || null,
    }
  })
  return rank(rows)
}
const publicRow = (r) => ({ id: r.id, name: r.name, points: r.points, lines: r.lines, place: r.place, ach: r.ach })

// ---------- live pop-ups ----------
// One featured pop-up at most every FEAT_MS, chosen on the server from real moves, so 100 players
// never flood the screens. Bigger moves win; the same player isn't featured twice in a row.
const FEAT_MS = 17000
const SHOW_MS = 4000
function eventText(r) {
  const e = r.last
  if (!e) return null
  if (e.double && e.base) return { prio: 300 + e.base, text: `⚡ ${r.name} used Double Trouble and earned ${e.base} points!` }
  if (e.count === 2) return { prio: 250, text: `💥 ${r.name} completed two lines in one move!` }
  if (e.got?.includes('master')) return { prio: 220, text: `🧠 ${r.name} is a Mastermind: 5 lines done!` }
  if (e.got?.includes('hat')) return { prio: 180, text: `🎯 ${r.name} completed their third line!` }
  if (e.got?.includes('early')) return { prio: 170, text: `🐦 ${r.name} got the Early Bird bonus!` }
  if (e.base) return { prio: 100 + e.base, text: `🔥 ${r.name} just scored ${e.total} points!` }
  return null
}
async function featured(meta, table, ph, now) {
  const s = getStore()
  const feat = parse(await s.get(K.feat(meta.code, meta.round))) || { at: 0, recent: [], ranks: {}, leader: null }
  const show = feat.text && now - feat.at < SHOW_MS ? { text: feat.text, at: feat.at } : null
  if (ph.status !== 'playing' || now - feat.at < FEAT_MS) return show
  const cands = []
  for (const r of table) {
    if (!r.last || r.last.at <= feat.at || now - r.last.at > 20000) continue
    const ev = eventText(r)
    if (ev) cands.push({ pid: r.id, ...ev })
  }
  const ranks = Object.fromEntries(table.filter((r) => r.place).map((r) => [r.id, r.place]))
  const leader = table[0]?.points > 0 ? table[0].id : null
  if (!ph.hidden) {
    if (leader && feat.leader && leader !== feat.leader) cands.push({ pid: leader, prio: 280, text: `🏆 ${table[0].name} just took the lead!` })
    for (const r of table) {
      const before = feat.ranks[r.id]
      if (before && r.place && before - r.place >= 5) cands.push({ pid: r.id, prio: 120 + (before - r.place), text: `🚀 ${r.name} climbed ${before - r.place} positions!` })
    }
  }
  const pick = cands.filter((c) => !feat.recent.slice(-2).includes(c.pid)).sort((a, b) => b.prio - a.prio)[0]
  // Write only when there is something to show, or to refresh the rank snapshot every ~17 s; one writer per second.
  if (!pick && (ph.hidden || now - (feat.snap || 0) < FEAT_MS)) return show
  if (!(await s.setnx(K.featSlot(meta.code, meta.round, Math.floor(now / 1000)), now, 60))) return show
  const next = { ...feat, snap: ph.hidden ? feat.snap : now, ranks: ph.hidden ? feat.ranks : ranks, leader: ph.hidden ? feat.leader : leader }
  if (pick) Object.assign(next, { at: now, text: pick.text, pid: pick.pid, recent: [...feat.recent.slice(-3), pick.pid] })
  await s.set(K.feat(meta.code, meta.round), JSON.stringify(next))
  return pick ? { text: pick.text, at: now } : show
}

async function publicState(code) {
  const meta = await loadMeta(code)
  if (meta.demo) await botsPlay(meta).catch(() => {})
  const now = Date.now()
  const ph = phase(meta, now)
  const ended = ph.status === 'ended'
  const [ps, table] = await Promise.all([players(code), scoreTable(meta, ended)])
  const shown = ph.n ? meta.order.slice(0, ph.n) : []
  const feat = meta.status === 'playing' ? await featured(meta, table, ph, now).catch(() => null) : null // a pop-up must never break the game screen
  return {
    meta,
    ps,
    table,
    view: {
      code: meta.code,
      title: meta.title,
      status: ph.status,
      locked: !!meta.locked,
      round: meta.round,
      per: meta.timing.per,
      total: meta.timing.total,
      endN: meta.timing.endN || meta.timing.total,
      lightning: !!meta.timing.fast,
      fast: meta.timing.fast || 0,
      planned: meta.planned || meta.timing.total,
      timing: meta.timing.startAt ? meta.timing : null,
      start: meta.start,
      calls: shown,
      current: ph.n && ph.status === 'playing' ? { n: ph.n, num: meta.order[ph.n - 1] } : null,
      perfect: meta.perfect || null,
      players: ps.map(publicPlayer),
      // The scores stay on the server during the final numbers: players see only their own.
      hidden: ph.hidden,
      hiddenBy: ph.hiddenBy,
      board: meta.board || 'auto',
      demo: !!meta.demo,
      table: ph.hidden ? null : table.map(publicRow),
      count: table.length,
      feat,
      now,
    },
  }
}

// ---------- actions ----------

function settings({ per, total, lightning }) {
  const p = PER_CHOICES.includes(Number(per)) ? Number(per) : DEFAULT_PER
  const t = TOTAL_CHOICES.includes(Number(total)) ? Number(total) : DEFAULT_TOTAL
  return { per: p * 1000, total: t, fast: lightning ? fastFor(p * 1000) : 0 } // lightning round: off unless the host turns it on
}

function freshRound(meta, opts) {
  const { per, total, fast } = settings(opts)
  const { start, order } = makeFairRound(total)
  meta.start = start
  meta.order = order
  meta.timing = { startAt: 0, per, total, fast, endN: total, pausedAt: 0, pausedMs: 0 }
  meta.planned = total
  meta.status = 'lobby'
  meta.perfect = null
  meta.endedAt = 0
  meta.seed = token(8)
}

async function create({ pin, title, per, total, lightning }, ip) {
  await checkPin(pin, ip)
  const s = getStore()
  for (let i = 0; i < 20; i++) {
    const code = Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('')
    const meta = { code, title: cleanName(title) || 'myHQ Wingo', createdAt: Date.now(), round: 1, adminKey: token(18) }
    freshRound(meta, { per, total, lightning })
    if (await s.setnx(K.meta(code), JSON.stringify(meta))) return { code, adminKey: meta.adminKey }
  }
  fail(500, 'Couldn’t make a room code. Try again.')
}

async function adminLogin({ code, pin }, ip) {
  await checkPin(pin, ip)
  const meta = await loadMeta(code)
  return { code, adminKey: meta.adminKey }
}

async function seat(meta, p, extra = {}) {
  const ended = phase(meta).status === 'ended'
  return { pid: p.id, token: p.token, name: p.name, round: meta.round, grid: publicGrid(await gridFor(meta, p.id), ended), now: Date.now(), ...extra }
}

async function join({ code, name, pid, token: tok, hp, ms, moveCode }) {
  const meta = await loadMeta(code)
  pid = str(pid, 32); tok = str(tok, 64)
  const s = getStore()
  if (pid && tok) {
    const p = parse(await s.hget(K.players(code), String(pid)))
    if (p && same(p.token, tok)) {
      if (p.removed) fail(403, 'The host removed you from this room.')
      return seat(meta, p, { rejoined: true })
    }
  }
  // Bot traps: a hidden form field people never see, and a form filled in faster than a human can.
  if (str(hp)) fail(400, 'Couldn’t join. Reload the page and try again.')
  if (typeof ms === 'number' && ms < 700) fail(400, 'That was quick! Wait a second and press Join again.')
  const clean = cleanName(name)
  if (clean.length < 2 || !/[\p{L}]/u.test(clean)) fail(400, 'Type your name (at least 2 letters).')
  if (BAD_NAME.test(clean) || BAD_NAME.test(str(name, 200))) fail(400, 'Use your real name, without links or symbols.')
  if (RESERVED.has(clean.toLowerCase())) fail(400, 'Pick your own name, not that one.')
  const ps = await players(code)
  if (ps.length >= MAX_PLAYERS) fail(409, 'This room is full.')
  const lower = clean.toLowerCase()
  if (ps.some((p) => p.removed && p.name.toLowerCase() === lower)) fail(403, 'The host removed a player with this name. Ask the host if this is a mistake.')
  const taken = ps.find((p) => !p.removed && p.name.toLowerCase() === lower)
  if (taken) {
    // Same person on a new phone or browser: the host gives them a one-time code to take their seat back.
    const mc = str(moveCode, 8).trim()
    if (mc && taken.move && taken.move.until > Date.now() && same(taken.move.code, mc)) {
      taken.token = token(16)
      delete taken.move
      await s.hset(K.players(code), taken.id, JSON.stringify(taken))
      return seat(meta, taken, { rejoined: true, moved: true })
    }
    if (mc) fail(403, 'That rejoin code is wrong or expired. Ask the host for a new one.')
    fail(409, `Someone called “${clean}” is already in. If that’s you on a new phone, ask the host for a rejoin code. Otherwise add your surname or initial.`)
  }
  // New players only: a rejoin code (above) still works in a locked room or after the game.
  if (phase(meta).status === 'ended' && !meta.demo) fail(409, 'This game has finished. Ask your host for the next room code.')
  if (meta.locked) fail(423, 'The host has locked this room. Ask them to unlock it to let you in.')
  const p = { id: token(6), token: token(16), name: clean, joinedAt: Date.now(), removed: false }
  await s.hset(K.players(code), p.id, JSON.stringify(p))
  await touch(code, meta.round)
  return seat(meta, p, { rejoined: false })
}

async function me({ code, pid, token: tok }) {
  const meta = await loadMeta(code)
  const p = await player(code, pid, tok)
  if (p.removed) return { removed: true, name: p.name, round: meta.round }
  await getStore().hset(K.seen(code), p.id, String(Date.now()))
  return { removed: false, ...(await seat(meta, p)) }
}

async function ping({ code, pid, token: tok }) {
  const p = await player(code, pid, tok)
  await getStore().hset(K.seen(code), p.id, String(Date.now()))
  return { ok: true, removed: !!p.removed, now: Date.now() }
}

// One move at a time per player: a second tap while the first is still being saved is refused,
// so rapid taps can't place twice, score twice or spend a power-up twice.
async function withLock(meta, pid, fn) {
  const s = getStore()
  const key = K.lock(meta.code, pid)
  if (!(await s.setnx(key, Date.now(), 5))) fail(429, 'One move at a time.')
  try { return await fn() } finally { await s.del(key) }
}

/** Checks the number being dealt can still be used: it's the current number (or arrived within the grace). */
function liveNumber(meta, n, now) {
  const ph = phase(meta, now)
  if (meta.status === 'lobby' || !ph.n) fail(409, 'The game hasn’t started yet.')
  if (meta.status === 'ended') fail(409, 'The game has ended.')
  n = Number(n)
  if (!Number.isInteger(n) || n < 1) fail(400, 'That move isn’t valid.')
  const endN = meta.timing.endN || meta.timing.total
  const inTime = (k) => windowEnd(meta.timing, k) + GRACE_MS > ph.eff
  const ok = (n === ph.n && (!ph.over || inTime(n))) || (n === ph.n - 1 && inTime(n))
  if (n > endN || !ok) fail(409, n > ph.n ? 'That number hasn’t been dealt yet.' : 'Time’s up for that number.')
  return { n, num: meta.order[n - 1], ph }
}

async function saveMove(meta, pid, g, scoreChanged) {
  const s = getStore()
  await s.hset(K.grids(meta.code, meta.round), pid, JSON.stringify(g))
  if (scoreChanged) {
    await s.hset(K.scores(meta.code, meta.round), pid, JSON.stringify(scoreOf(g)))
    await s.expire(K.scores(meta.code, meta.round))
  }
}

/**
 * Place the number being dealt (number n of the game) in an empty box. Each number can be placed once;
 * a placed number stays. A box that breaks the order is refused and the player can try another box.
 * double = use Double Trouble on this placement.
 */
async function place({ code, pid, token: tok, n, cell, double }) {
  const meta = await loadMeta(code)
  const p = await player(code, pid, tok)
  if (p.removed) fail(403, 'The host removed you from this room.')
  cell = Number(cell)
  if (!Number.isInteger(cell) || cell < 0 || cell >= meta.start.length) fail(400, 'That move isn’t valid.')
  const now = Date.now()
  const { n: k, num } = liveNumber(meta, n, now)
  return withLock(meta, p.id, async () => {
    const g = await gridFor(meta, p.id)
    if (g.placed[k] != null) fail(409, 'You’ve already placed this number.')
    if (g.skipped?.[k]) fail(409, 'You skipped this number.')
    if (double && (g.double || 0) >= POWER.double) fail(409, 'You’ve already used Double Trouble.')
    if (g.cells[cell]) fail(409, meta.start[cell] ? 'That number is fixed.' : 'That box is already filled.')
    if (!canPlace(g.cells, cell, num)) fail(409, 'Doesn’t fit there.')
    g.cells[cell] = num
    g.placed[k] = cell
    g.moves = (g.moves || 0) + 1
    const firstMove = g.moves === 1
    const { state, earned } = scorePlacement({ scored: g.scored, lines: g.lines, ach: g.ach || {} }, g.cells, cell, { n: k, double: !!double })
    g.scored = state.scored
    g.lines = state.lines
    g.ach = state.ach
    if (double && earned.total) g.double = (g.double || 0) + 1 // used up only when the doubled move scores; otherwise kept for later
    if (earned.count === 2) g.doubles = (g.doubles || 0) + 1
    if (earned.total) {
      g.points += earned.total
      g.at = now
      g.last = { ...earned, n: k, at: now }
    }
    // A perfect grid ends the game when this number's time is up (anyone else who finishes on it still counts).
    if (g.lines === LINES && !meta.perfect) {
      const fresh = await loadMeta(code)
      if (!fresh.perfect && fresh.round === meta.round) {
        fresh.perfect = { pid: p.id, name: p.name, n: k }
        fresh.timing.endN = Math.min(fresh.timing.endN || fresh.timing.total, k)
        await saveMeta(fresh)
      }
    }
    await saveMove(meta, p.id, g, earned.total > 0 || !!double || firstMove)
    return { ok: true, grid: publicGrid(g), earned, labels: earnedLabel(earned), now }
  })
}

/** Skip the number being dealt: it can't be placed afterwards. */
async function pass({ code, pid, token: tok, n }) {
  const meta = await loadMeta(code)
  const p = await player(code, pid, tok)
  if (p.removed) fail(403, 'The host removed you from this room.')
  const { n: k } = liveNumber(meta, n, Date.now())
  return withLock(meta, p.id, async () => {
    const g = await gridFor(meta, p.id)
    if (g.placed[k] != null) fail(409, 'You’ve already placed this number.')
    g.skipped = { ...(g.skipped || {}), [k]: true }
    g.moves = (g.moves || 0) + 1
    await saveMove(meta, p.id, g, g.moves === 1)
    return { ok: true, grid: publicGrid(g), now: Date.now() }
  })
}

/**
 * Empty Cell power-up: remove one of your own numbers (not a fixed one, not one in a scored row or column).
 * The number is gone for good. The number being dealt is untouched and can still be placed.
 */
async function empty({ code, pid, token: tok, cell }) {
  const meta = await loadMeta(code)
  const p = await player(code, pid, tok)
  if (p.removed) fail(403, 'The host removed you from this room.')
  const ph = phase(meta)
  if (meta.status !== 'playing' || ph.status !== 'playing') fail(409, 'Empty Cell works only during the game.')
  cell = Number(cell)
  if (!Number.isInteger(cell) || cell < 0 || cell >= meta.start.length) fail(400, 'That move isn’t valid.')
  return withLock(meta, p.id, async () => {
    const g = await gridFor(meta, p.id)
    if ((g.empty || 0) >= POWER.empty) fail(409, 'You’ve used both Empty Cells.')
    if (meta.start[cell]) fail(409, 'Fixed numbers can’t be removed.')
    if (!g.cells[cell]) fail(409, 'That box is already empty.')
    if (inScoredLine(g.scored, cell)) fail(409, 'Numbers in a finished line can’t be removed.')
    g.removed = [...(g.removed || []), g.cells[cell]]
    g.cells[cell] = 0
    g.empty = (g.empty || 0) + 1
    g.moves = (g.moves || 0) + 1
    await saveMove(meta, p.id, g, true)
    return { ok: true, grid: publicGrid(g), now: Date.now() }
  })
}

// ---------- host actions ----------

async function start(meta) {
  if (meta.status !== 'lobby') fail(409, 'The game has already started.')
  meta.status = 'playing'
  meta.timing.startAt = Date.now()
  await saveMeta(meta)
  return { ok: true }
}

async function pause(meta, on) {
  const ph = phase(meta)
  if (ph.status !== 'playing') fail(409, 'The game isn’t running.')
  const t = meta.timing
  if (on && !t.pausedAt) t.pausedAt = Date.now()
  if (!on && t.pausedAt) { t.pausedMs += Date.now() - t.pausedAt; t.pausedAt = 0 }
  await saveMeta(meta)
  return { ok: true, paused: !!t.pausedAt }
}

/** Deal the next number now instead of waiting for the timer. */
async function skip(meta) {
  const ph = phase(meta)
  if (ph.status !== 'playing') fail(409, 'The game isn’t running.')
  if (ph.n >= (meta.timing.endN || meta.timing.total)) fail(409, 'That was the last number. End the game to see the winners.')
  meta.timing.startAt -= ph.left
  await saveMeta(meta)
  return { ok: true, n: ph.n + 1 }
}

async function end(meta) {
  if (meta.status === 'lobby') fail(409, 'The game hasn’t started yet.')
  if (meta.status !== 'ended') {
    meta.status = 'ended'
    meta.endedAt = Date.now()
    const ph = clock(meta.timing, meta.endedAt)
    if (!ph.over) meta.timing.endN = Math.max(1, ph.n) // nothing after this number counts
    await saveMeta(meta)
  }
  return { ok: true }
}

async function setRemoved(meta, { pid, removed }) {
  const s = getStore()
  const p = parse(await s.hget(K.players(meta.code), str(pid, 32)))
  if (!p) fail(404, 'Player not found.')
  p.removed = !!removed
  if (!removed) {
    const ps = await players(meta.code)
    if (ps.some((o) => o.id !== p.id && !o.removed && o.name.toLowerCase() === p.name.toLowerCase())) fail(409, `Someone else called ${p.name} is already in.`)
  }
  await s.hset(K.players(meta.code), p.id, JSON.stringify(p))
  return { ok: true }
}

async function newRound(meta, opts) {
  if (meta.demo) { const prev = await endDemo(meta); opts = { ...opts, per: opts.per ?? prev.per, total: opts.total ?? prev.total, lightning: opts.lightning ?? prev.lightning } }
  meta.round += 1
  freshRound(meta, { per: opts.per ?? meta.timing.per / 1000, total: opts.total ?? meta.planned, lightning: opts.lightning ?? !!meta.timing.fast })
  await saveMeta(meta)
  return { ok: true, round: meta.round }
}

// ---------- practice round ----------

const BOT_NAMES = ['Asha', 'Ravi', 'Meera', 'Kabir', 'Tara', 'Dev']

/** Practice bots make their move once per number, the first time anyone looks at the room during that number. */
async function botsPlay(meta) {
  if (meta.status !== 'playing') return
  const ph = phase(meta)
  if (ph.status !== 'playing' || !ph.n || ph.paused) return
  if (!(await getStore().setnx(`w2:${meta.code}:bots:${meta.round}:${ph.n}`, 1, 600))) return
  const bots = (await players(meta.code)).filter((p) => p.bot && !p.removed)
  const num = meta.order[ph.n - 1]
  await Promise.all(bots.map(async (p, i) => {
    try {
      const g = await gridFor(meta, p.id)
      if (g.placed[ph.n] != null || g.skipped?.[ph.n]) return
      const cell = Math.random() < 0.08 ? -1 : botPick(g.cells, num, 0.4 + i * 0.8) // each bot plays a little differently
      if (cell >= 0) await place({ code: meta.code, pid: p.id, token: p.token, n: ph.n, cell, double: !g.double && ph.n > 6 && Math.random() < 0.2 })
      else await pass({ code: meta.code, pid: p.id, token: p.token, n: ph.n })
    } catch { /* a bot that can't move just sits this number out */ }
  }))
}

/** A short practice round (15 numbers, 8 s each) with 6 bots, so everyone sees how scoring works. It doesn't count. */
async function demo(meta) {
  if (meta.status !== 'lobby') fail(409, 'Start the practice round from the waiting room, before the game starts.')
  if (!meta.demo) meta.demo = { per: meta.timing.per / 1000, total: meta.planned, lightning: !!meta.timing.fast }
  const { start, order } = makeLivelyPracticeRound()
  meta.start = start
  meta.order = order
  meta.timing = { startAt: 0, per: 8000, total: 15, fast: 0, endN: 15, pausedAt: 0, pausedMs: 0 }
  meta.planned = 15
  const s = getStore()
  const ps = await players(meta.code)
  for (const name of BOT_NAMES) {
    const full = `🤖 ${name}`
    const old = ps.find((p) => p.bot && p.name === full)
    const p = old ? { ...old, removed: false } : { id: token(6), token: token(16), name: full, joinedAt: Date.now(), removed: false, bot: true }
    await s.hset(K.players(meta.code), p.id, JSON.stringify(p))
  }
  await touch(meta.code, meta.round)
  await saveMeta(meta)
  return { ok: true }
}

/** Leaves practice mode: the bots go and the host's real settings come back. */
async function endDemo(meta) {
  const s = getStore()
  for (const p of await players(meta.code)) if (p.bot && !p.removed) await s.hset(K.players(meta.code), p.id, JSON.stringify({ ...p, removed: true }))
  const prev = meta.demo
  meta.demo = null
  return prev
}

async function adminState(code, key) {
  const { meta, ps, table, view } = await publicState(code)
  requireAdmin(meta, key)
  const s = getStore()
  // The grids and "last seen" times are extras: if reading them fails, the host still gets the scores.
  const [grids, seen] = await Promise.all([
    s.hgetall(K.grids(code, meta.round)).catch(() => ({})),
    s.hgetall(K.seen(code)).catch(() => ({})),
  ])
  const ended = view.status === 'ended'
  return {
    ...view,
    paused: !!meta.timing.pausedAt,
    // The host always sees the full leaderboard, also while it's hidden from players.
    table: table.map((r) => ({ ...publicRow(r), powers: r.powers, doubles: r.doubles })),
    events: safe(() => table.filter((r) => r.last?.total).sort((a, b) => b.last.at - a.last.at).slice(0, 8)
      .map((r) => ({ id: r.id, name: r.name, at: r.last.at, labels: earnedLabel(r.last) })), []),
    grids: Object.fromEntries(Object.entries(grids || {}).flatMap(([k, v]) => { try { return [[k, publicGrid(parse(v), ended)]] } catch { return [] } })),
    seen: Object.fromEntries(Object.entries(seen || {}).map(([k, v]) => [k, Number(v)])),
    players: ps.map(publicPlayer),
  }
}

/**
 * One entry point for every request. Returns { status, body, cache } where cache is the
 * number of seconds the CDN may share the answer (only the public room state is shared).
 */
export async function handle({ method, query = {}, body = {}, ip = '', origin = '', host = '' }) {
  try {
    // A whole office can share one IP, so reads get a much higher ceiling than writes.
    limit(`${method === 'GET' ? 'get' : 'all'}:${ip}`, method === 'GET' ? 20000 : 6000, 60000)
    if (method === 'GET') {
      if (query.selftest) {
        await checkPin(query.pin, ip)
        if (!(await getStore().setnx('w2:selftest-lock', Date.now(), 120))) fail(429, 'The self-test ran less than 2 minutes ago.')
        const { selfTest } = await import('./selftest.js')
        return { status: 200, body: await selfTest(String(query.pin)), cache: 0 }
      }
      if (query.health) {
        const s = getStore()
        const v = await s.get('w2:health')
        if (!v) await s.set('w2:health', Date.now())
        return { status: 200, body: { ok: true, store: s.kind }, cache: 10 }
      }
      const code = cleanCode(query.code)
      if (!code) fail(400, 'Missing room code.')
      if (query.key) return { status: 200, body: await adminState(code, String(query.key)), cache: 0 }
      const { view } = await publicState(code)
      return { status: 200, body: view, cache: 1 }
    }
    if (method !== 'POST') fail(405, 'Use GET or POST.')
    // Only this site's own pages may post (stops other websites driving players' browsers).
    if (origin && host) {
      let from = ''
      try { from = new URL(origin).host } catch { /* "null" or junk */ }
      if (from !== host) fail(403, 'Requests from other websites are blocked.')
    }
    const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
    const code = cleanCode(b.code)
    limit(`post:${ip}`, 5000, 60000) // 100 players on one office wifi send ~1,000 a minute
    if (b.action === 'join') limit(`join:${ip}`, 600, 10 * 60000) // a whole office on one wifi, with retries
    if (['place', 'pass', 'empty'].includes(b.action)) limit(`move:${ip}:${str(b.pid, 32)}`, 120, 60000)
    switch (b.action) {
      case 'create': return ok(await create(b, ip))
      case 'adminLogin': return ok(await adminLogin({ ...b, code }, ip))
      case 'join': return ok(await join({ ...b, code }))
      case 'me': return ok(await me({ ...b, code }))
      case 'ping': return ok(await ping({ ...b, code }))
      case 'place': return ok(await place({ ...b, code }))
      case 'pass': return ok(await pass({ ...b, code }))
      case 'empty': return ok(await empty({ ...b, code }))
    }
    const meta = await loadMeta(code)
    requireAdmin(meta, str(b.key, 64))
    switch (b.action) {
      case 'start': return ok(await start(meta))
      case 'pause': return ok(await pause(meta, true))
      case 'resume': return ok(await pause(meta, false))
      case 'skip': return ok(await skip(meta))
      case 'end': return ok(await end(meta))
      case 'newRound': return ok(await newRound(meta, b))
      case 'remove': return ok(await setRemoved(meta, { pid: b.pid, removed: true }))
      case 'restore': return ok(await setRemoved(meta, { pid: b.pid, removed: false }))
      case 'newPhone': {
        const st = getStore()
        const p = parse(await st.hget(K.players(meta.code), str(b.pid, 32)))
        if (!p || p.removed) fail(404, 'Player not found.')
        p.move = { code: String(randomInt(1000, 10000)), until: Date.now() + 10 * 60000 }
        await st.hset(K.players(meta.code), p.id, JSON.stringify(p))
        return ok({ ok: true, name: p.name, moveCode: p.move.code })
      }
      case 'demo': return ok(await demo(meta))
      case 'board': meta.board = ['auto', 'hidden', 'shown'].includes(b.board) ? b.board : 'auto'; await saveMeta(meta); return ok({ ok: true, board: meta.board })
      case 'lock': meta.locked = !!b.locked; await saveMeta(meta); return ok({ ok: true, locked: meta.locked })
      case 'rename': meta.title = cleanName(b.title) || meta.title; await saveMeta(meta); return ok({ ok: true })
    }
    fail(400, 'Unknown action.')
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, body: { error: e.message }, cache: 0 }
    console.error(e)
    return { status: 500, body: { error: 'Something went wrong on the server. Try again in a moment.' }, cache: 0 }
  }
}
const ok = (body) => ({ status: 200, body, cache: 0 })
