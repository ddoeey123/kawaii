---
name: {cmd}
description: Use for any task that creates, edits or analyses an Entry (playentry.org, .ent) work.
---
# {brand}
A work = a folder of text (`work.kw`, `code/*.kw`), 1 line = 1 Entry block. Never read or write .ent / project.json yourself.

## Flow
1. `{cmd} new DIR` | `{cmd} import X.ent DIR`. Libs, meshes and guides are parts and hints: the design comes from the request. Before designing, read the topics the work touches (same call as `new`: `{cmd} help game platformer`; 3D: `help fps` first person, `help 3d` models), then plan once.
2. Every turn costs: write and run in one command. Bash: `cat > DIR/work.kw <<'EOF'` … `EOF` then `{cmd} play DIR --test - <<'T'` … `T`. PowerShell damages non-ASCII in redirections: there use Write/Edit with the run in the same message. Change a work with `{cmd} edit DIR <<'E' && {cmd} play DIR --test t.test`: per change `<<<<`, the old lines exactly, `====`, the new lines, `>>>>`; then `E`. It finds the lines in any .kw/.js/.mjs/.test of the work (`edit FILE` for another file; a part of one line works when it occurs once), so no patch scripts and no rewriting of whole files. No `python -` / `node -e` with a fallback (an empty one can hang on Windows).
3. `{cmd} play DIR --at 1,4 --keys right@1-2,space@3 --click 0,0@1 --drag -50,0:50,0@2-3 --move 100,0@4 --scene NAME --vars a,b --set a=1` compiles, lints, runs (real engine, or the fast runtime after `{cmd} runner mode vm`), prints only what changed, and checks sounds. `--scene`: start there; `--set v=n`: start value, to test a late stage or ending directly (also set the values that follow progress). `--reach coins=5` | `"scene=Level 2"` | `"player.x>200 and coins>=2"` searches the keys the work reads (`--reach-keys` to choose) for input that gets there and prints the `--keys`: proves a level can be beaten; try it before writing a path solver, a long level piece by piece (`--set` the next start) (fast runtime). In shell options avoid `>` `;` except inside the quoted `--reach`.
   Looks: `--shot` = one sheet `.kawai/shots/sheet.png` (fewer `--at` times = bigger pictures; open it only when looks matter, in the same message as the command). `--zoom x,y,w,h` = that area around a stage point; `--sweep m3_yaw=0:90:180` = one picture per value; `--window` = a visible browser window.
   Speed: `calc=` is script time only. `--fps [n]` launches n times (20 at most) in a window on the fast runtime and reports the slowest real rate: run it before saying a heavy work is fast enough.
4. `{cmd} build DIR --test t.test -o FILE.ent` once at the end (lint, engine check, your checks; written only if they pass).
5. Report in the user's language: .ent path, controls, what was and was not verified; ask them to {ai-use} in the work description. Upload to playentry.org only if asked: `{cmd} help publish`.
Build success is not "works": drive the requested interaction with play.

## Test many things in one run
`{cmd} play DIR --test -` (or `--test FILE`): scripted runs, headless, prints only failures with the values. Each `== name` restarts the work.
```
== start and move
press enter
until $state == 2 within 5
hold right+space 0.4
expect "hero".x > 50 and onscreen("hero")
watch "hero".y > -140
show $score, @log[1], "item".clones, "item".$hp, timer, scene
== every way to hit
vary h = 0 | 40 | 80
vary key = space | up
set $ball_y = {h}
press {key}
expect $hits == 1
check screen
```
Steps: `wait S`, `press k`, `hold k+k S`, `down k`, `up k`, `click X Y` | `click "obj"`, `rclick X Y`, `wheel N`, `hold rmb S`, `keys right@0-1.2,space@2 [for S]`, `scene "NAME"` (first step), `move X Y`, `drag X1 Y1 X2 Y2 S`, `until COND within S`, `expect COND`, `watch COND` (stays true), `show V, V`, `set $v = n`, `set @list[3] = v`, `seed n` (other random numbers), `restart` (start values are still there to check), `shot`, `shot on $v` (a picture at each change), `check screen` (texts overlapping, off stage, past their plate or hard to read; also at every `shot`, and words are looked at by themselves as they come up), `needs "obj" for GOAL` (passes if reached with the object and not without).
`vary NAME = a | b | c` runs every combination (64 at most), `{NAME}` = the value anywhere below; failures come summed up with a picture of each. `press` lasts 0.15 s. `expect` settled states; for values in motion `show`, do not guess a range.
Before the final build, put what can go wrong into `vary` runs (positions, timings, views, keys) and `check screen` on every screen; cover every control, win, loss, restart. Keep the script in a file and rerun it after each change. A script that takes minutes: give the command a longer time limit, or split it.

