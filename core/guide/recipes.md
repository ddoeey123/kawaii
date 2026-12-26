# Advanced blocks (not draggable in the editor, but save and run in vanilla Entry)
`{cmd} selftest` checks each against the installed engine.
## nodelay: finite loop in one tick
```
repeat 100
  $sum += 1
  nodelay          # last line of the loop
```
Compiles to `wait_until_true(boolean_not(continue_repeat()))`: the skip in a value slot unwinds without yielding (same result on the normal engine, tessvm and the Cojam accelerator). Finite loops only (in `forever` without `break` = freeze, lint error). Not for visible motion or loops waiting on other code. Works inside functions. May break if converted to Entry Python. A widely copied community trick.
## recursion: one-tick math with normal blocks
```
def addup(i)
  if :i <= len(@vals)
    $sum += @vals[:i]
    &addup(:i + 1)
```
Safe to a few hundred deep; beyond that split the range in halves.
## hidden blocks
`{cmd} blocks hidden`, `change_to_nth_shape`, `set_effect`...: usable as `type(..)`, but verify with play and tell the user when unverified.
