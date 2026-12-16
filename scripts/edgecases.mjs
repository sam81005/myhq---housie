// Edge cases, forced with the in-memory store: node scripts/edgecases.mjs
import assert from 'node:assert/strict'
import { handle } from '../lib/server.js'
import { CELLS, LINES, SIZE, lines, placesFor } from '../lib/wingo.js'
import { getStore, resetMemoryStore } from '../lib/store.js'

process.env.WINGO_NO_LIMITS = '1'
resetMemoryStore()
const s = getStore()
let count = 0
const ok = (c, m) => { assert.ok(c, m); count++; console.log('✓', m) }
const post = (b) => handle({ method: 'POST', body: { ms: 5000, ...b } })
const get = (q) => handle({ method: 'GET', query: q })
const meta = async (code) => JSON.parse(await s.get(`wg:${code}:meta`))
const setMeta = (m) => s.set(`wg:${m.code}:meta`, JSON.stringify(m))
async function room(names, opts = {}, rig) {
  const { code, adminKey: key } = (await post({ action: 'create', pin: 'myhq2026', ...opts })).body
  if (rig) { const m = await meta(code); rig(m); await setMeta(m) }
  const ps = []
  for (const name of names) ps.push((await post({ action: 'join', code, name })).body)
  return { code, key, ps }
}
const pub = async (code) => (await get({ code })).body
const put = (code, p, n, cell) => post({ action: 'place', code, pid: p.pid, token: p.token, n, cell })

// 1. Perfect grid: rig the deal so one player can fill everything; the game ends after that number.
{
  const sol = Array.from({ length: CELLS }, (_, i) => i + 1) // 1..36 row by row is in order
  const need = CELLS - SIZE
  const { code, key, ps: [asha, ravi] } = await room(['Asha', 'Ravi'], { total: 40 }, (m) => {
    m.start = sol.map((x, i) => (i % (SIZE + 1) === 0 ? x : 0)) // the diagonal is fixed
    m.order = [...sol.filter((x) => !m.start.includes(x)), ...Array.from({ length: 10 }, (_, i) => 60 + i)]
  })
  await post({ action: 'start', code, key })
  for (let n = 1; n <= need; n++) {
    const num = (await pub(code)).current.num
    const r = await put(code, asha, n, num - 1)
    assert.equal(r.status, 200, r.body.error)
    if (n < need) await post({ action: 'skip', code, key })
  }
  let p = await pub(code)
  ok(p.perfect?.name === 'Asha' && p.endN === need, `perfect grid: Asha fills all ${CELLS} boxes, game set to end after number ${need}`)
  ok(p.status === 'playing', `others still get the rest of number ${need} to place it`)
  const r = await put(code, ravi, need, p.current.num - 1)
  ok(r.status === 200, `Ravi can still place number ${need}`)
  const r2 = await post({ action: 'skip', code, key })
  ok(r2.status === 409, 'no more numbers are dealt after a perfect grid')
  await post({ action: 'end', code, key })
  p = await pub(code)
  ok(p.status === 'ended' && p.table[0].name === 'Asha' && p.table[0].lines === LINES && p.table[0].place === 1, `Asha wins the Full House with ${LINES} points`)
}

// 2. Ties: on equal points, whoever got there first is ahead (even on the same number).
{
  const { code, key, ps: [a, b, c] } = await room(['Amit', 'Bela', 'Chetan'], {}, (m) => {
    m.start = Array(CELLS).fill(0); for (let i = 0; i < SIZE - 1; i++) m.start[i] = i + 1
    m.order = [SIZE, SIZE + 1, SIZE + 2, ...Array.from({ length: 37 }, (_, i) => 30 + i)]
  })
  await post({ action: 'start', code, key })
  await put(code, a, 1, SIZE - 1); await new Promise((r) => setTimeout(r, 5)); await put(code, b, 1, SIZE - 1) // both finish the top row with number 1, Amit first
  await post({ action: 'skip', code, key })
  await put(code, c, 2, CELLS - 1) // in the last box: no line
  await post({ action: 'skip', code, key })
  const t = (await pub(code)).table
  const place = (name) => t.find((x) => x.name === name).place
  ok(place('Amit') === 1 && place('Bela') === 2 && place('Chetan') === null, 'Amit and Bela both finish a row on number 1; Amit placed it first so he’s 1st; 0 points gets no place')
}

// 3. Moving the number back out of a finished line takes the point away again.
{
  const { code, key, ps: [a] } = await room(['Asha'], {}, (m) => {
    m.start = Array(CELLS).fill(0); for (let i = 0; i < SIZE - 1; i++) m.start[i] = i + 1
    m.order = [9, ...Array.from({ length: 39 }, (_, i) => 30 + i)]
  })
  await post({ action: 'start', code, key })
  let r = await put(code, a, 1, SIZE - 1)
  ok(r.body.gained === 1, 'finishing a row gives +1')
  r = await put(code, a, 1, SIZE + 1)
  ok(r.body.gained === -1 && r.body.grid.lines === 0, 'moving it away takes the point back')
  ok((await pub(code)).table[0].lines === 0, 'leaderboard follows')
}

