# Rhythm games
Thin request? Deliver: lanes, a chart over 30 s, judgement, combo, score, a result screen, restart.
- A song the user gave: `{cmd} ref song.mp3 --beats` prints tempo, first beat and accents to chart from.
- The chart is data (time, lane per note). One loop spawns each note a fixed lead early; its position is computed from `hit time - timer`, never stepped, so it cannot drift. Start the timer in the same stack as the music.
- Judge by `abs(timer - hit time)` (e.g. under 0.05 perfect, under 0.12 good, else miss). One key per lane takes the oldest note of that lane.
- Feel: lane flash, a popping judgement word, combo count, bars that jump on the beat and decay.
