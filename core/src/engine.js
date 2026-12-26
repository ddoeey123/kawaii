// Runs the engine that ships inside the installed Entry offline app (app.asar) in a headless
// Edge/Chrome. Nothing is downloaded and no request leaves the machine.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { product } from './product.js';
import { seeded } from './runner/shape.js';

const env = process.env;
const first = (list) => list.find((p) => p && fs.existsSync(p)) ?? null;

export const findApp = () => env.KW_NO_APP ? null : first([
    env.ENTRY_ASAR,
    'C:/Entry/resources/app.asar',
    env.LOCALAPPDATA && `${env.LOCALAPPDATA}/Programs/Entry/resources/app.asar`,
    env.ProgramFiles && `${env.ProgramFiles}/Entry/resources/app.asar`,
    env['ProgramFiles(x86)'] && `${env['ProgramFiles(x86)']}/Entry/resources/app.asar`,
    '/Applications/Entry.app/Contents/Resources/app.asar',
]);

// Chrome first; Edge (which Windows ships with) when there is no Chrome
export const findBrowser = () => first([
    env.KW_BROWSER,
    env.ProgramFiles && `${env.ProgramFiles}/Google/Chrome/Application/chrome.exe`,
    env['ProgramFiles(x86)'] && `${env['ProgramFiles(x86)']}/Google/Chrome/Application/chrome.exe`,
    env.LOCALAPPDATA && `${env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    env['ProgramFiles(x86)'] && `${env['ProgramFiles(x86)']}/Microsoft/Edge/Application/msedge.exe`,
    env.ProgramFiles && `${env.ProgramFiles}/Microsoft/Edge/Application/msedge.exe`,
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/chromium', '/usr/bin/chromium-browser',
]);

/** engine files fetched by `engine install`: the same entryjs build the offline app ships, no app needed */
export const engineDir = () => process.env.KW_ENGINE ?? path.join(process.env.KW_HOME ?? path.join(os.homedir(), `.${product.cmd}`), 'engine');
export const findEngineDir = () => (fs.existsSync(path.join(engineDir(), 'node_modules/entry-js/dist/entry.js')) ? engineDir() : null);

/** null when the engine can run, otherwise the reason */
export function engineUnavailable() {
    if (!findApp() && !findEngineDir()) return `Entry engine not found: run \`${product.cmd} engine install\` (or install the Entry offline app)`;
    if (!findBrowser()) return 'Chrome or Edge not found: ask the user to approve installing Chrome, then install it (or set KW_BROWSER to another Chromium browser)';
    return null;
}

/** reads engine files from a folder laid out like the app's asar */
function openDir(dir) {
    return (p) => {
        const file = path.join(dir, p);
        return fs.existsSync(file) && fs.statSync(file).isFile() ? fs.readFileSync(file) : null;
    };
}

function openAsar(file) {
    const fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(16);
    fs.readSync(fd, head, 0, 16, 0);
    const json = Buffer.alloc(head.readUInt32LE(12));
    fs.readSync(fd, json, 0, json.length, 16);
    const tree = JSON.parse(json);
    const base = 8 + head.readUInt32LE(4);
    return (p) => {
        let node = tree;
        for (const part of p.split('/').filter(Boolean)) node = node?.files?.[part];
        if (!node || node.files) return null;
        if (node.unpacked) return fs.readFileSync(path.join(`${file}.unpacked`, p));
        const buf = Buffer.alloc(node.size);
        fs.readSync(fd, buf, 0, node.size, base + Number(node.offset));
        return buf;
    };
}

const MIME = {
    '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
    '.json': 'application/json', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
};
const HOST = fileURLToPath(new URL('./host.html', import.meta.url));
export const SHEET = fileURLToPath(new URL('./sheet.js', import.meta.url));

// a fresh profile must stay nobody's: Edge otherwise signs it in with the Windows account and syncs that person's data into a temp folder.
// (one --disable-features only: a second would replace the first)
export const PRIVATE_BROWSER = ['--disable-sync', '--no-service-autorun', '--disable-features=msImplicitSignin,CalculateNativeWinOcclusion'];

const MARK = '.tool-temp';
/** a temporary folder of this tool. One that an interrupted run left behind is removed once its process is gone; unmarked ones are never touched */
export function tempDir(prefix) {
    const tmp = os.tmpdir();
    try {
        for (const name of fs.readdirSync(tmp)) {
            if (!name.startsWith(product.cmd)) continue;
            const mark = path.join(tmp, name, MARK);
            try {
                if (Date.now() - fs.statSync(mark).mtimeMs > 3600e3) process.kill(Number(fs.readFileSync(mark, 'utf8')), 0); // throws when that run is gone
            } catch (e) {
                if (e.code === 'ESRCH') fs.rmSync(path.join(tmp, name), { recursive: true, force: true });
            }
        }
    } catch { /* another run is clearing the same folder, or a file in it is still held: the next run tries again */ }
    const dir = fs.mkdtempSync(path.join(tmp, prefix));
    fs.writeFileSync(path.join(dir, MARK), String(process.pid));
    return dir;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** rejects when `signal` aborts (at once if it already has) */
export const whenAborted = (signal) => new Promise((_, no) => {
    if (signal.aborted) no(signal.reason);
    else signal.addEventListener('abort', () => no(signal.reason), { once: true });
});

// `page`: the tool's own HTML instead of the engine (drawing letters, reading a video): only a browser is needed
export async function openEngine({ project = null, files = new Map(), scale = 2, signal, seed, page = null } = {}) {
    const reason = page === null ? engineUnavailable() : findBrowser() ? null : 'Chrome or Edge not found';
    if (reason) throw new Error(reason);
    const asar = page !== null ? () => null : findApp() ? openAsar(findApp()) : openDir(findEngineDir());
    const server = http.createServer((req, res) => {
        const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
        let body = null;
        if (page !== null) body = p === '/tool.html' ? Buffer.from(page) : files.get(p.slice(1)) ?? null;
        else if (p === '/src/main/views/kawai.html') body = fs.readFileSync(HOST);
        else if (p === '/src/main/views/sheet.js') body = fs.readFileSync(SHEET);
        else if (p === '/project.json') body = Buffer.from(JSON.stringify(project));
        else if (p.includes('/temp/')) body = files.get(p.slice(p.indexOf('temp/'))) ?? null;
        else if (!p.includes('..')) body = asar(p) ?? asar(`/node_modules${p}`);
        if (!body) {
            res.writeHead(404);
            return res.end();
        }
        res.writeHead(200, { 'content-type': MIME[path.extname(p).toLowerCase()] ?? 'application/octet-stream', ...(p.includes('node_modules') || p.includes('/vendor/') || p.includes('/renderer/') ? { 'cache-control': 'max-age=86400' } : {}) });
        res.end(body);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${server.address().port}`;

    const profile = tempDir(`${product.cmd}-`);
    const browser = spawn(findBrowser(), [
        '--headless=new', ...PRIVATE_BROWSER, '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1600,900',
        '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required',
        '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--js-flags=--max-old-space-size=3072',
        '--disable-backgrounding-occluded-windows', '--disable-extensions', '--mute-audio',
        // nothing may leave the machine: every outside address fails at once, the local server is reached directly
        '--proxy-server=127.0.0.1:9', '--proxy-bypass-list=127.0.0.1;localhost',
        'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'] });

    let ws;
    let session;
    const cleanup = async () => {
        server.close();
        server.closeAllConnections();
        // ask the browser to quit first: its launcher process can exit while the real one keeps running
        let quit = false;
        try {
            if (ws) {
                // a page frozen by `advance` would not answer: let its clock run again first
                ws.send(JSON.stringify({ id: 999998, method: 'Emulation.setVirtualTimePolicy', params: { policy: 'advance' }, sessionId: session }));
                const ended = new Promise((r) => ws.addEventListener('close', () => { quit = true; r(); }));
                ws.send(JSON.stringify({ id: 999999, method: 'Browser.close' }));
                let guard;
                await Promise.race([ended, new Promise((r) => { guard = setTimeout(r, 1500); })]);
                clearTimeout(guard);
            }
        } catch {
            // already gone
        }
        ws?.close();
        // on Windows kill() leaves the renderer processes behind (one that quit by itself took them with it)
        if (quit) { /* nothing left to stop */ }
        else if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(browser.pid), '/T', '/F'], { stdio: 'ignore' });
        else browser.kill();
        for (let i = 0; i < 40; i++) {
            try {
                fs.rmSync(profile, { recursive: true, force: true });
                break;
            } catch {
                // the browser still holds its profile; try again
                await sleep(50);
            }
        }
    };

    try {
        // the browser writes its debug address into the profile; stderr is not reliable (it stays empty when started from some shells)
        const wsUrl = await new Promise((resolve, reject) => {
            const began = Date.now();
            const poll = setInterval(() => {
                try {
                    const [port, route] = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split(/\r?\n/);
                    if (port && route) {
                        clearInterval(poll);
                        resolve(`ws://127.0.0.1:${port}${route}`);
                    }
                } catch {
                    // not written yet
                }
                if (Date.now() - began > 30000) {
                    clearInterval(poll);
                    reject(new Error('browser did not open: no debug port after 30 s. Run it from PowerShell (a Git Bash shell can block it), then try again.'));
                }
            }, 50);
        });
        ws = new WebSocket(wsUrl);
        await new Promise((r, j) => {
            ws.addEventListener('open', r);
            ws.addEventListener('error', j);
        });
        // from here the browser closes cleanly, so a cancelled start need not finish
        const rest = async () => {
        signal?.throwIfAborted();

        let seq = 0;
        let budget = null;
        const pending = new Map();
        const errors = [];
        const outside = [];
        ws.addEventListener('message', (m) => {
            const d = JSON.parse(m.data);
            if (d.id) {
                pending.get(d.id)?.(d);
                pending.delete(d.id);
            } else if (d.method === 'Runtime.exceptionThrown') {
                const e = d.params.exceptionDetails;
                errors.push(String(e.exception?.description ?? e.text).split('\n')[0]);
            } else if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') {
                errors.push(d.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 200));
            } else if (d.method === 'Emulation.virtualTimeBudgetExpired') {
                budget?.();
            } else if (d.method === 'Network.requestWillBeSent') {
                const url = d.params.request.url;
                if (!url.startsWith(origin) && !/^(data|blob):/.test(url)) outside.push(url);
            }
        });
        const send = (method, params = {}) => new Promise((resolve, reject) => {
            const id = ++seq;
            pending.set(id, (d) => (d.error ? reject(new Error(`${method}: ${d.error.message}`)) : resolve(d.result)));
            ws.send(JSON.stringify({ id, method, params, sessionId: session }));
        });

        // the tab the browser opened with serves: a second one only costs time
        const first = (await send('Target.getTargets')).targetInfos.find((t) => t.type === 'page');
        const targetId = first?.targetId ?? (await send('Target.createTarget', { url: 'about:blank' })).targetId;
        session = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
        for (const domain of ['Runtime', 'Network', 'Page']) await send(`${domain}.enable`);
        await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: scale, mobile: false });
        await send('Page.navigate', { url: `${origin}${page === null ? '/src/main/views/kawai.html' : '/tool.html'}` });

        const evaluate = async (expression) => {
            const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
            if (r.exceptionDetails) {
                throw new Error(String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text).split('\n')[0]);
            }
            return r.result.value;
        };
        // a capture of the stopped page can wait for a frame that never comes (seen with many browsers running; one more tick
        // does not free it): let the clock run until the picture is taken
        const capture = async (params) => {
            const taken = send('Page.captureScreenshot', params);
            const within = (ms) => {
                let timer;
                return Promise.race([taken, new Promise((r) => { timer = setTimeout(r, ms); })]).finally(() => clearTimeout(timer));
            };
            let shot = await within(5000);
            if (!shot) {
                await send('Emulation.setVirtualTimePolicy', { policy: 'advance' });
                shot = await within(25000);
                await send('Emulation.setVirtualTimePolicy', { policy: 'pause' });
            }
            if (!shot) throw new Error('no screenshot: the browser drew no frame for 30 s. run it again');
            return Buffer.from(shot.data, 'base64');
        };
        for (let i = 0; ; i++) {
            const state = await evaluate('window.__error || window.__ready || false').catch(() => false);
            if (state === true) break;
            if (state || i > 200) throw new Error(`engine did not start: ${state || 'timeout'}`);
            await sleep(100);
        }
        if (project) await evaluate('kw.load()');
        // where a run error happened: the engine hands its error handler the block and the object that ran it
        if (project) await evaluate(`(() => { const o = Entry.Utils.stopProjectWithToast; window.__sites = []; if (!o) return; Entry.Utils.stopProjectWithToast = function (scope, message, error) { try { window.__sites.push({ id: scope.block.id, type: scope.block.type, object: scope.entity.parent.name, message: String(error && error.message || message || '') }); } catch (x) { /* keep the engine's own handling */ } return o.apply(this, arguments); }; })()`).catch(() => {});

        // a check run: the same random numbers from the same seed, set when the run starts
        const call = (fn, ...args) => evaluate(`${fn === 'start' && seed !== undefined ? `Math.random = (${seeded})(${Number(seed)}), ` : ''}kw.${fn}(${args.map((a) => JSON.stringify(a)).join(',')})`);
        return {
            errors,
            outside,
            evaluate,
            call,
            sleep,
            /** [{ id, type, object, message }] of the run errors the engine stopped on */
            sites: () => evaluate('window.__sites || []').catch(() => []),
            /** let the page clock run in real time again (needed for anything that waits on image loads) */
            resume: () => send('Emulation.setVirtualTimePolicy', { policy: 'advance' }),
            /** run the page `seconds` of its own time at full speed (timers, ticks, Date all follow); the page is frozen between calls */
            async advance(seconds) {
                const done = new Promise((r) => { budget = r; });
                await send('Emulation.setVirtualTimePolicy', { policy: 'advance', budget: Math.round(seconds * 1000) });
                let guard;
                await Promise.race([done, new Promise((r) => { guard = setTimeout(r, seconds * 1000 + 15000); })]);
                clearTimeout(guard);
                budget = null;
            },
            /** PNG of the stage only */
            async shot() {
                const clip = await call('stageRect');
                return capture({ format: 'png', clip: { ...clip, scale: 1 } });
            },
            /** PNG of the whole editor */
            screen: () => capture({ format: 'png' }),
            /** keyboard input as page events too (the browser's input path waits for a frame the stopped page clock never draws: `--keys` with `--shot` hung) */
            key(type, code, key) {
                return call('key', type, code, key);
            },
            /** pointer input as page events: the browser's own input path waits on frames the stopped page clock never draws */
            mouse(type, x, y, button) {
                if ((button && button !== 'left') || type === 'wheel') throw new Error('the normal engine has no right/middle button or wheel: use --runner tess|accel');
                return call('pointer', type, x, y);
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
