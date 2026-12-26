// Helpers for putting a finished work on playentry.org when the user asks for it: page scripts the AI runs in its browser
// (it has no other way into the web editor) and a summary of a work for writing its description.
import fs from 'node:fs';
import path from 'node:path';
import { product } from './product.js';

const SNIPPETS = {
    file: `// 1. run once on the editor page. 2. open the file menu > 오프라인 작품 불러오기. 3. upload the .ent to the input with id kw-file
if (!HTMLInputElement.prototype.__kwp) { HTMLInputElement.prototype.__kwp = 1; const o = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { if (this.type === 'file') { this.id = 'kw-file'; return; } return o.apply(this, arguments); }; }
'ready'`,

    slim: `// run on the editor page BEFORE pressing save (it is gone after a reload): saves send the work without Entry's default block properties
(() => {
  if (Entry.__slimOriginal) return 'already';
  const D = { movable: null, readOnly: null, deletable: 1, emphasized: false, copyable: true, assemble: true };
  const slimBlock = (b, top) => {
    if (!b || typeof b !== 'object' || b.type === 'comment') return;
    for (const k in D) if (b[k] === D[k]) delete b[k];
    for (const k of ['x', 'y']) if (!top || b[k] === 0) delete b[k];
    (b.params || []).forEach((p) => p && p.type && slimBlock(p, false));
    (b.statements || []).forEach((t) => t.forEach((x) => slimBlock(x, false)));
    for (const k of ['params', 'statements', 'extensions']) if (Array.isArray(b[k]) && !b[k].length) delete b[k];
  };
  const slimCode = (t) => { const th = JSON.parse(t); th.forEach((s) => s.forEach((b, i) => slimBlock(b, i === 0))); return JSON.stringify(th); };
  const original = (Entry.__slimOriginal = Entry.exportProject);
  Entry.exportProject = function (...a) {
    const p = original.apply(this, a);
    if (p) { p.objects.forEach((o) => { o.script = slimCode(o.script); }); (p.functions || []).forEach((f) => { f.content = slimCode(f.content); }); }
    return p;
  };
  return 'slim on';
})()`,

    thumb: `// STEP 1, on the editor page: adds a file input (id kw-thumb). Upload the PNG/APNG (made by \`thumb\`) to it with your file-upload tool.
(() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'kw-thumb'; i.accept = 'image/png'; document.body.appendChild(i); return 'upload the file to #kw-thumb'; })()

// STEP 2, after the upload: the next save sends this picture as the thumbnail (save twice on a new work; check the thumbnail afterwards)
(async () => {
  const f = document.getElementById('kw-thumb').files[0];
  if (!f) return 'no file uploaded yet';
  const url = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(f); });
  Entry.canvas_.toDataURL = () => url;
  return 'thumbnail set: ' + f.name + ' ' + f.size + ' bytes';
})()`,

    fill: `// on https://playentry.org/project/ID/edit : fills the text fields. Edit the values, run, then press the 수정 button.
// category (게임|생활과 도구|스토리텔링|예술|지식 공유|기타) is chosen by clicking its button. Leave 공개 설정 alone (비공개) unless the user said to publish.
(async () => {
  const set = (name, value) => {
    const el = document.querySelector('[name="' + name + '"]');
    Object.getOwnPropertyDescriptor(el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  set('InputDefaultName', 'TITLE (30 characters at most)');
  set('Intro', 'INTRO');
  // tags (5 at most) are added one at a time with Enter
  for (const t of ['TAG1', 'TAG2']) { set('Tags', t); document.querySelector('[name="Tags"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, which: 13, bubbles: true })); await new Promise((r) => setTimeout(r, 200)); }
  set('Use', 'HOW TO PLAY');
  set('Consult', 'NOTES');
  // a click on the chosen category again would clear it, so click only when it is not active
  const pick = (text) => { const b = [...document.querySelectorAll('div,a,button')].find((x) => x.children.length === 0 && x.textContent.trim() === text); if (b && !b.classList.contains('active')) b.click(); };
  pick('CATEGORY'); // replace with one of the names above
  return 'filled';
})()`,
};

export function snippet(name) {
    if (!SNIPPETS[name]) throw new Error(`snippet ${Object.keys(SNIPPETS).join(' | ')}`);
    return SNIPPETS[name];
}

/** what a work does, from its text: keys, mouse, scenes, shown variables, runner needs (for the description and how-to-play text) */
export function describe(dir) {
    const files = [path.join(dir, 'work.kw'), ...(fs.existsSync(path.join(dir, 'code')) ? fs.readdirSync(path.join(dir, 'code')).map((f) => path.join(dir, 'code', f)) : [])].filter((f) => f.endsWith('.kw') && fs.existsSync(f));
    const text = files.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    const found = (re, group = 1) => [...new Set([...text.matchAll(re)].map((m) => m[group].toLowerCase()))];
    const keys = found(/\b(?:on key|key)\s+([a-z0-9]+)\b/gi);
    const lines = [];
    const name = /^name\s+"([^"]*)"/m.exec(text)?.[1];
    if (name) lines.push(`title: ${name} (${[...name].length} characters; the web allows 30)`);
    lines.push(`keys: ${keys.length ? keys.join(' ') : 'none'}`);
    const mouse = [/\bon click\b|\bon object click\b|\bon unclick\b/.test(text) && 'click', /\bmouse\.down\b/.test(text) && 'hold/drag', /\bmouse\.[xy]\b/.test(text) && 'pointer position'].filter(Boolean);
    lines.push(`mouse: ${mouse.length ? mouse.join(', ') : 'none'}`);
    lines.push(`scenes: ${[...text.matchAll(/^scene\s+"([^"]*)"/gm)].map((m) => m[1]).join(', ') || '-'}`);
    lines.push(`objects: ${(text.match(/^(?:object|textbox)\s/gm) ?? []).length}`);
    const shown = [...text.matchAll(/^var\s+(\S+)\s+=.*\bshow\b/gm)].map((m) => m[1]);
    if (shown.length) lines.push(`shown variables: ${shown.join(', ')}`);
    if (/\bcloud\b|\brealtime\b/.test(text)) lines.push('online: uses cloud/realtime variables (shared between players)');
    if (/tessvm/i.test(text)) lines.push('runner: checks for tessvm: the description must tell players to use it');
    lines.push(product.credit ? `credit: put this sentence in the work's notes (작품 소개): ${product.credit.notice ?? product.credit.line} (every object already carries the maker memo; leave it in)` : 'AI use: state it in the notes (the work was made with an AI coding tool)');
    return lines.join('\n');
}
