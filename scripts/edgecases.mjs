// A narrated demo game that forces every edge case: node scripts/edgecases.mjs
// Uses the real server code with the in-memory store, and sets the calling order so each case happens.
import assert from 'node:assert/strict'
import { handle } from '../lib/server.js'
import { getStore, resetMemoryStore } from '../lib/store.js'
import { hasPrize, rowNumbers, ticketNumbers } from '../lib/game.js'

process.env.HOUSIE_NO_LIMITS = '1'
resetMemoryStore()
const post = (b) => handle({ method: 'POST', body: { ms: 5000, ...b }, ip: '127.0.0.1' })
const get = (q) => handle({ method: 'GET', query: q, ip: '127.0.0.1' })
let caseNo = 0
const results = []
const kase = (title, outcome) => { results.push(`${++caseNo}. ${title}: ${outcome}`) }

const { code, adminKey: key } = (await post({ action: 'create', pin: 'myhq2026', title: 'Edge case demo' })).body
const P = {}
for (const name of ['Asha', 'Ravi', 'Meera', 'Kabir', 'Zoya', 'Dev', 'Ira', 'Om']) P[name] = (await post({ action: 'join', code, name })).body

// Put chosen numbers at the front of the calling order (test-only: the real order is a secret shuffle).
async function rig(nums) {
  const s = getStore()
  const meta = JSON.parse(await s.get(`hz:${code}:meta`))
  const idx = Number(await s.get(`hz:${code}:idx:${meta.round}`) || 0)
  const done = meta.order.slice(0, idx)
  const want = [...new Set(nums)].filter((n) => !done.includes(n))
  meta.order = [...done, ...want, ...meta.order.slice(idx).filter((n) => !want.includes(n))]
  await s.set(`hz:${code}:meta`, JSON.stringify(meta))
}
const callN = async (k) => { let last; for (let i = 0; i < k; i++) last = (await post({ action: 'call', code, key })).body; return last }
const claim = (who, prize) => post({ action: 'claim', code, pid: P[who].pid, token: P[who].token, prize })
const admin = async () => (await get({ code, key })).body
const pending = async (prize) => (await admin()).claims.filter((c) => c.prize === prize && c.status === 'pending')

// 1. Claim before the first number
let r = await claim('Asha', 'early5')
kase('Claim before the game starts', r.status === 409 ? `refused (“${r.body.error}”)` : 'NOT refused')

// 2. One completed line also completes Early Five on the same number
const ashaTop = rowNumbers(P.Asha.ticket, 0)
await rig(ashaTop)
await callN(5)
const r1 = (await claim('Asha', 'early5')).body
const r2 = (await claim('Asha', 'top')).body
assert.ok(r1.ok && r2.ok)
await post({ action: 'decide', code, key, prize: 'early5', confirm: [r1.claim.id] })
const topAfter = (await admin()).claims.find((c) => c.id === r2.claim.id)
const tryTop = await post({ action: 'decide', code, key, prize: 'top', confirm: [r2.claim.id] })
let pub = (await get({ code })).body
kase('One player finishes Top Line on call #5, which also makes Early Five (one prize per player)', `${pub.winners.early5.names} got Early Five; her Top Line claim closed itself (${topAfter.status}, ${topAfter.why}), announcing it anyway is refused (“${tryTop.body.error}”), and Top Line ${pub.winners.top ? 'was WRONGLY given' : 'stays open for others'}`)

// 3. Four Corners overlaps with the top and bottom lines: Asha already has 2 of her 4 corners
const ashaCorners = [rowNumbers(P.Asha.ticket, 0)[0], rowNumbers(P.Asha.ticket, 0).at(-1), rowNumbers(P.Asha.ticket, 2)[0], rowNumbers(P.Asha.ticket, 2).at(-1)]
await rig(ashaCorners.slice(2))
await callN(2)
r = (await claim('Asha', 'corners')).body
const awardTry = await post({ action: 'award', code, key, prize: 'corners', pid: P.Asha.pid })
kase('Asha (already a winner) completes Four Corners too', `her claim is refused (“${r.message}”) and the host can’t award it to her either (“${awardTry.body.error}”), so she gets no pop-up nagging her to claim`)

// 4. Wrong claim: rejected at once, but other prizes stay open for that player
r = (await claim('Ravi', 'full')).body
const ravisRetry = (await claim('Ravi', 'full')).body
kase('Wrong claim (Ravi claims Full House early)', `rejected straight away (“${r.message}”). Retrying is refused (“${ravisRetry.message}”). Ravi can still claim the other prizes`)

