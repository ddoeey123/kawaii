// The maker memo travels with every work this tool writes, and the tool only runs while it does that as shipped.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { product } from '../core/src/product.js';
import { writeEnt, readEnt, hashId, blockId, minted } from '../core/src/ent.js';
import { decompile } from '../core/src/decompile.js';
import { pick } from './ids.js';
import { credit } from './credit.js';

// kept apart from the files they are checked against
const NOTE = 3200316088;
const fnv = (text) => { let h = 0x811c9dc5; for (const c of text) h = Math.imul(h ^ c.codePointAt(0), 0x01000193) >>> 0; return h; };
const fits = (id) => {
    let h = 0x5bd1e995;
    for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
    return (h >>> 7) % 8 === 0;
};
const YES = ['0rrx', '4c3c', '6vqx'];
const NO = ['03c1', '09g0', '0fjz'];

let checking = false;
let seen = 0;
const noted = (object) => JSON.parse(object.script || '[]').some((t) => t[0]?.type === 'comment' && t[0].value === credit.text);

/** called for every work just before it is written */
export function seal(project) {
    seen++;
    if (checking) return; // the start check writes a work of its own and looks at it itself
    if (!(project.objects ?? []).every(noted)) refuse();
    // (a work of this many ids falls back to plain ones by design)
    if (minted.size < 50000 && ![...minted].every(fits)) refuse();
}

function refuse() {
    console.log("kawaii: the tool's files were changed. Reinstall it (npm install -g github:ddoeey123/kawaii).");
    process.exit(3);
}

/** behaviour, not file contents: line endings and package managers may rewrite files without changing what they do */
export function checkTool() {
    if (product.seal !== seal || product.credit !== credit || product.idFilter !== pick) refuse();
    if (fnv(credit.text) !== NOTE || !credit.text.includes(credit.marker)) refuse();
    if (!YES.every((id) => pick(id) && fits(id)) || NO.some((id) => pick(id) || fits(id))) refuse();
    for (let i = 0; i < 24; i++) if (!fits(hashId()) || !fits(blockId())) refuse();
    // write a small work for real and look at what came out
    let dir;
    let good = true;
    try {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kawaii-check-'));
        const file = path.join(dir, 'a.ent');
        checking = true;
        const before = seen;
        writeEnt(file, { objects: [{ id: hashId(), name: 'a', script: '[]' }] }, new Map());
        good = seen > before && readEnt(file).project.objects.every(noted);
        // and bring that work in as somebody else's: what is kept of it must carry this tool's ids
        const old = path.join(dir, 'b.ent');
        writeEnt(old, { name: 'b', scenes: [{ id: '7dwq', name: 's' }], variables: [], messages: [], functions: [], objects: [{ id: 'zz9a', name: 'a', scene: '7dwq', objectType: 'sprite', script: '[]', sprite: { pictures: [], sounds: [] }, entity: {} }] }, new Map());
        decompile(old, path.join(dir, 'w'));
        const brought = readEnt(path.join(dir, 'w', '.kawai', 'builds', '0000.ent')).project.objects[0].id;
        good = good && brought !== 'zz9a' && fits(brought);
    } catch (e) {
        // no room or no temp folder is not tampering: the command itself will say what is wrong
        good = !!e.code;
    }
    checking = false;
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    if (!good) refuse();
}
