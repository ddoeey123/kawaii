// tessvm (MIT, https://github.com/ddtt786/tess) without a screen: its own runtime driven from node. Nothing of it is bundled.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { watcher, outside, lenientFor, UNCHECKED } from './strict.js';
import { objectKeys } from './masks.js';

/** what a page or worker holding the tessvm Vm reports */
export function collect(vm, names) {
    const objects = vm.currentTargets().map((t) => {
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
    const scene = vm.scenes.find((s) => s.id === vm.currentSceneId);
    return {
        ticks: vm.frame, running: vm.state === 'run', timer: vm.timerValue(), scene: scene ? scene.name : '', objects,
        vars: vm.variables.filter((v) => (!names || names.includes(v.name) || (v.objectId && names.includes(`${vm.targets.find((t) => t.id === v.objectId)?.name}.${v.name}`))) && (!v.objectId || vm.targets.find((t) => t.id === v.objectId)?.sceneId === vm.currentSceneId)).map((v) => ({ owner: v.objectId ? vm.targets.find((t) => t.id === v.objectId)?.name : null, name: v.name, list: !!v.isList, value: v.isList ? (v.values ?? v.array.map((x) => x.data)) : v.value })),
    };
}

export function assign(vm, name, value, index) {
    const found = vm.variables.find((v) => v.name === name && !v.isList === !index);
    if (!index) found?.setValue(value);
    else if (found?.values) found.values[index - 1] = value;
    else if (found) found.array[index - 1].data = value;
}

/** rt-accel's `arm`, for tessvm */
export function arm(vm, begin, put) {
    const fire = vm.fireEvent;
    if (begin.scene) vm.setStartScene(begin.scene);
    vm.fireEvent = function (event, filter) {
        if (event !== 'start') return fire.call(this, event, filter);
        this.fireEvent = fire;
        for (const [name, value] of begin.sets) put(this, name, value);
        if (!begin.scene) return fire.call(this, event, filter);
        this.setStartScene(null); // tessvm then raises the scene's own start
        return [];
    };
}

export function errorsOf(vm) {
    return vm.errors.map((e) => {
        const target = vm.targets.find((t) => t.id === e.targetId);
        return `${e.message}${target ? ` [${target.name}]` : ''}`;
    });
}

/** tessvm's compiled code calls these by name on `vm.ops`: check the index there, the way Entry would */
function guard(vm, watch) {
    const ops = vm.ops;
    if (typeof vm.variableAt !== 'function' || !['listValue', 'listReplace', 'listInsert', 'listRemove', 'charAt', 'substring'].every((name) => typeof ops?.[name] === 'function')) return false;
    // the list is looked at again only when it matters: a read that missed gives 0, so only a 0 is asked about
    const listed = (rule, name, top) => {
        const check = (entity, index, raw) => {
            const list = vm.variableAt(index, entity);
            if (!list) return;
            const n = list.values ? list.values.length : list.array.length;
            if (typeof raw === 'number' && raw >= 1 && raw <= n + top && (raw | 0) === raw) return;
            const k = raw === 'FIRST' ? 1 : raw === 'LAST' ? n : raw === 'RANDOM' ? (n ? 1 : 0) : Number(raw);
            // tessvm keeps the list object for as long as the run: it names the note once
            if (outside[rule](k, n)) watch.list(list, k);
        };
        const real = ops[name];
        ops[name] = name === 'listValue'
            ? (entity, index, raw) => {
                const value = real(entity, index, raw);
                if (value === 0) check(entity, index, raw);
                return value;
            }
            : (entity, index, raw, value) => { check(entity, index, raw); return real(entity, index, raw, value); };
    };
    listed('item', 'listValue', 0);
    listed('item', 'listReplace', 0);
    listed('insert', 'listInsert', 1);
    listed('remove', 'listRemove', 0);
    const { charAt, substring } = ops;
    ops.charAt = (s, i) => { if (outside.char(Number(i), String(s).length)) watch.text(s, i); return charAt(s, i); };
    ops.substring = (s, a, b) => {
        for (const i of [a, b]) if (outside.char(Number(i), String(s).length)) watch.text(s, i);
        return substring(s, a, b);
    };
    watch.state.nameOf = (list) => list.name;
    return true;
}

export async function create(ent, dir, masks = {}) {
    const src = `${pathToFileURL(path.join(dir, 'packages/tessvm/src')).href}/`;
    const { loadProject } = await import(`${src}node/load.ts`);
    const { Vm } = await import(`${src}runtime/engine.ts`);
    const { stage } = await import(`${src}runtime/model.ts`);
    const loaded = await loadProject(ent, { assetDirs: [] });
    const vm = new Vm({ renderer: null, audio: null });
    vm.load(loaded.project);
    const watch = watcher(lenientFor(loaded.project));
    const attached = guard(vm, watch);
    // no pictures are decoded here: the shapes whose outline is known collide as they are drawn, the rest as full rectangles
    const solid = new Map();
    if (vm.masks && 'loader' in vm.masks) {
        const whole = (w, h, data) => ({ width: w, height: h, data, trimX: 0, trimY: 0, trimWidth: w, trimHeight: h });
        const keys = objectKeys(vm.targets, loaded.project.scenes.map((s) => s.id), (t) => t.sceneId);
        const drawn = new Map(vm.targets.flatMap((t, i) => (t.pictures ?? []).map((p, n) => [p.id, masks[`${keys[i]}/${n}`]])));
        vm.masks.loader = (key, w, h) => {
            const known = drawn.get(key);
            if (known && known.w === w && known.h === h) return whole(w, h, known.data);
            if (!solid.has(`${w}x${h}`)) solid.set(`${w}x${h}`, whole(w, h, new Uint8Array(w * h).fill(255)));
            return solid.get(`${w}x${h}`);
        };
    }
    // the page's own conversion (web/boot.ts): pointer in stage units to the engine's world
    const point = (x, y) => [x * stage.scale + stage.worldWidth / 2, -y * stage.scale + stage.worldHeight / 2];
    return {
        frameMs: 1000 / vm.frameRate,
        start: (begin) => { if (begin) arm(vm, begin, assign); watch.state.hit = null; return vm.start(); },
        stop: () => vm.stop(),
        tick: () => vm.tick(),
        running: () => vm.state === 'run',
        outOfRange: () => watch.state.hit,
        unchecked: attached ? null : UNCHECKED,
        key(type, code) {
            if (type === 'down') {
                vm.pressedKeys.add(code);
                vm.fireEvent('keyPress', String(code));
            } else vm.pressedKeys.delete(code);
        },
        // the same steps the tessvm page takes for a pointer
        mouse(type, x, y) {
            vm.mouseX = x;
            vm.mouseY = y;
            vm.pointerSeen = true;
            if (type === 'down') {
                vm.mouseDown = true;
                vm.fireEvent('mouse_clicked');
                const hit = vm.entityAtPoint(...point(x, y));
                if (hit) {
                    vm.clickedEntityId = hit.id;
                    vm.fireEventOn('when_object_click', hit);
                }
            } else if (type === 'up') {
                vm.mouseDown = false;
                vm.fireEvent('mouse_click_cancled');
                const id = vm.clickedEntityId;
                vm.clickedEntityId = null;
                const entity = id && vm.targets.flatMap((t) => [t.entity, ...t.clones]).find((c) => c.id === id);
                if (entity) vm.fireEventOn('when_object_click_canceled', entity);
            }
        },
        getVar(name) {
            return vm.variables.find((v) => v.name === name && !v.isList)?.value;
        },
        setVar: (name, value, index) => assign(vm, name, value, index),
        buttons: (mask) => vm.extras.buttonsChanged(mask),
        wheel: (x, y) => vm.extras.scrolled(x, y),
        state: (names) => collect(vm, names),
        errors: () => [...errorsOf(vm), ...watch.state.notes],
    };
}
