/** The last step that app.css knows, which is also how an unsolved game is left. */
export const WHOLE_CURSE = 6

/** How far the chat has rotted: one step for everybody who has left the game. Undefined while it is clean. */
export const curseOf = (gone: number): number | undefined => Math.min(gone, WHOLE_CURSE) || undefined
