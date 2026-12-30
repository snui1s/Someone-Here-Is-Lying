# Someone Here Is Lying _(find_the_wolf_among_ai)_

![The game screen: a group chat as the votes are announced](docs/assets/banner.png)

[![CI](https://github.com/snui1s/find_the_wolf_among_ai/actions/workflows/ci.yml/badge.svg?event=pull_request)](https://github.com/snui1s/find_the_wolf_among_ai/actions/workflows/ci.yml)
[![standard-readme compliant](https://img.shields.io/badge/readme%20style-standard-brightgreen.svg?style=flat-square)](https://github.com/RichardLitt/standard-readme)

8–10 characters play werewolf in a group chat, and someone is lying. Watch, then guess every role.

You are the judge: follow who says what, spot what does not add up, and send your answer once. The characters think with hand-written rules, not AI, and everything runs in the browser with no server.

The game and the documents in `docs/` are in Thai. It started out as a hunt for the wolf, which is where the repository name comes from, but you have to name every role.

The package name in `package.json` is `someone-here-is-lying`, after the game rather than the repository.

## Table of Contents

- [Background](#background)
- [Install](#install)
- [Usage](#usage)
- [Changing the characters](#changing-the-characters)
- [Project structure](#project-structure)
- [Maintainers](#maintainers)
- [Contributing](#contributing)
- [License](#license)

## Background

Watching a game of werewolf should feel like watching two clever sides read each other's minds. So the characters lie, set traps, remember earlier days and make mistakes, while you see only what everyone in the group can see.

### Levels

| Level | Players | Roles |
|---|---|---|
| Easy (ง่าย) | 8 | 1 wolf, 1 seer, 1 jester, 5 villagers |
| Normal (ปกติ) | 10 | 2 wolves, 1 seer, 1 bodyguard, 1 jester, 5 villagers |
| Hard (โหด) | 10 | 1 wolf, 1 wolf cub, 1 seer, 1 bodyguard, 1 jester, 5 villagers |

You name everyone who is not a villager, and whoever is left counts as one. A full answer is worth 100 points, with the harder roles worth more, and taking the wolf for the cub still earns half. Only a full answer solves the case.

On hard, the characters are smarter, set traps for each other more often, and leave fewer decisive clues.

### See Also

These are in Thai.

- [Rules, and how games are selected](docs/rules-decisions.md)
- [Battles of wits: every trap, what was tried and dropped, and what comes next](docs/mind-games.md)
- [Sample games with their answers](docs/samples)

## Install

You need [Node.js](https://nodejs.org) 24.

```sh
npm ci
```

## Usage

```sh
npm run dev
```

Open the link shown in the terminal, pick a level and start.

The same game code on the same level always gives the same game, so you can send a code to a friend and compete. If a code change alters how the characters behave, old game codes give new games.

### CLI

```sh
npm run build        # check types, then build the site into dist/
npm run test:quick   # the quick tests, about 2 minutes, the same set CI runs
npm test             # every test, about 13 minutes, or 5 when the games it played last time still hold
npm run report       # simulate 1,000 games per level: win rates and selection rate
npm run fit          # refit the solver's weights

# Print a whole game with the real roles and private thoughts. Levels: easy, normal, hard
node scripts/print-game.ts demo hard --thoughts --curated
```

## Changing the characters

The solver learns from simulated games. Whenever you change how the characters behave:

1. Run `npm run fit`.
2. Run `npm run report`. Check that no side wins too often and that at least 5% of games pass selection.
3. Rebuild the samples in `docs/samples/` with `scripts/print-game.ts`.
4. If games in progress would no longer match, change `KEY` in `src/app/saved.ts`.
5. Run `npm test`.

## Project structure

| Folder | What it does |
|---|---|
| `src/engine` | Rules, RNG and `PlayerView` |
| `src/brain` | Personality, suspicion, traps and decisions |
| `src/speech` | Turns what a character means to say into text. Shared lines are in `phrases.ts`, personal lines in `signatures.ts`, tones of voice in `voices.ts` |
| `src/solver` | Scores every possible set of roles from what everyone can see |
| `src/sim` | Plays games to the end and keeps only those with enough clues to solve |
| `src/app` | The website |

### Rules that must hold

- A character's brain sees only its own `PlayerView`, never anyone else's role.
- The code that writes dialogue knows neither the real roles nor private thoughts.
- Before the answer is sent, real roles and private thoughts must not appear on the page, in the DOM or in the console. The secrets stay in the closure of `Session`.
- All randomness goes through the seeded RNG.

## Maintainers

[@snui1s](https://github.com/snui1s)

## Contributing

Have a question, or found a strange game? Open an [issue](https://github.com/snui1s/find_the_wolf_among_ai/issues) with the game code and the level. PRs are accepted.

Before you open a PR:

- Make sure `npm test` passes, because CI only checks types, the build and the quick tests.
- If you changed how the characters behave, follow every step in [Changing the characters](#changing-the-characters).
- If you edit the README, keep it in line with [standard-readme](https://github.com/RichardLitt/standard-readme).

## License

UNLICENSED © [snui1s](https://github.com/snui1s)
