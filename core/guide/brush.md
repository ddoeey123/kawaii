# Brush: lines, fills, drawing layers, per-frame drawing
- A line: `start_drawing` (pen_down), move, `stop_drawing`. `brush_erase_all` erases only this object's drawing. Hidden objects still draw.
- The drawing lives at its object's layer: objects declared before (in front of) the drawing object cover it, objects declared after are covered by it.
- Effects (`fx(transparency, ..)`) do not touch pen drawings (a fill stays fully opaque, measured on the normal engine and the fast runtimes): a translucent shadow or glow is a box/circle/ellipse object (`circle W H #rrggbb`) with `fx(transparency, n)` in `on run`, or a fill colour mixed with the background by hand.
- Translucent pen: `pen_alpha(0..100)` (100 = invisible) works on lines and fills; set it back to 0 after.
- A thick short line is a rectangle. Settings: `set_thickness(n)` `set_color("#f00")` `set_fill_color` `start_fill` `stop_fill`.
- A fill polygon starts at the pen's current position: `goto` its first corner BEFORE `start_fill`, or a slanted wedge appears from wherever the pen was (verified).
- Draw a whole frame in ONE tick (recursion or nodelay) or it flickers. Keep static and moving drawings in separate objects.
- Per-tick cost: many stamps/lines every tick is the slow part; compute shared values once per tick and redraw only what changed.