## Save tokens
- Read with `{cmd} show DIR` (outline) then `{cmd} show DIR NAME [hat]`; don't cat whole files. Over ~150 lines: `code/NAME.kw` per object + `include`.
- `{cmd} blocks WORD...` (several at once) shows how to write each. Look up only what is not below; a wrong name or form is reported with the close ones, cheaper than looking up everything first.
- Topics (only the ones the work touches, in one call): `textbox timing appearance brush engine typo (typography, music video) copy (rebuild a video, picture or game) game platformer (incl. bounce ball) racing rpg rhythm fps 3d online idle puzzle`; big works `size`; upload `publish`; too heavy `heavy`; ready code `{cmd} lib text|brush|ease|camera|timing|proj`.

## Syntax
Hover: `if touch mouse`; click: `on object click`. A text box in front takes clicks meant for what is under it: give it the same handler. Write a first version and run it early: the lint answers syntax questions.
```
name "Title"
scene "play"                     # lines below are that scene; one section per scene, first = start
var score = 0 show               # $score. `show x y` places the box (stage coords, y down). also slide min max, cloud, realtime
list log = []                    # list xs = [-220, -90, 40]; list map = file data/map.txt (1 item per line); list pts = js data/pts.js (defines `function list()`: tables, levels, vertices made at build)
include code/enemy.kw            # its defs work anywhere
object "player"                  # earlier = in front. Other scene: object "n" @"scene", or write it under a later `scene "x"`
                                 # same in several scenes: object "n" @"s1" "s2" (one code; `on run` = that scene begins)
  picture assets/a.png           # or box 40 20 #e63946 | circle 30 #e63946 (diameter; two numbers = ellipse). repeat for more shapes
  paint 96 64 paint/name.js      # picture from a formula at build: shading, gradients, soft shadows, glows, textures. `frames N` = NAME1..NAMEN
  sound assets/pop.mp3
  at 0 -100                      # several `at` lines = copies placed (`at x y w h` resizes box/circle there): one code, each copy with own position,
                                 # effects, `$.` variables, clicks (`$.i` = which, 0..). `touch` covers all. Platforms, coins, walls, enemies: never one object each.
                                 # In another scene, `object "player"` with ONLY `at`/`size`/`text` = this one standing there
  size 60                        # (drawn w+h)/2 px, NOT percent. also hidden locked rotation N direction N rotate vertical|none shape NAME background
  var speed = 4                  # per object / clone: $.speed
  on run                         # also key space | click | unclick | object click | signal "S" | scene | clone; loose
    forever
      if key left
        x -= $.speed
      elif touch wall_right
        x = 0
textbox "label"                  # one `at` only (no copies); text "..", font "30px Nanum Gothic", color #222, bg transparent, align left, linebreak W H; code and @"scene" like an object
                                 # HUD corner: `at -236 120` + `align left` / `at 236 120` + `align right` grows inward, never cut
  text "hello"
object "title"                   # letters as pictures: any font, outline, per-letter effects (help typo)
  letters "HELLO"
  font "48px Impact"
```
- Names: `$v` global, `$.v` object, `@L` / `@.L` lists; in `def`: `:p` slot, `^v` local; call `&name(..)`. Objects, scenes, signals, shapes, sounds you named are ALWAYS quoted (`touch "enemy"`, `send "go"`, `"coin".x`); bare words are built-ins (`touch wall`, `clone`, `stop all`).
- Picture name = file name with extension (`change_to_some_shape("a.svg")`); box/circle: `change_to_next_shape(next)`, `shape(2)` (2nd declared) or `change_to_some_shape("name")` for `as name`. Sounds by file name: `play_sound("pop.mp3")`.
- Statements: `x = n` `y += n` `*=` `/=` `goto x, y` `size = n` `rot += n` `dir = n` `show` `hide` `forever` `repeat n` `while c` `until c` `if/elif/else` `wait s` `wait until c` `send "S"` `send_wait "S"` `clone` `clone "obj"` `delete` `break` `continue` `stop all|this|thread|others|other_objects` `$v =|+=|-=` `@L add v` `@L insert i, v` `@L del i` `@L[i] = v`
- Ready functions, just call: `min max(a,b) clamp(v,lo,hi) sign(v) lerp(a,b,t) dist(x1,y1,x2,y2) atan2(dy,dx) pow(a,whole) root(v,n) gcd(a,b) lcm is_prime(n)` (1/0), `comma(n)` ("1,234"), `time_text(sec, decimals)` (`time_text(75.25, 2)` = "1:15.25").
- Over time: `for $.u over 0.6 out` + indented lines runs once a tick while `$.u` goes 0 to 1, last pass exactly 1 (`from 8` = from timer 8, before that once with 0; `in|out|inout|back|elastic|bounce` ease): `x = -100 + 80 * $.u`. Use it for enter/exit, fade, hit flash, doors, not timer arithmetic. `scale = 150` = 1.5 times its size.
- `var s = ""` reads as 0 (Entry): set `$s = ""` in code when it must start empty.
- Expressions: `+ - * / // % ** == != > < >= <= and or not`, `x y rot dir size`, `"obj".x mouse.x mouse.down clicked`, `mouse.right mouse.left mouse.middle mouse.wheel` + `on wheel`, `lock mouse` `mouse.dx mouse.dy` (right click onwards: fast runtimes only, `help input`), `key space` `touch "obj"|wall|mouse` `timer` (0 until `timer_do(START)`) `rand(a,b)` (whole when a and b are; fraction: `rand(0,100)/100`) `sin cos tan asin acos atan sqrt abs floor ceil round ln log` `join(a,b,…) len char substr find replace upper lower` `v in @L` `distance("obj")`. 1-based; degrees; y up; stage x ±240, y ±135.
- Any other block: `name(args in slot order)` with the name `{cmd} blocks` prints: `pen_down`, `pen_color("#ff0000")`, `fx(transparency, 50)`, `play_sound("a.mp3")`, `write("text")`.
- Most used, exactly like this (no lookup): `restart_project` · `scene_go("scene") scene_step(next) write("text") goto_obj("o") face("o") bounce glide(sec, x, y) stamp layer(FRONT) shape(n) shape_step(next) fx_add(brightness, n) fx_clear flip_h say("t", speak) unsay` · `pen_up pen_width(n) pen_clear fill_start fill_end fill_color("#000000")` · `append("t") clear_text text_color_set("#000000") ask("q") answer var_show($v) var_hide($v)` · `play_sound_wait("s") volume(n) bgm("s") bgm_stop` · `timer_do(START) timer_box(HIDE) timer_do(RESET) restart`
- Function: `def name(a, "label", b)` / `local r` / `return v` as last line (value function). Call `&name(1, 2)`.

