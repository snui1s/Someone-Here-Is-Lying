import { useEffect, useRef, useState } from 'react'
import type { Difficulty } from '../engine/types.ts'
import { Reveal } from './Reveal.tsx'
import { clearGame, loadGame, type SavedGame } from './saved.ts'
import { openCase, type Reveal as RevealData, type Session } from './session.ts'
import { wake } from './sound.ts'
import { Start } from './Start.tsx'
import { Watch } from './Watch.tsx'

type Screen =
  | { readonly at: 'start'; readonly searching: boolean; readonly failedAfter: number | null }
  | { readonly at: 'watch'; readonly session: Session; readonly saved: SavedGame | null }
  | { readonly at: 'reveal'; readonly session: Session; readonly reveal: RevealData }

/** Seeds only name a game. Everything inside the game comes from the seeded generator. */
function randomSeed(): string {
  const [n] = crypto.getRandomValues(new Uint32Array(1))
  return n!.toString(36)
}

const START: Screen = { at: 'start', searching: false, failedAfter: null }

function resume(): Screen {
  const saved = loadGame()
  if (!saved) return START
  const result = openCase(saved.seed, saved.difficulty)
  return result.found ? { at: 'watch', session: result.session, saved } : START
}

export function App() {
  const [screen, setScreen] = useState<Screen>(resume)
  const [difficulty, setDifficulty] = useState<Difficulty>(screen.at === 'watch' ? screen.session.difficulty : 'normal')

  // The button that changed the screen is gone, so keyboard and screen reader users continue from the new heading.
  const heading = useRef<HTMLHeadingElement>(null)
  const lastScreen = useRef(screen.at)
  useEffect(() => {
    if (lastScreen.current === screen.at) return
    lastScreen.current = screen.at
    heading.current?.focus({ preventScroll: true })
  }, [screen.at])

  const restart = () => {
    clearGame()
    setScreen(START)
  }

  const open = (typedSeed: string) => {
    wake()
    setScreen({ at: 'start', searching: true, failedAfter: null })
    // Searching blocks the page, so let the pending state paint first.
    setTimeout(() => {
      const result = openCase(typedSeed.trim() || randomSeed(), difficulty)
      setScreen(
        result.found
          ? { at: 'watch', session: result.session, saved: null }
          : { at: 'start', searching: false, failedAfter: result.attempts },
      )
      window.scrollTo(0, 0)
    }, 50)
  }

  switch (screen.at) {
    case 'start':
      return (
        <Start
          headingRef={heading}
          difficulty={difficulty}
          onDifficulty={setDifficulty}
          searching={screen.searching}
          failedAfter={screen.failedAfter}
          onStart={open}
        />
      )
    case 'watch':
      return (
        <Watch
          headingRef={heading}
          session={screen.session}
          saved={screen.saved}
          onLeave={restart}
          onSubmit={(guess) => {
            clearGame()
            setScreen({ at: 'reveal', session: screen.session, reveal: screen.session.submit(guess) })
            window.scrollTo(0, 0)
          }}
        />
      )
    case 'reveal':
      return <Reveal headingRef={heading} session={screen.session} reveal={screen.reveal} onRestart={restart} />
  }
}
