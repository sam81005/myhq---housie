// Wingo rules, shared by the server (lib/server.js) and the screens (src/).
//
// Everyone gets the same 6×6 grid with a few numbers already in, and the same numbers dealt one at a time
// on a shared timer. Each player drags each number into an empty cell of their own grid, or skips it.
// Every row must go up from left to right and every column from top to bottom (diagonals don't matter),
// so a number can only go where it keeps that order. Each finished row or column is 1 point.
// When the timer runs out, most points wins: 1st place is the Full House, then 2nd and 3rd.

export const SIZE = 6
export const CELLS = SIZE * SIZE
export const LINES = SIZE * 2
export const MAX_NUM = 90
export const PER_CHOICES = [10, 12, 15, 20, 25] // seconds per number
export const TOTAL_CHOICES = [35, 40, 45, 50] // numbers dealt in a game
export const DEFAULT_PER = 12
export const DEFAULT_TOTAL = 40
export const GRACE_MS = 600 // network allowance: a tap made just before the deadline that arrives a moment later

export const rowOf = (i) => Math.floor(i / SIZE)
export const colOf = (i) => i % SIZE

/** Whether number x can go in empty cell i: its row and column must stay in rising order. */
export function canPlace(cells, i, x) {
  if (!Number.isInteger(i) || i < 0 || i >= CELLS || cells[i]) return false
  if (!Number.isInteger(x) || x < 1 || x > MAX_NUM || cells.includes(x)) return false
  const r = rowOf(i)
  const c = colOf(i)
  for (let k = 0; k < SIZE; k++) {
    const v = cells[r * SIZE + k]
    if (v && k !== c && (k < c ? v >= x : v <= x)) return false
    const w = cells[k * SIZE + c]
    if (w && k !== r && (k < r ? w >= x : w <= x)) return false
  }
  return true
}

/** Cells where x could go right now. */
export const placesFor = (cells, x) => cells.map((_, i) => i).filter((i) => canPlace(cells, i, x))

/** Finished rows and columns (a full line is always in order, because only legal moves are allowed). */
export function lines(cells) {
  const rows = []
  const cols = []
  for (let k = 0; k < SIZE; k++) {
    rows.push(Array.from({ length: SIZE }, (_, j) => cells[k * SIZE + j]).every(Boolean))
    cols.push(Array.from({ length: SIZE }, (_, j) => cells[j * SIZE + k]).every(Boolean))
  }
  return { rows, cols, count: rows.filter(Boolean).length + cols.filter(Boolean).length }
}

/** Checks a whole grid follows the rules (used by tests and the server). */
export function validGrid(cells) {
  if (!Array.isArray(cells) || cells.length !== CELLS) return false
  const nums = cells.filter(Boolean)
  if (new Set(nums).size !== nums.length) return false
  for (let i = 0; i < CELLS; i++) {
    const x = cells[i]
    if (!x) continue
    const rest = cells.slice(); rest[i] = 0
    if (!canPlace(rest, i, x)) return false
  }
  return true
}

function shuffle(a, rand = Math.random) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/**
 * A new round: a hidden "perfect" grid (36 numbers in rising order, row by row), 6 of its numbers shown at the
 * start (one in every row and every column), and the deal: the other 30 numbers of the perfect grid plus some
 * extra numbers that won't fit it, shuffled. So a perfect grid is always possible, but only with luck and a plan.
 */
export function makeRound(total = DEFAULT_TOTAL, rand = Math.random) {
  const pool = shuffle(Array.from({ length: MAX_NUM }, (_, i) => i + 1), rand)
  const sol = pool.slice(0, CELLS).sort((a, b) => a - b)
  const perm = shuffle([...Array(SIZE).keys()], rand)
  const start = Array(CELLS).fill(0)
  for (let r = 0; r < SIZE; r++) { const i = r * SIZE + perm[r]; start[i] = sol[i] }
  const rest = sol.filter((x) => !start.includes(x))
  const extra = pool.slice(CELLS, CELLS + Math.max(0, total - rest.length))
  const order = shuffle([...rest, ...extra], rand).slice(0, total)
  return { start, order }
}

