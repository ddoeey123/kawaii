// Notation front end: indentation tree + expression parser, and the tables shared by
// compile.js and decompile.js. One source line is one Entry block.
import fs from 'node:fs';

export const REGISTRY = JSON.parse(fs.readFileSync(new URL('../data/registry.json', import.meta.url))).blocks;

export class KwError extends Error {
    constructor(message, at) {
        super(at ? `${at.file}:${at.line}: ${message}` : message);
        this.at = at;
    }
}

const stripComment = (line) => {
    let quote = null;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quote) {
            if (c === '\\') i++;
            else if (c === quote) quote = null;
        } else if (c === '"' || c === "'") quote = c;
        else if (c === '#' && (i === 0 || /\s/.test(line[i - 1])) && !/^#[0-9a-fA-F]{6}\b/.test(line.slice(i))) {
            return line.slice(0, i);
        }
    }
    return line;
};

/** source text → [{text, file, line, children}] by indentation */
export function tree(source, file) {
    const root = { indent: -1, children: [] };
    const stack = [root];
    source.replace(/^﻿/, '').split(/\r?\n/).forEach((raw, i) => {
        const text = stripComment(raw).trimEnd();
        if (!text.trim()) return;
        const indent = text.length - text.trimStart().length;
        const node = { text: text.trim(), indent, file, line: i + 1, children: [] };
        while (stack.at(-1).indent >= indent) stack.pop();
        const parent = stack.at(-1);
        if (parent.children.length && parent.children[0].indent !== indent) {
            throw new KwError('indent does not match the lines above', node);
        }
        parent.children.push(node);
        stack.push(node);
    });
    return root.children;
}

const TOKEN = /\s*(?:(\d+(?:\.\d+)?(?:e-?\d+)?)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|([$@]\.?|[:^&])(?:\{([^}]*)\}|([\p{L}\p{N}_?]+))|(#[0-9a-fA-F]{6})|([\p{L}_][\p{L}\p{N}_?]*)|(\/\/|\*\*|==|!=|>=|<=|\+=|-=|[-+*/%<>=(),.[\]]))/uy;

// every kind of user name has its own sigil, so none can hide another or a built-in word
export const SIGILS = {
    $: ['var', 'g'], '$.': ['var', 'o'], ':': ['var', 'p'], '^': ['var', 'l'],
    '@': ['list', 'g'], '@.': ['list', 'o'], '&': ['fn', ''],
};

export function tokenize(text, at) {
    const out = [];
    TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < text.length) {
        const from = TOKEN.lastIndex;
        const m = TOKEN.exec(text);
        if (!m) {
            if (!text.slice(from).trim()) break;
            throw new KwError(`unknown character:${text.slice(from).trim().slice(0, 10)}`, at);
        }
        const start = from + m[0].length - m[0].trimStart().length;
        const token = (k, v) => out.push({ k, v, start, end: from + m[0].length });
        if (m[1] !== undefined) token('num', m[1]);
        else if (m[2] !== undefined) token('str', unquote(m[2]));
        else if (m[3] !== undefined) {
            const [k, s] = SIGILS[m[3]];
            out.push({ k, s, v: m[4] ?? m[5], start, end: from + m[0].length });
        }
        else if (m[6] !== undefined) token('color', m[6]);
        else if (m[7] !== undefined) token('name', m[7]);
        else token('op', m[8]);
    }
    return out;
}

export const unquote = (s) => s.slice(1, -1).replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c === 't' ? '\t' : c));
export const quote = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t')}"`;
export const isName = (s) => /^[\p{L}_][\p{L}\p{N}_?]*$/u.test(s);

