// Can the goal be reached with the keyboard? A seeded random search over held keys on the fast runtime: it keeps every
// new situation it has seen with the keys that led there, and continues from the promising ones. Works for any game
// steered by keys (platformer, maze, dodge); it knows nothing about the rules, only the screen and the variables.
export const CHUNK = 12; // ticks (0.2 s), the usual length of one key choice
const LENGTHS = [3, 6, 12, 12, 24, 24]; // multiples of 3 ticks: exact in seconds with two decimals

import { compileExpr, evaluate } from '../scenario.js';

const NAME = String.raw`[\p{L}_?][\p{L}\p{N}_?]*`;

/** "$stars>=1 and \"ball\".y > 50, scene=End" -> the parts that must all hold. Anything that could never hold is refused here,
 *  not searched for: `known` = { variables, objects, scenes } of the work. */
export function parseConds(text, known) {
    // `"obj" on X,Y`: on top of whatever is placed at X,Y (the comma there is not a separator)
    const source = String(text).replace(/\bon\s+(-?[\d.]+)\s*,\s*(-?[\d.]+)/g, 'on $1|$2');
    return source.split(/\s*(?:,|&&|\band\b)\s*(?=(?:[^"]*"[^"]*")*[^"]*$)/).filter(Boolean).map((part) => {
        const on = /^\s*(?:"([^"]*)"|([\p{L}_?][\p{L}\p{N}_?]*))\s+on\s+(-?[\d.]+)\|(-?[\d.]+)\s*$/u.exec(part);
        if (on) {
            const name = on[1] ?? on[2];
            if (known && !known.objects.includes(name)) throw new Error(`--reach: no object named ${name}`);
            return { text: part.replace('|', ','), on: { name, x: Number(on[3]), y: Number(on[4]) } };
        }
        const scene = /^\s*scene\s*==?\s*"?(.*?)"?\s*$/.exec(part);
        if (scene) {
            if (known && !known.scenes.includes(scene[1])) throw new Error(`--reach: no scene named ${scene[1]} (scenes: ${known.scenes.join(', ')})`);
            return { text: part, scene: scene[1] };
        }
        // `coins=5` is `$coins=5`, `player.x>200` is `"player".x>200`
        const code = part.replace(new RegExp(`^\\s*(${NAME})\\.(x|y)(?![\\p{L}\\p{N}_])`, 'u'), '"$1".$2').replace(new RegExp(`^\\s*(${NAME})(?=\\s*[<>=!])`, 'u'), '$$"$1"');
        const expr = compileExpr(code);
        // a word that means nothing would make the condition false for ever, not an error
        try { evaluate(expr, { scene: '', timer: 0, vars: {}, objects: [] }); } catch (e) { if (e instanceof ReferenceError) throw new Error(`--reach: cannot read '${part}' (${e.message}). name=value, "obj".y>50, scene=NAME`); }
        for (const ref of expr.refs) {
            if (!known) break;
            if (ref.startsWith('$') && !known.variables.includes(ref.slice(1))) throw new Error(`--reach: no variable named ${ref.slice(1)} (there are: ${known.variables.join(', ')})`);
            const object = /^"((?:[^"\\]|\\.)*)"/.exec(ref);
            if (object && !known.objects.includes(object[1])) throw new Error(`--reach: no object named ${object[1]}`);
        }
        const sides = /^(.*?)\s*(>=|<=|>|<)\s*(.*)$/.exec(code);
        return { text: part, expr, up: sides && (sides[2][0] === '>' ? 1 : -1), side: sides && compileExpr(sides[1]) };
    });
}

/** the state as the condition language reads it */
const view = (raw) => ({
    scene: raw.scene,
    timer: raw.timer,
    vars: Object.fromEntries(raw.vars.filter((v) => !v.owner).map((v) => [v.name, v.value])),
    objects: raw.objects.map((o) => ({ ...o, all: o.clones, vars: Object.fromEntries(raw.vars.filter((v) => v.owner === o.name).map((v) => [v.name, v.value])) })),
});
/** a name that is not there now (another scene, a hidden object) is just "not yet" */
const read = (expr, raw) => { try { return evaluate(expr, view(raw)); } catch { return undefined; } };
const holds = (raw, c, was, now) => (c.on ? standsOn(raw, c.on, was, now) : c.scene !== undefined ? raw.scene === c.scene : Boolean(read(c.expr, raw)));

