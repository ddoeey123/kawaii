// Points any AI at the guide: a few lines in AGENTS.md / CLAUDE.md (read every session, so kept tiny)
// plus a skill holding the full guide. Existing files keep their content; our block is replaceable.
import fs from 'node:fs';
import path from 'node:path';
import { engineUnavailable } from './engine.js';
import { product, guideText } from './product.js';
import { status as vmStatus } from './vm.js';

// named after the product, so two tools set up in one folder do not overwrite each other's block
const BEGIN = () => `<!-- ${product.cmd}:begin -->`;
const END = () => `<!-- ${product.cmd}:end -->`;

const fallback = () => `If \`${product.cmd}\` is not on PATH: \`node "${product.bin.replace(/\\/g, '/')}"\`.`;
const pointer = () => `Entry works (playentry.org, 엔트리, .ent): use ${product.cmd}. Before such a task run \`${product.cmd} help guide\` and follow it. To put a work on playentry.org (only when the user asks): \`${product.cmd} help publish\`. ${fallback()}`;

function upsert(file, body) {
    const block = `${BEGIN()}\n${body}\n${END()}`;
    const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    const from = old.indexOf(BEGIN());
    const to = old.indexOf(END());
    const next = from >= 0 && to > from
        ? old.slice(0, from) + block + old.slice(to + END().length)
        : `${old}${old && !old.endsWith('\n\n') ? '\n\n' : ''}${block}\n`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, next);
}

/** is the pointer already in this folder or one above it? */
function pointed(dir) {
    for (let at = path.resolve(dir); ; at = path.dirname(at)) {
        const file = path.join(at, 'AGENTS.md');
        if (fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes(BEGIN())) return true;
        if (at === path.dirname(at)) return false;
    }
}

function write(dir) {
    upsert(path.join(dir, 'AGENTS.md'), pointer());
    upsert(path.join(dir, 'CLAUDE.md'), '@AGENTS.md');
    upsert(path.join(dir, 'GEMINI.md'), '@AGENTS.md');
}

/** for a new or imported work: the files, unless an outer folder already has them. returns what to say, or null */
export function point(dir) {
    if (!product.bin || pointed(dir)) return null;
    write(dir);
    return `AI instructions written in ${dir}: AGENTS.md, CLAUDE.md, GEMINI.md`;
}

export function setup(dir) {
    write(dir);
    const skillFile = path.join(dir, `.claude/skills/${product.cmd}/SKILL.md`);
    fs.mkdirSync(path.dirname(skillFile), { recursive: true });
    fs.writeFileSync(skillFile, `${guideText()}\n${fallback()}\n`);
    const problem = engineUnavailable();
    return [
        `installed in ${path.resolve(dir)}: AGENTS.md, CLAUDE.md, GEMINI.md, .claude/skills/${product.cmd}`,
        problem ? `warning: ${problem}\n  without it .ent can still be built, but not verified or previewed.` : 'engine: ok (offline)',
        '',
        'optional runner for heavy works (3D worlds, shooters):',
        vmStatus(),
    ].join('\n');
}
