# Platformer / bounce-ball / stage games
- Several levels: declare what every level shares ONCE (`object "hero" @"L1" "L2" "L3"`, same for HUD text boxes), and under each `scene` line only that level's platforms/hazards. The shared code reaches them by name (`touch "door"` = this scene's door); `scene_step(next)` advances.
- "Bounce ball" (바운스볼) = a ball that bounces by itself on every landing while the player steers it left/right through a stage of platforms, spikes, stars and a goal flag. It is not a physics demo.
- Is every level beatable? `{cmd} play DIR --scene "Level 2" --reach "scene=Level 3"` (or `--reach coins=5`) searches the key input on a fast runtime in seconds and prints the `--keys` to replay (conditions as in `--test`: `$coins>=2 and "hero".y>40`); a miss reports how far things got; do not write your own physics simulator. NOT reached = fix the layout.
- Layout: place things roughly, run, and move them by what `--reach` shows (`--reach map` = highest y the player got to in each x column); do not work out jump arcs by hand.
- Something that must be required (a key, a switch, a power-up): `--scene "NAME" --without "key" --reach '"hero" on -40,64'` must end NOT reached (what it gives access to, not the next level. a ledge: X,Y is its `at`, or a point on its top). While the last such search got there, `build` is refused. `needs "key" for "hero" on -40,64` in the test (after `scene`) keeps checking it. A reached line lists where the player landed on the way (which ledge it came from); a miss lists how high it got in each x column.
- A level's platforms are ONE object with several `at` lines (sizes per line), coins and hazards likewise. Write each kind's look and code ONCE, in level 1; every later level is just `object "plat"` + its `at` lines (a text box: its `text` line).
- One-way landing with many placed copies: the hero cannot tell which copy it touched, so each copy checks itself and hands over its own top. Judge by where the hero's bottom was BEFORE it moved, with 2px of slack: `touch` misses an overlap under a pixel, and a test on the position after the move lets fast falls through.
```
object "plat"                  # box 80 12 + its `at` lines
  on run
    forever
      if $vy < 0 and $foot >= y + 4 and touch "hero"    # its top (y + 6) minus 2
        $top = y + 16          # half the plat + half the hero (box 20 20)
        send "land"
object "hero"
  on run
    forever
      $foot = y - 10           # bottom, before this move
      $vy -= 0.5
      y += $vy
  on signal "land"
    y = $top
    $vy = 0                    # or the bounce speed
```
- Motion: each tick `$.vy -= g`, then `y += $.vy`; a bounce sets `vy` to a fixed value on landing. Solid walls only: move x and y in separate steps and test `touch` after each one (undo that step on a hit): a combined move cannot tell which side was hit. A one-way platform (pass up through, land on top) stops nothing but a fall: never undo x or upward movement on it.
- Tunnelling: when |vy| or |vx| is larger than a platform is thick the object skips through it. Cap the speed below the thinnest platform, or sub-step (`repeat n` + `nodelay`).
- Landing = moving down and touching ground; jump only while a "grounded" flag is set (set on landing, cleared on jump). Never test `y == platform top` (help game).
- `touch` is a pixel test per object, and an object has at most 360 clones: draw a whole stage as ONE picture (or a few), keep each hazard kind (spikes, goal) in its own object so every kind is a single `touch`.
- Stage data = one list of rows per stage, turned into positions/pictures when the stage starts; switch with `$stage` + `send "stage"`. Respawn by resetting position and `vy`; `restart_project` also resets all variables (help game).
- Side-scrolling: keep world coordinates in variables and place scenery as `world - camera` (help typo, `lib camera`).
- Check with play: `--keys right@1-2 --vars y,vy`: jump apex, thin platform, wall hit.
- Slopes: on a side hit try 1-3 px up before stopping. Death: particle burst, a freeze.
