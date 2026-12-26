// A headless run decodes no pictures, so every costume would collide as its full rectangle. The shapes this tool draws
// itself (`circle`, `paint`) can be worked out exactly: their alpha masks, by the object's
// and the picture's place in the work (tessvm gives everything new ids and file names as it loads).
import zlib from 'node:zlib';

const ELLIPSE = /^<svg [^>]*width="([\d.]+)" height="([\d.]+)"[^>]*><ellipse cx="([\d.]+)" cy="([\d.]+)" rx="([\d.]+)" ry="([\d.]+)" fill="[^"]*"\/><\/svg>$/;

// which pixels of a drawn circle collide, measured against each runtime's own page: the accelerator takes every pixel the
// ellipse covers at all, tessvm only those whose centre is inside
function ellipse(body, w, h, centre) {
    const m = ELLIPSE.exec(body.toString('utf8'));
    if (!m) return null;
    const [sw, sh, cx, cy, rx, ry] = m.slice(1).map(Number);
    const data = new Uint8Array(w * h);
    const near = (c, i, step) => (centre ? (i + 0.5) * step : Math.max(i * step, Math.min(c, (i + 1) * step)));
    for (let y = 0; y < h; y++) {
        const dy = (near(cy, y, sh / h) - cy) / ry;
        for (let x = 0; x < w; x++) {
            const dx = (near(cx, x, sw / w) - cx) / rx;
            if (dx * dx + dy * dy < 1) data[y * w + x] = 255;
        }
    }
    return data;
}

/** alpha of a PNG as `paint` writes it (8-bit RGBA, rows unfiltered); any other picture stays a rectangle */
function alpha(body, w, h) {
    if (body.length < 33 || body.readUInt32BE(16) !== w || body.readUInt32BE(20) !== h || body[24] !== 8 || body[25] !== 6 || body[28] !== 0) return null;
    const parts = [];
    for (let at = 8; at + 8 <= body.length; at += 12 + body.readUInt32BE(at)) {
        if (body.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(body.subarray(at + 8, at + 8 + body.readUInt32BE(at)));
    }
    const rows = zlib.inflateSync(Buffer.concat(parts));
    const data = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
        const row = y * (w * 4 + 1);
        if (rows[row] !== 0) return null;
        for (let x = 0; x < w; x++) data[y * w + x] = rows[row + 4 + x * 4];
    }
    return data;
}

/**
 * one key per object that both sides can work out: its scene's place, its name and which of that name it is. Not its
 * index: tessvm groups the objects by scene, so a shared object's copies move
 */
export function objectKeys(objects, sceneIds, sceneOf) {
    const seen = new Map();
    return objects.map((o) => {
        const at = `${Math.max(0, sceneIds.indexOf(sceneOf(o)))}/${o.name}`;
        seen.set(at, (seen.get(at) ?? -1) + 1);
        return `${at}/${seen.get(at)}`;
    });
}

export function shapeMasks(project, files, kind) {
    const masks = {};
    const keys = objectKeys(project.objects ?? [], (project.scenes ?? []).map((s) => s.id), (o) => o.scene);
    for (const [i, object] of (project.objects ?? []).entries()) {
        for (const [n, picture] of (object.sprite?.pictures ?? []).entries()) {
            const body = files?.get(picture.fileurl);
            const w = Math.round(picture.dimension?.width);
            const h = Math.round(picture.dimension?.height);
            if (!body || !(w > 0 && h > 0)) continue;
            const data = picture.imageType === 'svg' ? ellipse(body, w, h, kind === 'tess') : picture.imageType === 'png' ? alpha(body, w, h) : null;
            if (data) masks[`${keys[i]}/${n}`] = { w, h, data };
        }
    }
    return masks;
}
