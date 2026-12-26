// `play --test`: several runs of scripted input with checks, in one call. Prints only what failed (with the values) and `show` lines.
import fs from 'node:fs';
import path from 'node:path';
import { KEYS } from './syntax.js';
import { BUTTON_KEYS } from './special.js';

const STEP = 1 / 30; // how often `until` and `watch` look
const PROPS = new Set(['x', 'y', 'size', 'rot', 'dir', 'visible', 'text', 'picture', 'shape', 'clones']);
const NAME = String.raw`[\p{L}_?][\p{L}\p{N}_?]*`;
const TOKEN = new RegExp(String.raw`(\$|@)("(?:[^"\\]|\\.)*"|${NAME})(\[)?|("(?:[^"\\]|\\.)*")(?:\.(\$?)(${NAME}))?(\[)?|(?<![\p{L}\p{N}_.])(and|or|not|timer|scene)(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_.?])(?!(?:true|false|null)\b)([\p{L}_?][\p{L}\p{N}_?]*)(?![\p{L}\p{N}_?]|\s*\()|(?<![=!<>+\-*/%])=(?!=)|[\]\[]`, 'gu');

const bare = (s) => (s.startsWith('"') ? JSON.parse(s) : s);
const num = (v) => (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v);

/** a condition or value in work syntax ($v, @list[i], "obj".x, "obj".$var, and/or/not) as a function of the state */
export function compileExpr(source) {
    // `ball.vy`, as `play` prints an object's variable, is `"ball".$vy`
    const text = source.replace(/(?<![\p{L}\p{N}_."$@])(?!mouse\.)([\p{L}_?][\p{L}\p{N}_?]*)\.([\p{L}_?][\p{L}\p{N}_?]*)/gu, (m, object, key) => `"${object}".${PROPS.has(key) ? key : `$${key}`}`);
    const refs = [];
    const closing = [];
    const js = text.replace(TOKEN, (m, sigil, name, index, quoted, dollar, prop, qIndex, word, plain) => {
        if (sigil) {
            const n = JSON.stringify(bare(name));
            refs.push(sigil + bare(name));
            const read = sigil === '$' ? `V(${n})` : `L(${n})`;
            if (!index) return read;
            closing.push(sigil === '$' ? ']' : ' - 1]');
            return `${read}[`;
        }
        if (quoted) {
            if (!prop) return quoted;
            refs.push(m.replace(/\[$/, ''));
            const read = !dollar && PROPS.has(prop) ? `O(${quoted}).${prop}` : `OV(${quoted}, ${JSON.stringify(prop)})`;
            if (!qIndex) return read;
            closing.push(' - 1]');
            return `${read}[`;
        }
        if (word) return { and: '&&', or: '||', not: '!', timer: 'T()', scene: 'S()' }[word];
        // a variable or list written without its sigil
        if (plain) { refs.push(`$${plain}`); return `B(${JSON.stringify(plain)})`; }
        if (m === '=') return '==';
        if (m === '[') { closing.push(']'); return '['; }
        return closing.pop() ?? ']';
    });
    // objects rest a fraction of a pixel off what was written: `==` on a position or size means within half a unit
    const OBJ = String.raw`O\(("(?:[^"\\]|\\.)*")\)\.(x|y|size)`;
    const VAL = String.raw`(-?\d+(?:\.\d+)?|O\("(?:[^"\\]|\\.)*"\)\.(?:x|y|size))`;
    const close = js.replace(new RegExp(`${OBJ}\\s*(==|!=)\\s*${VAL}(?![\\d.])`, 'g'), (m, name, key, op, value) => `${op === '!=' ? '!' : ''}(abs(O(${name}).${key} - ${value}) <= ${value.startsWith('O(') ? 1 : 0.5})`);
    // a property access nothing above understood would only fail later, with a message about javascript
    if (/"(?:[^"\\]|\\.)*"\s*\.(?!length\b)/.test(js)) throw new Error(`cannot read the condition: ${text}. properties are "obj".x y size rot dir visible text shape clones; an object's variable is "obj".$name`);
    let fn;
    try {
        fn = new Function('V', 'L', 'O', 'OV', 'T', 'S', 'B', 'onscreen', 'len', 'abs', 'round', 'floor', 'ceil', 'min', 'max', 'sqrt', `"use strict"; return (${close});`);
    } catch {
        throw new Error(`cannot read the condition: ${text}`);
    }
    return { text, refs: [...new Set(refs)], fn };
}

function reader(state) {
    const object = (name) => {
        const o = state.objects.find((x) => x.name === name);
        if (!o) throw new Error(`no object "${name}" in scene ${state.scene} (here: ${state.objects.map((x) => x.name).join(', ')})`);
        return o;
    };
    const global = (name) => {
        if (!(name in state.vars)) throw new Error(`no variable or list "${name}" (there are: ${Object.keys(state.vars).join(', ')})`);
        return state.vars[name];
    };
    const V = (name) => num(global(name));
    const L = (name) => global(name).map(num);
    const O = (name) => {
        const o = object(name);
        return { x: o.x, y: o.y, size: o.size, rot: o.rot, dir: o.dir, visible: o.visible, text: o.text, picture: o.picture, shape: o.picture, clones: o.all?.length ?? 0 };
    };
    const OV = (name, key) => {
        const o = object(name);
        if (!o.vars || !(key in o.vars)) throw new Error(`"${name}" has no variable "${key}" (object variables: ${Object.keys(o.vars ?? {}).join(', ') || 'none'})`);
        const v = o.vars[key];
        return Array.isArray(v) ? v.map(num) : num(v);
    };
    const B = (name) => {
        if (!(name in state.vars)) throw new ReferenceError(`cannot read '${name}': a condition reads $variable, @list, "object".x (or .$variable), timer, scene`);
        return Array.isArray(state.vars[name]) ? L(name) : V(name);
    };
    // shown, and no part of it past the stage edge
    const onscreen = (name) => { const o = object(name); return !!o.visible && Math.abs(mid(o)) + (o.w ?? o.size) / 2 <= 241 && Math.abs(o.y) + (o.h ?? o.size) / 2 - pad(o) <= 136; };
    return [V, L, O, OV, () => state.timer, () => state.scene, B, onscreen, (a) => a.length, Math.abs, Math.round, Math.floor, Math.ceil, Math.min, Math.max, Math.sqrt];
}

export const evaluate = (expr, state) => expr.fn(...reader(state));

const short = (v) => {
    const s = JSON.stringify(v);
    return s === undefined ? 'undefined' : s.length > 60 ? `${s.slice(0, 57)}…` : s;
};
/** the value of every name a condition used, for the failure line */
const values = (expr, state) => expr.refs.map((r) => {
    try { return `${r}=${short(evaluate(compileExpr(r.startsWith('$') || r.startsWith('@') ? `${r[0]}${JSON.stringify(r.slice(1))}` : r), state))}`; } catch { return `${r}=?`; }
}).join(' ');

// a key code, or the name of a mouse button (lmb rmb mmb)
const keyCodes = (text, line) => text.split('+').map((k) => {
    const code = BUTTON_KEYS[k.trim().toLowerCase()] ?? KEYS[k.trim().toLowerCase()];
    if (!code) throw new Error(`test line ${line}: unknown key ${k}${k.includes('@') ? ` (timed input is its own step: keys ${k})` : ''}`);
    return code;
});

/** text -> runs of steps; every mistake is reported with its line before anything runs */
// `vary NAME = a | b | c`: the run is repeated for every combination of its vary lines, with `{NAME}` replaced in the lines below
const MAX_COMBOS = 64;
const MAX_RUNS = 200;

function expand(text) {
    const groups = [];
    let group = null;
    text.split(/\r?\n/).forEach((raw, i) => {
        const line = i + 1;
        const s = raw.trim();
        if (!s || s.startsWith('#')) return;
        if (s.startsWith('==')) { groups.push(group = { name: s.replace(/^=+\s*/, '') || `run ${groups.length + 1}`, vary: [], lines: [] }); return; }
        if (!group) groups.push(group = { name: 'run 1', vary: [], lines: [] });
        const v = /^vary\s+(\w+)\s*=(.*)$/.exec(s);
        if (v) group.vary.push([v[1], v[2].split('|').map((x) => x.trim()), line]);
        else if (/^vary\b/.test(s)) throw new Error(`test line ${line}: vary NAME = a | b | c (then write {NAME} in the lines below)`);
        else group.lines.push({ line, s });
    });
    const runs = [];
    for (const g of groups) {
        if (!g.vary.length) { runs.push({ name: g.name, lines: g.lines }); continue; }
        const count = g.vary.reduce((n, [, values]) => n * values.length, 1);
        if (count > MAX_COMBOS) throw new Error(`test line ${g.vary[0][2]}: ${count} combinations, at most ${MAX_COMBOS} a run (fewer values, or split into two runs)`);
        for (const [name, , line] of g.vary) if (!g.lines.some((l) => l.s.includes(`{${name}}`))) throw new Error(`test line ${line}: vary ${name}: no line below uses {${name}}`);
        for (let n = 0; n < count; n++) {
            let rest = n;
            const combo = g.vary.map(([name, values]) => { const value = values[rest % values.length]; rest = Math.floor(rest / values.length); return [name, value]; });
            const lines = g.lines.map(({ line, s }) => ({ line, s: combo.reduce((t, [name, value]) => t.replaceAll(`{${name}}`, value), s).trim() })).filter((l) => l.s);
            runs.push({ name: `${g.name} [${combo.map(([k, v]) => `${k}=${v}`).join(', ')}]`, group: g.name, of: count, combo: Object.fromEntries(combo), lines });
        }
    }
    if (runs.length > MAX_RUNS) throw new Error(`test: ${runs.length} runs after vary, at most ${MAX_RUNS}`);
    return runs;
}

export function parseScript(text) {
    const need = (m, line, form) => { if (!m) throw new Error(`test line ${line}: ${form}`); return m; };
    const runs = expand(text).map(({ lines, ...run }) => ({ ...run, steps: [], lines }));
    for (const run of runs) for (const { line, s } of run.lines) {
        let [, op, rest = ''] = /^(\S+)\s*(.*)$/.exec(s);
        const step = { op, line };
        if (op === 'scene') {
            if (run.steps.length) throw new Error(`test line ${line}: scene NAME goes first in a run (start a new "== title" run there)`);
            run.scene = bare(rest);
            continue;
        }
        if (op === 'seed') { run.seed = Number(need(/^\d+$/.exec(rest), line, 'seed NUMBER (random numbers of this run)')[0]); continue; }
        if (op === 'check') {
            need(rest === 'screen' || null, line, 'check screen (texts that overlap, leave the stage or are hard to read)');
            run.steps.push(step);
            continue;
        }
        if (op === 'needs') {
            const m = need(/^("(?:[^"\\]|\\.)*")\s+for\s+(.+)$/.exec(rest), line, 'needs "object" for GOAL (a --reach goal: passes if it is reached with the object and not without it)');
            Object.assign(step, { name: bare(m[1]), goal: m[2] });
        }
        else if (op === 'wait') step.seconds = Number(need(/^[\d.]+$/.exec(rest), line, 'wait SECONDS')[0]);
        else if (op === 'press' || op === 'key' || op === 'down' || op === 'up') { step.op = op === 'key' ? 'press' : op; step.codes = keyCodes(rest, line); }
        else if (op === 'keys') {
            const m = need(/^(?:--keys\s+)?(\S+)(?:\s+(?:--at|for)\s+([\d.]+)s?)?$/.exec(rest), line, 'keys right@0-1.2,space@2 [for SECONDS]');
            step.events = m[1].split(/[,;]/).filter(Boolean).flatMap((part) => {
                const k = need(/^(\w+)@([\d.]+)(?:-([\d.]+))?$/.exec(part), line, `keys: left@0.5-1.5,space@2 (bad part: ${part})`);
                const codes = keyCodes(k[1], line);
                return [{ at: Number(k[2]), type: 'down', codes }, { at: Number(k[3] ?? Number(k[2]) + 0.1), type: 'up', codes }];
            }).sort((a, b) => a.at - b.at || (a.type === 'up' ? -1 : 1));
            step.seconds = Math.max(Number(m[2] ?? 0), ...step.events.map((e) => e.at));
        }
        else if (op === 'wheel') step.notches = Number(need(/^-?[\d.]+$/.exec(rest), line, 'wheel NOTCHES (up positive)')[0]);
        else if (op === 'hold') {
            const m = need(/^(\S+)\s+([\d.]+)$/.exec(rest), line, 'hold KEY[+KEY] SECONDS');
            Object.assign(step, { codes: keyCodes(m[1], line), seconds: Number(m[2]) });
        } else if (op === 'click' || op === 'rclick' || op === 'mclick' || op === 'move') {
            // `click … for S`: click, then let S seconds pass, like `keys … for S`
            const after = /\s+for\s+([\d.]+)$/.exec(rest);
            if (after && op !== 'move') { step.after = Number(after[1]); rest = rest.slice(0, after.index); }
            const at = /^(-?[\d.]+)[ ,]+(-?[\d.]+)$/.exec(rest);
            if (at) step.at = [Number(at[1]), Number(at[2])];
            else step.target = bare(need(op !== 'move' && /^"(?:[^"\\]|\\.)*"$/.exec(rest), line, `${op} X Y${op === 'move' ? '' : ` | ${op} "object"`}`)[0]);
        } else if (op === 'drag') {
            const m = need(/^(-?[\d.]+)[ ,]+(-?[\d.]+)[ ,]+(-?[\d.]+)[ ,]+(-?[\d.]+)\s+([\d.]+)$/.exec(rest), line, 'drag X1 Y1 X2 Y2 SECONDS');
            Object.assign(step, { path: m.slice(1, 5).map(Number), seconds: Number(m[5]) });
        } else if (op === 'watch' || (op === 'expect' && !/\swithin\s+[\d.]+$/.test(rest))) { // `watch X within N` watches for the next N seconds only
            const m = need(/^(.*?)(?:\s+within\s+([\d.]+))?$/.exec(rest), line, `${op} CONDITION`);
            Object.assign(step, { expr: compileExpr(need(m[1], line, `${op} CONDITION`)), limit: m[2] ? Number(m[2]) : null });
        }
        else if (op === 'until' || op === 'expect') { // `expect X within N` waits for it, as `until` does
            step.op = 'until';
            const m = need(/^(.*?)(?:\s+within\s+([\d.]+))?$/.exec(rest), line, 'until CONDITION [within SECONDS]');
            Object.assign(step, { expr: compileExpr(m[1]), seconds: Number(m[2] ?? 10) });
        } else if (op === 'show') step.exprs = need(rest, line, 'show VALUE, VALUE').split(/,(?![^\[\(]*[\]\)])/).map((e) => compileExpr(e.trim()));
        else if (op === 'set') {
            const m = need(/^(?:\$("(?:[^"\\]|\\.)*"|[^\s=]+)|@("(?:[^"\\]|\\.)*"|[^\s=\[]+)\[(\d+)\])\s*=\s*(.*)$/.exec(rest), line, 'set $name = value | set @list[3] = value');
            Object.assign(step, { name: bare(m[1] ?? m[2]), index: m[3] ? Number(m[3]) : null, value: bare(m[4]) });
        } else if (op === 'shot') {
            const on = /^on\s+([$@"].*)$/.exec(rest); // a picture at each change of it
            if (on) step.on = compileExpr(on[1]);
            step.label = rest || `line ${line}`;
        }
        else if (op !== 'restart') throw new Error(`test line ${line}: unknown step '${op}' (wait press hold down up click rclick mclick wheel move drag until expect watch show keys set shot check restart scene seed needs vary)`);
        run.steps.push(step);
    }
    for (const run of runs) delete run.lines;
    if (!runs.some((r) => r.steps.length)) throw new Error('the test script has no steps');
    return runs;
}

export async function readScript(file, input = process.stdin, patience = 2000, missing = null) {
    if (file !== '-') {
        if (!fs.existsSync(file)) throw new Error(`--test: no file ${path.resolve(file)} (use --test - to pipe the steps in)`);
        return fs.readFileSync(file, 'utf8');
    }
    // a forgotten heredoc leaves stdin open for ever: give up when nothing arrives
    const none = () => new Error(missing ?? '--test -: nothing on stdin. pipe the steps in (--test - <<\'T\' … T) or name a file');
    if (input.isTTY) throw none();
    return new Promise((ok, no) => {
        const parts = [];
        const timer = setTimeout(() => { input.destroy?.(); no(none()); }, patience);
        input.on('data', (d) => { parts.push(Buffer.from(d)); timer.refresh(); });
        input.on('end', () => { clearTimeout(timer); ok(Buffer.concat(parts).toString('utf8')); });
        input.on('error', (e) => { clearTimeout(timer); no(e); });
    });
}

/** an engine whose every call answers within the run's time budget, so a work that never yields cannot hang the test */
function bounded(engine, seconds) {
    const end = Date.now() + seconds * 1000;
    const out = Object.create(engine);
    for (const name of ['call', 'advance', 'key', 'mouse', 'shot', 'resume']) {
        out[name] = (...args) => {
            let timer;
            const late = new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error(`too slow or frozen: no answer within ${seconds}s (a loop that never yields, or a work too heavy for this engine; --wall N raises the limit)`), { frozen: true })), Math.max(500, end - Date.now())); });
            return Promise.race([engine[name](...args), late]).finally(() => clearTimeout(timer));
        };
    }
    out.close = () => engine.close();
    return out;
}

/**
 * Runs the scripts. `open()` gives a fresh engine (the surface of openEngine / openRunner); `dom(code)` names a key.
 * Returns { lines, shots, failed, checks }.
 */
/** seconds of play a run's steps add up to (a real-time replay takes that long) */
export const scriptSeconds = (run) => run.steps.reduce((t, s) => t + (s.seconds ?? 0) + (s.op === 'press' ? 0.15 : 0.1), 0);

// (`cx`: where a text's middle really is, see play.js)
const mid = (o) => o.cx ?? o.x;
// a textbox is taller than its letters: the padding above and below may pass the edge
const pad = (o) => (o.text !== undefined ? Math.min(6, (o.h ?? 0) * 0.15) : 0);
const overlap = (a, b) => Math.max(0, Math.min(mid(a) + a.w / 2, mid(b) + b.w / 2) - Math.max(mid(a) - a.w / 2, mid(b) - b.w / 2)) * Math.max(0, Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2));

