// The game server. Every screen talks to it through /api/room (see api/room.js).
// Rooms live in the store (Redis on Vercel). The host's secret admin key protects host actions.

import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { CODE_LETTERS, DEFAULT_PER, DEFAULT_TOTAL, GRACE_MS, LINES, PER_CHOICES, TOTAL_CHOICES, canPlace, cleanCode, cleanName, clock, fastFor, finished, lines, makeRound, rank, windowEnd } from './wingo.js'
import { getStore } from './store.js'

const MAX_PLAYERS = 400
const DEFAULT_PIN = 'myhq2026'
const hostPin = () => process.env.HOST_PIN || DEFAULT_PIN

const K = {
  meta: (c) => `wg:${c}:meta`,
  players: (c) => `wg:${c}:players`,
  grids: (c, r) => `wg:${c}:grids:${r}`,
  scores: (c, r) => `wg:${c}:scores:${r}`,
  seen: (c) => `wg:${c}:seen`,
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
  if (fails >= 10) fail(429, 'Too many wrong PINs from this network. Wait 15 minutes.')
  if (!same(String(pin || '').trim(), hostPin())) {
    await s.incr(key)
    await s.expireIn(key, 15 * 60)
    fail(403, 'Wrong host PIN.')
  }
}

const BAD_NAME = /(https?:|www\.|\.(com|in|net|org|io|xyz|ly)\b|<|>|@everyone)/i
const RESERVED = new Set(['host', 'admin', 'administrator', 'moderator', 'system', 'myhq'])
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

const publicPlayer = (p) => ({ id: p.id, name: p.name, removed: !!p.removed, joinedAt: p.joinedAt })

/** A player's grid for this round: the shared starting numbers plus what they placed. */
async function gridFor(meta, pid) {
  const s = getStore()
  const key = K.grids(meta.code, meta.round)
  let g = parse(await s.hget(key, pid))
  if (!g) {
    g = { cells: meta.start.slice(), placed: {}, lines: 0 }
    await s.hset(key, pid, JSON.stringify(g))
    await s.expire(key)
  }
  return g
}
const publicGrid = (g) => ({ cells: g.cells, placed: g.placed, lines: g.lines })

/** Where the game stands right now, worked out from the shared timer. */
function phase(meta, now = Date.now()) {
  const c = clock(meta.timing, now)
  let status = meta.status
  if (status === 'playing' && c.over) status = 'ended'
  return { ...c, status }
}

async function scoreTable(meta) {
  const [all, ps] = await Promise.all([getStore().hgetall(K.scores(meta.code, meta.round)), players(meta.code)])
  const rows = ps.filter((p) => !p.removed).map((p) => {
    const sc = parse(all[p.id]) || {}
    return { id: p.id, name: p.name, lines: sc.lines || 0, n: sc.n || 0, at: sc.at || 0, gain: sc.gain || 0, what: sc.what || '' }
  })
  return rank(rows)
}

async function publicState(code) {
  const meta = await loadMeta(code)
  const now = Date.now()
  const ph = phase(meta, now)
  const [ps, table] = await Promise.all([players(code), scoreTable(meta)])
  const shown = ph.n ? meta.order.slice(0, ph.n) : []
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
      table,
      now,
    },
  }
}

// ---------- actions ----------

function settings({ per, total, lightning }) {
  const p = PER_CHOICES.includes(Number(per)) ? Number(per) : DEFAULT_PER
  const t = TOTAL_CHOICES.includes(Number(total)) ? Number(total) : DEFAULT_TOTAL
  return { per: p * 1000, total: t, fast: lightning === false ? 0 : fastFor(p * 1000) }
}

