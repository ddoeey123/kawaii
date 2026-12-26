#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build, load, brief } from './build.js';
import { check } from './check.js';
import { search, line, categories } from './docs.js';
import { decompile } from './decompile.js';
import { play } from './play.js';
import { mesh, world } from './mesh.js';
import { snippet, describe } from './publish.js';
import { thumb } from './thumb.js';
import { KwError } from './syntax.js';
import { status as vmStatus, setPath as vmSet, setUse as vmUse, setMode as vmMode, install as vmInstall } from './vm.js';
import { findApp, findBrowser, findEngineDir, engineUnavailable } from './engine.js';
import { login, upload, visibility } from './upload.js';
import { installEngine } from './engine-install.js';
import { REGISTRY } from './syntax.js';
import * as history from './history.js';
import { setup, point } from './setup.js';
import { selftest } from './selftest.js';
import { show } from './show.js';
import { ref } from './media.js';
import { edit } from './edit.js';
import { blocked, unsearched } from './gate.js';
import { readScript } from './scenario.js';
import { product, guideText, words } from './product.js';
import { readEnt } from './ent.js';

const CORE = fileURLToPath(new URL('..', import.meta.url));
const usage = () => `${product.cmd} <command>
  setup [dir]                 install the AI pointer and skill into a project
  new <dir>                   new empty work
  mesh sphere|revolve|torus|box|cylinder|cone|pyramid|dome|capsule|extrude|human <dir> [--name n] [--size s] [--at/--rot/--scale x,y,z] [--r formula] [--color #hex [--to #hex]] [--add]   3D model lists (help 3d)
  mesh world <dir> [--style hills|city] [--seed n] [--size n]   height map data (help fps)
  lib [name] [dir]            ready code parts; lib raycast DIR or lib mesh3d DIR adds a renderer
  import <work.ent> [dir]     existing work to text
  show [dir] [name] [event]   outline, or only that object/def/stack (read this, not whole files)
  edit <dir|file>             replace lines: <<<< old ==== new >>>> blocks on stdin, several at once, any .kw/.js of the work
  check [dir]                 lint only (1s)
  build [dir] [-o file] [-m note] [--no-engine] [--force] [--slim]
  play  [dir|.ent] [--at 1,3] [--keys left@0.5-1.5,space@2] [--click 0,0@1 --click 30,40@2] [--rclick x,y@t] [--mclick x,y@t] [--wheel n@t] [--keys rmb@1-2] [--drag -50,0:50,0@1-2] [--scene NAME] [--reach var=value|scene=NAME|obj.y>50] [--without obj] [--move 100,0@3] [--vars a,b] [--set a=1,b=0] [--vm|--runner tess|accel|--no-vm|--cross] [--wall s] [--shot] [--zoom x,y,w,h] [--window] [--fps [launches]] [--realtime] [--test FILE|- : several scripted runs with checks, only failures printed]
${product.usage}  open  [dir]                 open the built .ent in Entry offline
  blocks <category…|word…>   how to write blocks: e.g. blocks brush sound | blocks timer
  lib [group|fn]              ready functions (easing, camera, timing, text, brush, projection)
  ref <video|picture|music>   read a source to copy: [--at 1,2 | --from s --until s --step s] frame sheet, [--grid] stage units on it, [--cuts] [--beats]
                              [--crop x,y,w,h [--key #rrggbb]] one element as a picture, [--sound out.wav]; play --ref FILE [--offset s] puts source and work side by side
  help [topic|word]           guide topics (no argument lists them) or a word search
  thumb [dir|.ent] [--at 2] [--frames 8 --every 0.15] [-o f.png]   still or animated PNG of the running work (only when uploading)
  login                       open the tool's own browser window for the user to sign in to playentry.org (once)
  upload [dir|.ent]           put the built work on that account as 비공개; only when the user asks (no browser tool needed)
  snippet file|slim|thumb|fill   page scripts for uploading to playentry.org; describe [dir] summarises a work for its description (help publish)
  runner [status|use off|later|tess|accel|mode vm|auto|set tess|accel PATH|install tess|accel]   optional fast runtimes (tessvm, the Cojam accelerator (코잼가속기)) for works too heavy for the normal engine
  engine [install]            fetch the Entry engine when the offline app is not installed (needs git and npm)
  selftest | doctor | log | restore <id> [dir]`;

