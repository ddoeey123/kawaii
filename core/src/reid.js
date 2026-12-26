// Gives a work brought in from elsewhere this tool's ids (only for a product with its own ids), before any
// text is written from it. An id is replaced only where the block definitions say a slot holds one: a text,
// a name or a list value that happens to look like an id stays as it is.
import fs from 'node:fs';
import { product } from './product.js';
import { hashId, blockId, resetIds } from './ent.js';

const BLOCKS = JSON.parse(fs.readFileSync(new URL('../data/registry.json', import.meta.url), 'utf8')).blocks;

const DEFAULTS = new Set(['7dwq', 'brih', '1vu8']); // what the editor itself puts in every new work
const WORDS = new Set(['self', 'mouse', 'wall', 'wall_up', 'wall_down', 'wall_right', 'wall_left', 'all', 'null', 'none', 'time', 'name', 'size', 'x', 'y']);
const MENU = { variables: 'variable', lists: 'variable', messages: 'message', sounds: 'sound', pictures: 'picture', scenes: 'scene', tables: 'table' };

const script = (text) => { try { return JSON.parse(text || '[]'); } catch { return null; } };

export function reid(project) {
    const keeps = (id) => DEFAULTS.has(id) || WORDS.has(id) || (id.length === 4 && product.idFilter(id));
    const objects = project.objects ?? [];
    const functions = project.functions ?? [];
    const scripts = [...objects.map((o) => [o, 'script']), ...functions.map((f) => [f, 'content'])]
        .map(([owner, key]) => ({ owner, key, threads: script(owner[key]) })).filter((s) => s.threads);
    // no new id may be one that stays in the work (the ones being replaced do not count against the pool)
    const staying = [];
    JSON.stringify([project, scripts.map((s) => s.threads)], (key, value) => {
        if (key === 'id' && typeof value === 'string' && keeps(value)) staying.push({ id: value });
        return value;
    });
    resetIds(JSON.stringify(staying));

    const kinds = { object: new Map(), scene: new Map(), picture: new Map(), sound: new Map(), variable: new Map(), message: new Map(), function: new Map(), local: new Map(), param: new Map(), table: new Map() };
    const add = (kind, id) => { if (typeof id === 'string' && !keeps(id) && !kinds[kind].has(id)) kinds[kind].set(id, hashId()); };
    for (const o of objects) {
        add('object', o.id);
        for (const p of o.sprite?.pictures ?? []) add('picture', p.id);
        for (const s of o.sprite?.sounds ?? []) add('sound', s.id);
    }
    for (const s of project.scenes ?? []) add('scene', s.id);
    // saved (cloud, real-time) values live on Entry's server under these ids: changing one would lose them
    for (const v of project.variables ?? []) if (!v.isCloud && !v.isRealTime) add('variable', v.id);
    for (const m of project.messages ?? []) add('message', m.id);
    for (const t of project.tables ?? []) add('table', t.id);
    for (const f of functions) add('function', f.id);
    const to = (kind, id) => kinds[kind].get(id) ?? id;
    for (const f of functions) {
        for (const l of f.localVariables ?? []) {
            if (typeof l.id !== 'string') continue;
            const own = l.id.startsWith(`${f.id}_`);
            const rest = own ? l.id.slice(f.id.length + 1) : l.id;
            const next = keeps(rest) ? rest : hashId();
            kinds.local.set(l.id, own ? `${to('function', f.id)}_${next}` : next);
        }
    }
    const PARAM = /^(stringParam|booleanParam)_(.+)$/;
    const walk = (node, visit) => {
        if (Array.isArray(node)) return node.forEach((n) => walk(n, visit));
        if (!node || typeof node !== 'object') return;
        if (typeof node.type === 'string') visit(node);
        for (const v of Object.values(node)) walk(v, visit);
    };
    for (const s of scripts) walk(s.threads, (b) => add('param', PARAM.exec(b.type)?.[2]));

    // blocks: what each one refers to
    for (const s of scripts) {
        walk(s.threads, (b) => {
            const call = /^func_(.+)$/.exec(b.type);
            if (call) b.type = `func_${to('function', call[1])}`;
            const param = PARAM.exec(b.type);
            if (param) b.type = `${param[1]}_${to('param', param[2])}`;
            const slots = BLOCKS[b.type]?.p ?? [];
            (Array.isArray(b.params) ? b.params : []).forEach((value, i) => {
                if (typeof value !== 'string' || slots[i]?.t !== 'DropdownDynamic') return;
                const menu = slots[i].m;
                if (menu) b.params[i] = to(MENU[menu] ?? 'object', value);
                else b.params[i] = kinds.local.get(value) ?? to('table', value);
            });
        });
    }
    // block and memo ids come last: in a huge work the ids above are the ones that must get theirs
    for (const s of scripts) walk(s.threads, (b) => { if (typeof b.id === 'string' && !keeps(b.id)) b.id = blockId(); });
    for (const s of scripts) s.owner[s.key] = JSON.stringify(s.threads);

    for (const o of objects) {
        o.id = to('object', o.id);
        if (o.scene !== undefined) o.scene = to('scene', o.scene);
        if (o.selectedPictureId !== undefined) o.selectedPictureId = to('picture', o.selectedPictureId);
        if (o.selectedSoundId !== undefined) o.selectedSoundId = to('sound', o.selectedSoundId);
        for (const p of o.sprite?.pictures ?? []) p.id = to('picture', p.id);
        for (const x of o.sprite?.sounds ?? []) x.id = to('sound', x.id);
        if (o.selectedPicture?.id !== undefined) o.selectedPicture.id = to('picture', o.selectedPicture.id);
    }
    for (const s of project.scenes ?? []) s.id = to('scene', s.id);
    for (const v of project.variables ?? []) {
        v.id = to('variable', v.id);
        if (v.object) v.object = to('object', v.object);
    }
    for (const m of project.messages ?? []) m.id = to('message', m.id);
    for (const t of project.tables ?? []) t.id = to('table', t.id);
    for (const f of functions) {
        f.id = to('function', f.id);
        for (const l of f.localVariables ?? []) l.id = kinds.local.get(l.id) ?? l.id;
    }
    if (project.interface?.object) project.interface.object = to('object', project.interface.object);
    return project;
}
