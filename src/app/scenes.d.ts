import type { Scene } from './scene.ts'

export interface Play {
  /** One of its kind was shown earlier in the game, so this one starts later. */
  readonly again: boolean
  /** 1 is as drawn, 2 is twice as fast. */
  readonly rate: number
  /** Nothing below can be seen now. */
  readonly onCovered: () => void
  readonly onEnd: () => void
}

export interface Painted {
  readonly width: number
  readonly height: number
  readonly isReady: boolean
  play(host: HTMLElement, how: Play): void
  /** Ends the playing and takes the scene off the page. */
  stop(): void
  /** Gives the memory of all its pictures back. The scene cannot be played after this. */
  release(): void
}

export function paint(scene: Scene, width: number, height: number): Painted