/** precedence-climbing parser producing {k, ...} nodes */
export class Parser {
    constructor(tokens, at, source) {
        this.t = tokens;
        this.i = 0;
        this.at = at;
        this.source = source;
    }
    peek(n = 0) {
        return this.t[this.i + n];
    }
    is(value, n = 0) {
        const t = this.t[this.i + n];
        return t && (t.k === 'op' || t.k === 'name') && t.v === value;
    }
    eat(value) {
        if (!this.is(value)) return false;
        this.i++;
        return true;
    }
    need(value) {
        if (!this.eat(value)) throw new KwError(`'${value}' required`, this.at);
    }
    done() {
        return this.i >= this.t.length;
    }
    end() {
        if (!this.done()) {
            const rest = this.source.slice(this.peek().start);
            throw new KwError(`extra text at end of line:${rest}${rest.trim() === 'nodelay' ? '. `nodelay` is its own last line inside the loop body (help recipes)' : ''}`, this.at);
        }
    }
    next() {
        const t = this.t[this.i++];
        if (!t) throw new KwError('expression ended early', this.at);
        return t;
    }
    /** a reference: bare = built-in constant, quoted = a name the user gave */
    ref() {
        const t = this.next();
        if (t.k === 'name' || t.k === 'str' || t.k === 'num') return { v: t.v, bare: t.k !== 'str' };
        throw new KwError(`name required: ${t.v}`, this.at);
    }
    expr() {
        return this.binary(0);
    }
    binary(level) {
        const LEVELS = [['or'], ['and'], ['not'], ['==', '!=', '>', '<', '>=', '<=', 'in'], ['+', '-'], ['*', '/', '//', '%'], ['**']];
        if (level >= LEVELS.length) return this.unary();
        if (LEVELS[level][0] === 'not') {
            if (this.eat('not')) return { k: 'not', a: this.binary(level) };
            return this.binary(level + 1);
        }
        let left = this.binary(level + 1);
        for (;;) {
            // in a condition a single `=` can only be a comparison
            const op = this.condition && LEVELS[level].includes('==') && this.is('=') ? '==' : LEVELS[level].find((o) => this.is(o));
            if (!op) return left;
            this.i++;
            left = { k: 'op', op, a: left, b: this.binary(level + 1) };
        }
    }
    unary() {
        if (this.eat('-')) {
            const a = this.unary();
            return a.k === 'num' ? { k: 'num', v: a.v.startsWith('-') ? a.v.slice(1) : `-${a.v}` } : { k: 'op', op: '-', a: { k: 'num', v: '0' }, b: a };
        }
        return this.primary();
    }
    args() {
        const list = [];
        if (this.eat(')')) return list;
        do list.push(this.expr());
        while (this.eat(','));
        this.need(')');
        return list;
    }
    primary() {
        const t = this.next();
        if (t.k === 'var') return { k: 'var', v: t.v, s: t.s };
        if (t.k === 'str' && this.is('.')) {
            this.i++;
            return { k: 'prop', of: { v: t.v, bare: false }, name: this.next().v };
        }
        if (t.k === 'num' || t.k === 'str' || t.k === 'color') return { k: t.k, v: t.v };
        if (t.k === 'fn') return { k: 'call', user: true, name: t.v, args: this.eat('(') ? this.args() : [] };
        if (t.k === 'list') {
            if (!this.eat('[')) return { k: 'listname', v: t.v, s: t.s };
            const index = this.expr();
            this.need(']');
            return { k: 'item', list: t.v, s: t.s, index };
        }
        if (t.k === 'op' && t.v === '(') {
            const inner = this.expr();
            this.need(')');
            return inner;
        }
        if (t.k !== 'name') throw new KwError(`not allowed in an expression: ${t.v}`, this.at);
        if (t.v === 'raw') {
            const brace = this.next();
            if (brace.k !== 'str') throw new KwError("raw takes the form raw '{...}'", this.at);
            return { k: 'raw', v: brace.v };
        }
        if (t.v === 'key') return { k: 'key', v: this.ref() };
        if (t.v === 'touch') return { k: 'touch', v: this.ref() };
        if (this.eat('(')) return { k: 'call', name: t.v, args: this.args() };
        if (this.is('.')) {
            this.i++;
            return { k: 'prop', of: { v: t.v, bare: true }, name: this.next().v };
        }
        return { k: 'name', v: t.v };
    }
}

