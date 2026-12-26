// Strip the block properties Entry fills in again on load (the same trick as the console snippet in `help size`).
const DEFAULTS = { movable: null, readOnly: null, deletable: 1, emphasized: false, copyable: true, assemble: true };

function slimBlock(block, top) {
    if (!block || typeof block !== 'object' || block.type === 'comment') return;
    for (const key in DEFAULTS) if (block[key] === DEFAULTS[key]) delete block[key];
    // only the first block of a stack keeps its position; the rest is laid out again on load
    for (const key of ['x', 'y']) if (!top || block[key] === 0) delete block[key];
    for (const p of block.params ?? []) if (p?.type) slimBlock(p, false);
    for (const stack of block.statements ?? []) for (const b of stack) slimBlock(b, false);
    for (const key of ['params', 'statements', 'extensions']) if (Array.isArray(block[key]) && !block[key].length) delete block[key];
}

function slimCode(text) {
    const threads = JSON.parse(text);
    for (const thread of threads) thread.forEach((b, i) => slimBlock(b, i === 0));
    return JSON.stringify(threads);
}

/** in place; returns [before, after] characters of block code */
export function slim(project) {
    let before = 0;
    let after = 0;
    for (const [record, key] of [...project.objects.map((o) => [o, 'script']), ...(project.functions ?? []).map((f) => [f, 'content'])]) {
        before += record[key].length;
        record[key] = slimCode(record[key]);
        after += record[key].length;
    }
    return [before, after];
}

/** is the work already in the stripped form (the first block of a stack has none of the default properties)? */
export function stripped(project) {
    for (const code of [...project.objects.map((o) => o.script), ...(project.functions ?? []).map((f) => f.content)]) {
        const first = JSON.parse(code || '[]')[0]?.[0];
        if (first) return !('copyable' in first || 'movable' in first);
    }
    return false;
}
