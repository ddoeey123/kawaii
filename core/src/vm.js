// Optional faster runtimes for works the normal engine cannot run in useful time: tessvm (MIT, https://github.com/ddtt786/tess) and
// the Cojam accelerator (코잼가속기) (https://github.com/spyoham/entry_3d; free to use with a source credit).
// Nothing is bundled: the user's config says where each one is (or that it may be installed). Both go through the same harness
// (runner/node.js without a screen, runner/browser.js with one), so everything `play` and `thumb` can do works the same on both.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { product } from './product.js';
import { openNode } from './runner/node.js';
import { openBrowser } from './runner/browser.js';

const TESS_REPO = 'https://github.com/ddtt786/tess.git';
const ACCEL_REPO = 'https://github.com/spyoham/entry_3d.git';
// the folder has been called both names in the repository
const ACCEL_FOLDERS = ['코잼가속기', '엔트리 가속기'];
const TESS_CLI = 'packages/tessvm/src/node/cli.ts';
const home = () => process.env.KW_HOME ?? path.join(os.homedir(), `.${product.cmd}`);
const configFile = () => path.join(home(), 'config.json');
export const KINDS = ['tess', 'accel'];
const NAME = { tess: 'tessvm', accel: 'Cojam accelerator' };
/** commands in messages are written for the product that prints them: `vm x` -> `kawaii vm x` */
export const say = (text) => text.replace(/`(vm|runner) /g, `\`${product.cmd} $1 `);

export function readConfig() {
    try {
        return JSON.parse(fs.readFileSync(configFile(), 'utf8'));
    } catch {
        return {};
    }
}

function saveConfig(patch) {
    const next = { ...readConfig(), ...patch };
    fs.mkdirSync(home(), { recursive: true });
    fs.writeFileSync(configFile(), `${JSON.stringify(next, null, 2)}\n`);
    return next;
}

const validTess = (dir) => !!dir && fs.existsSync(path.join(dir, TESS_CLI)) && fs.existsSync(path.join(dir, 'node_modules'));
/** the Cojam accelerator folder itself, from the folder or from the repository holding it */
const accelRoot = (dir) => [dir, ...(dir ? ACCEL_FOLDERS.map((f) => path.join(dir, f)) : [])].find((d) => d && fs.existsSync(path.join(d, 'src/runtime.js')) && fs.existsSync(path.join(d, 'player.html'))) ?? null;

/** the tessvm folder, from the environment, the config or the usual places; null when none works */
export function findTess() {
    const user = os.homedir();
    const own = [process.env.TESSVM_DIR, readConfig().tessvm, path.join(home(), 'tessvm')];
    // with KW_HOME set (tests, a sandbox) only that folder is searched
    const usual = process.env.KW_HOME ? [] : [
        path.join(user, '.kawaii', 'tessvm'), path.join(user, '.kawai', 'tessvm'),
        path.join(user, 'tess'), path.join(user, 'Projects', 'tess'), path.join(user, 'Documents', 'tess'), path.join(user, 'Desktop', 'tess'),
        path.resolve('tess'), path.resolve('..', 'tess'),
    ];
    return [...own, ...usual].find(validTess) ?? null;
}

/** the Cojam accelerator folder (the one holding src/runtime.js and player.html); null when none works */
export function findAccel() {
    const own = [process.env.ACCEL_DIR, readConfig().accel, path.join(home(), 'accel')];
    const usual = process.env.KW_HOME ? [] : [path.join(os.homedir(), `.${product.cmd}`, 'accel'), ...ACCEL_FOLDERS.map((f) => path.join(os.homedir(), f))];
    for (const d of [...own, ...usual]) {
        const root = accelRoot(d);
        if (root) return root;
    }
    return null;
}

const FIND = { tess: findTess, accel: findAccel };
/** what the user chose for heavy works: off | later | tess | accel (undefined = not asked yet). A config from before this choice maps onto it. */
export function chosen() {
    const { use, policy, prefer, allow } = readConfig();
    if (use) return use;
    if (policy === 'off') return 'off';
    if (policy) return allow?.includes(prefer) ? prefer : (allow?.[0] ?? prefer ?? 'tess');
    return undefined;
}

