export type Point = readonly [x: number, y: number]
export type Strength = 1 | 2 | 3

export interface Thread {
  readonly from: number
  readonly to: number
  readonly strength: Strength
}

/** A curve from one face to another, in the units of the board. */
export interface Curve {
  readonly start: Point
  /** Where the lines it leaves and arrives along would meet. */
  readonly bend: Point
  readonly end: Point
  /** Points along the way, for telling what it runs into. */
  readonly points: readonly Point[]
}

export const SIZE = 360
const MIDDLE = SIZE / 2
const REACH = 138
/** The faces as they are on a small screen, where they take up the most of the board. */
export const FACE_SIZE = 21
/** A thread begins at the edge of one face and stops short of the other, so its head is never lost against either. */
export const EDGE = { from: 21, to: 24 } as const
/** The head grows with the line behind it, or a thick line would swallow it. */
export const HEAD = { 1: { long: 10, wide: 9 }, 2: { long: 13, wide: 12 }, 3: { long: 16, wide: 16 } } as const
/** The room a name takes: half its width, and where it begins and ends from the middle of the face. */
const NAME = { half: 27, near: 20, far: 41 } as const

/** How far a thread may swing towards the middle of the board, or a little the other way. */
const SWINGS = [0, 14, 28, 42, 56, 70, 86, 104, 124, -14, -28] as const
/** A gentle curve looks best where nothing is in the way. */
const EASY = 20
const STEPS = 14
/** Everything finds its place, then looks again now that the others have theirs. */
const ROUNDS = 3
/** What each kind of trouble weighs. Hiding a face or a name is the worst, a clean crossing the least. */
const COST = { face: 2000, name: 400, edge: 400, beside: 16, crossing: 14, head: 45, ends: 90, swing: 0.16 } as const
/** Lines closer than this look like one. */
const BESIDE = 8
/** Around a face its lines come together, so only the angle between them counts there. */
const NEAR = 42
/** Lines at one face keep at least this far apart, as an angle, and more where there is a head to see. */
const APART = { head: 0.52, line: 0.3 } as const

const away = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1])
const along = (a: Point, b: Point, far: number): Point => {
  const whole = away(a, b) || 1
  return [a[0] + ((b[0] - a[0]) * far) / whole, a[1] + ((b[1] - a[1]) * far) / whole]
}
const angleOf = (a: Point, b: Point) => Math.atan2(b[1] - a[1], b[0] - a[0])
const between = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))

export const seatOf = (id: number, count: number): Point => {
  const angle = (id / count) * 2 * Math.PI - Math.PI / 2
  return [MIDDLE + Math.cos(angle) * REACH, MIDDLE + Math.sin(angle) * REACH]
}
/** Which side of a face the name is on: away from the middle, where the threads run. */
export const isAbove = ([, y]: Point) => y < MIDDLE

export const hidesFace = ({ points }: Curve, seat: Point) => points.some((p) => away(p, seat) < FACE_SIZE + 3)
export const hidesName = ({ points }: Curve, seat: Point) =>
  points.some(([x, y]) => {
    const out = isAbove(seat) ? seat[1] - y : y - seat[1]
    return Math.abs(x - seat[0]) < NAME.half && out > NAME.near && out < NAME.far
  })

function curve(a: Point, b: Point, swing: number, stop: number): Curve {
  const half: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const whole = away(a, b)
  const side: Point = [-(b[1] - a[1]) / whole, (b[0] - a[0]) / whole]
  const inward = side[0] * (MIDDLE - half[0]) + side[1] * (MIDDLE - half[1]) < -0.01 ? -1 : 1
  const bend: Point = [half[0] + side[0] * swing * inward, half[1] + side[1] * swing * inward]
  const [start, end] = [along(a, bend, EDGE.from), along(b, bend, stop)]
  const points = Array.from({ length: STEPS + 1 }, (_, i): Point => {
    const t = i / STEPS
    const [p, q, r] = [(1 - t) ** 2, 2 * t * (1 - t), t ** 2]
    return [p * start[0] + q * bend[0] + r * end[0], p * start[1] + q * bend[1] + r * end[1]]
  })
  return { start, bend, end, points }
}

