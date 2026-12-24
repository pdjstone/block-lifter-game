# Mechanics

Agreed rules for the prototype (December 2026).

## Field and bot
- Isometric 3D grid, about 10×10.
- The bot moves forward/back and turns 90°. It picks up the block in front of it; bot plus held block occupy 2 cells.

## Rotating while holding
- The load pivots about the bot: the bot stays put and the block swings to the new side.
- Collision is strict: the destination cell **and** the swept diagonal corner cell must be clear. A blocked turn is a no-op with a bump.

## Lifting
- Forks raise a carried block only 1 level (levels 0 and 1, relative to the bot's height). A raised block clears obstacles one level higher.
- Raise/lower is a single toggle. "Put down" auto-lowers a raised load first if that lets it land.
- Pick the top crate of a stack whose base is at fork level 0 or 1. Pick up raises or lowers the empty forks to the crate first (unless the level turns Raise/Lower off). Drop only onto a stack exactly at load level (no dropping from above). Rugged boxes are the exception (below).
- A box at fork level 0 or 1 with a wall or fixed ramp directly on top can be pulled out from under it (v1 only, not the prototype). The terrain above stays put and leaves an empty slot. The bot can't drive into the slot, a load can't be raised while in it, and only a box can go back in, put down at the slot's level. A box under such a slot can be pulled out too, so a stack of boxes under terrain can be emptied from the top down; a box can't be put back into a slot whose slot below is empty. A load in a slot can be raised or lowered into an empty slot directly above or below it. The bot can drive into a gap two empty slots high (on something solid), from and back out to the same level.
- A carried block may overhang the edge of the field, but can't be put down off the edge.

## Terrain and ramps
- The bot drives on any flat top at its level, including crates, so crates can bridge gaps.
- Ramps: 2:1 slope; a basic ramp is 2 cells long and rises 1. Each move is one cell and the bot can stop on either half. Ramps side by side with the same direction and height form a wide slope: the bot can drive across from one to the same half of the next, so bottom landing to top landing is 3 moves. Straight up or down only. No landing is needed at the top: the bot can stop on the upper half when there's nowhere to drive on to (Paul, 2026-12-13).
- On a ramp the bot counts as being at the ramp's foot level. It can turn there; with a load, the swing is checked at foot level on the lower half and at the top level on the upper half. From the bottom landing row (at the ramp's foot), a load can swing onto or off the lower half of the ramp, and across the lower half of a ramp beside it (Paul, 2026-12-13).
- Pick up and put down from a ramp only from its ends (upper half facing uphill, lower half facing downhill), onto the square in front, never onto the ramp itself.
- A load at ramp-foot height can only be over the lower half of a ramp from the front, facing uphill. From the side, or swinging over it in a turn, it must be raised (Paul, 2026-12-13).
- Carrying a load up or down a ramp never needs raise/lower; the load follows the slope.
- Fixed ramps are terrain; crates can't be placed on them.

## Crate orientation and pads
- Crates track rotation, which changes only by turning while carrying.
- Some crates and pads carry a top symbol. A symbol pad needs the matching crate. Symmetrical symbols accept 180°; others need the exact orientation. Plain pads take only plain crates (no symbol).

## Rugged boxes
- Any box (plain, arrow, double arrow, any colour, and the ramp pieces) can be rugged: dark padded corners and a textured flight-case surface (Paul, 2026-12-23).
- A rugged box can be put down onto a stack lower than the load: it drops onto whatever is below, as one put-down move. It can also be dropped off the side of a ramp (the bot on the ramp facing across it), not only from the ramp's ends (Paul, 2026-12-24). Everything else about it is the same; pads take rugged and plain boxes alike.

## Movable ramp crates (experimental)
- Two pieces: a lower wedge (0→½) and an upper piece (½→1). Uphill direction = crate rotation.
- They follow the same rules as fixed ramps: a piece can be driven onto when its edge meets the next cell at the same height. Ramps can chain.
- Nothing can be stacked on a sloped top.

## Move counting
- Pick-ups and put-downs always count as a move. Driving, turning and raise/lower count only while carrying a crate, so empty-handed moves are free. The solver optimises the same count.

## Camera
- 2:1 isometric projection, blocks drawn at 70% height, with 90° camera rotation (Q/E) and free drag-to-rotate in play.

## Design principle
- Avoid player busy-work.

## Colours

- Crates and pads come in four colours: orange (default), blue, pink and teal. A crate fills a pad only if the colours match, and the symbol and orientation too where the pad has one (Paul, 2026-12-14). The editor's Colour tool cycles the top crate of a cell, or else its pad. Ramp crates have no colour.
