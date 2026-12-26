// Node mode: a fast runtime without a browser. Same surface as openEngine (call, advance, key, mouse, close, errors), but frame-stepped
// like the normal engine (a second is `fps` ticks, however long they take), and no picture: screenshots need browser mode.
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { product } from '../product.js';
import { tempDir } from '../engine.js';
import { writeEnt } from '../ent.js';
import { shapeMasks } from './masks.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function openNode(kind, dir, { project, files, begin, seed }) {
    const work = tempDir(`${product.cmd}-node-`);
    const ent = path.join(work, 'work.ent');
    writeEnt(ent, project, files);
    const worker = new Worker(new URL('./node-worker.js', import.meta.url), {
        workerData: { kind, ent, dir, masks: shapeMasks(project, files, kind), begin, seed },
        resourceLimits: { maxOldGenerationSizeMb: 3072 },
        execArgv: ['--experimental-strip-types', '--no-warnings'],
    });
    const errors = [];
    const pending = new Map();
    let seq = 0;
    let dead = null;
    const take = (list) => { for (const e of list ?? []) if (!errors.includes(e)) errors.push(e); };
    const ready = new Promise((ok, no) => {
        worker.on('message', (m) => {
            if (m.ready) return ok(m);
            take(m.errors);
            const p = pending.get(m.id);
            pending.delete(m.id);
            if (m.failed) p?.no(new Error(m.failed));
            else p?.ok(m.result);
        });
        worker.on('error', (e) => { dead = e; no(e); for (const p of pending.values()) p.no(e); });
        worker.on('exit', () => { dead ??= new Error('runner stopped'); no(dead); for (const p of pending.values()) p.no(dead); });
    });
    const cleanup = async () => {
        await worker.terminate();
        fs.rmSync(work, { recursive: true, force: true });
    };
    let frameMs;
    let unchecked;
    try {
        ({ frameMs, unchecked } = await ready);
    } catch (e) {
        await cleanup();
        throw new Error(`${kind} could not load the work: ${String(e.message).split('\n')[0]}`);
    }
    const ask = (op, ...args) => new Promise((ok, no) => {
        if (dead) return no(dead);
        const id = ++seq;
        pending.set(id, { ok, no });
        worker.postMessage({ id, op, args });
    });
    let owed = 0;
    return {
        errors,
        outside: [],
        unchecked,
        sleep,
        realtime: false,
        node: true,
        async call(fn, ...args) {
            if (fn === 'start' || fn === 'stop') return ask(fn);
            if (fn === 'state') return ask('state', args[0] ?? null, args[1]);
            if (fn === 'set') return ask('set', ...args);
            throw new Error(`${kind} in node mode has no ${fn}: pictures need browser mode (--shot / --zoom)`);
        },
        resume: async () => {},
        async advance(seconds) {
            owed += (seconds * 1000) / frameMs;
            const n = Math.floor(owed + 1e-9);
            owed -= n;
            if (n > 0) await ask('ticks', n);
        },
        shot: async () => { throw new Error('no screen in node mode: use --shot to run in browser mode'); },
        key: (type, code) => ask('key', type, code),
        reach: (opt) => ask('reach', opt),
        mouse: (type, x, y, button) => ask('mouse', type, x, y, button),
        close: cleanup,
    };
}
