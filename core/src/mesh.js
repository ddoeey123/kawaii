// 3D model data for the brush renderer (help 3d): vertices and quad faces written as list data files.
//   mesh sphere|revolve|torus|box|cylinder|cone|pyramid|dome|capsule|extrude|human DIR [--name N] [--size S (revolve: omit to keep the profile numbers)] [--seg N] [--rings N] [--profile "r,y r,y .."] [--tube r]
//        [--scale x,y,z] [--rot x,y,z] [--at x,y,z] [--color #rrggbb] [--add]      (--add: join this part to the model NAME already there)
// y is up, z points away from the viewer. A face is a quad (a triangle repeats its last corner); every face normal points out of the solid.
import fs from 'node:fs';
import path from 'node:path';
import { product } from './product.js';

const round = (v) => Math.round(v * 1000) / 1000;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };

/** height map data (lib raycast): height and cell type per cell, row by row (hills = terrain with trees, city = roads and buildings) */
export function world(dir, { name = 'world', size = 48, style = 'hills', seed = 1 } = {}) {
    if (!['hills', 'city'].includes(style)) throw new Error('world styles: hills, city');
    let s = (seed * 2654435761) >>> 0 || 1;
    const rnd = () => ((s = (s ^ (s << 13)) >>> 0, s = (s ^ (s >>> 17)) >>> 0, s = (s ^ (s << 5)) >>> 0) / 4294967296);
    const coarse = Array.from({ length: 100 }, rnd);
    const noise = (x, z, f) => {
        const [gx, gz] = [x / f, z / f];
        const [ix, iz] = [Math.floor(gx), Math.floor(gz)];
        const at = (a, b) => coarse[((a % 10) * 10 + (b % 10)) % 100];
        const [fx, fz] = [gx - ix, gz - iz].map((v) => v * v * (3 - 2 * v));
        return (at(ix, iz) * (1 - fx) + at(ix + 1, iz) * fx) * (1 - fz) + (at(ix, iz + 1) * (1 - fx) + at(ix + 1, iz + 1) * fx) * fz;
    };
    const h = [];
    const t = [];
    const lots = new Map();
    const mid = size / 2;
    for (let z = 0; z < size; z++) {
        for (let x = 0; x < size; x++) {
            let top, type;
            if (style === 'city') {
                if (x % 7 < 2 || z % 7 < 2) [top, type] = [1, 6];
                else {
                    const lot = `${Math.floor(x / 7)},${Math.floor(z / 7)}`;
                    if (!lots.has(lot)) lots.set(lot, [2 + Math.floor(rnd() ** 2 * 9), 7 + Math.floor(rnd() * 3)]);
                    [top, type] = lots.get(lot);
                }
            } else {
                top = 1 + Math.floor(noise(x, z, 9) * 5 + noise(x, z, 4) * 1.5);
                type = top <= 2 ? 3 : top >= 6 ? 2 : 1;
                if (type === 1 && rnd() < 0.012) [top, type] = [top + 2, 5];
            }
            // a flat start in the middle
            // a city has an avenue through the start, so the first view is down a street
            if (style === 'city' && Math.abs(x - mid) <= 1) [top, type] = [1, 6];
            if (Math.abs(x - mid) <= 4 && Math.abs(z - mid) <= 4) [top, type] = [style === 'city' ? 1 : 3, style === 'city' ? 6 : 1];
            h.push(top);
            t.push(type);
        }
    }
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'data', `${name}_h.txt`), h.join('\n'));
    fs.writeFileSync(path.join(dir, 'data', `${name}_t.txt`), t.join('\n'));
    return [`${style} world ${size}x${size} (seed ${seed}): data/${name}_h.txt heights, data/${name}_t.txt block types 1-9`, `list ${name}_h = file "data/${name}_h.txt"`, `list ${name}_t = file "data/${name}_t.txt"`].join('\n');
}

