// The game server. Every screen talks to it through /api/room (see api/room.js).
// Rooms live in the store (Redis on Vercel). The host's secret admin key protects host actions.

import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { CODE_LETTERS, PRIZES, PRIZE_INFO, cleanCode, cleanName, drawOrder, hasPrize, makeTicket, missingFor } from './game.js'
import { getStore } from './store.js'

const MAX_PLAYERS = 400
const DEFAULT_PIN = 'myhq2026'
const hostPin = () => process.env.HOST_PIN || DEFAULT_PIN

const K = {
  meta: (c) => `hz:${c}:meta`,
  idx: (c, r) => `hz:${c}:idx:${r}`,
  callAt: (c, r) => `hz:${c}:callat:${r}`,
  players: (c) => `hz:${c}:players`,
  tickets: (c, r) => `hz:${c}:tickets:${r}`,
  claims: (c, r) => `hz:${c}:claims:${r}`,
  seen: (c) => `hz:${c}:seen`,
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status }
}
const fail = (status, message) => { throw new HttpError(status, message) }
const token = (n = 16) => randomBytes(n).toString('base64url')
const str = (v, max = 64) => (typeof v === 'string' ? v.slice(0, max) : '')
const ids = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 50) : [])

// Per-server-instance rate limits (cost nothing in the database). Generous enough for a whole office
// behind one wifi IP, tight enough to stop a script hammering the game.
const buckets = new Map()
function limit(key, max, windowMs) {
  if (process.env.HOUSIE_NO_LIMITS === '1') return // local demo scripts only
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
  const key = `hz:pinfail:${ip || 'unknown'}`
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

async function calledSoFar(meta) {
  const s = getStore()
  const [idx, at] = await s.mget([K.idx(meta.code, meta.round), K.callAt(meta.code, meta.round)])
  const n = Math.min(90, Number(idx || 0))
  return { n, calls: meta.order.slice(0, n), at: Number(at || 0) }
}

async function players(code) {
  const all = await getStore().hgetall(K.players(code))
  return Object.values(all).map((s) => parse(s)).filter(Boolean).sort((a, b) => a.joinedAt - b.joinedAt)
}

async function claims(code, round) {
  const all = await getStore().hgetall(K.claims(code, round))
  return Object.values(all).map((s) => parse(s)).filter(Boolean).sort((a, b) => a.at - b.at)
}

async function touch(code, round) {
  const s = getStore()
  await Promise.all([s.expire(K.players(code)), s.expire(K.tickets(code, round)), s.expire(K.claims(code, round)), s.expire(K.seen(code))])
}

async function ticketFor(meta, pid) {
  const s = getStore()
  const key = K.tickets(meta.code, meta.round)
  let t = parse(await s.hget(key, pid))
  if (!t) {
    t = makeTicket()
    await s.hset(key, pid, JSON.stringify(t))
    await s.expire(key)
  }
  return t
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
const publicClaim = (c) => ({ id: c.id, pid: c.pid, name: c.name, prize: c.prize, n: c.n, status: c.status, at: c.at, why: c.why })

// One prize per player (on unless the host turns it off). Once everyone still playing has a prize,
// anyone may win again, so no prize is ever left unwinnable in a small room.
const onePrize = (meta) => meta.onePrize !== false
const winnerIds = (meta) => new Set(Object.values(meta.winners || {}).flatMap((w) => w.pids))
async function everyoneHasWon(meta) {
  const won = winnerIds(meta)
  return (await players(meta.code)).filter((p) => !p.removed).every((p) => won.has(p.id))
}
async function blockedByOnePrize(meta, pid) {
  if (!onePrize(meta) || !winnerIds(meta).has(pid)) return false
  return !(await everyoneHasWon(meta))
}
const prizeOf = (meta, pid) => Object.entries(meta.winners || {}).filter(([, w]) => w.pids.includes(pid)).map(([p]) => PRIZE_INFO[p].name).join(' and ')
// After a win, the winner's other waiting claims are closed (they already have their prize).
async function closeOtherClaims(meta, pids, prize) {
  if (!onePrize(meta) || (await everyoneHasWon(meta))) return
  const s = getStore()
  for (const c of await claims(meta.code, meta.round)) {
    if (c.status === 'pending' && c.prize !== prize && pids.includes(c.pid)) {
      c.status = 'late'; c.why = 'onePrize'; c.decidedAt = Date.now()
      await s.hset(K.claims(meta.code, meta.round), c.id, JSON.stringify(c))
    }
  }
}

async function publicState(code) {
  const meta = await loadMeta(code)
  const [{ n, calls, at }, ps, cs] = await Promise.all([calledSoFar(meta), players(code), claims(code, meta.round)])
  return {
    meta,
    ps,
    cs,
    view: {
      code: meta.code,
      title: meta.title,
      status: meta.status,
      locked: !!meta.locked,
      round: meta.round,
      prizes: meta.prizes,
      onePrize: onePrize(meta),
      calls,
      lastCall: n ? { num: calls[n - 1], n, at } : null,
      winners: meta.winners,
      announce: meta.announce,
      players: ps.map(publicPlayer),
      claims: cs.map(publicClaim),
      now: Date.now(),
    },
  }
}

// ---------- actions ----------

async function create({ pin, title, prizes, onePrize: one }, ip) {
  await checkPin(pin, ip)
  const s = getStore()
  const chosen = Array.isArray(prizes) ? PRIZES.filter((p) => prizes.includes(p)) : [...PRIZES]
  if (!chosen.length) fail(400, 'Pick at least one prize.')
  for (let i = 0; i < 20; i++) {
    const code = Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('')
    const meta = {
      code,
      title: cleanName(title) || 'myHQ Housie',
      createdAt: Date.now(),
      status: 'lobby',
      round: 1,
      prizes: chosen,
      order: drawOrder(),
      winners: {},
      announce: null,
      onePrize: one !== false,
      adminKey: token(18),
    }
    if (await s.setnx(K.meta(code), JSON.stringify(meta))) return { code, adminKey: meta.adminKey }
  }
  fail(500, 'Couldn’t make a room code. Try again.')
}

async function adminLogin({ code, pin }, ip) {
  await checkPin(pin, ip)
  const meta = await loadMeta(code)
  return { code, adminKey: meta.adminKey }
}

async function join({ code, name, pid, token: tok, hp, ms, moveCode }) {
  const meta = await loadMeta(code)
  pid = str(pid, 32); tok = str(tok, 64)
  const s = getStore()
  if (pid && tok) {
    const p = parse(await s.hget(K.players(code), String(pid)))
    if (p && same(p.token, tok)) {
      if (p.removed) fail(403, 'The host removed you from this room.')
      return { pid: p.id, token: p.token, name: p.name, round: meta.round, ticket: await ticketFor(meta, p.id), rejoined: true }
    }
  }
  // Bot traps: a hidden form field people never see, and a form filled in faster than a human can.
  if (str(hp)) fail(400, 'Couldn’t join. Reload the page and try again.')
  if (typeof ms === 'number' && ms < 700) fail(400, 'That was quick! Wait a second and press Join again.')
  const clean = cleanName(name)
  if (clean.length < 2 || !/[\p{L}]/u.test(clean)) fail(400, 'Type your name (at least 2 letters).')
  if (BAD_NAME.test(clean) || BAD_NAME.test(str(name, 200))) fail(400, 'Use your real name, without links or symbols.')
  if (RESERVED.has(clean.toLowerCase())) fail(400, 'Pick your own name, not that one.')
  if (meta.status === 'ended') fail(409, 'This game has finished. Ask your host for the next room code.')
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
      return { pid: taken.id, token: taken.token, name: taken.name, round: meta.round, ticket: await ticketFor(meta, taken.id), rejoined: true, moved: true }
    }
    if (mc) fail(403, 'That rejoin code is wrong or expired. Ask the host for a new one.')
    fail(409, `Someone called “${clean}” is already in. If that’s you on a new phone, ask the host for a rejoin code. Otherwise add your surname or initial.`)
  }
  const p = { id: token(6), token: token(16), name: clean, joinedAt: Date.now(), removed: false }
  await s.hset(K.players(code), p.id, JSON.stringify(p))
  await touch(code, meta.round)
  return { pid: p.id, token: p.token, name: p.name, round: meta.round, ticket: await ticketFor(meta, p.id), rejoined: false }
}

