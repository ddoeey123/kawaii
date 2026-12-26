# Engine: ticks, calls, clones, speed, size limits
- Per 1/60 s tick the current scene's object code runs in order. A loop pass yields a tick; if/set/function call don't.
- Calls and recursion finish in the same tick (depth: hundreds): heavy math -> recursive function. Loops inside functions still yield.
- `send` doesn't wait; `send_wait` waits for all receivers. Receivers run concurrently: set variables before sending.
- `and`/`or` evaluate both sides: nest ifs for index guards (lint `and-or-guard`).
- A run error stops everything: reading or writing outside 1..len (so any index of an empty list), `del` past the end, `insert` at 0 or past len+1, `char`/`substr` outside the text. `play` prints `errors:` plus a `hint:`; an earlier object can read a list that a later object fills in the same tick.
- A list keeps 5000 items (lint `list-limit` for data files); `add` past that silently drops the oldest from the front (measured).
- Stop button restores all vars/objects, so no init code.
- Earlier declaration = drawn on top; clones appear just behind the original; a new clone's `on clone` runs the same tick. 360 clones per object (class/object.js).
- `size = n` sets average of w,h in px; reset size after changing to a different-sized shape if needed.
- First scene never fires `on scene`.
## Speed
- Decimal maths: on the normal engine it costs little next to the variable write it feeds (reduce writes first, then repeated sums); on tessvm and the accelerator it is the main cost (integers ~3x faster). Bother only when calc passes half a frame.
- Many per-tick values: list slots beat variables. Measured per block in one tick on the normal engine (relative): a variable write (`$g += 1`) costs about 5x a list item write; an arithmetic assignment, a function call and a list read cost only a little more than the variable write they contain; an empty loop pass is cheapest. In hot code keep state in lists and write each variable once per tick.
- Per-tick brightness/color effects on big pictures are slow; transparency is cheap.
- Show a big picture a few ticks before it matters.
- Don't give hundreds of clones their own busy `forever`; idle ones `wait until`.
- Redraw brush only when something changed.
- `play` calc= is script time per frame only (60 fps = 16.7ms a frame, drawing extra); `play --fps` measures the real rate in a window.
- On tessvm (and the accelerator for a tessvm work) `timer` counts frames, not the clock: a work that detects its own slowdown must use the `date` block.
- Finite loop in one tick: `nodelay` (help recipes).
## Size/audio
Upload limit 50 MiB; mp3.
