// the last `--without` search of each scene and object, kept with the work: while it got to its goal, `build` refuses.
// A check made on a changed copy of the work counts the same
import fs from 'node:fs';
import path from 'node:path';
import { parseConds } from './runner/reach.js';

const file = (dir) => path.join(dir, '.kawai', 'without.json');
const read = (dir) => {
    try { return JSON.parse(fs.readFileSync(file(dir), 'utf8')); } catch { return []; }
};
const write = (dir, list) => {
    if (!list.length && !fs.existsSync(file(dir))) return;
    fs.mkdirSync(path.dirname(file(dir)), { recursive: true });
    fs.writeFileSync(file(dir), JSON.stringify(list));
};

/** a goal about where something is, here: a goal in another scene (`scene=Stage 3`) may well be reached without */
export function positional(goal, scene) {
    const conds = parseConds(goal);
    if (conds.some((c) => c.scene !== undefined && c.scene !== scene)) return false;
    return conds.some((c) => c.on || [...(c.expr?.refs ?? [])].some((r) => /\.[xy]$/.test(r)));
}

/** `found`: what launched the player there; null = the search did not reach the goal */
export function note(dir, { scene, without, goal }, found) {
    if (!positional(goal, scene)) return;
    // a way that is closed now also answers what a copy showed for this scene
    const rest = read(dir).filter((e) => e.scene !== scene || (e.without !== without && !(e.copy && found === null)));
    write(dir, [...rest, { scene, without, goal, found }]);
}

/** the same for a search made in a changed copy (`copy`: its folder name) */
export function noteCopy(dir, { scene, copy, goal }, found) {
    if (!positional(goal, scene)) return;
    const rest = read(dir).filter((e) => e.scene !== scene || !e.copy || (found !== null && e.copy !== copy));
    write(dir, found === null ? rest : [...rest, { scene, copy, goal, found }]);
}

const built = (dir) => {
    try { return fs.readdirSync(path.join(dir, '.kawai', 'builds')).length > 0; } catch { return false; }
};
const source = (dir) => {
    try { return fs.readFileSync(path.join(dir, 'work.kw'), 'utf8').replace(/\r\n/g, '\n').split('\n'); } catch { return null; }
};
const title = (lines) => lines.find((l) => /^name\s/.test(l))?.trim();

/** lines of `a` that `b` does not have */
function missing(a, b) {
    const left = new Map();
    for (const l of b) left.set(l.trim(), (left.get(l.trim()) ?? 0) + 1);
    return a.filter((l) => {
        const n = left.get(l.trim()) ?? 0;
        if (n) left.set(l.trim(), n - 1);
        return !n;
    }).length;
}

/** the built work this folder is a slightly changed copy of: never built itself, inside or beside it, same name */
export function originalOf(dir) {
    const me = path.resolve(dir);
    const copy = source(me);
    if (!copy || !title(copy) || built(me)) return null;
    const parent = path.dirname(me);
    let around = [parent];
    try { around = around.concat(fs.readdirSync(parent, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(parent, d.name))); } catch {}
    return around.find((other) => {
        if (other === me || !built(other)) return false;
        const lines = source(other);
        if (!lines || title(lines) !== title(copy)) return false;
        const changed = missing(lines, copy) + missing(copy, lines);
        return changed > 0 && changed <= 12;
    }) ?? null;
}

/** the other scenes `without` is in that no search has looked at yet */
export function unsearched(dir, project, without) {
    const seen = new Set(read(dir).filter((e) => e.without === without).map((e) => e.scene));
    const names = without.split(',').map((n) => n.trim());
    const holding = new Set(project.objects.filter((o) => names.includes(o.name)).map((o) => o.scene));
    return (project.scenes ?? []).filter((s) => holding.has(s.id) && !seen.has(s.name)).map((s) => s.name);
}

/** the searches that still stand in the way; ones about a scene or object the work no longer has are dropped */
export function blocked(dir, project) {
    const scenes = new Set((project.scenes ?? []).map((s) => s.name));
    const objects = new Set(project.objects.map((o) => o.name));
    return read(dir).filter((e) => e.found !== null && scenes.has(e.scene) && (e.copy || e.without.split(',').every((n) => objects.has(n.trim()))));
}
