// What a product plugs into the shared core.
import fs from 'node:fs';
import { touch, box } from './place.js';

export const product = {
    cmd: 'tool', // command name shown in messages and the AI pointer
    brand: 'tool',
    bin: null, // absolute path of the product's bin file, for the PATH fallback line
    guide: [], // markdown files, concatenated for `help guide` and the skill
    usage: '', // extra command lines
    commands: {}, // name -> async (opt, dir) => string
    idFilter: null, // (id) => bool: ids the product accepts
    afterBuild: null, // (built, imported) => [problem]
    rules: null, // extra detect rules (see detect/index.js)
    slack: 1, // px: stored entity positions this close to the source value count as unchanged
    touch, // (entity, { textBox, name }) called for each new object's entity
    box, // (variable) called for each new variable box after the editor placed it
    credit: null, // { marker, text, line }: a visible credit memo put into every object of each built work (see stamp)
    seal: null, // (project) => void: throws when a work about to be written is not as the product makes them
    arrange: null, // (headBlocks, id) called for the threads of a new object after they are placed
};

/** the credit memo as an Entry comment thread; `near` places it beside the object's code */
export function stamp(project, newId = () => Math.random().toString(36).slice(2, 6)) {
    const credit = product.credit;
    if (!credit) return;
    const mine = (t) => t[0]?.type === 'comment' && String(t[0].value).includes(credit.marker);
    for (const object of project.objects ?? []) {
        const threads = JSON.parse(object.script || '[]').filter((t) => !mine(t));
        const heads = threads.map((t) => t[0]).filter((b) => b && typeof b.x === 'number');
        const x = heads.length ? Math.min(...heads.map((b) => b.x)) : 20;
        const y = heads.length ? Math.min(...heads.map((b) => b.y)) - 110 : 20;
        threads.push([{ id: newId(), x, y, width: 300, height: 80, value: credit.text, readOnly: false, visible: true, display: true, movable: true, isOpened: true, deletable: 1, type: 'comment' }]);
        object.script = JSON.stringify(threads);
    }
}

export const configure = (p) => Object.assign(product, p);
/** {cmd} and {brand} in guide text become the product's own names */
export const words = (text) => text.replaceAll('{cmd}', product.cmd).replaceAll('{brand}', product.brand)
    .replaceAll('{ai-use}', product.credit?.notice ? `put "${product.credit.notice}"` : 'state AI use');
export const guideText = () => words(product.guide.map((f) => fs.readFileSync(f, 'utf8')).join('\n'));
