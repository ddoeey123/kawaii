# First-person games (shooter, exploration): the column renderer
Renderer: `{cmd} lib raycast DIR` (adds the file, prints its functions; no need to read it). The game - controls, enemies, weapons, HUD, win and lose, colours - is yours to write.
- Map: `{cmd} mesh world DIR --style hills|city --seed N --size 48` -> data/world_h.txt (height), world_t.txt (cell type 1-9), row by row. Edit cells to build rooms, mazes, roads. One height per cell: no overhangs, bridges or upper floors.
- Enemies, items, cars = things (`&ray_thing`); stack two for a head or a roof. A shot: `&ray_aim()` gives what is under the crosshair.
- Third person: `$ray_back` plus your character or car as an ordinary object low in the middle. Driving: steer `$ray_yaw`, then `&ray_walk(1, 0, v, 0)` (reverse: `&ray_walk(-1, 0, v, 0)`, v stays positive; walls stop it).
- What makes it a game: a goal and a way to lose, hit feedback (flash, sound), enemies that react after a delay, pickups, a minimap (its own object: draw the map once, then only the dot), a title and controls line.
- Cost: rays are the price (cols, then `$ray_far`); keep things under ~10 on screen. Check calc= in `play --vars ..` (keep well under 16.7ms: drawing comes on top), then `play --fps`.
- Shooting feel: spread that grows while firing and shrinks at rest, a short screen shake when hit, headshots worth more, crouch or cover, a weapon table in lists, a difficulty setting.
