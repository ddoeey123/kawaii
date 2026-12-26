// Versions of a work. Sources and assets go into a private git directory inside the work
// (.kawai/git), so a surrounding repository is never touched. Built .ent files are large and
// are kept as numbered copies, only the newest KEEP of them. Without git: numbered folders.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const SOURCES = ['work.kw', 'code', 'assets', 'data'];
const KEEP = 20;

function hasGit() {
    try {
        execFileSync('git', ['--version'], { stdio: 'ignore' });
        return true;
    } catch {
        return false;
    }
}

const git = (dir, args) => execFileSync('git', [
    `--git-dir=${path.resolve(dir, '.kawai/git')}`, `--work-tree=${path.resolve(dir)}`,
    '-c', 'user.name=kawai', '-c', 'user.email=kawai@localhost', '-c', 'core.autocrlf=false', '-c', 'core.quotepath=false', ...args,
], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }).trim();

const present = (dir) => SOURCES.filter((p) => {
    const full = path.join(dir, p);
    return fs.existsSync(full) && (!fs.statSync(full).isDirectory() || fs.readdirSync(full).length > 0);
});
const numbered = (folder) => (fs.existsSync(folder) ? fs.readdirSync(folder).filter((n) => /^\d+/.test(n)).sort() : []);
const pad = (n) => String(n).padStart(4, '0');

const builds = (dir) => path.join(dir, '.kawai/builds');

/** the newest kept .ent: the next build takes ids, asset names and positions from it */
export function latest(dir) {
    const name = numbered(builds(dir)).at(-1);
    return name ? path.join(builds(dir), name) : null;
}

/** keep a copy of a build (or, for an import, the original as 0000, which is never pruned) */
export function keepBuild(dir, built, number) {
    fs.mkdirSync(builds(dir), { recursive: true });
    number ??= pad(Number(numbered(builds(dir)).at(-1)?.slice(0, 4) ?? 0) + 1);
    fs.copyFileSync(built, path.join(builds(dir), `${number}.ent`));
    for (const old of numbered(builds(dir)).filter((n) => !n.startsWith('0000')).slice(0, -KEEP)) fs.rmSync(path.join(builds(dir), old));
    return number;
}

/** record the current sources, and the .ent just built from them */
export function save(dir, message, built = null) {
    fs.mkdirSync(path.join(dir, '.kawai'), { recursive: true });
    const number = built ? keepBuild(dir, built) : null;
    const text = number ? `[${number}] ${message}` : message;
    if (hasGit()) {
        if (!fs.existsSync(path.join(dir, '.kawai/git'))) git(dir, ['init', '-q']);
        git(dir, ['add', '-A', '-f', '--', ...present(dir), ...git(dir, ['ls-files']).split('\n').filter((f) => f && !fs.existsSync(path.join(dir, f)))]);
        git(dir, ['commit', '-q', '--allow-empty', '-m', text]);
        return `version ${git(dir, ['rev-parse', '--short', 'HEAD'])}`;
    }
    const folder = path.join(dir, '.kawai/history');
    const id = pad(Number(numbered(folder).at(-1) ?? 0) + 1);
    for (const p of present(dir)) fs.cpSync(path.join(dir, p), path.join(folder, id, p), { recursive: true });
    fs.mkdirSync(path.join(folder, id), { recursive: true });
    fs.writeFileSync(path.join(folder, id, 'message.txt'), text);
    for (const old of numbered(folder).slice(0, -KEEP)) fs.rmSync(path.join(folder, old), { recursive: true });
    return `backup ${id}`;
}

export function log(dir) {
    if (hasGit() && fs.existsSync(path.join(dir, '.kawai/git'))) {
        return git(dir, ['log', '--pretty=%h  %ad  %s', '--date=format:%m-%d %H:%M', '-30']);
    }
    const folder = path.join(dir, '.kawai/history');
    return numbered(folder).map((id) => `${id}  ${fs.readFileSync(path.join(folder, id, 'message.txt'), 'utf8')}`).reverse().join('\n');
}

export function restore(dir, id) {
    const useGit = hasGit() && fs.existsSync(path.join(dir, '.kawai/git'));
    const folder = path.join(dir, '.kawai/history');
    let message;
    if (useGit) message = git(dir, ['log', '-1', '--pretty=%s', id, '--']);
    else {
        if (!fs.existsSync(path.join(folder, id))) throw new Error(`version ${id} not found`);
        message = fs.readFileSync(path.join(folder, id, 'message.txt'), 'utf8');
    }
    // the current state is saved first, so a restore can itself be undone
    save(dir, `before restore ${id}`);
    for (const p of SOURCES) fs.rmSync(path.join(dir, p), { recursive: true, force: true });
    if (useGit) {
        const files = git(dir, ['ls-tree', '--name-only', id]).split('\n').filter(Boolean);
        if (files.length) git(dir, ['checkout', id, '--', ...files]);
    } else {
        for (const p of SOURCES) {
            if (fs.existsSync(path.join(folder, id, p))) fs.cpSync(path.join(folder, id, p), path.join(dir, p), { recursive: true });
        }
    }
    // the matching build becomes the newest one, so the next build gets its ids and positions
    const number = /\[(\d{4})\]/.exec(message)?.[1];
    const build = number && path.join(builds(dir), `${number}.ent`);
    const kept = build && fs.existsSync(build);
    save(dir, `restore ${id}`, kept ? build : null);
    return kept ? `restored source and build (${number})` : 'restored source (no .ent copy from then)';
}
