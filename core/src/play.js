// Run a work with scripted input and report what happened, as text (screenshots on request).
import fs from 'node:fs';
import path from 'node:path';
import { load, brief } from './build.js';
import { check } from './check.js';
import { readEnt, fileId, assetPath, hashId } from './ent.js';
import { openEngine } from './engine.js';
import { openRunner, choose, notes, findTess, findAccel, chosen, say } from './vm.js';
import { product } from './product.js';
import { KEYS } from './syntax.js';
import { explain } from './hints.js';
import os from 'node:os';
import { keyScript, parseConds, tracker } from './runner/reach.js';
import { usesRunnerFeatures, BUTTON_KEYS } from './special.js';
import { parseScript, readScript, runScript, scriptSeconds } from './scenario.js';
import { wordings } from './wordings.js';
import { note, noteCopy, originalOf, positional, unsearched } from './gate.js';
import { compare } from './media.js';

const KEY_NAMES = { 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown', 32: 'Space', 13: 'Enter', 16: 'ShiftLeft' };
const domCode = (code) => KEY_NAMES[code] ?? (code >= 65 ? `Key${String.fromCharCode(code)}` : `Digit${String.fromCharCode(code)}`);

export function events(opt) {
    const list = [];
    // where the pointer was last put, for a button named like a key (rmb@1-2)
    let at = [0, 0];
    for (const part of String(opt.keys ?? '').split(/[,;:]/).filter(Boolean)) {
        const m = /^(\w+)@([\d.]+)(?:-([\d.]+))?$/.exec(part);
        const button = m && BUTTON_KEYS[m[1].toLowerCase()];
        if (button) {
            list.push({ at: Number(m[2]), run: (e) => e.mouse('down', ...at, button) });
            list.push({ at: Number(m[3] ?? Number(m[2]) + 0.1), run: (e) => e.mouse('up', ...at, button) });
            continue;
        }
        const code = m && KEYS[m[1].toLowerCase()];
        if (!code) throw new Error(`--keys format: left@0.5-1.5,space@2 (bad part: ${part})`);
        list.push({ at: Number(m[2]), run: (e) => e.key('down', code, domCode(code)) });
        list.push({ at: Number(m[3] ?? Number(m[2]) + 0.1), run: (e) => e.key('up', code, domCode(code)) });
    }
    for (const [flag, button] of [['click', 'left'], ['rclick', 'right'], ['mclick', 'middle']]) {
        for (const part of String(opt[flag] ?? '').split(';').filter(Boolean)) {
            const m = /^(-?[\d.]+),(-?[\d.]+)@([\d.]+)$/.exec(part);
            if (!m) throw new Error(`--${flag} format: x,y@sec (repeat the flag for several)`);
            const [x, y, t] = m.slice(1).map(Number);
            list.push({ at: t, run: async (e) => { at = [x, y]; await e.mouse('move', x, y); await e.mouse('down', x, y, button); } });
            list.push({ at: t + 0.1, run: (e) => e.mouse('up', x, y, button) });
        }
    }
    // --wheel n@sec : n notches, up positive
    for (const part of String(opt.wheel ?? '').split(/[,;]/).filter(Boolean)) {
        const m = /^(-?[\d.]+)@([\d.]+)$/.exec(part);
        if (!m) throw new Error('--wheel format: notches@sec (up positive)');
        list.push({ at: Number(m[2]), run: (e) => e.mouse('wheel', 0, Number(m[1])) });
    }
    // --drag x1,y1:x2,y2@from-to : press at the start, glide to the end (20 moves a second), release
    for (const part of String(opt.drag ?? '').split(';').filter(Boolean)) {
        const m = /^(-?[\d.]+),(-?[\d.]+)[:>](-?[\d.]+),(-?[\d.]+)@([\d.]+)-([\d.]+)$/.exec(part);
        if (!m) throw new Error('--drag format: x1,y1:x2,y2@from-to (repeat the flag for several; no > or ; in a shell line)');
        const [x1, y1, x2, y2, from, to] = m.slice(1).map(Number);
        const steps = Math.max(1, Math.round((to - from) * 20));
        list.push({ at: from, run: async (e) => { await e.mouse('move', x1, y1); await e.mouse('down', x1, y1); } });
        for (let i = 1; i <= steps; i++) list.push({ at: from + ((to - from) * i) / steps, run: (e) => e.mouse('move', x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps) });
        list.push({ at: to + 0.01, run: (e) => e.mouse('up', x2, y2) });
    }
    // --move x,y@sec : the pointer goes there without pressing
    for (const part of String(opt.move ?? '').split(';').filter(Boolean)) {
        const m = /^(-?[\d.]+),(-?[\d.]+)@([\d.]+)$/.exec(part);
        if (!m) throw new Error('--move format: x,y@sec (repeat the flag for several)');
        const [x, y, at] = m.slice(1).map(Number);
        list.push({ at, run: (e) => e.mouse('move', x, y) });
    }
    return list;
}

const cell = (v) => (Array.isArray(v) ? `[${v.length}] ${v.slice(0, 8).join(',')}`.slice(0, 60) : String(v).slice(0, 40));
const line = (o) => {
    const parts = [`${o.name} (${o.x},${o.y}) ${o.size}`];
    if (!o.visible) parts.push('hidden');
    if (o.text !== undefined) parts.push(JSON.stringify(o.text.slice(0, 30)));
    if (o.clones) parts.push(`clones ${o.clones} [${o.cloneInfo}]`);
    return parts.join(' ');
};

/** only what changed since the previous report, to keep the text short */
function describe(state, seen, named) {
    const changed = (key, value) => {
        if (seen.get(key) === value) return false;
        seen.set(key, value);
        return true;
    };
    const vars = Object.entries(state.vars)
        .filter(([k]) => named || !k.startsWith('_'))
        .map(([k, v]) => `${k}=${cell(v)}`)
        .filter((text, i) => changed(`v${i}`, text) || named);
    const objects = state.objects
        .filter((o) => o.visible || o.clones || seen.has(`o:${o.name}`))
        .map(line)
        .filter((text, i) => changed(`o:${text.split(' (')[0]}`, text));
    const cap = (list, n, join) => (list.length > n ? `${list.slice(0, n).join(join)}${join}… +${list.length - n}` : list.join(join));
    return [
        `  scene ${state.scene}${state.running ? '' : ' (stopped)'}`,
        vars.length ? `  vars ${cap(vars, 12, '  ')}` : null,
        objects.length ? `  objects ${cap(objects, 12, ' | ')}` : '  (no changes)',
    ].filter(Boolean).join('\n');
}

/** objects another tool saved without any picture (pen-only objects) crash the offline engine's loader: give the played copy an empty one */
function tolerate(project, files) {
    for (const object of project.objects) {
        const sprite = object.sprite;
        if (!sprite || object.objectType === 'textBox' || sprite.pictures?.length) continue;
        const id = fileId();
        const fileurl = assetPath(id, 'image', 'svg');
        files.set(fileurl, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'));
        sprite.pictures = [{ id: hashId(), name: 'empty', filename: id, fileurl, imageType: 'svg', dimension: { width: 1, height: 1 }, scale: 100 }];
        object.selectedPictureId = sprite.pictures[0].id;
    }
}

/** `--test FILE|-`: several scripted runs with checks. Headless on the chosen fast runtime; a `shot` step needs its page. */
async function testRuns(target, opt) {
    const runs = parseScript(await readScript(String(opt.test)));
    const ent = target.endsWith('.ent');
    const { project, files, problems = [] } = ent ? readEnt(target) : withBaseFiles(target);
    if (ent) tolerate(project, files);
    const kind = choose(opt, looksHeavy(project));
    const begin = setup(project, opt, kind);
    const wall = Number(opt.wall ?? 60);
    const has = (r) => r.steps.some((s) => s.op === 'shot');
    const pictures = runs.some(has);
    const realtime = runs.filter(has).reduce((t, r) => t + scriptSeconds(r), 0);
    if (kind === 'tess' && realtime > 60) throw new Error(`the runs with \`shot\` replay in real time and add up to ${Math.round(realtime)}s: keep them under 60s (split long runs, or \`set\` the state instead of waiting)`);
    // a run that begins with `scene NAME` gets its own copy, started there
    const open = (mode, signal) => (run) => {
        let [work, from] = [project, begin];
        if (run?.scene) { work = structuredClone(project); from = setup(work, { ...opt, scene: run.scene }, kind); }
        // a check run draws the same random numbers every time (`seed N` in a run picks others)
        return kind ? openRunner(kind, mode, { project: work, files, begin: from, signal, seed: run?.seed ?? 1 }) : openEngine({ project: work, files, scale: 2, seed: run?.seed ?? 1 });
    };
    // `check screen` and `shot`: text in the colour of what is behind it
    const boxes = new Map((project.objects ?? []).filter((o) => o.objectType === 'textBox').map((o) => [o.name, o.entity]));
    const centre = (o) => {
        const e = boxes.get(o.name);
        if (!e || e.lineBreak) return o.x; // a box with `linebreak` aligns its lines inside a fixed box
        return o.x + (e.textAlign === 1 ? o.w / 2 : e.textAlign === 2 ? -o.w / 2 : 0);
    };
    const plain = (c) => String(c ?? '').toLowerCase() === 'transparent' || /^#[0-9a-f]{6}00$/i.test(String(c));
    const written = wordings(project);
    const about = (name) => { const e = boxes.get(name); return { align: e.textAlign, wrap: !!e.lineBreak, font: e.font, groups: written[name] }; };
    const unbacked = Object.fromEntries([...boxes].filter(([, e]) => plain(e.bgColor)).map(([name]) => [name, about(name)]));
    const words = (name, text) => `text "${name}" (${JSON.stringify(String(text).slice(0, 40))})`;
    const FAINT = 'is hard to see against what is behind it';
    const PAST = 'runs past the plate behind it: widen the plate or shorten the words';
    const alsoShows = (name, text) => `text "${name}" (${JSON.stringify(String(text).slice(0, 40))}, which it can also show) ${PAST}`;
    const contrast = {
        // every new wording during a run, without a `check` step (screens with a tick loop only)
        async watch(engine) {
            if (engine.evaluate && Object.keys(unbacked).length) await engine.evaluate(`kwWatch(${JSON.stringify(unbacked)})`);
        },
        async seen(engine) {
            if (!engine.evaluate || !Object.keys(unbacked).length) return [];
            return (await engine.evaluate('window.kwFound?.() ?? []')).map((f) => (f.what === 'longer' ? alsoShows(f.name, f.text) : `${words(f.name, f.text)} ${f.what === 'past' ? PAST : FAINT}`));
        },
        // judged on the spot, inside the page: what is behind the letters is only there at this moment
        async take(engine, state) {
            const texts = state.objects.filter((o) => o.text !== undefined && o.visible && String(o.text).trim() && o.w > 0 && boxes.has(o.name));
            // words written twice a pixel or two apart are their own shadow: neither is judged alone
            const shadowed = (o) => texts.some((t) => t !== o && t.text === o.text && Math.abs(t.x - o.x) <= 4 && Math.abs(t.y - o.y) <= 4);
            const clear = texts.filter((o) => plain(boxes.get(o.name).bgColor) && !shadowed(o));
            const same = texts.filter((o) => !plain(boxes.get(o.name).bgColor) && String(boxes.get(o.name).colour).toLowerCase() === String(boxes.get(o.name).bgColor).toLowerCase());
            let found = null;
            let failed = null;
            // only a run with a screen can tell. a check that did not look must not read as passed
            if (clear.length && engine.evaluate) {
                found = await engine.evaluate(`kwText(${JSON.stringify(clear.map((o) => ({ ...about(o.name), name: o.name, x: o.cx ?? o.x, y: o.y, w: o.w, h: o.h })))})`)
                    .then((r) => r ?? ((failed = 'this runtime cannot draw the screen without its text'), null), (e) => ((failed = `${e.message.split('\n')[0]}. run it again`), null));
            }
            return found || same.length || failed ? { found, clear, same, failed } : null;
        },
        async judge(engine, { found, clear, same, failed }) {
            const said = (o, what) => `${words(o.name, o.text)} ${what}`;
            return [...[...same, ...(found?.faint ?? []).map((i) => clear[i])].map((o) => said(o, FAINT)),
                ...(found?.past ?? []).map((i) => said(clear[i], PAST)),
                ...(found?.longer ?? []).map(([i, other]) => alsoShows(clear[i].name, other)),
                ...(failed ? [`text colours and plates were NOT checked: ${failed}`] : [])];
        },
    };
    const needs = async (step, run) => {
        if (run.steps.some((s) => s.op === 'set' && s.index && s.line < step.line)) return 'needs: a list item set before it cannot be carried into the search. move the `needs` to a run of its own';
        const set = run.steps.filter((s) => s.op === 'set' && s.line < step.line).map((s) => `${s.name}=${s.value}`).join(',');
        const goal = async (without) => {
            const work = ent ? readEnt(target) : withBaseFiles(target);
            if (ent) tolerate(work.project, work.files);
            // a build stands on this: longer than a quick look (the first search ends as soon as it gets there)
            const o = { runner: opt.runner, wall: opt.wall ?? (without ? 15 : 30), reach: step.goal, scene: run.scene, set: set || undefined, without };
            return search_(kind, o, { dir: ent ? null : target, project: work.project, files: work.files, begin: setup(work.project, o, kind) });
        };
        const what = `needs "${step.name}" for ${step.goal}`;
        const having = await goal(undefined);
        if (!having.reached) return `${what}: not reached even with it. ${having.text}`;
        const lacking = await goal(step.name);
        if (!lacking.reached) return null;
        return `${what}: reached WITHOUT "${step.name}" too. ${lacking.launchers || lacking.text}`;
    };
    // checks are always judged frame-stepped; a fast runtime's pictures come from a second replay (in its page) of the runs that ask.
    // that page starts while the checks run; after a failed check no picture is drawn
    // (`check screen` too: colours can only be judged on a screen)
    const asking = runs.filter((r) => r.steps.some((s) => s.op === 'shot' || s.op === 'check'));
    const shooting = kind && !opt.noPictures ? (asking.length ? asking : kind === 'accel' && Object.keys(unbacked).length ? runs.slice(0, 1) : []) : [];
    // beside the checks, not after them: the two replays take as long as the slower one
    const stop = { now: false, engine: null };
    const giveUp = new AbortController();
    const drawing = shooting.length
        ? runScript(shooting, open('browser', giveUp.signal), domCode, { wall, contrast, centre, stop }).then((drawn) => ({ drawn }), (error) => ({ error }))
        : null;
    const drop = async () => {
        stop.now = true;
        giveUp.abort();
        await stop.engine?.close();
        await drawing;
    };
    let r;
    try {
        r = await runScript(runs, open('node'), domCode, { wall, pictures: !kind, needs, contrast, centre });
    } catch (e) {
        await drop();
        throw e;
    }
    const sheetFile = path.join(ent ? path.dirname(target) : target, '.kawai/shots/sheet.png');
    let undrawn = kind && pictures && opt.noPictures ? 'shot: not drawn by build (`play --test` draws it)' : null;
    // failed combinations of a `vary` run are played again with a picture taken where each one failed
    // the drawn replay sees what the screenless check run cannot (colours)
    const alsoWarn = (drawn) => {
        const said = new Set(r.lines.filter((l) => l.startsWith('warn ')).map((l) => l.replace(/^warn .*? line \d+: /, '')));
        r.lines.push(...drawn.lines.filter((l) => l.startsWith('warn ') && !said.has(l.replace(/^warn .*? line \d+: /, ''))));
    };
    const retake = opt.noPictures ? [] : r.fails.slice(0, 4).map(({ run, line }) => {
        const at = run.steps.findIndex((s) => s.line === line);
        const steps = [...run.steps.slice(0, at < 0 ? run.steps.length : at + 1).filter((s) => s.op !== 'shot'), { op: 'shot', line: line ?? 0, label: line ? `failed line ${line}` : 'failed' }];
        return { ...run, steps };
    });
    if (retake.length) {
        await drop();
        fs.rmSync(sheetFile, { force: true });
        try {
            const drawn = await runScript(retake, open(kind ? 'browser' : 'node'), domCode, { wall, contrast, centre });
            r.sheet = drawn.sheet;
            alsoWarn(drawn);
        } catch (e) {
            undrawn = `failure pictures: not drawn (${e.message})`;
        }
    } else if (drawing && r.failed) {
        await drop();
        fs.rmSync(sheetFile, { force: true });
        if (asking.length) undrawn = 'shot: not drawn, a check failed';
    } else if (drawing) {
        const { drawn, error } = await drawing;
        // a replay nobody asked for (no `shot` in the test) may not sink the run
        if (error && asking.length) throw error;
        if (error) undrawn = `text was NOT checked on a screen (${error.message.split('\n')[0]})`;
        else {
            r.sheet = drawn.sheet;
            alsoWarn(drawn);
            const broke = drawn.lines.find((l) => l.startsWith('FAIL '));
            if (broke) undrawn = `text was NOT all checked: the replay on screen stopped (${broke.slice(5, 160)})`;
        }
    }
    const out = [`test: ${runs.length} run${runs.length > 1 ? 's' : ''}, ${r.checks} checks, ${r.failed ? `${r.failed} FAILED` : 'all passed'} (${kind ?? 'entry'})`, ...r.lines];
    if (undrawn) out.push(undrawn);
    if (r.sheet) {
        const file = sheetFile;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, Buffer.from(r.sheet.split(',')[1], 'base64'));
        out.push(`screen ${file}${retake.length ? ' (the failed combinations, each where it failed)' : ''}${kind === 'tess' ? ' (real-time replay: a moment may differ slightly from the checked run)' : ''}`);
    }
    // what play would also say, problems only
    out.push(...soundLines(project, files).filter((l) => /NOT PACKAGED|no block plays/.test(l)));
    if (kind) out.push(...notes(kind, project).map((n) => `warning: ${n}`));
    if (problems.length) out.push(brief(problems, 6, ` (${product.cmd} check)`));
    if (r.failed) process.exitCode = 1;
    return out.join('\n');
}

/** --set and --scene change the copy that is run */
/** the first scene's code is replaced by one jump to `scene`, which then starts the way a switch starts it */
function jumpTo(project, scene) {
    const first = project.objects.filter((o) => o.scene === project.scenes[0].id);
    if (!first.length) throw new Error('--scene: the first scene has no object to jump from');
    // only what would run at the start goes: coming back to the first scene later still runs the rest
    const threads = first.map((o) => JSON.parse(o.script || '[]').filter((t) => t[0]?.type !== 'when_run_button_click'));
    threads[0].unshift([
        { id: 'kwjh', x: 0, y: 0, type: 'when_run_button_click', params: [null], statements: [] },
        { id: 'kwjs', x: 0, y: 0, type: 'start_scene', params: [scene, null], statements: [] },
    ]);
    first.forEach((o, i) => { o.script = JSON.stringify(threads[i]); });
}

/** --zoom x,y,w,h: the w by h area centred on stage point x,y (the same numbers as `at`), kept inside the stage; as picture pixels */
export function zoomCrop(text) {
    const [x, y, w, h] = String(text).split(',').map(Number);
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) throw new Error('--zoom x,y,w,h: the w by h area centred on stage point x,y (e.g. 180,110,120,60)');
    const [cw, ch] = [Math.min(w, 480), Math.min(h, 270)];
    return [Math.max(0, Math.min(480 - cw, x + 240 - cw / 2)), Math.max(0, Math.min(270 - ch, 135 - y - ch / 2)), cw, ch];
}