/** the default run mode: 'vm' = every play and thumb runs on the chosen runtime (the normal engine only with --runner entry); 'auto' = the normal engine first, the runtime when it is too heavy */
export const mode = () => (readConfig().mode === 'vm' ? 'vm' : 'auto');

export function setMode(value) {
    if (!['vm', 'auto'].includes(value)) throw new Error(say('`runner mode vm | auto`'));
    if (value === 'vm' && !KINDS.includes(chosen())) throw new Error(say('choose the runtime first: `runner use tess|accel` (and `runner install ...` when it is not found)'));
    saveConfig({ mode: value });
    return say(`mode ${value}${value === 'vm' ? ` (every play and thumb runs on ${chosen()}; \`--runner entry\` is the only way back to the normal engine)` : ' (the normal engine first, the runtime when the work is too heavy)'}`);
}

/** the one chosen runtime, when it is installed */
export function installed() {
    const k = chosen();
    return KINDS.includes(k) && FIND[k]() ? [k] : [];
}

/** the runtime the user approved for installing */
export function allowed() {
    const k = chosen();
    return KINDS.includes(k) ? [k] : [];
}

const nodeOk = () => {
    const [major, minor] = process.versions.node.split('.').map(Number);
    return major > 22 || (major === 22 && minor >= 6);
};

/** how the links stand: the user's choice, what is found, and what to do next */
export function status() {
    const use = chosen();
    const tess = findTess();
    const accel = findAccel();
    const lines = [
        `choice: ${use ?? 'not asked yet'}${KINDS.includes(use) ? `, mode: ${mode()}` : ''}`,
        `tessvm: ${tess ? `found ${tess}` : 'not found'}${tess && readConfig().tessvm !== tess ? ' (not saved: run `runner set tess PATH` to keep it)' : ''}`,
        `Cojam accelerator: ${accel ? `found ${accel}` : 'not found'}${accel && readConfig().accel !== accel ? ' (not saved: run `runner set accel PATH` to keep it)' : ''}`,
        `node: ${process.versions.node}${nodeOk() ? '' : ' (tessvm needs 22.6 or newer)'}`,
    ];
    if (KINDS.includes(use)) {
        if (FIND[use]()) lines.push(mode() === 'vm' ? `use: every play and thumb runs on ${use} (mode vm); --runner entry for the normal engine, \`runner mode auto\` to switch back. Screenshots (--shot, --zoom, thumb) open its page in the hidden browser; everything else runs without a browser.` : `use: play DIR --vm (or --runner ${use}); in mode auto it switches by itself when the normal engine is too heavy (\`runner mode vm\`: always). Screenshots (--shot, --zoom, thumb) open its page in the hidden browser; everything else runs without a browser.`);
        else lines.push(`chosen but missing: \`runner install ${use}\` fetches it into ${path.join(home(), use === 'tess' ? 'tessvm' : 'accel')}`);
    } else if (use === 'off') lines.push('off: never switch or install; if a check really needs a fast runtime, tell the user why and ask again (then `runner use tess|accel`)');
    else if (use === 'later') lines.push('later: the user wants to be asked when a work needs one. If play said "too heavy" this is that moment: ask the question below again.');
    if (!KINDS.includes(use) && use !== 'off') {
        lines.push(
            'next: look with the file tools for existing installs (a folder holding packages/tessvm; a folder holding src/runtime.js and player.html, named "엔트리 가속기" or "코잼가속기"), and `runner set tess|accel PATH` what you find. Then ask the user ONE question with four choices: do not use / decide later (ask me when a work needs one) / tessvm / the Cojam accelerator. In that question also say, in one sentence, what they are for: they run works faster than the normal Entry engine and are needed when making heavy works. Then `runner use off|later|tess|accel`, and for tess or accel `runner install tess|accel` when it is not found yet.',
            'tell the user: tessvm is MIT (ddtt786/tess); the Cojam accelerator (코잼가속기) is by spyoham (github.com/spyoham/entry_3d), free to use when the source is credited (the README says so). Either one only runs Entry works and is fetched into the product folder, never bundled.',
        );
    }
    return say(lines.join('\n'));
}

