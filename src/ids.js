// How this tool picks ids: the editor's four base36 characters that pass this check.
const SALT = 0x5bd1e995;

export function pick(id) {
    let h = SALT;
    for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
    return (h >>> 7) % 8 === 0;
}
