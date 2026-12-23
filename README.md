# Block Lifter

An isometric grid puzzle game. A small futuristic lifter bot drives around a 10×10 warehouse floor, picks up crates, raises and lowers its forks, and turns while carrying a load. Ramps lead up to raised decks, and some crates must be delivered to matching pads.

## Play

This is **v1**, written in TypeScript and Three.js. Open `index.html` (it loads `game.js` and `levels/levels.js`; no server needed). The original single-file prototype was removed on 2026-12-21 (it's in the git history); its game script is kept in `test/prototype-rules.js` for the tests and the solver only.

## Development (v1)

```
npm install
npm run build       # src/ -> game.js and index.html (esbuild); node build.ts --single makes dist/single.html
npm run typecheck   # tsc
npm test            # the game rules against the old prototype's rules, on every level
npm run levels      # after adding or changing a level: see Levels below
```

Source: `src/core/` the rules and the level format, with no browser code; `src/render/` the Three.js view (`look.ts` models and materials, `view.ts` scene, camera and animation); `src/main.ts` the page. `npm test` loads the old prototype's game code (`test/prototype-rules.js`) headless and checks, on every level, that each known solution wins in its move count in both, and that thousands of random moves leave both in exactly the same state. `node test/solve.ts <level.json>` runs the prototype's solver headless. Node 22.18 or later runs the TypeScript directly.

## Controls

| Key | Action |
| --- | --- |
| Arrow keys / WASD | Drive forward/back, turn left/right 90° |
| J or Enter | Pick up / put down |
| K or Shift | Raise / lower forks, a toggle |
| Q / E or H / L | Rotate camera to the next 90° view |
| Drag the board | Turn the camera freely (in the editor: a plain click places; with Floor tile use right-drag or Shift+drag) |
| Hold X (2 s) | Reset level |

Gamepads work too (standard mapping): D-pad to drive and turn, left stick forward / back, right stick to turn, A pick up / put down, B raise / lower, LT / RT rotate the board, A, B or Start next level once a level is complete, hold X (or Select) to reset. The on-screen controls hide while a gamepad is in use and come back on touch or when it's unplugged.

## Move counting

Pick-ups and put-downs each count as one move. Driving, turning and Raise/Lower count only while carrying a crate, so anything the bot does empty-handed is free. The solver uses the same rule.

## Level designer

Press **Edit level** to build a level on the same board. Pick a tool and click a cell to place on top of it. Right-click, or use Erase, to remove the top item. R or the mouse wheel turns the placement direction (shown as an arrow on the board), and clicking a placed ramp, ramp box or the bot with its tool turns it, Z undoes an edit and Q/E rotate the camera. **Test this level** switches to play with your layout.

**Check level** runs a solver that uses the real rules and reports the fewest moves, or that there's no solution. **Play solution** then plays it back. **Copy best solution** copies `{"level":…,"moves":N,"solution":"FFLRG…"}` (F fwd, B back, L left, R right, G pick up/put down, T raise/lower toggle, U raise, D lower).

How the solver keeps the search small:
- Driving empty-handed is free, so every spot the bot can drive to without a crate counts as one position per crate layout.
- It searches most promising first, guided by a lower bound on the moves still needed. Each pad needs its own crate. A crate that isn't held needs a pick-up and a put-down, plus at least one move per cell it travels; on levels without ramps, that distance goes around walls too high to carry a crate over.

Check level runs two searches at once, each in its own Web Worker. The exact search finds the fewest moves. The quick search finds some solution fast, so Play solution is usually ready within seconds. If the exact search can't finish within 2,000,000 positions, you get the quick solution together with the proven minimum. When you test your own level and fill every pad, the game keeps your moves (your fewest-move solution per layout, in this browser). Check level then shows your solution straight away and, instead of the quick search, looks for shortcuts in it: from each crate layout along your route it searches for a cheaper way to a later layout or the finish, and repeats with wider searches while that keeps helping. The exact search meanwhile skips anything that can't beat the best so far. Where workers aren't available, the page runs the exact search itself and switches to the quick one if the exact search runs out of room.

Levels save in the browser as you edit. Copy the level text to keep or share it, and paste text to load a level.

Level text format (JSON), version 2:

```
{"id":…, "v":2, "w":W, "h":H, "floor":["##.#", ...], "bot":[x,y,dir], "cells":{"x,y":[codes bottom→top]}, "noLift":true, "yaw":45, "tip":"…", "best":N, "solution":"FBLRG…"}
```

`w`/`h` give the board size (default 10, up to 20). `floor` has one row per y, with `#` for a floor tile and `.` for a hole, and is left out when every cell has a floor. Holes act like the edge of the board: the bot can't drive there and nothing can be put down there, but a carried crate can hang over them. The Floor tile tool paints tiles: press and drag from an empty cell to add tiles, or from a tile to remove them (cells with something on them are kept). The board crops itself to fit.

Directions are 0 N, 1 E, 2 S, 3 W. Everything on a cell is in its stack, bottom first. Cell codes: `w` wall; `c` crate, `aN` arrow crate, `bN` double-arrow crate; `lN` / `hN` movable ramp crate, lower / upper piece; `LN` / `HN` fixed ramp, lower / upper half; `p:<crate>` a pad that needs that crate (N = direction; for ramps, uphill). A crate's colour is an optional last digit (0 orange, the default, 1 blue, 2 pink, 3 teal): `c2`, `a13`. A trailing `r` makes any box rugged (`c1r`, `a13r`, `l2r`): it can be put down from a height and drops onto what's below (the editor's Rugged tool). So `p:c1` is a plain blue pad and `p:a12` a pink arrow pad facing east. A crate only fills a pad of its own colour, and of its symbol and direction where the pad has one (a double arrow either way round). A pad sits on its cell's walls, before any crates: `["w","p:c","c3"]` is an orange pad on a wall with a teal crate on it. A fixed ramp is two halves, the upper next to the lower uphill, at the same height. `"noLift": true` turns off Raise/Lower for that level (set with the checkbox in the designer).

Version 1 of the format (the old prototype's, and still My level's in the browser) kept fixed ramps in `"ramps":[[x,y,dir]]` (the lower cell) and pads in `"pads":[[x,y,symbol?,dir?,colour?]]` (symbol `arrow` or `bar`). v1 and `npm run levels` read it too and convert it.

## Levels

Saved levels live in [levels/](levels/). They appear in the **Levels** panel in play mode, with a **Next level** button and **Edit a copy** to open one in the designer (your own level stays available as **My level**).

The game loads them from `levels/levels.js`, which bundles the JSON files so it works when `index.html` is opened straight from disk. After adding or changing a level (a level pasted in the old format is fine), run:

```
npm run levels
```

It rewrites each file in version 2 and the standard layout (one cell per line), gives a new level its id, checks each level's `"solution"`, and rebuilds `levels/levels.js`.

Each level file can carry an optional `"best"` (fewest moves, as found by Check level), shown during play, and `"solution"`, a solution in exactly that many moves (the action letters of Copy best solution). Optional `"yaw"` is the camera angle in degrees the level opens at (the editor saves the angle you leave it at; default 45), and optional `"tip"` is a line of text shown, with a short flash, when the level starts.

Every level in the repo also has a permanent random `"id"` (8 letters and digits, never shown to players). `npm run levels` gives a new level one and writes it into the file. Players' ticks, personal bests and saved games are stored against it, so levels can be renumbered or reordered by renaming the files without mixing up anyone's progress. Never change or reuse an id. A level pasted into the editor drops its id, since a copy is a new level.

| File | Size | Notes | Shortest solution |
| --- | --- | --- | --- |
| `level-01.json` | 5×5 | Four crates in the corners, four pads round the bot in the middle | 16 moves |
| `level-02.json` | 4×4 | Three crates, three pads, an L of wall in one corner, no Raise/Lower | 11 moves |
| `level-03.json` | 4×4 | Crates and pads round a 2×2 wall block; one corner tile missing | 18 moves |
| `level-04.json` | 6×6 | Four crates in a central square, one pad in each corner; no Raise/Lower | 24 moves |
| `level-05.json` | 4×4 | Three crates along the top row, three pads along the bottom, one narrow gap | 34 moves |
| `level-06.json` | 8×5 | Three coloured crates in a row, carried round a wall to pads in a different colour order; no Raise/Lower | 66 moves |
| `level-07.json` | 6×6 | Level 04's corner layout with coloured crates and pads; no Raise/Lower | 45 moves (best found, with a solution; at least 39) |
| `level-08.json` | 4×4 | Level 02's layout with arrow crates and arrow pads (hardest of all 4,096 arrow combinations) | 18 moves |
| `level-09.json` | 3×10 | Four coloured arrow crates down a one-wide corridor beside a wall to matching pads, with a two-wide passing place; no Raise/Lower | 48 moves |
| `level-10.json` | 4×8 | Narrow corridor, four crates moved up a column of pads | 37 moves |
| `level-11.json` | 6×6 | Four crates, four pads, no Raise/Lower | 33 moves |
| `level-12.json` | 6×6 | Level 11's layout with arrow and double-arrow crates and pads | 38 moves |
| `level-13.json` | 6×5 | Two ramps up onto walls; fetch a crate from a wall top and take a blue crate up to a blue pad in the corner. No Raise/Lower | 44 moves |
| `level-14.json` | 6×5 | Four coloured boxes down the left edge to four matching pads down the right, on a floor with holes, past two fixed ramps; no Raise/Lower | 92 moves (solver, exact) |
| `level-15.json` | 7×5 | Two ramps over a wall; six crates (a coloured stack of three) to six pads, some coloured; no Raise/Lower | 122 moves (best found; at least 107) |
| `level-16.json` | 9×9 | Four coloured arrow boxes in the corners to arrow pads on walls round a central block, reached by four ramps; boxes must be used to help turn each other; no Raise/Lower | 128 moves (found offline: a search over box moves, then re-routed and merged; not proven) |
| `level-17.json` | 5×5 | Coloured arrow and double-arrow boxes in pockets of a wall block; Raise/Lower needed (tip says so) | 21 moves |
| `level-18.json` | 8×5 | Seven pads, some coloured, three up on wall tops reached by a ramp; stacked coloured crates | 71 moves (best found; at least 48) |
| `level-19.json` | 7×8 | Four coloured boxes on two stacks to four pads, two on two-high walls near the stacks and two at the far end past a ramp; Raise/Lower needed | 78 moves (Paul's 96, its box moves re-routed and merged offline; not proven) |
| `level-20.json` | 8×5 | Three coloured boxes in the order 1-3-2 behind a row of walls, carried through the middle to pads in the order 1-2-3; Raise/Lower needed | 55 moves (fewest possible) |
| `level-21.json` | 6×6 | Eight arrow boxes to eight arrow pads on the walls around the edge, each facing the right way; Raise/Lower needed | 86 moves (Paul's 112, its box moves re-routed and merged offline; not proven) |
| `level-22.json` | 9×9 | Pinwheel of four ramps: each arm ends in a wall with two coloured boxes stacked on it; eight boxes to eight coloured pads round the middle, on a trimmed floor | 68 moves (Paul's, on the trimmed floor; offline improver found nothing shorter; not proven) |
| `level-23.json` | 8×7 | Four crates to four pads on wall tops, reached over a ramp; no Raise/Lower | 138 moves (fewest possible) |
| `level-24.json` | 5×5 | Four coloured arrow crates on corner walls; build a ramp from the two ramp crates to fetch them; no Raise/Lower | 109 moves (Paul's 125, shortened offline; not proven) |
| `level-25.json` | 7×6 | Eight crates in stacks of two, walled off from eight pads; a narrow way round | 101 moves (best found, not proven; at least 73) |
| `level-26.json` | 5×5 | One pad on a two-high wall between two fixed ramps; ramp crates to reposition; no Raise/Lower | 106 moves (Paul's 124, its box moves merged and re-routed offline; not proven) |
| `level-27.json` | 6×6 | One pad on a two-high wall: build a ramp from the movable ramp crates; no Raise/Lower | 179 moves (Paul's 195-move solution, shortened offline; not proven) |
| `level-28.json` | 5×5 | Swap the pink and teal boxes between a ground pad and a pad on a four-high wall, and the blue and orange boxes between pads on the walls, climbing a zigzag of ramps on stacks you build; Raise/Lower needed | 343 moves (Paul's 386, its box moves re-routed and merged offline; not proven) |

## Design notes

See [docs/mechanics.md](docs/mechanics.md) for the agreed movement, rotation and lifting rules.