function setup(project, opt, kind) {
    // a fast runtime applies these to the run it starts (`begin`); the normal engine gets them written into the work
    const begin = { scene: null, sets: [] };
    // --set name=value,…: start with these variables changed (an environment flag, a game state to jump to)
    for (const part of opt.set ? String(opt.set).split(',') : []) {
        const [name, ...value] = part.split('=');
        const plain = project.variables.filter((x) => x.variableType === 'variable' || x.variableType === 'slide');
        const owner = (x) => project.objects.find((o) => o.id === x.object)?.name;
        const full = (x) => (x.object ? `${owner(x)}.${x.name}` : x.name);
        // a global by name, an object variable as object.name
        // objects of one name in several scenes each have their own: all of them are set
        const named = plain.filter((x) => !x.object && x.name === name.trim());
        const found = named.length ? named : plain.filter((x) => full(x) === name.trim());
        if (!found.length) throw new Error(`--set: no variable named ${name} (there are: ${[...new Set(plain.map(full))].join(', ')})`);
        for (const v of found) {
            if (kind && !v.object) begin.sets.push([v.name, value.join('=')]);
            else v.value = value.join('=');
        }
    }
    // --without name,…: as if the object were not there (hidden, its code removed): is it really needed for something?
    for (const name of opt.without ? String(opt.without).split(',').map((n) => n.trim()) : []) {
        const found = project.objects.filter((o) => o.name === name);
        if (!found.length) throw new Error(`--without: no object named ${name} (there are: ${[...new Set(project.objects.map((o) => o.name))].join(', ')})`);
        for (const o of found) { o.script = '[]'; o.entity.visible = false; }
    }
    // --scene NAME: start in that scene (a stage or an ending screen) instead of walking there
    if (opt.scene) {
        const i = (project.scenes ?? []).findIndex((s) => s.name === String(opt.scene));
        if (i < 0) throw new Error(`--scene: no scene named ${opt.scene} (scenes: ${(project.scenes ?? []).map((s) => s.name).join(', ')})`);
        // the scene order stays (`scene_step(next)` depends on it): the run goes to NAME from the first scene instead
        if (i > 0) {
            if (kind) begin.scene = project.scenes[i].name; // by name: tessvm gives scenes new ids when it loads
            else jumpTo(project, project.scenes[i].id);
        }
    }
    return begin.scene || begin.sets.length ? begin : null;
}

