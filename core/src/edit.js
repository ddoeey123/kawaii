// several replacements in one command, so a change and its check share one shell call
import fs from 'node:fs';
import path from 'node:path';

const BLOCK = /^<<<<( all)?[ \t]*\n([\s\S]*?)^====[ \t]*\n([\s\S]*?)^>>>>[ \t]*$/gm;
const SKIP = new Set(['.kawai', '.git', '.claude', 'node_modules']);

/** a work folder's sources: work.kw first, then every other .kw and .js in it */
function sources(dir, at = dir) {
    const found = [];
    for (const e of fs.readdirSync(at, { withFileTypes: true })) {
        if (e.isDirectory() && !SKIP.has(e.name)) found.push(...sources(dir, path.join(at, e.name)));
        else if (e.isFile() && /\.(kw|js|mjs|test)$/.test(e.name)) found.push(path.join(at, e.name));
    }
    return found.sort((a, b) => (path.relative(dir, b) === 'work.kw') - (path.relative(dir, a) === 'work.kw'));
}

export function edit(target, input) {
    const folder = fs.statSync(target).isDirectory();
    const files = (folder ? sources(target) : [target]).map((file) => {
        const source = fs.readFileSync(file, 'utf8');
        let text = source.replace(/\r\n/g, '\n');
        if (!text.endsWith('\n')) text += '\n';
        return { file, source, text, changed: false, name: folder ? path.relative(target, file).replaceAll('\\', '/') : path.basename(file) };
    });
    const blocks = [...input.replace(/\r\n/g, '\n').matchAll(BLOCK)];
    if (!blocks.length) throw new Error('edit: give blocks on stdin: a `<<<<` line, the old lines, `====`, the new lines, `>>>>`');
    blocks.forEach(([, all, old, next], i) => {
        const find = (part, whole) => files.map((f) => {
            const at = [];
            for (let p = f.text.indexOf(part); p >= 0; p = f.text.indexOf(part, p + part.length)) if (!whole || p === 0 || f.text[p - 1] === '\n') at.push(p);
            return { f, at };
        }).filter((h) => h.at.length);
        // whole lines first (indentation included); one line that matches none may be a part of a line
        let [from, to] = [old, next];
        let hits = find(from, true);
        if (!hits.length && old.indexOf('\n') === old.length - 1 && old.trim()) {
            const part = find(old.slice(0, -1), false);
            if (part.reduce((n, h) => n + h.at.length, 0) === 1 || (all && part.length)) [from, to, hits] = [old.slice(0, -1), next.replace(/\n$/, ''), part];
        }
        const count = hits.reduce((n, h) => n + h.at.length, 0);
        const first = old.split('\n')[0];
        if (!count) throw new Error(`edit: change ${i + 1} not found in ${folder ? "the work's .kw/.js/.mjs/.test files" : files[0].name} (nothing was written). its lines must match exactly, indentation too (or give a part of one line): ${first}`);
        if (count > 1 && !all) throw new Error(`edit: change ${i + 1} matches ${count} places in ${hits.map((h) => h.f.name).join(', ')} (nothing was written): add a neighbouring line, or open it with \`<<<< all\`: ${first}`);
        for (const { f, at } of hits) {
            for (const p of at.reverse()) f.text = f.text.slice(0, p) + to + f.text.slice(p + from.length);
            f.changed = true;
        }
    });
    const written = files.filter((f) => f.changed);
    for (const f of written) fs.writeFileSync(f.file, f.source.includes('\r\n') ? f.text.replace(/\n/g, '\r\n') : f.text);
    return `${blocks.length} change(s) written to ${written.map((f) => f.name).join(', ')}`;
}
