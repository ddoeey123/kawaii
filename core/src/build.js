// compile → lint → open in the real engine (verify, tidy new code, measure) → write .ent
import fs from 'node:fs';
import path from 'node:path';
import { compile, shape } from './compile.js';
import { check } from './check.js';
import { product } from './product.js';
import { readEnt, writeEnt } from './ent.js';
import { explain } from './hints.js';
import { openEngine, engineUnavailable } from './engine.js';
import * as history from './history.js';
import { slim, stripped } from './slim.js';
import { limitNote } from './limits.js';

export function load(dir) {
    const base = history.latest(dir);
    return compile(dir, { base: base ? readEnt(base) : null });
}

const parse = (s) => JSON.parse(s || '[]');

const hit = (a, b) => a.x + a.dx < b.x + b.dx + b.w && b.x + b.dx < a.x + a.dx + a.w
    && a.y + a.dy < b.y + b.dy + b.h && b.y + b.dy < a.y + a.dy + a.h;

/** indexes of threads that would cover another one */
export function overlapping(boxes) {
    return boxes.flatMap((a, i) => (boxes.some((b, j) => i !== j && hit(a, b)) ? [i] : []));
}

/**
 * Put new or changed threads where they cover nothing. Threads the author did not touch never
 * move. When every thread is new, the editor's own "tidy code" places them.
 */
async function place(engine, object, changed) {
    const threads = parse(object.script);
    let boxes = await engine.call('boxes', object.id);
    if (changed.length === threads.length) {
        const places = (await engine.call('align', [object.id], [])).objects[object.id];
        places.forEach(([x, y], i) => Object.assign(boxes[i], { x, y }));
    }
    const settled = boxes.filter((_, i) => !changed.includes(i));
    for (const i of changed) {
        const box = boxes[i];
        for (let other = settled.find((s) => hit(box, s)); other; other = settled.find((s) => hit(box, s))) {
            box.y = Math.ceil(other.y + other.dy + other.h + 15 - box.dy);
        }
        settled.push(box);
        Object.assign(threads[i][0], { x: box.x, y: box.y });
    }
    // a product may adjust the first layout of a new object (it only moves threads apart)
    if (changed.length === threads.length) product.arrange?.(threads.map((t) => t[0]), object.id);
    object.script = JSON.stringify(threads);
}

async function finish(built, signal) {
    const { project, files, fresh, layout, newVariables } = built;
    const engine = await openEngine({ project, files, scale: 1, signal });
    try {
        for (const object of project.objects) {
            if (layout.has(object.id)) await place(engine, object, layout.get(object.id));
        }
        for (const { source, thumb } of fresh) {
            const small = await engine.call('raster', `/${source}`, 96);
            if (small) files.set(thumb, Buffer.from(small.split(',')[1], 'base64'));
            // the editor keeps a png next to every uploaded svg
            if (source.endsWith('.svg')) {
                const full = await engine.call('raster', `/${source}`, 0);
                if (full) files.set(source.replace(/svg$/, 'png'), Buffer.from(full.split(',')[1], 'base64'));
            }
        }
        // the engine must hand back every block it was given
        const loaded = JSON.parse(await engine.call('exportProject'));
        for (const object of project.objects) {
            const got = loaded.objects.find((o) => o.id === object.id);
            const before = parse(object.script).filter((t) => t.length);
            if (!got || shape(parse(got.script).filter((t) => t.length)) !== shape(before)) {
                throw new Error(`engine did not read '${object.name}' code back unchanged`);
            }
            if (object.objectType === 'textBox' && !object.entity.lineBreak) {
                Object.assign(object.entity, { width: got.entity.width, height: got.entity.height, regX: got.entity.regX, regY: got.entity.regY });
            }
        }
        // new variable boxes get the spot the editor gives them
        for (const variable of project.variables) {
            if (!newVariables.has(variable.id)) continue;
            const got = loaded.variables.find((v) => v.id === variable.id);
            if (got) Object.assign(variable, { x: got.x, y: got.y });
        }
        dragBoxes(project, newVariables);
        await engine.call('start');
        await engine.advance(1.5);
        await engine.resume();
        const state = await engine.call('state', []);
        await engine.call('stop');
        if (engine.errors.length) {
            const failures = [...new Set(engine.errors)];
            throw new Error(`run error: ${failures.slice(0, 3).join(' / ')}${explain(failures).map((h) => `\nhint: ${h}`).join('')}`);
        }
        return `engine ok: blocks match, 1.5s run errors 0 (${state.ticks} frames)`;
    } finally {
        await engine.close();
    }
}

