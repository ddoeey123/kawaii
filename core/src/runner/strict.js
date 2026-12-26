// Entry stops a work on an index outside a list or a text; the fast runtimes read 0 and carry on. In node mode they are made to stop
// at the same places (measured on the normal engine, case by case). Nothing of an installed runtime is changed.

/** which indexes stop Entry, by what is done with them (n = length of the list or text) */
export const outside = {
    item: (k, n) => !(Number.isInteger(k) && k >= 1 && k <= n),
    // Entry takes a fraction for a character position (`char(s, 1.5)` runs)
    char: (k, n) => !(k >= 1 && k <= n),
    insert: (k, n) => Number.isNaN(k) || k === 0 || k > n + 1,
    remove: (k, n) => Number.isNaN(k) || k > n,
};

/** lenient: a work made for a fast runtime does not run on Entry itself, so a miss is written down and the run goes on, as that runtime does */
export function watcher(lenient = false) {
    const state = { hit: null, notes: [], nameOf: () => null };
    // a lenient run can miss thousands of times: one note per list (or text), and nothing more is worked out for it
    const noted = new Set();
    const fail = (message) => {
        if (lenient) {
            const note = `${message} (this work asks for a fast runtime: not stopped)`;
            if (state.notes.length < 5 && !state.notes.includes(note)) state.notes.push(note);
            return;
        }
        state.hit = message;
        throw new Error(message);
    };
    const list = (L, k) => {
        if (lenient && (noted.size >= 5 || noted.has(L))) return;
        noted.add(L);
        const name = state.nameOf(L);
        fail(`list index out of range: ${name ? `list "${name}"` : 'a list'} has ${L.length ?? L.values?.length ?? L.array?.length} items, index ${Number.isNaN(k) ? 'is not a number' : k}`);
    };
    const text = (s, k) => {
        if (lenient && (noted.size >= 5 || noted.has('text'))) return;
        noted.add('text');
        fail(`text index out of range: "${String(s).slice(0, 20)}" has ${String(s).length} characters, index ${k}`);
    };
    return { state, list, text };
}

// the variables a work reads to find out it is on tessvm or on the Cojam accelerator
export const lenientFor = (project) => (project.variables ?? []).some((v) => /tessvm|^\$ACCEL$/i.test(v.name));
/** said instead of staying silent when an update of a runtime moved what the checks hang on */
export const UNCHECKED = 'list and text index errors are NOT being checked (the runtime changed): `no run errors` does not cover them; use --runner entry for that';
