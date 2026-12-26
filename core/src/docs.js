// Short names and descriptions of blocks (data/blocks-*.txt: type|short|description), and block search.
import fs from 'node:fs';
import { REGISTRY, slots } from './syntax.js';

export const DOCS = new Map(); // type → { short, desc }
export const ALIASES = new Map(); // short → type
export const SHORT = new Map(); // type → short

for (const file of ['blocks-core.txt', 'blocks-ext.txt']) {
    for (const line of fs.readFileSync(new URL(`../data/${file}`, import.meta.url), 'utf8').split(/\r?\n/)) {
        if (!line || line.startsWith('#')) continue;
        const [key, short, ...rest] = line.split('|');
        const desc = rest.join('|');
        const types = key.endsWith('*') ? Object.keys(REGISTRY).filter((t) => t.startsWith(key.slice(0, -1))) : [key];
        for (const type of types) {
            if (DOCS.has(type)) continue; // an exact line wins over a later prefix line
            DOCS.set(type, { short, desc });
            if (short && !short.startsWith('=')) {
                ALIASES.set(short, type);
                SHORT.set(type, short);
            }
        }
    }
}

const CATEGORIES = {
    start: '시작', flow: '흐름', moving: '움직임', looks: '생김새', brush: '붓', text: '글상자', sound: '소리',
    judgement: '판단', calc: '계산', variable: '자료', func: '함수', analysis: '데이터분석', expansion: '확장', ai_utilize: '인공지능',
};

const argument = (b, i) => {
    const p = b.p[i];
    if (p.t === 'Block') return p.a === 'boolean' ? 'cond' : 'v';
    if (p.t === 'Dropdown' && p.o && p.o.length < 10) return p.o.join('|');
    if (p.t === 'DropdownDynamic') return { variables: '$var', lists: '@list', messages: '"signal"', scenes: '"scene"', pictures: '"shape"', sounds: '"sound"' }[p.m] ?? (p.m ? `"${p.m}"` : '$var');
    return p.m ?? p.t;
};

/** one line: how to write it, then what it does */
export function line(type) {
    const b = REGISTRY[type];
    const doc = DOCS.get(type);
    const label = () => b.tpl.replace(/%\d+/g, '_').replace(/(\s*_)+\s*$/, '').trim();
    if (doc?.short.startsWith('=')) return `${doc.short.slice(1)}${doc.desc ? `  # ${doc.desc}` : ''}`;
    const args = slots(type).map((i) => argument(b, i));
    const written = `${doc?.short || type}${args.length ? `(${args.join(', ')})` : ''}${b.s ? ' + body' : ''}`;
    // blocks without a description (devices) show the editor's own Korean label
    return `${written}  # ${doc?.desc || label()}${b.c || doc ? '' : ' (device block, unverified)'}`;
}

const categoryOf = (word) => Object.entries(CATEGORIES).find(([en, ko]) => word === en || word === ko)?.[0];

/** block types for the words: several categories are listed together, other words must all match */
export function search(words) {
    const entries = Object.entries(REGISTRY);
    if (words.length === 1 && words[0] === 'hidden') return entries.filter(([, b]) => !b.c && b.sk !== 'basic_text').map(([n]) => n);
    const wanted = words.map(categoryOf);
    if (wanted.every(Boolean)) return wanted.flatMap((c) => entries.filter(([n, b]) => b.c === c && !/Button$|_title(_|$)|^(wildcard|positive|negative)|lecture|goal|function_name/.test(n)).map(([n]) => n));
    const match = (all) => entries.filter(([name, b]) => {
        const text = `${name} ${DOCS.get(name)?.short} ${DOCS.get(name)?.desc} ${b.tpl} ${b.c} ${CATEGORIES[b.c]}`.toLowerCase();
        return words[all ? 'every' : 'some']((w) => text.includes(w.toLowerCase()));
    }).sort((a, b) => Number(!a[1].c) - Number(!b[1].c)).map(([n]) => n);
    const hits = match(true);
    return hits.length ? hits : match(false);
}

export const categories = CATEGORIES;