async function me({ code, pid, token: tok }) {
  const meta = await loadMeta(code)
  const p = await player(code, pid, tok)
  if (p.removed) return { removed: true, name: p.name, round: meta.round }
  await getStore().hset(K.seen(code), p.id, String(Date.now()))
  return { removed: false, name: p.name, round: meta.round, ticket: await ticketFor(meta, p.id) }
}

async function ping({ code, pid, token: tok }) {
  const p = await player(code, pid, tok)
  await getStore().hset(K.seen(code), p.id, String(Date.now()))
  return { ok: true, removed: !!p.removed }
}

async function claim({ code, pid, token: tok, prize }) {
  const meta = await loadMeta(code)
  const p = await player(code, pid, tok)
  if (p.removed) fail(403, 'The host removed you from this room.')
  if (typeof prize !== 'string' || !meta.prizes.includes(prize)) fail(400, 'That prize isn’t part of this game.')
  if (meta.status !== 'playing') fail(409, meta.status === 'ended' ? 'The game has ended.' : 'Wait for the first number.')
  const info = PRIZE_INFO[prize]
  if (meta.winners[prize]) return { ok: false, reason: 'won', message: `Too late: ${info.name} already went to ${meta.winners[prize].names.join(' & ')}.` }
  if (await blockedByOnePrize(meta, p.id)) return { ok: false, reason: 'onePrize', message: `You’ve already won ${prizeOf(meta, p.id)}! It’s one prize per player, so the rest are for others.` }
  const s = getStore()
  const mine = (await claims(code, meta.round)).filter((c) => c.pid === p.id && c.prize === prize)
  if (mine.some((c) => c.status === 'pending')) return { ok: false, reason: 'pending', message: 'You already claimed this. The host is checking it.' }
  if (mine.some((c) => c.status === 'rejected')) return { ok: false, reason: 'rejected', message: `Your ${info.name} claim was already rejected, so you can’t claim it again.` }
  const { n, calls } = await calledSoFar(meta)
  const t = await ticketFor(meta, p.id)
  const called = new Set(calls)
  const c = {
    id: token(6),
    pid: p.id,
    name: p.name,
    prize,
    n,
    at: Date.now(),
    valid: hasPrize(t, called, prize),
    missing: missingFor(t, called, prize),
    status: 'pending',
  }
  if (!c.valid) { c.status = 'rejected'; c.auto = true; c.decidedAt = c.at }
  await s.hset(K.claims(code, meta.round), c.id, JSON.stringify(c))
  await s.expire(K.claims(code, meta.round))
  if (!c.valid) return { ok: false, reason: 'incomplete', claim: publicClaim(c), message: `Not yet: your ticket is still missing ${c.missing} ${c.missing === 1 ? 'number' : 'numbers'} for ${info.name}. A wrong claim can’t be retried, so this prize is closed for you.` }
  return { ok: true, claim: publicClaim(c) }
}

