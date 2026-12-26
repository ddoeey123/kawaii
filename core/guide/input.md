# Right click, wheel, mouse lock, cursor, clipboard, saves (tessvm and the Cojam accelerator only)
Entry has none of these. Both fast runtimes give them; plain Entry only after the maker adds tessapi to the work (tessvm extension, the t icon on the edit screen, 넣기, save, reload). Say so to the user.

## Write it like this (the variables behind them are declared for you)
- `mouse.left` `mouse.right` `mouse.middle`: held now. `mouse.buttons`: bit mask (1 left, 2 right, 4 middle).
- ANY button also sets `mouse.down` and fires `on click` (measured on both). A work that uses the right button must test `mouse.left`, not `mouse.down`.
- `mouse.wheel` (notches, up positive; `mouse.wheel_x`), event `on wheel`. The value stays until the next turn: read it inside `on wheel`.
- `lock mouse` / `unlock mouse`, `mouse.locked`, `mouse.dx` `mouse.dy` (movement since the last tick, stage units, up positive; only while locked). Lock from a key or click; the viewer is asked. `Esc` releases.
- `cursor = "crosshair"` (css keyword; "none" hides it), `clipboard = "text"` copies (viewer is asked), `clipboard` reads what was pasted.
- One click = one action: `if mouse.right` then `wait until not mouse.right`, or keep a was-held variable.
- Fallback for plain Entry: `mouse.dx` stays 0 there, so also offer drag or keys where the game allows.

## Which runtime
- Is this a fast runtime? `var "$TESSVM" = 0` then `${$TESSVM} == 1` (tessvm stops setting it from 2027-02-01: do not depend on it). Accelerator: `var "$ACCEL" = 0`.
- Values kept between runs (tessvm, and the accelerator from 1.9): global `var "@coins" = 0`, `def "@저장"()` with body `wait 0`, call `&{@저장}()`; `var "@확장프로그램" = 0` is 1 while saving works.
- Accelerator only (declare each you use, e.g. `var "$FILE_NAME" = ""`, `list "$SCREEN" = []`, written `${$FILE_NAME}`):
  - pixel screen: list `$SCREEN` (0xRRGGBB a pixel, rows from the top), `$SCREEN_W` `$SCREEN_H`, change `$SCREEN_FRAME` to show
  - a file from the viewer: `$FILE_OPEN` = 1 (or ".png,.jpg"), list `$FILE` (bytes), `$FILE_NAME`, `$FILE_N`, signal "$FILE"
  - socket: `$SOCKET_URL` (ws/wss/http), `$SOCKET_STATE` (2 = open), `$SOCKET_SAY` / `$SOCKET_TEXT` `$SOCKET_TEXT_N`, bytes: list `$SOCKET_OUT` + `$SOCKET_SEND` = 1, list `$SOCKET_IN` `$SOCKET_N`
  - screen capture: `$CAPTURE_ON` = 1, list `$CAPTURE`, `$CAPTURE_N` `$CAPTURE_W` `$CAPTURE_Q` `$CAPTURE_FPS`

## Test it
`play` runs on a fast runtime by itself for such a work. `--rclick x,y@t` `--mclick x,y@t` `--wheel n@t` `--keys rmb@1-2`. In `--test`: `rclick X Y|"obj"`, `mclick`, `wheel N`, `press|hold|down|up lmb|rmb|mmb`, and after `lock mouse` each `move X Y` turns into `mouse.dx/dy`.
Mouse lock also works in play's hidden browser (a stand-in; `--move` = movement). Headless runs do not do files, sockets, capture, saves or the pixel screen: check those with `--shot`.
