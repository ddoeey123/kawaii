# Text box: size, width, colour, effects
- `font "72px .."` is the drawn px (scale 1). `size n` = (drawn w + h)/2 px of the CURRENT text, not a percent. To grow or shrink by percent: `scale = 150` (of the size it had before).
- A text box is as wide as its text and `at x y` is its centre, so it grows and shrinks around that point when the text changes: its right edge is x + width/2. Keep the longest text it will show inside the stage (+-240), a box near an edge is cut off otherwise. `write(..)` changes the text at once and keeps the scale, so `size` changes with it: one `size` value is a different scale for different texts. For size changes, read `size` after the write and scale from that.
- A label whose text changes stays put with `align left`: `at`'s x is then its left edge (`align right`: its right edge), not the centre.
- No effect blocks (`fx`, brightness, transparency ...): a text box has no effect layer, the call raises a runtime error and the whole project stops and resets. Fades/flashes need a box/circle/picture object.
- Colour at run time: `text_color_set(..)`.
