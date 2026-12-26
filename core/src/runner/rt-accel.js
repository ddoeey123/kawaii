// The Cojam accelerator (코잼가속기; spyoham/entry_3d) without a screen: its own runtime driven from node. Nothing of it is bundled.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { watcher, outside, lenientFor, UNCHECKED } from './strict.js';
import { objectKeys } from './masks.js';

/** what a page or worker holding the Cojam accelerator Vm reports */
export function collect(vm, names) {
    const model = vm.model;
    const vars = [];
    model.globals.forEach((g, i) => {
        if (!names || names.includes(g.name)) vars.push({ name: g.name, list: false, value: vm.globalGet[i]() });
    });
    model.lists.forEach((l, i) => {
        if (!names || names.includes(l.name)) vars.push({ name: l.name, list: true, value: vm.lists[i] });
    });
    // object variables and lists live in the object's own slots
    for (const t of vm.targets) {
        if (t.sceneId !== vm.sceneId) continue;
        (t.model.locals ?? []).forEach((l, i) => {
            if (!names || names.includes(l.name) || names.includes(`${t.name}.${l.name}`)) vars.push({ owner: t.name, name: l.name, list: !!l.isList, value: t.entity.v?.[i] ?? (l.isList ? [] : 0) });
        });
    }
    const objects = vm.targets.filter((t) => t.sceneId === vm.sceneId).map((t) => {
        const e = t.entity;
        const o = {
            name: t.name, x: e.x, y: e.y, rot: e.rotation, dir: e.direction, size: (e.width * Math.abs(e.scaleX) + e.height * Math.abs(e.scaleY)) / 2, visible: e.visible,
            w: e.width * Math.abs(e.scaleX), h: e.height * Math.abs(e.scaleY),
            clones: t.clones.filter((c) => !c.removed).map((c) => ({ x: c.x, y: c.y, visible: c.visible, w: c.width * Math.abs(c.scaleX), h: c.height * Math.abs(c.scaleY) })),
        };
        if (t.objectType === 'textBox') o.text = e.text;
        else o.picture = e.picture?.name;
        return o;
    });
    const scene = vm.scenes.find((s) => s.id === vm.sceneId);
    return { ticks: vm.frame, running: vm.running, timer: vm.O.timerValue(), scene: scene ? scene.name : '', vars, objects };
}

export function assign(vm, name, value, index) {
    // the compiled code expects numbers held as numbers: the text "5" from a test would be joined, not added
    const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
    const held = String(n) === value ? n : value;
    if (index) { const list = vm.lists[vm.model.lists.findIndex((l) => l.name === name)]; if (list) list[index - 1] = held; return; }
    const i = vm.model.globals.findIndex((g) => g.name === name);
    if (i >= 0) vm.globalSet[i](held);
}

/**
 * Before a run the harness starts: begin in `begin.scene` the way the work's own scene change does, with `begin.sets` already
 * in place. Once only, so a restart by the work itself is the work as it is. (Self-contained: the pages get its source.)
 */
export function arm(vm, begin, put) {
    const raise = vm.raise;
    vm.raise = function (event, key) {
        if (event !== 'start') return raise.call(this, event, key);
        this.raise = raise;
        for (const [name, value] of begin.sets) put(this, name, value);
        if (!begin.scene) return raise.call(this, event, key);
        this.setScene(this.scenes.find((s) => s.name === begin.scene).id);
        return raise.call(this, 'scene');
    };
}

export function errorsOf(vm) {
    return vm.errors.map((e) => `${e.message}${e.target ? ` [${e.target.name ?? e.target}]` : ''}`);
}

/**
 * The compiled code reads a list in place and takes 0 when nothing is there. In a throw-away copy of the runtime that one
 * branch also calls `lmiss`, where the miss is seen; the value stays 0, so the code around it keeps its types.
 * Returns the copy's folder and whether the branch was found.
 */
function copyRuntime(from, to) {
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) if (name.endsWith('.js')) fs.copyFileSync(path.join(from, name), path.join(to, name));
    fs.writeFileSync(path.join(to, 'package.json'), '{"type":"module"}');
    const file = path.join(to, 'compiler.js');
    const text = fs.readFileSync(file, 'utf8');
    const patched = text.replace('!== undefined ? ${q} : 0)`', "!== undefined ? ${q} : (${this.hp('lmiss')}(${ls.c}, ${index}), 0))`");
    fs.writeFileSync(file, patched);
    return patched !== text;
}