export const LIGHTNING = 5 // the last 5 numbers come faster
/** Seconds per number in the lightning round: about half, never under 6 s. */
export const fastFor = (perMs) => Math.max(6000, Math.round(perMs / 2000) * 1000)

/** When number k's time is up, in ms of running time from the start (k is 1-based). */
export function windowEnd(timing, k) {
  const { per, total, fast } = timing
  const slow = fast ? Math.max(0, total - LIGHTNING) : total
  return k <= slow ? k * per : slow * per + (k - slow) * fast
}
/** Whether number k is in the lightning round. */
export const isLightning = (timing, k) => !!timing?.fast && k > timing.total - LIGHTNING

/**
 * The shared timer. timing = { startAt, per (ms), total, fast (ms, 0 = no lightning round), endN, pausedAt, pausedMs }.
 * endN is the last number that counts (it drops below total if the host ends early or someone fills the grid).
 * Returns the number being dealt now (1-based), how long is left on it, and whether the game is over.
 */
export function clock(timing, now) {
  if (!timing || !timing.startAt) return { n: 0, left: 0, over: false, paused: false, gameLeft: 0, lightning: false }
  const { startAt, per, total, fast, pausedAt, pausedMs = 0 } = timing
  const endN = Math.min(total, timing.endN || total)
  const eff = (pausedAt || now) - startAt - pausedMs
  const slow = fast ? Math.max(0, total - LIGHTNING) : total
  let n = eff < slow * per ? Math.floor(eff / per) + 1 : slow + Math.floor((eff - slow * per) / fast) + 1
  n = Math.max(1, Math.min(endN, n))
  const end = windowEnd(timing, endN)
  const over = eff >= end
  const len = n <= slow ? per : fast
  return {
    n,
    eff,
    len,
    left: over ? 0 : Math.max(0, windowEnd(timing, n) - eff),
    over,
    paused: !!pausedAt,
    gameLeft: Math.max(0, end - eff),
    lightning: isLightning(timing, n),
  }
}

/** Total running time of a game, for the host's settings. */
export const gameLength = (perMs, total, lightning) => windowEnd({ per: perMs, total, fast: lightning ? fastFor(perMs) : 0 }, total)

/** Which rows and columns a move just finished, as words ("Row 2 and Column 4"). */
export function finished(before, after) {
  const a = lines(before)
  const b = lines(after)
  const out = [...b.rows.map((d, i) => d && !a.rows[i] && `Row ${i + 1}`), ...b.cols.map((d, i) => d && !a.cols[i] && `Column ${i + 1}`)].filter(Boolean)
  return out.join(' and ')
}

// ---------- scoring (v2) ----------
export const POINTS = { line: 50, both: 30 } // per finished row or column; bonus when one move finishes both
export const POWER = { double: 1, empty: 2 } // uses per game
export const HIDE_LAST = 5 // the leaderboard is hidden for the final 5 numbers
export const EARLY_DRAWS = 10 // Early Bird: a line within the first 10 numbers
export const ACHIEVEMENTS = {
  early: { name: 'Early Bird', pts: 20, emoji: '🐦', rule: `Finish a line within the first ${EARLY_DRAWS} numbers` },
  hat: { name: 'Hat-trick', pts: 30, emoji: '🎩', rule: 'Finish 3 lines' },
  master: { name: 'Mastermind', pts: 50, emoji: '🧠', rule: 'Finish 5 lines' },
  untouched: { name: 'Untouched', pts: 30, emoji: '🛡️', rule: 'End with 3+ lines without using Empty Cell' },
}

