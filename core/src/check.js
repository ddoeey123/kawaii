// Lint: engine traps that break works, and habits that make a work unpleasant to read.
import { SCROLL_SIGNAL, ACCEL_ONLY, INPUT_NAMES } from './special.js';
import { shape } from './compile.js';
import { REGISTRY, isBooleanBlock } from './syntax.js';

const LOOPS = new Set(['repeat_inf', 'repeat_basic', 'repeat_while_true']);
const WAITS = new Set(['wait_second', 'wait_until_true', 'message_cast_wait', 'ask_and_wait', 'sound_something_wait_with_block']);
const MOTION = new Set(['move_x', 'move_y', 'move_direction', 'rotate_relative', 'change_scale_size', 'add_effect_amount', 'change_effect_amount']);
const INITIAL = {
    set_variable: "work.kw 'var NAME = VALUE' initial value",
    change_object_index: 'object order (top runs first)',
    locate_xy: "'at x y' property", locate_x: "'at x y' property", locate_y: "'at x y' property",
    set_scale_size: "'size n' property", rotate_absolute: "'rotation n' property", direction_absolute: "'direction n' property",
    change_to_some_shape: "'shape NAME' property", hide: "'hidden' property",
};
const LIST_MAX = 5000;
const LITERAL = new Set(['number', 'text', 'angle', 'True', 'False', 'color', 'get_pictures']);

/** the loop-skip recipe: wait until (not skip). The older form is a Talebot_Move holding two skips (imported works) */
const isNodelay = (b) => (b.type === 'wait_until_true' && b.params?.[0]?.type === 'boolean_not' && b.params[0].params?.some((x) => x?.type === 'continue_repeat'))
    || (b.type === 'Talebot_Move' && b.params?.[0]?.type === 'continue_repeat');

const isConstant = (b) => (b.params ?? []).every((p) => p === null || typeof p !== 'object' || LITERAL.has(p.type));

function walk(blocks, visit, parents = []) {
    for (const [i, b] of blocks.entries()) {
        visit(b, { parents, siblings: blocks, index: i });
        for (const p of b.params ?? []) if (p && typeof p === 'object' && p.type) walk([p], visit, [...parents, b]);
        for (const body of b.statements ?? []) if (body) walk(body, visit, [...parents, b]);
    }
}

const count = (blocks) => {
    let n = 0;
    walk(blocks, (b) => (n += LITERAL.has(b.type) ? 0 : 1));
    return n;
};