/** the runtime's list and text helpers, made to stop where Entry does */
function guarded(h, watch) {
    if (!['lidx', 'lget', 'lset', 'lins', 'lrem', 'charAt', 'substring'].every((name) => typeof h[name] === 'function')) return h;
    watch.state.attached = true;
    const check = (rule, L, i) => { const k = h.lidx(L, i); if (outside[rule](k, L.length)) watch.list(L, k); };
    const inText = (s, i) => { if (outside.char(i, s.length)) watch.text(s, i); };
    return {
        ...h,
        lget: (L, i) => { check('item', L, i); return h.lget(L, i); },
        lmiss: (L, at) => { check('item', L, at + 1); },
        lset: (L, i, v) => { check('item', L, i); return h.lset(L, i, v); },
        lins: (L, i, v) => { check('insert', L, i); return h.lins(L, i, v); },
        lrem: (L, i) => { check('remove', L, i); return h.lrem(L, i); },
        charAt: (s, i) => { inText(s, i); return h.charAt(s, i); },
        substring: (s, a, b) => { inText(s, a); inText(s, b); return h.substring(s, a, b); },
    };
}

/** every list of a loaded work, under the name its author gave it */
function listNames(vm, L) {
    const i = vm.lists.indexOf(L);
    if (i >= 0) return vm.model.lists[i].name;
    for (const t of vm.targets) {
        for (const e of [t.entity, ...t.clones]) {
            const k = e?.v?.indexOf(L) ?? -1;
            if (k >= 0) return t.model.locals[k].name;
        }
    }
    return null;
}

export async function create(ent, dir, masks = {}) {
    // the copy lives in the run's own temporary folder and goes away with it
    const copy = path.join(path.dirname(ent), 'accel');
    const found = copyRuntime(path.join(dir, 'src'), copy);
    const src = `${pathToFileURL(copy).href}/`;
    const { Vm } = await import(`${src}runtime.js`);
    const { readEnt } = await import(`${src}ent.js`);
    const { pick } = await import(`${src}collide.js`);
    const { project } = await readEnt(new Uint8Array(fs.readFileSync(ent)));
    const watch = watcher(lenientFor(project));
    // the constructor assigns `this.H` before it binds the compiled code: wrap the helpers on their way in
    Object.defineProperty(Vm.prototype, 'H', {
        configurable: true,
        set(h) { Object.defineProperty(this, 'H', { value: guarded(h, watch), writable: true, configurable: true }); },
    });
    const vm = new Vm(project, { mode: 'entry', clock: 'frame', tessvm: 'auto', host: {} });
    watch.state.nameOf = (L) => listNames(vm, L);
    // no pictures are decoded here: the shapes whose outline is known collide as they are drawn
    const keys = objectKeys(vm.targets, (vm.scenes ?? []).map((s) => s.id ?? s), (t) => t.sceneId);
    vm.targets.forEach((target, i) => target.pictures.forEach((picture, n) => { if (masks[`${keys[i]}/${n}`]) picture.mask = masks[`${keys[i]}/${n}`]; }));
    return {
        frameMs: vm.frameMs,
        start: (begin) => { if (begin) arm(vm, begin, assign); watch.state.hit = null; return vm.start(); },
        stop: () => vm.stop(),
        tick: () => vm.tick(),
        running: () => vm.running,
        outOfRange: () => watch.state.hit,
        unchecked: found && watch.state.attached ? null : UNCHECKED,
        key: (type, code) => (type === 'down' ? vm.keyDown(code) : vm.keyUp(code)),
        mouse(type, x, y) {
            if (type === 'down') {
                vm.mouseMove(x, y);
                vm.mouseDown(pick(vm.displayList, vm.mouse.x, vm.mouse.y));
            } else if (type === 'up') vm.mouseUp();
            else vm.mouseMove(x, y);
        },
        getVar(name) {
            const i = vm.model.globals.findIndex((g) => g.name === name);
            return i < 0 ? undefined : vm.globalGet[i]();
        },
        setVar: (name, value, index) => assign(vm, name, value, index),
        // no page, so what its input layer (extras.js) writes is written here
        buttons(mask) {
            for (const name of ['$M_BUTTONS', '$MOUSE_BUTTONS']) assign(vm, name, mask);
        },
        wheel(x, y) {
            assign(vm, '$SCROLL_X', x);
            assign(vm, '$SCROLL_Y', y);
            const signal = vm.model.messages.find((m) => m.name === '$SCROLL');
            if (signal) vm.castQueue.push(signal.id);
        },
        state: (names) => collect(vm, names),
        errors: () => [...errorsOf(vm), ...watch.state.notes],
    };
}
