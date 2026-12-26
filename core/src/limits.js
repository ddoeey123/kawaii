// Entry's save limits (official notice, https://playentry.org/community/notice/5f22ab74d4cc22002ced3248):
// the coding data (blocks, variables and lists) may not pass 16 MB, and the whole work (objects, pictures, sounds) stays under 50 MB.
// The lines below are 16 and 49 MB: a little room, since how Entry counts exactly is not published.
export const LIMIT = { code: 16e6, total: 49e6 };

const bytes = (text) => Buffer.byteLength(text, 'utf8');

/** sizes in bytes: block code, variables/lists (the notice counts their values too), and the whole work */
export function sizes(project, files) {
    let blocks = 0;
    for (const o of project.objects) blocks += bytes(o.script ?? '');
    for (const f of project.functions ?? []) blocks += bytes(f.content ?? '');
    const data = bytes(JSON.stringify(project.variables ?? []));
    let assets = 0;
    for (const buffer of files.values()) assets += buffer.length;
    return { blocks, data, code: blocks + data, total: bytes(JSON.stringify(project)) + assets };
}

const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;

/** a warning for the AI when a limit is passed or close (90%); null when there is room */
export function limitNote(project, files) {
    const s = sizes(project, files);
    const lines = [];
    for (const [name, value, line, what] of [['code', s.code, LIMIT.code, `blocks ${mb(s.blocks)} + variables/lists ${mb(s.data)}`], ['total', s.total, LIMIT.total, 'objects, pictures, sounds and code']]) {
        if (value > line) lines.push(`WARNING ${name === 'code' ? 'coding data' : 'whole work'} ${mb(value)} is over the ${mb(line)} line (${what}): Entry will refuse to save it online. Cut it before delivering`);
        else if (value > line * 0.9) lines.push(`warning: ${name === 'code' ? 'coding data' : 'whole work'} ${mb(value)} is close to the ${mb(line)} line (${what})`);
    }
    return lines.length ? `${lines.join('\n')}\nhow to cut: help size` : null;
}