export function check(built) {
    const { work, compiled, project, positions, functions, returns } = built;
    const out = [];
    const add = (level, rule, block, message) => {
        const at = block ? positions.get(block) : null;
        out.push({ level, rule, where: at ? `${at.file}:${at.line}` : 'work.kw', message });
    };
    const firstScene = work.scenes[0];
    const names = new Map(project.variables.map((v) => [v.id, v.name]));
    const isPartSetting = (b) => b.type === 'set_variable' && /^(ray|m3)_/.test(names.get(b.params[0]) ?? '');
    const used = { vars: new Set(), signalsSent: new Set(), signalsHeard: new Set(), functions: new Set() };
    const sequences = new Map();
    let timerRead = null;
    let timerStarted = false;
    const accelOnly = project.variables.filter((v) => ACCEL_ONLY.test(v.name)).map((v) => v.name);
    if (accelOnly.length) add('warn', 'accel-only', null, `${accelOnly.slice(0, 4).join(', ')}: only the Cojam accelerator gives these (not tessvm)`);
    const whiteBoxes = compiled.filter((c) => c.source.bgDefault).map((c) => c.source.name);
    // controllers and pens need no look: it matters only when something has to be seen, touched or clicked
    const NEEDS_LOOK = /"(reach_something|when_object_click|when_object_click_canceled|create_clone|show|dialog|dialog_time)"/;
    const noLook = compiled.filter((c) => c.source.noLook && NEEDS_LOOK.test(JSON.stringify(c.threads))).map((c) => c.source.name);
    // draw order is the order written: what comes after a full-stage backdrop is behind it, so never seen
    for (const scene of project.scenes) {
        const inScene = project.objects.map((o, i) => ({ o, c: compiled[i] })).filter(({ o }) => o.scene === scene.id);
        // only a plain `box` is surely opaque, and a layer block anywhere may reorder
        if (inScene.some(({ c }) => JSON.stringify(c.threads).includes('"change_object_index"'))) continue;
        for (const { o, c } of inScene) if (o.objectType === 'sprite' && c.source.props.some((p) => p.key === 'text')) add('warn', 'sprite-text', null, `"${o.name}": \`text\` on a box or picture does nothing. write a \`textbox\` for the words (\`bg #color\` gives it a background)`);
        // only the top object gets `on object click`: what lies over it swallows the click
        const clicked = (c) => c.threads.some((t) => t[0]?.type === 'when_object_click');
        const reach = (e) => [(e.width * Math.abs(e.scaleX)) / 2, (e.height * Math.abs(e.scaleY)) / 2];
        inScene.forEach(({ o, c }, i) => {
            if (!clicked(c)) return;
            const [w, h] = reach(o.entity);
            const over = inScene.slice(0, i).filter((x) => x.o.entity.visible && !clicked(x.c) && Math.abs(x.o.entity.x - o.entity.x) < w && Math.abs(x.o.entity.y - o.entity.y) < h).map((x) => x.o.name);
            if (over.length) add('warn', 'covered-click', null, `"${o.name}" has \`on object click\`, but ${over.slice(0, 4).map((n) => `"${n}"`).join(', ')} ${over.length > 1 ? 'lie' : 'lies'} on top of it and take${over.length > 1 ? '' : 's'} those clicks. for a click anywhere on the stage use \`on click\`; for a button give the thing on top the same code`);
        });
        // a shape that stays exactly behind a fixed opaque one can never be seen (a highlight declared after its base)
        const drawn = (c) => {
            const looks = c.source.props.filter((p) => p.key === 'box' || p.key === 'circle');
            return looks.length && !c.source.props.some((p) => p.key === 'picture' || p.key === 'paint') ? looks : null;
        };
        const MOVES = /"(locate[a-z_]*|move_[a-z_]+|direction_[a-z_]+|rotate_[a-z_]+|set_scale_[a-z]+|change_scale_[a-z]+|reset_scale_size|stretch_scale_size|change_to_[a-z_]+|create_clone|bounce_wall)"/;
        inScene.forEach(({ o, c }, i) => {
            const code = JSON.stringify(c.threads);
            // one that moves, draws or may do so inside a def, and one that is never to be seen, are left alone
            if (o.objectType !== 'sprite' || drawn(c)?.length !== 1 || MOVES.test(code) || /"(func_|start_drawing|start_fill|brush_stamp)/.test(code) || (!o.entity.visible && !code.includes('"show"'))) return;
            const [w, h] = reach(o.entity);
            const round = drawn(c)[0].key === 'circle';
            const over = inScene.slice(0, i).find((x) => {
                if (x.o.objectType !== 'sprite' || x.c.threads.length || !x.o.entity.visible || drawn(x.c)?.length !== 1) return false;
                const [fw, fh] = reach(x.o.entity);
                const dx = Math.abs(x.o.entity.x - o.entity.x);
                const dy = Math.abs(x.o.entity.y - o.entity.y);
                if (drawn(x.c)[0].key === 'box') return dx + w <= fw + 0.5 && dy + h <= fh + 0.5;
                return (round ? Math.hypot(dx, dy) + w : Math.hypot(dx + w, dy + h)) <= fw + 0.5;
            });
            if (over) add('warn', 'never-seen', null, `"${o.name}" can never be seen: "${over.o.name}" lies wholly over it and has no code. declare "${o.name}" before "${over.o.name}" (earlier = in front)`);
        });
        const at = inScene.findIndex(({ o, c }) => c.source.props.some((p) => p.key === 'box') && !c.source.props.some((p) => p.key === 'picture' || p.key === 'paint') && o.entity.visible && Math.abs(o.entity.x) < 2 && Math.abs(o.entity.y) < 2
            && o.entity.width * o.entity.scaleX >= 479 && o.entity.height * o.entity.scaleY >= 269 && !/"(hide|change_effect_amount|add_effect_amount)"/.test(JSON.stringify(c.threads)));
        const behind = at < 0 ? [] : inScene.slice(at + 1).filter(({ o, c }) => o.entity.visible || /"(start_fill|start_drawing)"/.test(JSON.stringify(c.threads))).map(({ o }) => o.name);
        if (behind.length) add('warn', 'behind', null, `${behind.slice(0, 5).join(', ')}: written after "${inScene[at].o.name}", which covers the stage, so drawn behind it (earlier = in front). move "${inScene[at].o.name}" to the end`);
    }
    if (noLook.length) add('warn', 'no-look', null, `${noLook.slice(0, 4).join(', ')}: no picture/box/circle, so it is invisible (fine for code-only or pen objects; otherwise add a look)`);
    if (whiteBoxes.length) add('warn', 'textbox-bg', null, `text boxes without \`bg\` get an opaque white background that covers what is behind them (${whiteBoxes.slice(0, 4).join(', ')}${whiteBoxes.length > 4 ? ', ...' : ''}). add \`bg transparent\` unless the white box is wanted`);

    for (const name of work.unlisted ?? []) add('warn', 'scene-line', null, `scene "${name}" is only named after @, with no \`scene "${name}"\` line: check the spelling`);
    for (const name of work.scenes.length > 1 ? work.scenes : []) {
        if (!compiled.some((c) => (c.source.scene ?? firstScene) === name)) add('error', 'empty-scene', null, `scene "${name}" has no object. write its objects under the \`scene "${name}"\` line (a line after the first object starts a section; scene lines at the top only declare), or mark them \`object "n" @"${name}"\``);
    }

    const atStart = new Map(); // property -> the blocks that set it right at start
    const scripts = [
        ...compiled.map((c) => ({ owner: c.source, threads: c.threads })),
        ...[...functions.values()].map((f) => ({ owner: null, fn: f.id, threads: [[f.create]] })),
    ];
    // Entry's true/false is no number: - * / // % ** give 0 or nothing, and it never equals a number or a text
    const byId_ = new Map([...functions.values()].map((f) => [f.id, f]));
    const isBool = (b, seen = new Set()) => {
        if (!b?.type) return false;
        if (isBooleanBlock(b.type)) return true;
        const f = b.type.startsWith('func_') ? byId_.get(b.type.slice(5)) : null;
        return !!f && !seen.has(f.id) && f.create.type === 'function_create_value' && isBool(f.create.params[3], seen.add(f.id));
    };
    const misusesBool = (b) => {
        const p = b.params ?? [];
        if (b.type === 'calc_basic') return p[1] !== 'PLUS' && (isBool(p[0]) || isBool(p[2]));
        if (b.type === 'quotient_and_mod' || (b.type === 'calc_operation' && p.includes('square'))) return p.some((x) => isBool(x));
        if (b.type !== 'boolean_basic_operator' || !['EQUAL', 'NOT_EQUAL'].includes(p[1])) return false;
        const literal = (x) => x?.type === 'number' || x?.type === 'text';
        return (isBool(p[0]) && literal(p[2])) || (isBool(p[2]) && literal(p[0]));
    };
    // a def is shared by all scenes, so its `touch` names one object: called where that object is not, Entry never
    // touches it but tessvm and the accelerator may
    const inside = new Map([...functions.values()].map((f) => {
        const found = { touches: [], calls: [] };
        walk([f.create], (b) => {
            if (b.type === 'reach_something') found.touches.push(b);
            if (b.type.startsWith('func_')) found.calls.push(b.type.slice(5));
        });
        return [f.id, found];
    }));
    const sceneId = new Map(project.scenes.map((s) => [s.name, s.id]));
    const byId = new Map(project.objects.map((o) => [o.id, o]));
    const told = new Set();
    for (const c of compiled) {
        const here = sceneId.get(c.source.scene ?? firstScene);
        const seen = new Set();
        const queue = [];
        for (const thread of c.threads) walk(thread, (b) => { if (b.type.startsWith('func_')) queue.push(b.type.slice(5)); });
        while (queue.length) {
            const id = queue.pop();
            if (seen.has(id) || !inside.has(id)) continue;
            seen.add(id);
            queue.push(...inside.get(id).calls);
            for (const b of inside.get(id).touches) {
                const target = byId.get(b.params.find((p) => byId.has(p)));
                if (!target || project.objects.some((o) => o.name === target.name && o.scene === here) || told.has(`${b.id}|${here}`)) continue;
                told.add(`${b.id}|${here}`);
                add('warn', 'scene-touch', b, `"${c.source.name}" in scene "${c.source.scene ?? firstScene}" calls a def that touches "${target.name}", which is not in that scene: Entry never touches it, tessvm and the accelerator may. put that \`touch\` in the object's own code`);
            }
        }
    }
    // fast-runtime input: warn when the work's own code, or a function it calls, touches it (a part may only offer it)
    const vmIds = new Set(project.variables.filter((v) => INPUT_NAMES.includes(v.name)).map((v) => v.id));
    const vmFunctions = new Set();
    let usesVm = (project.messages ?? []).some((m) => m.name === SCROLL_SIGNAL);
    for (const { owner, fn, threads } of scripts) {
        const textBox = owner?.kind === 'textBox';
        let makesClones = null;
        let deletesClones = false;
        for (const thread of threads) {
            const hat = thread[0]?.type;
            const inFirstScene = owner && (owner.scene ?? firstScene) === firstScene;
            if (hat === 'when_scene_start' && inFirstScene && work.scenes.length === 1) {
                add('error', 'scene-start', thread[0], "'on scene' does not run in the first scene. use 'on run'");
            }
            // with more scenes it does run there, but only on coming back: a game loop written so never starts
            if (hat === 'when_scene_start' && inFirstScene && work.scenes.length > 1 && owner.copy === null && thread.some((b) => LOOPS.has(b.type))
                && !threads.some((t) => t[0]?.type === 'when_run_button_click')) {
                add('warn', 'scene-start', thread[0], `'on scene' of "${owner.name}" does not run when the project starts, only on coming back to the first scene. use 'on run'`);
            }
            if (hat === 'when_run_button_click' && owner && inFirstScene && returns && thread.some((b) => b.type === 'repeat_inf') && !threads.some((t) => t[0]?.type === 'when_scene_start')) {
                add('warn', 'resume-scene', thread[0], `"${owner.name}": this \`on run\` does not run again when the work comes back to scene "${firstScene}" (Entry stops its loop on leaving). keep the set-up under \`on run\` and give the loop its own \`on scene\` as well`);
            }
            if (hat === 'when_run_button_click' && owner && !inFirstScene && owner.copy === null) add('warn', 'run-scene', thread[0], `'on run' of "${owner.name}" never runs: only the first scene gets it. use 'on scene' (objects of the first scene keep 'on run')`);
            // (a shared object's `on run` starts every scene it is in: resetting there is needed)
            if (hat === 'when_run_button_click' && (owner?.copy ?? null) === null) {
                const loopAt = thread.findIndex((b) => LOOPS.has(b.type));
                const early = thread.slice(1, loopAt < 0 ? thread.length : loopAt);
                const draws = early.some((b) => b.type === 'start_fill' || b.type === 'start_drawing');
                for (const b of thread.slice(1)) {
                    // once the pen is down, moves are drawing, not a start position
                    if (LOOPS.has(b.type) || (WAITS.has(b.type) && !isNodelay(b)) || b.statements?.length || b.type === 'start_drawing' || b.type === 'start_fill') break;
                    // a renderer part's settings live in its file: setting them here is how a work configures it
                    if (INITIAL[b.type] && isConstant(b) && !isPartSetting(b) && !positions.get(b)?.synthetic && !thread.some((t) => positions.get(t)?.synthetic) && !(draws && /^locate/.test(b.type))) (atStart.get(INITIAL[b.type]) ?? atStart.set(INITIAL[b.type], []).get(INITIAL[b.type])).push(b);
                }
            }
            walk(thread, (b, { parents, siblings, index }) => {
                const t = b.type;
                if (misusesBool(b)) add('error', 'true-false', b, 'true/false used as a number: in Entry only `+` and `< > <= >=` read it as 1/0 (`- * / // % **` give 0 or nothing, `== 1` or `== 0` is never true). write `if cond` / `if not cond` on the comparison itself, `&f() + 0` for a def that returns one, or `(cond) + 0`');
                if (t === 'get_project_timer_value') timerRead ??= b;
                if (t === 'choose_project_timer_action' && b.params.includes('START')) timerStarted = true;
                for (const p of b.params ?? []) if (typeof p === 'string') used.vars.add(p);
                if (t === 'message_cast' || t === 'message_cast_wait') used.signalsSent.add(b.params[0]);
                if (t === 'when_message_cast') used.signalsHeard.add(b.params[1]);
                if (t.startsWith('func_')) used.functions.add(t.slice(5));
                if (b.params?.some((p) => vmIds.has(p))) {
                    if (owner) usesVm = true;
                    else vmFunctions.add(fn);
                }
                // a fixed set of clones that stays on screen is fine; warn only where they can pile up
                if (t === 'create_clone' && b.params[0] === 'self') {
                    const repeats = parents.some((p) => p.type === 'repeat_inf' || p.type === 'repeat_while_true');
                    if (repeats || !['when_run_button_click', 'when_scene_start'].includes(hat)) makesClones ??= b;
                }
                if (t === 'delete_clone' || t === 'remove_all_clones') deletesClones = true;
                if (textBox && /effect/.test(t)) add('error', 'textbox-effect', b, 'effect block in a text box: it has no effect layer, the runtime error stops and resets the whole project (help textbox)');
                if (t === 'wait_second' && siblings[index + 1]?.type === 'wait_second') add('warn', 'double-wait', b, 'consecutive waits. merge into one');
                if (t === 'number' || t === 'text') {
                    // advice, not a rule: 3 places unless the user wants more; below 1 small factors (0.0001) are meant
                    const places = /^-?\d+\.(\d+)$/.exec(String(b.params[0]))?.[1].length ?? 0;
                    const big = Math.abs(Number(b.params[0])) >= 1;
                    if (places >= (big ? 4 : 5)) add('warn', 'long-decimal', b, `long decimal ${b.params[0]}. ${big ? `write ${Math.round(b.params[0] * 1000) / 1000}` : 'shorten it or write it as a calculation (1 / 1080)'} (keep it if the user asked for this precision)`);
                }
                if (t === 'change_to_some_shape' && b.params[0]?.type === 'text') add('warn', 'shape-name', b, 'shape name given as text. a quoted name alone becomes a shape block');
                if (t === 'wait_second' && Number(b.params[0]?.params?.[0]) < 0.1) {
                    const loop = [...parents].reverse().find((p) => LOOPS.has(p.type));
                    if (loop && loop.statements[0].some((s) => MOTION.has(s.type))) add('warn', 'motion-wait', b, 'a loop already takes 1/60s per turn. short waits in a moving loop look choppy');
                }
                if (isNodelay(b)) {
                    const loop = [...parents].reverse().find((p) => LOOPS.has(p.type));
                    if (!loop) add('error', 'nodelay', b, 'nodelay goes only on the last line of a loop block');
                    else {
                        let breaks = false;
                        walk(loop.statements[0], (s) => (breaks ||= s.type === 'stop_repeat'));
                        if (loop.type === 'repeat_inf' && !breaks) add('error', 'nodelay', b, 'nodelay in an endless loop freezes the work: delete this line (a forever loop already runs once per frame), or use a counted loop');
                        if (loop.statements[0].at(-1) !== b) add('warn', 'nodelay', b, 'put nodelay on the last line of the loop');
                    }
                }
                if ((t === '_if' || t === 'if_else') && siblings.length) {
                    const key = (s) => (s?.type === '_if' && s.params[0]?.type === 'boolean_basic_operator' && s.params[0].params[1] === 'EQUAL' ? shape(s.params[0].params[0]) : null);
                    const mine = key(b);
                    if (mine && key(siblings[index - 1]) !== mine) {
                        let n = 1;
                        while (key(siblings[index + n]) === mine) n++;
                        if (n >= 6) add('warn', 'if-ladder', b, `${n} if-blocks in a row compare the same value. use a list lookup or math`);
                    }
                }
            });
            // repeated runs of blocks that should be one function
            const lists = [thread.slice(1)];
            walk(thread, (b) => lists.push(...(b.statements ?? []).filter(Boolean)));
            for (const list of lists) {
                for (let size = 3; size <= 6; size++) {
                    for (let i = 0; i + size <= list.length; i++) {
                        const run = list.slice(i, i + size);
                        if (count(run) < 6 || run.some((b) => positions.get(b)?.synthetic)) continue;
                        const key = shape(run);
                        sequences.set(key, [...(sequences.get(key) ?? []), run[0]]);
                    }
                }
            }
        }
        if (owner && makesClones && !deletesClones) add('warn', 'clone-leak', makesClones, `'${owner.name}' makes clones but has no code to delete them`);
    }

    if (timerRead && !timerStarted) add('error', 'timer', timerRead, '`timer` stays 0: it is stopped until `timer_do(START)` (add it where the work starts; `timer_box(HIDE)` hides its monitor)');

    const repeated = [...sequences.values()].filter((list) => list.length >= 2);
    const reported = new Set();
    const sharedIds = project.objects.filter((o) => project.objects.some((x) => x.name === o.name && x.scene !== o.scene)).map((o) => o.id);
    for (const all of repeated.sort((a, b) => b.length - a.length)) {
        // copies of one object in several scenes are the same source lines, not repeated writing
        const list = [...new Map(all.map((b) => [`${positions.get(b)?.file}:${positions.get(b)?.line}`, b])).values()];
        if (list.length < 2) continue;
        const place = positions.get(list[0]);
        // code that names an object of several scenes cannot go into a def (every scene's code is the same function)
        const text = JSON.stringify(list[0]);
        const named = sharedIds.some((id) => text.includes(`"${id}"`));
        const spot = `${place?.file}:${Math.floor((place?.line ?? 0) / 8)}`;
        if (reported.has(spot) || reported.size >= 3 || /^lib[\\/]/.test(place?.file ?? '')) continue;
        reported.add(spot);
        const again = list.slice(1, 3).map((b) => `${positions.get(b)?.file}:${positions.get(b)?.line}`).join(', ');
        add('warn', 'repeat', list[0], named ? `same block run appears ${list.length} times (${again}). write that object once: several places are several \`at\` lines, a later scene only needs its \`at\` lines` : `same block run appears ${list.length} times (${again}). group it in a def function${work.scenes.length > 1 ? ' (an object that is the same in several scenes: write it once, `object "n" @"A" "B"`)' : ''}`);
    }

    for (const v of project.variables) {
        if (['variable', 'slide', 'list'].includes(v.variableType) && !used.vars.has(v.id) && !v.visible && !/^AI_/.test(v.name)) {
            add('warn', 'unused', null, `unused ${v.variableType === 'list' ? 'list' : 'variable'}: ${v.name}`);
        }
    }
    if (usesVm || [...vmFunctions].some((id) => used.functions.has(id))) add('warn', 'vm-only', null, `uses input Entry does not have (right click, wheel, mouse lock, cursor, clipboard...): it works on tessvm and the Cojam accelerator; on plain Entry only after the maker adds tessapi with the tessvm extension. tell the user`);
    for (const m of project.messages) {
        // the runner itself raises the wheel signal
        if (m.name !== SCROLL_SIGNAL && used.signalsSent.has(m.id) !== used.signalsHeard.has(m.id)) {
            add('warn', 'signal', null, `signal '${m.name}' has no ${used.signalsSent.has(m.id) ? 'receive' : 'send'} code`);
        }
    }
    // functions of a renderer part (lib/raycast, lib/mesh3d) are there to be picked from
    for (const f of functions.values()) if (!used.functions.has(f.id) && !/^(ray|m3)_/.test(f.name)) add('warn', 'unused', f.create, `unused function: ${f.name}`);
    for (const v of project.variables) {
        if (v.variableType === 'list' && v.array.length > LIST_MAX) add('error', 'list-limit', null, `list ${v.name} holds ${v.array.length} items: Entry keeps ${LIST_MAX} per list. split it into several lists`);
    }
    // and/or run both sides: a list or string read next to its length test still runs when the test is false
    const reads = new Set(['value_of_index_from_list', 'char_at', 'substring']);
    const lengths = new Set(['length_of_list', 'length_of_string']);
    const holds = (block, types) => {
        let found = false;
        walk([block], (x) => { if (types.has(x.type)) found = true; });
        return found;
    };
    for (const { threads } of scripts) {
        for (const thread of threads) {
            walk(thread, (b) => {
                if (b.type !== 'boolean_and_or' || !b.params[0] || !b.params[2]) return;
                const [left, , right] = b.params;
                if ((holds(left, reads) && holds(right, lengths)) || (holds(right, reads) && holds(left, lengths))) {
                    add('warn', 'and-or-guard', b, 'and/or run both sides: the list/string read still runs when the length test is false. nest the ifs');
                }
            });
        }
    }
    for (const [how, blocks] of atStart) {
        const [head, ...rest] = [...new Set(blocks.map((b) => positions.get(b)).filter(Boolean).map((p) => `${p.file}:${p.line}`))];
        add('warn', 'init', blocks[0], `constant set right at start. use ${how}${rest.length ? ` (the same at ${rest.join(', ')})` : ''}`);
    }
    return out;
}
