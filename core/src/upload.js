// `login` / `upload`: putting a work on playentry.org with a browser profile that belongs to this tool alone. The person signs in there
// once, in a window the tool does not control; upload then drives the site's own editor. No password or token passes through the tool.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { findBrowser, PRIVATE_BROWSER } from './engine.js';
import { readEnt } from './ent.js';
import { limitNote } from './limits.js';
import { product } from './product.js';

const SITE = 'https://playentry.org';
// one folder per browser: Chrome cannot read the cookies Edge wrote, and the reverse
export const profileDir = (exe = findBrowser()) => path.join(process.env.KW_HOME ?? path.join(os.homedir(), `.${product.cmd}`), /msedge|Microsoft Edge/i.test(exe ?? '') ? 'entry-profile' : 'entry-profile-chrome');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// --restore-last-session keeps a sign-in that would otherwise end when the window closes
const common = (profile) => {
    const exe = findBrowser();
    if (!exe) throw new Error('Chrome or Edge not found: ask the user to approve installing Chrome, then install it (or set KW_BROWSER to another Chromium browser)');
    fs.mkdirSync(profile, { recursive: true });
    return [exe, [`--user-data-dir=${profile}`, ...PRIVATE_BROWSER, '--restore-last-session', '--no-first-run', '--no-default-browser-check', '--disable-background-mode', '--disable-extensions']];
};

/** an ordinary window on the sign-in page: nothing is attached to it, so the tool cannot see what is typed */
export function login({ site = SITE, profile = profileDir() } = {}) {
    const [exe, flags] = common(profile);
    spawn(exe, [...flags, '--new-window', `${site}/signin`], { detached: true, stdio: 'ignore' }).unref();
}