// ---------- host actions ----------

async function callNext(meta) {
  if (meta.status === 'ended') fail(409, 'The game has ended. Start a new game to keep calling.')
  const s = getStore()
  const n = await s.incr(K.idx(meta.code, meta.round))
  if (n > 90) {
    await s.set(K.idx(meta.code, meta.round), 90)
    fail(409, 'All 90 numbers have been called.')
  }
  await s.set(K.callAt(meta.code, meta.round), Date.now())
  await s.expire(K.idx(meta.code, meta.round))
  if (meta.status === 'lobby') { meta.status = 'playing'; await saveMeta(meta) }
  return { num: meta.order[n - 1], n }
}

async function decide(meta, { prize, confirm, reject }) {
  if (typeof prize !== 'string' || !meta.prizes.includes(prize)) fail(400, 'That prize isn’t part of this game.')
  confirm = ids(confirm); reject = ids(reject)
  const s = getStore()
  const all = await claims(meta.code, meta.round)
  const byId = Object.fromEntries(all.map((c) => [c.id, c]))
  for (const id of reject) {
    const c = byId[id]
    if (c && c.status === 'pending') { c.status = 'rejected'; c.decidedAt = Date.now(); await s.hset(K.claims(meta.code, meta.round), c.id, JSON.stringify(c)) }
  }
  let winners = confirm.map((id) => byId[id]).filter((c) => c && c.prize === prize && c.status === 'pending')
  if (confirm.length && !winners.length) fail(409, 'Those claims were already decided.')
  const blocked = []
  for (const c of winners) if (await blockedByOnePrize(meta, c.pid)) blocked.push(c)
  for (const c of blocked) {
    c.status = 'late'; c.why = 'onePrize'; c.decidedAt = Date.now()
    await s.hset(K.claims(meta.code, meta.round), c.id, JSON.stringify(c))
  }
  winners = winners.filter((c) => !blocked.includes(c))
  if (blocked.length && !winners.length) fail(409, `${blocked.map((c) => c.name).join(' & ')} already won a prize. It’s one prize per player.`)
  if (winners.length) {
    if (meta.winners[prize]) fail(409, `${PRIZE_INFO[prize].name} has already been won.`)
    await awardPrize(meta, prize, winners.map((c) => ({ pid: c.pid, name: c.name })), Math.max(...winners.map((c) => c.n)))
    for (const c of winners) { c.status = 'confirmed'; c.decidedAt = Date.now(); await s.hset(K.claims(meta.code, meta.round), c.id, JSON.stringify(c)) }
    for (const c of all) {
      if (c.prize === prize && c.status === 'pending' && !winners.includes(c)) {
        c.status = 'late'; c.decidedAt = Date.now()
        await s.hset(K.claims(meta.code, meta.round), c.id, JSON.stringify(c))
      }
    }
    await closeOtherClaims(meta, winners.map((c) => c.pid), prize)
  }
  return { ok: true, skipped: blocked.map((c) => c.name) }
}

