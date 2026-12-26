// Runs each recipe in the installed engine and says whether it still behaves as described.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compile } from './compile.js';
import { openEngine } from './engine.js';

const WORK = `var delayless = 0
var normal = 0
var broke = 0
var recursion = 0
var fnloop = 0

def count(i)
  if :i <= 200
    $recursion += 1
    &count(:i + 1)

def spin()
  repeat 200
    $fnloop += 1
    nodelay

object a
  box 10 10 #000000
  on run
    repeat 200
      $delayless += 1
      nodelay
    $broke = 1
  on run
    repeat 200
      $normal += 1
  on run
    &count(1)
    &spin()
`;


// Engine behaviours the guide's topics rely on; each line below is a claim that `help` makes.
const FACTS = `var textShort = 0
var textLong = 0
var timerIdle = -1
var timerRun = 0
var chain = 0

textbox "word"
  text "A"
  font "bold 40px Nanum Gothic"
  color #000000
  bg transparent
  at 0 100
  on run
    $textShort = size
    write("ABCDEFGH")
    $textLong = size
object "front"
  box 100 40 #00aa00
  at 0 0

object "pen"
  box 1 1 #000000
  hidden
  at -200 0
  on run
    pen_color("#0000ff")
    pen_width(30)
    pen_down
    goto 200, 0
    goto 200, 1

object "back"
  box 480 120 #ff0000
  at 0 0

object "clock"
  box 1 1 #000000
  hidden
  at 0 -130
  on run
    $timerIdle = timer
    wait 0.3
    $timerIdle = timer
    timer_do(START)
    wait 0.3
    $timerRun = timer
    timer_do(RESET)
    repeat 10
      wait 0.05
    $chain = timer
`;

const EFFECT = `var ticks = 0
var before = 0
var after = 0

textbox "word"
  text "A"
  font "bold 40px Nanum Gothic"
  color #000000
  bg transparent
  at 0 100
  on run
    $before = 1
    fx(transparency, 50)
    $after = 1

object "counter"
  box 1 1 #000000
  hidden
  on run
    forever
      $ticks += 1
`;

async function pixel(engine, png, x, y) {
    return engine.evaluate(`(async () => { const img = new Image(); img.src = 'data:image/png;base64,${png.toString('base64')}'; await img.decode(); const k = img.width / 480; const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0); const d = g.getImageData(Math.round((${x} + 240) * k), Math.round((135 - ${y}) * k), 1, 1).data; return [d[0], d[1], d[2]]; })()`);
}