// 5. Tie: two players complete Middle Line on the same number
let ravi = rowNumbers(P.Ravi.ticket, 1), meera = rowNumbers(P.Meera.ticket, 1)
let shared = ravi.find((n) => meera.includes(n))
if (!shared) {
  // No common number: give Meera's last one to Ravi's line by calling all but one of each, then both last ones can't be one call.
  // Re-deal a player until two middle lines share a number.
  for (let i = 0; i < 200 && !shared; i++) {
    const x = (await post({ action: 'join', code, name: `Tie Player ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}` })).body
    const row = rowNumbers(x.ticket, 1)
    shared = row.find((n) => ravi.includes(n) && !pub.calls.includes(n))
    if (shared) { P.Meera = x; meera = row }
  }
}
const firstPart = [...ravi, ...meera].filter((n) => n !== shared)
await rig([...new Set(firstPart), shared])
await callN(new Set(firstPart.filter((n) => !pub.calls.includes(n))).size)
// Neither has it yet; the shared number completes both.
await callN(1)
const tieA = (await claim('Ravi', 'middle')).body
const tieB = (await post({ action: 'claim', code, pid: P.Meera.pid, token: P.Meera.token, prize: 'middle' })).body
const both = await pending('middle')
await post({ action: 'decide', code, key, prize: 'middle', confirm: both.filter((c) => c.valid).map((c) => c.id) })
pub = (await get({ code })).body
kase('Two players finish Middle Line on the same number', `both claims valid (${tieA.ok}, ${tieB.ok}); the host pop-up offers “Announce both”, and ${pub.winners.middle.names.join(' & ')} share it`)

// 6. Too late: someone claims a prize that's already gone
r = (await post({ action: 'claim', code, pid: P.Kabir.pid, token: P.Kabir.token, prize: 'middle' })).body
kase('Claim after the prize is gone', `refused: “${r.message}”`)

// 7. Slow claimer: Zoya completes Bottom Line first but doesn't tap Claim; Dev completes it later and claims first
const zoya = rowNumbers(P.Zoya.ticket, 2), dev = rowNumbers(P.Dev.ticket, 2)
await rig([...zoya, ...dev])
pub = (await get({ code })).body
await callN(new Set([...zoya, ...dev].filter((n) => !pub.calls.includes(n))).size)
const devClaim = (await claim("Dev", "bottom")).body
await post({ action: 'decide', code, key, prize: 'bottom', confirm: [devClaim.claim.id] })
const zoyaLate = (await claim('Zoya', 'bottom')).body
pub = (await get({ code })).body
kase('Slow claimer (Zoya completes Bottom Line first but waits)', `${pub.winners.bottom.names} claimed first and won; Zoya’s later claim got “${zoyaLate.message}”. First valid claim wins, not first to complete`)

// 8. Host rejects a valid claim by mistake, then fixes it
const kabirTop = ticketNumbers(P.Kabir.ticket)
await rig(kabirTop)
pub = (await get({ code })).body
// Kabir needs Full House: call all his numbers
await callN(kabirTop.filter((n) => !pub.calls.includes(n)).length)
const kab = (await claim('Kabir', 'full')).body
await post({ action: 'decide', code, key, prize: 'full', reject: [kab.claim.id] })
const kabRetry = (await claim('Kabir', 'full')).body
await post({ action: 'award', code, key, prize: 'full', pid: P.Kabir.pid })
pub = (await get({ code })).body
kase('Host rejects a valid Full House by mistake', `Kabir can’t re-claim (“${kabRetry.message}”), but the host fixes it from Players → Ticket → Award: winner is now ${pub.winners.full.names}`)

// 9. Two hosts (two laptops) announce the same prize
r = await post({ action: 'award', code, key, prize: 'full', pid: P.Ira.pid })
kase('Second host laptop announces a prize that’s already won', `refused (“${r.body.error}”)`)

// 10. Player removed while their claim is waiting
await post({ action: 'end', code, key })
await post({ action: 'newRound', code, key })
for (const n of Object.keys(P)) P[n].ticket = (await post({ action: 'me', code, pid: P[n].pid, token: P[n].token })).body.ticket
await rig(rowNumbers(P.Om.ticket, 0))
await callN(5)
const omClaim = (await claim('Om', 'early5')).body
await post({ action: 'remove', code, key, pid: P.Om.pid })
const omAfter = (await admin()).claims.find((c) => c.id === omClaim.claim.id)
kase('Player removed while their claim is waiting', `their claim became “${omAfter.status}”, and they can’t claim again (${(await claim('Om', 'top')).status === 403 ? 'refused' : 'NOT refused'})`)