/** Rows and columns finished in `cells` (a line is always in order, because only legal moves are allowed). */
export function doneLines(cells) {
  const l = lines(cells)
  return { rows: l.rows.map((d, i) => (d ? i : -1)).filter((i) => i >= 0), cols: l.cols.map((d, i) => (d ? i : -1)).filter((i) => i >= 0) }
}

/** Whether a box sits in a row or column that has already been scored (its number can't be removed). */
export const inScoredLine = (scored, i) => scored.rows.includes(rowOf(i)) || scored.cols.includes(colOf(i))

/**
 * Points for one placement. state = { scored: {rows, cols}, lines, ach: {early, hat, master} }; returns the
 * new state and what was earned: base (lines + both bonus, ×2 with Double Trouble) and achievement bonuses
 * (never doubled). Lines already scored never score again.
 */
export function scorePlacement(state, cells, cell, { n, double }) {
  const r = rowOf(cell)
  const c = colOf(cell)
  const done = lines(cells)
  const newRow = done.rows[r] && !state.scored.rows.includes(r)
  const newCol = done.cols[c] && !state.scored.cols.includes(c)
  const count = (newRow ? 1 : 0) + (newCol ? 1 : 0)
  let base = count * POINTS.line + (count === 2 ? POINTS.both : 0)
  if (double) base *= 2
  const scored = { rows: newRow ? [...state.scored.rows, r] : state.scored.rows, cols: newCol ? [...state.scored.cols, c] : state.scored.cols }
  const total = state.lines + count
  const ach = { ...state.ach }
  const got = []
  if (count && n <= EARLY_DRAWS && !ach.early) { ach.early = true; got.push('early') }
  if (total >= 3 && !ach.hat) { ach.hat = true; got.push('hat') }
  if (total >= 5 && !ach.master) { ach.master = true; got.push('master') }
  const bonus = got.reduce((t, k) => t + ACHIEVEMENTS[k].pts, 0)
  return {
    state: { scored, lines: total, ach },
    earned: { base, bonus, total: base + bonus, count, row: newRow ? r : -1, col: newCol ? c : -1, double: !!double, got },
  }
}

/** The label for a personal score pop-up: "+50 ROW COMPLETE", "+260 DOUBLE TROUBLE"… */
export function earnedLabel(e) {
  const out = []
  if (e.base) out.push(`+${e.base} ${e.double ? 'DOUBLE TROUBLE' : e.count === 2 ? 'DOUBLE LINE' : e.row >= 0 ? 'ROW COMPLETE' : 'COLUMN COMPLETE'}`)
  for (const k of e.got || []) out.push(`+${ACHIEVEMENTS[k].pts} ${ACHIEVEMENTS[k].name.toUpperCase()}`)
  return out
}

/** Untouched is decided at the end: 3+ lines and Empty Cell never used. */
export const untouched = (sc) => (sc.lines || 0) >= 3 && !(sc.empty || 0)

/** A fixed random number per player per round, for the very last tie-break (never changes during a game). */
export function drawFor(seed, pid) {
  let h = 2166136261
  for (const ch of `${seed}:${pid}`) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) }
  return (h >>> 0) / 4294967296
}

/**
 * Ranks players. Order: most points; most finished lines; most two-line moves; fewest power-ups used;
 * earliest time of reaching their score; then a fixed random draw. Every player gets their own place,
 * so the podium always has three different winners. Players who never made a move get no place.
 */
export function rank(rows) {
  const sorted = rows.slice().sort((a, b) =>
    (b.points || 0) - (a.points || 0) ||
    (b.lines || 0) - (a.lines || 0) ||
    (b.doubles || 0) - (a.doubles || 0) ||
    (a.powers || 0) - (b.powers || 0) ||
    (a.at || Infinity) - (b.at || Infinity) ||
    (a.draw || 0) - (b.draw || 0) ||
    a.name.localeCompare(b.name))
  let place = 0
  for (const r of sorted) r.place = r.played ? ++place : null
  return sorted
}

