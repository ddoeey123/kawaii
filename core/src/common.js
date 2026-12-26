// What every product of this core carries: the guide, the detect command and the warning after a build.
// A feature goes here (or elsewhere in core), not into one product's product.js.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { product } from './product.js';
import { load } from './build.js';
import { readEnt } from './ent.js';
import { detect, format } from './detect/index.js';

const base = fileURLToPath(new URL('../guide-base', import.meta.url));

export const common = {
    guide: ['base.md', 'human.md', 'tail.md'].map((f) => path.join(base, f)),
    usage: '  detect [dir|.ent]           AI-trace verdict and score for a work\n',
    commands: {
        async detect(opt, dir) {
            const { project, files } = dir.endsWith('.ent') ? readEnt(dir) : load(dir);
            return format(detect(project, files, product.rules ?? []));
        },
    },
    afterBuild(built, imported) {
        if (imported) return [];
        // only hard evidence is shown: hints and statistics give the author nothing to act on
        const r = detect(built.project, built.files, product.rules ?? []);
        return r.verdict === '인간' ? [] : r.evidence.filter((e) => e.layer === '확정').map((e) => ({ level: 'warn', where: 'detect', message: e.detail, rule: e.rule }));
    },
};
