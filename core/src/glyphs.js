// Letter pictures for `letters` on an `object`: any font, drawn in the same Edge/Chrome that runs works.
// compile() is synchronous, so the drawing is done by a child process (this file) and kept in .kawai/glyphs.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openEngine } from './engine.js';
import { product, configure } from './product.js';

const SELF = fileURLToPath(import.meta.url);
/** pictures are drawn at twice the stage size (sharp full screen) and shown at half */
export const GLYPH_SCALE = 0.5;

/**
 * `spec` = { font: "60px assets/a.ttf" | "bold 60px Malgun Gothic", colors: ['#fff'], stroke: ['#000', 3] | null, chars: ['A', ..] }
 * -> { glyphs: { char: { file (relative to dir), advance (stage px) } } }
 */
export function glyphs(dir, { font, colors, stroke, chars }) {
    const m = /^((?:(?:bold|italic|[1-9]00)\s+)*)(\d+(?:\.\d+)?)px\s+(.+)$/.exec(font);
    if (!m) throw new Error('font "[bold] 60px NAME|FILE.ttf"');
    const [, style, px, family] = m;
    if (!(px > 0 && px <= 300)) throw new Error('letter pictures: font size 1-300px');
    for (const c of [...colors, ...(stroke ? [stroke[0]] : [])]) if (!/^#([0-9a-fA-F]{3}){1,2}$/.test(c)) throw new Error(`not a colour: ${c} (#rgb or #rrggbb)`);
    const name = family.replace(/^(["'])(.*)\1$/, '$2');
    const file = /\.(ttf|otf|woff2?)$/i.test(name) ? path.resolve(dir, name) : null;
    if (file && !fs.existsSync(file)) throw new Error(`font file not found: ${name}`);
    const wanted = [...new Set(chars)].sort();
    const job = { style, px: Number(px), name, file, colors, stroke, chars: wanted, cmd: product.cmd };
    const key = createHash('sha1').update(JSON.stringify([1, { ...job, file: null, cmd: null }])).update(file ? fs.readFileSync(file) : '').digest('hex').slice(0, 12);
    const folder = path.join(dir, '.kawai', 'glyphs');
    const meta = path.join(folder, `${key}.json`);
    if (!fs.existsSync(meta)) {
        fs.mkdirSync(folder, { recursive: true });
        const input = path.join(folder, `${key}.job`);
        fs.writeFileSync(input, JSON.stringify({ ...job, folder, key }));
        const run = spawnSync(process.execPath, [SELF, input], { encoding: 'utf8', timeout: 90000 });
        fs.rmSync(input, { force: true });
        if (run.status !== 0 || !fs.existsSync(meta)) throw new Error((run.stderr || run.error?.message || 'could not draw the letters').trim());
    }
    const { advance } = JSON.parse(fs.readFileSync(meta, 'utf8'));
    return { glyphs: Object.fromEntries(wanted.map((c) => [c, { file: `.kawai/glyphs/${key}-${c.codePointAt(0)}.png`, advance: advance[c] * GLYPH_SCALE }])) };
}

// runs inside the page
async function draw({ style, px, name, file, colors, stroke, chars }) {
    let family = name;
    if (file) {
        const face = new FontFace('kwfont', 'url(/font)');
        await face.load();
        document.fonts.add(face);
        family = 'kwfont';
    }
    const generic = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui)$/.test(family);
    const stack = generic ? family : `"${family}"`;
    const size = px / 0.5;
    const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
    // a character the font lacks falls back to whatever comes next: two different next fonts then draw two different pictures
    if (!generic) {
        const probe = (c, rest) => {
            const at = canvas(64, 64).getContext('2d', { willReadFrequently: true });
            at.font = `${style}40px ${stack}, ${rest}`;
            at.textBaseline = 'middle';
            at.textAlign = 'center';
            at.fillText(c, 32, 32);
            return at.getImageData(0, 0, 64, 64).data.join();
        };
        await document.fonts.load(`${style}40px ${stack}`, chars.join(''));
        const missing = chars.filter((c) => probe(c, 'Batang, serif') !== probe(c, 'Gulim, sans-serif'));
        if (missing.length) return { error: `font "${name}" has no letters for "${missing.join('')}" (or is not installed): give a font file, or a font that has them (Korean on Windows: Malgun Gothic)` };
    }
    const c = canvas(1, 1).getContext('2d');
    const font = `${style}${size}px ${stack}`;
    c.font = font;
    c.textAlign = 'center';
    const boxes = chars.map((ch) => c.measureText(ch));
    const pad = (stroke ? stroke[1] / 0.5 : 0) + 4;
    const up = Math.ceil(Math.max(...boxes.map((b) => b.actualBoundingBoxAscent)));
    const down = Math.ceil(Math.max(...boxes.map((b) => b.actualBoundingBoxDescent)));
    const h = up + down + pad * 2;
    return {
        pictures: chars.map((ch, i) => {
            const b = boxes[i];
            const half = Math.ceil(Math.max(b.width / 2, b.actualBoundingBoxLeft, b.actualBoundingBoxRight)) + pad;
            const out = canvas(half * 2, h);
            const at = out.getContext('2d');
            at.font = font;
            at.textAlign = 'center';
            if (stroke) {
                at.strokeStyle = stroke[0];
                at.lineWidth = (stroke[1] / 0.5) * 2;
                at.lineJoin = 'round';
                at.strokeText(ch, half, pad + up);
            }
            let fill = colors[0];
            if (colors.length > 1) {
                fill = at.createLinearGradient(0, pad, 0, h - pad);
                colors.forEach((colour, k) => fill.addColorStop(k / (colors.length - 1), colour));
            }
            at.fillStyle = fill;
            at.fillText(ch, half, pad + up);
            return { ch, url: out.toDataURL('image/png'), advance: b.width };
        }),
    };
}

async function worker(input) {
    const job = JSON.parse(fs.readFileSync(input, 'utf8'));
    configure({ cmd: job.cmd });
    const files = new Map(job.file ? [['font', fs.readFileSync(job.file)]] : []);
    const page = `<!doctype html><meta charset="utf-8"><script>window.__ready = true</script>`;
    const browser = await openEngine({ page, files, scale: 1 });
    try {
        const out = await browser.evaluate(`(${draw})(${JSON.stringify(job)})`);
        if (out.error) throw new Error(out.error);
        for (const p of out.pictures) fs.writeFileSync(path.join(job.folder, `${job.key}-${p.ch.codePointAt(0)}.png`), Buffer.from(p.url.split(',')[1], 'base64'));
        fs.writeFileSync(path.join(job.folder, `${job.key}.json`), JSON.stringify({ advance: Object.fromEntries(out.pictures.map((p) => [p.ch, p.advance])) }));
    } finally {
        await browser.close();
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    worker(process.argv[2]).then(() => process.exit(0), (e) => {
        process.stderr.write(e.message);
        process.exit(1);
    });
}