export const PLACES = {
  1: { name: 'Full House', emoji: '🏠', medal: '🥇', color: '#ffc629' },
  2: { name: 'Second place', emoji: '🥈', medal: '🥈', color: '#cbd5e1' },
  3: { name: 'Third place', emoji: '🥉', medal: '🥉', color: '#f59e72' },
}

const TENS = ['#ff6b6b', '#f5a524', '#84cc16', '#14b8a6', '#3b9bff', '#8b5cf6', '#e46bff', '#ff8a3d', '#22c55e']
export const numColor = (n) => TENS[Math.min(8, Math.floor((n - 1) / 10))]

export const mmss = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
export const cleanCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
export const cleanName = (s) => String(s || '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24)

// ---------- fair rounds ----------
// Random deals vary a lot: some give everyone an easy game, some a hard one. To keep each game about as
// hard as the last, try several deals, play each quickly with a few simple bots, and keep the middle one.
function seeded(seed) {
  let a = seed >>> 0
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}
export function estimateRound(start, order, bots = 12) {
  const rand = seeded(start.reduce((a, x, i) => a * 31 + x * (i + 1), 7) ^ order[0])
  let total = 0
  for (let b = 0; b < bots; b++) {
    const cells = start.slice()
    const care = 0.3 + (b / bots) * 1.2
    for (const x of order) {
      const opts = placesFor(cells, x)
      if (!opts.length) continue
      const target = ((x - 1) / (MAX_NUM - 1)) * (2 * SIZE - 2)
      let best = -1, bd = Infinity
      for (const i of opts) { const d = Math.abs(rowOf(i) + colOf(i) - target) + rand() * care; if (d < bd) { bd = d; best = i } }
      if (bd <= 2.5) cells[best] = x
    }
    total += lines(cells).count
  }
  return total / bots
}
/** A practice bot's choice: the box that best fits where this number "belongs", or -1 to skip it. */
export function botPick(cells, x, care = 0.6, rand = Math.random) {
  const opts = placesFor(cells, x)
  if (!opts.length) return -1
  const target = ((x - 1) / (MAX_NUM - 1)) * (2 * SIZE - 2)
  let best = -1, bd = Infinity
  for (const i of opts) { const d = Math.abs(rowOf(i) + colOf(i) - target) + rand() * care; if (d < bd) { bd = d; best = i } }
  return bd <= 2.8 ? best : -1
}
/** A practice round: a fuller starting grid, so rows and columns finish within its 15 numbers. */
export function makePracticeRound(deal = 15, prefill = 15, rand = Math.random) {
  const { start, order } = makeRound(deal + prefill + 10, rand)
  const cells = start.slice()
  let used = 0, k = 0
  while (used < prefill && k < order.length - deal) {
    const i = botPick(cells, order[k], 0.2, rand)
    if (i >= 0) { cells[i] = order[k]; used++ }
    k++
  }
  const rest = order.filter((x) => !cells.includes(x)).slice(0, deal)
  return { start: cells, order: rest }
}
/** Of a few practice rounds, the one where lines finish earliest, so the demo shows scores moving straight away. */
export function makeLivelyPracticeRound(tries = 12) {
  let best = null
  for (let t = 0; t < tries; t++) {
    const r = makePracticeRound()
    const score = estimateRound(r.start, r.order.slice(0, 6), 8) * 2 + estimateRound(r.start, r.order.slice(0, 10), 8)
    if (!best || score > best.score) best = { ...r, score }
  }
  return { start: best.start, order: best.order }
}
export function makeFairRound(total = DEFAULT_TOTAL, tries = 9, rand = Math.random) {
  const cands = Array.from({ length: tries }, () => { const r = makeRound(total, rand); return { ...r, score: estimateRound(r.start, r.order) } })
  cands.sort((a, b) => a.score - b.score)
  const { start, order } = cands[Math.floor(cands.length / 2)]
  return { start, order }
}