export const parser = (text, at) => new Parser(tokenize(text, at), at, text);

export const KEYS = (() => {
    const map = { backspace: 8, tab: 9, enter: 13, shift: 16, ctrl: 17, alt: 18, esc: 27, space: 32, left: 37, up: 38, right: 39, down: 40, semicolon: 186, equal: 187, comma: 188, minus: 189, period: 190, slash: 191, backquote: 192, bracketleft: 219, backslash: 220, bracketright: 221, apostrophe: 222 };
    for (let c = 65; c <= 90; c++) map[String.fromCharCode(c + 32)] = c;
    for (let c = 48; c <= 57; c++) map[String.fromCharCode(c)] = c;
    return map;
})();

export const EVENTS = {
    run: 'when_run_button_click', click: 'mouse_clicked', unclick: 'mouse_click_cancled',
    'object click': 'when_object_click', 'object unclick': 'when_object_click_canceled',
    scene: 'when_scene_start', clone: 'when_clone_start',
};

export const OPS = { '+': 'PLUS', '-': 'MINUS', '*': 'MULTI', '/': 'DIVIDE' };
export const COMPARE = { '==': 'EQUAL', '!=': 'NOT_EQUAL', '>': 'GREATER', '<': 'LESS', '>=': 'GREATER_OR_EQUAL', '<=': 'LESS_OR_EQUAL' };
export const SELF_PROPS = { x: 'x', y: 'y', rot: 'rotation', dir: 'direction', size: 'size', picture_index: 'picture_index', picture_name: 'picture_name' };
export const MATH = {
    sin: 'sin', cos: 'cos', tan: 'tan', asin: 'asin_radian', acos: 'acos_radian', atan: 'atan_radian',
    sqrt: 'root', floor: 'floor', ceil: 'ceil', round: 'round', abs: 'abs', log: 'log', ln: 'ln',
    fract: 'unnatural', factorial: 'factorial', square: 'square',
};
/** fn(args) → block with the args in its value slots */
export const FUNCS = {
    rand: 'calc_rand', len: 'length_of_string', char: 'char_at', substr: 'substring', find: 'index_of_string',
    replace: 'replace_string',
};
export const WALLS = { wall: 'wall', wall_up: 'wall_up', wall_down: 'wall_down', wall_left: 'wall_left', wall_right: 'wall_right', mouse: 'mouse' };

/** property sugar → [set block, add block] */
export const SETTERS = {
    x: ['locate_x', 'move_x'], y: ['locate_y', 'move_y'], size: ['set_scale_size', 'change_scale_size'],
    rot: ['rotate_absolute', 'rotate_relative'], dir: ['direction_absolute', 'direction_relative'],
};
export const SIMPLE = {
    show: 'show', hide: 'hide', break: 'stop_repeat', continue: 'continue_repeat', delete: 'delete_clone',
};
export const STOP = { all: 'all', this: 'thisOnly', thread: 'thisThread', others: 'otherThread', other_objects: 'other_objects' };

const VISIBLE = new Set(['Block', 'Dropdown', 'DropdownDynamic', 'Keyboard', 'TextInput', 'Color', 'DropdownExtra']);
/** indexes of the params an author writes, in order */
export const slots = (type) => REGISTRY[type].p.flatMap((p, i) => (p && VISIBLE.has(p.t) ? [i] : []));

export const LITERALS = new Set(['number', 'text', 'angle', 'color', 'text_color']);
export const isValueBlock = (type) => /field/.test(REGISTRY[type]?.sk ?? '') || LITERALS.has(type) || ['True', 'False', 'function_value', 'function_param_string', 'function_param_boolean'].includes(type);
export const isBooleanBlock = (type) => REGISTRY[type]?.sk === 'basic_boolean_field' || type === 'True' || type === 'False';