/** rotate a point about x, then y, then z (degrees) */
function turn([x, y, z], [rx, ry, rz]) {
    const d = Math.PI / 180;
    [y, z] = [y * Math.cos(rx * d) - z * Math.sin(rx * d), y * Math.sin(rx * d) + z * Math.cos(rx * d)];
    [x, z] = [x * Math.cos(ry * d) + z * Math.sin(ry * d), z * Math.cos(ry * d) - x * Math.sin(ry * d)];
    [x, y] = [x * Math.cos(rz * d) - y * Math.sin(rz * d), x * Math.sin(rz * d) + y * Math.cos(rz * d)];
    return [x, y, z];
}

/** a grid of vertices (rows x cols, wrapping in cols, and in rows when wrapRows) -> quads. Rows whose points coincide collapse to one vertex. */
function grid(points, wrapRows) {
    const verts = [];
    const index = points.map((row) => {
        const first = row[0];
        const pole = row.every((p) => Math.hypot(...sub(p, first)) < 1e-9);
        if (pole) { const id = verts.push(first) - 1; return row.map(() => id); }
        return row.map((p) => verts.push(p) - 1);
    });
    const faces = [];
    const rows = wrapRows ? points.length : points.length - 1;
    for (let i = 0; i < rows; i++) {
        const a = index[i], b = index[(i + 1) % points.length];
        for (let j = 0; j < a.length; j++) {
            const k = (j + 1) % a.length;
            faces.push([a[j], a[k], b[k], b[j]]);
        }
    }
    return { verts, faces };
}

function revolve(profile, seg) {
    const points = profile.map(([r, y]) => Array.from({ length: seg }, (_, j) => {
        const a = (j / seg) * 2 * Math.PI;
        return [r * Math.cos(a), y, r * Math.sin(a)];
    }));
    return grid(points, false);
}

function torus(R, r, seg, rings) {
    const points = Array.from({ length: rings }, (_, i) => {
        const u = (i / rings) * 2 * Math.PI;
        return Array.from({ length: seg }, (_, j) => {
            const v = (j / seg) * 2 * Math.PI;
            return [(R + r * Math.cos(v)) * Math.cos(u), r * Math.sin(v), (R + r * Math.cos(v)) * Math.sin(u)];
        });
    });
    return grid(points, true);
}

// each side is cut into n x n cells: one big face sorts wrongly against a small part next to it
function box(h, n) {
    const verts = [];
    const faces = [];
    for (const axis of [0, 1, 2]) {
        for (const side of [-h, h]) {
            const first = verts.length;
            for (let i = 0; i <= n; i++) {
                for (let j = 0; j <= n; j++) {
                    const p = [0, 0, 0];
                    p[axis] = side;
                    p[(axis + 1) % 3] = -h + (2 * h * i) / n;
                    p[(axis + 2) % 3] = -h + (2 * h * j) / n;
                    verts.push(p);
                }
            }
            for (let i = 0; i < n; i++) {
                for (let j = 0; j < n; j++) {
                    const v = first + i * (n + 1) + j;
                    faces.push([v, v + 1, v + n + 2, v + n + 1]);
                }
            }
        }
    }
    return { verts, faces };
}

