# Typography / motion graphics / MV
Thin request? Deliver: enter AND exit per line, different motion per section, one accent colour, an ending card.
- Cue everything to the clock (`wait until timer >= T`, see help timing); start the timer in the same stack that starts the music.
- Letters that move by themselves: `object "t"` with `letters "HELLO"` + `font "bold 56px FILE.ttf"` (a font file in the work, or one on this PC: `Malgun Gothic`, `Impact`; ask before downloading one) + `color #fff2b0 #ff7ab0` (two = top-to-bottom gradient) + `stroke #3a1d5c 3` + `at 0 10` (centre of the word). Each letter is a picture and a clone, already spaced, all running the code you write once, with `$.i` (0..), `$.n` and `$.home` (its resting x): `wait $.i * 0.1`, `x = $.home + 100`. Every effect works on them (fade, brightness, `rot`, `scale =`; not `size =`, widths differ). `check screen` reads text boxes only: look at picture letters with `--shot`.
- Text that changes while running, or long subtitles: `textbox` (+ `write`; `letters` works there too, but a text box takes no effects).
- Enter/exit: `for $.u over 0.5 from 8 + $.i * 0.1 out`, then set the value from `$.u` (`y = -60 + 50 * $.u`: rises into place); a constant step looks stiff. Character: `back` (overshoot), `elastic`, `bounce`; leave with `in`.
- Lines/particles via brush (help brush). Full-stage art: 960x540 pictures.
- Camera: globals cameraX cameraY zoom roll; every element places itself through `theta` (`{cmd} lib camera`; its `depth` gives parallax, `진동` shakes the view; follow = `$cameraX += ($tx - $cameraX) / 8` each tick). Write the object that moves or shakes the camera first in the file, or what is placed by it lags a tick. A letter passes its own size to `theta` (`var s = 0` in the object, `$.s = size` once at the start). `for $.u over` (main guide) covers enter, exit, fade and stagger: no timing helper to look up or write.
## Cues (music video, lyrics, beats)
- `{cmd} ref song.mp3 --beats`: tempo, first beat and accent times to cue on.
- Lyrics/scenes as data: lists `@T` (time) and `@S` (text); ONE loop with a pointer: `wait until timer >= @T[$i]`, show `@S[$i]`, `$i += 1`. No chain of waits, no object per line.
- Beat pulse: when `floor(timer * bpm / 60)` changes, fire the pop once; start the timer in the same stack as the music.
- A sound cannot be seeked: to test a late part use `play --set` on the cue pointer, not a long run.
- Music-driven: cue in beats (`t = beat * 60 / bpm`); bursts and a short shake on accents.
- Rebuilding a source video or picture: `help copy`.
