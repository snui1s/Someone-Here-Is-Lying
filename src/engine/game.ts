import { createRng, shuffle, type Rng } from './rng.ts'
import type {
  Difficulty,
  FriendPair,
  GameState,
  Mode,
  NightActions,
  Player,
  PlayerId,
  PlayerView,
  PublicEvent,
  PublicGame,
  Role,
  Round,
  SpeechIntent,
  Vote,
  Winner,
} from './types.ts'

export const NAMES = ['ต้นกล้า', 'มะลิ', 'แบงค์', 'พลอย', 'กวิน', 'ฟ้าใส', 'อาร์ม', 'น้ำหวาน', 'ตะวัน', 'สมศรี'] as const

const villagers = (n: number) => Array<Role>(n).fill('villager')
export const ROLE_SETS: Record<Mode, readonly Role[]> = {
  normal: ['wolf', 'wolf', 'seer', 'bodyguard', 'jester', ...villagers(5)],
  hard: ['wolf', 'cub', 'seer', 'bodyguard', 'jester', ...villagers(5)],
  easy: ['wolf', 'seer', 'jester', ...villagers(5)],
}

export function createGame(seed: string, difficulty: Difficulty): GameState {
  return createGameWithRoles(difficulty, shuffle(createRng(seed, 'roles'), ROLE_SETS[difficulty]), drawFriends(seed, difficulty))
}

const FRIEND_PAIRS: Record<Mode, number> = { easy: 2, normal: 3, hard: 3 }

/** Drawn from its own stream, so friendship can never hint at a role. Some people know nobody. */
function drawFriends(seed: string, mode: Mode): FriendPair[] {
  const seats = shuffle(createRng(seed, 'friends'), ROLE_SETS[mode].map((_, id) => id))
  return Array.from({ length: FRIEND_PAIRS[mode] }, (_, i) => [seats[i * 2]!, seats[i * 2 + 1]!])
}

/** The one somebody came with. Undefined for those who came alone. */
export const friendIn = (friends: readonly FriendPair[], id: PlayerId | null): PlayerId | undefined =>
  friends.find((pair) => pair.some((one) => one === id))?.find((one) => one !== id)

export function createGameWithRoles(mode: Mode, roles: readonly Role[], friends: readonly FriendPair[] = []): GameState {
  return {
    mode,
    players: roles.map((role, id) => ({ id, name: NAMES[id]!, role, alive: true })),
    friends: deepFreeze(friends),
    day: 0,
    phase: 'intro',
    events: [],
    seerResults: [],
    lastGuard: null,
    guardSave: null,
    lastAttack: null,
    winner: null,
  }
}

export const isWolf = (role: Role) => role === 'wolf' || role === 'cub'
const living = (players: readonly Player[]) => players.filter((p) => p.alive)
const livingRole = (s: GameState, role: Role) => living(s.players).find((p) => p.role === role)
const kill = (players: readonly Player[], id: PlayerId) =>
  players.map((p) => (p.id === id ? { ...p, alive: false } : p))

function requirePhase(s: GameState, phase: GameState['phase']): void {
  if (s.phase !== phase) throw new Error(`expected phase ${phase}, got ${s.phase}`)
}

function requireLiving(s: GameState, id: PlayerId): Player {
  const player = s.players[id]
  if (!player?.alive) throw new Error(`player ${id} is not alive`)
  return player
}

/** Who carries out the pack's kill. A grown wolf does while there is one. */
const packLeader = (s: GameState) => livingRole(s, 'wolf') ?? livingRole(s, 'cub')
/** Every living wolf, the leader first. */
export const livingPack = (s: GameState): PlayerId[] => {
  const leader = packLeader(s)?.id
  return living(s.players).flatMap((p) => (isWolf(p.role) ? [p.id] : [])).sort((a, b) => Number(b === leader) - Number(a === leader))
}

