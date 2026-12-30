import { describe, expect, it } from 'vitest'
import { playGame } from '../sim/play.ts'
import { feelingOf, strongest, tiesOf } from './ties.ts'
import { crossings, hidesFace, hidesName, layThreads, runsBeside, seatOf, type Thread } from './threads.ts'

/** The web as it stands after each day's talk in some real games. */
const webs = Array.from({ length: 12 }, (_, i) => playGame(`web${i}`, i % 2 ? 'hard' : 'normal')).flatMap(({ state }) =>
  state.events.flatMap((event, at) => {
    if (event.type !== 'vote' && event.type !== 'dawn') return []
    const past = state.events.slice(0, at)
    const gone = new Set(past.flatMap((e) => (e.type === 'dawn' && e.died !== null ? [e.died] : e.type === 'vote' && e.eliminated !== null ? [e.eliminated] : e.type === 'drag' ? [e.victim] : [])))
    const living = state.players.map((p) => p.id).filter((id) => !gone.has(id))
    const threads = strongest(tiesOf(past), living).map((tie): Thread => ({ from: tie.from, to: tie.to, strength: feelingOf(tie)!.strength }))
    return [{ seats: state.players.map(({ id }) => seatOf(id, state.players.length)), friends: state.friends, threads }]
  }),
)

describe('threads of the web', () => {
  const laid = webs.map((web) => ({ ...web, ...layThreads(web.seats, web.friends, web.threads), ends: [...web.friends.map(([from, to]) => ({ from, to })), ...web.threads] }))
  const curves = laid.flatMap(({ seats, ends, strands, threads }) => [...strands, ...threads].map((curve, i) => ({ curve, seats, ...ends[i]! })))

  it('never runs across a face it has nothing to do with', () => {
    expect(curves.length).toBeGreaterThan(300)
    expect(curves.filter(({ curve, seats, from, to }) => seats.some((seat, id) => id !== from && id !== to && hidesFace(curve, seat)))).toEqual([])
  })

  it('keeps off the names', () => {
    expect(curves.filter(({ curve, seats }) => seats.some((seat) => hidesName(curve, seat))).length / curves.length).toBeLessThan(0.02)
  })

  it('seldom puts one line on top of another', () => {
    let [pairs, close] = [0, 0]
    for (const { seats, ends, strands, threads } of laid) {
      const all = [...strands, ...threads]
      for (let i = 0; i < all.length; i++) for (let j = 0; j < i; j++) {
        const shared = [ends[i]!.from, ends[i]!.to].filter((id) => id === ends[j]!.from || id === ends[j]!.to).map((id) => seats[id]!)
        pairs++
        // Crossing takes a point or two. More than that is running along.
        if (runsBeside(all[i]!, all[j]!, shared) > 3) close++
      }
    }
    expect(close / pairs).toBeLessThan(0.01)
  })

  it('comes out the same every time', () => {
    const { seats, friends, threads } = webs.at(-1)!
    expect(layThreads(seats, friends, threads)).toEqual(layThreads(seats, friends, threads))
  })

  it('tells a clean crossing from none', () => {
    const seats = Array.from({ length: 10 }, (_, id) => seatOf(id, 10))
    const { threads } = layThreads(seats, [], [{ from: 0, to: 5, strength: 1 }, { from: 2, to: 7, strength: 1 }, { from: 0, to: 1, strength: 1 }])
    expect([crossings(threads[0]!, threads[1]!), crossings(threads[1]!, threads[2]!)]).toEqual([1, 0])
  })
})
