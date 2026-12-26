// several stage shots in one labelled image (runs inside the page)
// crop = [left, top, width, height] in 480x270 picture coordinates (play.js zoomCrop)
async function kwSheet(shots, crop) {
    const [x, y, w, h] = crop || [0, 0, 480, 270];
    const images = await Promise.all(shots.map(([, url]) => new Promise((ok) => { const e = new Image(); e.onload = () => ok(e); e.src = url; })));
    // the fewer the pictures, the larger each: details (a hand, overlapping text) are lost in small cells. the sheet stays within
    // 1500 px either way, about what a reader keeps of an image, so it costs no disk or tokens for nothing
    const n = shots.length;
    const cols = n === 1 ? 1 : n <= 4 || crop ? 2 : n <= 15 ? 3 : 4;
    const rows = Math.ceil(n / cols);
    let tw = crop ? 480 : Math.min(n === 1 ? 960 : Math.floor((1284 - 4 * (cols - 1)) / cols), images[0]?.width || 960);
    tw = Math.floor(Math.min(tw, ((1500 / rows - 4) * w) / h));
    const th = Math.round((tw * h) / w);
    const canvas = document.createElement('canvas');
    canvas.width = cols * tw + (cols - 1) * 4;
    canvas.height = rows * (th + 4) - 4;
    const c = canvas.getContext('2d');
    c.fillStyle = '#f0f';
    c.fillRect(0, 0, canvas.width, canvas.height);
    for (const [i, [label]] of shots.entries()) {
        const img = images[i];
        const k = img.width / 480;
        const left = (i % cols) * (tw + 4), top = Math.floor(i / cols) * (th + 4);
        c.drawImage(img, x * k, y * k, w * k, h * k, left, top, tw, th);
        c.fillStyle = 'rgba(0,0,0,.6)';
        c.fillRect(left, top, 8 + label.length * 7, 15);
        c.fillStyle = '#fff';
        c.font = '12px monospace';
        c.fillText(label, left + 4, top + 11);
    }
    return canvas.toDataURL('image/png');
}

// the page's text boxes of these names, whichever engine drew them: null where a picture without them cannot be drawn (tessvm)
function kwStage(names) {
    if (window.entryAccel) {
        const player = window.entryAccel.player, vm = player.vm;
        const found = vm.targets.filter((t) => t.objectType === 'textBox' && t.sceneId === vm.sceneId && names.includes(t.name));
        return {
            canvas: () => player.renderer.gl.canvas,
            scene: () => vm.sceneId,
            // text textures are painted within a time budget a frame: draw until none is left waiting
            draw: () => { for (let i = 0; i < 30; i++) { player.draw(); if (!player.renderer.textWaiting) return; } },
            texts: found.flatMap((t) => [t.entity, ...t.clones.filter((c) => !c.removed)].map((e) => ({
                name: t.name, visible: e.visible, colour: e.colour,
                show: (v) => { e.visible = v; }, paint: (c) => { e.colour = c; e.textVersion++; },
                text: e.text, x: e.x, y: e.y, w: e.width * Math.abs(e.scaleX), h: e.height * Math.abs(e.scaleY),
            }))),
        };
    }
    if (window.Entry && Entry.container) {
        const found = Entry.container.getCurrentObjects().filter((o) => o.objectType === 'textBox' && names.includes(o.name));
        return {
            canvas: () => document.querySelector('#entryCanvas'),
            scene: () => Entry.scene.selectedScene.id,
            draw: () => Entry.stage.update(),
            texts: found.flatMap((o) => [o.entity, ...o.clonedEntities].map((e) => ({
                name: o.name, visible: e.getVisible(), colour: e.getColour(),
                show: (v) => e.setVisible(v), paint: (c) => e.setColour(c),
                text: e.getText(), x: e.getX(), y: e.getY(), w: e.getWidth() * Math.abs(e.getScaleX()), h: e.getHeight() * Math.abs(e.getScaleY()),
            }))),
        };
    }
    return null;
}