/** what a reader of the screen would trip on. Only warnings: an overlap can be meant */
export function screenProblems(state) {
    const texts = state.objects.filter((o) => o.text !== undefined && o.visible && String(o.text).trim() && o.w > 0 && o.h > 0);
    const out = [];
    for (const t of texts) if (Math.abs(mid(t)) + t.w / 2 > 242 || Math.abs(t.y) + t.h / 2 - pad(t) > 136) out.push(`text "${t.name}" (${short(t.text)}) runs off the stage`);
    for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
        const [a, b] = [texts[i], texts[j]];
        // the same words a pixel or two apart are a drop shadow
        if (a.text === b.text && Math.abs(a.x - b.x) <= 4 && Math.abs(a.y - b.y) <= 4) continue;
        if (overlap(a, b) > 0.25 * Math.min(a.w * a.h, b.w * b.h)) out.push(`texts "${a.name}" (${short(a.text)}) and "${b.name}" (${short(b.text)}) overlap`);
    }
    return out;
}

/** failures of the combinations of one `vary` run, told once: how many, what they share, a few in full */
function summary(fails) {
    const [first] = fails;
    const shared = Object.entries(first.run.combo).filter(([k, v]) => fails.every((f) => f.run.combo[k] === v));
    const head = `FAIL ${first.run.group}: ${fails.length} of ${first.run.of} combinations fail${shared.length && fails.length > 1 ? ` (all with ${shared.map(([k, v]) => `${k}=${v}`).join(', ')})` : ''}`;
    return [head, ...fails.slice(0, 3).map((f) => `  [${Object.entries(f.run.combo).map(([k, v]) => `${k}=${v}`).join(', ')}] ${f.message}`), ...(fails.length > 3 ? [`  … ${fails.length - 3} more`] : [])];
}

