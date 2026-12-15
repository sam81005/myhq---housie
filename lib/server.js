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
  const p = parse(await getStore().hget(K.players(code), String(pid || '')))
  if (!p || !same(p.token, tok)) fail(403, 'We couldn’t find you in this room. Join again with your name.')
  return p
}

function requireAdmin(meta, key) {
  if (!same(meta.adminKey, key)) fail(403, 'This admin link isn’t valid for this room. Open the room from the host page with the host PIN.')
}

const publicPlayer = (p) => ({ id: p.id, name: p.name, removed: !!p.removed, joinedAt: p.joinedAt })
const publicClaim = (c) => ({ id: c.id, pid: c.pid, name: c.name, prize: c.prize, n: c.n, status: c.status, at: c.at })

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
      round: meta.round,
      prizes: meta.prizes,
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

async function create({ pin, title, prizes }) {
  if (!same(String(pin || '').trim(), hostPin())) fail(403, 'Wrong host PIN.')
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
      adminKey: token(18),
    }
    if (await s.setnx(K.meta(code), JSON.stringify(meta))) return { code, adminKey: meta.adminKey }
  }
  fail(500, 'Couldn’t make a room code. Try again.')
}

async function adminLogin({ code, pin }) {
  if (!same(String(pin || '').trim(), hostPin())) fail(403, 'Wrong host PIN.')
  const meta = await loadMeta(code)
  return { code, adminKey: meta.adminKey }
}

async function join({ code, name, pid, token: tok }) {
  const meta = await loadMeta(code)
  const s = getStore()
  if (pid && tok) {
    const p = parse(await s.hget(K.players(code), String(pid)))
    if (p && same(p.token, tok)) {
      if (p.removed) fail(403, 'The host removed you from this room.')
      return { pid: p.id, token: p.token, name: p.name, round: meta.round, ticket: await ticketFor(meta, p.id), rejoined: true }
    }
  }
  const clean = cleanName(name)
  if (clean.length < 2) fail(400, 'Type your name (at least 2 letters).')
  if (meta.status === 'ended') fail(409, 'This game has finished. Ask your host for the next room code.')
  const ps = await players(code)
  if (ps.length >= MAX_PLAYERS) fail(409, 'This room is full.')
  if (ps.some((p) => !p.removed && p.name.toLowerCase() === clean.toLowerCase())) fail(409, `Someone called “${clean}” is already in. Add your surname or initial.`)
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
  if (!meta.prizes.includes(prize)) fail(400, 'That prize isn’t part of this game.')
  if (meta.status !== 'playing') fail(409, meta.status === 'ended' ? 'The game has ended.' : 'Wait for the first number.')
  const info = PRIZE_INFO[prize]
  if (meta.winners[prize]) return { ok: false, reason: 'won', message: `Too late: ${info.name} already went to ${meta.winners[prize].names.join(' & ')}.` }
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
  await s.hset(K.claims(code, meta.round), c.id, JSON.stringify(c))
  await s.expire(K.claims(code, meta.round))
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

async function decide(meta, { prize, confirm = [], reject = [] }) {
  const s = getStore()
  const all = await claims(meta.code, meta.round)
  const byId = Object.fromEntries(all.map((c) => [c.id, c]))
  for (const id of reject) {
    const c = byId[id]
    if (c && c.status === 'pending') { c.status = 'rejected'; c.decidedAt = Date.now(); await s.hset(K.claims(meta.code, meta.round), c.id, JSON.stringify(c)) }
  }
  const winners = confirm.map((id) => byId[id]).filter((c) => c && c.prize === prize && c.status === 'pending')
  if (confirm.length && !winners.length) fail(409, 'Those claims were already decided.')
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
  }
  return { ok: true }
}

async function awardPrize(meta, prize, who, n) {
  meta.winners[prize] = { names: who.map((w) => w.name), pids: who.map((w) => w.pid), n, at: Date.now() }
  meta.announce = { prize, names: who.map((w) => w.name), pids: who.map((w) => w.pid), at: Date.now() }
  if (meta.prizes.every((p) => meta.winners[p])) meta.allWon = true
  await saveMeta(meta)
}

async function award(meta, { prize, pid }) {
  if (!meta.prizes.includes(prize)) fail(400, 'That prize isn’t part of this game.')
  if (meta.winners[prize]) fail(409, `${PRIZE_INFO[prize].name} has already been won.`)
  const p = parse(await getStore().hget(K.players(meta.code), String(pid)))
  if (!p) fail(404, 'Player not found.')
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
  return { ok: true }
}

async function setRemoved(meta, { pid, removed }) {
  const s = getStore()
  const p = parse(await s.hget(K.players(meta.code), String(pid)))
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

async function newRound(meta, { prizes }) {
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
export async function handle({ method, query = {}, body = {} }) {
  try {
    if (method === 'GET') {
      if (query.selftest) {
        if (!same(String(query.pin || ''), hostPin())) fail(403, 'Wrong host PIN.')
        const { selfTest } = await import('./selftest.js')
        return { status: 200, body: await selfTest(String(query.pin)), cache: 0 }
      }
      if (query.health) {
        const s = getStore()
        await s.set('hz:health', Date.now())
        return { status: 200, body: { ok: true, store: s.kind, wrote: Number(await s.get('hz:health')) > 0 }, cache: 0 }
      }
      const code = cleanCode(query.code)
      if (!code) fail(400, 'Missing room code.')
      if (query.key) return { status: 200, body: await adminState(code, String(query.key)), cache: 0 }
      const { view } = await publicState(code)
      return { status: 200, body: view, cache: 1 }
    }
    if (method !== 'POST') fail(405, 'Use GET or POST.')
    const b = body && typeof body === 'object' ? body : parse(body, {})
    const code = cleanCode(b.code)
    switch (b.action) {
      case 'create': return ok(await create(b))
      case 'adminLogin': return ok(await adminLogin({ ...b, code }))
      case 'join': return ok(await join({ ...b, code }))
      case 'me': return ok(await me({ ...b, code }))
      case 'ping': return ok(await ping({ ...b, code }))
      case 'claim': return ok(await claim({ ...b, code }))
    }
    const meta = await loadMeta(code)
    requireAdmin(meta, b.key)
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