async function effectFact() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kawai-effect-'));
    try {
        fs.writeFileSync(path.join(dir, 'work.kw'), `name "effect"
scene "s"
${EFFECT}`);
        const built = compile(dir);
        const engine = await openEngine({ project: built.project, files: built.files, scale: 1 });
        try {
            await engine.call('start');
            await engine.sleep(900);
            const state = await engine.call('state', null);
            // the error stops the project and the stop resets every variable to its start value
            return ['textbox: an effect block raises a runtime error; the whole project stops and resets',
                engine.errors.some((e) => /alpha/.test(e)) && !state.running && Number(state.vars.before) === 0 && Number(state.vars.ticks) === 0];
        } finally {
            await engine.close();
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

const CENTRE = `textbox "w"
  text "A"
  font "bold 40px Nanum Gothic"
  color #000000
  bg transparent
  at 100 0
  on run
    write("ABCDEFGH")
`;

async function centreFact() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kawai-centre-'));
    try {
        fs.writeFileSync(path.join(dir, 'work.kw'), `name "centre"
scene "s"
${CENTRE}`);
        const built = compile(dir);
        const engine = await openEngine({ project: built.project, files: built.files, scale: 1 });
        try {
            await engine.call('start');
            await engine.advance(0.5);
            await engine.resume();
            await engine.sleep(300);
            const png = await engine.shot();
            const [left, right] = await engine.evaluate(`(async () => { const img = new Image(); img.src = 'data:image/png;base64,${png.toString('base64')}'; await img.decode(); const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0); const d = g.getImageData(0, 0, img.width, img.height).data; let lo = 1e9, hi = -1; for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) { const i = (y * img.width + x) * 4; if (d[i] < 80 && d[i + 1] < 80 && d[i + 2] < 80) { lo = Math.min(lo, x); hi = Math.max(hi, x); } } const k = 480 / img.width; return [lo * k - 240, hi * k - 240]; })()`);
            return ['textbox: `at x` is the centre of the drawn text (it grows to both sides)', Math.abs((left + right) / 2 - 100) < 8 && right - left > 150];
        } finally {
            await engine.close();
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

const STRETCH = `var s1 = 0
var s2 = 0
var s3 = 0

object "a"
  box 40 40 #ff0000
  hidden
  on run
    $s1 = size
    stretch(WIDTH, 20)
    $s2 = size
    stretch(WIDTH, -20)
    $s3 = size
`;

async function stretchFact() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kawai-stretch-'));
    try {
        fs.writeFileSync(path.join(dir, 'work.kw'), `name "stretch"
scene "s"
${STRETCH}`);
        const built = compile(dir);
        const engine = await openEngine({ project: built.project, files: built.files, scale: 1 });
        try {
            await engine.call('start');
            await engine.advance(0.5);
            await engine.resume();
            const v = (await engine.call('state', null)).vars;
            return ['stretch: +n then -n does not restore a shape (40x40: +20 -> size 50, -20 -> size 38, not 40)', Number(v.s1) === 40 && Number(v.s2) === 50 && Number(v.s3) === 38];
        } finally {
            await engine.close();
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

async function facts() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kawai-facts-'));
    try {
        fs.writeFileSync(path.join(dir, 'work.kw'), `name "facts"
scene "s"
${FACTS}`);
        const built = compile(dir);
        const engine = await openEngine({ project: built.project, files: built.files, scale: 1 });
        try {
            await engine.call('start');
            await engine.sleep(2200);
            const { vars } = await engine.call('state', null);
            const n = (name) => Number(vars[name]);
            const png = await engine.shot();
            const [front, penned, back] = [await pixel(engine, png, 0, 0), await pixel(engine, png, -120, 0), await pixel(engine, png, -120, 50)];
            const near = (c, want) => c.every((v, i) => Math.abs(v - want[i]) < 40);
            return [
                ['textbox: size follows the written text, scale stays', n('textLong') > 2 * n('textShort')],
                ['timer: stopped (0) until timer_do(START)', n('timerIdle') === 0 && n('timerRun') > 0.2],
                ['wait: 10 x wait 0.05 costs clearly more than 0.5 s', n('chain') > 0.7],
                ['pen: a line is covered by objects in front of its object', near(front, [0, 170, 0])],
                ['pen: a line covers objects behind its object', near(penned, [0, 0, 255]) && near(back, [255, 0, 0])],
            ];
        } finally {
            await engine.close();
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

const LOOKS = `object "a"
  box 100 40 #ff0000
  on run
    timer_do(START)
    fx(brightness, -50)

object "b"
  box 1 1 #000000
  hidden
  on run
    wait 1
    timer_box(HIDE)
`;

async function looksFacts() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kawai-looks-'));
    try {
        fs.writeFileSync(path.join(dir, 'work.kw'), `name "looks"
scene "s"
${LOOKS}`);
        const built = compile(dir);
        const engine = await openEngine({ project: built.project, files: built.files, scale: 1 });
        try {
            await engine.call('start');
            await engine.advance(0.3);
            await engine.resume();
            const shownEarly = await engine.evaluate('Entry.engine.projectTimer.isVisible()');
            const [r] = await pixel(engine, await engine.shot(), 0, 0);
            await engine.advance(2);
            await engine.resume();
            const shownLate = await engine.evaluate('Entry.engine.projectTimer.isVisible()');
            return [
                ['timer: timer_do(START) shows the monitor, timer_box(HIDE) hides it', shownEarly === true && shownLate === false],
                ['fx(brightness) darkens a shape picture', r < 240],
            ];
        } finally {
            await engine.close();
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

export async function selftest() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kawai-test-'));
    try {
        fs.writeFileSync(path.join(dir, 'work.kw'), WORK);
        const built = compile(dir);
        const engine = await openEngine({ project: built.project, files: built.files, scale: 1 });
        try {
            await engine.call('start');
            await engine.sleep(500);
            const { vars } = await engine.call('state', null);
            const n = (name) => Number(vars[name]);
            // 200 iterations take over 3 s with a frame each, so after 0.5 s only skipped delays finish
            const results = [
                ...(await facts()),
                await effectFact(),
                await centreFact(),
                await stretchFact(),
                ...(await looksFacts()),
                ['nodelay', n('delayless') === 200 && n('broke') === 1 && n('normal') < 100],
                ['nodelay (in function)', n('fnloop') === 200],
                ['recursion', n('recursion') === 200],
            ];
            const lines = results.map(([name, ok]) => `${ok ? 'pass' : 'FAIL'} ${name}`);
            lines.push(`values: ${JSON.stringify(vars)}`);
            if (engine.errors.length) lines.push(`errors: ${engine.errors.slice(0, 3).join(' / ')}`);
            return lines.join('\n');
        } finally {
            await engine.close();
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}