/** the .ent named, or the newest one built in the work folder */
function builtEnt(dir) {
    if (dir.endsWith('.ent')) return path.resolve(dir);
    const out = path.resolve(dir, 'out');
    const found = (fs.existsSync(out) ? fs.readdirSync(out) : []).filter((f) => f.endsWith('.ent')).map((f) => path.join(out, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
    if (!found) throw new Error(`run ${product.cmd} build first`);
    return found;
}

export function options(argv) {
    const out = { _: [] };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '-o') out.o = argv[++i];
        else if (a === '-m') out.m = argv[++i];
        else if (a.startsWith('--')) {
            const [key, value] = a.slice(2).split('=');
            if (value !== undefined) out[key] = value;
            else if (key === 'fps' && /^\d+$/.test(argv[i + 1] ?? '')) out.fps = argv[++i];
            else if (['rclick', 'mclick', 'wheel', 'test', 'at', 'keys', 'click', 'drag', 'move', 'vars', 'zoom', 'sweep', 'set', 'wall', 'frames', 'every', 'scale', 'runner', 'without', 'scene', 'reach', 'reach-keys', 'name', 'size', 'seg', 'rings', 'profile', 'tube', 'r', 'style', 'seed', 'rot', 'color', 'to', 'length', 'depth', 'skin', 'hair', 'shirt', 'pants', 'shoes', 'sleeve', 'as', 'ref', 'offset', 'from', 'until', 'step', 'crop', 'key', 'sound'].includes(key)) {
                const v = argv[++i];
                // a repeated flag adds to the earlier ones ("--click a --click b" = "--click a;b")
                out[key] = out[key] === undefined ? v : `${out[key]}${['click', 'drag', 'move'].includes(key) ? ';' : ','}${v}`;
            }
            // flags below take no value
            else out[key] = true;
        } else out._.push(a);
    }
    return out;
}


const fixHint = (dir) => `fix in place: ${product.cmd} edit "${dir}" <<'E' then <<<< / old lines / ==== / new lines / >>>> / E`;

