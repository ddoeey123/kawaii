# Timing: timer, waits, cues
- `timer` is 0 and stopped until `timer_do(START)`; `timer_do(RESET)` zeroes it.
- A loop pass and a `wait` each end on a 1/60 s tick and a wait runs longer than asked: measured 60 x `wait 0.01` = 1.9 s. Delays add up in a chain of waits, but `wait until timer >= T` does not drift.
- `{cmd} play --at t` is t seconds of the run; the timer reads a few frames under t (the project starts a moment after the run begins).
