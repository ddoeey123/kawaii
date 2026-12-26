// Plain-language hints for the engine's run errors. The engine says "Runtime Error: can not insert value to array" for a list
// index out of range (strings seen on the real engine: read/write past the end, `del` past the end, index 0, char/substr past the end).
const RULES = [
    [/can not (insert value to|remove value from) array|reading 'data'|list index out of range/, 'list index out of range: a read or write outside 1..len, `del` past the end, `insert` at 0 or past len+1. `and`/`or` run both sides: nest the ifs. An earlier object may read a list a later one fills.'],
    [/Runtime Error:\s*$/, 'stopped without a reason: usually a string index out of range (`char`, `substr`), or a list index; take objects out one at a time.'],
    [/Maximum call stack/, 'recursion never ends or goes too deep: give it an end case or use a loop.'],
];

/** distinct hints for a list of error texts */
export function explain(errors) {
    const hints = [];
    for (const text of errors) for (const [pattern, hint] of RULES) if (pattern.test(text) && !hints.includes(hint)) hints.push(hint);
    return hints;
}