export async function runScript(runs, open, dom, { wall = 60, pictures = true, needs, contrast, centre, stop } = {}) {
    const lines = [];
    const varied = new Map(); // vary group -> [{ run, line, message }] (first failure of each combination)
    const warned = new Set();
    const shots = [];
    let failed = 0;
    let checks = 0;
    let sheet = null;
    for (const run of runs) {
        if (stop?.now) break;
        const engine = bounded(await open(run), wall);
        if (stop) stop.engine = engine;
        if (stop?.now) { await engine.close(); break; }
        let frozen = false;
        let stopped = false;
        if (engine.unchecked && run === runs[0]) lines.push(`warning: ${engine.unchecked}`);
        const fail = (line, message) => {
            if (!run.group) { failed++; lines.push(`FAIL ${run.name}${line ? ` line ${line}` : ''}: ${message}`); return; }
            const list = varied.get(run.group) ?? varied.set(run.group, []).get(run.group);
            if (list.some((f) => f.run === run)) return;
            failed++;
            list.push({ run, line, message: `${line ? `line ${line}: ` : ''}${message}` });
        };
        const problem = (step, message) => fail(step.line, message);
        const warn = (line, found) => { for (const w of found) { const key = w.replace(/ \("(?:[^"\\]|\\.)*"?…?\)/g, ''); if (!warned.has(key)) { warned.add(key); lines.push(`warn ${run.name} line ${line}: ${w}`); } } };
        // without a `check` step too: texts on top of each other (not off the stage: a text may be sliding in)
        const glance = (line, state) => warn(line, screenProblems(state).filter((w) => w.endsWith('overlap')));
        const later = []; // colour checks: judged when the run is over, so the page's clock does not have to move for them
        const screen = async (step) => {
            const state = await read();
            warn(step.line, screenProblems(state));
            const job = await contrast?.take(engine, state);
            if (job) later.push([step.line, job]);
        };
        const watches = [];
        const read = async () => {
            const state = await engine.call('state', null, true);
            if (centre) for (const o of state.objects) if (o.text !== undefined && o.w > 0) o.cx = centre(o);
            return state;
        };
        const snaps = []; // `shot on`: at each change, and once more when it has settled
        const picture = async (label) => {
            if (pictures) shots.push([`${run.name}: ${label}`, `data:image/png;base64,${(await engine.shot()).toString('base64')}`]);
        };
        const look = async () => {
            if (!watches.length && !snaps.length) return;
            const state = await read();
            glance(watches[0]?.line ?? snaps[0].line, state);
            for (const s of snaps) {
                const now = short(evaluate(s.on, state));
                if (now !== s.seen) {
                    s.seen = now;
                    if (s.taken++ < 12) { await picture(`${s.on.text}=${now}`); s.due.push([clock + 0.4, `${s.on.text}=${now} +0.4s`]); }
                }
                while (s.due.length && clock >= s.due[0][0] - 1e-9) { const [, label] = s.due.shift(); await screen(s); await picture(label); }
            }
            for (const w of watches) {
                if (w.broken || clock > w.end + 1e-9 || evaluate(w.expr, state)) continue;
                w.broken = true;
                problem(w, `watch ${w.expr.text} broke at t=${Math.round(clock * 100) / 100}s: ${values(w.expr, state)}`);
            }
        };
        let clock = 0;
        const pass = async (seconds) => {
            if (!watches.length && !snaps.length) { clock += seconds; return engine.advance(seconds); }
            for (let left = seconds; left > 1e-9; left -= STEP) {
                const slice = Math.min(STEP, left);
                await engine.advance(slice);
                clock += slice;
                await look();
            }
        };
        let pointer = [0, 0];
        const keys = async (type, codes) => {
            for (const code of codes) {
                if (typeof code === 'string') await engine.mouse(type, ...pointer, code);
                else await engine.key(type, code, dom(code));
            }
        };
        try {
            await engine.call('start');
            await contrast?.watch?.(engine);
            // a script that begins with keys or a wait counts from 0, as `play --keys` and `--reach` do. Anything else
            // (set, expect, click "obj"..) gets one tick first: the start-up code must not undo a `set` or move the target
            // keys after `set` lines only: what is down at time 0 goes down now, as `play --set --keys` does
            const input = run.steps.find((s) => s.op !== 'set');
            let early = 0;
            if (!['press', 'hold', 'down', 'up', 'wait', 'keys'].includes(run.steps[0]?.op)) {
                if (input?.op === 'keys') {
                    for (const e of input.events.filter((x) => x.at === 0)) await keys(e.type, e.codes);
                    early = 1 / 60;
                }
                await pass(1 / 60);
            }
            for (const step of run.steps) {
                if (stop?.now) break;
                try {
                    if (step.op === 'wait') await pass(step.seconds);
                    else if (step.op === 'needs') {
                        if (!needs) continue;
                        checks++;
                        const wrong = await needs(step, run);
                        if (wrong) problem(step, wrong);
                    }
                    else if (step.op === 'press') { await keys('down', step.codes); await pass(0.1); await keys('up', step.codes); await pass(0.05); }
                    else if (step.op === 'hold') { await keys('down', step.codes); await pass(step.seconds); await keys('up', step.codes); }
                    else if (step.op === 'down' || step.op === 'up') await keys(step.op, step.codes);
                    else if (step.op === 'keys') {
                        const skip = step === input && early;
                        let at = skip || 0;
                        for (const e of step.events) { if (skip && e.at === 0) continue; if (e.at > at) { await pass(e.at - at); at = e.at; } await keys(e.type, e.codes); }
                        if (step.seconds > at) await pass(step.seconds - at);
                    }
                    else if (step.op === 'move') { pointer = step.at; await engine.mouse('move', ...step.at); }
                    else if (step.op === 'wheel') { await engine.mouse('wheel', 0, step.notches); await pass(0.1); }
                    else if (step.op === 'click' || step.op === 'rclick' || step.op === 'mclick') {
                        const button = { click: 'left', rclick: 'right', mclick: 'middle' }[step.op];
                        let at = step.at;
                        if (!at) {
                            const [, , O] = reader(await read());
                            at = [O(step.target).x, O(step.target).y];
                        }
                        pointer = at;
                        await engine.mouse('move', ...at);
                        await engine.mouse('down', ...at, button);
                        await pass(0.1);
                        await engine.mouse('up', ...at, button);
                        await pass(0.05 + (step.after ?? 0));
                    } else if (step.op === 'drag') {
                        const [x1, y1, x2, y2] = step.path;
                        const n = Math.max(1, Math.round(step.seconds * 20));
                        await engine.mouse('move', x1, y1);
                        await engine.mouse('down', x1, y1);
                        for (let i = 1; i <= n; i++) { await pass(step.seconds / n); await engine.mouse('move', x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n); }
                        await engine.mouse('up', x2, y2);
                    } else if (step.op === 'expect') {
                        checks++;
                        const state = await read();
                        if (!evaluate(step.expr, state)) problem(step, `expect ${step.expr.text} — ${values(step.expr, state)} (at ${clock.toFixed(2)}s of this run)`);
                    } else if (step.op === 'until') {
                        checks++;
                        let state = await read();
                        for (let spent = 0; !evaluate(step.expr, state) && !(engine.errors.length && !state.running); spent += STEP) {
                            if (spent >= step.seconds) { problem(step, `not within ${step.seconds}s: ${step.expr.text} — ${values(step.expr, state)}`); break; }
                            await pass(STEP);
                            state = await read();
                        }
                    } else if (step.op === 'watch') watches.push({ ...step, end: step.limit ? clock + step.limit : Infinity });
                    else if (step.op === 'show') {
                        const state = await read();
                        lines.push(`${run.name} line ${step.line}: ${step.exprs.map((e) => `${e.text}=${short(evaluate(e, state))}`).join('  ')}`);
                    } else if (step.op === 'set') {
                        if (step.index !== null) {
                            const list = (await read()).vars[step.name];
                            if (!Array.isArray(list) || step.index < 1 || step.index > list.length) throw new Error(Array.isArray(list) ? `set @${step.name}[${step.index}]: "${step.name}" has ${list.length} items` : `no list "${step.name}"`);
                        }
                        await engine.call('set', step.name, step.value, step.index);
                    }
                    else if (step.op === 'restart') { await engine.call('stop'); await engine.call('start'); await pass(1 / 60); } // one tick: the start values are still there to check
                    else if (step.op === 'check') await screen(step);
                    else if (step.op === 'shot' && step.on) snaps.push({ ...step, seen: short(evaluate(step.on, await read())), taken: 0, due: [] });
                    else if (step.op === 'shot') {
                        await screen(step);
                        if (pictures) shots.push([`${run.name}: ${step.label}`, `data:image/png;base64,${(await engine.shot()).toString('base64')}`]);
                    }
                    if (step.op !== 'shot' && step.op !== 'check') glance(step.line, await read());
                    const seen = await contrast?.seen?.(engine);
                    if (seen?.length) warn(step.line, seen);
                    if (engine.errors.length && !(await read()).running) {
                        problem(step, `the project stopped here: ${[...new Set(engine.errors)].slice(0, 3).join(' / ')}`);
                        stopped = true;
                        break;
                    }
                } catch (e) {
                    problem(step, e.message);
                    frozen = !!e.frozen;
                    break;
                }
            }
            if (!frozen) for (const s of snaps) for (const [, label] of s.due.splice(0)) await picture(label);
            const state = frozen ? null : await read();
            if (!frozen && later.length) {
                await engine.resume();
                for (const [line, job] of later) warn(line, await contrast.judge(engine, job));
            }
            if (engine.errors.length && !stopped) fail(null, `run errors: ${[...new Set(engine.errors)].slice(0, 3).join(' / ')}`);
            else if (state && !state.running && !stopped) lines.push(`${run.name}: note, the project had stopped by the end`);
            // every picture of every run on one sheet, drawn by the last page
            if (!frozen && shots.length && run === runs.at(-1)) {
                await engine.resume();
                sheet = await engine.call('sheet', shots, null);
            }
        } finally {
            await engine.close();
        }
    }
    for (const fails of varied.values()) lines.push(...summary(fails));
    return { lines, sheet, failed, checks, fails: [...varied.values()].flat() };
}
