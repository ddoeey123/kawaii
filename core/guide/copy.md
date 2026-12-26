# Copying a video, picture or game (working from a source)
Making = your own design. Copying = measure the source and rebuild it: nothing added, nothing "improved".
1. Look: `{cmd} ref SOURCE.mp4 --grid --cuts --beats` (frame sheet in stage units, cut times, tempo). For motion, consecutive frames: `--from 3 --until 4 --step` = 1/fps of the source (24 fps 0.0417, 30 fps 0.0333). A still or screenshot: `{cmd} ref pic.png --grid`.
2. List every element before coding: what, from when to when, its own motion (position, size, turn, fade), what is in front. Keep camera moves (everything together) apart from an element's own.
3. Material: the user's files, unchanged; else one element out of a frame: `{cmd} ref SOURCE --at 3.2 --crop x,y,w,h [--key #00ff00] -o assets/a.png` (prints the lines that place it). Lettering: `letters` in the closest font (`help typo`). Sound: `--sound assets/music.wav --from 0 --until 30` (or the user's mp3, much smaller; a work is 50 MB at most).
4. Each element moves by its own code. Never play whole frames back as a slideshow. Hard cuts stay hard, holds stay held. Cue on `timer`, started in the same stack as the sound, so work time = source time.
5. Compare at the same moments: `{cmd} play DIR --at 1,2.5,4 --ref SOURCE.mp4` (`--offset 12` when work time 0 is source time 12): source and work side by side. Fix the element that is wrong as seen in the picture; the % is only a rough figure. Look between your key times too. Report what still differs.
A video shows looks, not rules: for a game say how you read its controls and rules.
