# Idle / clicker games
- State is a few variables; owned counts and prices of upgrades are lists (one row per upgrade) summed by ONE loop each tick. An object with its own `forever` per upgrade does not scale.
- Income: `$gold += $rate / 60` every tick, or the timer difference for steadier results. Price curve: keep the current price in a variable and multiply it on every purchase (`$price *= 1.15`): there is no power block (only ln, log, sqrt, square).
- Showing big numbers: unit index `floor(log(n) / 3)` (log is base 10) into a list of unit names, mantissa = divide by 1000 `idx` times in a small loop (no power block); round to 1-2 decimals with `floor(x * 100) / 100`.
- A click target must be visible and have pixels where it is clicked: a hidden or fully transparent picture never gets `on object click`. Each click starts its own thread: do not read-modify-write a shared variable across a `wait`.
- Persist progress in a `cloud` variable only when the user wants it, and note that all players share it.
- Feedback makes the genre: a pop (`size` up and back), a floating "+N" clone that is `delete`d, a purchase flash.
- Test: `play --click 0,0@1 --vars gold`, `--set gold=1000000` for late-game numbers.
- Buttons ease on hover; a bar = two brush lines (outline, then fill `w * v / max`).