export async function play(target, opt) {
    if (opt.ref) opt = { ...opt, shot: true }; // a comparison needs pictures
    if (opt.test) return testRuns(target, opt);
    if (opt.cross) return cross(target, opt);
    if (opt.fps) return speedRuns(target, opt, choose(opt) ?? choose(opt, true));
    // --runner tess|accel (or --vm: the chosen one) forces a fast runtime
    const forced = choose(opt);
    if (forced) return (await playOn(target, opt, forced, false)).text;
    // a work the normal engine cannot run in useful time: an installed fast runtime takes over (the one the user chose)
    // and is remembered (.kawai/heavy), so the next play of the same work does not spend 30 s finding that out again
    const marker = target.endsWith('.ent') ? path.join(path.dirname(path.resolve(target)), '.kawai', `heavy-${path.basename(target)}`) : path.join(target, '.kawai', 'heavy');
    const known = choose(opt, true);
    if (known && opt.runner !== 'entry' && fs.existsSync(marker)) {
        const again = await playOn(target, opt, known, false);
        return `using ${known} (this work was too heavy for the normal engine before; --runner entry tries it again)\n${again.text}`;
    }
    const first = await playOn(target, opt, null, !!choose(opt, true));
    // too slow to be useful even when it finished: under 8 fps the normal engine is no place to test
    if (!first.heavy && known && opt.runner !== 'entry' && first.slowest < 8) { first.heavy = true; first.why = `the normal engine ran it at ${first.slowest} fps`; }
    const auto = first.heavy ? choose(opt, true) : null;
    if (!first.heavy || !auto) return first.text + (first.heavy && !auto ? `\n${hint()}` : '');
    try { fs.mkdirSync(path.dirname(marker), { recursive: true }); fs.writeFileSync(marker, String(Date.now())); } catch {}
    const second = await playOn(target, opt, auto, false);
    return `${first.text ? `${first.text}\n` : ''}using ${auto} (${first.why ?? 'too heavy for the normal engine'})\n${second.text}`;
}