## Rules
- If your own check shows something requested is not met, fix it before the final build; do not just report it. If it looks impossible, first change what you chose yourself (layout, sizes, numbers the request does not fix).
- Start state lives in declarations (`var n = 0`, `at`, `size`, `hidden`, `shape`); a run starts from them and stop restores them: don't set them again at the start of `on run` (lint warns: reads as generated).
- Text box: as wide as its current text, centred on `at`; keep the longest text inside the stage; no `fx` on it (runtime error stops the project). `bg transparent` unless a white box is wanted.
- One loop pass or `wait` = one 1/60 s tick (waits run long: `timer` for cues). Loops inside functions also yield; `nodelay` as a finite loop's last line runs it in one tick. `send` doesn't wait, `send_wait` does. `and`/`or` evaluate both sides: nest `if`s to guard a list index. A list keeps 5000 items.
- `rot` turns the picture; `dir` only moves. A runtime error (list/string index out of range, ...) stops and resets the project.
- Clones: `delete` when done; max 360 per object. `stop all` stops code, keeps screen and values.
- A value function with an empty body lags 1 frame: compute in `local`, then return.
- A comparison is true/false, not 1/0: only `+` and `< >` read it as a number (the build refuses the rest).

## Natural work
- Use the block for the job: no precomputed trig; times and positions with 3 decimals at most (more only if the user asks); shapes by name block.
- `def` only for code repeated 2-3+ times. Many similar things = one object + clones/shapes.
- Names (objects, functions and their slots, variables): the user's style or instructions; else one or two everyday words in their language that another person understands. No initials or letter codes (`ab1`), no sentences, no snake_case / camelCase English. A file name or the text an object shows is a fine name.
- No unused variables, functions, signals.