/** an outline in the x-y plane ([x,y] corners in order) pushed through z: ramps, roofs, prisms, letters, stars. `out` points out of each face */
function extrude(outline, depth) {
    const n = outline.length;
    const area = outline.reduce((s, [x, y], i) => s + x * outline[(i + 1) % n][1] - outline[(i + 1) % n][0] * y, 0);
    const pts = area < 0 ? [...outline].reverse() : outline; // counter-clockwise from here on
    const verts = [...pts.map(([x, y]) => [x, y, -depth / 2]), ...pts.map(([x, y]) => [x, y, depth / 2])];
    const faces = [];
    const out = [];
    for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        faces.push([i, j, j + n, i + n]);
        out.push([pts[j][1] - pts[i][1], pts[i][0] - pts[j][0], 0]);
    }
    // the two ends, cut into triangles ear by ear (a concave outline works)
    const turns = (a, b, c) => (pts[b][0] - pts[a][0]) * (pts[c][1] - pts[a][1]) - (pts[b][1] - pts[a][1]) * (pts[c][0] - pts[a][0]);
    const left = pts.map((_, i) => i);
    while (left.length > 2) {
        const ear = left.findIndex((b, i) => {
            const a = left[(i + left.length - 1) % left.length], c = left[(i + 1) % left.length];
            return turns(a, b, c) > 0 && !left.some((p) => p !== a && p !== b && p !== c && turns(a, b, p) >= 0 && turns(b, c, p) >= 0 && turns(c, a, p) >= 0);
        });
        if (ear < 0) throw new Error('--profile: the outline crosses itself (give its corners in order around the shape)');
        const [a, b, c] = [left[(ear + left.length - 1) % left.length], left[ear], left[(ear + 1) % left.length]];
        faces.push([a, b, c, c]);
        out.push([0, 0, -1]);
        faces.push([a + n, b + n, c + n, c + n]);
        out.push([0, 0, 1]);
        left.splice(ear, 1);
    }
    return { verts, faces, out };
}

/** points of a quarter circle from angle a to b (radians), as [radius, height] around height y */
const arc = (y, a, b, steps) => Array.from({ length: steps + 1 }, (_, i) => { const t = a + ((b - a) * i) / steps; return [Math.cos(t), y + Math.sin(t)]; });
const outline = (text) => String(text ?? '').trim().split(/\s+/).filter(Boolean).map((p) => p.split(',').map(Number));