/** frames a second between two readings: the work's ticks or the screens the browser drew, whichever is lower (what a player sees);
 * a restart or scene change resets the tick counter, then the screens are the measure. never above the work's own speed
 * (a few ticks of catch-up after a pause would read as more) */
export function frameRate(now, last, speed) {
    const frames = now.frames - last.frames;
    const ran = now.ticks < last.ticks ? frames : Math.min(now.ticks - last.ticks, frames);
    return Math.min(speed, Math.round(ran / (now.time - last.time)));
}

/** the real frame rate: the work in a visible window on its own clock, launched several times (one smooth launch proves little) */
async function speedRuns(target, opt, kind) {
    const asked = opt.fps === true ? 3 : Math.round(Number(opt.fps)) || 3;
    // a number meant as seconds or as a frame rate would run for ten minutes: refused, not cut down to 20 without a word
    if (asked > 20) throw new Error(`--fps ${asked}: ${asked} is the number of launches (20 at most), not frames or seconds. the times to measure go in --at (--fps 3 --at 30,60)`);
    if (!kind) throw new Error(say('--fps measures on a fast runtime: `runner status` tells how to set one (the normal engine: judge by calc= of a plain play)'));
    const launches = Math.max(1, asked);
    const ent = target.endsWith('.ent');
    const { project, files } = ent ? readEnt(target) : withBaseFiles(target);
    if (ent) tolerate(project, files);
    const begin = setup(project, opt, kind);
    const at = String(opt.at ?? '5,10').split(',').map(Number).sort((a, b) => a - b);
    if (!(at[0] > 0 && at.at(-1) <= 120)) throw new Error('--fps: --at takes seconds up to 120 (real time)');
    const queue = [...events(opt), ...at.map((t) => ({ at: t, report: true }))].sort((a, b) => a.at - b.at);
    const rows = [];
    const failures = new Set();
    let worst = null;
    let fallback = null;
    process.stdout.write(`--fps: ${launches} launch${launches > 1 ? 'es' : ''} of ${at.at(-1)}s each, about ${Math.round(launches * (at.at(-1) + 3))}s\n`);
    for (let n = 1; n <= launches; n++) {
        const engine = await openRunner(kind, 'browser', { project, files, begin, window: true, live: true });
        try {
            fallback ??= engine.fallback ?? null;
            await engine.call('start');
            const began = Date.now();
            let last = { time: 0, ticks: 0, frames: await engine.frames() };
            const rates = [];
            for (const step of queue) {
                await engine.sleep(Math.max(0, began + step.at * 1000 - Date.now()));
                if (!step.report) { await step.run(engine); continue; }
                const { ticks } = await engine.call('state', []);
                const frames = await engine.frames();
                const time = (Date.now() - began) / 1000;
                const fps = frameRate({ time, ticks, frames }, last, project.speed ?? 60);
                rates.push(fps);
                if (!worst || fps < worst.fps) worst = { fps, n, from: last.time, to: step.at };
                last = { time, ticks, frames };
            }
            rows.push(`launch ${n}: ${rates.join(' ')}`);
            for (const e of engine.errors) failures.add(e);
        } finally {
            await engine.close();
        }
    }
    return [`runner: ${kind}, ${fallback ?? 'visible window, real time'}; fps up to t=${at.join(', ')}s (work speed ${project.speed ?? 60})`, ...rows,
        `slowest: ${worst.fps} fps (launch ${worst.n}, ${Math.round(worst.from)}-${worst.to}s)`,
        failures.size ? `errors: ${[...failures].slice(0, 5).join(' / ')}` : 'no run errors'].join('\n');
}

