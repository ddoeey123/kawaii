// work folder (*.kw + assets) → Entry project + asset files.
// With a base .ent (an imported or previously built work) everything the source does not
// change keeps its original ids, positions and unknown fields.
import fs from 'node:fs';
import { MOUSE_PROPS, SCROLL_SIGNAL, ALIASES as SPECIAL_ALIASES } from './special.js';
import { createHash } from 'node:crypto';
import { painter, render, sandboxed } from './paint.js';
import path from 'node:path';
import crypto from 'node:crypto';
import { STDLIB, NEEDS } from './stdlib.js';
import {
    REGISTRY, KwError, tree, parser, tokenize, unquote, KEYS, EVENTS, OPS, COMPARE, SELF_PROPS, MATH, FUNCS, WALLS,
    SETTERS, SIMPLE, STOP, slots, LITERALS, isValueBlock, isBooleanBlock,
} from './syntax.js';
import { ALIASES, line } from './docs.js';
import { product } from './product.js';
import { blockId, hashId, resetIds, fileId, assetPath, imageSize, soundDuration } from './ent.js';
import { glyphs, GLYPH_SCALE } from './glyphs.js';

export const round2 = (n) => Math.round(n * 100) / 100;
/**
 * Source text as UTF-8. A shell that writes with the console code page (cp949 on Korean Windows) leaves a file that is not
 * UTF-8: when it decodes cleanly as cp949 the file is converted in place; text already destroyed (U+FFFD) is reported.
 */
function readSource(full, file) {
    const buf = fs.readFileSync(full);
    const BAD = String.fromCharCode(0xfffd);
    let text;
    try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
        text = new TextDecoder('euc-kr').decode(buf);
        if (!text.includes(BAD)) fs.writeFileSync(full, text);
    }
    if (text.includes(BAD)) {
        const line = text.split(/\r?\n/).findIndex((l) => l.includes(BAD)) + 1;
        throw new KwError(`text was damaged when the file was written (a shell encoded it with the console code page). rewrite the file with the Write/Edit tool, not with shell redirection or here-strings`, { file, line });
    }
    return text;
}

/** what a person who knows another language probably meant, plus the nearest real names */
const OTHER_WORDS = {
    for: 'loops are `repeat n`, `while c`, `until c`, `forever`', foreach: 'loops are `repeat n`, `while c`, `until c`, `forever`', loop: '`forever`',
    sleep: '`wait s`', delay: '`wait s`', function: '`def name(args)` at the top level', func: '`def name(args)` at the top level',
    local: '`local NAME` is only valid at the start of a `def`', break: 'there is no break; use `until c` / `stop this`', continue: 'there is no continue; wrap the rest in `if`',
    print: 'no console; show a value with a textbox `write()` or a `var .. show`', console: 'no console; show a value with a textbox `write()` or a `var .. show`',
};
/** words people use for object properties */
const OBJECT_WORDS = {
    hide: '`hidden` (a property: the object starts invisible; `hide` is a statement inside code)', invisible: '`hidden`', visible: 'objects start visible; use `hidden` for the opposite',
    pos: '`at x y`', position: '`at x y`', location: '`at x y`', x: '`at x y`', y: '`at x y`', angle: '`rotation n`', image: '`picture file`', img: '`picture file`',
    width: 'shape size is part of the shape line: `box W H #rrggbb` / `circle 30 #rrggbb`', height: 'shape size is part of the shape line: `box W H #rrggbb` / `circle 30 #rrggbb`',
};
function unknownHint(name, pool, words = OTHER_WORDS) {
    const near = (a, b) => {
        const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
        for (let j = 1; j <= b.length; j++) d[0][j] = j;
        for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        return d[a.length][b.length];
    };
    const close = [...new Set(pool)].map((n) => [near(name.toLowerCase(), n.toLowerCase()), n]).filter(([d]) => d <= 2).sort((x, y) => x[0] - y[0]).slice(0, 3).map(([, n]) => n);
    const usage = close.map((n) => ALIASES.get(n) ?? n).filter((n) => REGISTRY[n]).map((n) => `\n    ${line(n)}`).join("");
    return [words[name] ? `: ${words[name]}` : '', close.length ? `. did you mean ${close.join(', ')}?${usage}` : ''].join('');
}

export const entitySize = (e) => (e.width * Math.abs(e.scaleX) + e.height * Math.abs(e.scaleY)) / 2;
const clone = (v) => JSON.parse(JSON.stringify(v));
const hash = (buf) => crypto.createHash('sha1').update(buf).digest('hex');

export function makeBlock(type, params = [], statements = []) {
    return {
        id: blockId(), x: 0, y: 0, type, params, statements, movable: null, deletable: 1, emphasized: false,
        readOnly: null, copyable: true, assemble: true, extensions: [],
    };
}
const leaf = (type, value) => makeBlock(type, [String(value)]);

/** structure of a block tree without ids and positions, to detect unchanged threads */
export function shape(node) {
    if (Array.isArray(node)) return `[${node.map(shape).join()}]`;
    if (node && typeof node === 'object' && node.type) {
        // number / text / angle wrappers of the same literal behave the same
        const type = ['number', 'text', 'angle'].includes(node.type) ? 'lit' : node.type;
        const params = (node.params ?? []).map(shape);
        while (params.length && params.at(-1) === '_') params.pop();
        const statements = (node.statements ?? []).filter((s) => s?.length).map(shape);
        return `${type}(${params.join()})${statements.join('')}`;
    }
    return node === null || node === undefined ? '_' : String(node);
}

// ---- reading the source ----------------------------------------------------

/** a line that takes nothing under it: indented lines there would be silently lost */
function alone(node) {
    if (node.children.length) throw new KwError(`'${node.text.split(/\s+/, 2).join(' ')}' takes no indented lines (this one would be lost). code and properties go under an \`object\` or \`textbox\` line`, node.children[0]);
}