export async function main(argv = process.argv.slice(2)) {
const [command, ...rest] = argv;
const opt = options(rest);
const dir = opt._[0] ?? '.';

try {
    switch (command) {
        case 'setup':
            console.log(setup(dir));
            break;
        case 'new': {
            if (!opt._[0]) throw new Error(`${product.cmd} new <dir>`);
            if (fs.existsSync(path.join(dir, 'work.kw'))) throw new Error('work.kw already exists');
            fs.cpSync(path.join(CORE, 'template'), dir, { recursive: true });
            const file = path.join(dir, 'work.kw');
            fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('NAME', path.basename(path.resolve(dir))));
            console.log(`new work: ${dir}/work.kw\n${fs.readFileSync(file, 'utf8').trimEnd()}\n\nlater changes, all in one call:\n${product.cmd} edit "${dir}" <<'E'\n<<<<\nold lines exactly\n====\nnew lines\n>>>>\nE`);
            const told = point(dir);
            if (told) console.log(`\n${told}`);
            break;
        }
        case 'mesh':
            console.log(opt._[0] === 'world' ? world(opt._[1], opt) : mesh(opt._[0], opt._[1], opt));
            break;
        case 'import': {
            if (!opt._[0]) throw new Error(`${product.cmd} import <work.ent> [dir]`);
            const target = opt._[1] ?? path.basename(opt._[0], '.ent');
            const result = decompile(opt._[0], target);
            console.log(`imported: ${target} (objects ${result.objects}, functions ${result.functions}). code: ${target}/code/`);
            const told = point(target);
            if (told) console.log(`\n${told}`);
            break;
        }
        case 'check': {
            const problems = check(load(dir));
            console.log(problems.length ? brief(problems, 40, ' (the rest are the same kinds)') : 'no problems');
            if (problems.some((p) => p.level === 'error')) {
                console.log(fixHint(dir));
                process.exitCode = 1;
            }
            break;
        }
        case 'build': {
            // the tests run while the engine check does; the file is written only when both passed
            const testing = opt.test ? play(dir, { ...opt, noPictures: true }).then((report) => ({ report }), (error) => ({ error })) : null;
            let told = false;
            const tell = async () => {
                if (!testing || told) return true;
                told = true;
                const { report, error } = await testing;
                if (error) throw error;
                console.log(report);
                if (!/^test: .*FAILED/m.test(report)) return true;
                console.log('not built: a check failed');
                process.exitCode = 1;
                return false;
            };
            const ready = async () => {
                if (!(await tell())) return false;
                const work = load(dir).project;
                const open = opt.force ? [] : blocked(dir, work);
                if (!open.length) return true;
                for (const e of open) {
                    const more = e.copy ? [] : unsearched(dir, work, e.without);
                    console.log(`not built: ${e.goal} was reached in scene "${e.scene}" ${e.copy ? `in your changed copy "${e.copy}"` : `WITHOUT "${e.without}"`}. ${e.found}\nfix the way there (keep everything the request asked for), then search again (it must end NOT reached): ${product.cmd} play ${dir} --scene "${e.scene}" --without "${e.copy ? 'NAME' : e.without}" --reach '${e.goal}'${more.length ? `\n"${e.without}" is also in ${more.join(', ')}: search there too` : ''}`);
                }
                process.exitCode = 1;
                return false;
            };
            if (!testing && !(await ready())) break;
            let r;
            try {
                r = await build(dir, { out: opt.o, engine: !opt['no-engine'], force: opt.force, message: opt.m, slim: opt.slim, ready: testing ? ready : null });
            } catch (e) {
                // what the tests found comes first, as when they ran first
                if (!(await tell())) break;
                throw e;
            }
            if (!r) break;
            if (r.problems.length) console.log(brief(r.problems, 12, ` (${product.cmd} check)`));
            console.log(`${r.note}\n${r.version}\nbuilt: ${path.resolve(r.target)} (objects ${r.objects}, blocks ${r.blocks}: excludes text/number slots, includes value blocks)`);
            break;
        }
        case 'play':
            console.log(await play(dir, opt));
            break;
        case 'login':
            login();
            console.log('a browser window opened at the sign-in page. Ask the user to sign in there themselves (자동 로그인 checked), close that window, and tell you. Never ask for the password.');
            break;
        case 'upload': {
            const r = await upload(builtEnt(dir));
            console.log([`uploaded: ${r.url} (account ${r.user}, ${visibility(r.isopen)})`, r.note, product.credit && `put this sentence in the work's notes (작품 소개): ${product.credit.notice}`].filter(Boolean).join('\n'));
            break;
        }
        case 'open': {
            const target = builtEnt(dir);
            const asar = findApp();
            if (!asar) throw new Error('open needs the Entry offline app (https://playentry.org/download/offline); the fetched engine cannot open a work in the editor');
            const exe = process.platform === 'darwin' ? '/Applications/Entry.app/Contents/MacOS/Entry' : path.join(path.dirname(path.dirname(asar)), 'Entry.exe');
            spawn(exe, [target], { detached: true, stdio: 'ignore' }).unref();
            console.log(`opening in Entry offline: ${target}`);
            break;
        }
        case 'show':
            console.log(show(dir, opt._[1], opt._[2]));
            break;
        case 'edit':
            console.log(edit(dir, await readScript('-', process.stdin, 2000, 'edit: nothing on stdin. pipe the blocks in (edit DIR <<\'E\' … E)')));
            break;
        case 'blocks': {
            if (!opt._[0]) {
                // the categories, like the editor's block palette: one call to pick the ones the work needs
                const count = {};
                for (const b of Object.values(REGISTRY)) if (b.c) count[b.c] = (count[b.c] ?? 0) + 1;
                console.log(`${product.cmd} blocks <category…|word…>  (several in one call)
categories: ${[...Object.keys(categories), ...Object.keys(count)].filter((c, i, a) => count[c] && a.indexOf(c) === i).map((c) => `${c} ${count[c]}`).join(' | ')}
the rest: ${product.cmd} blocks hidden`);
                break;
            }
            const hits = search(opt._);
            const max = 200;
            console.log(hits.slice(0, max).map(line).join('\n') || 'none');
            if (hits.length > max) console.log(`… +${hits.length - max} more. narrow the words`);
            break;
        }
        case 'lib': {
            // whole renderers are files copied into the work (never read by the agent): print only their usage header
            const parts = path.join(CORE, 'parts');
            const [name, into] = opt._;
            if (name && fs.existsSync(path.join(parts, `${name}.kw`))) {
                const text = fs.readFileSync(path.join(parts, `${name}.kw`), 'utf8');
                if (into) {
                    fs.mkdirSync(path.join(into, 'lib'), { recursive: true });
                    fs.writeFileSync(path.join(into, 'lib', `${name}.kw`), text);
                    fs.mkdirSync(path.join(into, '.kawai'), { recursive: true });
                    fs.writeFileSync(path.join(into, '.kawai', 'heavy'), 'uses a 3D renderer: straight to the fast runtime in mode auto');
                    console.log(`added ${into}/lib/${name}.kw`);
                }
                console.log(text.split(/\r?\n\r?\n/)[0]);
                break;
            }
            const folder = path.join(CORE, 'lib');
            const sections = fs.readdirSync(folder).flatMap((f) => fs.readFileSync(path.join(folder, f), 'utf8')
                .split(/\r?\n(?=## )/).map((text) => ({ group: f.replace('.kw', ''), text: text.trim() })).filter((s) => s.text.includes('def ')));
            // plain-ASCII names for the groups (a Korean argument is mangled by some Windows consoles)
            const alias = { text: '글자', brush: '붓', ease: '이징', camera: '카메라', timing: '타이밍', proj: '투영', projection: '투영' };
            const group = alias[opt._[0]] ?? opt._[0];
            const wanted = sections.filter((s) => s.group === group || s.text.match(/^def (\S+?)\(/m)?.[1] === group);
            if (wanted.length) console.log(wanted.map((s) => s.text).join('\n\n'));
            else console.log(`${sections.map((s) => `${s.group}: ${s.text.match(/^def .*$/m)[0].slice(4)}`).join('\n')}\n\ncopy only what you need into code/_functions.kw: ${product.cmd} lib <text|brush|ease|camera|timing|proj|fn>\nrenderers (added as files): ${product.cmd} lib <raycast|mesh3d> DIR`);
            break;
        }
        case 'help': {
            // several topics at once: `help 3d engine size`
            if (opt._.length > 1) {
                for (const t of opt._) await main(['help', t]);
                break;
            }
            const folder = path.join(CORE, 'guide');
            const topics = ['guide', ...fs.readdirSync(folder).map((f) => f.replace(/\.md$/, ''))];
            const topic = opt._[0];
            const title = (t) => fs.readFileSync(path.join(folder, `${t}.md`), 'utf8').split('\n')[0].replace(/^#\s*/, '').slice(0, 70);
            // an unknown word searches every topic: the lines that mention it
            const found = (word) => topics.slice(1).flatMap((t) => fs.readFileSync(path.join(folder, `${t}.md`), 'utf8').split('\n').filter((l) => l.toLowerCase().includes(word.toLowerCase())).map((l) => `${t}: ${l.slice(0, 160)}`)).slice(0, 8);
            if (!topic) console.log(`help TOPIC (or a word to search):\n${topics.slice(1).map((t) => `  ${t} - ${title(t)}`).join('\n')}\none block: ${product.cmd} blocks <type>`);
            else if (topic === 'guide') console.log(guideText());
            else if (topics.includes(topic)) console.log(words(fs.readFileSync(path.join(folder, `${topic}.md`), 'utf8')));
            else if (REGISTRY[topic]) console.log(line(topic));
            else {
                const lines = found(topic);
                console.log(lines.length ? lines.join('\n') : `no topic or line with '${topic}'. topics: ${topics.join(', ')}`);
            }
            break;
        }
        case 'snippet':
            console.log(snippet(opt._[0] ?? ''));
            break;
        case 'describe':
            console.log(describe(dir));
            break;
        case 'ref':
            if (!opt._[0]) throw new Error(`${product.cmd} ref <video|picture|music>`);
            console.log(await ref(opt._[0], opt));
            break;
        case 'thumb':
            console.log(await thumb(dir, opt));
            break;
        case 'runner':
        case 'vm': {
            // runner [status | use off|later|tess|accel | set tess|accel PATH | install tess|accel]; `vm` is the old name (tessvm)
            const [sub, a, b] = opt._;
            const kinds = ['tess', 'accel'];
            if (sub === 'set') console.log(kinds.includes(a) ? vmSet(b ?? '', a) : vmSet(a ?? ''));
            else if (sub === 'use') console.log(vmUse(a));
            else if (sub === 'mode') console.log(vmMode(a));
            else if (sub === 'install') console.log(vmInstall(a));
            else console.log(vmStatus());
            break;
        }
        case 'selftest':
            console.log(await selftest());
            break;
        case 'log':
            console.log(history.log(dir) || 'no history');
            break;
        case 'restore':
            if (!opt._[0]) throw new Error(`${product.cmd} restore <id> [dir]`);
            console.log(history.restore(opt._[1] ?? '.', opt._[0]));
            break;
        case 'engine':
            console.log(opt._[0] === 'install' ? installEngine() : { app: findApp(), engine: findEngineDir(), problem: engineUnavailable() });
            break;
        case 'doctor':
            console.log({ node: process.version, app: findApp(), engine: findEngineDir(), browser: findBrowser(), problem: engineUnavailable() });
            break;
        default:
            if (product.commands[command]) console.log(await product.commands[command](opt, dir));
            else console.log(usage());
    }
} catch (e) {
    // stdout, not stderr: shells wrap stderr text in error-record noise that costs the reader tokens
    console.log(e instanceof KwError ? e.message.replace(/^/gm, 'error ') : e.message);
    if (e instanceof KwError && ['check', 'play', 'build'].includes(command)) console.log(fixHint(dir));
    process.exitCode = 1;
}
}
