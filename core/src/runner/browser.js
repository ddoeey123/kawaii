// Browser mode: a fast runtime's own page in Edge/Chrome (hidden unless `window`), driven over the DevTools protocol. Same surface as
// openEngine (call, shot, key, mouse, advance, resume, close, errors). The Cojam accelerator's page is stepped frame by frame from here, as a
// headless run is, unless `live`; tessvm's page runs in real time. Both go through this one code path; only how the page is served, how it starts
// and which Vm object it holds differ (the SIDES table).
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { product } from '../product.js';
import { writeEnt } from '../ent.js';
import { findBrowser, SHEET, whenAborted, tempDir, PRIVATE_BROWSER } from '../engine.js';
import { shape, seeded } from './shape.js';
import * as tess from './rt-tess.js';
import * as accel from './rt-accel.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', woff2: 'font/woff2' };

const freePort = () => new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
        const { port } = s.address();
        s.close(() => resolve(port));
    });
});

const SIDES = {
    tess: {
        rt: tess,
        page: '/',
        vm: 'window.tessvm.vm',
        ready: '!!(window.tessvm && window.tessvm.vm)',
        // tessvm serves the work itself
        async serve(dir, ent, port) {
            const server = spawn(process.execPath, [path.join(dir, 'packages/tessvm/src/node/cli.ts'), 'run', ent, '--no-open', '--port', String(port)], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
            let log = '';
            server.stdout.on('data', (d) => { log += d; });
            server.stderr.on('data', (d) => { log += d; });
            for (let i = 0; !log.includes(`127.0.0.1:${port}`); i++) {
                if (server.exitCode !== null || i > 600) throw Object.assign(new Error(`tessvm did not start: ${log.trim().split('\n').slice(-3).join(' | ')}`), { server });
                await sleep(100);
            }
            return { pid: server.pid, kill: () => server.kill() };
        },
    },
    accel: {
        rt: accel,
        page: '/player.html',
        vm: 'window.entryAccel.player.vm',
        ready: '!!window.openEnt',
        // the Cojam accelerator is plain files: serve its folder and hand the work over as /work.ent
        async serve(dir, ent, port) {
            const root = path.resolve(dir);
            const server = http.createServer((req, res) => {
                const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
                const file = url === '/work.ent' ? ent : path.join(root, url === '/' ? 'player.html' : url);
                if (file !== ent && !path.resolve(file).startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
                fs.readFile(file, (err, data) => {
                    if (err) { res.writeHead(404).end(); return; }
                    res.writeHead(200, { 'content-type': TYPES[path.extname(file).slice(1)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(data);
                });
            });
            await new Promise((ok) => server.listen(port, '127.0.0.1', ok));
            return { pid: 0, kill: () => server.close() };
        },
        load: "fetch('/work.ent').then((r) => r.blob()).then((b) => window.openEnt(new File([b], 'work.ent'))).then(() => !!window.entryAccel)",
        loaded: '!!(window.entryAccel && window.entryAccel.player.vm)',
    },
};

const BUTTON_BITS = { left: 1, right: 2, middle: 4 };

// a hidden browser refuses the pointer lock and a visible one would take the user's cursor: the page gets a stand-in, and the pointer's
// movement is sent as movementX / movementY. The frame counter tells how many screens a second the browser really gave the page
const STAND_IN = `(() => {
    let held = null;
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => held });
    Element.prototype.requestPointerLock = function () { held = this; setTimeout(() => document.dispatchEvent(new Event('pointerlockchange'))); return Promise.resolve(); };
    document.exitPointerLock = () => { if (held) { held = null; setTimeout(() => document.dispatchEvent(new Event('pointerlockchange'))); } };
    let frames = 0;
    const count = () => { frames++; requestAnimationFrame(count); };
    requestAnimationFrame(count);
    window.__frames = () => frames;
    // as in the screenless run: the runtime keeps this function, its numbers are set when the run starts
    let random = Math.random;
    Math.random = () => random();
    window.__seed = (f) => { random = f; };
})()`;

/** `window`: show it (falls back to hidden when none can open). `live`: the page keeps its own clock, so speed can be measured */
export async function openBrowser(kind, dir, options) {
    try {
        return await open(kind, dir, options);
    } catch (e) {
        // whichever way was tried, the other one gets a go: a page that will not start hidden often starts in a window, and the reverse
        if (options.signal?.aborted || !/browser did not open|page did not start/.test(e.message)) throw e;
        const engine = await open(kind, dir, { ...options, window: !options.window }).catch(() => { throw e; });
        engine.fallback = options.window ? 'no window could open: hidden browser used' : 'the hidden browser did not start the page: a window was opened';
        return engine;
    }
}

async function open(kind, dir, { project, files, begin, signal, window: shown = false, live = false, seed }) {
    const side = SIDES[kind];
    const work = tempDir(`${product.cmd}-vm-`);
    const ent = path.join(work, 'work.ent');
    writeEnt(ent, project, files);
    const port = await freePort();
    const profile = tempDir(`${product.cmd}-vmb-`);
    let server;
    let browser;
    let ws;
    let asker;
    const errors = [];
    const take = (list) => { for (const e of list ?? []) if (!errors.includes(e)) errors.push(e); };
    let closing;
    const cleanup = () => (closing ??= shut());
    const shut = async () => {
        clearInterval(asker);
        // ask the browser to quit first: its launcher process can exit while the real ones keep running
        let quit = false;
        try {
            if (ws && ws.readyState === 1) {
                const ended = new Promise((r) => ws.addEventListener('close', () => { quit = true; r(); }));
                ws.send(JSON.stringify({ id: 999999, method: 'Browser.close' }));
                let guard;
                await Promise.race([ended, new Promise((r) => { guard = setTimeout(r, 1500); })]);
                clearTimeout(guard);
            }
        } catch { /* gone */ }
        try { ws?.close(); } catch { /* gone */ }
        for (const p of [browser]) {
            if (!p?.pid) continue;
            // one that quit by itself took its processes with it: `taskkill` would cost half a second for nothing
            if (quit) continue;
            if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
            else p.kill();
        }
        if (server?.pid && process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
        else try { server?.kill(); } catch { /* gone */ }
        // a browser that did not quit by itself: whatever still carries this run's profile folder (the search costs over a second)
        if (!quit && process.platform === 'win32') {
            spawnSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${path.basename(profile)}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`], { stdio: 'ignore' });
        }
        for (let i = 0; i < 40; i++) {
            try {
                fs.rmSync(profile, { recursive: true, force: true });
                fs.rmSync(work, { recursive: true, force: true });
                break;
            } catch {
                await sleep(50);
            }
        }
    };
    try {
        try {
            server = await side.serve(dir, ent, port);
        } catch (e) {
            server = e.server ? { pid: e.server.pid, kill: () => e.server.kill() } : null;
            throw e;
        }
        browser = spawn(findBrowser(), [
            ...(shown ? ['--disable-backgrounding-occluded-windows'] : ['--headless=new']), ...PRIVATE_BROWSER, '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1280,800', '--no-first-run',
            '--no-default-browser-check', '--mute-audio', '--disable-extensions', '--js-flags=--max-old-space-size=3072',
            '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
            '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
            '--proxy-server=127.0.0.1:9', '--proxy-bypass-list=127.0.0.1;localhost', 'about:blank',
        ], { stdio: 'ignore' });
        let wsUrl;
        for (let i = 0; !wsUrl; i++) {
            try {
                const [p, r] = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split(/\r?\n/);
                if (p && r) wsUrl = `ws://127.0.0.1:${p}${r}`;
            } catch { /* not written yet */ }
            if (!wsUrl && i > 300) throw new Error('browser did not open');
            if (!wsUrl) await sleep(50);
        }
        ws = new WebSocket(wsUrl);
        await new Promise((ok, no) => { ws.addEventListener('open', ok); ws.addEventListener('error', no); });
        // from here the browser closes cleanly, so a cancelled start need not finish
        const rest = async () => {
        signal?.throwIfAborted();
        let seq = 0;
        let session;
        const pending = new Map();
        ws.addEventListener('message', (m) => {
            const d = JSON.parse(m.data);
            if (d.id) { pending.get(d.id)?.(d); pending.delete(d.id); }
            else if (d.method === 'Runtime.exceptionThrown') take([String(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text).split('\n')[0]]);
        });
        ws.addEventListener('close', () => { for (const done of pending.values()) done({ error: { message: 'the page was closed' } }); pending.clear(); });
        const send = (method, params = {}) => new Promise((ok, no) => {
            if (ws.readyState !== 1) { no(new Error(`${method}: the page was closed`)); return; }
            const id = ++seq;
            pending.set(id, (d) => (d.error ? no(new Error(`${method}: ${d.error.message}`)) : ok(d.result)));
            ws.send(JSON.stringify({ id, method, params, sessionId: session }));
        });
        // the tab the browser opened with serves: a second one only costs time
        const first = (await send('Target.getTargets')).targetInfos.find((t) => t.type === 'page');
        const targetId = first?.targetId ?? (await send('Target.createTarget', { url: 'about:blank' })).targetId;
        session = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
        for (const domain of ['Runtime', 'Page']) await send(`${domain}.enable`);
        await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
        await send('Page.addScriptToEvaluateOnNewDocument', { source: STAND_IN });
        await send('Page.navigate', { url: `http://127.0.0.1:${port}${side.page}` });
        const evaluate = async (expression) => {
            const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
            if (r.exceptionDetails) throw new Error(String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text).split('\n')[0]);
            return r.result.value;
        };
        const until = async (expression, what) => {
            for (let i = 0; ; i++) {
                if (await evaluate(expression).catch(() => false)) return;
                if (i > 300) throw new Error(`${kind} page did not start (${what})`);
                await sleep(100);
            }
        };
        await until(side.ready, 'page');
        if (side.load) {
            await evaluate(side.load);
            await until(side.loaded, 'work');
        }
        await evaluate(fs.readFileSync(SHEET, 'utf8'));
        // tessvm asks the viewer before it grabs the pointer (the Cojam accelerator just does); a check run has nobody to ask, so that one question is answered yes
        signal?.throwIfAborted();
        if (kind === 'tess') {
            const answer = "(() => { for (const card of document.querySelectorAll('.tessvm-permit-card')) if (/마우스 잠금/.test(card.textContent)) card.querySelector('.tessvm-permit-allow')?.click(); })()";
            asker = setInterval(() => evaluate(answer).catch(() => {}), 200);
        }
        const rect = async () => evaluate('(() => { const r = document.querySelector("canvas").getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()');
        const fns = (names, full) => `(${shape})((${side.rt.collect})(${side.vm}, ${JSON.stringify(names ?? null)}), ${!!full})`;
        const pullErrors = async () => take(await evaluate(`(${side.rt.errorsOf})(${side.vm})`).catch(() => []));
        const toPage = ({ x, y, width, height }, sx, sy) => [x + ((sx + 240) / 480) * width, y + ((135 - sy) / 270) * height];
        let held = 0;
        let at = null; // where the pointer is, in page pixels
        const stepped = kind === 'accel' && !live;
        const frameMs = stepped ? await evaluate(`${side.vm}.frameMs`) : 0;
        let owed = 0;
        const step = (ticks) => evaluate(`(() => { const p = window.entryAccel.player; for (let i = 0; i < ${ticks} && p.vm.running; i++) { p.bridge.tick(); p.extras?.frame(); window.kwTick?.(); } p.draw(); })()`);
        return {
            errors,
            outside: [],
            sleep,
            evaluate,
            realtime: !stepped,
            async call(fn, ...args) {
                // the accelerator: the player's own ticking off (its loop only redraws), the timer counting frames, ticks run by advance()
                if (fn === 'start') {
                    if (seed !== undefined) await evaluate(`window.__seed((${seeded})(${Number(seed)}))`);
                    // arm and start in one go: no tick can run between
                    const armed = begin ? `(${side.rt.arm})(${side.vm}, ${JSON.stringify(begin)}, ${side.rt.assign});` : '';
                    if (kind === 'accel' && live) return evaluate(`(() => { ${armed} window.entryAccel.player.start(); })()`);
                    return evaluate(stepped ? `(() => { ${armed} const p = window.entryAccel.player; p.advance = () => 0; p.turbo = false; p.vm.frameClock = true; p.start(); })()` : `(() => { ${armed} window.tessvm.start(); })()`);
                }
                if (fn === 'stop') { await pullErrors(); return evaluate('window.tessvm.stop()'); }
                if (fn === 'state') { await pullErrors(); return evaluate(fns(args[0], args[1])); }
                if (fn === 'set') return evaluate(`(${side.rt.assign})(${side.vm}, ${JSON.stringify(args[0])}, ${JSON.stringify(args[1])}, ${JSON.stringify(args[2] ?? null)})`);
                if (fn === 'sheet') return evaluate(`kwSheet(${JSON.stringify(args[0])}, ${JSON.stringify(args[1] ?? null)})`);
                throw new Error(`${kind}: no ${fn}`);
            },
            resume: async () => {},
            frames: () => evaluate('window.__frames()'),
            async advance(seconds) {
                if (!stepped) return sleep(seconds * 1000);
                owed += seconds * 1000;
                const ticks = Math.floor(owed / frameMs + 1e-6);
                owed -= ticks * frameMs;
                return step(ticks);
            },
            async shot() {
                const clip = await rect();
                const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } });
                return Buffer.from(data, 'base64');
            },
            async key(type, code, key) {
                await send('Input.dispatchKeyEvent', { type: type === 'down' ? 'rawKeyDown' : 'keyUp', windowsVirtualKeyCode: code, code: key, key });
            },
            async mouse(type, x, y, button = 'left') {
                if (type === 'wheel') {
                    // here x, y are notches (up positive) and the pointer stays where it was
                    const [ax, ay] = at ?? [1, 1];
                    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: ax, y: ay, deltaX: x * 100, deltaY: -y * 100, buttons: held });
                    return;
                }
                const box = await rect();
                const [px, py] = toPage(box, x, y);
                const bit = BUTTON_BITS[button];
                at ??= [box.x + box.width / 2, box.y + box.height / 2];
                // under a lock the pointer does not travel: the page is told how far it moved (the browser's own move would count twice)
                const moveTo = async () => {
                    const moved = await evaluate(`(() => { const e = document.pointerLockElement; if (e) e.dispatchEvent(new MouseEvent('mousemove', { movementX: ${px - at[0]}, movementY: ${py - at[1]}, buttons: ${held}, bubbles: true })); return !!e; })()`);
                    if (!moved) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py, buttons: held });
                };
                if (type === 'down') {
                    await moveTo();
                    held |= bit;
                    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: px, y: py, button, buttons: held, clickCount: 1 });
                } else if (type === 'up') {
                    held &= ~bit;
                    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: px, y: py, button, buttons: held, clickCount: 1 });
                } else await moveTo();
                at = [px, py];
            },
            close: cleanup,
        };
        };
        return await (signal ? Promise.race([rest(), whenAborted(signal)]) : rest());
    } catch (e) {
        await cleanup();
        throw e;
    }
}
