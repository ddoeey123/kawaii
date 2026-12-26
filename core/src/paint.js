// Pictures computed from a formula at build time (`paint W H file.js` in the notation): smooth shading, soft shadows,
// glows, textures and pixel art that boxes and circles cannot give. The file defines
// `function paint(x, y, i, w, h)`: x right and y up from the picture's middle, i = frame number from 0;
// it returns a colour ("#rrggbb", "#rrggbbaa" or [r, g, b, a] with 0..255) or null for nothing.
import vm from 'node:vm';
import zlib from 'node:zlib';
import { chunk, SIGNATURE } from './png.js';

/** the paint function of a formula file (run without node's globals; this is the agent's own code, not a security boundary) */
const LOCALS = 'Math, Number, Array, Object, String, Boolean, JSON, Infinity, NaN';
/** run a user's script file in an empty sandbox and hand back `result`. The script sits inside a function that takes the
 *  built-ins as locals: looked up on the sandbox's global object they are dozens of times slower. */
export function sandboxed(source, result, filename) {
    return vm.runInContext(`(function (${LOCALS}) {${source}\n;return ${result};\n})(${LOCALS})`, vm.createContext({}), { filename, timeout: 5000 });
}

export function painter(source, filename) {
    const paint = sandboxed(source, "typeof paint === 'function' ? paint : null", filename);
    if (!paint) throw new Error('define `function paint(x, y, i, w, h)`');
    return paint;
}

const byte = (v) => (v > 255 ? 255 : v > 0 ? v : 0);
function rgba(c) {
    if (typeof c === 'string') {
        const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c);
        if (!m) throw new Error(`paint returned '${c}': use "#rrggbb", "#rrggbbaa", [r, g, b, a] or null`);
        const n = parseInt(m[1], 16);
        return [n >> 16, (n >> 8) & 255, n & 255, m[2] ? parseInt(m[2], 16) : 255];
    }
    const [r, g, b, a = 255] = c;
    if (![r, g, b, a].every(Number.isFinite)) throw new Error(`paint returned ${JSON.stringify(c)}: every part must be a number`);
    return [byte(r), byte(g), byte(b), byte(a)];
}

/** one frame as an RGBA PNG; 4 samples a pixel smooth the edges */
export function render(paint, w, h, i = 0) {
    const rows = Buffer.alloc(h * (w * 4 + 1));
    for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
            let r = 0, g = 0, b = 0, a = 0;
            for (let s = 0; s < 4; s++) {
                const c = paint(px + (s % 2 ? 0.75 : 0.25) - w / 2, h / 2 - py - (s < 2 ? 0.25 : 0.75), i, w, h);
                if (c === null || c === undefined || c === false) continue;
                const [cr, cg, cb, ca] = rgba(c);
                r += cr * ca;
                g += cg * ca;
                b += cb * ca;
                a += ca;
            }
            if (a) rows.set([Math.round(r / a), Math.round(g / a), Math.round(b / a), Math.round(a / 4)], py * (w * 4 + 1) + 1 + px * 4);
        }
    }
    const head = Buffer.alloc(13);
    head.writeUInt32BE(w, 0);
    head.writeUInt32BE(h, 4);
    head.set([8, 6, 0, 0, 0], 8);
    return Buffer.concat([SIGNATURE, chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