// 4. A late joiner gets the starting grid and can play the current number.
{
  const { code, key, ps: [a] } = await room(['Asha'])
  await post({ action: 'start', code, key })
  await post({ action: 'skip', code, key }); await post({ action: 'skip', code, key })
  const late = (await post({ action: 'join', code, name: 'Latecomer' })).body
  const p = await pub(code)
  ok(late.grid.cells.join() === p.start.join(), 'late joiner gets the starting grid')
  const spot = placesFor(late.grid.cells, p.current.num)[0]
  ok(spot == null || (await put(code, late, p.current.n, spot)).status === 200, 'late joiner can place the current number')
  ok((await put(code, late, 1, 0)).status === 409, 'but not numbers that are already locked')
}

// 5. Pause freezes the timer for everyone; numbers can still be placed while paused.
{
  const { code, key, ps: [a] } = await room(['Asha'])
  await post({ action: 'start', code, key })
  const m = await meta(code)
  m.timing.startAt = Date.now() - m.timing.per + 1000 // 1 second left on number 1
  await setMeta(m)
  await post({ action: 'pause', code, key })
  const m2 = await meta(code)
  m2.timing.pausedAt -= 60000 // pretend the pause was a minute ago
  m2.timing.startAt -= 60000
  await setMeta(m2)
  let p = await pub(code)
  ok(p.current.n === 1, 'paused for a minute: still number 1')
  const spot = placesFor(p.start, p.current.num)[0]
  ok(spot == null || (await put(code, a, 1, spot)).status === 200, 'can still place while paused')
  await post({ action: 'resume', code, key })
  p = await pub(code)
  ok(p.current.n === 1, 'resume picks up with the same second left')
}

// 6. Host ends early: nothing after the current number counts, the results show at once.
{
  const { code, key, ps: [a] } = await room(['Asha'])
  await post({ action: 'start', code, key })
  await post({ action: 'end', code, key })
  const p = await pub(code)
  ok(p.status === 'ended' && p.current === null, 'ended at once')
  ok((await put(code, a, 1, 0)).status === 409, 'no moves after the host ends it')
  ok((await post({ action: 'join', code, name: 'Late' })).status === 409, 'no joining a finished game')
}

// 7. Timer runs out on its own: the game ends without the host pressing anything.
{
  const { code, key } = await room(['Asha'], { per: 10, total: 35 })
  await post({ action: 'start', code, key })
  const m = await meta(code)
  m.timing.startAt = Date.now() - 35 * 10000 - 10
  await setMeta(m)
  ok((await pub(code)).status === 'ended', 'after 35 numbers the game ends on its own')
}

// 8. Two quick taps: the second move replaces the first, the grid stays in order.
{
  const { code, key, ps: [a] } = await room(['Asha'])
  await post({ action: 'start', code, key })
  const p = await pub(code)
  const spots = placesFor(p.start, p.current.num)
  const rs = await Promise.all(spots.slice(0, 2).map((i) => put(code, a, 1, i)))
  const g = (await get({ code, key })).body.grids[a.pid].cells
  ok(rs.every((r) => r.status === 200) && g.filter((x) => x === p.current.num).length === 1, 'two quick taps leave the number in one box only')
}
// 9. Lightning round: the last 5 numbers are faster, and a shout-out says what was finished.
{
  const { code, key, ps: [a] } = await room(['Asha'], { per: 20, total: 35 }, (m) => {
    m.start = Array(CELLS).fill(0); for (let i = 0; i < SIZE - 1; i++) m.start[i] = i + 1
    m.order = [...Array.from({ length: 30 }, (_, i) => 30 + i), 9, 70, 71, 72, 73]
  })
  await post({ action: 'start', code, key })
  const m = await meta(code)
  ok(m.timing.fast === 10000, 'lightning numbers get 10 s when the rest get 20 s')
  m.timing.startAt = Date.now() - 30 * 20000 - 100 // number 31 just started
  await setMeta(m)
  let p = await pub(code)
  ok(p.current.n === 31 && p.lightning, 'number 31 of 35 is the first lightning number')
  const r = await put(code, a, 31, SIZE - 1)
  ok(r.status === 200 && r.body.gained === 1, 'Asha finishes the top row with 9')
  p = await pub(code)
  ok(p.table[0].what === 'Row 1' && p.table[0].gain === 1, 'the big screen gets “Asha finished Row 1”')
  m.timing.startAt = Date.now() - (30 * 20000 + 10000) - 100 // 10 s later: number 32
  await setMeta(m)
  ok((await pub(code)).current.n === 32, '10 s later, number 32')
  m.timing.startAt = Date.now() - (30 * 20000 + 5 * 10000) - 10
  await setMeta(m)
  ok((await pub(code)).status === 'ended', 'the game ends after 30 × 20 s + 5 × 10 s')
}
{
  const { code, key } = await room(['Asha'], { per: 15, total: 40, lightning: false })
  ok((await meta(code)).timing.fast === 0, 'the lightning round can be switched off')
}
console.log(`All ${count} edge cases passed`)