export function mesh(kind, dir, opt) {
    if (kind === 'human') return human(dir, opt);
    if (!kind || !dir) throw new Error(`${product.cmd} mesh sphere|revolve|torus|box|cylinder|cone|pyramid|dome|capsule|extrude|human DIR [--name N] [--size S (revolve: omit to keep the profile numbers)] [--seg N] [--rings N] [--profile "r,y r,y .."] [--tube r] [--length n] [--depth n] [--scale x,y,z] [--rot x,y,z] [--at x,y,z] [--color #rrggbb [--to #rrggbb]] [--r FORMULA] [--add]\n--to blends the colour bottom to top; --r multiplies each point's distance from the part's origin (lat lon x y z, Math), e.g. "1+0.08*sin(6*lon*PI/180)"`);
    const size = Number(opt.size ?? 50);
    const seg = Math.max(3, Number(opt.seg ?? (kind === 'pyramid' ? 4 : 16)));
    const rings = Math.max(2, Number(opt.rings ?? Math.round(seg / 2)));
    const name = String(opt.name ?? kind);
    let body;
    if (kind === 'sphere') {
        body = revolve(Array.from({ length: rings + 1 }, (_, i) => { const t = (i / rings) * Math.PI; return [Math.sin(t), -Math.cos(t)]; }), seg);
    } else if (kind === 'revolve') {
        const profile = String(opt.profile ?? '').trim().split(/\s+/).filter(Boolean).map((p) => p.split(',').map(Number));
        if (profile.length < 2 || profile.some((p) => p.length !== 2 || p.some(Number.isNaN))) throw new Error('--profile "r,y r,y ..." from the bottom to the top: radius from the axis, height (at least 2 points; r = 0 closes an end)');
        body = revolve(profile, seg);
    } else if (kind === 'cylinder') {
        body = revolve([[0, -1], [0.55, -1], [1, -1], [1, -0.34], [1, 0.34], [1, 1], [0.55, 1], [0, 1]], seg);
    } else if (kind === 'cone' || kind === 'pyramid') {
        body = revolve([[0, -1], [0.55, -1], [1, -1], [0.67, -0.34], [0.34, 0.32], [0, 1]], seg);
        // a 4-sided pyramid stands square to the axes
        if (kind === 'pyramid') body.verts = body.verts.map(([x, y, z]) => turn([x, y, z], [0, 180 / seg, 0]));
    } else if (kind === 'torus') {
        body = torus(1, Number(opt.tube ?? 0.35), seg, Math.max(3, Number(opt.rings ?? seg)));
    } else if (kind === 'box') {
        body = box(1, Math.max(1, Math.round(Number(opt.seg ?? 3))));
    } else if (kind === 'dome') {
        body = revolve([[0, 0], [0.55, 0], ...arc(0, 0, Math.PI / 2, Math.max(2, rings))], seg);
    } else if (kind === 'capsule') {
        // --length: the straight middle, in radii
        const half = Math.max(0, Number(opt.length ?? 2)) / 2;
        const cap = Math.max(2, Math.round(rings / 2));
        body = revolve([...arc(-half, -Math.PI / 2, 0, cap), ...arc(half, 0, Math.PI / 2, cap)], seg);
    } else if (kind === 'extrude') {
        const shape = outline(opt.profile);
        if (shape.length < 3 || shape.some((p) => p.length !== 2 || p.some(Number.isNaN))) throw new Error('--profile "x,y x,y x,y ..": the corners of the outline in order (at least 3); --depth: its thickness');
        const depth = Number(opt.depth ?? 10);
        if (!(depth > 0)) throw new Error('--depth: a number above 0');
        body = extrude(shape, depth);
    } else throw new Error('mesh kinds: sphere, revolve, torus, box, cylinder, cone, pyramid, dome, capsule, extrude, human');

    if (opt.r) {
        // distance from the part's origin, multiplied: lat (-90..90), lon (0..360) and x y z of the direction from there
        let f;
        try {
            f = new Function('lat', 'lon', 'x', 'y', 'z', `with (Math) return (${opt.r});`);
        } catch (e) {
            throw new Error(`--r is not a formula (${e.message}). e.g. --r "1+0.08*sin(6*lon*PI/180)" (six ridges)`);
        }
        body.verts = body.verts.map((p) => {
            const length = Math.hypot(...p) || 1;
            const [x, y, z] = p.map((v) => v / length);
            const k = f(Math.asin(Math.max(-1, Math.min(1, y))) * 180 / Math.PI, (Math.atan2(z, x) * 180 / Math.PI + 360) % 360, x, y, z);
            if (!Number.isFinite(k)) throw new Error(`--r gives ${k} at x=${round(x)} y=${round(y)} z=${round(z)}`);
            return p.map((v) => v * k);
        });
    }

    // size: the widest distance from the y axis (the half width of a box) becomes --size; --scale stretches each axis after that.
    // a revolve profile already has sizes: they stay as written unless --size is given
    const widest = Math.max(...body.verts.map((p) => Math.hypot(p[0], p[2]))) || 1;
    const asGiven = (kind === 'revolve' || kind === 'extrude') && opt.size === undefined;
    const k = asGiven ? 1 : size / (kind === 'box' ? 1 : widest);
    const [sx, sy, sz] = String(opt.scale ?? '1,1,1').split(',').map(Number);
    const triple = (text, fallback, label) => {
        const v = String(text ?? fallback).split(',').map(Number);
        if (v.length !== 3 || v.some((n) => !Number.isFinite(n))) throw new Error(`--${label} x,y,z`);
        return v;
    };
    const spin = triple(opt.rot, '0,0,0', 'rot');
    const move = triple(opt.at, '0,0,0', 'at');
    // shaped and turned around the origin first; --at moves the finished part (normals are taken before the move)
    const verts = body.verts.map((p) => [p[0] * k * sx, p[1] * k * sy, p[2] * k * sz]);

    // face normals from the corners (diagonals, so a triangle with a repeated corner works), one global sign so they point outward:
    // the face farthest from the axis decides (a box: the first face's centre against the origin)
    const faces = body.faces;
    const centre = (f) => [0, 1, 2].map((c) => f.reduce((s, i) => s + verts[i][c], 0) / f.length);
    const raw = faces.map((f) => unit(cross(sub(verts[f[2]], verts[f[0]]), sub(verts[f[3]], verts[f[1]]))));
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const radial = (i) => { const c = centre(faces[i]); return dot(raw[i], [c[0], 0, c[2]]); };
    // the face that leans hardest towards or away from the axis fixes the sign (a flat cap says nothing about it)
    let ref = 0;
    faces.forEach((_, i) => { if (Math.abs(radial(i)) > Math.abs(radial(ref)) + 1e-9) ref = i; });
    const flip = radial(ref) < 0 ? -1 : 1;
    // a box is convex: each face decides for itself
    // an extrusion says which way each of its faces looks (its concave sides have no centre to judge by)
    const normals = raw.map((n, i) => {
        const sign = body.out ? (dot(n, body.out[i].map((v, c) => v / ([sx, sy, sz][c] || 1))) < 0 ? -1 : 1) : kind === 'box' ? (dot(n, centre(faces[i])) < 0 ? -1 : 1) : flip;
        return n.map((x) => x * sign);
    });
    const hex = /^#?([0-9a-f]{6})$/i.exec(String(opt.color ?? '#96a5be'));
    if (!hex) throw new Error('--color #rrggbb');
    const rgb = [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16));
    // --to #hex : the colour blends from --color at the bottom of this part to --to at its top
    const top = opt.to === undefined ? null : /^#?([0-9a-f]{6})$/i.exec(String(opt.to))?.[1];
    if (opt.to !== undefined && !top) throw new Error('--to #rrggbb');
    const heights = verts.map((p) => p[1]);
    const [low, high] = [Math.min(...heights), Math.max(...heights)];
    const tint = (face, c) => {
        if (!top) return rgb[c];
        const t = (face.reduce((s, i) => s + verts[i][1], 0) / face.length - low) / (high - low || 1);
        return Math.round(rgb[c] + (parseInt(top.slice(c * 2, c * 2 + 2), 16) - rgb[c]) * t);
    };
    // normals were taken on the unturned part (their sign needs its own axis); now turn and place both
    const placed = verts.map((p) => turn(p, spin).map((v, i) => v + move[i]));
    const turned = normals.map((n) => turn(n, spin));

    const out = path.join(dir, 'data');
    fs.mkdirSync(out, { recursive: true });
    const files = {
        vx: placed.map((p) => round(p[0])), vy: placed.map((p) => round(p[1])), vz: placed.map((p) => round(p[2])),
        f1: faces.map((f) => f[0] + 1), f2: faces.map((f) => f[1] + 1), f3: faces.map((f) => f[2] + 1), f4: faces.map((f) => f[3] + 1),
        nx: turned.map((n) => round(n[0])), ny: turned.map((n) => round(n[1])), nz: turned.map((n) => round(n[2])),
        cr: faces.map((face) => tint(face, 0)), cg: faces.map((face) => tint(face, 1)), cb: faces.map((face) => tint(face, 2)),
    };
    const file = (key) => path.join(out, `${name}_${key}.txt`);
    let before = 0;
    if (opt.add) {
        if (!fs.existsSync(file('vx'))) throw new Error(`--add: no model '${name}' in data/ yet (make its first part without --add)`);
        const old = Object.fromEntries(Object.keys(files).map((key) => [key, fs.readFileSync(file(key), 'utf8').split(/\r?\n/).filter((v) => v !== '').map(Number)]));
        for (const key of ['f1', 'f2', 'f3', 'f4']) files[key] = files[key].map((v) => v + old.vx.length);
        for (const key of Object.keys(files)) files[key] = [...old[key], ...files[key]];
        before = old.f1.length;
    }
    for (const [key, list] of Object.entries(files)) fs.writeFileSync(file(key), list.join('\n') + '\n');
    // the renderer's depth buckets need the radius of the whole model
    const reach = Math.ceil(Math.max(...files.vx.map((x, i) => Math.hypot(x, files.vy[i], files.vz[i]))));
    // where the part ended up, so that the next one can be placed without opening the data
    const span = (a) => `${round(Math.min(...placed.map((p) => p[a])))}..${round(Math.max(...placed.map((p) => p[a])))}`;
    return `this part spans x ${span(0)}  y ${span(1)}  z ${span(2)} (the default camera shows 1 unit as 1 px at the centre)\nmesh ${name}${opt.add ? ' +' + kind : ''}: ${files.vx.length} vertices, ${files.f1.length} faces (this part: ${before + 1}-${files.f1.length}), radius ${reach}${opt.add ? '' : ` -> data/${name}_{vx,vy,vz,f1,f2,f3,f4,nx,ny,nz,cr,cg,cb}.txt (lib mesh3d declares model_*)`}`;
}