/** A role that is alive must act, a dead or absent one must not. */
function actionOf(s: GameState, actor: Player | undefined, what: string, target: PlayerId | undefined) {
  if (!actor) {
    if (target !== undefined) throw new Error(`nobody is left to ${what}`)
    return null
  }
  if (target === undefined) throw new Error(`${actor.role} must choose a target`)
  requireLiving(s, target)
  return { actor, target }
}

const wolvesAmong = (players: readonly Player[]) => living(players).filter((p) => isWolf(p.role)).length
/** The village can no longer outvote the pack. */
const wolvesHold = (players: readonly Player[]) => wolvesAmong(players) > 0 && wolvesAmong(players) * 2 >= living(players).length

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value)
    Object.values(value).forEach(deepFreeze)
  }
  return value
}

/** Events never change once written, so every view can share them safely without copying each one. */
const logged = (s: GameState, event: PublicEvent): readonly PublicEvent[] => [...s.events, deepFreeze(structuredClone(event))]

function finish(s: GameState, winner: Winner): GameState {
  return { ...s, phase: 'over', winner, events: logged(s, { type: 'gameOver', day: s.day }) }
}

export function resolveNight(s: GameState, actions: NightActions): GameState {
  requirePhase(s, 'night')
  const attack = actionOf(s, packLeader(s), 'kill', actions.kill)
  const guard = actionOf(s, livingRole(s, 'bodyguard'), 'guard', actions.guard)
  const inspect = actionOf(s, livingRole(s, 'seer'), 'inspect', actions.inspect)
  if (!attack) throw new Error('the game has no living wolf')
  if (isWolf(s.players[attack.target]!.role)) throw new Error('wolves cannot kill each other')
  if (inspect && inspect.target === inspect.actor.id) throw new Error('seer cannot inspect themself')
  if (guard && guard.target === s.lastGuard) throw new Error('cannot guard the same player twice in a row')

  let died: PlayerId | null = attack.target
  let guardSave = s.guardSave
  if (guard && guard.target === attack.target) {
    if (guardSave) died = guard.actor.id
    else {
      died = null
      guardSave = { day: s.day, target: attack.target }
    }
  }
  const players = died === null ? s.players : kill(s.players, died)

  const seerResults =
    inspect && inspect.actor.id !== died
      ? [...s.seerResults, { day: s.day, target: inspect.target, isWolf: isWolf(s.players[inspect.target]!.role) }]
      : s.seerResults

  const next: GameState = {
    ...s,
    players,
    seerResults,
    guardSave,
    lastGuard: guard ? guard.target : null,
    lastAttack: attack.target,
    phase: 'discussion',
    events: logged(s, { type: 'dawn', day: s.day, died }),
  }
  return wolvesHold(players) ? finish(next, 'wolf') : next
}

export function speakingOrder(s: GameState, rng: Rng): PlayerId[] {
  return shuffle(rng, living(s.players).map((p) => p.id))
}

/** The first night falls once everyone has met. */
export function endIntro(s: GameState): GameState {
  requirePhase(s, 'intro')
  return { ...s, phase: 'night', day: 1 }
}

export function say(s: GameState, speaker: PlayerId, round: Round, intent: SpeechIntent): GameState {
  if (s.phase === 'night' || s.phase === 'drag' || s.phase === 'over') throw new Error(`expected a phase for talking, got ${s.phase}`)
  requireLiving(s, speaker)
  if (intent.type === 'vote') {
    requirePhase(s, 'vote')
    requireLiving(s, intent.target)
    if (intent.target === speaker) throw new Error('cannot vote for yourself')
    const earlier = declaredVotes(s).filter((v) => v.voter === speaker)
    if (earlier.length > 1) throw new Error('a vote can change only once')
    if ((earlier[0]?.target ?? null) !== intent.from) throw new Error('a change must name the earlier vote')
    if (intent.from === intent.target) throw new Error('a change must name someone else')
  }
  return { ...s, events: logged(s, { type: 'speech', day: s.day, round, speaker, intent }) }
}