export function setPath(dir, kind = 'tess') {
    if (!KINDS.includes(kind)) throw new Error(say('`runner set tess|accel PATH`'));
    const full = path.resolve(dir);
    if (kind === 'tess') {
        if (!validTess(full)) throw new Error(say(`${full} is not an installed tessvm (needs ${TESS_CLI} and node_modules; \`runner install tess\` makes one)`));
    } else if (!accelRoot(full)) throw new Error(say(`${full} is not the Cojam accelerator (needs src/runtime.js and player.html, in the folder ${ACCEL_FOLDERS.map((f) => `"${f}"`).join(' or ')}; \`runner install accel\` makes one)`));
    // a found runtime is used without asking; a choice the user already made (even off) stays
    saveConfig({ [kind === 'tess' ? 'tessvm' : 'accel']: kind === 'tess' ? full : accelRoot(full), use: chosen() ?? kind });
    return `linked ${kind} ${full}`;
}

/** the user's choice: off | later | tess | accel (only one runtime is ever used) */
export function setUse(value) {
    if (!['off', 'later', ...KINDS].includes(value)) throw new Error(say('`runner use off | later | tess | accel`'));
    saveConfig({ use: value, policy: null, allow: null, prefer: null });
    return say(`choice ${value}${KINDS.includes(value) ? (FIND[value]() ? ' (installed)' : `: run \`runner install ${value}\``) : ''}`);
}

const quote = (a) => (/[\s&()]/.test(a) ? `"${a}"` : a);
const run = (cmd, args, cwd) => spawnSync(cmd, process.platform === 'win32' ? args.map(quote) : args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
/** git without a shell: the folder name of the Cojam accelerator is not ASCII */
const git = (args, cwd) => spawnSync('git', ['-c', 'core.quotepath=false', ...args], { cwd, stdio: 'inherit' });

/** fetches the accelerator into `dir`, or updates the copy fetched there before: its folder only, not the rest of the (large) repository */
export function fetchAccel(dir, repo = ACCEL_REPO) {
    const at = (...args) => git(['-C', dir, ...args]).status === 0;
    // path patterns, not "cone" mode: cone mode also brings every file at the top of the repository (about 150 MB)
    const only = () => at('sparse-checkout', 'set', '--no-cone', ...ACCEL_FOLDERS.map((f) => `/${f}/`));
    if (!fs.existsSync(path.join(dir, '.git'))) {
        if (git(['clone', '--depth', '1', '--filter=blob:none', '--no-checkout', repo, dir]).status !== 0) throw new Error('git clone failed (is git installed and online?)');
        if (!only() || !at('checkout', '-f', 'HEAD')) throw new Error('git checkout failed');
    } else if (!only() || !at('fetch', '--depth', '1', '--filter=blob:none', 'origin', 'HEAD') || !at('reset', '--keep', 'FETCH_HEAD')) {
        // --keep refuses rather than overwrite a file changed by hand
        throw new Error('could not update the Cojam accelerator (offline, or files in it were changed): the installed one is left as it was');
    }
}

/** fetches a runtime into the product's own folder; only the one the user chose */
export function install(kind = chosen()) {
    if (!KINDS.includes(kind)) throw new Error(say('`runner install tess|accel`'));
    if (!allowed().includes(kind)) throw new Error(say(`not allowed yet: ask the user whether ${NAME[kind]} may be installed, then \`runner use ${kind}\``));
    fs.mkdirSync(home(), { recursive: true });
    if (kind === 'accel') {
        const dir = path.join(home(), 'accel');
        // a folder someone copied there by hand (no .git) is used as it is
        if (fs.existsSync(path.join(dir, '.git')) || !accelRoot(dir)) fetchAccel(dir);
        const linked = setPath(dir, 'accel');
        let version;
        try { version = JSON.parse(fs.readFileSync(path.join(accelRoot(dir), 'manifest.json'), 'utf8')).version; } catch { /* no manifest */ }
        return version ? `${linked} (version ${version})` : linked;
    }
    if (!nodeOk()) throw new Error(`node ${process.versions.node}: tessvm needs 22.6 or newer`);
    const dir = path.join(home(), 'tessvm');
    if (!validTess(dir)) {
        if (!fs.existsSync(path.join(dir, '.git'))) {
            if (run('git', ['clone', '--depth', '1', TESS_REPO, dir]).status !== 0) throw new Error('git clone failed (is git installed and online?)');
        }
        // the repo pins pnpm (devEngines); run it from outside the repo, where npm does not hold it to its own engine rules
        const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
        const wanted = pkg.devEngines?.packageManager?.version ?? /pnpm@([\d.]+)/.exec(String(pkg.packageManager ?? ''))?.[1];
        const version = wanted?.replace(/^[\^~]/, '');
        const own = spawnSync('pnpm', ['--version'], { shell: process.platform === 'win32', stdio: 'ignore' }).status === 0;
        const pnpm = own ? ['pnpm'] : ['npx', '--yes', `pnpm${version ? `@${version}` : ''}`];
        if (run(pnpm[0], [...pnpm.slice(1), '-C', dir, 'install', '--frozen-lockfile'], home()).status !== 0) throw new Error('pnpm install failed');
    }
    return setPath(dir, 'tess');
}