async function awardPrize(meta, prize, who, n) {
  meta.winners[prize] = { names: who.map((w) => w.name), pids: who.map((w) => w.pid), n, at: Date.now() }
  meta.announce = { prize, names: who.map((w) => w.name), pids: who.map((w) => w.pid), at: Date.now() }
  if (meta.prizes.every((p) => meta.winners[p])) meta.allWon = true
  await saveMeta(meta)
}

async function award(meta, { prize, pid }) {
  if (typeof prize !== 'string' || !meta.prizes.includes(prize)) fail(400, 'That prize isn’t part of this game.')
  if (meta.winners[prize]) fail(409, `${PRIZE_INFO[prize].name} has already been won.`)
  const p = parse(await getStore().hget(K.players(meta.code), str(pid, 32)))
  if (!p || p.removed) fail(404, 'Player not found.')
  if (await blockedByOnePrize(meta, p.id)) fail(409, `${p.name} already won ${prizeOf(meta, p.id)}. It’s one prize per player.`)
  const { n } = await calledSoFar(meta)
  await awardPrize(meta, prize, [{ pid: p.id, name: p.name }], n)
  // Any pending claims for this prize are now too late.
  const s = getStore()
  for (const c of await claims(meta.code, meta.round)) {
    if (c.prize === prize && c.status === 'pending') {
      c.status = c.pid === p.id ? 'confirmed' : 'late'; c.decidedAt = Date.now()
      await s.hset(K.claims(meta.code, meta.round), c.id, JSON.stringify(c))
    }
  }
  await closeOtherClaims(meta, [p.id], prize)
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
  if (removed) {
    for (const c of await claims(meta.code, meta.round)) {
      if (c.pid === p.id && c.status === 'pending') {
        c.status = 'rejected'; c.decidedAt = Date.now()
        await s.hset(K.claims(meta.code, meta.round), c.id, JSON.stringify(c))
      }
    }
  }
  return { ok: true }
}

async function newRound(meta, { prizes, onePrize: one }) {
  if (typeof one === 'boolean') meta.onePrize = one
  const chosen = Array.isArray(prizes) ? PRIZES.filter((p) => prizes.includes(p)) : meta.prizes
  if (!chosen.length) fail(400, 'Pick at least one prize.')
  meta.round += 1
  meta.order = drawOrder()
  meta.status = 'lobby'
  meta.prizes = chosen
  meta.winners = {}
  meta.announce = null
  meta.allWon = false
  await saveMeta(meta)
  return { ok: true, round: meta.round }
}

async function adminState(code, key) {
  const { meta, ps, cs, view } = await publicState(code)
  requireAdmin(meta, key)
  const s = getStore()
  const [tickets, seen] = await Promise.all([s.hgetall(K.tickets(code, meta.round)), s.hgetall(K.seen(code))])
  return {
    ...view,
    order: undefined,
    remaining: 90 - view.calls.length,
    tickets: Object.fromEntries(Object.entries(tickets).map(([k, v]) => [k, parse(v)])),
    seen: Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, Number(v)])),
    claims: cs.map((c) => ({ ...publicClaim(c), valid: c.valid, missing: c.missing })),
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
        if (!(await getStore().setnx('hz:selftest-lock', Date.now(), 120))) fail(429, 'The self-test ran less than 2 minutes ago.')
        const { selfTest } = await import('./selftest.js')
        return { status: 200, body: await selfTest(String(query.pin)), cache: 0 }
      }
      if (query.health) {
        const s = getStore()
        const v = await s.get('hz:health')
        if (!v) await s.set('hz:health', Date.now())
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
    switch (b.action) {
      case 'create': return ok(await create(b, ip))
      case 'adminLogin': return ok(await adminLogin({ ...b, code }, ip))
      case 'join': return ok(await join({ ...b, code }))
      case 'me': return ok(await me({ ...b, code }))
      case 'ping': return ok(await ping({ ...b, code }))
      case 'claim': return ok(await claim({ ...b, code }))
    }
    const meta = await loadMeta(code)
    requireAdmin(meta, str(b.key, 64))
    switch (b.action) {
      case 'call': return ok(await callNext(meta))
      case 'decide': return ok(await decide(meta, b))
      case 'award': return ok(await award(meta, b))
      case 'remove': return ok(await setRemoved(meta, { pid: b.pid, removed: true }))
      case 'restore': return ok(await setRemoved(meta, { pid: b.pid, removed: false }))
      case 'end': meta.status = 'ended'; meta.announce = null; await saveMeta(meta); return ok({ ok: true })
      case 'reopen': meta.status = 'playing'; await saveMeta(meta); return ok({ ok: true })
      case 'newRound': return ok(await newRound(meta, b))
      case 'clearAnnounce': meta.announce = null; await saveMeta(meta); return ok({ ok: true })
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
