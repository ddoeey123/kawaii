// Regenerates data/registry.json from the installed engine: node src/extract.js
import fs from 'node:fs';
import { openEngine } from './engine.js';

const EXTRACT = `(() => {
    const category = {};
    for (const c of EntryStatic.getAllBlocks()) for (const b of c.blocks) category[b] ??= c.category;
    const keep = (name, b) => category[name]
        || !b.class || /^(function_|jr_|ai_repeat|ai_if|Talebot_|hidden)/.test(name)
        || ['angle','number','text','color','text_color','True','False'].includes(name);
    const hardware = new Set(Object.keys(Entry.HARDWARE_LIST ?? {}));
    const slot = (p) => {
        if (!p) return null;
        const options = p.type === 'Dropdown' && p.options ? p.options.map((o) => o[1]) : undefined;
        const labels = p.type === 'Dropdown' && p.options ? p.options.map((o) => o[0]) : undefined;
        return { t: p.type, a: p.accept, m: p.menuName, o: options, l: labels };
    };
    const out = {};
    for (const [name, b] of Object.entries(Entry.block)) {
        if (!b || typeof b !== 'object' || !b.skeleton || /^(func_|stringParam_|booleanParam_)/.test(name)) continue;
        const hw = /hardware|arduino|hamster|robot|neobot|microbit|byrobot|dplay|_drone|turtle|cobl|ev3/i.test(String(b.isNotFor ?? ''));
        const inPalette = category[name] && !/arduino|hardware/.test(category[name]);
        const special = /^(function_|Talebot_|ai_repeat_until_reach|continue_repeat|stop_repeat)/.test(name)
            || ['angle','number','text','color','text_color','True','False','get_pictures','get_sounds','get_variable','get_func_variable','set_func_variable'].includes(name);
        if (!inPalette && !special && (b.class && /^[A-Z]|_/.test(b.class) && hw)) continue;
        if (!inPalette && !special && (b.isNotFor?.length)) continue;
        const def = (b.def?.params ?? []).map((d) => (d && typeof d === 'object' ? d.type : d));
        out[name] = {
            sk: b.skeleton, c: category[name], p: (b.params ?? []).map(slot), def, s: (b.statements ?? []).length,
            tpl: String((Lang.template && Lang.template[name]) || b.template || ''),
        };
    }
    return JSON.stringify({ blocks: out, version: Entry.version ?? null });
})()`;

const engine = await openEngine({ scale: 1 });
const data = JSON.parse(await engine.evaluate(EXTRACT));
await engine.close();
fs.writeFileSync(new URL('../data/registry.json', import.meta.url), JSON.stringify(data));
const names = Object.keys(data.blocks);
console.log('blocks', names.length, 'version', data.version);