/** the tool's own browser, driven over the DevTools protocol */
export async function launch({ profile = profileDir(), hidden = false, wait = 600e3 } = {}) {
    const [exe, flags] = common(profile);
    const portFile = path.join(profile, 'DevToolsActivePort');
    fs.rmSync(portFile, { force: true });
    const child = spawn(exe, [...flags, ...(hidden ? ['--headless=new'] : []), '--remote-debugging-port=0', '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
    const exited = new Promise((r) => child.once('exit', r));
    let address;
    for (let i = 0; !address; i++) {
        try {
            const [port, route] = fs.readFileSync(portFile, 'utf8').split(/\r?\n/);
            if (port && route) address = `ws://127.0.0.1:${port}${route}`;
        } catch { /* not written yet */ }
        if (address) break;
        if (i > 300) throw new Error(`the browser did not open: if the ${product.cmd} sign-in window is still open, close it and run this again`);
        await sleep(100);
    }
    const ws = new WebSocket(address);
    await new Promise((ok, no) => { ws.addEventListener('open', ok); ws.addEventListener('error', no); });

    let seq = 0;
    let session;
    let quiet = Date.now();
    const pending = new Map();
    const open = new Set();
    const watchers = new Set();
    const send = (method, params = {}) => new Promise((ok, no) => {
        if (ws.readyState !== 1) return no(new Error(`${method}: the browser window was closed`));
        const id = ++seq;
        pending.set(id, (d) => (d.error ? no(new Error(`${method}: ${d.error.message}`)) : ok(d.result)));
        ws.send(JSON.stringify({ id, method, params, sessionId: session }));
    });
    ws.addEventListener('message', (m) => {
        const d = JSON.parse(m.data);
        if (d.id) { pending.get(d.id)?.(d); pending.delete(d.id); return; }
        if (d.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: d.params.type === 'beforeunload' }).catch(() => {});
        if (d.method === 'Network.requestWillBeSent') { open.add(d.params.requestId); quiet = Date.now(); }
        if (d.method === 'Network.loadingFinished' || d.method === 'Network.loadingFailed') { open.delete(d.params.requestId); quiet = Date.now(); }
        for (const w of watchers) w(d);
    });
    ws.addEventListener('close', () => { for (const done of pending.values()) done({ error: { message: 'the browser window was closed' } }); pending.clear(); });

    const close = async () => {
        session = undefined;
        // quitting by itself writes the sign-in to disk; killing does not
        await send('Browser.close').catch(() => {});
        let timer;
        const late = await Promise.race([exited.then(() => false), new Promise((r) => { timer = setTimeout(r, 8000, true); })]);
        clearTimeout(timer);
        ws.close();
        if (late) {
            if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
            else child.kill();
        }
    };

    try {
        const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
        for (const t of (await send('Target.getTargets')).targetInfos) {
            if (t.type === 'page' && t.targetId !== targetId) await send('Target.closeTarget', { targetId: t.targetId }).catch(() => {});
        }
        session = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
        for (const domain of ['Page', 'Network']) await send(`${domain}.enable`);
    } catch (e) {
        await close();
        throw e;
    }

    const evaluate = async (expression) => {
        const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
        if (r.exceptionDetails) throw new Error(String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text).split('\n')[0]);
        return r.result.value;
    };
    const until = async (expression, what) => {
        for (const end = Date.now() + wait; ;) {
            const value = await evaluate(expression).catch((e) => { if (ws.readyState !== 1) throw e; return false; });
            if (value) return value;
            if (Date.now() > end) throw new Error(`gave up waiting for ${what}`);
            await sleep(200);
        }
    };
    return {
        send, evaluate, until, close,
        async goto(url) {
            await send('Page.navigate', { url });
            await until(`location.href.startsWith(${JSON.stringify(new URL(url).origin)}) && document.readyState !== 'loading'`, url);
        },
        /** waits until nothing has been loading for a while (at most `max`: some pages never stop) */
        async settle(still = 2000, max = 60e3) {
            for (const end = Date.now() + max; Date.now() < end && (open.size || Date.now() - quiet < still);) await sleep(200);
        },
        /** the body of the next finished request whose address matches; call before the action that sends it */
        next(pattern, what) {
            return new Promise((ok, no) => {
                const mine = new Map();
                let timer;
                const done = (f, v) => { clearTimeout(timer); watchers.delete(watch); f(v); };
                const watch = (d) => {
                    const p = d.params;
                    if (d.method === 'Network.requestWillBeSent' && pattern.test(p.request.url) && p.request.method === 'POST') mine.set(p.requestId, 0);
                    if (d.method === 'Network.responseReceived' && mine.has(p.requestId)) mine.set(p.requestId, p.response.status);
                    if (d.method === 'Network.loadingFailed' && mine.has(p.requestId)) done(no, new Error(`${what} failed: ${p.errorText}`));
                    if (d.method === 'Network.loadingFinished' && mine.has(p.requestId)) {
                        const status = mine.get(p.requestId);
                        if (status !== 200) done(no, new Error(`${what} failed: HTTP ${status}`));
                        else send('Network.getResponseBody', { requestId: p.requestId }).then((r) => done(ok, r.body), () => done(ok, ''));
                    }
                };
                timer = setTimeout(() => done(no, new Error(`gave up waiting for ${what}`)), wait);
                watchers.add(watch);
            });
        },
    };
}

const SIGNED_IN = `(() => { const u = JSON.parse(document.getElementById('__NEXT_DATA__').textContent).props?.pageProps?.initialState?.common?.user; return u ? String(u.nickname || u.username || '') || 'signed in' : ''; })()`;

// the editor makes a file input and clicks it without putting it on the page: keep it, give it a name, open no file dialog
const PREPARE = `(() => {
  const click = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function () {
    if (this.type !== 'file') return click.apply(this, arguments);
    this.id = 'kw-file';
    if (!this.isConnected) { this.style.display = 'none'; document.body.appendChild(this); }
  };
  // "restore the unsaved work?" from an earlier run: no
  [...document.querySelectorAll('button,a')].find((b) => b.textContent.trim() === '아니오')?.click();
  Entry.container.objects_[0] && (Entry.container.objects_[0].__kwOld = true);
  return true;
})()`;