/** every visible object and clone, with its size */
const things = (raw) => raw.objects.filter((o) => o.text === undefined).flatMap((o) => [o, ...o.clones.map((c) => ({ ...c, name: o.name }))]).filter((t) => t.visible);

/** what `on X,Y` means: the thing whose centre is there, else one with a top edge through that point */
function spot(raw, on) {
    const others = things(raw).filter((t) => t.name !== on.name);
    return others.find((t) => Math.abs(t.x - on.x) <= 2 && Math.abs(t.y - on.y) <= 2)
        ?? others.find((t) => Math.abs(t.x - on.x) <= t.w / 2 && Math.abs(t.y + t.h / 2 - on.y) <= 2);
}

/** it landed on the thing at X,Y: pushed up off its top, or lying still on it (`was`, `now`: place and speed a tick apart) */
function standsOn(raw, on, was, now) {
    const me = raw.objects.find((o) => o.name === on.name && o.visible);
    const it = me && spot(raw, on);
    const prev = was?.get(on.name);
    const cur = now?.get(on.name);
    if (!it || !prev || !cur || prev.dy === null || cur.dy === null) return false;
    const pushed = cur.dy - prev.dy > 1 && prev.dy <= 0.6;
    const still = Math.abs(cur.dy) < 0.01 && Math.abs(prev.dy) < 0.01;
    if (!pushed && !still) return false;
    const at = pushed ? prev : cur;
    const gap = at.y - me.h / 2 - (it.y + it.h / 2);
    return Math.abs(at.x - it.x) < (it.w + me.w) / 2 - 0.5 && (pushed ? gap >= -16 && gap <= 3 : Math.abs(gap) <= 2);
}

/** "plat"(x,y): the thing right under `me`, if any */
function under(raw, me) {
    const gap = (t) => Math.abs(me.y - me.h / 2 - (t.y + t.h / 2));
    const it = things(raw).filter((t) => t.name !== me.name && Math.abs(me.x - t.x) < (t.w + me.w) / 2 && gap(t) <= 16).sort((a, b) => gap(a) - gap(b))[0];
    return it ? `${it.name}(${Math.round(it.x)},${Math.round(it.y)})` : '';
}

