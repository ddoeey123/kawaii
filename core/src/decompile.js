// .ent → work folder in the notation. Every printed line is compiled back and compared; a line
// that would not give the same block is written as raw JSON, so nothing is ever lost.
import fs from 'node:fs';
import path from 'node:path';
import { REGISTRY, slots, quote, isName, KEYS, EVENTS, OPS, COMPARE, SELF_PROPS, MATH, FUNCS, SETTERS, SIMPLE, STOP, isValueBlock } from './syntax.js';
import { SHORT } from './docs.js';
import { readEnt, writeEnt, scratchIds } from './ent.js';
import { reid } from './reid.js';
import { keepBuild } from './history.js';
import { product } from './product.js';
import { signatureOf, entitySize, round2, Compiler, shape } from './compile.js';

const flip = (map) => Object.fromEntries(Object.entries(map).map(([k, v]) => [v, k]));
const OP = flip(OPS);
const CMP = flip(COMPARE);
const PROP = flip(SELF_PROPS);
const MATHS = flip(MATH);
const FUNC = flip(FUNCS);
const EVENT = flip(EVENTS);
const SIMPLES = flip(SIMPLE);
const STOPS = flip(STOP);
const KEY = flip(KEYS);
const NUMERIC = /^-?\d+(\.\d+)?$/;
const RESERVED = new Set(['not', 'and', 'or', 'in', 'key', 'touch', 'raw', 'call', 'true', 'false', 'timer', 'answer', 'clicked', ...Object.keys(SELF_PROPS)]);

const word = (s) => (isName(s) && !RESERVED.has(s) ? s : quote(s));
const sigil = (mark, name) => (/^[\p{L}\p{N}_?]+$/u.test(name) ? `${mark}${name}` : `${mark}{${name}}`);
const literalText = (v) => (NUMERIC.test(String(v)) ? String(v) : quote(v));
const PRECEDENCE = { or: 0, and: 1, not: 2, compare: 3, '+': 4, '-': 4, '*': 5, '/': 5, '//': 5, '%': 5, '**': 6, atom: 9 };

class Printer {
    constructor(names) {
        this.names = names;
        this.locals = new Map();
        this.params = new Map();
    }

    name(map, id) {
        const found = this.names[map].get(id);
        if (found === undefined) throw new Error('unknown reference');
        return found;
    }

    variable(id) {
        return sigil(this.names.owned.has(id) ? '$.' : '$', this.name('variables', id));
    }

    list(id) {
        return sigil(this.names.owned.has(id) ? '@.' : '@', this.name('lists', id));
    }

    menu(menu, value) {
        const special = { self: 'self', mouse: 'mouse', wall: 'wall', wall_up: 'wall_up', wall_down: 'wall_down', wall_left: 'wall_left', wall_right: 'wall_right' };
        if (['sprites', 'spritesWithMouse', 'spritesWithSelf', 'textBoxWithSelf', 'allSprites', 'clone', 'collision'].includes(menu)) {
            return special[value] ?? (value === 'all' ? 'all' : quote(this.name('objects', value)));
        }
        if (menu === 'variables') return this.variable(value);
        if (menu === 'lists') return this.list(value);
        const map = { messages: 'messages', scenes: 'scenes', pictures: 'pictures', sounds: 'sounds' }[menu];
        return map ? quote(this.name(map, value)) : word(String(value));
    }