function freshRound(meta, opts) {
  const { per, total, fast } = settings(opts)
  const { start, order } = makeRound(total)
  meta.start = start
  meta.order = order
  meta.timing = { startAt: 0, per, total, fast, endN: total, pausedAt: 0, pausedMs: 0 }
  meta.planned = total
  meta.status = 'lobby'
  meta.perfect = null
  meta.endedAt = 0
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
  return { pid: p.id, token: p.token, name: p.name, round: meta.round, grid: publicGrid(await gridFor(meta, p.id)), now: Date.now(), ...extra }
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
  if (phase(meta).status === 'ended') fail(409, 'This game has finished. Ask your host for the next room code.')
  if (meta.locked) fail(423, 'The host has locked this room. Ask them to unlock it to let you in.')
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

/**
 * Put the number being dealt (number n of the game) in a cell, or move it to another cell, or take it back
 * (cell = -1). Only the current number can move; once its time is up it stays where it is.
 */
async function place({ code, pid, token: tok, n, cell }) {
  const meta = await loadMeta(code)
  const p = await player(code, pid, tok)
  if (p.removed) fail(403, 'The host removed you from this room.')
  n = Number(n); cell = Number(cell)
  if (!Number.isInteger(n) || !Number.isInteger(cell) || cell < -1 || cell >= meta.start.length) fail(400, 'That move isn’t valid.')
  const now = Date.now()
  const ph = phase(meta, now)
  if (meta.status === 'lobby' || !ph.n) fail(409, 'The game hasn’t started yet.')
  if (meta.status === 'ended') fail(409, 'The game has ended.')
  // The current number, or the one before it if the tap landed within a moment of it locking.
  const graceOk = (k) => windowEnd(meta.timing, k) + GRACE_MS > ph.eff
  const live = (n === ph.n && (!ph.over || graceOk(n))) || (n === ph.n - 1 && graceOk(n))
  if (n < 1 || n > (meta.timing.endN || meta.timing.total) || !live) fail(409, n > ph.n ? 'That number hasn’t been dealt yet.' : 'Time’s up for that number. It’s locked now.')
  const num = meta.order[n - 1]
  const s = getStore()
  const g = await gridFor(meta, p.id)
  const before = g.lines
  const beforeCells = g.cells.slice()
  const was = g.placed[n]
  if (was != null && g.cells[was] === num) g.cells[was] = 0
  delete g.placed[n]
  if (cell >= 0) {
    if (!canPlace(g.cells, cell, num)) {
      if (was != null) { g.cells[was] = num; g.placed[n] = was } // put it back where it was
      fail(409, g.cells[cell] ? 'That box is already filled.' : `${num} can’t go there: each row must go up left to right, and each column top to bottom.`)
    }
    g.cells[cell] = num
    g.placed[n] = cell
  }
  g.lines = lines(g.cells).count
  await s.hset(K.grids(meta.code, meta.round), p.id, JSON.stringify(g))
  if (g.lines !== before) {
    await s.hset(K.scores(meta.code, meta.round), p.id, JSON.stringify({ lines: g.lines, n, at: now, gain: g.lines - before, what: finished(beforeCells, g.cells) }))
    await s.expire(K.scores(meta.code, meta.round))
  }
  // A perfect grid ends the game when this number's time is up (anyone else who finishes on it ties).
  if (g.lines === LINES && !meta.perfect) {
    const fresh = await loadMeta(code)
    if (!fresh.perfect && fresh.round === meta.round) {
      fresh.perfect = { pid: p.id, name: p.name, n }
      fresh.timing.endN = Math.min(fresh.timing.endN || fresh.timing.total, n)
      await saveMeta(fresh)
    }
  }
  return { ok: true, grid: publicGrid(g), gained: g.lines - before, now }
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
  meta.round += 1
  freshRound(meta, { per: opts.per ?? meta.timing.per / 1000, total: opts.total ?? meta.planned, lightning: opts.lightning ?? !!meta.timing.fast })
  await saveMeta(meta)
  return { ok: true, round: meta.round }
}

async function adminState(code, key) {
  const { meta, ps, view } = await publicState(code)
  requireAdmin(meta, key)
  const s = getStore()
  const [grids, seen] = await Promise.all([s.hgetall(K.grids(code, meta.round)), s.hgetall(K.seen(code))])
  return {
    ...view,
    paused: !!meta.timing.pausedAt,
    grids: Object.fromEntries(Object.entries(grids).map(([k, v]) => [k, publicGrid(parse(v))])),
    seen: Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, Number(v)])),
    players: ps.map(publicPlayer),
  }
}

/**
 * One entry point for every request. Returns { status, body, cache } where cache is the
 * number of seconds the CDN may share the answer (only the public room state is shared).
 */
export async function handle({ method, query = {}, body = {}, ip = '', origin = '', host = '' }) {
  try {
    limit(`all:${ip}`, 1500, 60000)
    if (method === 'GET') {
      if (query.selftest) {
        await checkPin(query.pin, ip)
        if (!(await getStore().setnx('wg:selftest-lock', Date.now(), 120))) fail(429, 'The self-test ran less than 2 minutes ago.')
        const { selfTest } = await import('./selftest.js')
        return { status: 200, body: await selfTest(String(query.pin)), cache: 0 }
      }
      if (query.health) {
        const s = getStore()
        const v = await s.get('wg:health')
        if (!v) await s.set('wg:health', Date.now())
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
    limit(`post:${ip}`, 600, 60000)
    if (b.action === 'join') limit(`join:${ip}`, 150, 10 * 60000)
    if (b.action === 'place') limit(`place:${ip}:${str(b.pid, 32)}`, 120, 60000)
    switch (b.action) {
      case 'create': return ok(await create(b, ip))
      case 'adminLogin': return ok(await adminLogin({ ...b, code }, ip))
      case 'join': return ok(await join({ ...b, code }))
      case 'me': return ok(await me({ ...b, code }))
      case 'ping': return ok(await ping({ ...b, code }))
      case 'place': return ok(await place({ ...b, code }))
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