/** the same input on both fast runtimes; only the lines that differ (the runner line and speed figures are not results) */
async function cross(target, opt) {
    const have = [findTess() && 'tess', findAccel() && 'accel'].filter(Boolean);
    if (have.length < 2) throw new Error(say('--cross needs both tessvm and the Cojam accelerator (`runner status`)'));
    const clean = (text) => text.split('\n').filter((l) => !l.startsWith('runner:') && !l.startsWith('slow:')).map((l) => l.replace(/ ?(fps=[\d.]+|calc=[\d.]+ms)/g, ''));
    // node mode, one after the other: pictures would be written to the same sheet, and real-time runs never match to the digit
    const same = { ...opt, shot: false, zoom: false, sweep: false, window: false };
    const a = clean((await playOn(target, same, have[0], false)).text);
    const b = clean((await playOn(target, same, have[1], false)).text);
    const differ = [];
    for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) differ.push(`${have[0]}: ${a[i] ?? ''}\n${have[1]}: ${b[i] ?? ''}`);
    return differ.length ? `cross ${have[0]} vs ${have[1]}: ${differ.length} lines differ\n${differ.slice(0, 6).join('\n')}` : `cross ${have[0]} vs ${have[1]}: same report (${a.filter((l) => l.startsWith('t=')).length} reports)`;
}

function hint() {
    const use = chosen();
    if (use === 'off') return say('fast runtimes are switched off: if this work cannot be checked without one, tell the user why and ask again (then `runner use tess|accel`).');
    if (use === 'tess' || use === 'accel') return say(`${use} is chosen but not installed: run \`runner install ${use}\`, then play again.`);
    return say('a fast runtime is needed: `runner status` tells what to ask the user.');
}

async function reach(kind, opt, work) {
    return (await search_(kind, opt, work)).text;
}

/**
 * the keys a search presses (movement: a restart or pause key only wastes its tries), and what to say when it fails and
 * the work reads others
 */
export function searchKeys(read) {
    const keys = ['left', 'right', 'up', 'down', 'space'].filter((n) => read.has(String(KEYS[n])));
    const others = Object.keys(KEYS).filter((n) => read.has(String(KEYS[n])) && !keys.includes(n));
    const hint = others.length ? `\nthe work also reads keys that were not tried: ${others.join(', ')}. if one is needed to get there: --reach-keys ${[...keys, ...others].join(',')} (leave out restart, pause and mute keys)` : '';
    return { keys, hint };
}

