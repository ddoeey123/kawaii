// Verdict for one project: 확정 / 의심 / 인간, with a probability, an evidence score and what was seen.
// Hard layer: facts the Entry editor cannot produce (they raise p a lot). Soft layer: size-robust statistics (they can only reach 의심).
import fs from 'node:fs';
import { extract } from './features.js';

const model = JSON.parse(fs.readFileSync(new URL('./model.json', import.meta.url), 'utf8'));

// rule -> [p, points, source, text]. p is "this alone makes the work tool-made"; source: who leaves such a trace.
// A caller may add rules: [{ name, rule: [p, points, source, text], find(ids) -> detail or nothing }].
const RULES = {
    'tool-marker': [0.99, 100, 'AI tool', 'an AI tool label is left in the work data'],
    'agent-picture': [0.97, 90, 'AI tool', 'picture names as a code tool makes them'],
    'id-format': [0.92, 70, 'script', 'id form the editor cannot make'],
    'block-id-format': [0.92, 70, 'script', 'block ids not 4 characters'],
    'id-odd': [0.45, 15, 'script', 'one or two ids not in editor form (may be an imported part)'],
    'id-sequence': [0.88, 60, 'script', 'sequential ids'],
    'block-id-sequence': [0.88, 60, 'script', 'sequential block ids'],
    'id-is-name': [0.9, 60, 'script', 'ids equal names'],
    'id-words': [0.85, 50, 'script', 'ids look like English words'],
    'block-keys': [0.85, 50, 'script', 'blocks lack fields an editor save has'],
    'shape-layout': [0.7, 30, 'tool', 'shapes only, placed on whole numbers'],
    'variable-spot': [0.55, 25, 'tool', 'variable boxes stacked on one spot'],
    'code-at-origin': [0.5, 20, 'tool', 'all code at the origin'],
};

const sigmoid = (x) => 1 / (1 + Math.exp(-x));

/** soft layer: the model's raw score of one feature row, and the share of known human works scoring below it */
export function soft(n) {
    const x = model.keys.map((k, j) => { const c = model.clip?.[k]; let v = Number(n[k] ?? 0); if (c) v = Math.min(c[1], Math.max(c[0], v)); return model.transform[k] === 'log' ? Math.log1p(v) : v; });
    const s = model.b + x.reduce((a, v, j) => a + ((v - model.mean[j]) / model.std[j]) * model.w[j], 0);
    const below = model.humanScores.filter((h) => h < s).length / model.humanScores.length;
    return { s, below };
}

/** what the soft layer says, as a probability that is never above 0.8: calibrated against how humans in the corpus score */
function softP(below) {
    // the top 5% of human works score above 0.95 below-rank; treat everything under the 90th percentile as no signal
    if (below < 0.9) return 0.05 + 0.1 * below;
    return Math.min(0.8, 0.15 + ((below - 0.9) / 0.1) * 0.6);
}

/** features and hard evidence of one work, the added rules included */
export function measure(project, files, rules = []) {
    const { n, ev, ids } = extract(project, files);
    for (const r of rules) {
        const detail = r.find(ids);
        if (detail) ev.push([r.name, detail]);
    }
    n.evidence = ev.length;
    return { n, ev };
}

export function detect(project, files, rules = []) {
    const { n, ev } = measure(project, files, rules);
    return judge(n, ev, rules);
}

/** features + hard evidence -> verdict (also used on stored corpus rows) */
export function judge(n, ev, rules = []) {
    const known = { ...Object.fromEntries(rules.map((r) => [r.name, r.rule])), ...RULES };
    const hard = ev.filter(([rule]) => known[rule]);
    const evidence = hard.map(([rule, detail]) => ({ rule, detail, text: known[rule][3], layer: known[rule][0] >= 0.85 ? '확정' : '의심' }));
    let pHard = 0;
    for (const [rule] of hard) pHard = 1 - (1 - pHard) * (1 - known[rule][0]);
    const { s, below } = soft(n);
    const pSoft = softP(below);
    const p = 1 - (1 - pHard) * (1 - pSoft);
    if (below >= 0.9) evidence.push({ rule: 'statistics', detail: `scores further towards AI than ${Math.round(below * 100)}% of human works (z ${s.toFixed(1)})`, text: 'structure statistics lean AI', layer: '의심' });
    if (n.aiImage > 0) evidence.push({ rule: 'ai-image', detail: `AI picture names ${Math.round(n.aiImage * 100)}%`, text: 'uses AI-made pictures (separate from how it was coded)', layer: '참고' });
    const points = Math.min(100, hard.reduce((a, [rule]) => a + known[rule][1], 0) + Math.round(pSoft * 40));
    const sources = [...new Set(hard.map(([rule]) => known[rule][2]))];
    const verdict = pHard >= 0.85 ? '확정' : p >= 0.5 ? '의심' : '인간';
    return { verdict, probability: Math.round(p * 1000) / 10, score: points, source: sources.join('+') || null, evidence, n };
}

// (the verdict and layer values stay as the code compares them; only what is printed is English)
const EN = { 확정: 'confirmed', 의심: 'suspect', 인간: 'human', 참고: 'note' };
export const format = (r) => [
    `${EN[r.verdict]}  ${r.probability}%  (evidence ${r.score}/100${r.source ? `, source ${r.source}` : ''})`,
    ...r.evidence.map((e) => `  [${EN[e.layer]}] ${e.text}: ${e.detail}`),
].join('\n');

