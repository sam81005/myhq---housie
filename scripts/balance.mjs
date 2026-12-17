// Wingo v2 balance check: plays many games with simulated players and reports the numbers.
// node scripts/balance.mjs [players=80] [games=400] [numbers=40]
import { ACHIEVEMENTS, CELLS, LINES, MAX_NUM, SIZE, canPlace, inScoredLine, makeFairRound, makeRound, placesFor, rank, scorePlacement, untouched } from '../lib/wingo.js'

const [players = 80, games = 400, total = 40] = process.argv.slice(2).map(Number)
const row = (i) => Math.floor(i / SIZE), col = (i) => i % SIZE
const lineCells = (L) => (L < SIZE ? [...Array(SIZE).keys()].map((c) => L * SIZE + c) : [...Array(SIZE).keys()].map((r) => r * SIZE + (L - SIZE)))

// How many lines a placement would finish (without scoring it).
function finishes(cells, scored, i, x) {
  const c = cells.slice(); c[i] = x
  let k = 0
  const r = row(i), q = col(i)
  if (!scored.rows.includes(r) && [...Array(SIZE).keys()].every((j) => c[r * SIZE + j])) k++
  if (!scored.cols.includes(q) && [...Array(SIZE).keys()].every((j) => c[j * SIZE + q])) k++
  return k
}

// Kinds of player: a planner (keeps small numbers top-left, big bottom-right, takes line finishes),
// a casual player (any box that takes it, now and then skips), and a line-hunter (fills the row/column closest to done).
function choose(p, x) {
  const opts = placesFor(p.cells, x)
  if (!opts.length) return -1
  if (p.kind === 'casual') return Math.random() < 0.15 ? -1 : opts[Math.floor(Math.random() * opts.length)]
  let best = -1, bd = Infinity
  const target = ((x - 1) / (MAX_NUM - 1)) * (2 * SIZE - 2)
  for (const i of opts) {
    const fin = finishes(p.cells, p.scored, i, x)
    let d = Math.abs(row(i) + col(i) - target) + Math.random() * p.care - fin * 3
    if (p.kind === 'hunter') {
      const filledRow = lineCells(row(i)).filter((j) => p.cells[j]).length
      const filledCol = lineCells(SIZE + col(i)).filter((j) => p.cells[j]).length
      d -= 0.35 * Math.max(filledRow, filledCol)
    }
    if (d < bd) { bd = d; best = i }
  }
  return bd > 2.5 ? -1 : best
}

const S = { games: 0, players: 0, lines: 0, points: 0, top: 0, zero: 0, offers: 0, unusable: 0, doubleMoves: 0, ties: 0, perfect: 0,
  dtUsed: 0, dtGain: 0, dtWasted: 0, ecUsed: 0, withP: [], withoutP: [], tieDepth: { lines: 0, doubles: 0, powers: 0, time: 0, draw: 0 }, ach: { early: 0, hat: 0, master: 0, untouched: 0 }, roundAvg: [], spread: [], winner: [], third: [] }
const early = { 5: 0, 8: 0, 10: 0, 12: 0 }
const earlyPossible = { 5: 0, 8: 0, 10: 0, 12: 0 }

// Could a perfect player finish some line using only the first k numbers? (The other boxes stay empty.)
function lineReachable(start, order, k) {
  const first = order.slice(0, k)
  for (let L = 0; L < LINES; L++) {
    const cells = lineCells(L)
    const gaps = cells.filter((i) => !start[i])
    // Greedy: walk the line in order and give each gap the smallest dealt number that fits there.
    const used = new Set(), c = start.slice()
    let okLine = true
    for (const i of cells) {
      if (start[i]) continue
      const cand = first.filter((x) => !used.has(x) && canPlace(c, i, x)).sort((a, b) => a - b)[0]
      if (cand == null) { okLine = false; break }
      used.add(cand); c[i] = cand
    }
    if (okLine && gaps.length) return true
  }
  return false
}

