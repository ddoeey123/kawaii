// Measurements of a saved Entry project. One pure, self-contained function: it also runs injected into a page.
// Returns { n: numeric features, ev: hard evidence [[rule, detail]], ids: the four-character ids, for added rules }.
export function extract(project, files) {
    const parse = (s) => { try { return JSON.parse(s || '[]'); } catch { return []; } };
    const ratio = (a, b) => (b ? Math.round((a / b) * 1000) / 1000 : 0);
    const objects = project.objects || [];
    const vars = (project.variables || []).filter((v) => !['timer', 'answer'].includes(v.variableType));
    const functions = project.functions || [];
    const messages = project.messages || [];
    const scenes = project.scenes || [];
    const LIT = new Set(['number', 'text', 'angle', 'True', 'False', 'color', 'get_pictures', 'get_sounds', 'text_color']);

    const blocks = [];
    const stacks = [];
    const walk = (node, depth, owner) => {
        if (!node || typeof node !== 'object' || !node.type) return;
        blocks.push({ b: node, depth, owner });
        (node.params || []).forEach((p) => walk(p, depth + 1, owner));
        (node.statements || []).forEach((l) => (l || []).forEach((s) => walk(s, depth + 1, owner)));
    };
    objects.forEach((o, i) => parse(o.script).forEach((t) => { if (t && t.length) { stacks.push({ t, owner: i }); t.forEach((b) => walk(b, 0, i)); } }));
    functions.forEach((f) => parse(f.content).forEach((t) => (t || []).forEach((b) => walk(b, 0, 'fn'))));
    const code = blocks.filter((e) => !LIT.has(e.b.type));
    const types = {};
    blocks.forEach((e) => { types[e.b.type] = (types[e.b.type] || 0) + 1; });
    const count = (...names) => names.reduce((a, t) => a + (types[t] || 0), 0);

    // ---- hard evidence: things the editor cannot produce
    const ev = [];
    const hit = (rule, detail) => ev.push([rule, String(detail).slice(0, 80)]);
    const kinds = { variable: vars, message: messages, function: functions, object: objects, scene: scenes };
    const next = (a, b) => {
        const x = /^(.*?\D)(\d+)$/.exec(a);
        const y = /^(.*?\D)(\d+)$/.exec(b);
        if (x && y && x[1] === y[1] && Math.abs(x[2] - y[2]) === 1) return true;
        return a.length === b.length && a.length >= 3 && a.slice(0, -1) === b.slice(0, -1) && Math.abs(parseInt(a.slice(-1), 36) - parseInt(b.slice(-1), 36)) === 1;
    };
    const sequence = (list) => list.reduce((n, id, i) => n + (i && next(list[i - 1], id) ? 1 : 0), 0);
    const odd = [];
    const named = [];
    const all = [];
    let run = 0;
    for (const [kind, list] of Object.entries(kinds)) {
        const ids = list.map((x) => String(x.id));
        ids.forEach((id, i) => {
            all.push(id);
            if (!/^[0-9a-z]{4}$/.test(id)) odd.push(`${kind}:${id}`);
            const name = String(list[i].name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
            if (name.length > 1 && id.toLowerCase().replace(/[^a-z0-9]/g, '') === name) named.push(id);
        });
        const n = sequence(ids);
        if (n >= 3 || (n >= 2 && n >= ids.length * 0.3)) run += n;
    }
    const blockIds = blocks.map((e) => String(e.b.id ?? ''));
    const badBlockIds = blockIds.filter((id) => !/^[0-9a-z]{4}$/.test(id));
    const blockRun = sequence(blockIds);
    // one or two odd ids can come from a reused component; a missing id is not a generated one
    if (odd.length >= 3) hit('id-format', `${odd.length} ${odd.slice(0, 3).join(' ')}`);
    else if (odd.length) hit('id-odd', `${odd.length} ${odd.join(' ')}`);
    const madeBad = badBlockIds.filter((id) => id !== '' && id !== 'undefined');
    if (madeBad.length >= 3 && madeBad.length > blocks.length * 0.01) hit('block-id-format', `${madeBad.length} ${madeBad.slice(0, 3).join(' ')}`);
    else if (badBlockIds.length) hit('id-odd', `${badBlockIds.length} block ids missing or odd`);
    if (run) hit('id-sequence', `${run} consecutive ids`);
    if (blockRun >= 3) hit('block-id-sequence', `${blockRun} consecutive block ids`);
    if (named.length) hit('id-is-name', named.slice(0, 4).join(' '));
    const letters = all.filter((id) => /^[a-z]{4}$/.test(id));
    if (all.length >= 12 && letters.length > all.length * 0.6) hit('id-words', letters.slice(0, 5).join(' '));
    // an editor comment is stored as a block too, and has neither field
    const bare = blocks.filter((e) => e.b.type !== 'comment' && (!('movable' in e.b) || !('extensions' in e.b))).length;
    if (blocks.length && bare > blocks.length * 0.5) hit('block-keys', `${bare}/${blocks.length}`);
    const spot = (x, y) => vars.filter((v) => v.x === x && v.y === y).length;
    for (const [x, y, least] of [[0, 0, 2], [10, 10, 3]]) {
        const n = spot(x, y);
        if (n >= least && n >= vars.length * 0.5) hit('variable-spot', `${n}/${vars.length} at ${x},${y}`);
    }
    const heads = stacks.map((s) => s.t[0]);
    const origin = heads.filter((b) => !b.x && !b.y).length;
    if (origin >= 3 && origin > heads.length * 0.95) hit('code-at-origin', `${origin}/${heads.length}`);
    const marker = JSON.stringify([Object.keys(project), scenes.map((s) => s.id), vars.map((v) => v.name), objects.map((o) => o.name)]).match(/_?entry_?vibe_?coding\w*|AI_생성\w*/i);
    if (marker) hit('tool-marker', marker[0]);
    const pictures = objects.flatMap((o) => (o.sprite && o.sprite.pictures) || []);
    const agentPic = pictures.filter((p) => /^(generated|exec-[0-9a-f]{8}-)/i.test(p.name || ''));
    if (agentPic.length) hit('agent-picture', agentPic[0].name);
    const aiPics = pictures.filter((p) => /^(image_?gen|dall[-_ ]?e|chatgpt|gemini_generated|generated_image)/i.test(p.name || ''));
    const fours = all.concat(blockIds).filter((id) => /^[0-9a-z]{4}$/.test(id) && !['brih', '1vu8', '7dwq'].includes(id));

    // ---- soft measurements
    const names = vars.map((v) => String(v.name)).concat(messages.map((m) => String(m.name)));
    const objectNames = objects.map((o) => String(o.name));
    const labels = functions.map((f) => /"function_field_label","params":\["([^"]*)"/.exec(JSON.stringify(parse(f.content)))?.[1] || '');
    const share = (list, re) => ratio(list.filter((v) => re.test(v)).length, list.length);
    const ent = objects.map((o) => o.entity || {});
    const isInt = (v) => Math.abs((v || 0) - Math.round(v || 0)) < 1e-9;
    const startInit = stacks.filter((s) => s.t[0].type === 'when_run_button_click').reduce((sum, s) => {
        let c = 0;
        for (const b of s.t.slice(1)) {
            if ((b.statements || []).length || /wait|repeat/.test(b.type)) break;
            if (/^(set_variable|locate|set_scale_size|hide|change_to_some_shape|erase_all_effects|rotate_absolute|set_visible)/.test(b.type)) c++;
        }
        return sum + c;
    }, 0);
    const loops = code.filter((e) => /^repeat_/.test(e.b.type));
    const waitInLoop = loops.filter((e) => (e.b.statements?.[0] || []).some((s) => s.type === 'wait_second')).length;
    const used = new Set();
    blocks.forEach((e) => (e.b.params || []).forEach((p) => typeof p === 'string' && used.add(p)));
    const sizes = stacks.map((s) => s.t.length).sort((a, b) => a - b);
    const perObject = objects.map((_, i) => code.filter((e) => e.owner === i).length);
    const nums = blocks.filter((e) => e.b.type === 'number').map((e) => String(e.b.params?.[0]));
    const shapes = new Map();
    stacks.forEach((s) => { const k = s.t.map((b) => b.type).join('>'); if (s.t.length >= 3) shapes.set(k, (shapes.get(k) || 0) + 1); });
    const repeatedStacks = [...shapes.values()].filter((c) => c > 1).reduce((a, c) => a + c, 0);
    const xs = heads.map((b) => Number(b.x) || 0);
    const ys = heads.map((b) => Number(b.y) || 0);
    const headFrac = heads.filter((b) => !isInt(b.x) || !isInt(b.y)).length;
    const head5030 = heads.filter((b) => (b.x === 50 || b.x === 40) && (b.y === 30 || b.y === 40)).length;
    const colX = xs.filter((x) => x === 50).length;
    const comments = blocks.filter((e) => e.b.comment || e.b.type === 'comment').length;
    const emoji = [].concat(names, objectNames, ent.map((e) => e.text || '')).filter((s) => /\p{Extended_Pictographic}/u.test(s)).length;
    const decimals = nums.filter((s) => /^-?\d+\.\d{5,}$/.test(s)).length;
    const posVars = new Set(vars.map((v) => `${v.x},${v.y}`)).size;

    const n = {
        objects: objects.length, scenes: scenes.length, blocks: code.length, vars: vars.length, fns: functions.length,
        looseShare: ratio(heads.filter((b) => !/^when_|^function_create/.test(b.type)).length, heads.length),
        hatOnly: ratio(stacks.filter((s) => s.t.length === 1 && /^when_/.test(s.t[0].type)).length, stacks.length),
        unusedVars: ratio(vars.filter((v) => !used.has(v.id) && !v.visible).length, vars.length),
        startInit: ratio(startInit, objects.length),
        waitInLoop: ratio(waitInLoop, loops.length),
        waitUntil: ratio(count('wait_until_true') * 100, code.length),
        signals: ratio(count('message_cast', 'message_cast_wait') * 100, code.length),
        setVar: ratio(count('set_variable') * 100, code.length),
        ifs: ratio(count('_if', 'if_else') * 100, code.length),
        forever: ratio(count('repeat_inf') * 100, code.length),
        fnCalls: ratio(blocks.filter((e) => /^func_/.test(e.b.type)).length * 100, code.length),
        clones: count('create_clone'),
        stackMedian: sizes[Math.floor(sizes.length / 2)] || 0,
        stackLong: ratio(sizes.filter((s) => s >= 12).length, sizes.length),
        biggestObject: ratio(Math.max(0, ...perObject), code.length),
        diversity: ratio(Object.keys(types).filter((t) => !LIT.has(t)).length, Math.sqrt(code.length)),
        repeatedStacks: ratio(repeatedStacks, stacks.length),
        depth: blocks.reduce((m, e) => Math.max(m, e.depth), 0),
        comments: ratio(comments * 100, code.length),
        emoji,
        decimals: ratio(decimals * 100, nums.length),
        intNums: ratio(nums.filter((s) => /^-?\d+$/.test(s)).length, nums.length),
        nameLen: ratio(names.join('').length, names.length),
        nameKorean: share(names, /[가-힣]/),
        nameSpace: share(names, / /),
        nameCoded: share(names, /^[a-z]+(_[a-z0-9]+)+$|^[a-z]+[A-Z][A-Za-z0-9]*$|^[a-z]{1,4}\d*$/),
        nameDefault: share(names, /^변수\s?\d*$|^리스트\s?\d*$|^신호\s?\d*$/),
        objDefault: share(objectNames, /^새 오브젝트|^(새)?글상자\d*$|\.(png|jpe?g|svg|gif)\d*$|\(\d+\)|\d$/i),
        objKorean: share(objectNames, /[가-힣]/),
        picDefault: ratio(pictures.filter((p) => /^새\s?그림|^모양|\.(png|jpe?g|svg|gif)$|_\d+$|^\d/i.test(p.name || '')).length, pictures.length),
        aiImage: ratio(aiPics.length, pictures.length),
        svg: ratio(pictures.filter((p) => p.imageType === 'svg' || /\.svg$/.test(p.fileurl || '')).length, pictures.length),
        textboxes: ratio(objects.filter((o) => o.objectType === 'textBox').length, objects.length),
        sounds: objects.reduce((a, o) => a + ((o.sprite && o.sprite.sounds) || []).length, 0),
        labelLen: ratio(labels.join('').length, labels.length),
        labelKorean: share(labels, /[가-힣]/),
        entFrac: ratio(ent.filter((e) => !isInt(e.x) || !isInt(e.y)).length, ent.length),
        entRound: ratio(ent.filter((e) => (e.x || 0) % 5 === 0 && (e.y || 0) % 5 === 0).length, ent.length),
        scaleRound: ratio(ent.filter((e) => isInt((e.scaleX || 0) * 100)).length, ent.length),
        headFrac: ratio(headFrac, heads.length),
        head5030: ratio(head5030, heads.length),
        colX: ratio(colX, heads.length),
        headSpreadX: ratio(new Set(xs.map((x) => Math.round(x / 10))).size, heads.length),
        varBoxSpread: ratio(posVars, vars.length),
        varBoxInt: ratio(vars.filter((v) => isInt(v.x) && isInt(v.y)).length, vars.length),
        idDigitFree: ratio(letters.length, all.length),
        evidence: ev.length,
    };
    // everything drawn as vector shapes and laid out on whole numbers: how a program places things, not a hand dragging them
    if (objects.length >= 4 && n.entFrac === 0 && n.scaleRound === 1 && n.svg >= 0.99) hit('shape-layout', `${objects.length} objects, whole-number layout, all vector`);
    return { n, ev, ids: fours };
}
