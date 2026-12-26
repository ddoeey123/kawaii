// The fast runtime's VM, in its own thread: a work that never yields freezes this thread, not the caller, which ends it on a timeout.
import { parentPort, workerData } from 'node:worker_threads';
import { seeded } from './shape.js';
import v8 from 'node:v8';
import { shape } from './shape.js';
import { search } from './reach.js';

// a work's compiled scripts are often past V8's default size limit for optimising (measured: a JPEG decoder ran 1.9x faster)
v8.setFlagsFromString('--max-optimized-bytecode-size=1000000');

// the runtime keeps the function it finds here: hand it one whose numbers can be set when the run starts
let random = Math.random;
Math.random = () => random();
const rt = await import(workerData.kind === 'tess' ? './rt-tess.js' : './rt-accel.js');
const vm = await rt.create(workerData.ent, workerData.dir, workerData.masks);
let sent = 0;
const thrown = [];
const news = () => {
    const all = [...vm.errors(), ...thrown];
    const fresh = all.slice(sent);
    sent = all.length;
    return fresh;
};
// pointer lock: a work that sets $M_LOCK reads the pointer's movement since the last frame in $DELTA_X / $DELTA_Y (both pages write them
// before each frame and start counting again). There is no pointer to lock here, so the harness feeds the same numbers from the moves it is told about.
let last = { x: 0, y: 0 };
const moved = { x: 0, y: 0 };
const locked = () => ['$M_LOCK', '$MOUSE_LOCK'].some((n) => Number(vm.getVar(n)) === 1);
const BITS = { left: 1, right: 2, middle: 4 };
let held = 0;
const ops = {
    start: () => { held = 0; if (workerData.seed !== undefined) random = seeded(workerData.seed); return vm.start(workerData.begin); },
    stop: () => { held = 0; return vm.stop(); },
    ticks(n) {
        for (let i = 0; i < n && vm.running(); i++) {
            try {
                if (vm.getVar('$DELTA_X') !== undefined || vm.getVar('$DELTA_Y') !== undefined) {
                    vm.setVar('$DELTA_X', moved.x);
                    vm.setVar('$DELTA_Y', moved.y);
                    moved.x = moved.y = 0;
                }
                vm.tick();
                // Entry stops the whole project at an index outside a list or text
                if (vm.outOfRange?.()) { vm.stop(); break; }
            } catch (e) {
                // a thrown tick ends the run, as an error in the page would
                thrown.push(`Runtime Error: ${e?.message ?? e}`);
                vm.stop();
                break;
            }
        }
        return {};
    },
    key: (type, code) => vm.key(type, code),
    // on both pages any button counts as `mouse down` and clicking; a second button while one is held is no new click
    mouse(type, x, y, button = 'left') {
        if (type === 'wheel') return vm.wheel(x, y);
        if (locked()) {
            moved.x += x - last.x;
            moved.y += y - last.y;
        }
        last = { x, y };
        if (type === 'move') return vm.mouse(type, x, y);
        const before = held;
        held = type === 'down' ? held | BITS[button] : held & ~BITS[button];
        vm.buttons(held);
        vm.mouse(type === 'down' ? (before ? 'move' : 'down') : (held ? 'move' : 'up'), x, y);
    },
    state: (names, full) => shape(vm.state(names), full),
    set: (name, value, index) => vm.setVar(name, value, index),
    reach: (opt) => search(vm, opt, () => ops.start()),
};
parentPort.postMessage({ ready: true, frameMs: vm.frameMs, unchecked: vm.unchecked });
parentPort.on('message', ({ id, op, args }) => {
    try {
        const result = ops[op](...args);
        parentPort.postMessage({ id, result, errors: news() });
    } catch (e) {
        parentPort.postMessage({ id, failed: String(e?.message ?? e), errors: news() });
    }
});