/** Today's votes in the order they were declared, changes included. */
function declaredVotes(s: GameState): Vote[] {
  return s.events.flatMap((e) =>
    e.type === 'speech' && e.day === s.day && e.intent.type === 'vote' ? [{ voter: e.speaker, target: e.intent.target }] : [],
  )
}

export function endDiscussion(s: GameState): GameState {
  requirePhase(s, 'discussion')
  return { ...s, phase: 'vote' }
}

export function resolveVote(s: GameState, votes: readonly Vote[]): GameState {
  requirePhase(s, 'vote')
  const voters = new Set(votes.map((v) => v.voter))
  if (votes.length !== living(s.players).length || voters.size !== votes.length) {
    throw new Error('every living player votes exactly once')
  }
  const declared = new Map(declaredVotes(s).map((v) => [v.voter, v.target]))
  if (votes.some((v) => declared.has(v.voter) && declared.get(v.voter) !== v.target)) {
    throw new Error('a counted vote differs from the declared one')
  }
  const tally = new Map<PlayerId, number>()
  for (const { voter, target } of votes) {
    requireLiving(s, voter)
    requireLiving(s, target)
    if (voter === target) throw new Error('cannot vote for yourself')
    tally.set(target, (tally.get(target) ?? 0) + 1)
  }
  const top = Math.max(...tally.values())
  const leaders = [...tally].filter(([, n]) => n === top).map(([id]) => id)
  const eliminated = leaders.length === 1 ? leaders[0]! : null
  const players = eliminated === null ? s.players : kill(s.players, eliminated)
  const role = eliminated === null ? null : s.players[eliminated]!.role
  const next: GameState = {
    ...s,
    players,
    events: logged(s, { type: 'vote', day: s.day, votes: [...votes], eliminated, wolf: role === null ? null : isWolf(role) }),
  }
  return role === 'cub' ? { ...next, phase: 'drag' } : afterVote(next, role)
}

/** The cub's last act. The guard only watches at night, so nothing stops it. */
export function resolveDrag(s: GameState, victim: PlayerId): GameState {
  requirePhase(s, 'drag')
  if (isWolf(requireLiving(s, victim).role)) throw new Error('the cub cannot take a wolf')
  const by = s.players.find((p) => p.role === 'cub')!.id
  return afterVote({ ...s, players: kill(s.players, victim), events: logged(s, { type: 'drag', day: s.day, by, victim }) }, null)
}

function afterVote(s: GameState, votedOut: Role | null): GameState {
  if (wolvesAmong(s.players) === 0) return finish(s, 'village')
  // The wolves' condition outranks the jester's when both are met.
  if (wolvesHold(s.players)) return finish(s, 'wolf')
  if (votedOut === 'jester') return finish(s, 'jester')
  return { ...s, phase: 'night', day: s.day + 1 }
}

export function publicGame(s: GameState): PublicGame {
  return {
    mode: s.mode,
    players: s.players.map(({ id, name, alive }) => ({ id, name, alive })),
    friends: s.friends,
    events: [...s.events],
  }
}

/** Built by listing what a brain may know, never by deleting from the full state. */
export function playerView(s: GameState, id: PlayerId): PlayerView {
  const self = s.players[id]
  if (!self) throw new Error(`unknown player ${id}`)
  return {
    ...publicGame(s),
    self: id,
    role: self.role,
    day: s.day,
    phase: s.phase,
    ...(isWolf(self.role) && { pack: s.players.filter((p) => p.id !== id && isWolf(p.role)).map((p) => p.id), lastAttack: s.lastAttack }),
    ...(self.role === 'seer' && { seerResults: structuredClone(s.seerResults) }),
    ...(self.role === 'bodyguard' && { bodyguard: structuredClone({ lastGuard: s.lastGuard, save: s.guardSave }) }),
  }
}