async function search_(kind, opt, work) {
    if (!kind) throw new Error(say('--reach searches on a fast runtime: `runner status` tells how to set one (then `--runner tess|accel` or `runner mode vm`)'));
    const known = {
        scenes: (work.project.scenes ?? []).map((x) => x.name),
        variables: work.project.variables.filter((v) => !v.object && ['variable', 'slide'].includes(v.variableType)).map((v) => v.name),
        objects: work.project.objects.map((o) => o.name),
    };
    const mapping = /^map(?:\s|$)/.test(String(opt.reach));
    if (!mapping) parseConds(opt.reach, known);
    // the keys the work reads (or --reach-keys left,right); arrows and space are what moves things
    const read = new Set();
    const walk = (n) => {
        if (!n || typeof n !== 'object') return;
        if (n.type === 'when_some_key_pressed' || n.type === 'is_press_some_key') for (const p of n.params ?? []) if (p !== null) read.add(String(p));
        Object.values(n).forEach(walk);
    };
    for (const s of [...(work.project.objects ?? []).map((o) => o.script), ...(work.project.functions ?? []).map((f) => f.content)]) walk(JSON.parse(s || '[]'));
    const usual = searchKeys(read);
    const names = opt['reach-keys'] ? String(opt['reach-keys']).split(',') : usual.keys;
    const untried = opt['reach-keys'] ? '' : usual.hint;
    const keys = names.map((name) => ({ name, code: KEYS[name] ?? (() => { throw new Error(`--reach-keys: unknown key ${name}`); })() }));
    if (!keys.length) throw new Error(`--reach: the work reads no arrow or space key (give --reach-keys)${untried}`);
    // several searches at once, each with its own seed, on the cores the machine can spare
    const seconds = Number(opt.wall ?? 10);
    // a search in a changed copy of a built work is a `--without` check by another name
    const origin = !opt.without && !mapping && work.dir ? originalOf(work.dir) : null;
    const engines = [];
    try {
        const other = kind === 'tess' ? findAccel() && 'accel' : findTess() && 'tess';
        const kinds = !opt.runner && !mapping && other ? [kind, other] : [kind];
        const each = Math.max(1, Math.floor(Math.min(8, os.availableParallelism() - 4) / kinds.length));
        const wanted = kinds.flatMap((k) => Array.from({ length: each }, () => k));
        // all at once; the ones that did open are closed even when another fails
        const opened = await Promise.allSettled(wanted.map((k) => openRunner(k, 'node', work).then((engine) => { engines.push({ kind: k, engine }); })));
        const failed = opened.find((o) => o.status === 'rejected');
        if (failed) throw failed.reason;
        const found = [];
        await new Promise((done, fail) => {
            const left = new Map(kinds.map((k) => [k, each]));
            engines.forEach(({ kind: k, engine }, i) => engine.reach({ conds: String(opt.reach), keys, seconds, seed: 1 + i * 104729, launchers: !!opt.without || !!origin }).then((r) => {
                found.push({ ...r, kind: k });
                left.set(k, r.reached ? 0 : left.get(k) - 1);
                if ([...left.values()].every((n) => n <= 0)) done();
            }, (e) => (left.get(k) > 0 ? fail(e) : null)));
        });
        const hit = found.find((r) => r.reached && r.kind === kind) ?? found.find((r) => r.reached);
        const launchers = hit && (opt.without || origin) ? launchList(found) : '';
        if (!hit && found.every((r) => r.missing)) throw new Error(found[0].missing);
        const missed = kinds.filter((k) => !found.some((r) => r.reached && r.kind === k));
        // remembered for `build`
        const scene = opt.scene ?? work.project.scenes?.[0]?.name;
        const kept = opt.without && work.dir && !mapping && !found.every((r) => r.cells === 1);
        if (kept) note(work.dir, { scene, without: String(opt.without), goal: String(opt.reach) }, hit ? launchers || hit.route || '' : null);
        const copied = origin && !found.every((r) => r.cells === 1) && positional(String(opt.reach), scene);
        if (copied) noteCopy(origin, { scene, copy: path.basename(path.resolve(work.dir)), goal: String(opt.reach) }, hit ? launchers || hit.route || '' : null);
        const best = hit ?? found.reduce((x, y) => (y.score > x.score ? y : x));
        // rounded up: `--at` must not run one tick short
        const end = Math.ceil(((hit ? hit.ticks : best.path.reduce((sum, p) => sum + p.ticks, 0)) / 60) * 1000 - 1e-6) / 1000;
        const script = keyScript(best.path, end);
        const time = `${end}s`;
        const where = kinds.length < 2 ? '' : missed.length ? ` on ${hit?.kind} ONLY` : ` on ${kinds.join(' and ')}`;
        const fragile = hit && missed.length ? `\n${missed.join(', ')} did not reach it in ${seconds}s: this way hangs on a hair-width edge contact or one exact moment. widen it and search again` : '';
        if (hit) {
            const replay = `reached${where} ${opt.reach} at t=${time} (${hit.tries} tries). replay: ${missed.length ? `--runner ${hit.kind} ` : ''}${['scene', 'set', 'without'].filter((k) => opt[k]).map((k) => `--${k} "${opt[k]}" `).join('')}--keys ${script || '(no key needed)'} --at ${time}${hit.route ? `\n${hit.route}` : ''}`;
            // the verdict and what to move come first: the end of a long report is often cut off
            const head = [];
            if (opt.without) head.push(`reached WITHOUT "${opt.without}", so it is not needed for this yet.${launchers ? ` ${launchers}` : ' the last line of the route shows what launched the player'}`);
            else if (copied) head.push(`reached in a changed copy of ${path.basename(origin)}: what you changed is not needed for this. ${launchers}`);
            if (head.length) {
                const more = kept ? unsearched(work.dir, work.project, String(opt.without)) : [];
                const gate = (kept && positional(String(opt.reach), scene)) || copied ? '`build` is refused until this is NOT reached' : '';
                head.push([more.length ? `"${opt.without}" is also in ${more.join(', ')}: search there too` : '', gate].filter(Boolean).join('. '));
            }
            return { reached: true, launchers, text: `${[...head.filter(Boolean), replay].join('\n')}${fragile}` };
        }
        const seen = tracker();
        for (const r of found) seen.merge(r.dump);
        const got = seen.text(best.named);
        const tries = found.reduce((n, r) => n + r.tries, 0);
        if (mapping) return { text: `map after ${seconds}s of key search (${found.length} searches): ${got}` };
        if (found.every((r) => r.cells === 1)) return { text: 'NOT reached: nothing on the stage or in the variables changes whatever is pressed (is the code of this scene started? try play --vars)' };
        return { text: `NOT reached: ${opt.reach} within ${seconds}s (${found.length} searches, ${tries} tries).${best.home ? ` positions are judged in scene "${best.home}" (add scene=NAME to the goal for another).` : ''} got to: ${got}\n${script ? `closest try ${time}: --keys ${script}\n` : ''}compare what was got to with where the goal is (gaps, heights, a rule that blocks it)${untried}` };
    } finally {
        await Promise.all(engines.map((e) => e.engine.close()));
    }
}

/** everything that sent the player high enough to come down on the `on` target, from all the searches */
function launchList(found) {
    const target = found.find((r) => r.target)?.target;
    if (!target) return '';
    const best = new Map();
    for (const r of found) for (const [from, top] of r.launches ?? []) if (!(best.get(from) >= top)) best.set(from, top);
    const high = [...best].filter(([from, top]) => from !== target.key && top >= target.land - 1).sort((a, b) => b[1] - a[1]);
    if (!high.length) return '';
    return `lower or move these (or the target) so none gets "${target.hero}" to y ${Math.round(target.land)}, keeping all that was asked: ${high.slice(0, 10).map(([from, top]) => `${from} y=${Math.round(top)}`).join(', ')}${high.length > 10 ? ` and ${high.length - 10} more` : ''}`;
}

