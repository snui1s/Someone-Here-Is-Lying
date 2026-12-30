/** Without movement, night simply falls, and nothing is played. */
export const canMove = () => typeof Element.prototype.animate === 'function' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** The drawing is worth its size only once a game is on. */
export const loadScenes = () => import('./scenes.js')