/** the old nodelay form (a hardware block Talebot_Move holding skips) ends after one round on the Cojam accelerator; tessvm and Entry run all rounds in the tick. The current form (wait until not skip) runs everywhere. */
function usesNodelay(project) {
    const seen = (node) => (Array.isArray(node) ? node.some(seen)
        : node && typeof node === 'object' ? (node.type === 'Talebot_Move' && Array.isArray(node.params) && node.params.some((p) => p && typeof p === 'object' && p.type === 'continue_repeat')) || Object.values(node).some(seen)
            : false);
    return [...(project.objects ?? []).map((o) => o.script), ...(project.functions ?? []).map((f) => f.content)].some((s) => {
        try { return seen(JSON.parse(s)); } catch { return false; }
    });
}

/** what this work uses that the runtime runs differently from Entry (measured); [] when nothing */
export function notes(kind, project) {
    const out = [];
    if (kind === 'accel' && usesNodelay(project)) out.push('the work has `nodelay` loops in the old form (Talebot_Move): the Cojam accelerator ends such a loop after one round. results here are wrong for it; build it again from the text (the current form runs everywhere), or use --runner tess');
    return out;
}

/**
 * The runtime to use: --runner tess|accel, or --vm for the chosen one; null for the normal engine.
 * `heavy` asks for the chosen one (the caller found the normal engine too slow).
 */
export function choose(opt, heavy = false) {
    const wanted = opt.runner && opt.runner !== true ? String(opt.runner) : null;
    if (wanted === 'entry') return null;
    if (wanted) {
        if (!KINDS.includes(wanted)) throw new Error(say('--runner entry | tess | accel'));
        if (!FIND[wanted]()) throw new Error(say(`${NAME[wanted]} is not installed (\`runner status\`)`));
        return wanted;
    }
    if (opt.vm) {
        const [first] = installed();
        if (!first) throw new Error(say('no fast runtime installed (`runner status`)'));
        return first;
    }
    // vm mode: always the chosen runtime; the normal engine only when asked for (--runner entry, --no-vm)
    if (!opt['no-vm'] && mode() === 'vm') {
        const [first] = installed();
        if (!first) throw new Error(say(`mode vm is on but ${chosen()} is not installed (\`runner install ${chosen()}\`); the normal engine runs only with --runner entry`));
        return first;
    }
    // the chosen runtime, when the normal engine is too heavy
    if (heavy && !opt['no-vm']) return installed()[0] ?? null;
    return null;
}

/** an engine-shaped handle on a fast runtime: frame-stepped without a screen, or its own page when a picture is needed */
export function openRunner(kind, mode, work) {
    const dir = FIND[kind]();
    if (!dir) throw new Error(say(`${NAME[kind]} not found (\`runner status\`)`));
    return mode === 'browser' ? openBrowser(kind, dir, work) : openNode(kind, dir, work);
}