function readSources(dir) {
    const seen = new Set();
    const nodes = [];
    const load = (file) => {
        const full = path.resolve(dir, file);
        if (seen.has(full)) return;
        seen.add(full);
        if (!fs.existsSync(full)) throw new KwError(`file not found: ${file}`);
        for (const node of tree(readSource(full, file), file)) {
            const include = /^include\s+(.+)$/.exec(node.text);
            if (!include) {
                nodes.push(node);
                continue;
            }
            alone(node);
            const target = include[1].replace(/^["']|["']$/g, '');
            if (!target.includes('*')) load(target);
            else {
                const folder = path.dirname(target);
                const suffix = path.basename(target).replace('*', '');
                for (const name of fs.readdirSync(path.resolve(dir, folder)).sort()) {
                    if (name.endsWith(suffix)) load(path.posix.join(folder, name));
                }
            }
        }
    };
    load('work.kw');
    return nodes;
}

const word = (node, key) => (node.text === key || node.text.startsWith(`${key} `) ? node.text.slice(key.length).trim() : null);
const bare = (s) => (/^(["']).*\1$/.test(s) ? unquote(s) : s);

function literal(token, at) {
    if (token.k === 'num' || token.k === 'str' || token.k === 'color') return token.v;
    if (token.k === 'name') return token.v;
    throw new KwError(`value required: ${token.v}`, at);
}

/** splits off a leading name that may be quoted (so it can hold '=', '@' or newlines) */
function leadingName(rest, stop) {
    const quoted = /^("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')\s*(.*)$/s.exec(rest);
    if (quoted) return [unquote(quoted[1]), quoted[2]];
    const m = stop.exec(rest);
    return m ? [rest.slice(0, m.index).trim(), rest.slice(m.index).trim()] : [rest.trim(), ''];
}

/** `var 점수 = 0 show -200 -100 slide 0 10 cloud` */
/** the items of a list made by code at build (tables, vertices, levels): no generator script to run by hand */
function computed(file, node) {
    let items;
    try {
        items = sandboxed(fs.readFileSync(file, 'utf8'), "typeof list === 'function' ? list() : null", file);
    } catch (e) {
        throw new KwError(`list js ${path.basename(file)}: ${e.message}`, node);
    }
    if (!Array.isArray(items) || items.some((v) => typeof v !== 'string' && !Number.isFinite(v))) throw new KwError(`list js ${path.basename(file)}: define \`function list()\` that returns an array of numbers and texts`, node);
    return items.map((v) => (typeof v === 'number' ? String(Math.round(v * 1e4) / 1e4) : v));
}

/** painting is every pixel in javascript: the same formula, size and frame is taken from the last build */
function painted(dir, source, file, w, h, i) {
    const key = createHash('sha1').update(`${w}x${h}#${i}\n${source}`).digest('hex');
    const cache = path.join(dir, '.kawai', 'paint', `${key}.png`);
    if (fs.existsSync(cache)) return fs.readFileSync(cache);
    const png = render(painter(source, file), w, h, i);
    fs.mkdirSync(path.dirname(cache), { recursive: true });
    fs.writeFileSync(cache, png);
    return png;
}

function readData(node, type, rest, dir) {
    let [name, tail] = leadingName(rest, /\s*=|\s+name\s/);
    const record = { name, type, at: node };
    // `var a~2 name "a" = 0` declares a second thing with the same name as another
    const alias = /^name\s+("(?:\\.|[^"\\])*")\s*(.*)$/s.exec(tail);
    if (alias) [record.shown, tail] = [unquote(alias[1]), alias[2]];
    if (!tail.startsWith('=')) throw new KwError(`'= VALUE' required`, node);
    const t = tokenize(tail.slice(1).trim(), node);
    let i = 0;
    const number = () => {
        const neg = t[i]?.v === '-' && t[i]?.k === 'op';
        if (neg) i++;
        if (t[i]?.k !== 'num') return null;
        return Number(t[i++].v) * (neg ? -1 : 1);
    };
    const value = () => {
        if (t[i]?.v === '-' && t[i]?.k === 'op') return String(number());
        return literal(t[i++] ?? {}, node);
    };
    if (type === 'list') {
        if (t[i]?.v === 'file') {
            i++;
            // a path written without quotes is read from the line as it stands
            const bare = t[i]?.k === 'str' ? null : /=\s*file\s+(\S+)$/.exec(node.text)?.[1];
            const file = bare ?? literal(t[i++], node);
            if (bare) i = t.length;
            const full = path.resolve(dir, file);
            if (!fs.statSync(full, { throwIfNoEntry: false })?.isFile()) throw new KwError(`list file: no file '${file}'`, node);
            record.items = fs.readFileSync(full, 'utf8').replace(/\r?\n$/, '').split(/\r?\n/);
        } else if (t[i]?.v === 'js') {
            i++;
            const bare = t[i]?.k === 'str' ? null : /=\s*js\s+(\S+)$/.exec(node.text)?.[1];
            const file = bare ?? literal(t[i++], node);
            if (bare) i = t.length;
            record.items = computed(path.resolve(dir, file), node);
        } else {
            if (t[i++]?.v !== '[') throw new KwError("list takes = [a, b] or = file 'path'", node);
            record.items = [];
            while (t[i] && t[i].v !== ']') {
                record.items.push(value());
                if (t[i]?.v === ',') i++;
            }
            if (t[i++]?.v !== ']') throw new KwError("']' required", node);
        }
    } else record.value = value();
    while (i < t.length) {
        const flag = t[i++].v;
        if (flag === 'show') {
            record.visible = true;
            const x = number();
            if (x !== null) {
                record.x = x;
                record.y = number();
                const w = number();
                if (w !== null) Object.assign(record, { width: w, height: number() });
            }
        } else if (flag === 'hide') record.visible = false; // the default, but often written
        else if (flag === 'cloud') record.cloud = true;
        else if (flag === 'realtime') record.realtime = true;
        else if (flag === 'slide') record.slide = [number(), number()];
        else throw new KwError(`unknown setting: ${flag}`, node);
    }
    return record;
}

/** `def 이름(a, b?, "라벨", c)` or `def "아무 이름"(…)` */
function readDef(node, rest) {
    // `def alias = "label"(…)` when the call name differs from the first label
    const alias = /^("(?:\\.|[^"\\])*"|[^\s("=]+)\s*=\s*(.*)$/s.exec(rest);
    const p = parser(alias ? alias[2] : rest, node);
    const head = p.next();
    if (head.k !== 'name' && head.k !== 'str') throw new KwError('function name required', node);
    const fields = [{ label: head.v }];
    const name = alias ? bare(alias[1]) : head.v;
    if (p.eat('(')) {
        while (!p.eat(')')) {
            const t = p.next();
            if (t.k === 'str') fields.push({ label: t.v });
            else if (t.k === 'name') fields.push({ param: t.v.replace(/\?$/, ''), boolean: t.v.endsWith('?') });
            else throw new KwError(`function slot takes a name or "label" only: ${t.v}`, node);
            p.eat(',');
        }
    }
    p.end();
    return { name, fields, body: node.children, at: node };
}

const OBJECT_KEYS = ['name', 'picture', 'letters', 'paint', 'box', 'circle', 'sound', 'at', 'size', 'scale', 'rotation', 'direction', 'rotate', 'hidden', 'locked', 'background', 'shape', 'text', 'font', 'color', 'bg', 'align', 'linebreak', 'width', 'stroke'];

/** `@"A"` or `@"A" "B" "C"`: the scenes an object is in */
function sceneList(tail) {
    const text = tail.replace(/^@/, '').trim();
    return text.startsWith('"') ? [...text.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => bare(m[0])) : [bare(text)];
}

/** one declaration, one object per scene it is in. section = the scene line it is written under */
function readObject(node, kind, rest, dir, section) {
    const [name, tail] = leadingName(rest, /\s+@/);
    const scenes = tail.startsWith('@') ? sceneList(tail) : [section];
    const object = { name, scene: scenes[0], kind, props: [], data: [], threads: [], at: node, sectioned: Boolean(node.inherited) || (!tail.startsWith('@') && section !== null) };
    const early = [];
    if (!object.name) throw new KwError('object name required', node);
    for (const child of node.children) {
        const key = child.text.split(/\s+/, 1)[0];
        // `key w` with lines under it is the key's script
        if (key === 'key' && child.children.length) { object.threads.push({ ...child, text: `on ${child.text}` }); continue; }
        if (key !== 'on' && key !== 'loose') alone(child);
        // an effect written like a property is one that holds from the start
        if (/^fx(_add)?\(/.test(child.text)) { early.push(child); continue; }
        if (child.text === 'hide') object.props.push({ key: 'hidden', rest: '', at: child });
        else if (key === 'on' || key === 'loose') object.threads.push(child);
        else if (key === 'var' || key === 'list') object.data.push(readData(child, key, child.text.slice(key.length).trim(), dir));
        else if (OBJECT_KEYS.includes(key)) object.props.push({ key, rest: child.text.slice(key.length).trim(), at: child });
        else throw new KwError(`not allowed inside object: '${key}' (code goes under an \`on run\` line; properties ${OBJECT_KEYS.join(' ')}, or on/var/list)${key === 'def' ? '. functions are shared by all objects: put `def` at the top level of work.kw or in code/*.kw, call it as &name()' : unknownHint(key, OBJECT_KEYS, OBJECT_WORDS)}`, child);
    }
    if (early.length) object.threads.unshift({ ...node, text: 'on run', children: early });
    // `var` written at the head of a script means the object's variable
    object.threads = object.threads.map((thread) => {
        let at = 0;
        while (/^(var|list)\s/.test(thread.children[at]?.text ?? '')) at++;
        for (const line of thread.children.slice(0, at)) {
            const key = line.text.split(/\s+/, 1)[0];
            object.data.push(readData(line, key, line.text.slice(key.length).trim(), dir));
        }
        return at ? { ...thread, children: thread.children.slice(at) } : thread;
    });
    // `object` with text and no look was meant as a text box (it would show nothing)
    if (object.kind === 'sprite' && object.props.some((p) => p.key === 'text') && !object.props.some((p) => ['box', 'circle', 'picture', 'paint'].includes(p.key))) object.kind = 'textBox';
    // `for $.u over ..` and `scale = ..` bring their own object variables
    const helpers = new Set();
    eachLine(object.threads, (line) => {
        const m = /^for\s+\$\.([\p{L}\p{N}_?]+)\s+over\s/u.exec(line.text);
        if (m) for (const name of /\sfrom\s/.test(line.text) ? [m[1], `_${m[1]}_i`] : [m[1], `_${m[1]}_i`, `_${m[1]}_k`, `_${m[1]}_n`]) helpers.add(name);
        if (/^scale\s*=/.test(line.text)) helpers.add('_scale0');
    });
    // the same spot written twice is one place, unless the code tells its copies apart by `$.i` (then each line is one)
    let reads = false;
    let counts = false;
    eachLine(object.threads, (line) => {
        reads ||= /\$\.i(?![\p{L}\p{N}_])/u.test(line.text);
        counts ||= /^(for\s+)?\$\.i\s*([-+*/]?=(?!=)|over\b|in\b)/u.test(line.text);
    });
    const written = object.props.filter((p) => p.key === 'at');
    const places = reads && !counts ? written : [...new Map(written.map((p) => [p.rest.trim().split(/[\s,]+/).join(' '), p])).values()];
    // written together they place it several times; apart from each other they stay as before (the last one counts)
    const together = places.every((p, i) => !i || node.children.indexOf(p.at) - node.children.indexOf(places[i - 1].at) === 1);
    if (places.length > 1 && together) spread(object, places, helpers);
    else {
        const at = object.props.find((p) => p.key === 'at' && p.rest.trim().split(/[\s,]+/).length === 4);
        const look = object.props.find((p) => p.key === 'box' || p.key === 'circle');
        if (at && look) {
            const [x, y, w, h] = at.rest.trim().split(/[\s,]+/);
            const rest = look.rest.replace(/^.*?(?=#)/, `${w} ${h} `);
            object.props = object.props.map((p) => (p === at ? { ...p, rest: `${x} ${y}` } : p === look ? { ...p, rest } : p));
        }
    }
    // `letters` on an `object`: the letters are pictures, one clone each
    const stroke = object.props.find((p) => p.key === 'stroke');
    const word = object.props.find((p) => p.key === 'letters');
    if (stroke && !(word && object.kind === 'sprite')) throw new KwError('stroke goes with `letters` on an `object`', stroke.at);
    if (word && object.kind === 'sprite') pictureLetters(object, word, helpers, dir);
    for (const name of helpers) if (!object.data.some((d) => d.name === name)) object.data.push({ type: 'var', name, value: '0', at: node });
    const copies = scenes.map((scene, i) => ({ ...object, scene, props: [...object.props], copy: scenes.length > 1 ? i : null }));
    const letters = object.props.find((p) => p.key === 'letters');
    if (!letters) return copies;
    if (object.kind !== 'textBox') throw new KwError('letters "TEXT" belongs to a textbox or an object', letters.at);
    const chars = [...bare(letters.rest)];
    const shown = chars.map((c, at) => [c, at]).filter(([c]) => c.trim());
    if (!shown.length) throw new KwError('letters "TEXT"', letters.at);
    // one text box per letter: the same code, its own `$.i` (0..), `$.n` and `$.home` (where it rests), those the code reads
    const code = JSON.stringify(object.threads);
    return copies.flatMap((copy) => shown.map(([char, at], i) => {
        const own = [['i', i], ['n', shown.length], ['home', 0]].filter(([n]) => new RegExp(`\\$\\.${n}(?![\\p{L}\\p{N}_])`, 'u').test(code) && !copy.data.some((d) => d.name === n))
            .map(([name, value]) => ({ type: 'var', name, value: String(value), at: letters.at }));
        return { ...copy, name: `${name}${i + 1}`, props: [...copy.props], data: [...copy.data, ...own], copy: copy.copy, letter: { chars, at, char } };
    }));
}

const eachLine = (nodes, see) => { for (const n of nodes) { see(n); eachLine(n.children, see); } };

/** a line the compiler writes itself, reported at `at` */
const made = (at, text, children = []) => ({ ...at, text, children, synthetic: true });

/** `letters "HI"` on an `object`: a picture of each character in the given font, and one clone standing at each letter's place */
function pictureLetters(object, prop, helpers, dir) {
    const own = Object.fromEntries(object.props.map((p) => [p.key, p]));
    const other = object.props.find((p) => ['picture', 'paint', 'box', 'circle', 'shape', 'text', 'size', 'scale'].includes(p.key));
    if (other) throw new KwError(`an object with \`letters\` gets its look from them: drop \`${other.key}\` (size = the font's px; grow in code with \`scale =\`)`, other.at);
    if (object.props.filter((p) => p.key === 'at').length > 1) throw new KwError('letters take one `at X Y`: the centre of the word', prop.at);
    const chars = [...bare(prop.rest)];
    if (!chars.some((c) => c.trim())) throw new KwError('letters "TEXT"', prop.at);
    const [x, y] = own.at ? numbers(own.at, 2) : [0, 0];
    const outline = own.stroke ? /^(#\S+)(?:\s+(\d+(?:\.\d+)?))?$/.exec(own.stroke.rest) : null;
    if (own.stroke && !outline) throw new KwError('stroke #color [width px]', own.stroke.at);
    let drawn;
    try {
        drawn = glyphs(dir, {
            font: own.font ? bare(own.font.rest) : 'bold 48px sans-serif',
            colors: own.color ? own.color.rest.split(/[\s,]+/).map(bare) : ['#000000'],
            stroke: outline ? [outline[1], Number(outline[2] ?? 2)] : null,
            chars,
        }).glyphs;
    } catch (e) {
        throw new KwError(e.message, (own.font ?? prop).at);
    }
    const total = chars.reduce((w, c) => w + drawn[c].advance, 0);
    let left = x - total / 2;
    const spots = [];
    const shapes = [];
    const looks = new Map();
    for (const c of chars) {
        const middle = left + drawn[c].advance / 2;
        left += drawn[c].advance;
        if (!c.trim()) continue;
        spots.push([round2(middle), y]);
        // a shape is named after its character; quotes and backslashes cannot be in a name
        const shape = /["\\]/.test(c) ? `u${c.codePointAt(0)}` : c;
        shapes.push(shape);
        looks.set(shape, { key: 'picture', rest: `"${drawn[c].file}" as "${shape}"`, at: prop.at });
    }
    object.props = [
        ...object.props.filter((p) => !['letters', 'font', 'color', 'stroke', 'at'].includes(p.key)),
        ...looks.values(),
        { key: 'scale', rest: `${GLYPH_SCALE} ${GLYPH_SCALE}`, at: prop.at },
    ];
    const reads = new Set();
    eachLine(object.threads, (line) => { for (const [, n] of line.text.matchAll(/\$\.(n|home)(?![\p{L}\p{N}_])/gu)) reads.add(n); });
    if (reads.has('n') && !object.data.some((d) => d.name === 'n')) object.data.push({ type: 'var', name: 'n', value: String(spots.length), at: prop.at });
    if (reads.has('home')) helpers.add('home');
    spread(object, spots, helpers, { at: { ...prop, key: 'at' }, shapes, home: reads.has('home') });
}

/** several `at` lines: the object stands at each of them. It clones itself there at the start, and its `on run` runs in every one */
function spread(object, places, helpers, letters = null) {
    if (object.kind !== 'sprite') throw new KwError('several `at` lines place an `object` (a textbox takes one)', places[1].at);
    const spots = letters ? places : places.map((p) => {
        const n = p.rest.trim().split(/[\s,]+/).map(Number);
        if ((n.length !== 2 && n.length !== 4) || !n.every(Number.isFinite)) throw new KwError('at X Y  (or `at X Y W H`: that size for a box or circle there)', p.at);
        return n;
    });
    let shapes = letters?.shapes ?? null;
    const first = letters?.at ?? places[0];
    if (!letters && spots.some((s) => s.length === 4)) {
        const look = object.props.find((p) => p.key === 'box' || p.key === 'circle');
        const m = /^(.*?)(#[0-9a-fA-F]{3,6})(?:\s+as\s+(.+))?$/.exec(look?.rest ?? '');
        if (!m) throw new KwError('`at X Y W H` sizes a box or circle: the object needs one', places[0].at);
        const plain = m[3] ? bare(m[3].trim()) : '새그림';
        shapes = spots.map((s, k) => (s.length === 4 ? `at${k + 1}` : plain));
        for (const [k, s] of spots.entries()) if (s.length === 4) object.props.push({ key: look.key, rest: `${s[2]} ${s[3]} ${m[2]} as "at${k + 1}"`, at: places[k].at });
    }
    object.props = [...object.props.filter((p) => p.key !== 'at'), { ...first, rest: `${spots[0][0]} ${spots[0][1]}` }];
    let indexed = false;
    eachLine(object.threads, (line) => { if (/\$\.i(?![\p{L}\p{N}_])/u.test(line.text)) indexed = true; });
    if (indexed) helpers.add('i');
    const own = object.threads.find((t) => /^on\s+clone\b/.test(t.text));
    if (own) throw new KwError('an object with several `at` lines runs its `on run` in every placed copy: move the `on clone` code there', own);
    const line = (text) => made(object.at, text);
    const put = (k) => [`x = ${spots[k][0]}`, `y = ${spots[k][1]}`, ...(shapes ? [`change_to_some_shape("${shapes[k]}")`] : []), ...(indexed ? [`$.i = ${k}`] : []), ...(letters?.home ? [`$.home = ${spots[k][0]}`] : [])].map(line);
    object.placed = true;
    const setup = made(object.at, 'on run', [...spots.slice(1).flatMap((_, k) => [...put(k + 1), line('clone')]), ...put(0)]);
    const run = object.threads.filter((t) => /^on\s+(run|scene)\s*:?$/.test(t.text));
    object.threads = [setup, ...object.threads, ...run.map((t) => ({ ...t, text: 'on clone' }))];
}

/** advance widths in em of bold Nanum Gothic, measured in the editor (in hundredths); hangul and other wide scripts are 92 */
const WIDTHS = Object.fromEntries(Object.entries({
    59: '0123456789+#=aF', 64: 'Abdhnpqu', 68: 'BR', 66: 'C', 71: 'D', 62: 'ESV', 72: 'G', 76: 'H', 33: 'I.,:;', 57: 'Jy', 69: 'K', 58: 'LYev', 85: 'M', 75: 'NU', 77: 'OQ',
    67: 'P', 63: 'TXo', 92: 'W', 61: 'Z', 53: 'c', 37: 'f!-', 60: 'gk', 30: 'i', 31: 'j', 32: 'l', 96: 'm%', 44: 'r', 50: 's', 42: 't', 86: 'w', 56: 'x', 51: 'z*', 52: '?', 38: '()', 74: '&', 39: '/', 28: ' \'',
}).flatMap(([width, chars]) => [...chars].map((c) => [c, Number(width) / 100])));
const widthOf = (c) => (c.charCodeAt(0) > 0x2e80 ? 0.92 : WIDTHS[c] ?? 0.6);

/** `def` and `textbox` indented under an object: they are top-level things, take them out instead of rejecting the file */
function hoist(node) {
    if (!/^(object|textbox)\s/.test(node.text)) return [node];
    const out = node.children.filter((c) => /^(def|textbox)\s/.test(c.text));
    if (!out.length) return [node];
    // `object "n"` holding a `textbox "n"`: one thing was meant, a text box with all of those lines
    const name = (line) => leadingName(line.replace(/^\S+\s+/, ''), /\s+@/)[0];
    const self = out.length === 1 && /^textbox\s/.test(out[0].text) && name(out[0].text) === name(node.text) ? out[0] : null;
    if (self) return [{ ...node, text: node.text.replace(/^\S+/, 'textbox'), children: [...self.children, ...node.children.filter((c) => c !== self)] }];
    const rest = { ...node, children: node.children.filter((c) => !out.includes(c)) };
    // a textbox written under an object is meant to be its label: it goes in front of it
    const tail = leadingName(node.text.replace(/^\S+\s+/, ''), /\s+@/)[1];
    const scene = tail.startsWith('@') ? ` ${tail}` : '';
    const labels = out.filter((c) => c.text.startsWith('textbox')).map((c) => (/\s@/.test(c.text) ? c : { ...c, text: c.text + scene }));
    return [...labels, rest, ...out.filter((c) => c.text.startsWith('def'))];
}

/** "a = rand(1, 5), b" -> ["a = rand(1, 5)", "b"] */
function splitArgs(text) {
    const parts = [''];
    let depth = 0;
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quoted && c === '\\') { parts[parts.length - 1] += c + text[++i]; continue; }
        if (c === '"') quoted = !quoted;
        else if (!quoted && (c === '(' || c === '[')) depth++;
        else if (!quoted && (c === ')' || c === ']')) depth--;
        if (c === ',' && !depth && !quoted) parts.push('');
        else parts[parts.length - 1] += c;
    }
    return parts;
}

/** lines that only say where or how an object stands, not what it is */
const PLACING = new Set(['at', 'size', 'hide', 'hidden', 'shape', 'rotation', 'direction', 'text']);

/** an object written again with only such lines (a later level, a second screen) is the one first written under that name, standing there */
function templates() {
    const first = new Map();
    return (node) => {
        const [type] = node.text.split(/\s+/, 1);
        const key = `${type} ${leadingName(node.text.slice(type.length).trim(), /\s+@/)[0]}`;
        const own = new Set(node.children.map((c) => c.text.split(/\s+/, 1)[0]));
        if (![...own].every((k) => PLACING.has(k))) {
            if (!first.has(key)) first.set(key, node);
            return node;
        }
        const base = first.get(key);
        if (!base || !own.size) return node;
        const kept = base.children.filter((c) => { const k = c.text.split(/\s+/, 1)[0]; return !own.has(k) && !(own.has('hide') && k === 'hidden'); });
        return { ...node, children: [...kept, ...node.children], inherited: true };
    };
}

/** does the object's own code read or set where it is, or collide? (words inside strings do not count) */
function ownPosition(threads) {
    let uses = false;
    eachLine(threads, (line) => { if (/(?<![\p{L}\p{N}_"$@.^:])(x|y|goto|touch|distance|bounce|glide)(?![\p{L}\p{N}_"])/u.test(line.text.replace(/"(?:[^"\\]|\\.)*"/g, '""'))) uses = true; });
    return uses;
}

/** can the run come back to the first scene? (`scene_go` to it or to a value, or a step back) */
function returnsToFirst(nodes, first) {
    let can = false;
    const see = (line) => {
        for (const [, to] of line.text.matchAll(/scene_go\(\s*("[^"]*"|[^)]*)\)/g)) if (!to.startsWith('"') || to === `"${first}"`) can = true;
        if (/scene_step\(\s*(?!next)/.test(line.text)) can = true;
    };
    eachLine(nodes, see);
    return can;
}

/** functions the work calls without writing them (stdlib.js): only those, and what they call, are put in */
function builtins(work) {
    const used = new Set();
    const see = (line) => {
        for (const m of line.text.replace(/"(?:[^"\\]|\\.)*"/g, '""').matchAll(/(?<![\p{L}\p{N}_."])&?([\p{L}_][\p{L}\p{N}_]*)\(/gu)) if (Object.hasOwn(STDLIB, m[1])) used.add(m[1]);
    };
    for (const object of work.objects) eachLine(object.threads, see);
    for (const def of work.defs) eachLine(def.body, see);
    for (const name of [...used]) for (const need of NEEDS[name] ?? []) used.add(need);
    for (const name of used) {
        if (work.defs.some((d) => d.name === name)) continue; // the work's own one wins
        const [at] = tree(STDLIB[name], 'stdlib');
        eachLine([at], (line) => { line.synthetic = true; });
        work.defs.push(readDef(at, at.text.slice(4)));
    }
}

export function readWork(dir) {
    const again = templates();
    const work = { name: path.basename(path.resolve(dir)), speed: 60, scenes: [], data: [], signals: [], defs: [], objects: [] };
    const add = (node, made) => {
        const where = (o) => `${o.scene ?? work.scenes[0]}\n${o.name}`;
        const there = node.children.length ? null : new Set(work.objects.map(where));
        work.objects.push(...made.filter((o) => !there?.has(where(o))));
    };
    // a `scene` line after the first object starts a section: what follows in that file is in that scene
    let section = null;
    for (const node of readSources(dir).flatMap(hoist)) {
        let rest;
        const inside = section?.file === node.file ? section.name : null;
        if (/^(name|speed|scene|signal|var|list)\s/.test(node.text)) alone(node);
        if ((rest = word(node, 'name')) !== null) work.name = bare(rest);
        else if ((rest = word(node, 'speed')) !== null) work.speed = Number(rest);
        else if ((rest = word(node, 'scene')) !== null) {
            if (!work.scenes.includes(bare(rest))) work.scenes.push(bare(rest));
            if (work.objects.length) section = { name: bare(rest), file: node.file };
        }
        else if ((rest = word(node, 'signal')) !== null) work.signals.push(bare(rest));
        else if ((rest = word(node, 'var')) !== null) work.data.push(readData(node, 'var', rest, dir));
        else if ((rest = word(node, 'list')) !== null) work.data.push(readData(node, 'list', rest, dir));
        else if ((rest = word(node, 'def')) !== null) work.defs.push(readDef(node, rest));
        else if ((rest = word(node, 'object')) !== null) add(node, readObject(again(node), 'sprite', word(node, 'object'), dir, inside));
        else if ((rest = word(node, 'textbox')) !== null) add(node, readObject(again(node), 'textBox', word(node, 'textbox'), dir, inside));
        else throw new KwError(`unknown declaration: ${node.text}`, node);
    }
    if (!work.scenes.length) work.scenes.push('장면 1');
    if (!work.objects.length) throw new KwError('work.kw has no object');
    builtins(work);
    // scenes named only after `@` come after the written ones
    work.unlisted = [...new Set(work.objects.map((o) => o.scene).filter((name) => name !== null && name !== undefined && !work.scenes.includes(name)))];
    work.scenes.push(...work.unlisted);
    return work;
}

// ---- expressions and statements --------------------------------------------

const MODULES = JSON.parse(fs.readFileSync(new URL('../data/modules.json', import.meta.url)));

/** switch on every expansion / AI module whose blocks the work uses (the editor needs the list) */
function modules(old, scripts) {
    const used = new Set(scripts.flatMap((s) => [...s.matchAll(/"type":"(\w+)"/g)].map((m) => m[1])));
    return Object.fromEntries(Object.entries(MODULES).map(([key, byName]) => {
        const needed = Object.keys(byName).filter((name) => byName[name].some((type) => used.has(type)));
        return [key, [...new Set([...(old?.[key] ?? []), ...needed])]];
    }));
}

export class Compiler {
    constructor(symbols, positions) {
        this.sym = symbols;
        this.pos = positions;
        this.object = null;
        this.fn = null;
        this.errors = [];
    }

    /** a bad statement is recorded and the next one is still compiled, so one run reports every mistake (up to 8) instead of one per round trip */
    attempt(make) {
        try {
            return make();
        } catch (e) {
            if (!(e instanceof KwError)) throw e;
            if (this.errors.length < 8 && !this.errors.some((x) => x.message === e.message)) this.errors.push(e);
            return null;
        }
    }

    /** throws all recorded mistakes as one error */
    flush() {
        if (!this.errors.length) return;
        const all = new KwError(this.errors.map((e) => e.message).join('\n'));
        all.at = this.errors[0].at;
        throw all;
    }

    fail(message, at) {
        throw new KwError(message, at);
    }

    block(at, type, params, statements) {
        const b = makeBlock(type, params, statements);
        this.pos.set(b, at);
        return b;
    }

    /** params array for a block: values at the authored slot indexes, null elsewhere */
    params(type, values) {
        const out = REGISTRY[type].p.map(() => null);
        slots(type).forEach((index, i) => (out[index] = values[i]));
        return out;
    }

    lookup(map, name, what, at) {
        if (map.has(name)) return map.get(name);
        const near = [...map.keys()].slice(0, 8).join(', ');
        this.fail(`${what} '${name}' not found${near ? ` (available: ${near})` : ''}`, at);
    }

    /** a declared variable written without its `$` `$.` `:` `^` can only mean that one, if there is only one of the name */
    bareName(name) {
        const found = [['p', this.fn?.params], ['l', this.fn?.locals], ['o', this.object?.locals], ['g', this.sym.vars]].filter(([, map]) => map?.has(name));
        return found.length === 1 ? { k: 'var', v: name, s: found[0][0] } : null;
    }

    /** s: g global `$`, o object `$.`, p slot `:`, l local `^` - each looks in one place only */
    variable(name, s, at) {
        const places = {
            g: [this.sym.vars, '$'], o: [this.object?.locals, '$.'], p: [this.fn?.params, ':'], l: [this.fn?.locals, '^'],
        };
        const id = places[s][0]?.get(name);
        if (id) return s === 'p' ? { param: id } : s === 'l' ? { local: id } : { id };
        const other = Object.values(places).find(([map]) => map?.has(name));
        const hint = other ? `did you mean ${other[1]}${name}` : { g: `declare 'var ${name} = 0' at top level`, o: `declare 'var ${name} = 0' inside the object`, p: 'not a slot of this def', l: `declare 'local ${name}' first line of def` }[s];
        this.fail(`variable '${places[s][1]}${name}' not found. ${hint}`, at);
    }

    list(name, s, at) {
        if (s === 'o') return this.lookup(this.object?.lists ?? new Map(), name, 'object list (@.)', at);
        return this.lookup(this.sym.lists, name, 'list (@)', at);
    }

    /** ref = {v, bare}. bare words are the built-in targets in `constants`; objects are quoted */
    objectRef(ref, at, constants = {}) {
        if (ref.bare) {
            if (Object.hasOwn(constants, ref.v)) return constants[ref.v];
            const words = Object.keys(constants).join(' ');
            this.fail(`object names are quoted: "${ref.v}"${words ? ` (bare words allowed here: ${words})` : ''}`, at);
        }
        const found = this.lookup(this.sym.objects, ref.v, 'object', at);
        const here = found.find((o) => o.scene === this.object?.scene) ?? (found.length === 1 ? found[0] : null);
        if (!here) this.fail(`"${ref.v}" is an object of several scenes: ${this.object ? 'none of them is in this scene' : 'a def is shared by all of them and cannot tell which. use it in the object code, or pass a value in'}`, at);
        return here.id;
    }

    quoted(ref, what, at) {
        if (ref.bare) this.fail(`${what} names are quoted: "${ref.v}"`, at);
        return ref.v;
    }

    /** a dropdown that lists things from the work. e = parsed argument */
    menu(menu, e, at) {
        const ref = () => ({ v: e.v, bare: e.k !== 'str' });
        switch (menu) {
            case 'variables': return (e.k === 'var' && this.variable(e.v, e.s, at).id) || this.fail('this slot takes a $variable', at);
            case 'lists': return e.k === 'listname' ? this.list(e.v, e.s, at) : this.fail('this slot takes an @list', at);
            case 'messages': return this.sym.signal(this.quoted(ref(), 'signal', at));
            case 'scenes': return this.lookup(this.sym.scenes, this.quoted(ref(), 'scene', at), 'scene', at);
            case 'sprites': return this.objectRef(ref(), at);
            case 'spritesWithMouse': return this.objectRef(ref(), at, { mouse: 'mouse' });
            case 'spritesWithSelf':
            case 'textBoxWithSelf':
            case 'allSprites':
            case 'clone': return this.objectRef(ref(), at, { self: 'self', all: 'all' });
            case 'collision': return this.objectRef(ref(), at, WALLS);
            case 'pictures': return this.lookup(this.object?.pictures ?? this.sym.anyPictures, this.quoted(ref(), 'shape', at), 'shape', at);
            case 'sounds': return this.lookup(this.object?.sounds ?? this.sym.anySounds, this.quoted(ref(), 'sound', at), 'sound', at);
            default: return String(e.v);
        }
    }

    /** an author-written block: `type(args)` */
    generic(type, args, at, statements = []) {
        const def = REGISTRY[type];
        const indexes = slots(type);
        if (args.length !== indexes.length) this.fail(`${type} takes ${indexes.length} values, got ${args.length} (${product.cmd} blocks ${type})`, at);
        const values = args.map((arg, i) => {
            const spec = def.p[indexes[i]];
            const slot = { accept: spec.a, def: def.def[indexes[i]], parent: type };
            if (spec.t === 'Block') return this.value(arg, slot, at);
            // recipes put blocks where the editor shows a dropdown (delay removal)
            if (arg.k === 'call' && type === 'Talebot_Move') return this.value(arg, slot, at);
            // menu-less dynamic dropdowns are either a variable picker or fixed values that depend on another slot
            if (spec.t === 'DropdownDynamic' && !spec.m && arg.k === 'var') {
                const v = this.variable(arg.v, arg.s, at);
                return v.local ?? v.id;
            }
            const text = arg.k === 'listname' || arg.k === 'var' || arg.k === 'name' || arg.k === 'str' || arg.k === 'num' || arg.k === 'color' ? String(arg.v) : null;
            if (text === null) this.fail(`${type} slot ${i + 1} takes a name or fixed value only`, at);
            if (spec.t === 'DropdownDynamic') return this.menu(spec.m, arg, at);
            if (spec.t === 'Keyboard') return String(KEYS[text.toLowerCase()] ?? (/^\d+$/.test(text) ? text : this.fail(`unknown key: ${text}`, at)));
            if (spec.t === 'Dropdown' && spec.o) {
                const k = spec.o.findIndex((o, j) => String(o) === text || spec.l?.[j] === text);
                if (k < 0) this.fail(`${type} option must be one of ${spec.o.join(' | ')} (not '${text}')`, at);
                return spec.o[k];
            }
            return text;
        });
        return this.block(at, type, this.params(type, values), statements);
    }

    literalFor(value, slot) {
        const def = slot?.def;
        if (def === 'color' || def === 'text_color') return leaf(def, value);
        if (def === 'number' || def === 'text' || def === 'angle') {
            // a non-number typed over a number default is stored as text by the editor
            return leaf(def === 'text' || Number.isFinite(Number(value)) ? def : 'text', value);
        }
        return leaf(Number.isFinite(Number(value)) && String(value).trim() ? 'number' : 'text', value);
    }

    /** expression → value block for a slot */
    value(e, slot, at) {
        const b = this.valueAny(e, slot, at);
        if (slot?.accept === 'boolean' && !isBooleanBlock(b.type) && !b.type.startsWith('booleanParam_')) {
            const recipe = slot.parent === 'boolean_not' && (b.type === 'continue_repeat' || b.type === 'stop_repeat');
            if (!recipe) this.fail('boolean slot. use a comparison (==, >, …) or a bool block', at);
        }
        return b;
    }

    valueAny(e, slot, at) {
        const V = (x, def = 'number', accept) => this.value(x, { def, accept }, at);
        const bool = (x, parent) => this.value(x, { accept: 'boolean', parent, def: 'True' }, at);
        const B = (type, ...values) => this.block(at, type, this.params(type, values));
        const wrapsName = slot?.def === 'get_pictures' || slot?.def === 'get_sounds';
        if (wrapsName && e.k === 'str') {
            return B(slot.def, this.menu(slot.def === 'get_pictures' ? 'pictures' : 'sounds', e, at));
        }
        switch (e.k) {
            case 'num':
            case 'str':
            case 'color':
                if (slot?.accept === 'boolean') this.fail('value in a boolean slot. use a comparison', at);
                return this.last(at, this.literalFor(e.v, slot));
            case 'var': {
                const v = this.variable(e.v, e.s, at);
                if (v.param) return this.block(at, v.param, []);
                if (v.local) return B('get_func_variable', v.local);
                return B('get_variable', v.id);
            }
            case 'listname':
                return this.fail(`read a list as @${e.v}[index] or len(@${e.v})`, at);
            case 'item':
                return B('value_of_index_from_list', this.list(e.list, e.s, at), V(e.index));
            case 'not':
                return B('boolean_not', bool(e.a, 'boolean_not'));
            case 'key':
                return this.block(at, 'is_press_some_key', [String(KEYS[e.v.v.toLowerCase()] ?? this.fail(`unknown key: ${e.v.v}`, at)), null]);
            case 'touch': {
                // code shared by several scenes may name an object that only some of them have: never touched in the others.
                // Entry says so too, but tessvm and the accelerator can report a touch with an object of another scene
                const found = !e.v.bare && this.object && this.sym.objects.get(e.v.v);
                // (the decompiler checks its lines without scenes: nothing to judge there)
                if (found && this.object.scene && found.every((o) => o.scene) && !found.some((o) => o.scene === this.object.scene)) return B('False');
                return B('reach_something', this.objectRef(e.v, at, WALLS));
            }
            case 'raw':
                return JSON.parse(e.v);
            case 'op': {
                const { op, a, b } = e;
                if (op === 'and' || op === 'or') return B('boolean_and_or', bool(a), op.toUpperCase(), bool(b));
                if (COMPARE[op]) return B('boolean_basic_operator', V(a, 'text'), COMPARE[op], V(b, 'text'));
                if (op === 'in') {
                    if (b.k !== 'listname') this.fail("'in' must be followed by @list", at);
                    return B('is_included_in_list', this.list(b.v, b.s, at), V(a, 'text'));
                }
                if (op === '%' || op === '//') return B('quotient_and_mod', V(a), V(b), op === '%' ? 'MOD' : 'QUOTIENT');
                if (op === '**') {
                    if (b.k !== 'num' || b.v !== '2') this.fail('Entry has only a square block (** 2), no general power: multiply (x * x * x), or loop', at);
                    return B('calc_operation', V(a), 'square');
                }
                return B('calc_basic', V(a), OPS[op], V(b));
            }
            case 'prop': {
                if (e.of.bare && e.of.v === 'mouse') {
                    if (e.name === 'down') return B('is_clicked');
                    if (e.name === 'x' || e.name === 'y') return B('coordinate_mouse', e.name);
                    const feature = MOUSE_PROPS[e.name] ?? this.fail(`mouse has x y down ${Object.keys(MOUSE_PROPS).join(' ')}`, at);
                    const read = { k: 'var', v: this.sym.special(feature.name), s: 'g' };
                    const num = (v) => ({ k: 'num', v: String(v) });
                    const op = (a, o, b) => ({ k: 'op', op: o, a, b: num(b) });
                    // one button out of the mask: (mask // bit) % 2 == 1
                    if (feature.bit) return V(op(op(feature.bit > 1 ? op(read, '//', feature.bit) : read, '%', 2), '==', 1));
                    return V(e.name === 'locked' ? op(read, '==', 1) : read);
                }
                const prop = SELF_PROPS[e.name] ?? this.fail(`property must be one of ${Object.keys(SELF_PROPS).join(' ')}`, at);
                return B('coordinate_object', this.objectRef(e.of, at, { self: 'self' }), prop);
            }
            case 'name': {
                if (e.v in SELF_PROPS) return B('coordinate_object', 'self', SELF_PROPS[e.v]);
                if (e.v === 'timer') return B('get_project_timer_value');
                if (e.v === 'clipboard') return V({ k: 'var', v: this.sym.special('$CLIPBOARD'), s: 'g' });
                if (e.v === 'answer') return B('get_canvas_input_value');
                if (e.v === 'clicked') return B('is_object_clicked');
                if (e.v === 'true' || e.v === 'false') return B(e.v === 'true' ? 'True' : 'False');
                const block = ALIASES.get(e.v) ?? e.v; // (import writes the short name, e.g. `nickname`)
                if (REGISTRY[block] && !slots(block).length && isValueBlock(block)) return B(block);
                if (slot?.def === 'color' || slot?.def === 'text_color') return this.last(at, leaf(slot.def, e.v));
                const meant = this.bareName(e.v);
                if (meant) return V(meant);
                return this.fail(`unknown '${e.v}'. variable is $${e.v}, text is "${e.v}"`, at);
            }
            case 'call':
                return e.user ? this.userValue(e, at) : this.call(e.name, e.args, at, slot);
            default:
                return this.fail('this expression is not allowed', at);
        }
    }

    last(at, block) {
        this.pos.set(block, at);
        return block;
    }

    userValue(e, at) {
        const fn = this.lookup(this.sym.functions, e.name, 'function (&)', at);
        if (!fn.value) this.fail(`'&${e.name}' returns no value`, at);
        return this.invoke(fn, e.args, at);
    }

    /** built-in call inside an expression */
    call(name, args, at, slot) {
        const V = (x, def = 'number') => this.value(x, { def }, at);
        const B = (type, ...values) => this.block(at, type, this.params(type, values));
        const count = (n) => args.length === n || this.fail(`${name}() takes ${n} values`, at);
        if (MATH[name]) {
            count(1);
            return B('calc_operation', V(args[0]), MATH[name]);
        }
        if (name === 'join') {
            if (args.length < 2) this.fail('join() takes 2 or more values', at);
            return args.slice(1).reduce((left, a) => B('combine_something', left, V(a, 'text')), V(args[0], 'text'));
        }
        if (name === 'upper' || name === 'lower') {
            count(1);
            return B('change_string_case', V(args[0], 'text'), name === 'upper' ? 'toUpperCase' : 'toLowerCase');
        }
        if (name === 'len' && args[0]?.k === 'listname') return B('length_of_list', this.list(args[0].v, args[0].s, at));
        if (name === 'distance') {
            count(1);
            const target = { v: args[0].v, bare: args[0].k !== 'str' };
            return B('distance_something', this.objectRef(target, at, { mouse: 'mouse' }));
        }
        const type = FUNCS[name] ?? ALIASES.get(name) ?? name;
        // a function of the work written without & is taken as its call (no block has the name)
        if (!REGISTRY[type] && this.sym.functions.has(name)) return this.userValue({ name, args }, at);
        if (!REGISTRY[type]) this.fail(`no function or block named '${name}' (${product.cmd} blocks <word>)`, at);
        const recipe = slot?.parent === 'Talebot_Move' || (slot?.parent === 'boolean_not' && /continue_repeat|stop_repeat/.test(type));
        if (!isValueBlock(type) && !recipe) this.fail(`'${name}' is not a value block`, at);
        return this.generic(type, args, at);
    }

    invoke(fn, args, at) {
        if (args.length !== fn.params.length) this.fail(`'${fn.name}' takes ${fn.params.length} values`, at);
        const values = args.map((a, i) => this.value(a, fn.params[i].boolean ? { accept: 'boolean', def: 'True' } : { def: 'text' }, at));
        return this.block(at, `func_${fn.id}`, [...values, null]);
    }

    body(nodes) {
        const out = [];
        for (let i = 0; i < nodes.length; i++) {
            const node = nodes[i];
            if (/^(elif|else)\b/.test(node.text)) this.fail('elif/else without if', node);
            if (/^if\b/.test(node.text)) {
                const chain = [node];
                while (nodes[i + 1] && /^(elif|else)\b/.test(nodes[i + 1].text)) {
                    chain.push(nodes[++i]);
                    if (/^else\b/.test(nodes[i].text)) break;
                }
                const built = this.attempt(() => this.ifChain(chain));
                if (built) out.push(built);
            } else {
                const built = this.attempt(() => this.statement(node));
                if (built) out.push(...[].concat(built)); // `for` and `scale =` are several blocks
            }
        }
        return out;
    }

    /** `for $.u over S [from T] [in|out|inout]`: the lines under it run once a tick while $.u goes 0 to 1; the last pass is exactly 1 */
    tween(at) {
        const m = /^for\s+(\$\.[\p{L}\p{N}_?]+|\^[\p{L}\p{N}_?]+)\s+over\s+(.+?)(?:\s+from\s+(.+?))?(?:\s+(in|out|inout|back|elastic|bounce))?\s*:?$/u.exec(at.text);
        if (!m) this.fail('for $.u over SECONDS [from TIMER] [in|out|inout|back|elastic|bounce]  (then indented lines; $.u goes 0 to 1). to count: repeat n', at);
        const [, u, seconds, from, ease] = m;
        const [p, k, n] = ['i', 'k', 'n'].map((end) => `${u.replace(/^(\$\.|\^)/, '$1_')}_${end}`);
        const line = (text, children) => made(at, text, children);
        const eased = { in: `${p} * ${p}`, out: `1 - (1 - ${p}) * (1 - ${p})`, inout: `${p} * ${p} * (3 - 2 * ${p})`,
            // back overshoots once, elastic swings around the goal, bounce hits it and hops (trig is in degrees). all are 0 at 0 and 1 at 1
            back: `1 + 2.7 * (${p} - 1) * (${p} - 1) * (${p} - 1) + 1.7 * (${p} - 1) * (${p} - 1)`,
            elastic: `1 - (1 - ${p}) * (1 - ${p}) * cos(630 * ${p})`,
            bounce: `1 - (1 - ${p}) * (1 - ${p}) * abs(cos(450 * ${p}))` }[ease] ?? p;
        const pass = [line(`${u} = ${eased}`), ...at.children];
        // a duration counts ticks, so it needs no timer; `from` follows the timer, so it stays with the music
        return this.body(from === undefined
            ? [line(`${n} = ceil((${seconds}) * 60)`), line(`${k} = 0`), line(`repeat ${n}`, [line(`${k} += 1`), line(`${p} = ${k} / ${n}`), ...pass])]
            // before `from` the lines run once at 0: nothing shows in its end pose first
            : [line(`${p} = 0`), ...pass, line(`wait until timer >= ${from}`), line(`while ${p} < 1`, [line(`${p} = (timer - (${from})) / (${seconds})`), line(`if ${p} > 1`, [line(`${p} = 1`)]), ...pass])]);
    }

    /** `scale = 120`: percent of the size it had before the first `scale =` */
    scaleTo(at) {
        if (this.fn) this.fail('`scale =` belongs in an object\'s own code', at);
        const value = at.text.replace(/^scale\s*=\s*/, '').replace(/:$/, '');
        return this.body([made(at, 'if $._scale0 == 0', [made(at, '$._scale0 = size')]), made(at, `size = $._scale0 * (${value}) / 100`)]);
    }

    ifChain(chain) {
        const [head, ...rest] = chain;
        const p = parser(head.text.replace(/^(if|elif)\s+/, '').replace(/:$/, ''), head);
        p.condition = true;
        const condition = this.value(p.expr(), { accept: 'boolean', def: 'True' }, head);
        p.end();
        const then = this.body(head.children);
        if (!rest.length) return this.block(head, '_if', this.params('_if', [condition]), [then]);
        const otherwise = /^else\b/.test(rest[0].text) ? this.body(rest[0].children) : [this.ifChain(rest)];
        return this.block(head, 'if_else', this.params('if_else', [condition]), [then, otherwise]);
    }

    statement(at) {
        // `a *= b` / `a /= b` have no block of their own: written out as `a = a * (b)`
        const text = at.text.replace(/:$/, '').replace(/^((?:\$|@|\^|x\b|y\b|rot\b|dir\b|size\b).*?)\s*([*/])=\s*(.+)$/, '$1 = $1 $2 ($3)');
        const B = (type, values = [], statements = []) => this.block(at, type, this.params(type, values), statements);
        if (text.startsWith('raw ')) return JSON.parse(unquote(text.slice(4).trim()));
        const p = parser(text, at);
        let head = p.next();
        if (head.k === 'name' && ['=', '+=', '-='].includes(p.peek()?.v) && !SETTERS[head.v]) head = this.bareName(head.v) ?? head;
        const finish = (block) => {
            p.end();
            const takesBody = REGISTRY[block.type]?.s > 0;
            if (at.children.length && !takesBody) this.fail('no indented block allowed under this line', at.children[0]);
            return block;
        };
        const expr = (def = 'number') => this.value(p.expr(), { def }, at);
        const condition = (parent) => { p.condition = true; return this.value(p.expr(), { accept: 'boolean', def: 'True', parent }, at); };
        const assignOp = () => ['=', '+=', '-='].find((o) => p.eat(o)) ?? this.fail("one of '=', '+=', '-=' required", at);

        if (head.k === 'fn') {
            const fn = this.lookup(this.sym.functions, head.v, 'function (&)', at);
            if (fn.value) this.fail(`'&${head.v}' returns a value: use it in a value slot`, at);
            const args = p.eat('(') ? p.args() : [];
            return finish(this.invoke(fn, args, at));
        }
        if (head.k === 'var') {
            const v = this.variable(head.v, head.s, at);
            const op = assignOp();
            const parsed = p.expr();
            if (v.param) this.fail(`function slot '$${head.v}' cannot be changed`, at);
            if (v.local) {
                let value = this.value(parsed, { def: 'text' }, at);
                if (op !== '=') value = this.block(at, 'calc_basic', this.params('calc_basic', [B('get_func_variable', [v.local]), op === '+=' ? 'PLUS' : 'MINUS', value]));
                return finish(B('set_func_variable', [v.local, value]));
            }
            if (op === '=') return finish(B('set_variable', [v.id, this.value(parsed, { def: 'text' }, at)]));
            return finish(B('change_variable', [v.id, this.delta(op, parsed, at)]));
        }
        if (head.k === 'list') {
            const id = this.list(head.v, head.s, at);
            if (p.eat('[')) {
                const where = p.expr();
                const index = this.value(where, { def: 'number' }, at);
                p.need(']');
                const assign = p.next()?.v;
                if (assign === '=') return finish(B('change_value_list_index', [id, index, expr('text')]));
                if (assign !== '+=' && assign !== '-=') this.fail("'=', '+=' or '-=' after '@NAME[INDEX]'", at);
                // the index is worked out twice, for the read and for the write: a random one would pick two items
                if (/rand\(/.test(at.text)) this.fail('put the random index in a variable first: `@NAME[INDEX] += v` reads and writes it', at);
                const read = B('value_of_index_from_list', [id, this.value(where, { def: 'number' }, at)]);
                return finish(B('change_value_list_index', [id, index, B('calc_basic', [read, assign === '+=' ? 'PLUS' : 'MINUS', expr('text')])]));
            }
            const op = p.next().v;
            if (op === 'add') return finish(B('add_value_to_list', [expr('text'), id]));
            if (op === 'del') return finish(B('remove_value_from_list', [expr(), id]));
            if (op === 'insert') {
                const index = expr();
                p.need(',');
                return finish(B('insert_value_to_list', [expr('text'), id, index]));
            }
            this.fail("list forms: '@NAME add VALUE', '@NAME del INDEX', '@NAME insert INDEX, VALUE', '@NAME[INDEX] = VALUE'", at);
        }
        if (head.k !== 'name') this.fail(`cannot parse line: ${at.text}${/^\s*"[^"]+"\s*\.\s*\w+\s*[-+*/]?=/.test(at.text) ? '. properties of another object are read-only ("obj".x reads them); change them from that object, e.g. send a signal it handles' : ''}`, at);
        const word = head.v;
        if (word === 'for') return this.tween(at);
        if (word === 'scale' && p.peek()?.v === '=') return this.scaleTo(at);
        const next = p.peek();
        if (SETTERS[word] && next && ['=', '+=', '-='].includes(next.v)) {
            const op = p.next().v;
            const [set, add] = SETTERS[word];
            const parsed = p.expr();
            const type = op === '=' ? set : add;
            const def = REGISTRY[type].def[slots(type)[0]];
            return finish(B(type, [op === '=' ? this.value(parsed, { def }, at) : this.delta(op, parsed, at, def)]));
        }
        // a value block someone left lying on the board (only as its own loose piece)
        if (word === 'value' && !p.is('(')) {
            if (!at.loose) this.fail("'value EXPR' only goes directly under loose", at);
            return finish(this.value(p.expr(), { def: 'number' }, at));
        }
        if (word === 'lock' || word === 'unlock') {
            if (p.ref().v !== 'mouse') this.fail(`${word} mouse`, at);
            return finish(B('set_variable', [this.sym.vars.get(this.sym.special('$M_LOCK')), this.value({ k: 'num', v: word === 'lock' ? '1' : '0' }, { def: 'text' }, at)]));
        }
        if ((word === 'cursor' || word === 'clipboard') && p.eat('=')) {
            return finish(B('set_variable', [this.sym.vars.get(this.sym.special(word === 'cursor' ? '$CURSOR' : '$CLIPBOARD')), expr('text')]));
        }
        if (word === 'forever') return finish(B('repeat_inf', [], [this.body(at.children)]));
        if (word === 'repeat') return finish(B('repeat_basic', [expr()], [this.body(at.children)]));
        if (word === 'while' || word === 'until') return finish(B('repeat_while_true', [condition(), word], [this.body(at.children)]));
        if (word === 'wait' && !p.is('(')) {
            if (p.eat('until')) return finish(B('wait_until_true', [condition('wait_until_true')]));
            return finish(B('wait_second', [expr()]));
        }
        if (word === 'send' || word === 'send_wait') {
            return finish(B(word === 'send' ? 'message_cast' : 'message_cast_wait', [this.sym.signal(this.quoted(p.ref(), 'signal', at))]));
        }
        if (word === 'clone') return finish(B('create_clone', [p.done() ? 'self' : this.objectRef(p.ref(), at, { self: 'self' })]));
        if (word === 'goto') {
            const x = expr();
            p.need(',');
            return finish(B('locate_xy', [x, expr()]));
        }
        if (word === 'stop' && !p.is('(')) {
            const target = p.done() ? 'all' : p.ref().v;
            return finish(B('stop_object', [STOP[target] ?? this.fail(`stop ${Object.keys(STOP).join(' | ')}`, at)]));
        }
        if (word === 'nodelay') {
            const skip = () => this.block(at, 'continue_repeat', [null]);
            // the skip sits in the condition of a wait: Entry, tessvm and the Cojam accelerator all run it without giving up the frame
            return finish(this.block(at, 'wait_until_true', [this.block(at, 'boolean_not', [null, skip(), null])]));
        }
        if (word === 'return') this.fail('return only goes on the last line of def', at);
        if (SIMPLE[word] && p.done()) return finish(B(SIMPLE[word]));

        const name = ALIASES.get(word) ?? word;
        const args = p.eat('(') ? p.args() : null;
        if (!args && !p.done() && REGISTRY[name]) this.fail(`block arguments go in parentheses: ${word}(...) , e.g. ${word}("text") or ${word}(1, 2)`, at);
        if (!REGISTRY[name] && this.sym.functions.has(name)) {
            const fn = this.lookup(this.sym.functions, word, 'function (&)', at);
            if (fn.value) this.fail(`'&${word}' returns a value: use it in a value slot`, at);
            return finish(this.invoke(fn, args ?? [], at));
        }
        if (!REGISTRY[name]) this.fail(`no statement or block named '${name}'${unknownHint(name, [...Object.keys(REGISTRY), ...ALIASES.keys(), ...Object.keys(SIMPLE), 'repeat', 'while', 'until', 'forever', 'if', 'elif', 'else', 'wait', 'send', 'send_wait', 'clone', 'stop'])} (${product.cmd} blocks <word>)`, at);
        if (isValueBlock(name)) this.fail(`'${name}' is a value block and cannot be a single line`, at);
        const statements = [];
        if (REGISTRY[name].s) statements.push(this.body(at.children));
        return finish(this.generic(name, args ?? [], at, statements));
    }

    delta(op, parsed, at, def = 'number') {
        if (op === '+=') return this.value(parsed, { def }, at);
        if (parsed.k === 'num') {
            const v = parsed.v.startsWith('-') ? parsed.v.slice(1) : `-${parsed.v}`;
            return this.value({ k: 'num', v }, { def }, at);
        }
        return this.value({ k: 'op', op: '-', a: { k: 'num', v: '0' }, b: parsed }, { def }, at);
    }

    thread(node) {
        if (node.text === 'loose') {
            for (const child of node.children) child.loose = true;
            return this.body(node.children);
        }
        const head = node.text.replace(/^on\s+/, '').replace(/:$/, '').trim();
        let m;
        let hat;
        if ((m = /^key\s+(\S+)$/.exec(head))) {
            const code = KEYS[bare(m[1]).toLowerCase()] ?? this.fail(`unknown key: ${m[1]}`, node);
            hat = this.block(node, 'when_some_key_pressed', [null, String(code)]);
        } else if ((m = /^signal\s+(.+)$/.exec(head))) {
            if (bare(m[1]) === m[1]) this.fail(`signal names are quoted: on signal "${m[1]}"`, node);
            hat = this.block(node, 'when_message_cast', [null, this.sym.signal(bare(m[1]))]);
        } else if (head === 'wheel') hat = this.block(node, 'when_message_cast', [null, this.sym.signal(SCROLL_SIGNAL)]);
        else if (EVENTS[head]) hat = this.block(node, EVENTS[head], [null]);
        else this.fail(`on must be followed by ${Object.keys(EVENTS).join(' | ')} | key <key> | signal <signal>`, node);
        return [hat, ...this.body(node.children)];
    }

    functionBlock(def, info) {
        this.fn = { params: new Map(), locals: new Map() };
        for (const p of info.params) this.fn.params.set(p.name, p.type);
        const locals = [];
        // `local` may stand anywhere in a def. A constant at the top is the start value; anything else becomes an assignment in place
        const constant = (v) => Number.isFinite(Number(v)) || /^"(?:[^"\\]|\\.)*"$/.test(v);
        const lift = (nodes, atTop) => nodes.flatMap((node) => {
            if (!/^local\s/.test(node.text)) {
                atTop = false;
                return [node.children.length ? { ...node, children: lift(node.children, false) } : node];
            }
            return splitArgs(node.text.slice(6)).flatMap((part) => {
                const [, name, value] = /^([^=]+?)\s*(?:=\s*(.*))?$/.exec(part.trim()) ?? this.fail('local NAME = value', node);
                const known = this.fn.locals.has(name);
                const initial = atTop && !known && (value === undefined || constant(value));
                if (!known) {
                    const id = info.localIds.get(name) ?? `${info.id}_${hashId()}`;
                    this.fn.locals.set(name, id);
                    const start = initial ? value ?? '0' : '0';
                    locals.push({ name, value: Number.isFinite(Number(start)) ? Number(start) : bare(start), id });
                }
                return initial || value === undefined ? [] : [{ ...node, text: `^${name} = ${value}`, children: [] }];
            });
        });
        const own = new Set();
        eachLine(def.body, (line) => { const m = /^for\s+\$\.([\p{L}\p{N}_?]+)\s+over\s/u.exec(line.text); if (m) own.add(m[1]); });
        const local = (nodes) => nodes.map((n) => ({ ...n, text: [...own].reduce((t, name) => t.replace(new RegExp(`\\$\\.${name.replace('?', '\\?')}(?![\\p{L}\\p{N}_?])`, 'gu'), `^${name}`), n.text), children: local(n.children) }));
        const written = own.size ? local(def.body) : def.body;
        const tweened = new Set();
        eachLine(written, (line) => { const m = /^for\s+\^([\p{L}\p{N}_?]+)\s+over\s/u.exec(line.text); if (m) for (const name of /\sfrom\s/.test(line.text) ? [m[1], `_${m[1]}_i`] : [m[1], `_${m[1]}_i`, `_${m[1]}_k`, `_${m[1]}_n`]) tweened.add(name); });
        let body = lift([...[...tweened].map((name) => made(def.at, `local ${name}`)), ...written], true);
        let result = null;
        if (info.value) {
            const last = body.at(-1);
            const p = parser(last.text.slice(7), last);
            result = { at: last, parsed: p.expr() };
            p.end();
            body = body.slice(0, -1);
        }
        const statements = [this.body(body)];
        let field = null;
        for (const f of [...def.fields].reverse()) {
            if (f.label !== undefined) {
                field = this.block(def.at, 'function_field_label', [f.label, field]);
                field.copyable = false;
            } else {
                const type = info.params.find((p) => p.name === f.param).type;
                field = this.block(def.at, f.boolean ? 'function_field_boolean' : 'function_field_string', [this.block(def.at, type, []), field]);
            }
        }
        const create = info.value
            ? this.block(def.at, 'function_create_value', [field, null, null, this.value(result.parsed, { def: 'text' }, result.at)], statements)
            : this.block(def.at, 'function_create', [field, null], statements);
        this.fn = null;
        return { create, locals };
    }
}

// ---- assembling ------------------------------------------------------------

const height = (blocks) => blocks.reduce((sum, b) => sum + 28 + (b.statements ?? []).reduce((s, inner) => s + height(inner) + 12, 0), 0);

/** reuse unchanged threads of the base, place new ones where they do not overlap */
function mergeThreads(built, baseThreads) {
    const pool = new Map();
    for (const t of baseThreads) {
        const key = shape(t);
        pool.set(key, [...(pool.get(key) ?? []), t]);
    }
    const out = built.map((t) => pool.get(shape(t))?.shift() ?? t);
    const kept = new Set(out.filter((t) => baseThreads.includes(t)));
    const fresh = out.filter((t) => !kept.has(t) && t.length);
    // a changed thread keeps the spot of the old thread with the same hat
    const spare = baseThreads.filter((t) => !kept.has(t) && t.length);
    const placed = [];
    for (const t of fresh) {
        const k = spare.findIndex((old) => shape([{ ...old[0], statements: [] }]) === shape([{ ...t[0], statements: [] }]));
        if (k < 0) continue;
        const [old] = spare.splice(k, 1);
        Object.assign(t[0], { x: old[0].x, y: old[0].y });
        placed.push(t);
    }
    let x = 50;
    let y = Math.max(30, ...[...kept, ...placed].map((t) => (t[0] ? t[0].y + height(t) + 20 : 30)));
    for (const t of fresh.filter((t) => !placed.includes(t))) {
        if (y > 30 && y + height(t) > 640) {
            x += 320;
            y = 30;
        }
        Object.assign(t[0], { x, y });
        y += height(t) + 20;
    }
    return { threads: out, changed: out.flatMap((t, i) => (kept.has(t) ? [] : [i])) };
}

function colorSvg(kind, w, h, color) {
    const body = kind === 'circle'
        ? `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2}" ry="${h / 2}" fill="${color}"/>`
        : `<rect width="${w}" height="${h}" fill="${color}"/>`;
    return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`);
}

class Assets {
    constructor(dir, base) {
        this.dir = dir;
        this.base = base;
        this.files = new Map();
        this.fresh = [];
        this.taken = new Set();
    }
    source(file, at) {
        const full = path.resolve(this.dir, file);
        if (!fs.existsSync(full)) throw new KwError(`file not found: ${file}`, at);
        return fs.readFileSync(full);
    }
    /** the record of the base object with identical bytes, if any (each is handed out once) */
    reuse(records, bytes, name) {
        const wanted = hash(bytes);
        const same = records.filter((r) => !this.taken.has(r) && r.fileurl && this.base?.files.get(r.fileurl) && hash(this.base.files.get(r.fileurl)) === wanted);
        const found = same.find((r) => r.name === name) ?? same[0];
        if (found) this.taken.add(found);
        return found;
    }
    keep(record) {
        if (!this.base || !record.fileurl?.startsWith('temp/')) return;
        const prefix = record.fileurl.replace(/\/(image|sound)\/[^/]+$/, '');
        const stem = path.posix.basename(record.fileurl).replace(/\.[^.]+$/, '');
        for (const [name, body] of this.base.files) {
            if (name.startsWith(prefix) && path.posix.basename(name).startsWith(stem)) this.files.set(name, body);
        }
    }
    picture(records, bytes, ext, name, at) {
        const old = this.reuse(records, bytes, name);
        if (old) {
            this.keep(old);
            return { ...old, name };
        }
        const id = fileId();
        const fileurl = assetPath(id, 'image', ext);
        this.files.set(fileurl, bytes);
        const thumb = assetPath(id, 'thumb', 'png');
        this.files.set(thumb, bytes);
        this.fresh.push({ source: fileurl, thumb });
        let dimension;
        try {
            dimension = imageSize(bytes, ext);
        } catch (e) {
            throw new KwError(e.message, at);
        }
        return { id: hashId(), dimension, filename: id, name, imageType: ext, fileurl };
    }
    sound(records, bytes, ext, name) {
        const old = this.reuse(records, bytes, name);
        if (old) {
            this.keep(old);
            return { ...old, name };
        }
        const id = fileId();
        const fileurl = assetPath(id, 'sound', ext);
        this.files.set(fileurl, bytes);
        return { duration: soundDuration(bytes, ext), ext: `.${ext}`, id: hashId(), filename: id, name, fileurl };
    }
}

/** `path as ref name "shown"`: ref is how blocks name it, shown is what the editor displays */
function assetLine(rest) {
    const shown = /^(.*?)\s+name\s+("(?:\\.|[^"\\])*")$/.exec(rest);
    if (shown) rest = shown[1];
    const m = /^(.*?)(?:\s+as\s+(.+))?$/.exec(rest);
    const file = bare(m[1].trim());
    const ref = m[2] ? bare(m[2].trim()) : path.basename(file);
    return { file, ext: path.extname(file).slice(1).toLowerCase(), ref, name: shown ? unquote(shown[2]) : ref };
}

function numbers(prop, count) {
    const out = prop.rest.split(/[\s,]+/).filter(Boolean).map(Number);
    if (out.length !== count || out.some((n) => !Number.isFinite(n))) throw new KwError(`${prop.key} needs ${count} numbers`, prop.at);
    return out;
}

function buildEntity(object, props, pictures, old, chosen, watched) {
    const textBox = object.kind === 'textBox';
    const selected = pictures.find((p) => p.id === chosen) ?? pictures[0];
    const entity = old ? clone(old.entity) : null;
    const e = entity ?? (textBox
        ? { x: 0, y: 0, regX: 25, regY: 12, scaleX: 1.5, scaleY: 1.5, rotation: 0, direction: 90, width: 50, height: 24, font: '20px Nanum Gothic', visible: true, colour: '#000000', text: '', textAlign: 0, lineBreak: false, bgColor: '#ffffff', underLine: false, strike: false, fontSize: 20 }
        : (() => {
            const { width, height: h } = selected.dimension;
            // drawn shapes keep their size; uploaded pictures get the editor's upload scale
            const scale = props.background ? Math.max(270 / h, 480 / width) : props.picture ? 200 / (width + h) : 1;
            return { x: 0, y: 0, regX: width / 2, regY: h / 2, scaleX: scale, scaleY: scale, rotation: 0, direction: 90, width, height: h, font: 'undefinedpx ', visible: true };
        })());
    // the source value replaces the base value only when it differs from how it was printed
    const near = (key, value) => product.slack > 0 && (key === 'x' || key === 'y') && Math.abs(e[key] - value) < product.slack;
    const set = (key, value, shown = round2) => {
        if (!old || (shown(e[key]) !== value && !near(key, value))) e[key] = value;
    };
    if (props.at) {
        const [x, y] = numbers(props.at, 2);
        set('x', x);
        set('y', y);
    }
    if (!textBox && old && selected && (e.width !== selected.dimension.width || e.height !== selected.dimension.height) && old.selectedPictureId !== selected.id) {
        Object.assign(e, { width: selected.dimension.width, height: selected.dimension.height, regX: selected.dimension.width / 2, regY: selected.dimension.height / 2 });
    }
    if (props.size) {
        const [size] = numbers(props.size, 1);
        if (!old || (round2(entitySize(e)) !== size && !(product.slack > 0 && Math.abs(entitySize(e) - size) < size * 0.03))) {
            const k = size / entitySize(e);
            e.scaleX *= k;
            e.scaleY *= k;
        }
    }
    if (props.scale) {
        const [sx, sy] = numbers(props.scale, 2);
        set('scaleX', sx, (v) => v);
        set('scaleY', sy, (v) => v);
    }
    if (props.rotation) set('rotation', numbers(props.rotation, 1)[0]);
    if (props.direction) set('direction', numbers(props.direction, 1)[0]);
    set('visible', !props.hidden, Boolean);
    if (textBox) {
        const text = props.text ? bare(props.text.rest) : '';
        if (!old || e.text !== text) e.text = text;
        if (props.font) {
            const font = bare(props.font.rest);
            e.font = font;
            e.fontSize = parseFloat(/([\d.]+)px/.exec(font)?.[1] ?? 20);
            // a new text box is drawn at the px the author wrote (the editor's own default scale of 1.5 would enlarge it)
            if (!old) e.scaleX = e.scaleY = 1;
        }
        if (props.color) e.colour = bare(props.color.rest);
        if (props.bg) e.bgColor = bare(props.bg.rest);
        else if (!old) object.bgDefault = true;
        if (props.align) {
            const align = ['center', 'left', 'right'].indexOf(props.align.rest);
            if (align < 0) throw new KwError('align must be center | left | right', props.align.at);
            e.textAlign = align;
        }
        if (props.linebreak && !(old && e.lineBreak && numbers(props.linebreak, 2).join() === `${e.width},${e.height}`)) {
            const [w, h] = numbers(props.linebreak, 2);
            Object.assign(e, { lineBreak: true, width: w, height: h, regX: w / 2, regY: h / 2 });
        }
        if (!old && !props.linebreak) {
            // rough text width; the engine pass replaces it with the measured one
            const px = e.fontSize ?? 20;
            e.width = round2([...e.text].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e80 ? px : px * 0.55), 0)) || 50;
            e.height = round2(px * 1.2);
            e.regX = e.width / 2;
            e.regY = e.height / 2;
        }
    }
    // the product may move a new object off the grid, but never one the code looks at: it stays where it was written
    if (!old && !watched) product.touch?.(e, { textBox, name: object.name });
    return { entity: e, selected };
}

const DEFAULT_VARIABLES = [
    { name: '초시계', id: 'brih', visible: false, value: 0, variableType: 'timer', isCloud: false, isRealTime: false, cloudDate: false, object: null, x: 134, y: -70 },
    { name: ' 대답 ', id: '1vu8', visible: false, value: '0', variableType: 'answer', isCloud: false, isRealTime: false, cloudDate: false, object: null, x: 150, y: -100 },
];

export function compile(dir, { base = null } = {}) {
    const work = readWork(dir);
    const old = base?.project ?? null;
    resetIds(old ? JSON.stringify(old) : '');
    const positions = new WeakMap();
    const assets = new Assets(dir, base);
    const parse = (s) => (s ? JSON.parse(s) : []);

    const scenes = work.scenes.map((name, i) => old?.scenes.find((s) => s.name === name) ?? { id: i === 0 && !old ? '7dwq' : hashId(), name });
    const sceneIds = new Map(scenes.map((s) => [s.name, s.id]));

    const messages = [];
    const signal = (name) => {
        let found = messages.find((m) => m.name === name);
        if (!found) {
            found = old?.messages?.find((m) => m.name === name) ?? { id: hashId(), name };
            messages.push(found);
        }
        return found.id;
    };
    work.signals.forEach(signal);

    const returns = scenes.length > 1 && returnsToFirst(readSources(dir), scenes[0].name);
    // names the code mentions (`touch "pad"`, `"ball".y`): their positions and sizes count
    const named = new Set();
    eachLine(readSources(dir), (l) => { if (!/^(object|textbox|scene|name)\b/.test(l.text)) for (const [, n] of l.text.matchAll(/"([^"]*)"/g)) named.add(n); });
    // objects: ids and assets first, so scripts can refer to any of them
    const names = new Set();
    const used = new Set();
    const objects = work.objects.map((source) => {
        const sceneName = source.scene ?? scenes[0].name;
        if (!sceneIds.has(sceneName)) throw new KwError(`scene '${sceneName}' not found`, source.at);
        const scene = sceneIds.get(sceneName);
        if (names.has(`${sceneName}\n${source.name}`)) throw new KwError(`duplicate object name: ${source.name} (twice in scene ${sceneName})`, source.at);
        names.add(`${sceneName}\n${source.name}`);
        const props = Object.fromEntries(source.props.map((p) => [p.key, p]));
        const shown = props.name ? bare(props.name.rest) : source.name;
        const same = (old?.objects ?? []).filter((o) => o.name === shown && !used.has(o.id));
        const previous = same.find((o) => o.scene === scene) ?? same[0];
        if (previous) used.add(previous.id);
        const pictures = [];
        const sounds = [];
        const refs = { picture: new Map(), sound: new Map() };
        for (const prop of source.props) {
            if (prop.key === 'picture') {
                const { file, ext, name, ref } = assetLine(prop.rest);
                const external = previous?.sprite.pictures.find((p) => p.name === name && p.fileurl === file);
                pictures.push(external ? { ...external } : assets.picture(previous?.sprite.pictures ?? [], assets.source(file, prop.at), ext === 'jpeg' ? 'jpg' : ext, name, prop.at));
                refs.picture.set(ref, pictures.at(-1).id);
            } else if (prop.key === 'paint') {
                const m = /^(\d+)[\s,]+(\d+)\s+(.+?)(?:\s+frames\s+(\d+))?(?:\s+as\s+(.+))?$/.exec(prop.rest);
                if (!m) throw new KwError('paint W H file.js [frames N] [as NAME]', prop.at);
                const [w, h, frames] = [Number(m[1]), Number(m[2]), Number(m[4] ?? 1)];
                if (!(w > 0 && h > 0 && w <= 960 && h <= 540 && frames >= 1 && frames <= 360)) throw new KwError('paint: W up to 960, H up to 540, frames 1-360', prop.at);
                const file = bare(m[3].trim());
                const stem = m[5] ? bare(m[5].trim()) : path.basename(file, path.extname(file));
                const source = assets.source(file, prop.at).toString('utf8');
                for (let i = 0; i < frames; i++) {
                    const name = frames > 1 ? `${stem}${i + 1}` : stem;
                    let png;
                    try {
                        png = painted(dir, source, file, w, h, i);
                    } catch (e) {
                        throw new KwError(`paint ${file}: ${e.message}`, prop.at);
                    }
                    pictures.push(assets.picture(previous?.sprite.pictures ?? [], png, 'png', name, prop.at));
                    refs.picture.set(name, pictures.at(-1).id);
                }
            } else if (prop.key === 'box' || prop.key === 'circle') {
                const m = /^(.*?)(#[0-9a-fA-F]{3,6})(?:\s+as\s+(.+))?$/.exec(prop.rest);
                if (!m) throw new KwError(`${prop.key} size #color [as NAME]`, prop.at);
                const dims = m[1].trim().split(/[\s,]+/).map(Number);
                const [w, h = w] = dims;
                if (!(w > 0 && h > 0)) throw new KwError(`${prop.key} has a bad size`, prop.at);
                const name = m[3] ? bare(m[3].trim()) : pictures.length ? `새그림${pictures.length}` : '새그림';
                pictures.push(assets.picture(previous?.sprite.pictures ?? [], colorSvg(prop.key, w, h, m[2]), 'svg', name, prop.at));
                refs.picture.set(name, pictures.at(-1).id);
            } else if (prop.key === 'sound') {
                const { file, ext, name, ref } = assetLine(prop.rest);
                const external = previous?.sprite.sounds.find((s) => s.name === name && s.fileurl === file);
                sounds.push(external ? { ...external } : assets.sound(previous?.sprite.sounds ?? [], assets.source(file, prop.at), ext, name));
                refs.sound.set(ref, sounds.at(-1).id);
            }
        }
        // every Entry object needs a picture: one without (a controller, a pen) gets an invisible dot, and lint says so
        if (source.kind === 'sprite' && !pictures.length) {
            pictures.push(assets.picture(previous?.sprite.pictures ?? [], colorSvg('box', 1, 1, '#000000'), 'svg', '새그림', source.at));
            props.hidden ??= { key: 'hidden', rest: '', at: source.at };
            source.noLook = true;
        }
        const chosen = props.shape ? refs.picture.get(bare(props.shape.rest)) : null;
        if (props.shape && !chosen) throw new KwError(`no shape named '${bare(props.shape.rest)}'`, props.shape.at);
        const { entity, selected } = buildEntity(source, props, pictures, previous, chosen, named.has(source.name) || ownPosition(source.threads));
        if (source.letter) {
            const { chars, at, char } = source.letter;
            const px = entity.fontSize ?? 20;
            const before = chars.slice(0, at).reduce((w, c) => w + widthOf(c), 0);
            const all = chars.reduce((w, c) => w + widthOf(c), 0);
            entity.text = char;
            entity.x = Math.round((entity.x + (before + widthOf(char) / 2 - all / 2) * px) * 100) / 100;
            entity.width = Math.round(widthOf(char) * px * 100) / 100;
            entity.regX = entity.width / 2;
            const home = source.data.find((d) => d.name === 'home');
            if (home) home.value = String(entity.x);
        }
        const rotate = props.rotate?.rest ?? previous?.rotateMethod ?? 'free';
        const record = {
            id: previous?.id ?? hashId(), name: shown, script: '[]', objectType: source.kind, rotateMethod: rotate, scene,
            sprite: { ...(previous?.sprite ?? {}), pictures, sounds },
            // the editor keeps the object-level text of a text box even after the shown text changes
            ...(source.kind === 'textBox' ? { text: previous && previous.entity.text === entity.text ? previous.text : entity.text } : { selectedPictureId: selected.id }),
            lock: Boolean(props.locked), entity,
        };
        return { source, previous, refs, record: { ...(previous ?? {}), ...record } };
    });
    /** name -> the objects of that name, one per scene at most */
    const objectIds = new Map();
    for (const o of objects) objectIds.set(o.source.name, [...(objectIds.get(o.source.name) ?? []), { scene: o.record.scene, id: o.record.id }]);

    // variables and lists
    const variables = [];
    const vars = new Map();
    const lists = new Map();
    const addData = (data, owner, target) => {
        const type = data.type === 'list' ? 'list' : data.slide ? 'slide' : 'variable';
        const shown = data.shown ?? data.name;
        const previous = old?.variables.find((v) => v.name === shown && (v.object ?? null) === (owner ?? null) && v.variableType === type && !used.has(v.id));
        if (previous) used.add(previous.id);
        if (target.has(data.name)) throw new KwError(`'${data.name}' declared twice`, data.at);
        const record = previous ? clone(previous) : {
            name: shown, id: hashId(), visible: false, value: '0', variableType: type, isCloud: false,
            isRealTime: false, cloudDate: false, object: owner, x: 0, y: 0,
            ...(type === 'list' ? { value: 0, width: 100, height: 120, array: [] } : {}),
        };
        record.visible = Boolean(data.visible);
        const stored = Boolean(data.cloud || data.realtime);
        // saved works have realtime variables both with and without isCloud: keep theirs
        if (!previous || Boolean(previous.isRealTime) !== Boolean(data.realtime) || Boolean(previous.isCloud || previous.isRealTime) !== stored) {
            record.isCloud = stored;
            record.isRealTime = Boolean(data.realtime);
        }
        if (type === 'list') {
            const same = record.array.length === data.items.length && record.array.every((x, i) => String(x.data) === String(data.items[i]));
            if (!same) record.array = data.items.map((x) => ({ data: String(x) }));
        // the editor keeps an untouched variable as the number 0 and typed values as text
        } else if (String(record.value) !== String(data.value) || !previous) record.value = String(data.value) === '0' ? 0 : String(data.value);
        if (type === 'list' && !previous) record.value = 0;
        if (data.slide) {
            ['minValue', 'maxValue'].forEach((key, i) => {
                if (!previous || Number(record[key]) !== data.slide[i]) record[key] = data.slide[i];
            });
        }
        // 0,0 means unplaced: the engine packs the box and build() copies the spot back
        if (data.x !== undefined) Object.assign(record, { x: data.x, y: data.y });
        if (data.width !== undefined) Object.assign(record, { width: data.width, height: data.height });
        variables.push(record);
        target.set(data.name, record.id);
    };
    for (const data of work.data) addData(data, null, data.type === 'list' ? lists : vars);
    for (const object of objects) {
        object.locals = new Map();
        object.lists = new Map();
        for (const data of object.source.data) addData(data, object.record.id, data.type === 'list' ? object.lists : object.locals);
    }
    for (const fixed of DEFAULT_VARIABLES) variables.push(old?.variables.find((v) => v.variableType === fixed.variableType) ?? { ...fixed });
    for (const extra of old?.variables ?? []) {
        if (!['variable', 'list', 'slide', 'timer', 'answer'].includes(extra.variableType)) variables.push(extra);
    }

    // function signatures
    const functions = new Map();
    const oldFunctions = (old?.functions ?? []).map((f) => ({ ...f, signature: signatureOf(f) }));
    for (const def of work.defs) {
        if (functions.has(def.name)) throw new KwError(`duplicate function name: ${def.name}`, def.at);
        const labels = (fields) => fields.map((f) => (f.label !== undefined ? f.label : f.boolean ? '?' : '_')).join('|');
        const free = oldFunctions.filter((f) => f.signature && !used.has(f.id));
        const previous = free.find((f) => labels(f.signature.fields) === labels(def.fields))
            ?? free.find((f) => f.signature.name === def.name);
        if (previous) used.add(previous.id);
        const params = def.fields.filter((f) => f.param).map((f, i) => ({
            name: f.param, boolean: f.boolean,
            type: previous?.signature.params[i]?.type ?? `${f.boolean ? 'booleanParam' : 'stringParam'}_${hashId()}`,
        }));
        const value = /^return\s/.test(def.body.at(-1)?.text ?? '');
        const localIds = new Map((previous?.localVariables ?? []).map((l) => [l.name, l.id]));
        functions.set(def.name, { name: def.name, id: previous?.id ?? hashId(), params, value, localIds, previous, def });
    }

    /** the name of the global that holds a runner feature; declared here the first time a work uses it */
    const special = (name) => {
        const other = SPECIAL_ALIASES[name];
        if (!vars.has(name) && other && vars.has(other)) return other;
        if (!vars.has(name)) addData({ name, type: 'var', value: '0' }, null, vars);
        return name;
    };

    const sym = {
        special,
        vars, lists, scenes: sceneIds, objects: objectIds, functions, signal,
        anyPictures: new Map(objects.flatMap((o) => [...o.refs.picture])),
        anySounds: new Map(objects.flatMap((o) => [...o.refs.sound])),
    };
    const compiler = new Compiler(sym, positions);

    const functionRecords = [];
    for (const info of functions.values()) {
        const { create, locals } = compiler.functionBlock(info.def, info);
        Object.assign(create, { x: 50, y: 30 });
        const previous = info.previous;
        const unchanged = previous && shape(parse(previous.content)[0]?.[0]) === shape(create);
        const record = {
            id: info.id, type: info.value ? 'value' : 'normal', localVariables: locals, useLocalVariables: locals.length > 0,
            content: unchanged ? previous.content : JSON.stringify([[create]]),
        };
        info.create = create;
        functionRecords.push(record);
    }

    compiler.flush();
    // object id -> indexes of threads that need a place on the board
    const layout = new Map();
    const compiled = [];
    for (const object of objects) {
        compiler.object = {
            scene: object.record.scene,
            locals: object.locals, lists: object.lists,
            pictures: object.refs.picture,
            sounds: object.refs.sound,
        };
        const built = object.source.threads.flatMap((node) => {
            const thread = compiler.thread(node);
            // one code for several scenes: `on run` and `on scene` both mean "this scene begins"
            // under a later scene line `on run` cannot fire in Entry: it means "this scene begins" there as well
            if (object.source.copy === null && (object.source.sectioned || node.synthetic) && object.record.scene !== scenes[0].id && thread[0].type === 'when_run_button_click') thread[0].type = 'when_scene_start';
            // a plain `forever` of a first-scene object: Entry stops it on leaving, so coming back must start it again
            const resumes = returns && object.record.scene === scenes[0].id && thread[0].type === 'when_run_button_click' && thread.length === 2 && thread[1].type === 'repeat_inf';
            const shared = object.source.copy !== null || (object.source.placed && scenes.length > 1) || resumes;
            if (!shared || !['when_run_button_click', 'when_scene_start'].includes(thread[0].type)) return [thread];
            thread[0].type = 'when_scene_start';
            if (object.record.scene !== scenes[0].id) return [thread];
            const first = compiler.thread(node);
            first[0].type = 'when_run_button_click';
            return [first, thread];
        });
        const { threads, changed } = mergeThreads(built, parse(object.previous?.script).filter((t) => t.length));
        if (changed.length) layout.set(object.record.id, changed);
        object.record.script = JSON.stringify(threads);
        compiled.push({ name: object.source.name, source: object.source, threads: built });
    }

    compiler.flush();
    const project = {
        ...(old ?? {}),
        objects: objects.map((o) => o.record), scenes, variables, messages, functions: functionRecords,
        tables: old?.tables ?? [], speed: work.speed,
        interface: old?.interface ?? { menuWidth: 280, canvasWidth: 480, object: objects[0].record.id },
        ...modules(old, [...objects.map((o) => o.record.script), ...functionRecords.map((f) => f.content)]),
        hardwareLiteBlocks: old?.hardwareLiteBlocks ?? [], externalModules: old?.externalModules ?? [],
        externalModulesLite: old?.externalModulesLite ?? [], name: work.name,
        isPracticalCourse: old?.isPracticalCourse ?? false,
    };
    if (!project.objects.some((o) => o.id === project.interface.object)) project.interface = { ...project.interface, object: project.objects[0].id };
    const known = new Set((old?.variables ?? []).map((v) => v.id));
    const newVariables = new Set(variables.filter((v) => !known.has(v.id)).map((v) => v.id));
    return { project, files: assets.files, fresh: assets.fresh, layout, newVariables, returns, positions, work, compiled, functions };
}

/** labels and params of a saved function, from its definition block */
export function signatureOf(record) {
    const create = JSON.parse(record.content || '[]').flat().find((b) => b.type === 'function_create' || b.type === 'function_create_value');
    if (!create) return null;
    const fields = [];
    for (let f = create.params[0]; f; f = f.params[1]) {
        if (f.type === 'function_field_label') fields.push({ label: f.params[0] ?? '' });
        else fields.push({ param: f.params[0].type, boolean: f.type === 'function_field_boolean' });
    }
    const labels = fields.filter((f) => f.label !== undefined).map((f) => f.label.trim()).filter(Boolean);
    return { create, fields, params: fields.filter((f) => f.param).map((f) => ({ type: f.param, boolean: f.boolean })), name: labels[0] ?? `f_${record.id}` };
}
