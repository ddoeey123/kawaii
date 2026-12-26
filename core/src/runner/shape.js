// The one report shape both fast runtimes produce. `shape` and the runtimes' `collect` / `errorsOf` are pure functions of their
// arguments: they run in the worker (node mode) and are sent as source text into the page (browser mode).
export function shape(raw, full) {
    const round = (n) => Math.round(n * 10) / 10;
    // (the timer keeps its thousandths: to a tenth, `until timer >= 2.25` would pass early)
    // long decimals as the normal engine shows them
    const short = (x) => {
        // tessvm keeps booleans as TRUE / FALSE; the normal engine and the Cojam accelerator say true / false
        if (x === 'TRUE' || x === 'FALSE') return x.toLowerCase();
        const text = typeof x === 'number' && !Number.isInteger(x) ? String(x) : x;
        return typeof text === 'string' && /^-?\d+\.\d{4,}$/.test(text) ? String(Math.round(Number(text) * 100) / 100) : x;
    };
    const vars = {};
    for (const v of raw.vars) if (!full || !v.owner) vars[v.owner && !full ? `${v.owner}.${v.name}` : v.name] = v.list ? v.value.map(short) : short(v.value);
    const objects = raw.objects.map((o) => {
        const row = { name: o.name, x: round(o.x), y: round(o.y), size: round(o.size), visible: o.visible };
        if (o.text !== undefined) row.text = o.text;
        else row.picture = o.picture;
        if (o.clones.length) {
            row.clones = o.clones.length;
            const shown = o.clones.filter((c) => c.visible);
            row.cloneInfo = `visible ${shown.length}: ${shown.slice(0, 5).map((c) => `(${round(c.x)},${round(c.y)})`).join(' ')}`;
        }
        if (full) {
            Object.assign(row, { w: round(o.w), h: round(o.h), rot: round(o.rot), dir: round(o.dir), all: o.clones.map((c) => ({ x: round(c.x), y: round(c.y), visible: c.visible })), vars: {} });
            for (const v of raw.vars) if (v.owner === o.name) row.vars[v.name] = v.list ? v.value.map(short) : short(v.value);
        }
        return row;
    });
    return { ticks: raw.ticks, running: raw.running, timer: Math.round(raw.timer * 1000) / 1000, scene: raw.scene, vars, objects };
}

/** Math.random for a check run: the same numbers from the same seed, so a failure can be seen again */
export function seeded(seed) {
    let t = seed >>> 0;
    return () => { t = (t + 0x6d2b79f5) >>> 0; let x = Math.imul(t ^ (t >>> 15), 1 | t); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}

/** `fn.toString()` with the name kept, for sending into a page */
export const source = (fn) => fn.toString();