    /** [text, precedence] */
    expr(b, slot) {
        const atom = (s) => [s, PRECEDENCE.atom];
        const p = b.params ?? [];
        const sub = (child, def, level, right = false) => {
            const [text, own] = this.expr(child, { def });
            return own < level || (right && own === level) ? `(${text})` : text;
        };
        const binary = (op, a, c, level, def) => [`${sub(a, def, level)} ${op} ${sub(c, def, level, true)}`, level];
        const type = b.type;
        if (type === 'number' || type === 'text' || type === 'angle') return atom(literalText(p[0] ?? ''));
        if (type === 'color' || type === 'text_color') return atom(/^#[0-9a-fA-F]{6}$/.test(p[0]) ? p[0] : quote(p[0]));
        if (type === 'True' || type === 'False') return atom(type.toLowerCase());
        if (type === 'get_variable') return atom(this.variable(p[0]));
        if (type === 'get_func_variable') return atom(sigil('^', this.locals.get(p[0])));
        if (this.params.has(type)) return atom(sigil(':', this.params.get(type)));
        if (type === 'value_of_index_from_list') return atom(`${this.list(p[1])}[${this.expr(p[3], { def: 'number' })[0]}]`);
        if (type === 'length_of_list') return atom(`len(${this.list(p[1])})`);
        if (type === 'is_included_in_list') return [`${sub(p[3], 'text', PRECEDENCE.compare + 1)} in ${this.list(p[1])}`, PRECEDENCE.compare];
        if (type === 'calc_basic') return binary(OP[p[1]], p[0], p[2], PRECEDENCE[OP[p[1]]], 'number');
        if (type === 'boolean_basic_operator') {
            const level = PRECEDENCE.compare;
            return [`${sub(p[0], 'text', level + 1)} ${CMP[p[1]]} ${sub(p[2], 'text', level + 1)}`, level];
        }
        if (type === 'boolean_and_or') {
            const op = p[1] === 'AND' ? 'and' : 'or';
            return binary(op, p[0], p[2], PRECEDENCE[op], 'True');
        }
        if (type === 'boolean_not') return [`not ${sub(p[1], 'True', PRECEDENCE.not)}`, PRECEDENCE.not];
        if (type === 'quotient_and_mod') {
            const op = p[5] === 'MOD' ? '%' : '//';
            return binary(op, p[1], p[3], PRECEDENCE[op], 'number');
        }
        if (type === 'calc_operation') {
            if (p[3] === 'square') return [`${sub(p[1], 'number', PRECEDENCE['**'] + 1)} ** 2`, PRECEDENCE['**']];
            return atom(`${MATHS[p[3]]}(${this.expr(p[1], { def: 'number' })[0]})`);
        }
        if (type === 'coordinate_object') {
            const prop = PROP[p[3]];
            if (p[1] === 'self') return atom(prop);
            return atom(`${quote(this.name('objects', p[1]))}.${prop}`);
        }
        if (type === 'coordinate_mouse') return atom(`mouse.${p[1]}`);
        if (type === 'is_clicked') return atom('mouse.down');
        if (type === 'is_object_clicked') return atom('clicked');
        if (type === 'get_project_timer_value') return atom('timer');
        if (type === 'get_canvas_input_value') return atom('answer');
        if (type === 'is_press_some_key') return atom(`key ${KEY[p[0]]}`);
        if (type === 'reach_something') return atom(`touch ${this.menu('collision', p[1])}`);
        if (type === 'distance_something') return atom(`distance(${this.menu('spritesWithMouse', p[1])})`);
        if (type === 'change_string_case') return atom(`${p[3] === 'toUpperCase' ? 'upper' : 'lower'}(${this.expr(p[1], { def: 'text' })[0]})`);
        if (type === 'combine_something') {
            const parts = [];
            let left = b;
            while (left.type === 'combine_something') {
                parts.unshift(this.expr(left.params[3], { def: 'text' })[0]);
                left = left.params[1];
            }
            parts.unshift(this.expr(left, { def: 'text' })[0]);
            return atom(`join(${parts.join(', ')})`);
        }
        if ((type === 'get_pictures' || type === 'get_sounds') && slot?.def === type) {
            return atom(quote(this.name(type === 'get_pictures' ? 'pictures' : 'sounds', p[0])));
        }
        if (type.startsWith('func_')) return atom(this.invoke(b));
        // the skip/stop blocks as values (only valid inside `not`: `wait until not continue_repeat()`)
        if (type === 'continue_repeat' || type === 'stop_repeat') return atom(`${type}()`);
        return atom(this.generic(b, FUNC[type]));
    }

    invoke(b) {
        const fn = this.names.functions.get(b.type.slice(5));
        const args = b.params.slice(0, fn.params.length).map((a, i) => this.expr(a, { def: fn.params[i].boolean ? 'True' : 'text' })[0]);
        return `${sigil('&', fn.name)}(${args.join(', ')})`;
    }

    generic(b, name = SHORT.get(b.type) ?? b.type) {
        const def = REGISTRY[b.type];
        const indexes = slots(b.type);
        const args = indexes.map((index) => {
            const spec = def.p[index];
            const value = b.params[index];
            if (value && typeof value === 'object') return this.expr(value, { def: def.def[index] })[0];
            if (spec.t === 'DropdownDynamic') {
                if (!spec.m) return this.locals.has(value) ? sigil('^', this.locals.get(value)) : this.variable(value);
                return this.menu(spec.m, value);
            }
            if (spec.t === 'Keyboard') return KEY[value] ?? literalText(value);
            return literalText(value);
        });
        return args.length ? `${name}(${args.join(', ')})` : name;
    }

    /** the first line of a statement, without its body */
    line(b) {
        if (isValueBlock(b.type) || /^(stringParam|booleanParam)_/.test(b.type)) return `value ${this.expr(b, { def: 'number' })[0]}`;
        const p = b.params ?? [];
        const e = (child, def = 'number') => this.expr(child, { def })[0];
        const t = b.type;
        const assign = (target, value, add) => {
            const negative = add && /^-\d/.test(String(value.params?.[0])) && ['number', 'text', 'angle'].includes(value.type);
            if (negative) return `${target} -= ${String(value.params[0]).slice(1)}`;
            return `${target} ${add ? '+=' : '='} ${e(value)}`;
        };
        for (const [prop, [set, add]] of Object.entries(SETTERS)) {
            if (t === set) return assign(prop, p[0], false);
            if (t === add) return assign(prop, p[0], true);
        }
        if (t === 'set_variable') return `${this.variable(p[0])} = ${e(p[1], 'text')}`;
        if (t === 'change_variable') return assign(this.variable(p[0]), p[1], true);
        if (t === 'set_func_variable') return `${sigil('^', this.locals.get(p[0]))} = ${e(p[1], 'text')}`;
        if (t === 'add_value_to_list') return `${this.list(p[1])} add ${e(p[0], 'text')}`;
        if (t === 'remove_value_from_list') return `${this.list(p[1])} del ${e(p[0])}`;
        if (t === 'insert_value_to_list') return `${this.list(p[1])} insert ${e(p[2])}, ${e(p[0], 'text')}`;
        if (t === 'change_value_list_index') return `${this.list(p[0])}[${e(p[1])}] = ${e(p[2], 'text')}`;
        if (t === 'repeat_inf') return 'forever';
        if (t === 'repeat_basic') return `repeat ${e(p[0])}`;
        if (t === 'repeat_while_true') return `${p[1]} ${e(p[0], 'True')}`;
        if (t === '_if' || t === 'if_else') return `if ${e(p[0], 'True')}`;
        if (t === 'wait_second') return `wait ${e(p[0])}`;
        if (t === 'wait_until_true') return `wait until ${e(p[0], 'True')}`;
        if (t === 'message_cast' || t === 'message_cast_wait') return `${t === 'message_cast' ? 'send' : 'send_wait'} ${quote(this.name('messages', p[0]))}`;
        if (t === 'create_clone') return p[0] === 'self' ? 'clone' : `clone ${this.menu('clone', p[0])}`;
        if (t === 'locate_xy') return `goto ${e(p[0])}, ${e(p[1])}`;
        if (t === 'stop_object') return `stop ${STOPS[p[0]]}`;
        if (t === 'Talebot_Move' && p[0]?.type === 'continue_repeat' && p[1]?.type === 'continue_repeat') return 'nodelay';
        if (t === 'wait_until_true' && p[0]?.type === 'boolean_not' && p[0].params?.some((x) => x?.type === 'continue_repeat')) return 'nodelay';
        if (SIMPLES[t]) return SIMPLES[t];
        if (t.startsWith('func_')) return this.invoke(b);
        return this.generic(b);
    }
}

function statements(blocks, printer, check, depth, loose = false) {
    const pad = '  '.repeat(depth);
    const out = [];
    for (const b of blocks) {
        let line;
        try {
            line = printer.line(b);
            if (!check(b, line, loose)) throw new Error('differs');
        } catch {
            out.push(`${pad}raw ${quote(JSON.stringify(b))}`);
            continue;
        }
        out.push(pad + line);
        const bodies = (b.statements ?? []);
        if (bodies[0]) out.push(...statements(bodies[0], printer, check, depth + 1));
        if (b.type === 'if_else') {
            let otherwise = bodies[1] ?? [];
            const nested = otherwise.length === 1 && (otherwise[0].type === '_if' || otherwise[0].type === 'if_else');
            if (nested) {
                const inner = statements(otherwise, printer, check, depth);
                if (inner[0].startsWith(`${pad}if `)) {
                    out.push(`${pad}elif ${inner[0].slice(pad.length + 3)}`, ...inner.slice(1));
                    continue;
                }
            }
            out.push(`${pad}else`, ...statements(otherwise, printer, check, depth + 1));
        }
    }
    return out;
}

function thread(blocks, printer, check) {
    const [hat, ...rest] = blocks;
    let head = null;
    try {
        if (EVENT[hat.type]) head = `on ${EVENT[hat.type]}`;
        else if (hat.type === 'when_some_key_pressed' && KEY[hat.params[1]]) head = `on key ${KEY[hat.params[1]]}`;
        else if (hat.type === 'when_message_cast') head = `on signal ${quote(printer.name('messages', hat.params[1]))}`;
    } catch {
        head = null;
    }
    const body = head ? rest : blocks;
    return [`  ${head ?? 'loose'}`, ...statements(body, printer, check, 2, !head)];
}

/** unique source names for records whose shown names may repeat */
function aliases(records, key = (r) => r.name) {
    const taken = new Set();
    const map = new Map();
    for (const record of records) {
        const base = key(record);
        let name = base;
        for (let i = 2; taken.has(name); i++) name = `${base}~${i}`;
        taken.add(name);
        map.set(record.id, name);
    }
    return map;
}

const fileName = (s) => s.replace(/[\\/:*?"<>|\r\n\t]+/g, '_').replace(/^\.+/, '_').slice(0, 60).trim() || '_';

export function decompile(entFile, dir) {
    if (fs.existsSync(path.join(dir, 'work.kw'))) throw new Error(`${dir}/work.kw already exists. use an empty folder.`);
    const { project, files } = readEnt(entFile);
    for (const sub of ['code', 'assets', '.kawai']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
    if (product.idFilter) {
        // this tool's ids from here on: the text and the build history are both made from the renamed work
        fs.copyFileSync(entFile, path.join(dir, '.kawai/original.ent'));
        reid(project);
        const renamed = path.join(dir, '.kawai/renamed.ent');
        writeEnt(renamed, structuredClone(project), files);
        keepBuild(dir, renamed, '0000');
        fs.rmSync(renamed);
    } else keepBuild(dir, entFile, '0000');
    fs.writeFileSync(path.join(dir, '.kawai/imported'), path.basename(entFile));

    const written = new Map();
    const asset = (record) => {
        const bytes = files.get(record.fileurl);
        if (!bytes) return record.fileurl;
        const ext = path.extname(record.fileurl).slice(1);
        const stem = fileName(record.name.replace(new RegExp(`\\.${ext}$`, 'i'), ''));
        let name = `assets/${stem}.${ext}`;
        // (keyed in lower case: Windows takes A.png and a.png for one file)
        for (let i = 2; written.has(name.toLowerCase()) && !written.get(name.toLowerCase()).bytes.equals(bytes); i++) name = `assets/${stem} (${i}).${ext}`;
        const same = written.get(name.toLowerCase());
        if (same) return same.name;
        written.set(name.toLowerCase(), { name, bytes });
        fs.writeFileSync(path.join(dir, name), bytes);
        return name;
    };

    const variables = project.variables.filter((v) => ['variable', 'slide'].includes(v.variableType));
    const lists = project.variables.filter((v) => v.variableType === 'list');
    const functionNames = aliases(project.functions, (f) => signatureOf(f)?.name ?? `f_${f.id}`);
    for (const [id, name] of functionNames) if (REGISTRY[name]) functionNames.set(id, `${name}~2`);
    const names = {
        objects: aliases(project.objects),
        variables: aliases(variables),
        lists: aliases(lists),
        messages: new Map((project.messages ?? []).map((m) => [m.id, m.name])),
        scenes: new Map(project.scenes.map((s) => [s.id, s.name])),
        pictures: new Map(),
        sounds: new Map(),
        functions: new Map(project.functions.map((f) => [f.id, { ...signatureOf(f), name: functionNames.get(f.id) }])),
    };
    const printer = new Printer(names);

    const data = (v, source) => {
        const parts = [v.variableType === 'list' ? 'list' : 'var', word(source)];
        if (source !== v.name) parts.push('name', quote(v.name));
        parts.push('=');
        if (v.variableType === 'list') {
            const items = (v.array ?? []).map((x) => String(x.data));
            if (items.length > 20 && !items.some((x) => /[\r\n]/.test(x))) {
                fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
                const file = `data/${fileName(source)}.txt`;
                fs.writeFileSync(path.join(dir, file), `${items.join('\n')}\n`);
                parts.push('file', quote(file));
            } else parts.push(`[${items.map(literalText).join(', ')}]`);
        } else parts.push(literalText(v.value));
        if (v.visible) {
            parts.push('show', round2(v.x), round2(v.y));
        }
        if (v.isRealTime) parts.push('realtime');
        else if (v.isCloud) parts.push('cloud');
        if (v.variableType === 'slide') parts.push('slide', v.minValue ?? 0, v.maxValue ?? 100);
        return parts.join(' ');
    };

    const main = [`name ${quote(project.name ?? path.basename(entFile, '.ent'))}`];
    if (project.speed && project.speed !== 60) main.push(`speed ${project.speed}`);
    for (const s of project.scenes) main.push(`scene ${quote(s.name)}`);
    for (const m of project.messages ?? []) main.push(`signal ${quote(m.name)}`);
    for (const v of variables) if (!v.object) main.push(data(v, names.variables.get(v.id)));
    for (const v of lists) if (!v.object) main.push(data(v, names.lists.get(v.id)));

    names.owned = new Set(project.variables.filter((v) => v.object).map((v) => v.id));
    const compileLine = verifier(project, names);

    if (project.functions.length) {
        const out = [];
        // a function may name any object's shapes and sounds
        names.pictures = new Map(project.objects.flatMap((o) => (o.sprite.pictures ?? []).map((x) => [x.id, x.name])));
        names.sounds = new Map(project.objects.flatMap((o) => (o.sprite.sounds ?? []).map((x) => [x.id, x.name])));
        for (const f of project.functions) {
            const info = names.functions.get(f.id);
            const create = info.create;
            printer.params = new Map();
            printer.locals = new Map((f.localVariables ?? []).map((l) => [l.id, l.name]));
            const fields = info.fields.map((field, i) => {
                if (field.label !== undefined) return quote(field.label);
                const label = info.fields[i - 1]?.label?.trim();
                let name = label && isName(label) ? label : `p${printer.params.size + 1}`;
                if ([...printer.params.values()].includes(name)) name = `p${printer.params.size + 1}`;
                printer.params.set(field.param, name);
                return name + (field.boolean ? '?' : '');
            });
            const first = info.fields[0]?.label !== undefined ? info.fields[0].label : '';
            const head = info.name === first && isName(first) ? first : `${word(info.name)} = ${quote(first)}`;
            const rest = info.fields[0]?.label !== undefined ? fields.slice(1) : fields;
            out.push(`def ${head}(${rest.join(', ')})`);
            if (f.localVariables?.length) out.push(`  local ${f.localVariables.map((l) => `${l.name}=${literalText(l.value)}`).join(', ')}`);
            const check = compileLine(null, printer);
            out.push(...statements(create.statements?.[0] ?? [], printer, check, 1));
            if (f.type === 'value') {
                let result;
                try {
                    result = printer.expr(create.params[3], { def: 'text' })[0];
                } catch {
                    result = `raw ${quote(JSON.stringify(create.params[3]))}`;
                }
                out.push(`  return ${result}`);
            }
            out.push('');
        }
        fs.writeFileSync(path.join(dir, 'code/_functions.kw'), out.join('\n'));
        main.push('include code/_functions.kw');
    }
    printer.params = new Map();
    printer.locals = new Map();

    const used = new Set();
    for (const o of project.objects) {
        const e = o.entity;
        const source = names.objects.get(o.id);
        const scene = names.scenes.get(o.scene);
        const lines = [`${o.objectType === 'textBox' ? 'textbox' : 'object'} ${quote(source)}${o.scene === project.scenes[0].id ? '' : ` @ ${quote(scene)}`}`];
        if (source !== o.name) lines.push(`  name ${quote(o.name)}`);
        const pictures = o.sprite.pictures ?? [];
        const sounds = o.sprite.sounds ?? [];
        names.pictures = aliases(pictures);
        names.sounds = aliases(sounds);
        for (const [kind, records] of [['picture', pictures], ['sound', sounds]]) {
            for (const r of records) {
                const file = asset(r);
                const ref = names[`${kind}s`].get(r.id);
                const as = path.basename(file) === ref ? '' : ` as ${quote(ref)}`;
                lines.push(`  ${kind} ${quote(file)}${as}${ref === r.name ? '' : ` name ${quote(r.name)}`}`);
            }
        }
        const selected = pictures.find((x) => x.id === o.selectedPictureId);
        if (selected && selected !== pictures[0]) lines.push(`  shape ${quote(names.pictures.get(selected.id))}`);
        lines.push(`  at ${round2(e.x)} ${round2(e.y)}`);
        if (o.objectType !== 'textBox') lines.push(`  size ${round2(entitySize(e))}`);
        else {
            lines.push(`  text ${quote(e.text ?? o.text ?? '')}`, `  font ${quote(e.font)}`);
            if (e.colour) lines.push(`  color ${quote(e.colour)}`);
            if (e.bgColor) lines.push(`  bg ${quote(e.bgColor)}`);
            if (e.lineBreak) lines.push(`  linebreak ${e.width} ${e.height}`);
        }
        if (round2(e.rotation)) lines.push(`  rotation ${round2(e.rotation)}`);
        if (round2(e.direction) !== 90) lines.push(`  direction ${round2(e.direction)}`);
        if (o.rotateMethod && o.rotateMethod !== 'free') lines.push(`  rotate ${o.rotateMethod}`);
        if (!e.visible) lines.push('  hidden');
        if (o.lock) lines.push('  locked');
        for (const v of variables) if (v.object === o.id) lines.push(`  ${data(v, names.variables.get(v.id))}`);
        for (const v of lists) if (v.object === o.id) lines.push(`  ${data(v, names.lists.get(v.id))}`);
        const check = compileLine(o, printer);
        for (const t of JSON.parse(o.script || '[]')) {
            // the product's own credit memo is added again by every build
            if (t.length && !(product.credit && t[0].type === 'comment' && String(t[0].value).includes(product.credit.marker))) lines.push(...thread(t, printer, check));
        }
        let file = `code/${fileName(source)}.kw`;
        for (let i = 2; used.has(file.toLowerCase()); i++) file = `code/${fileName(source)} (${i}).kw`;
        used.add(file.toLowerCase());
        fs.writeFileSync(path.join(dir, file), `${lines.join('\n')}\n`);
        main.push(`include ${file.includes(' ') ? quote(file) : file}`);
    }
    fs.writeFileSync(path.join(dir, 'work.kw'), `${main.join('\n')}\n`);
    for (const sub of ['code', 'assets']) if (!fs.readdirSync(path.join(dir, sub)).length) fs.rmdirSync(path.join(dir, sub));
    return { objects: project.objects.length, functions: project.functions.length, project };
}

// ---- line verification ------------------------------------------------------

/** compiles one printed line against the same names and compares it with the original block */
function verifier(project, names) {
    const invert = (map) => new Map([...map].map(([id, name]) => [name, id]));
    const functions = new Map();
    for (const f of project.functions) {
        const info = names.functions.get(f.id);
        functions.set(info.name, { name: info.name, id: f.id, params: info.params, value: f.type === 'value' });
    }
    const pick = (types, map, owner) => new Map(project.variables
        .filter((v) => (v.object ?? null) === owner && types.includes(v.variableType))
        .map((v) => [map.get(v.id), v.id]));
    const sym = {
        vars: pick(['variable', 'slide'], names.variables, null),
        lists: pick(['list'], names.lists, null),
        scenes: invert(names.scenes),
        // printed names are already unique across scenes
        objects: new Map([...names.objects].map(([id, name]) => [name, [{ id, scene: null }]])),
        functions,
        signal: (name) => project.messages.find((m) => m.name === name)?.id,
        anyPictures: new Map(),
        anySounds: new Map(),
    };
    const compiler = new Compiler(sym, new WeakMap());
    /** object = null while printing a function body */
    return (object, current) => {
        const scope = {
            locals: object ? pick(['variable', 'slide'], names.variables, object.id) : new Map(),
            lists: object ? pick(['list'], names.lists, object.id) : new Map(),
            pictures: invert(names.pictures),
            sounds: invert(names.sounds),
        };
        const fn = object ? null : { params: invert(current.params), locals: invert(current.locals) };
        return (block, line, loose) => {
            compiler.object = scope;
            compiler.fn = fn;
            const at = { text: line, file: 'verify', line: 0, children: [], loose };
            const built = scratchIds(() => (line.startsWith('if ') ? compiler.ifChain([at]) : compiler.statement(at)));
            // bodies are verified line by line; an if with else is printed as `if` + `else`
            const type = block.type === 'if_else' && built.type === '_if' ? 'if_else' : built.type;
            return shape({ ...built, type, statements: [] }) === shape({ ...block, statements: [] });
        };
    };
}