const choose = (button, item) => `(async () => {
  [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '${button}')?.click();
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setTimeout(r, 100));
    const found = [...document.querySelectorAll('[class*=tooltip_inner] > *')].find((e) => e.textContent.trim() === '${item}');
    if (found) { found.click(); return true; }
  }
  return false;
})()`;

const stored = (id) => `(async () => {
  const token = document.querySelector('meta[name="csrf-token"]')?.content ?? '';
  const r = await fetch('/graphql/SELECT_PROJECT', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', 'csrf-token': token },
    body: JSON.stringify({ query: 'query SELECT_PROJECT($id: ID!) { project(id: $id) { id name isopen } }', variables: { id: '${id}' } }) });
  return (await r.json()).data?.project ?? null;
})()`;

/** what to tell about `isopen` as the site answers it */
export const visibility = (isopen) => (isopen === false ? '비공개' : isopen === true ? '공개 (not private)' : 'could not read whether it is private: check on the page');

/** uploads `ent` and saves it as a private work: { id, url, user, isopen, note } */
export async function upload(ent, { site = SITE, profile = profileDir(), hidden = false, wait = 600e3 } = {}) {
    const file = path.resolve(ent);
    const { project, files } = readEnt(file);
    // as a set of names: the editor lists objects scene by scene, a file need not
    const names = JSON.stringify(project.objects.map((o) => o.name).sort());
    const page = await launch({ profile, hidden, wait });
    const note = limitNote(project, files);
    let imported = false;
    try {
        await page.goto(`${site}/ws/new`);
        await page.until(`!!(window.Entry?.container?.objects_?.length && document.getElementById('__NEXT_DATA__'))`, 'the editor');
        const user = await page.evaluate(SIGNED_IN);
        if (!user) throw new Error(`not signed in to playentry.org in ${product.cmd}'s browser: run \`${product.cmd} login\`, let the user sign in there, close that window, then upload again`);
        await page.settle();
        await page.evaluate(PREPARE);
        if (!await page.evaluate(choose('file', '오프라인 작품 불러오기'))) throw new Error('the editor\'s file menu has no 오프라인 작품 불러오기: the site may have changed');
        await page.until(`!!document.getElementById('kw-file')`, 'the file input');
        const { result } = await page.send('Runtime.evaluate', { expression: `document.getElementById('kw-file')` });
        await page.send('DOM.setFileInputFiles', { files: [file], objectId: result.objectId });
        imported = true;
        await page.until(`!Entry.container.objects_[0]?.__kwOld && JSON.stringify(Entry.container.objects_.map((o) => o.name).sort()) === ${JSON.stringify(names)}`, 'the work to load in the editor');
        await page.settle();
        // an import that already made the work (its address has the id) is saved by an update: a late create must not pass for it
        const made = await page.evaluate(`/[0-9a-f]{24}/.test(location.pathname)`);
        const answer = page.next(made ? /\/graphql\/UPDATE_PROJECT/ : /\/graphql\/(UPDATE|CREATE)_PROJECT/, 'saving');
        answer.catch(() => {});
        if (!await page.evaluate(choose('save', '저장하기'))) throw new Error('the editor\'s save menu has no 저장하기: the site may have changed');
        const body = await answer;
        const refused = /"errors"\s*:\s*\[\s*\{[^}]*?"message"\s*:\s*"([^"]*)"/.exec(body)?.[1];
        if (refused !== undefined) throw new Error(`Entry refused the save: ${refused}`);
        const id = await page.until(`(location.pathname.match(/[0-9a-f]{24}/) || [''])[0]`, 'the saved work\'s address');
        await page.settle();
        const info = await page.evaluate(stored(id)).catch(() => null);
        return { id, url: `${site}/project/${id}`, user, isopen: info?.isopen ?? null, note };
    } catch (e) {
        // once the file is in, the site may already hold a copy: uploading again could make a second one
        if (imported) e.message += '\nthe work may already be on the account: look at 내 작품 before uploading again';
        // an over-limit work is the one most likely to fail: say so
        if (note) e.message += `\n${note}`;
        throw e;
    } finally {
        await page.close();
    }
}