for (let g = 0; g < games; g++) {
  const { start, order } = process.env.FAIR === '0' ? makeRound(total) : makeFairRound(total)
  for (const k of [5, 8, 10, 12]) if (lineReachable(start, order, k)) earlyPossible[k]++
  const ps = Array.from({ length: players }, (_, i) => ({
    id: `P${i}`, name: `P${i}`, cells: start.slice(), scored: { rows: [], cols: [] }, lines: 0, ach: {}, points: 0, doubles: 0,
    double: 0, empty: 0, at: 0, kind: ['planner', 'planner', 'hunter', 'casual'][i % 4], care: 0.3 + Math.random(), firstLine: 0,
    powers: i % 8 !== 1, // every 8th player (a planner) never uses power-ups, to measure what they're worth
  }))
  order.forEach((x, k) => {
    const n = k + 1
    for (const p of ps) {
      S.offers++
      let i = choose(p, x)
      if (!placesFor(p.cells, x).length) S.unusable++
      // Empty Cell: when the number fits nowhere, clear the one own number that's blocking the best spot for it.
      if (i < 0 && p.powers && p.kind !== 'casual' && p.empty < 2 && n <= total - 5 && !placesFor(p.cells, x).length) {
        let bestJ = -1, bestC = null, bestI = -1, bd = Infinity
        const target = ((x - 1) / (MAX_NUM - 1)) * (2 * SIZE - 2)
        for (let j = 0; j < CELLS; j++) {
          if (!p.cells[j] || start[j] || inScoredLine(p.scored, j)) continue
          const c = p.cells.slice(); c[j] = 0
          for (const k of placesFor(c, x)) {
            const d = Math.abs(row(k) + col(k) - target) - finishes(c, p.scored, k, x) * 3 + (k === j ? 0.5 : 0)
            if (d < bd) { bd = d; bestJ = j; bestC = c; bestI = k }
          }
        }
        if (bestJ >= 0 && bd < 1.5) { p.cells = bestC; p.empty++; S.ecUsed++; i = bestI }
      }
      if (i < 0) continue
      const fin = finishes(p.cells, p.scored, i, x)
      // Double Trouble: on a two-line move, or on any line from number 30 if still unused.
      const double = p.powers && !p.double && p.kind !== 'casual' && (fin === 2 || (fin === 1 && n >= 30))
      p.cells[i] = x
      const { state, earned } = scorePlacement(p, p.cells, i, { n, double })
      Object.assign(p, state)
      if (double) { p.double = 1; S.dtUsed++; S.dtGain += earned.base / 2; if (!earned.base) S.dtWasted++ }
      if (earned.count === 2) { p.doubles++; S.doubleMoves++ }
      if (earned.total) { p.points += earned.total; p.at = n * 12000 + Math.random() * 12000 }
      if (earned.count && !p.firstLine) p.firstLine = n
    }
  })
  for (const p of ps) {
    if (untouched(p)) { p.ach.untouched = true; p.points += ACHIEVEMENTS.untouched.pts }
    p.powers = (p.double ? 1 : 0) + p.empty
    p.played = true
    p.draw = Math.random()
    for (const k of Object.keys(S.ach)) if (p.ach[k]) S.ach[k]++
    for (const k of [5, 8, 10, 12]) if (p.firstLine && p.firstLine <= k) early[k]++
  }
  const t = rank(ps)
  S.games++; S.players += ps.length
  const avg = ps.reduce((a, p) => a + p.points, 0) / ps.length
  S.roundAvg.push(avg)
  for (const p of ps) { S.lines += p.lines; S.points += p.points; if (!p.points) S.zero++; if (p.lines === LINES) S.perfect++ }
  for (const p of ps) if (p.kind === 'planner') (p.powers ? S.withP : S.withoutP).push(p.points)
  S.winner.push(t[0].points); S.third.push(t[2].points)
  // Ties the tie-break had to settle among the top 3: same points and same lines.
  for (let k = 0; k < 3; k++) {
    const a = t[k], b = t[k + 1]
    if (a.points !== b.points) continue
    S.ties++
    const by = a.lines !== b.lines ? 'lines' : a.doubles !== b.doubles ? 'doubles' : a.powers !== b.powers ? 'powers' : a.at !== b.at ? 'time' : 'draw'
    S.tieDepth[by]++
  }
}

const pct = (a, b) => `${((100 * a) / b).toFixed(1)}%`
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length
const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))) }
const median = (a) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)] }
console.log(`${games} games × ${players} players, ${total} numbers, grid ${SIZE}×${SIZE}`)
console.log(`Average completed lines per player: ${(S.lines / S.players).toFixed(2)} of ${LINES}`)
console.log(`Average final score: ${(S.points / S.players).toFixed(0)} points   (players with 0 points: ${pct(S.zero, S.players)})`)
console.log(`Winner's score: median ${median(S.winner)}, range ${Math.min(...S.winner)}–${Math.max(...S.winner)}; 3rd place median ${median(S.third)}`)
console.log(`Unusable numbers (fit nowhere when dealt): ${pct(S.unusable, S.offers)}`)
console.log(`Two lines in one move: ${(S.doubleMoves / S.games).toFixed(1)} per game across the room (${(S.doubleMoves / S.players).toFixed(2)} per player)`)
console.log(`Top-4 places with equal points: ${(S.ties / S.games).toFixed(2)} per game, settled by: ${Object.entries(S.tieDepth).map(([k, v]) => `${k} ${pct(v, Math.max(1, S.ties))}`).join(', ')}`)
console.log(`Double Trouble: used by ${pct(S.dtUsed, S.players)} of players, adds ${(S.dtGain / Math.max(1, S.dtUsed)).toFixed(0)} points on average when used`)
console.log(`Empty Cell: ${(S.ecUsed / S.players).toFixed(2)} uses per player`)
console.log(`Planners using power-ups score ${mean(S.withP).toFixed(0)} on average vs ${mean(S.withoutP).toFixed(0)} for planners who never use them`)
console.log(`Achievements: Early Bird ${pct(S.ach.early, S.players)}, Hat-trick ${pct(S.ach.hat, S.players)}, Mastermind ${pct(S.ach.master, S.players)}, Untouched ${pct(S.ach.untouched, S.players)}`)
console.log(`First line by draw 5 / 8 / 10 / 12 (players): ${[5, 8, 10, 12].map((k) => pct(early[k], S.players)).join(' / ')}`)
console.log(`A line was possible at all with perfect play by draw 5 / 8 / 10 / 12 (games): ${[5, 8, 10, 12].map((k) => pct(earlyPossible[k], S.games)).join(' / ')}`)
console.log(`Grid difficulty: average score per game ${mean(S.roundAvg).toFixed(0)} ± ${sd(S.roundAvg).toFixed(0)} (min ${Math.min(...S.roundAvg).toFixed(0)}, max ${Math.max(...S.roundAvg).toFixed(0)})`)
console.log(`Perfect grids: ${pct(S.perfect, S.players)} of players`)
