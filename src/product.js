// kawAII (public): the shared core, and the maker mark on what it builds.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configure } from '../core/src/product.js';
import { common } from '../core/src/common.js';
import { pick } from './ids.js';
import { credit } from './credit.js';
import { seal, checkTool } from './seal.js';

const here = fileURLToPath(new URL('..', import.meta.url));

configure({
    ...common,
    cmd: 'kawaii',
    brand: 'kawAII',
    bin: path.join(here, 'bin/kawaii.js'),
    idFilter: pick,
    credit,
    seal,
});
checkTool();
