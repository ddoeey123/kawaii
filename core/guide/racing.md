# Racing / driving games
Thin request? Deliver: a track with walls or off-road, laps with timer and best time, countdown, restart.
- Speed eases to the top (`v += (vmax - v) * k` on throttle), coasting multiplies it by a factor just under 1, braking by a smaller one. Steering rate builds while the key is held and resets on release; turning scales with speed; off-road = stronger drag.
- Top-down: keep the car in the middle and move and rotate the world around it. 3D: `{cmd} lib raycast DIR` and steer `$ray_yaw` and move with `&ray_walk(1, 0, v, 0)`, or project road and wall quads yourself and clip them at the near plane (help 3d).
- Laps count only when checkpoints are passed in order. Rivals follow a list of waypoints.
- Feel: skid marks (brush or clones) while drifting, the view leaning into turns, a speed readout.
