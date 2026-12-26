// A thumbnail for the web: a still of the running work (pen drawings included), or several frames as an animated PNG.
// Entry's save sends the stage picture as the thumbnail; `snippet thumb` swaps in this file.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { openEngine } from './engine.js';
import { choose, openRunner } from './vm.js';
import { prepare, events } from './play.js';
import { chunk, SIGNATURE } from './png.js';

function* parts(png) {
    for (let at = 8; at < png.length;) {
        const length = png.readUInt32BE(at);
        yield { type: png.toString('latin1', at + 4, at + 8), data: png.subarray(at + 8, at + 8 + length) };
        at += 12 + length;
    }
}

/** frames (same-size PNGs) -> one animated PNG; delay in milliseconds per frame, loops forever */
export function apng(frames, delay) {
    const header = [...parts(frames[0])].find((p) => p.type === 'IHDR').data;
    const [width, height] = [header.readUInt32BE(0), header.readUInt32BE(4)];
    const control = (sequence) => {
        const d = Buffer.alloc(26);
        d.writeUInt32BE(sequence, 0);
        d.writeUInt32BE(width, 4);
        d.writeUInt32BE(height, 8);
        d.writeUInt16BE(Math.max(1, Math.round(delay)), 20);
        d.writeUInt16BE(1000, 22);
        return chunk('fcTL', d);
    };
    const motion = Buffer.alloc(8);
    motion.writeUInt32BE(frames.length, 0);
    const out = [SIGNATURE, chunk('IHDR', header), chunk('acTL', motion)];
    let sequence = 0;
    frames.forEach((png, i) => {
        const idat = Buffer.concat([...parts(png)].filter((p) => p.type === 'IDAT').map((p) => p.data));
        out.push(control(sequence++));
        if (i === 0) out.push(chunk('IDAT', idat));
        else {
            const number = Buffer.alloc(4);
            number.writeUInt32BE(sequence++, 0);
            out.push(chunk('fdAT', Buffer.concat([number, idat])));
        }
    });
    out.push(chunk('IEND', Buffer.alloc(0)));
    return Buffer.concat(out);
}

/** thumb TARGET [--at s] [--frames n --every s] [--keys/--click ...] [--vm|--runner tess|accel] [-o file] */
export async function thumb(target, opt) {
    const { project, files } = prepare(target);
    const frames = Math.max(1, Number(opt.frames ?? 1));
    const every = Number(opt.every ?? 0.2);
    const at = Number(opt.at ?? 2);
    const animated = frames > 1;
    const kind = choose(opt);
    const engine = kind ? await openRunner(kind, 'browser', { project, files }) : await openEngine({ project, files, scale: Number(opt.scale ?? (animated ? 1 : 2)) });
    try {
        const queue = events(opt).sort((a, b) => a.at - b.at);
        let clock = 0;
        const to = async (time) => {
            while (queue.length && queue[0].at <= time) {
                const step = queue.shift();
                if (step.at > clock) await engine.advance(step.at - clock);
                clock = Math.max(clock, step.at);
                await step.run(engine);
            }
            if (time > clock) await engine.advance(time - clock);
            clock = Math.max(clock, time);
        };
        await engine.call('start');
        await to(at);
        const shots = [];
        for (let i = 0; i < frames; i++) {
            if (i) await to(at + i * every);
            shots.push(await engine.shot());
        }
        await engine.resume();
        const out = path.resolve(opt.o ?? path.join(target.endsWith('.ent') ? path.dirname(target) : target, '.kawai', animated ? 'thumb-animated.png' : 'thumb.png'));
        fs.mkdirSync(path.dirname(out), { recursive: true });
        const png = animated ? apng(shots, every * 1000) : shots[0];
        fs.writeFileSync(out, png);
        const kb = Math.round(png.length / 1024);
        return `${out} (${animated ? `${frames} frames, ${every * 1000} ms each, ` : ''}${kb} KB${png.length > 1e6 ? ' - over 1 MB: the web may not apply it; fewer frames or --scale 1' : ''})`;
    } finally {
        await engine.close();
    }
}