/** without the engine, give new variable boxes the grid the editor would use (VariableBP: -230,-105) */
function placeBoxes({ project, newVariables }) {
    let boxes = 0;
    let lists = 0;
    for (const v of project.variables) {
        if (!newVariables.has(v.id) || v.x || v.y) continue;
        if (v.variableType === 'list') Object.assign(v, { x: 120 - 110 * (lists++ % 4), y: -115 });
        else Object.assign(v, { x: -230 + 92 * Math.floor(boxes / 8), y: -105 + 28 * (boxes++ % 8) });
    }
    dragBoxes(project, newVariables);
}

/** a product may nudge new variable boxes; with two or more, at least one moves */
function dragBoxes(project, newVariables) {
    if (!product.box) return;
    const fresh = project.variables.filter((v) => newVariables.has(v.id) && v.variableType !== 'list' && !v.name.startsWith('$'));
    const moved = fresh.map((v) => product.box(v)).filter(Boolean).length;
    if (!moved && fresh.length >= 2) product.box(fresh.at(-1), true);
}

export const format = (problems) => problems.map((p) => `${p.level === 'error' ? 'error' : 'warn'} ${p.where}: ${p.message} [${p.rule}]`).join('\n');

/** the first few problems; errors first, so a long list of habit warnings never hides one */
export function brief(all, max = 10, more = '') {
    const problems = [...new Map(all.map((p) => [`${p.where} ${p.message}`, p])).values()];
    // errors first; number style last, or a dozen of them would hide what breaks the work
    const rank = (p) => (p.level === 'error' ? 0 : p.rule === 'long-decimal' ? 2 : 1);
    const sorted = [...problems].sort((a, b) => rank(a) - rank(b));
    return format(sorted.slice(0, max)) + (sorted.length > max ? `
… +${sorted.length - max} more${more}` : '');
}

export async function build(dir, { out, engine = true, force = false, message, slim: strip = false, ready } = {}) {
    const built = load(dir);
    const problems = check(built);
    const imported = fs.existsSync(path.join(dir, '.kawai/imported'));
    // habits in a work someone else made are reported, not enforced
    if (!force && !imported && problems.some((p) => p.level === 'error')) {
        throw new Error(`${format(problems)}\nlint errors: .ent not written.`);
    }
    // `ready` runs checks beside the engine check: a no stops that one, and nothing is written
    const cancel = new AbortController();
    const verdict = ready ? ready().then((ok) => { if (!ok) cancel.abort(); return ok; }, (e) => { cancel.abort(); throw e; }) : null;
    verdict?.catch(() => {});
    let note;
    const reason = engine ? engineUnavailable() : '--no-engine';
    if (reason) placeBoxes(built);
    if (reason) note = `engine not checked: ${reason} (thumbnail copied from original, block placement estimated)`;
    else {
        try {
            note = await finish(built, cancel.signal);
        } catch (e) {
            if (verdict && !(await verdict)) return null;
            throw e;
        }
    }
    if (verdict && !(await verdict)) return null;
    if (strip) {
        const [before, after] = slim(built.project);
        note = `${note ? `${note}
` : ''}slim: block code ${(before / 1e6).toFixed(1)} MB -> ${(after / 1e6).toFixed(1)} MB (Entry restores the removed defaults on load; later builds of this folder stay stripped; when uploading run \`${product.cmd} snippet slim\` before saving, see ${product.cmd} help publish)`;
    }
    else if (stripped(built.project)) note = `${note ? `${note}
` : ''}stripped: this .ent has no default block properties (an earlier --slim). When uploading to playentry.org run \`${product.cmd} snippet slim\` before saving (${product.cmd} help publish)`;
    const over = limitNote(built.project, built.files);
    if (over) note = `${note ? `${note}
` : ''}${over}`;
    const target = out ?? path.join(dir, 'out', `${built.project.name.replace(/[\\/:*?"<>|\r\n]+/g, '_')}.ent`);
    writeEnt(target, built.project, built.files);
    // an imported work keeps its own traces; for new work they are worth fixing
    problems.push(...(product.afterBuild?.(built, imported) ?? []));
    const version = history.save(dir, message ?? `build ${built.project.name}`, target);
    return { target, problems, note, version, blocks: countBlocks(built.project), objects: built.project.objects.length };
}

/** the number the editor shows: blocks in object scripts, literals excluded */
function countBlocks(project) {
    let n = 0;
    const walk = (x) => {
        if (Array.isArray(x)) return x.forEach(walk);
        if (!x?.type) return;
        if (!['number', 'text', 'angle', 'comment'].includes(x.type)) n++;
        walk(x.params ?? []);
        walk(x.statements ?? []);
    };
    for (const o of project.objects) walk(parse(o.script));
    return n;
}
