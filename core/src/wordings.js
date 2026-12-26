// What each text box can be told to show, read from the compiled project, so that a wording no run happens to reach is still held
// against its plate. One group per source: a list nothing changes, a variable only ever given fixed words, or the fixed words one
// script writes. A group is only measured against a box showing one of its own strings: words of one place say nothing of another.
const MUTATE_LIST = new Set(['add_value_to_list', 'remove_value_from_list', 'insert_value_to_list', 'change_value_list_index']);
const parse = (text) => JSON.parse(text || '[]');

function walk(node, visit) {
    if (Array.isArray(node)) { for (const x of node) walk(x, visit); return; }
    if (!node || typeof node !== 'object') return;
    visit(node);
    walk(node.params ?? [], visit);
    walk(node.statements ?? [], visit);
}

/** the fixed words of a value block, or null */
const literal = (p) => (typeof p === 'string' ? p : p?.type === 'text' || p?.type === 'number' ? String(p.params[0]) : null);

export function wordings(project) {
    const functions = new Map((project.functions ?? []).map((f) => [`func_${f.id}`, parse(f.content)]));
    const scripts = (project.objects ?? []).map((o) => parse(o.script));
    const lists = new Map();
    const variables = new Map();
    for (const v of project.variables ?? []) {
        if (v.variableType === 'list') lists.set(v.id, (v.array ?? []).map((x) => String(x.data)));
        else if (v.variableType === 'variable' || v.variableType === 'slide') variables.set(v.id, [String(v.value)]);
    }
    walk([scripts, [...functions.values()]], (b) => {
        if (MUTATE_LIST.has(b.type)) for (const p of b.params ?? []) lists.delete(p);
        else if (b.type === 'set_variable' || b.type === 'change_variable') {
            const [id, value] = b.params;
            const words = b.type === 'set_variable' ? literal(value) : null;
            if (words === null) variables.delete(id);
            else variables.get(id)?.push(words);
        }
    });
    const found = {};
    (project.objects ?? []).forEach((object, i) => {
        if (object.objectType !== 'textBox') return;
        // copies of a box stand in their own places with their own words: one copy's wording says nothing of another's plate
        let copied = false;
        walk(scripts[i], (b) => { if (b.type === 'create_clone') copied = true; });
        if (copied) return;
        const groups = new Map();
        const add = (key, words) => { const group = groups.get(key) ?? groups.set(key, new Set()).get(key); for (const w of words) if (w.trim()) group.add(w); };
        scripts[i].forEach((thread, t) => {
            const seen = new Set();
            const visit = (b) => {
                if (functions.has(b.type) && !seen.has(b.type)) { seen.add(b.type); walk(functions.get(b.type), visit); }
                if (b.type !== 'text_write') return;
                const [value] = b.params;
                const words = literal(value);
                if (words !== null) add(`stack ${t}`, [words]);
                else if (value?.type === 'value_of_index_from_list') add(value.params.find((p) => lists.has(p)), lists.get(value.params.find((p) => lists.has(p))) ?? []);
                else if (value?.type === 'get_variable') add(value.params[0], variables.get(value.params[0]) ?? []);
            };
            walk(thread, visit);
        });
        const several = [...groups.values()].filter((g) => g.size > 1).map((g) => [...g]);
        if (several.length) found[object.name] = [...(found[object.name] ?? []), ...several];
    });
    return found;
}
