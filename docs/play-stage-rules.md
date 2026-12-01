# Play screen: how the centre stage works

The play screen is a game board, not a web page. These rules hold for every screen a
player sees during a game. They came from Michael's review on 2026-11-29.

## 1. One owner of the centre at a time

The centre of the screen (the stage) shows one thing. Nothing is drawn on top of it.

- A moment that takes the whole centre (the starting-spirits show, the destination reveal,
  the dive into the realm, a Navigation Power choice) is listed in `STAGE_MOMENTS`
  in `src/lib/components/play2d/stage/stagePriority.ts`. The board asks `stageMoment()` which one
  owns the centre; the others wait. A new moment is added to that list, never given its own
  `position: fixed` layer or `z-index`.
- A screen inside the stage is one branch of the stage in `MainStage.svelte`. When two of
  them can be owed at once, the order is a function in `stagePriority.ts` with a test.
- A screen that is leaving may play an exit of its own, but it does not hold its place while
  it does: `MainStage.svelte` takes everything but the newest screen out of the layout at
  once and fades it, so the new screen starts in its final place. Each screen therefore has
  exactly one root element. Do not give a screen two roots.
- Panels the player opens (chat, settings, the icon guide, the bag) are not moments: they
  may float, and the player closes them.

## 2. A choice is shown in the stage, never in a box over the screen

Every game choice (a Power, a reward, a payment, a trade) is drawn in the stage, the way
picking a drawn spirit and drawing a monster are. No modal dialogs, no dimmed full-screen
layer. Example: `NavigationPowerStage.svelte`.

## 3. No screen for a choice that does not exist

If the rules leave nothing to choose, the game gives the result and shows it; it does not
ask the player to confirm. Example: a monster kill gives every reward on its card, so the
board claims them at once and `MonsterRewards.svelte` shows what was gained on the fight
screen. A step is only shown when it changes what the player gets.

The Benefits step follows the same rule. A claim with a Cursed Spirit line in it asks
something, so its page is shown (`AwakenRewardClaim.svelte`). A claim of fixed gains only
(a King's point) is sent by the board at once, and what it gave takes the stage's title
line for a few seconds (`notice` on `MainStage`). If that claim does not go through, the
claim page comes back with its button.

Nothing is floated over the lower centre of the board for a seated player: the pass button
is there. A short message for a seated player goes in the stage's title line or along the
top edge under the round bar (`SeatTakeback.svelte` does the second).

## 4. One tap per real choice

When there is a choice, the options are side by side and one tap takes one. No "flip this
token" controls, no option that opens a second picker, no confirm button after a single
pick. A confirm button is for a claim made of several picks (`AwakenRewardClaim.svelte`)
or a payment (`stage/frame/CommitBar.svelte`).

## 5. Inline, not cards

Things in the stage are drawn as the game objects themselves (a spirit hex, a monster
card, a rune, a die) or as plain lines of icons and words. Do not wrap choices or results
in bordered panels with headers. A bordered card in the stage needs a reason.

## 6. Motion

The game has to be moving the instant something happens. Motion that starts slowly, runs
long, or waits on a clock reads as lag even at a perfect frame rate.

- **One set of speeds and curves**, defined once in `src/routes/layout.css`. A component
  picks one by what the thing is doing and does not invent its own numbers:

  | Variable | Time | For |
  | --- | --- | --- |
  | `--m-press` | 90 ms | a control answering a finger |
  | `--m-quick` | 140 ms | a colour or small state change |
  | `--m-move` | 220 ms | something entering, leaving, or moving a short way |
  | `--m-scene` | 300 ms | the centre stage changing |
  | `--m-show` | 520 ms | a set piece worth watching (a summon, the dive into a realm) |

  Curves: `--ease-out` for entrances and moves, `--ease-pop` for something landing,
  `--ease-in` for exits only. Never the browser's default `ease` or `ease-in-out` for a
  one-off animation: both start slowly.
- **Animate `transform` and `opacity` only.** Not `filter`, `box-shadow`, `width`, a
  gradient or a CSS variable: those redraw the screen on every frame. A glow that is set
  once and not animated is fine.
- **A tap shows its result at once.** Every control dips while pressed (a global rule; a
  component does nothing for it). A move whose result is obvious is shown before the server
  answers (`applyOptimistic`); the store keeps that guess on screen until the answer comes
  and background refreshes cannot undo it (`playStore.svelte.ts`).
- **Nothing waits on a fixed clock.** A show closes when its last piece has landed plus a
  moment to read it, and a tap always skips it. No `setTimeout` that only makes the player
  wait.
- Every animation has a `prefers-reduced-motion` fallback (one global rule covers it).

## 7. Touch

The game is a touch surface, not a web page. A finger only taps, presses or swipes game
things; it never selects text, opens a browser menu, drags a picture, zooms or scrolls the
page. This is set once for every `/play` screen, and components do not repeat it:

- `src/routes/layout.css`, under `html.immersive-play`: no text selection, no long-press
  callout, no tap flash, no picture drag, no rubber-band scroll, no double-tap zoom.
- `src/lib/play/touchSurface.ts` (installed by `src/routes/play/+layout.svelte`): the
  long-press menu, dragging a picture out, pinch zoom.
- `src/lib/build/hoverGuard.ts` (a build step in `vite.config.ts`): a `:hover` rule works
  with a mouse and becomes the pressed look on touch, so it never sticks after a tap.

What a component author does:

- Write a plain `:hover` rule. Do not wrap it in `@media (hover: hover)` yourself unless
  the look must not show under a finger at all.
- Never put information behind hover only. A finger has no hover: show it on tap.
- A text field works as usual. Text the player is meant to copy gets `data-selectable`.
- A list that scrolls sets `overflow-y: auto` and `touch-action: pan-y`, and carries the
  attribute `data-scrolls`. Without the attribute a finger cannot scroll it during a game
  (`installScrollLock` in `src/lib/play/touchSurface.ts`).
- A gesture of your own (swipe, hold) uses pointer events and sets `touch-action` on its
  own element. Do not add `touchstart` or `contextmenu` listeners to the document.
- A tap target is at least 44 px in both directions.
- Do not write `user-select: none`, `-webkit-tap-highlight-color`, `-webkit-touch-callout`,
  `-webkit-user-drag` or `touch-action: manipulation` in a component: the page already has
  them. `touch-action: none` or `pan-y` on a board or a list is the component's own and stays.

## 8. One look for controls

A component does not style its own action button. The shared classes are in
`src/lib/components/play2d/controls.css`:

| Class | For |
| --- | --- |
| `game-btn` | the main action of a moment: Confirm, Continue, Pass turn |
| `game-btn ghost` | the other way out: Cancel, Back, Skip |
| `game-btn amber` | a main action that is urgent or a reward |
| `game-close` | the square "x" that closes a panel |
| `game-pill` | one of several options side by side; `on` or `aria-pressed="true"` marks the chosen one |
| `game-eyebrow` | the small spaced heading over a title or a group; add `small`, and `amber`, `magenta` or `quiet` for its colour |

The component adds only what is special about the control's place (where it sits, an
entrance animation, a glow). Size, shape, type, colours, the disabled look, the hover look
and the press dip all come from the shared class. A pill or a heading that must take the
colour of its place sets `--pill` or `--eyebrow` and nothing else.