/** one line per sound of the work: packaged or not, length, and the object whose blocks play it (a clip cannot be heard here) */
export function soundLines(project, files) {
    const have = files instanceof Map ? files : new Map(Object.entries(files ?? {}));
    const lines = [];
    for (const o of project.objects ?? []) {
        for (const s of o.sprite?.sounds ?? []) {
            const bytes = have.get(s.fileurl)?.length;
            const code = [...(project.objects ?? []).map((p) => [p.name, String(p.script)]), ...(project.functions ?? []).map((f) => ['a function', String(f.content)])];
            const players = [...new Set(code.filter(([, text]) => text.includes(s.id) && /"type":"(sound_|play_bgm)/.test(text)).map(([name]) => name))];
            lines.push(`sound ${s.name} ${s.duration ?? '?'}s ${bytes ? `${Math.ceil(bytes / 1024)} KB packaged` : 'NOT PACKAGED (file missing)'}; ${players.length ? `played by ${players.join(', ')}` : 'no block plays it'}`);
        }
    }
    return lines;
}

/** filled polygons driven by long lists: a 3D model the normal engine runs at a few fps (no need to find that out by waiting) */
function looksHeavy(project) {
    const items = (project.variables ?? []).filter((v) => v.variableType === 'list').reduce((n, v) => n + (v.array?.length ?? 0), 0);
    return items >= 400 && (project.objects ?? []).some((o) => String(o.script).includes('"start_fill"'));
}

/** kind: null = the normal engine, or 'tess' / 'accel' (a fast runtime; with a screen only when a picture is asked for) */
async function playOn(target, opt, kind, switchable) {
    const ent = target.endsWith('.ent');
    const { project, files, problems = [], positions } = ent ? readEnt(target) : withBaseFiles(target);
    if (ent) tolerate(project, files);
    // the code and data of a huge work (not its pictures and sounds) cannot be run by the normal engine in useful time
    if (switchable && JSON.stringify(project).length > 8e6) return { heavy: true, why: 'large work', project };
    if (switchable && looksHeavy(project)) return { heavy: true, why: 'it fills polygons from long data lists (a 3D model)', project };
    // a work that tests for tessvm refuses to run on the normal engine
    if (switchable && project.variables.some((v) => /tessvm/i.test(v.name))) return { heavy: true, why: 'the work checks for tessvm', project };
    if (switchable && usesRunnerFeatures(project)) return { heavy: true, why: 'it uses input only tessvm and the accelerator have (right click, wheel, mouse lock...)', project };
    const begin = setup(project, opt, kind);
    const at = String(opt.at ?? '1,3').split(',').map(Number).sort((a, b) => a - b);
    const shots = path.join(ent ? path.dirname(target) : target, '.kawai/shots');
    if (opt.shot || opt.zoom) fs.mkdirSync(shots, { recursive: true });
    const taken = [];
    const queue = [...events(opt), ...at.map((t) => ({ at: t, report: true }))].sort((a, b) => a.at - b.at);
    // --reach "stars=3" | "scene=Stage 2" (comma = all): search key input that gets there, on a fast runtime without a screen
    if (opt.reach) return { text: await reach(kind, opt, { dir: ent ? null : target, project, files, begin }), heavy: false, project };
    let sweep = null;
    if (opt.sweep) {
        const m = /^\s*\$?([^=]+?)\s*=\s*(.+)$/.exec(String(opt.sweep));
        if (!m || !kind) throw new Error(say('--sweep var=a:b:c takes one picture per value of a global variable, on a fast runtime'));
        sweep = { name: m[1], values: m[2].split(/[:,]/) };
        if (!project.variables.some((v) => !v.object && v.name === sweep.name)) throw new Error(`--sweep: no variable named ${sweep.name}`);
        opt = { ...opt, shot: true };
    }
    const mode = kind && (opt.shot || opt.zoom || opt.window) ? 'browser' : 'node';
    if (mode === 'browser' && kind === 'tess' && Math.max(...at) > 30) throw new Error(`--shot on ${kind} runs in real time: --at up to 30 (asked ${Math.max(...at)}). for later states drop --shot (headless, instant: --vars, or --test), or start later with --set / --scene`);
    // a fast runtime's own page reads past a list without a word: the same input once more without a screen, at the same time
    // `window` off too: the twin is the run without a screen, and one that opened a screen would start a twin of its own, for ever
    const twin = kind && mode === 'browser' ? playOn(target, { ...opt, shot: false, zoom: false, sweep: false, window: false }, kind, false).then((r) => r.text, (e) => e) : null;
    const engine = kind ? await openRunner(kind, mode, { project, files, begin, window: !!opt.window }) : await openEngine({ project, files, scale: 2 });
    const out = kind ? [`runner: ${kind}, ${mode === 'node' ? 'no screen, frame-stepped' : `${opt.window ? 'visible window' : 'its own page'}, ${engine.realtime ? 'real time' : 'frame-stepped'}`}`, ...notes(kind, project).map((n) => `warning: ${n}`)] : [];
    if (engine.fallback) out.push(`warning: ${engine.fallback}`);
    if (opt.window && !kind) out.push(`warning: --window needs a fast runtime (--runner tess|accel): the normal engine stays hidden`);
    out.push(...soundLines(project, files));
    let heavy = false;
    let slowest = Infinity; // simulated ticks per wall second: decides `too heavy for the normal engine`, never shown as a frame rate
    try {
        const names = opt.vars ? String(opt.vars).split(',') : null;
        // the page runs on its own clock, as fast as the machine allows (`--realtime` = wall clock)
        const fast = !engine.realtime && (!opt.realtime || engine.node);
        const began = Date.now();
        // real-time runs last as long as the script asks; the normal engine gets a bounded wait
        const wall = engine.realtime ? (Math.max(...at) + 90) * 1000 : Number(opt.wall ?? (switchable ? 30 : 100)) * 1000;
        // a work too heavy for the page may freeze it inside one script: every wait is bounded by --wall seconds
        const frozen = Symbol('frozen');
        const guard = (promise) => {
            let timer;
            return Promise.race([promise, new Promise((ok) => { timer = setTimeout(ok, Math.max(1000, wall - (Date.now() - began)), frozen); })]).finally(() => clearTimeout(timer));
        };
        if ((await guard(engine.call('start'))) === frozen) heavy = 'frozen';
        let clock = 0;
        let spent = 0;
        // the first slice also pays for starting the engine and compiling the page (most of a second): it says nothing about the work
        let warm = null;
        let previous = { time: 0, ticks: 0, clock: 0, spent: 0 };
        const seen = new Map();
        for (const step of queue) {
            if (fast) {
                // in slices, so a work too heavy for the page cannot hold the run forever (--wall seconds, default 100)
                while (step.at > clock && !heavy) {
                    const slice = Math.min(0.25, step.at - clock);
                    const t = Date.now();
                    if ((await guard(engine.advance(slice))) === frozen) heavy = 'frozen';
                    const took = Date.now() - t;
                    spent += took;
                    if (clock === 0 && !kind) warm = { took, ticks: Math.round(slice * 60) };
                    clock += slice;
                    if (!heavy && Date.now() - began > wall) heavy = true;
                }
                if (heavy === 'frozen') break;
                if (heavy) step.at = Math.round(clock * 100) / 100;
            } else await engine.sleep(Math.max(0, began + step.at * 1000 - Date.now()));
            if (!step.report) {
                await step.run(engine);
                continue;
            }
            const state = await engine.call('state', names);
            const time = (Date.now() - began) / 1000;
            // fast mode: a tick costs 1/60 s of page time unless the machine needed longer, in which case the frame rate really dropped
            const seconds = fast ? Math.max(clock - previous.clock, (spent - previous.spent) / 1000) : time - previous.time;
            if (state.ticks < previous.ticks) previous.ticks = 0; // a restart or scene change reset the counter
            const fps = Math.round((state.ticks - previous.ticks) / seconds);
            // only a page running on its own clock has a frame rate. A stepped run knows what the script costs, not what a screen shows;
            // a stepped run on a fast runtime's page also pays for the pictures, so it says nothing about speed
            const skip = previous.clock === 0 && warm ? warm : { took: 0, ticks: 0 };
            const ran = state.ticks - previous.ticks - skip.ticks;
            const cost = !engine.realtime && (engine.node || !kind) && ran > 0 && clock - previous.clock > skip.ticks / 60 ? (spent - previous.spent - skip.took) / ran : null;
            const speed = engine.realtime ? ` fps=${fps}` : cost === null ? '' : ` calc=${cost.toFixed(2)}ms`;
            if (state.ticks > previous.ticks) slowest = Math.min(slowest, fps);
            previous = { time, ticks: state.ticks, clock, spent };
            const head = `t=${step.at}s${speed}`;
            if (cost > 1000 / 60 / 2 && !out.some((l) => l.startsWith('slow:'))) out.push(`slow: script alone takes ${cost.toFixed(1)}ms of a 16.7ms frame (drawing not included); the screen may drop below 60: check with \`${product.cmd} play --fps\``);
            if (sweep) {
                // the same moment from several states (view angles, levels): set, two ticks, picture, all on one sheet
                for (const value of sweep.values) {
                    await engine.call('set', sweep.name, value);
                    await engine.advance(2 / 60);
                    taken.push([`${step.at}s ${sweep.name}=${value}`, `data:image/png;base64,${(await engine.shot()).toString('base64')}`]);
                }
            } else if (opt.shot || opt.zoom) taken.push([`${step.at}s`, `data:image/png;base64,${(await engine.shot()).toString('base64')}`]);
            out.push(`${head}\n${describe(state, seen, names)}`);
            if (heavy) {
                out.push(`too heavy: ${wall / 1000}s of waiting reached only t=${clock}s of the run (${fps} fps). this engine cannot run the work in useful time. test a lighter state: --set var=value to start past the heavy part.`);
                break;
            }
        }
        if (heavy === 'frozen') out.push(`too heavy: the page froze inside one script (${wall / 1000}s without an answer, run reached t=${Math.round(clock * 100) / 100}s). this engine cannot run the work in useful time. test a lighter state: --set var=value to start past the heavy part. (screens and state are unavailable)`);
        else if (taken.length) {
            const crop = opt.zoom ? zoomCrop(opt.zoom) : null;
            const file = path.join(shots, 'sheet.png');
            await engine.resume();
            fs.mkdirSync(shots, { recursive: true }); // (--sweep turns pictures on after the folder was looked at)
            fs.writeFileSync(file, Buffer.from((await engine.call('sheet', taken, crop)).split(',')[1], 'base64'));
            if (opt.ref) out.push(await compare(path.resolve(opt.ref), Number(opt.offset ?? 0), taken, shots));
            // say which part is shown: x,y are the centre of the area, not its corner
            out.push(`screen ${file}${crop ? ` (stage x ${crop[0] - 240}..${crop[0] + crop[2] - 240}, y ${135 - crop[1] - crop[3]}..${135 - crop[1]})` : ''}`);
        }
        const failures = [...new Set(engine.errors)];
        // the normal engine says which block of which object stopped the work: give the source line when the work is text
        if (failures.length && engine.sites) {
            const lines = positions ?? new Map();
            const sites = [...new Map((await engine.sites()).map((s) => [`${s.object}${s.id}`, s])).values()];
            if (sites.length) out.push(`stopped at: ${sites.slice(0, 3).map((s) => `${s.object} ${s.type}${lines.get(s.id) ? ` ${lines.get(s.id)}` : ''}`).join(' | ')}`);
        }
        // the screenless run stops where Entry would
        if (twin) {
            const headless = await twin;
            if (headless instanceof Error) throw headless;
            for (const e of /^errors: (.*)$/m.exec(headless)?.[1].split(' / ') ?? []) if (!failures.includes(e)) failures.push(e);
        }
        if (engine.unchecked) out.push(`warning: ${engine.unchecked}`);
        out.push(failures.length ? `errors: ${failures.slice(0, 5).join(' / ')}` : 'no run errors');
        for (const hint of explain(failures)) out.push(`hint: ${hint}`);
        if (problems.length) out.push(brief(problems, 8, ` (${product.cmd} check)`));
        if (heavy !== 'frozen') await engine.call('stop');
    } finally {
        await engine.close();
    }
    return { text: out.join('\n'), heavy: !kind && !!heavy, project, slowest };
}

function withBaseFiles(dir) {
    const built = load(dir);
    const problems = check(built);
    // the same lint as build: errors stop here, warnings are shown after the run
    // habits in an imported work are reported, not enforced (as in build)
    if (!fs.existsSync(path.join(dir, '.kawai/imported')) && problems.some((p) => p.level === 'error')) throw new Error(`${brief(problems, 8)}
lint errors: fix them, then play again.`);
    // block id -> source line, for pointing at the block that stopped a run
    const positions = new Map();
    const visit = (blocks) => {
        for (const b of blocks ?? []) {
            const at = built.positions.get(b);
            if (b.id && at) positions.set(b.id, `${at.file}:${at.line}`);
            for (const p of b.params ?? []) if (p && typeof p === 'object' && p.type) visit([p]);
            for (const body of b.statements ?? []) visit(body);
        }
    };
    for (const c of built.compiled) for (const thread of c.threads) visit(thread);
    for (const f of built.functions.values()) visit([f.create]);
    return { project: built.project, files: built.files, problems, positions };
}

/** the project and files of a work folder or .ent, ready for an engine (what play runs) */
export function prepare(target) {
    const ent = target.endsWith('.ent');
    const { project, files } = ent ? readEnt(target) : withBaseFiles(target);
    if (ent) tolerate(project, files);
    return { project, files };
}