/** the objects a goal is about */
const heroNames = (conds) => [...new Set([...conds.flatMap((c) => (c.on ? [c.on.name] : [])), ...conds.flatMap((c) => [...(c.expr?.refs ?? [])]).map((r) => /^"((?:[^"\\]|\\.)*)"/.exec(r)?.[1])].filter(Boolean))];

/** what the whole search got to, so a miss says where to look (`dump`/`merge`: several searches, one report) */
export function tracker() {
    const scenes = new Set();
    // object -> (x in 8px bins -> highest y)
    const tops = new Map();
    const vars = new Map();
    const objects = new Map();
    const widen = (map, key, value) => {
        const r = map.get(key);
        if (!r) map.set(key, [value, value]);
        else if (value < r[0]) r[0] = value;
        else if (value > r[1]) r[1] = value;
    };
    return {
        dump: () => ({ scenes: [...scenes], vars: [...vars], objects: [...objects], tops: [...tops].map(([n, m]) => [n, [...m]]) }),
        merge(d) {
            for (const name of d.scenes) scenes.add(name);
            for (const [key, [lo, hi]] of d.vars) { widen(vars, key, lo); widen(vars, key, hi); }
            for (const [key, [lo, hi]] of d.objects) { widen(objects, key, lo); widen(objects, key, hi); }
            for (const [name, column] of d.tops) {
                const mine = tops.get(name) ?? tops.set(name, new Map()).get(name);
                for (const [bin, y] of column) if (!(mine.get(bin) >= y)) mine.set(bin, y);
            }
        },
        /** the object that went furthest sideways: most likely the one being steered */
        furthest() {
            const span = ([key, r]) => (key.endsWith('\nx') ? r[1] - r[0] : -1);
            const best = [...objects].sort((a, b) => span(b) - span(a))[0];
            return best && span(best) > 20 ? best[0].split('\n')[0] : null;
        },
        see(s) {
            scenes.add(s.scene);
            for (const v of s.vars) if (!v.list && !v.owner && v.value !== '' && Number.isFinite(Number(v.value))) widen(vars, v.name, Number(v.value));
            for (const o of s.objects) {
                if (!o.visible) continue;
                widen(objects, `${o.name}\nx`, Math.round(o.x));
                widen(objects, `${o.name}\ny`, Math.round(o.y));
                const column = tops.get(o.name) ?? tops.set(o.name, new Map()).get(o.name);
                if (Math.abs(o.x) > 240) continue;
                const bin = Math.floor(o.x / 8);
                const y = Math.round(o.y);
                if (!(column.get(bin) >= y)) column.set(bin, y);
            }
        },
        text(named = []) {
            const moved = [...new Set([...objects.keys()].map((k) => k.split('\n')[0]))].filter((n) => ['x', 'y'].some((a) => { const r = objects.get(`${n}\n${a}`); return r[1] - r[0] > 20; }));
            const changed = [...vars].filter(([, r]) => r[0] !== r[1]);
            // the object the goal is about, else the one that went furthest sideways
            const span = (n) => { const r = objects.get(`${n}\nx`); return r[1] - r[0]; };
            const heroes = named.filter((n) => tops.has(n));
            if (!heroes.length && moved.length) heroes.push([...moved].sort((a, b) => span(b) - span(a))[0]);
            const columns = heroes.filter((n) => span(n) > 20).slice(0, 2).map((n) => {
                const bins = [...tops.get(n)].sort((a, b) => a[0] - b[0]);
                const lo = bins[0][0] * 8;
                const width = Math.max(40, 8 * Math.ceil((bins.at(-1)[0] * 8 + 8 - lo) / 96));
                const best = new Map();
                for (const [bin, y] of bins) { const c = Math.floor((bin * 8 - lo) / width); if (!(best.get(c) >= y)) best.set(c, y); }
                return `\nhighest y "${n}" got to in each x column, so far: ${[...best].map(([c, y]) => `${lo + c * width}..${lo + (c + 1) * width}: ${y}`).join(' | ')}`;
            });
            return [
                `scenes ${[...scenes].join(', ')}`,
                ...changed.slice(0, 6).map(([n, r]) => `${n} ${r[0]}..${r[1]}`),
                ...moved.slice(0, 4).map((n) => `"${n}" x ${objects.get(`${n}\nx`).join('..')} y ${objects.get(`${n}\ny`).join('..')}`),
            ].join('; ') + columns.join('');
        },
    };
}

/** keys: [{name, code}]; conds: [{name, value}] that must all hold. Returns the key choices (per chunk) that reach them, or the best seen. */
export function search(vm, { conds: wanted, keys, seconds, maxChunks = 600, seed: from = 1, launchers = false }, start = () => vm.start()) {
    // `map` (or `map "name"`): no goal, only how far and how high the search gets
    const mapping = /^map(?:\s+"?([^"]*)"?)?$/.exec(wanted);
    const conds = mapping ? [] : parseConds(wanted);
    const byName = (n) => keys.find((k) => k.name === n);
    const moves = keys.filter((k) => k.name === 'left' || k.name === 'right');
    const actions = [[], ...keys.map((k) => [k]), ...moves.flatMap((m) => ['up', 'space'].map(byName).filter(Boolean).map((j) => [m, j]))];
    let seed = from;
    const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
    let held = [];
    const hold = (next) => {
        for (const k of held) if (!next.includes(k)) vm.key('up', k.code);
        for (const k of next) if (!held.includes(k)) vm.key('down', k.code);
        held = next;
    };
    // a position is judged where the search starts (a goal that names a scene says otherwise), and only a few ticks after
    // a scene change: half-reset objects of the new scene must not count
    const placed = conds.some((c) => c.on || (c.expr && [...c.expr.refs].some((r) => r.startsWith('"')))) && !conds.some((c) => c.scene !== undefined);
    // where everything was one tick ago and how fast it moved up or down, for the `on` goals
    let before = null;
    const track = (state) => new Map(state.objects.map((o) => { const p = before?.get(o.name); return [o.name, { x: o.x, y: o.y, dy: p ? o.y - p.y : null }]; }));
    let home = null;
    let where = null;
    let settled = 0;
    const goalScene = conds.find((c) => c.scene !== undefined)?.scene;
    const done = (state) => {
        settled = state.scene === where ? settled + 1 : 0;
        where = state.scene;
        const was = before;
        before = track(state);
        if (placed && (state.scene !== home || settled < 3)) return false;
        // was anything ever at an `on` spot? if not, a miss says nothing about the way there
        for (const c of conds) {
            if (!c.on || c.on.seen || (goalScene && state.scene !== goalScene) || settled < 3) continue;
            if (spot(state, c.on)) c.on.seen = true;
            else c.on.there ??= things(state).filter((t) => t.name !== c.on.name);
        }
        return conds.every((c) => holds(state, c, was, before));
    };
    // with `launchers`: how high each thing that pushes the player up gets it, and where the `on` target's top is
    const height = () => {
        for (const c of conds) {
            const m = /^\s*"?([\p{L}\p{N}_?]+)"?\.y\s*>=?\s*(-?[\d.]+)\s*$/u.exec(c.text);
            if (m) return { name: m[1], land: Number(m[2]) };
        }
        return null;
    };
    const gate = launchers ? conds.find((c) => c.on)?.on ?? height() : null;
    const launches = new Map();
    let target = null;
    let flight = { from: '', y: null, rise: 0, x: 0 };
    const follow = (state) => {
        const me = state.objects.find((o) => o.name === gate.name && o.visible);
        if (!me || (goalScene ? state.scene !== goalScene : placed && state.scene !== home)) { flight = { from: '', y: null, rise: 0, x: 0 }; return; }
        if (!target && gate.land !== undefined) target = { hero: gate.name, key: '', land: gate.land };
        if (!target) {
            const it = spot(state, gate);
            if (it) target = { hero: gate.name, key: `${it.name}(${Math.round(it.x)},${Math.round(it.y)})`, land: it.y + it.h / 2 + me.h / 2 };
        }
        const next = flight.y === null ? 0 : me.y - flight.y;
        if (flight.y !== null && next - flight.rise > 1 && flight.rise <= 0.6) flight.from = under(state, { ...me, x: flight.x, y: flight.y });
        if (flight.from && !(launches.get(flight.from) >= me.y)) launches.set(flight.from, me.y);
        flight = { from: flight.from, y: me.y, rise: next, x: me.x };
    };
    let first = null;
    /** ticks run into this stretch when the goal held, else 0. `watch`: note the motion of its last two ticks */
    const step = (action, length, check, watch) => {
        hold(actions[action]);
        for (let i = 0; i < length && vm.running(); i++) {
            vm.tick();
            if (vm.outOfRange?.()) break;
            if (gate) follow(vm.state(null));
            if (check) { if (done(vm.state(null)) && !first) return i + 1; }
            else if (watch && i >= length - 2) before = track(vm.state(null));
        }
        return 0;
    };
    const cellOf = (s) => `${s.scene}|${s.objects.filter((o) => o.visible).map((o) => `${o.name}:${Math.round(o.x / 8)},${Math.round(o.y / 8)}`).join(';')}|${s.vars.filter((v) => !v.list).map((v) => (Number.isFinite(Number(v.value)) ? Math.round(Number(v.value)) : v.value)).join(',')}`;
    // progress: conditions met, how far a compared value has got, and things that were there at the start and are gone
    // now (collected, opened, beaten). Cells that are further are continued more often.
    const initial = new Map();
    const score = (s) => {
        // per scene, as first seen there: names repeat between scenes, and --scene starts somewhere else
        if (!initial.has(s.scene)) initial.set(s.scene, s.objects.filter((o) => o.visible).map((o) => o.name));
        const gone = s.objects.filter((o) => !o.visible && initial.get(s.scene).includes(o.name)).length;
        return Math.min(9, gone) * 100 + conds.reduce((sum, c) => sum + (holds(s, c) ? 1000 : c.side ? c.up * Math.max(-999, Math.min(999, Number(read(c.side, s)) || 0)) : 0), 0);
    };
    const seen = tracker();
    // where it was pushed up on the way there: where to look when it should not have been possible
    const route = (path, name) => {
        hold([]);
        vm.stop();
        start();
        const points = [];
        let tick = 0;
        let before = null;
        let rise = 0;
        let scene = null;
        for (const [a, n] of path) {
            hold(actions[a]);
            for (let i = 0; i < n && vm.running(); i++) {
                vm.tick();
                tick++;
                const s = vm.state(null);
                scene ??= s.scene;
                const o = s.scene === scene && s.objects.find((x) => x.name === name && x.visible);
                if (!o) continue;
                // a push upward (the vertical speed goes up, which gravity never does): a landing, a bounce or a jump
                const next = before ? o.y - before.y : 0;
                if (before && next - rise > 1 && rise <= 0.6) points.push({ tick: tick - 1, x: before.x, y: before.y, on: under(s, { ...o, x: before.x, y: before.y }) });
                rise = next;
                before = { x: o.x, y: o.y };
            }
        }
        if (!points.length) return '';
        const show = (p) => `${Math.round(p.tick / 6) / 10}s (${Math.round(p.x)},${Math.round(p.y)})${p.on ? ` on ${p.on}` : ''}`;
        return `"${name}" was pushed up (landed, bounced or jumped) at: ${points.length > 10 ? '.. ' : ''}${points.slice(-10).map(show).join(' > ')}${before ? ` > ends (${Math.round(before.x)},${Math.round(before.y)})` : ''}`;
    };
    const restart = (path) => {
        hold([]);
        vm.stop();
        start();
        home ??= vm.state(null).scene;
        where = null;
        before = null;
        flight = { from: '', y: null, rise: 0, x: 0 };
        path.forEach(([a, n], i) => step(a, n, false, i === path.length - 1));
        where = vm.state(null).scene;
        settled = 3;
    };
    const shown = (path) => path.map(([a, n]) => ({ keys: actions[a].map((k) => k.name), ticks: n }));
    const began = Date.now();
    restart([]);
    const root = { path: [], score: score(vm.state(null)), visits: 0 };
    const cells = new Map([[cellOf(vm.state(null)), root]]);
    const all = [root];
    let best = root;
    let tries = 0;
    while (Date.now() - began < seconds * 1000 && !(tries > 300 && all.length === 1)) {
        const pool = rnd(10) < 6 ? all.filter((c) => c.score === best.score) : all;
        let from = pool[rnd(pool.length)];
        for (let i = 0; i < 7; i++) {
            const other = pool[rnd(pool.length)];
            if (other.visits < from.visits) from = other;
        }
        from.visits++;
        tries++;
        restart(from.path);
        const path = [...from.path];
        let action = rnd(actions.length);
        let ticks = path.reduce((sum, [, n]) => sum + n, 0);
        for (let i = 0; i < 10 && vm.running() && ticks < maxChunks * CHUNK; i++) {
            if (rnd(10) < 3) action = rnd(actions.length);
            const length = LENGTHS[rnd(LENGTHS.length)];
            const hit = step(action, length, !mapping);
            // this way stops the work in Entry: a dead end
            if (vm.outOfRange?.()) break;
            path.push([action, hit || length]);
            ticks += hit || length;
            const state = vm.state(null);
            seen.see(state);
            const key = cellOf(state);
            if (hit || !cells.has(key)) {
                const cell = { path: [...path], score: score(state), visits: 0 };
                cells.set(key, cell);
                all.push(cell);
                if (cell.score > best.score) best = cell;
                if (hit) {
                    const named = heroNames(conds);
                    const name = named[0] ?? seen.furthest();
                    const how = name ? route(cell.path, name) : '';
                    hold([]);
                    const found = { reached: true, ticks, route: how, path: shown(cell.path), tries, cells: all.length };
                    if (!gate) return found;
                    first = found;
                    // the route replay moved the work: start this way again from the next pick
                    break;
                }
            }
        }
    }
    hold([]);
    if (first) return { ...first, tries, target, launches: [...launches] };
    const empty = conds.find((c) => c.on && !c.on.seen && c.on.there)?.on;
    const far = (t) => Math.hypot(t.x - empty.x, t.y - empty.y);
    const missing = empty && `--reach: nothing is ever at ${empty.x},${empty.y}. give the centre of what "${empty.name}" should stand on (its \`at\` line) or a point on its top. nearest: ${empty.there.sort((a, b) => far(a) - far(b)).slice(0, 4).map((t) => `${t.name} centre ${Math.round(t.x)},${Math.round(t.y)} top ${Math.round(t.y + t.h / 2)}`).join('; ')}`;
    return { missing, reached: false, score: best.score, path: shown(best.path), tries, cells: all.length, home: placed ? home : null, dump: seen.dump(), named: mapping?.[1] ? [mapping[1]] : heroNames(conds) };
}

/** the choices as the text `play --keys` takes: one held stretch per part */
/** `end`: the moment the goal held; keys are let go no later, so a replay stops there too */
export function keyScript(path, end = Infinity) {
    const parts = [];
    const since = new Map();
    let tick = 0;
    const at = () => Math.round(tick * (100 / 60)) / 100;
    for (let i = 0; i <= path.length; i++) {
        const now = new Set(path[i]?.keys ?? []);
        for (const [k, from] of since) if (!now.has(k)) { parts.push({ from, text: `${k}@${from}-${Math.min(at(), end)}` }); since.delete(k); }
        for (const k of now) if (!since.has(k)) since.set(k, at());
        tick += path[i]?.ticks ?? 0;
    }
    return parts.sort((a, b) => a.from - b.from).map((p) => p.text).join(',');
}