## Where the files are

Everything a player sees during a game is under `src/lib/components/play2d/`:

| Folder | What is in it |
| --- | --- |
| `board/` | The frame of the game screen: `GameBoard2D` (the whole screen: what is sent to the server, who owns the centre, the walk into a realm), `BoardFrame` (the three columns), `BoardTopBar` and `PhaseRail` (round, phase, controls and menu), `MainStage` (the centre: it picks what owns the stage and draws the title line), `PassTurn`, `RealmEnter`, the realm map. |
| `stage/` | Each thing that can own the centre: a fight, the Abyss, a Power choice, the destination reveal, rewards, the awakening offers (`AwakeningStage`), a forced discard (`CorruptionDiscard`, `RuneDiscard`), augment placement. `stagePriority.ts` decides which one shows. `scene.css` holds the few layout classes these pieces share (`scene-flow`, `scene-panel`, `scene-prompt`, `board-decision`). |
| `stage/frame/` | The shared parts every stage moment is built from: `StageFrame`, `CommitBar`, `CandidateRack`, `SourcePanel`. |
| `seat/` | One player's own things: their board and History tab, runes, traits, held Powers, bags; `SeatColumn` puts the last three in the board's left column. |
| `pieces/` | Printed game pieces drawn the same everywhere: a monster card, a location card, a die. |
| `hud/` | What sits around the edges: the leaderboard, chat, the guide, the legend, the end-of-game view. |
| `shell/` | Outside a game: menus, the lobby, loading, the background. |
| `screens/` | The menu screens (server browser, records, champions). |

A new stage moment goes in `stage/` and is built from `stage/frame/`. A new piece of
furniture for the edges goes in `hud/`.

Logic that draws nothing sits in a `.ts` file beside the component that uses it, as plain
functions of what the seat sees, so it can be read and tested without the screen:
`board/locationContent.ts` (is anything left to do at the location), `board/sceneInput.ts`
(the full-screen pointer surface), `stage/encounterSurface.ts`, `stage/abyssSurface.ts`,
`hud/infoContext.ts` (which page of the guide fits). A watcher that needs Svelte's runes is a
`.svelte.ts` file (`board/boardSounds.svelte.ts`: scene music and sound effects). `GameBoard2D`
and `MainStage` stay the two places that decide; keep new markup and its styles out of them.

## Checking a change

Run the game (`npm run local`) and look at it in a browser: the moment you changed, then
the moments before and after it. Two things on the centre at once is a bug.