// texts hard to read, judged by what lies behind their letters. the words drawn black and drawn white show where the letters are
// whatever is behind them; a draw without the text shows what that is. all in one go, so no tick runs in between.
// boxes: [{ name, x, y, w, h, align, wrap, font, groups }] (stage coords). `longer`: another wording of the same source would run off
// the plate. `faint`: a word of which over a third lies on about its own colour (under 1.6:1);
// `past`: flat behind the middle of the words and something else behind an end, the words run off their plate
function kwText(boxes) {
    const stage = kwStage(boxes.map((b) => b.name));
    if (!stage) return null;
    const { texts } = stage;
    let width = 0;
    const copy = () => {
        stage.draw();
        const source = stage.canvas();
        const canvas = document.createElement('canvas');
        canvas.width = width = source.width;
        canvas.height = source.height;
        const c = canvas.getContext('2d', { willReadFrequently: true });
        c.drawImage(source, 0, 0);
        return c.getImageData(0, 0, canvas.width, canvas.height);
    };
    let none, black, white;
    try {
        for (const t of texts) t.show(false);
        none = copy();
        for (const t of texts) { t.show(t.visible); t.paint('#000000'); }
        black = copy().data;
        for (const t of texts) t.paint('#ffffff');
        white = copy().data;
    } finally {
        for (const t of texts) { t.show(t.visible); t.paint(t.colour); }
        stage.draw();
    }
    const back = none.data;
    const k = width / 480;
    const light = (r, g, b) => [r, g, b].map((v) => (v / 255 <= 0.04 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const probe = document.createElement('canvas').getContext('2d');
    const rgb = (colour) => { probe.clearRect(0, 0, 1, 1); probe.fillStyle = colour; probe.fillRect(0, 0, 1, 1); return probe.getImageData(0, 0, 1, 1).data; };
    const at = (x, y) => (Math.floor(y) * width + Math.floor(x)) * 4;
    const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const faint = [];
    const past = [];
    const longer = [];
    const measure = (font, words) => { probe.font = font; return probe.measureText(words).width; };
    boxes.forEach((b, n) => {
        const text = texts.find((t) => t.name === b.name && t.visible);
        if (!text) return;
        const [r, g, bl] = rgb(text.colour);
        const own = light(r, g, bl);
        const x0 = Math.max(0, Math.floor((b.x - b.w / 2 + 240) * k) - 2), x1 = Math.min(width - 1, Math.ceil((b.x + b.w / 2 + 240) * k) + 2);
        const y0 = Math.max(0, Math.floor((135 - b.y - b.h / 2) * k) - 2), y1 = Math.min(none.height - 1, Math.ceil((135 - b.y + b.h / 2) * k) + 2);
        const ink = new Map(); // column -> [pixels, of them on about the text's own colour]
        let top = Infinity, bottom = -Infinity;
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
            const p = at(x, y);
            if (Math.abs(white[p] - black[p]) + Math.abs(white[p + 1] - black[p + 1]) + Math.abs(white[p + 2] - black[p + 2]) < 300) continue;
            const column = ink.get(x) ?? ink.set(x, [0, 0]).get(x);
            column[0]++;
            const behind = light(back[p], back[p + 1], back[p + 2]);
            if ((Math.max(own, behind) + 0.05) / (Math.min(own, behind) + 0.05) < 1.6) column[1]++;
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
        }
        if (!ink.size) return;
        // word by word: one lost word must not be averaged away by the rest of the line
        const columns = [...ink.keys()].sort((a, z) => a - z);
        const space = Math.max(2, (bottom - top + 1) * 0.28);
        let pixels = 0, lost = 0, hidden = false;
        columns.forEach((x, i) => {
            pixels += ink.get(x)[0];
            lost += ink.get(x)[1];
            if (i === columns.length - 1 || columns[i + 1] - x > space) {
                if (pixels >= 6 && lost / pixels > 1 / 3) hidden = true;
                pixels = 0;
                lost = 0;
            }
        });
        if (hidden) faint.push(n);
        // two rows through the letters, on the picture without them
        const inset = (bottom - top) * 0.1;
        // a plate that ends inside `from`..`to`: flat behind the middle of the words, then a side that stands straight (the same place on
        // every line down the letters) with something else from there on. what shows through a see-through plate slants or comes back
        const off = (from, to) => {
            const [first, last] = [Math.max(0, Math.round(from)), Math.min(width - 1, Math.round(to))];
            const rows = [0, 0.25, 0.5, 0.75, 1].map((f) => top + inset + (bottom - top - 2 * inset) * f).map((y) => Array.from({ length: last - first + 1 }, (_, i) => { const p = at(first + i, y); return back.subarray(p, p + 3); }));
            const n = rows[0].length;
            const middle = rows.flatMap((row) => row.slice(Math.floor(n * 0.4), Math.ceil(n * 0.6)));
            const flat = [0, 1, 2].map((c) => middle.map((p) => p[c]).sort((a, z) => a - z)[middle.length >> 1]);
            if (middle.filter((p) => gap(p, flat) < 24).length <= middle.length * 0.85) return false;
            const centre = n >> 1;
            return [-1, 1].some((way) => {
                const sides = rows.map((row) => {
                    let i = centre;
                    while (i >= 0 && i < n && gap(row[i], flat) <= 48) i += way;
                    const beyond = way < 0 ? row.slice(0, i + 1) : row.slice(i);
                    return i >= 0 && i < n && beyond.filter((p) => gap(p, flat) > 48).length > beyond.length * 0.7 ? i : null;
                });
                return !sides.includes(null) && Math.max(...sides) - Math.min(...sides) <= 2;
            });
        };
        const [left, right] = [columns[0], columns.at(-1)];
        if (off(left, right)) { past.push(n); return; }
        // the widest wording from the same source as the one showing, laid where this box would put it
        const words = String(text.text);
        const group = !b.wrap && b.groups?.find((g) => g.includes(words));
        if (!group) return;
        const widest = group.reduce((a, z) => (measure(b.font, z) > measure(b.font, a) ? z : a), words);
        const wide = (right - left) * (measure(b.font, widest) / measure(b.font, words));
        const from = b.align === 1 ? left : b.align === 2 ? right - wide : (left + right - wide) / 2;
        if (wide > right - left + 2 && off(from, from + wide)) longer.push([n, widest]);
    });
    return { faint, past, longer };
}

// words are judged as they come up, inside the tick loop, so those that come and go in the middle of a wait are not missed: each
// time a wording newly appears, three times at most (what is behind it may differ), numbers aside. meta: { name: about the box }
// of those without a background of their own
function kwWatch(meta) {
    const looks = new Map(); // wording -> times judged
    let up = new Map(); // wording on screen -> the tick it is to be judged at (null: already was)
    const found = [];
    let tick = 0;
    let total = 0;
    window.kwTick = () => {
        tick++;
        const stage = kwStage(Object.keys(meta));
        if (!stage) return;
        const shown = stage.texts.filter((t) => t.visible && String(t.text).trim() && t.w > 0);
        const now = new Map();
        for (const t of shown) {
            const key = `${stage.scene()}|${t.name}|${String(t.text).replace(/\d+/g, '#')}`;
            // a moment after it comes up: a plate may still be sliding in under the words
            const due = up.has(key) ? up.get(key) : tick + 12;
            now.set(key, due);
            if (due === null || tick < due || (looks.get(key) ?? 0) >= 3 || total >= 120) continue;
            now.set(key, null);
            looks.set(key, (looks.get(key) ?? 0) + 1);
            total++;
            // written twice a pixel or two apart = its own shadow
            if (shown.some((o) => o !== t && o.text === t.text && Math.abs(o.x - t.x) <= 4 && Math.abs(o.y - t.y) <= 4)) continue;
            const { align, wrap } = meta[t.name];
            const x = wrap ? t.x : t.x + (align === 1 ? t.w / 2 : align === 2 ? -t.w / 2 : 0);
            const r = kwText([{ ...meta[t.name], name: t.name, x, y: t.y, w: t.w, h: t.h }]);
            if (r?.faint.length) found.push({ name: t.name, text: String(t.text), what: 'faint' });
            if (r?.past.length) found.push({ name: t.name, text: String(t.text), what: 'past' });
            for (const [, other] of r?.longer ?? []) found.push({ name: t.name, text: other, what: 'longer' });
        }
        up = now;
    };
    window.kwFound = () => found.splice(0);
}
