// Where a person's drag leaves things: a little off the grid. Applied only to what the author did not position
// (new objects, new variable boxes); the same input always gives the same result.
export const seed = (text) => {
    let h = 2166136261;
    for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return () => {
        h = (h + 0x6d2b79f5) | 0;
        let t = Math.imul(h ^ (h >>> 15), 1 | h);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
};
export const between = (rnd, lo, hi) => lo + rnd() * (hi - lo);

/** a new object's entity: rests a little off the grid, resized by a drag */
export function touch(e, { textBox, name }) {
    // what fills the stage was snapped to it: moving or shrinking it would leave a gap at an edge
    if (e.width * Math.abs(e.scaleX ?? 1) >= 479 && e.height * Math.abs(e.scaleY ?? 1) >= 269) return;
    const rnd = seed(`entity ${name}`);
    e.x = Math.round((e.x + between(rnd, -0.4, 0.4)) * 100) / 100;
    e.y = Math.round((e.y + between(rnd, -0.4, 0.4)) * 100) / 100;
    if (!textBox) {
        const k = 1 + between(rnd, -0.004, 0.004);
        e.scaleX = Math.round(e.scaleX * k * 1e4) / 1e4;
        e.scaleY = Math.round(e.scaleY * k * 1e4) / 1e4;
    }
}

/** new variable boxes: about half were dragged a few pixels from the editor's grid spot */
export function box(variable, force = false) {
    const rnd = seed(`box ${variable.name}`);
    if (!force && rnd() >= 0.55) return false;
    variable.x = Math.round((variable.x + between(rnd, -5, 5)) * 10) / 10;
    variable.y = Math.round((variable.y + between(rnd, -4, 4)) * 10) / 10;
    return true;
}