interface Line {
  readonly from: number
  readonly to: number
  /** Null for a friendship, which points at nobody. */
  readonly strength: Strength | null
}
interface Laid extends Line {
  readonly curve: Curve
}

const turn = (a: Point, b: Point, c: Point) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
const cross = (a: Point, b: Point, c: Point, d: Point) => turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0

export function crossings(one: Curve, other: Curve): number {
  let count = 0
  for (let i = 1; i < one.points.length; i++) for (let j = 1; j < other.points.length; j++) if (cross(one.points[i - 1]!, one.points[i]!, other.points[j - 1]!, other.points[j]!)) count++
  return count
}
/** How much of one curve runs right beside another, leaving out the faces they share. */
export function runsBeside(one: Curve, other: Curve, shared: readonly Point[]): number {
  return one.points.filter((p) => shared.every((seat) => away(p, seat) > NEAR) && other.points.some((q) => away(p, q) < BESIDE)).length
}

/** What it is like at a face: the angle of a line there, and whether a head is in the way. */
const endsAt = ({ from, to, strength, curve: { bend } }: Laid, id: number, seats: readonly Point[]) =>
  id === from || id === to ? { angle: angleOf(seats[id]!, bend), isHead: strength !== null && id === to } : null

/** Stops counting at `limit`, since a way that is worse than the best so far is of no use. */
function trouble(line: Laid, others: readonly Laid[], seats: readonly Point[], swing: number, limit: number): number {
  const { from, to, curve: mine } = line
  let cost = Math.abs(swing - (line.strength === null ? 0 : EASY)) * COST.swing
  seats.forEach((seat, id) => {
    if (id !== from && id !== to && hidesFace(mine, seat)) cost += COST.face
    if (hidesName(mine, seat)) cost += COST.name
  })
  if (mine.points.some(([x, y]) => Math.min(x, y) < 4 || Math.max(x, y) > SIZE - 4)) cost += COST.edge
  for (const other of others) {
    if (cost >= limit) return cost
    const met = [from, to].filter((id) => id === other.from || id === other.to)
    cost += runsBeside(mine, other.curve, met.map((id) => seats[id]!)) * COST.beside
    cost += crossings(mine, other.curve) * COST.crossing
    // A line through a head hides whom it points at.
    if (other.strength !== null && mine.points.some((p) => away(p, other.curve.end) < 11)) cost += COST.head
    if (line.strength !== null && other.curve.points.some((p) => away(p, mine.end) < 11)) cost += COST.head
    for (const id of met) {
      const [here, there] = [endsAt(line, id, seats)!, endsAt(other, id, seats)!]
      const room = here.isHead || there.isHead ? APART.head : APART.line
      cost += Math.max(0, 1 - between(here.angle, there.angle) / room) * COST.ends
    }
  }
  return cost
}

/** Finds each line a way round the faces, the names and the other lines, with the first ones choosing first. */
export function layThreads(seats: readonly Point[], friends: readonly (readonly [number, number])[], threads: readonly Thread[]): { readonly strands: readonly Curve[]; readonly threads: readonly Curve[] } {
  const lines: readonly Line[] = [...friends.map(([from, to]) => ({ from, to, strength: null })), ...threads]
  const ways = lines.map(({ from, to, strength }) => SWINGS.map((swing) => ({ swing, curve: curve(seats[from]!, seats[to]!, swing, strength === null ? EDGE.from : EDGE.to + HEAD[strength].long) })))
  const laid: Laid[] = []
  for (let round = 0; round < ROUNDS; round++) {
    lines.forEach((line, i) => {
      const others = laid.filter((_, j) => j !== i)
      let best = Infinity
      for (const { swing, curve } of ways[i]!) {
        const one = { ...line, curve }
        const cost = trouble(one, others, seats, swing, best)
        if (cost < best) [best, laid[i]] = [cost, one]
      }
    })
  }
  const curves = laid.map((one) => one.curve)
  return { strands: curves.slice(0, friends.length), threads: curves.slice(friends.length) }
}