/** colour the faces of a written model from face `from` on whose centre passes `test(x, y, z)` */
function paintFaces(dir, name, from, color, test) {
    const hex = /^#?([0-9a-f]{6})$/i.exec(String(color));
    if (!hex) throw new Error(`a colour is #rrggbb (--hair also none): ${color}`);
    const file = (key) => path.join(dir, `${name}_${key}.txt`);
    const read = (key) => fs.readFileSync(file(key), 'utf8').split('\n').filter(Boolean).map(Number);
    const at = ['vx', 'vy', 'vz'].map(read);
    const corners = ['f1', 'f2', 'f3', 'f4'].map(read);
    const paint = ['cr', 'cg', 'cb'].map(read);
    for (let f = from; f < corners[0].length; f++) {
        const centre = at.map((v) => corners.reduce((s, c) => s + v[c[f] - 1], 0) / 4);
        if (test(...centre)) [0, 2, 4].forEach((i, c) => { paint[c][f] = parseInt(hex[1].slice(i, i + 2), 16); });
    }
    ['cr', 'cg', 'cb'].forEach((key, c) => fs.writeFileSync(file(key), paint[c].join('\n') + '\n'));
}

/**
 * A plain person in parts that turn at the joints: a starting point to reshape and dress for the work, not a finished character.
 * Writes the model data and lib/NAME.kw (functions that place it in a pose).
 */
