// Partial reading: an outline of every source file, or only the blocks asked for.
import fs from 'node:fs';
import path from 'node:path';

const HEAD = /^(object|textbox|def)\s+("[^"]*"|[^\s(]+)/;

function sources(dir) {
    const code = path.join(dir, 'code');
    const files = ['work.kw', ...(fs.existsSync(code) ? fs.readdirSync(code).map((f) => `code/${f}`) : [])];
    return files.filter((f) => fs.existsSync(path.join(dir, f))).map((file) => ({ file, lines: fs.readFileSync(path.join(dir, file), 'utf8').split(/\r?\n/) }));
}

/** top-level object/def sections: from the head line to the next top-level line */
function sections(lines) {
    const found = [];
    lines.forEach((line, i) => {
        if (!line.trim() || /^\s|^#/.test(line)) return;
        if (found.length) found.at(-1).end ??= i;
        const m = HEAD.exec(line);
        if (m) found.push({ kind: m[1], name: m[2].replace(/^"|"$/g, ''), start: i });
    });
    if (found.length) found.at(-1).end ??= lines.length;
    return found;
}

/** show(dir) = outline; show(dir, name) = that object or def; show(dir, name, event) = one stack */
export function show(dir, name, event) {
    const out = [];
    for (const { file, lines } of sources(dir)) {
        for (const s of sections(lines)) {
            if (name === undefined) {
                const hats = lines.slice(s.start, s.end).flatMap((l, i) => (/^\s+(on\s|loose)/.test(l) ? [`${l.trim().replace(/^on /, '')}:${s.start + i + 1}`] : []));
                out.push(`${file}:${s.start + 1}-${s.end} ${s.kind} ${s.name}${hats.length ? `  [${hats.join(', ')}]` : ''}`);
                continue;
            }
            if (s.name !== name) continue;
            let [from, to] = [s.start, s.end];
            const ranges = [];
            if (event) {
                for (let i = from + 1; i < to; i++) {
                    const m = /^(\s+)(on\s.*|loose.*)$/.exec(lines[i]);
                    if (!m || !m[2].includes(event)) continue;
                    let j = i + 1;
                    while (j < to && (!lines[j].trim() || lines[j].startsWith(`${m[1]} `))) j++;
                    ranges.push([i, j]);
                }
            } else ranges.push([from, to]);
            for (const [a, b] of ranges) out.push(`${file}:${a + 1}\n${lines.slice(a, b).join('\n').trimEnd()}`);
        }
    }
    return out.join('\n') || 'not found';
}
