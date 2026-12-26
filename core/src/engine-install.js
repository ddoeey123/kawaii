// Fetches the engine the Entry offline app ships (same entryjs build), so the app need not be installed.
// Only what the headless host loads is kept (~160 MB of the ~800 MB repositories).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { untar } from './ent.js';
import { engineDir, findEngineDir } from './engine.js';

const OFFLINE = { repo: 'https://github.com/entrylabs/entry-offline', tag: 'v2.1.36' };
const ENTRYJS = { repo: 'https://github.com/entrylabs/entryjs', branch: 'dist/offline_v2.1.36' };
const TOOL = { repo: 'https://github.com/entrylabs/entry-tool', branch: 'dist/20231026' };
const PACKAGES = [['lodash@4', 'lodash'], ['jquery@3', 'jquery'], ['@entrylabs/legacy-video', '@entrylabs/legacy-video']];
const win = process.platform === 'win32';

function run(cmd, args, cwd) {
    const r = spawnSync(cmd, args, { cwd, stdio: ['ignore', 'ignore', 'inherit'], shell: win && cmd === 'npm' });
    if (r.status !== 0) throw new Error(`${cmd} ${args.slice(0, 2).join(' ')} failed${r.error ? `: ${r.error.message}` : ''} (are git, npm and the network available?)`);
}

/** shallow, blobless clone of one branch with only the listed paths checked out, without .git */
function fetchPaths(repo, ref, paths, dest) {
    run('git', ['-c', 'advice.detachedHead=false', 'clone', '-q', '--depth', '1', '--filter=blob:none', '--sparse', '-b', ref, repo, dest]);
    if (paths) run('git', ['-C', dest, 'sparse-checkout', 'set', '--no-cone', ...paths]);
    else run('git', ['-C', dest, 'sparse-checkout', 'disable']);
    fs.rmSync(path.join(dest, '.git'), { recursive: true, force: true });
}

/** rename, or copy when Windows refuses (a virus scanner still reading the fresh files: EPERM) */
export function move(from, to, rename = fs.renameSync) {
    try {
        rename(from, to);
    } catch (e) {
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
        try {
            fs.cpSync(from, to, { recursive: true });
        } catch (failed) {
            fs.rmSync(to, { recursive: true, force: true }); // half a copy must not pass for an install
            throw failed;
        }
        try { fs.rmSync(from, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* cleared by the next install */ }
    }
}

export function installEngine(log = console.log) {
    if (findEngineDir()) return `engine already installed: ${engineDir()}`;
    const dir = engineDir();
    const part = `${dir}.part`;
    fs.rmSync(part, { recursive: true, force: true });
    fs.mkdirSync(path.join(part, 'node_modules'), { recursive: true });
    log('fetching entryjs (the engine)...');
    fetchPaths(ENTRYJS.repo, ENTRYJS.branch, ['/dist/', '/extern/util/', '/extern/lang/', '/extern/blockly/', '/images/', '/package.json'], path.join(part, 'node_modules/entry-js'));
    log('fetching entry-tool...');
    fetchPaths(TOOL.repo, TOOL.branch, null, path.join(part, 'node_modules/entry-tool'));
    log('fetching the offline app resources (fonts, images, languages)...');
    const tmp = path.join(part, 'offline');
    const res = 'src/renderer/resources';
    fetchPaths(OFFLINE.repo, OFFLINE.tag, [`/${res}/*.js`, ...['fonts', 'images', 'lang', 'modal', 'paint', 'styles', 'vendor'].map((d) => `/${res}/${d}/`)], tmp);
    fs.mkdirSync(path.join(part, 'src/renderer'), { recursive: true });
    move(path.join(tmp, res), path.join(part, res));
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    log('fetching lodash, jquery, legacy-video from npm...');
    const pack = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-'));
    try {
        for (const [spec, name] of PACKAGES) {
            const out = spawnSync('npm', ['pack', spec, '--silent', '--pack-destination', pack], { encoding: 'utf8', shell: win });
            if (out.status !== 0) throw new Error(`npm pack ${spec} failed (is the network available?)`);
            const file = path.join(pack, out.stdout.trim().split('\n').pop());
            const to = path.join(part, 'node_modules', name);
            for (const [name2, body] of untar(zlib.gunzipSync(fs.readFileSync(file)))) {
                const target = path.join(to, name2.replace(/^package\//, ''));
                fs.mkdirSync(path.dirname(target), { recursive: true });
                fs.writeFileSync(target, body);
            }
        }
    } finally {
        fs.rmSync(pack, { recursive: true, force: true });
    }
    fs.rmSync(dir, { recursive: true, force: true });
    move(part, dir);
    return `engine installed: ${dir}`;
}
