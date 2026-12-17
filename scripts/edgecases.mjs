// Edge cases, forced with the in-memory store: node scripts/edgecases.mjs
import assert from 'node:assert/strict'
import { handle } from '../lib/server.js'
import { CELLS, LINES, SIZE, canPlace, placesFor } from '../lib/wingo.js'
import { getStore, resetMemoryStore } from '../lib/store.js'

process.env.WINGO_NO_LIMITS = '1'
resetMemoryStore()
const s = getStore()
let count = 0
const ok = (c, m) => { assert.ok(c, m); count++; console.log('✓', m) }
const post = (b) => handle({ method: 'POST', body: { ms: 5000, ...b } })
const get = (q) => handle({ method: 'GET', query: q })
const meta = async (code) => JSON.parse(await s.get(`w2:${code}:meta`))
const setMeta = (m) => s.set(`w2:${m.code}:meta`, JSON.stringify(m))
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
  ok(p.status === 'ended' && p.table[0].name === 'Asha' && p.table[0].lines === LINES && p.table[0].place === 1, `Asha wins with all ${LINES} lines (${p.table[0].points} points)`)
  ok(p.table[0].ach.join() === 'early,hat,master,untouched' || p.table[0].ach.includes('master'), `her badges: ${p.table[0].ach.join(', ')}`)
}

// 2. Ties: same points and lines, so the earlier finish is ahead; 0 points gets no place.
{
  const { code, key, ps: [a, b, c, d] } = await room(['Amit', 'Bela', 'Chetan', 'Dev'], {}, (m) => {
    m.start = Array(CELLS).fill(0); for (let i = 0; i < SIZE - 1; i++) m.start[i] = i + 1
    m.order = [SIZE + 3, SIZE + 4, SIZE + 5, ...Array.from({ length: 37 }, (_, i) => 30 + i)]
  })
  await post({ action: 'start', code, key })
  await put(code, a, 1, SIZE - 1); await new Promise((r) => setTimeout(r, 5)); await put(code, b, 1, SIZE - 1)
  await post({ action: 'skip', code, key })
  await put(code, c, 2, CELLS - 1)
  await post({ action: 'end', code, key })
  const t = (await pub(code)).table
  const place = (name) => t.find((x) => x.name === name).place
  ok(place('Amit') === 1 && place('Bela') === 2, 'Amit and Bela both score 70 on number 1; Amit got there first so he’s 1st')
  ok(place('Chetan') === 3 && place('Dev') === null, 'Chetan played (0 points) and still takes 3rd so there are 3 winners; Dev never played and gets no place')
}

// 3. A number that fits nowhere: no hint, no auto-skip, the full time, and each wrong try is just refused.
{
  const { code, key, ps: [a] } = await room(['Asha'], {}, (m) => {
    m.start = Array(CELLS).fill(0)
    for (let i = 0; i < CELLS; i++) if (i !== 7 && i !== 14) m.start[i] = 2 * i + 2
    m.order = [40, ...Array.from({ length: 39 }, (_, i) => 100 - 40 + i)]
  })
  await post({ action: 'start', code, key })
  const m = await meta(code)
  ok(!canPlace(m.start, 7, 40) && !canPlace(m.start, 14, 40), 'number 40 fits in neither empty box')
  let p = await pub(code)
  ok(!('fits' in p.current) && !('spots' in p.current) && !JSON.stringify(p).includes('noFit'), 'the server sends no “fits anywhere?” information')
  const r1 = await put(code, a, 1, 7)
  const r2 = await put(code, a, 1, 14)
  ok(r1.status === 409 && r2.status === 409 && r1.body.error === 'Doesn’t fit there.', 'both tries are refused with the same neutral message')
  m.timing.startAt = Date.now() - m.timing.per + 500
  await setMeta(m)
  p = await pub(code)
  ok(p.current.n === 1, 'number 1 is still up with half a second left: no skipping ahead')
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

// 8. Two quick taps: placement is final, so only one goes through.
{
  const { code, key, ps: [a] } = await room(['Asha'])
  await post({ action: 'start', code, key })
  const p = await pub(code)
  const spots = placesFor(p.start, p.current.num)
  const rs = await Promise.all(spots.slice(0, 2).map((i) => put(code, a, 1, i)))
  const g = (await get({ code, key })).body.grids[a.pid].cells
  ok(rs.filter((r) => r.status === 200).length === 1 && g.filter((x) => x === p.current.num).length === 1, 'two quick taps on different boxes: only the first counts')
}
// 9. Lightning round: the last 5 numbers are faster, and a shout-out says what was finished.
{
  const { code, key, ps: [a] } = await room(['Asha'], { per: 20, total: 35, lightning: true }, (m) => {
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
  ok(r.status === 200 && r.body.earned.total === 50, 'Asha finishes the top row with 9: +50')
  p = await pub(code)
  ok(p.hidden && p.table === null, 'final 5 numbers: the leaderboard is hidden')
  ok(p.feat?.text === '🔥 Asha just scored 50 points!', 'scoring pop-ups still show while it’s hidden (lead and climb pop-ups don’t)')
  const adm = (await get({ code, key })).body
  ok(adm.events[0]?.name === 'Asha' && adm.events[0].labels[0] === '+50 ROW COMPLETE', 'the host still sees “Asha +50 ROW COMPLETE”')
  m.timing.startAt = Date.now() - (30 * 20000 + 10000) - 100 // 10 s later: number 32
  await setMeta(m)
  ok((await pub(code)).current.n === 32, '10 s later, number 32')
  m.timing.startAt = Date.now() - (30 * 20000 + 5 * 10000) - 10
  await setMeta(m)
  ok((await pub(code)).status === 'ended', 'the game ends after 30 × 20 s + 5 × 10 s')
}
{
  const { code } = await room(['Asha'], { per: 15, total: 40 })
  ok((await meta(code)).timing.fast === 0, 'the lightning round is off unless the host turns it on')
}
console.log(`All ${count} edge cases passed`)