function human(dir, opt) {
    if (!dir) throw new Error(`${product.cmd} mesh human DIR [--as fnName] [--add] [--size HEIGHT] [--scale width,1,depth] [--skin #] [--hair #|none] [--shirt #] [--pants #] [--shoes #] [--sleeve long|short] [--seg N]`);
    // the parts go into the lists lib/mesh3d reads (model_*); --as names the functions, --add keeps the parts already there
    const name = String(opt.name ?? 'model');
    const fn = String(opt.as ?? 'human');
    if (![name, fn].every((v) => /^[A-Za-z_]\w*$/.test(v))) throw new Error('--name, --as: letters, digits, _');
    const h = Number(opt.size ?? 100);
    const [wide, , deep] = String(opt.scale ?? '1,1,1').split(',').map(Number);
    const seg = Math.max(6, Number(opt.seg ?? 8));
    const colour = { skin: opt.skin ?? '#d9a983', hair: opt.hair ?? '#3b2a20', shirt: opt.shirt ?? '#4a7ab0', pants: opt.pants ?? '#3d4450', shoes: opt.shoes ?? '#24262b' };
    const long = String(opt.sleeve ?? 'short') === 'long';
    const data = path.join(dir, 'data');
    const count = () => (fs.existsSync(path.join(data, `${name}_f1.txt`)) ? fs.readFileSync(path.join(data, `${name}_f1.txt`), 'utf8').split('\n').filter(Boolean).length : 0);
    if (!opt.add) fs.rmSync(path.join(data, `${name}_f1.txt`), { force: true });
    const ranges = {};
    let first = !opt.add;
    // Every piece hangs from its joint at the origin: a limb downwards, the body and head upwards. The renderer sorts whole
    // faces, so pieces of different colours must not pass through each other: one surface per part, coloured by height.
    const piece = (part, kind, o) => {
        const before = first ? 0 : count();
        mesh(kind, dir, { name, seg, rings: 6, ...o, ...(first ? {} : { add: true }) });
        first = false;
        const r = ranges[part] ?? (ranges[part] = [before + 1, 0]);
        r[1] = count();
        return before;
    };
    // the outline is "radius,height" from the bottom up, in body heights
    const turned = (part, outline, color, scale = '1,1,1') => piece(part, 'revolve', { color, scale, profile: outline.split(' ').map((p) => p.split(',').map((v) => Number(v) * h).join(',')).join(' ') });
    const torso = 0.3 * h, neck = 0.04 * h, head = 0.075 * h, upper = 0.17 * h, fore = 0.16 * h, thigh = 0.23 * h, shin = 0.23 * h;
    const [hem, collar, arm] = [0.065 * h, 0.305 * h, 0.037 * h];
    const trunk = turned('body', '0,-0.045 0.06,-0.035 0.085,0 0.084,0.065 0.081,0.1 0.095,0.19 0.1,0.235 0.1,0.264 0.087,0.283 0.031,0.305 0.028,0.346 0,0.346', colour.pants, `${1.15 * wide},1,${0.7 * deep}`);
    paintFaces(data, name, trunk, colour.shirt, (x, y) => y > hem && y < collar);
    paintFaces(data, name, trunk, colour.skin, (x, y) => y > collar);
    // details go in before the surface they sit on: at the same depth the face added first is drawn on top
    for (const x of [-0.32, 0.32]) piece('head', 'box', { size: head * 0.12, seg: 1, color: '#22232a', at: `${x * head},${neck + head * 1.08},${-head * 0.87}`, scale: '1,0.8,0.15' });
    piece('head', 'box', { size: head * 0.24, seg: 1, color: '#8a4f47', at: `0,${neck + head * 0.55},${-head * 0.86}`, scale: '1,0.22,0.1' });
    const skull = piece('head', 'sphere', { size: head, seg: 12, rings: 8, color: colour.skin, at: `0,${neck + head},0`, scale: '0.9,1.05,0.95' });
    // hair is paint on the head itself: a second shell through it would sort wrongly
    if (colour.hair !== 'none') paintFaces(data, name, skull, colour.hair, (x, y, z) => y > neck + head * 1.55 || (z > head * 0.15 && y > neck + head * 0.55) || (Math.abs(x) > head * 0.72 && z > -head * 0.3 && y > neck + head));
    for (const [part, sleeve] of [['armUp', colour.shirt], ['armLow', long ? colour.shirt : colour.skin]]) {
        if (part === 'armUp') {
            // a short sleeve ends above the elbow, so that both sides of the joint are skin
            const from = turned(part, '0,-0.198 0.02,-0.192 0.028,-0.17 0.0305,-0.11 0.035,-0.11 0.037,-0.01 0.028,0.022 0,0.033', long ? sleeve : colour.skin);
            if (!long) paintFaces(data, name, from, sleeve, (x, y) => y > -0.112 * h);
        } else {
            turned(part, '0,-0.158 0.022,-0.153 0.026,-0.14 0.028,0 0.02,0.02 0,0.028', sleeve);
        }
    }
    piece('armLow', 'sphere', { size: 0.032 * h, color: colour.skin, at: `0,${-fore - 0.02 * h},0`, scale: '0.8,1.1,0.6' });
    turned('legUp', '0,-0.262 0.025,-0.252 0.036,-0.23 0.045,-0.1 0.045,0 0.032,0.018 0,0.026', colour.pants);
    turned('legLow', '0,-0.245 0.022,-0.238 0.026,-0.23 0.03,-0.2 0.037,-0.08 0.036,0 0.026,0.025 0,0.034', colour.pants);
    piece('legLow', 'box', { size: 0.035 * h, seg: 2, color: colour.shoes, at: `0,${-shin - 0.015 * h},${-0.03 * h}`, scale: '1,0.6,2' });

    const n = (v) => round(v);
    const add = (part, x, y, z, pitch, roll) => `  &m3_pose(${ranges[part][0]}, ${ranges[part][1]}, ${x}, ${y}, ${z}, :turn, ${pitch}, ${roll})`;
    // where a point of the body's own frame (x across, y up) lands after the turn
    const wx = (x, z = 0) => `:x + ${n(x)} * cos(:turn) + (${z}) * sin(:turn)`;
    const wz = (x, z = 0) => `:z + (${z}) * cos(:turn) - ${n(x)} * sin(:turn)`;
    const limbPair = (side, sx, top, up, low, upLength, spread) => {
        const [a, b] = [`:${up}`, `:${low}`];
        // the elbow or knee is where the upper part really ends: tilted sideways (spread), then swung
        const tilt = (spread * Math.PI) / 180;
        const [ex, drop] = [sx + upLength * Math.sin(tilt), upLength * Math.cos(tilt)];
        return [
            add(side === 'arm' ? 'armUp' : 'legUp', wx(sx), `:y + ${n(top)}`, wz(sx), a, spread),
            add(side === 'arm' ? 'armLow' : 'legLow', wx(ex, `0 - ${n(drop)} * sin(${a})`), `:y + ${n(top)} - ${n(drop)} * cos(${a})`, wz(ex, `0 - ${n(drop)} * sin(${a})`), `${a} ${side === 'arm' ? '+' : '-'} ${b}`, spread),
        ];
    };
    const hip = thigh + shin + 0.03 * h;
    const shoulder = hip + 0.255 * h;
    // the arms hang beside the torso; only the rounded shoulder reaches in (shirt on shirt), so that they do not float
    const side = 0.115 * h * wide + 0.75 * arm;
    const lib = `# ${fn}: a plain jointed person made by \`mesh human\`. A base to change for the work (proportions, clothes, extra parts, poses),
# not to ship as it is. Include after lib/mesh3d.kw; call between &m3_begin() and &m3_flush(). x y z = the point between the feet.
# Angles in degrees: positive swings a limb forward (arm, leg) or bends a joint (elbow forward, knee back). turn 0 faces the camera.
def ${fn}_pose(x, y, z, turn, armL, elbowL, armR, elbowR, legL, kneeL, legR, kneeR)
${add('body', ':x', `:y + ${n(hip)}`, ':z', 0, 0)}
${add('head', ':x', `:y + ${n(hip + torso)}`, ':z', 0, 0)}
${[...limbPair('arm', -side, shoulder, 'armL', 'elbowL', upper, -6), ...limbPair('arm', side, shoulder, 'armR', 'elbowR', upper, 6), ...limbPair('leg', -0.058 * h * wide, hip, 'legL', 'kneeL', thigh, 0), ...limbPair('leg', 0.058 * h * wide, hip, 'legR', 'kneeR', thigh, 0)].join('\n')}

def ${fn}_stand(x, y, z, turn)
  &${fn}_pose(:x, :y, :z, :turn, 0, 8, 0, 8, 0, 0, 0, 0)

# phase: add 6..10 degrees a tick while moving
def ${fn}_walk(x, y, z, turn, phase)
  local s
  ^s = sin(:phase)
  &${fn}_pose(:x, :y + abs(cos(:phase)) * ${n(0.012 * h)}, :z, :turn, 0 - 28 * ^s, 18, 28 * ^s, 18, 26 * ^s, 20 + 18 * cos(:phase), 0 - 26 * ^s, 20 - 18 * cos(:phase))
`;
    fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'lib', `${fn}.kw`), lib);
    return [`person ${n(h)} tall: faces ${ranges.body[0]}-${count()} of data/${name}_*.txt, and lib/${fn}.kw (${fn}_pose, ${fn}_stand, ${fn}_walk)`,
        `\`${product.cmd} lib mesh3d DIR\`, then include lib/mesh3d.kw and lib/${fn}.kw`,
        'A base to adapt to the work (colours, proportions, extra parts, its own poses), not a finished character.'].join('\n');
}
