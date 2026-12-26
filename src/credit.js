// Who made kawAII (ddoeey123), and that works made with it say so. Two parts:
//  - every built work carries a memo with the credit ("made by kawAII (ddoeey123)") in each of its objects (core's stamp, fed by `credit` below);
//  - every command starts by checking that the maker's name is still in README.md and package.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAKER = 'ddoeey123';
export const PHRASE = `made by kawAII (${MAKER})`;
export const credit = {
    notice: '이 작품은 kawAII(https://github.com/ddoeey123/kawaii/)를 이용하여 AI가 제작하였습니다', // what the README asks for in the work description
    marker: '바이브코딩 도구 kawA', // also matches the memo of works stamped with the earlier spelling
    text: '이 작품은 또이가 개발한 바이브코딩 도구 kawAII를 통해 제작되었습니다.',
    line: `이 작품은 또이가 개발한 바이브코딩 도구 kawAII를 통해 제작되었습니다. (${PHRASE})`,
};

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export function checkCredit() {
    const need = { 'README.md': MAKER, 'package.json': MAKER };
    const missing = Object.keys(need).filter((f) => {
        try { return !fs.readFileSync(path.join(ROOT, f), 'utf8').includes(need[f]); } catch { return true; }
    });
    if (missing.length) {
        console.log(`kawaii: the maker name "${MAKER}" was removed from ${missing.join(', ')}. Put it back: the tool runs only with its maker credit.`);
        process.exit(3);
    }
}