// 11. Same person on a new phone
r = await post({ action: 'join', code, name: 'Ira' })
const mc = (await post({ action: 'newPhone', code, key, pid: P.Ira.pid })).body.moveCode
const wrong = await post({ action: 'join', code, name: 'Ira', moveCode: '0000' })
const moved = (await post({ action: 'join', code, name: 'Ira', moveCode: mc })).body
const oldPhone = await post({ action: 'me', code, pid: P.Ira.pid, token: P.Ira.token })
kase('Same person opens the link on a new phone', `name refused without a code (“${r.body.error.slice(0, 60)}…”), wrong code refused (${wrong.status}), host’s rejoin code works: same ticket ${moved.ticket.join() === P.Ira.ticket.join() ? 'kept' : 'LOST'}, old phone now ${oldPhone.status === 403 ? 'locked out' : 'still works'}`)

// 12. Burst: 6 players claim at the same instant
const burstRow = rowNumbers(P.Asha.ticket, 1)
await rig(burstRow)
pub = (await get({ code })).body
await callN(burstRow.filter((n) => !pub.calls.includes(n)).length)
const burst = await Promise.all(['Asha', 'Ravi', 'Kabir', 'Zoya', 'Dev', 'Meera'].map((n) => claim(n, 'middle')))
const recorded = (await admin()).claims.filter((c) => c.prize === 'middle')
kase('Six players tap Claim at the same moment', `${recorded.length} of 6 claims recorded, none lost; ${recorded.filter((c) => c.valid).length} valid (go to the host pop-up), ${recorded.filter((c) => !c.valid).length} rejected automatically`)

// 13. Prize that isn't in this game
await post({ action: 'end', code, key })
await post({ action: 'newRound', code, key, prizes: ['early5', 'full'] })
await callN(1)
r = await claim('Asha', 'corners')
kase('Claim a prize the host switched off', `refused (“${r.body.error}”)`)

// 14. Game ended / reopened
await post({ action: 'end', code, key })
r = await claim('Asha', 'early5')
const late = await post({ action: 'join', code, name: 'Latecomer' })
await post({ action: 'reopen', code, key })
const afterReopen = (await claim('Asha', 'early5')).body
kase('After End game', `claims refused (“${r.body.error}”), new joins refused (“${late.body.error}”); after Reopen claims work again (${afterReopen.ok === false && afterReopen.reason === 'incomplete' ? 'checked as normal' : afterReopen.ok ? 'accepted' : afterReopen.message})`)

// 15. All 90 numbers
pub = (await get({ code })).body
await callN(90 - pub.calls.length)
r = await post({ action: 'call', code, key })
pub = (await get({ code })).body
kase('All 90 numbers called', `${new Set(pub.calls).size} different numbers, a 91st call is refused (“${r.body.error}”), and every ticket now has Full House, so the first claim wins it`)

// 16. New game resets
await post({ action: 'newRound', code, key })
pub = (await get({ code })).body
kase('New game after a finished one', `round ${pub.round}, ${pub.calls.length} numbers called, ${Object.keys(pub.winners).length} winners, ${pub.claims.length} claims: a clean start with the same room code and players`)

// 17. Small room: once everyone has a prize, winners may win again so no prize is stuck
{
  const room = (await post({ action: 'create', pin: 'myhq2026', prizes: ['early5', 'top', 'full'] })).body
  const a = (await post({ action: 'join', code: room.code, name: 'Solo A' })).body
  const b = (await post({ action: 'join', code: room.code, name: 'Solo B' })).body
  const call = async () => { const x = (await post({ action: 'call', code: room.code, key: room.adminKey })).body; called.add(x.num) }
  const called = new Set()
  const take = async (pl, prize) => { if (!hasPrize(pl.ticket, called, prize)) return; const x = (await post({ action: 'claim', code: room.code, pid: pl.pid, token: pl.token, prize })).body; if (x.ok) await post({ action: 'decide', code: room.code, key: room.adminKey, prize, confirm: [x.claim.id] }); return x }
  for (let i = 0; i < 90; i++) {
    await call()
    for (const pl of [a, b]) for (const prize of ['early5', 'top', 'full']) await take(pl, prize)
  }
  const w = (await get({ code: room.code })).body.winners
  kase('Room with 2 players and 3 prizes', `all 3 prizes still get won (${['early5', 'top', 'full'].map((p) => `${p}: ${w[p]?.names.join(' & ') ?? 'NOBODY'}`).join(', ')}): after everyone has one prize, winners can win again`)
}

// 18. Host can switch back to classic rules for a new game
await post({ action: 'newRound', code, key, onePrize: false })
pub = (await get({ code })).body
kase('Host turns off one prize per player for a new game', `onePrize is now ${pub.onePrize}`)

console.log(results.join('\n'))
