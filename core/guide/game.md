# Game mechanics: held keys, shared state, scenes, clones
Thin request? Deliver: goal, losing, HUD, feedback, difficulty ramp, restart, controls.
- Held key: `forever` + `if key` (`on key` = once per press).
- Positions are never hit exactly by repeated steps: compare with a range.
- A variable that several stacks change in the same tick is read in object order (declaration), so set shared state before `send`.
- `on scene` runs per scene (the first scene uses `on run`); re-entering a scene resets its objects.
- `restart_project` resets variables too (to keep some, change scenes).
- Clones that leave the stage keep running until deleted.
