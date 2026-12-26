# Puzzle / board games
- Board = one list, index = (row - 1) * W + col. Mouse to cell: `floor((mouse.x - left) / cell) + 1`; check the bounds with nested `if` (`and` evaluates both sides, so an out-of-range read still happens and stops the project).
- Drawing: a board of clones hits the 360-per-object cap (20 x 20 fails). Draw the board with the brush (help brush), or use clones with shapes for boards under ~300 cells; redraw only what changed.
- Input: clicks start a new thread each, so keep `$busy = 1` while an animation or move resolves and ignore clicks meanwhile.
- Shuffling: for sliding or rotating puzzles apply random LEGAL moves from the solved state; a random permutation is unsolvable half the time. Generate levels from the solution backwards.
- Check win/lose once after each move, not every tick. Keep move history in a list for undo; keep rules (legal move, matches, gravity pass) as `def` functions so the same code serves the game and the check.
- Match/fall games: a repeat-until-stable loop (find matches -> clear -> drop -> refill) in one function; animate from the before/after lists.
- Test with play: `--click x,y@t;...` for a sequence of moves, `--vars` on the move counter and a board checksum; `--set` to start from a nearly solved board.
