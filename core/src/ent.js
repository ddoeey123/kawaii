// .ent = gzip(ustar tar): temp/project.json + temp/aa/bb/{image,thumb,sound}/<id>.<ext>
import { product, stamp } from './product.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

export function untar(buf) {
    const files = new Map();
    let longName = null;
    for (let at = 0; at + 512 <= buf.length;) {
        const str = (from, len) => buf.toString('utf8', at + from, at + from + len).replace(/\0[\s\S]*$/, '');
        let name = str(0, 100);
        if (!name) break;
        const size = parseInt(str(124, 12).replace(/[^0-7]/g, ''), 8) || 0;
        const type = String.fromCharCode(buf[at + 156] || 48);
        const prefix = str(345, 155);
        if (prefix) name = `${prefix}/${name}`;
        const body = buf.subarray(at + 512, at + 512 + size);
        at += 512 + Math.ceil(size / 512) * 512;
        if (type === 'L') longName = body.toString('utf8').replace(/\0[\s\S]*$/, '');
        else if (type === 'x') longName = /\d+ path=([^\n]+)/.exec(body.toString('utf8'))?.[1] ?? null;
        else {
            if (type === '0' || type === '\0') files.set((longName ?? name).replace(/^\.\//, ''), body);
            longName = null;
        }
    }
    return files;
}

function header(name, size, type) {
    if (Buffer.byteLength(name) > 100) throw new Error(`tar path too long: ${name}`);
    const h = Buffer.alloc(512);
    const oct = (value, from, len) => h.write(value.toString(8).padStart(len - 1, '0') + '\0', from);
    h.write(name, 0);
    oct(type === '5' ? 0o755 : 0o644, 100, 8);
    oct(0, 108, 8);
    oct(0, 116, 8);
    oct(size, 124, 12);
    oct(Math.floor(Date.now() / 1000), 136, 12);
    h.write('        ', 148);
    h.write(type, 156);
    h.write('ustar\0' + '00', 257);
    h.write([...h].reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', 148);
    return h;
}

export function tar(files) {
    const parts = [];
    const dirs = new Set();
    for (const [name, body] of files) {
        const segments = name.split('/');
        for (let i = 1; i < segments.length; i++) {
            const dir = segments.slice(0, i).join('/') + '/';
            if (!dirs.has(dir)) {
                dirs.add(dir);
                parts.push(header(dir, 0, '5'));
            }
        }
        parts.push(header(name, body.length, '0'), body, Buffer.alloc((512 - (body.length % 512)) % 512));
    }
    parts.push(Buffer.alloc(1024));
    return Buffer.concat(parts);
}

export function readEnt(file) {
    const raw = fs.readFileSync(file);
    const files = untar(raw[0] === 0x1f && raw[1] === 0x8b ? zlib.gunzipSync(raw) : raw);
    const json = files.get('temp/project.json');
    if (!json) throw new Error(`${file}: temp/project.json not found (is this a .ent file?)`);
    files.delete('temp/project.json');
    return { project: JSON.parse(json.toString('utf8')), files };
}

export function writeEnt(file, project, files) {
    // every .ent leaves through here, so what a product puts on a work cannot be left out by one of the ways of making it
    stamp(project, blockId);
    product.seal?.(project);
    const all = new Map([['temp/project.json', Buffer.from(JSON.stringify(project))], ...files]);
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    // write-then-rename so a failed build never leaves a half file over the previous one
    fs.writeFileSync(`${file}.part`, zlib.gzipSync(tar(all), { memLevel: 6 }));
    fs.renameSync(`${file}.part`, file);
}

// ---- ids, generated the same way Entry does -------------------------------

// one id is never handed out twice in a work
const taken = new Set();
/** ids this run made itself (not the ones an earlier build or an imported work brought along) */
export const minted = new Set();
export const resetIds = (known = '') => {
    taken.clear();
    for (const m of known.matchAll(/"id":"(\w{4})"/g)) taken.add(m[1]);
};

// ids made while `scratch` is on are throw-away (a verification build): they are not kept as taken
let scratch = 0;
export const scratchIds = (fn) => {
    scratch++;
    try {
        return fn();
    } finally {
        scratch--;
    }
};

const FILTER_LIMIT = 100000;

function fresh(make) {
    for (let tries = 0; ; tries++) {
        const id = make();
        // bounded retries: a very large work (100k+ ids) takes plain ids instead of searching on
        const filtered = product.idFilter && taken.size < FILTER_LIMIT && tries < 400;
        if (id.length !== 4 || taken.has(id) || (filtered && !product.idFilter(id))) continue;
        if (!scratch) { taken.add(id); minted.add(id); }
        return id;
    }
}

/** block / executor id: Entry.Utils.generateId */
export const blockId = () => fresh(() => `0000${((Math.random() * 36 ** 4) << 0).toString(36)}`.slice(-4));

/** object / picture / sound / variable id: Entry.generateHash */
export const hashId = () => fresh(() => Math.random().toString(36).slice(2, 6));

const base36 = (value, len) => Math.abs(value).toString(36).padStart(len, '0').slice(0, len);

function machineSegment() {
    const nets = os.networkInterfaces() ?? {};
    let value;
    // same loop as the `puid` package the offline editor ships
    outer: for (const i in nets) {
        for (const v in i) {
            if (nets[i][v]?.address.length && !nets[i][v].internal) {
                value = nets[i][v].address;
                break outer;
            }
        }
    }
    return crypto.createHash('md5').update(value || os.hostname(), 'utf8').digest('hex').slice(-6);
}

/** asset file name: offline editor's createFileId = uid(8) + puid */
export function fileId() {
    const uid = Math.random().toString(35).slice(2, 10).padEnd(8, '0');
    return uid + base36(Date.now(), 8) + base36(process.pid, 4) + machineSegment() + base36(process.hrtime()[1], 6);
}

export const assetPath = (id, kind, ext) => `temp/${id.slice(0, 2)}/${id.slice(2, 4)}/${kind}/${id}.${ext}`;

// ---- media metadata -------------------------------------------------------

export function imageSize(buf, ext) {
    if (ext === 'png' && buf.length > 24) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    if (ext === 'gif') return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    if (ext === 'jpg' || ext === 'jpeg') {
        for (let at = 2; at + 9 < buf.length;) {
            const marker = buf[at + 1];
            if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
                return { width: buf.readUInt16BE(at + 7), height: buf.readUInt16BE(at + 5) };
            }
            at += 2 + buf.readUInt16BE(at + 2);
        }
    }
    if (ext === 'bmp') return { width: buf.readInt32LE(18), height: Math.abs(buf.readInt32LE(22)) };
    if (ext === 'svg') {
        const tag = /<svg[^>]*>/i.exec(buf.toString('utf8'))?.[0] ?? '';
        const attr = (n) => parseFloat(new RegExp(`\\s${n}=["']([\\d.]+)(px)?["']`).exec(tag)?.[1]);
        const box = /viewBox=["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(tag);
        const width = attr('width') || Number(box?.[1]);
        const height = attr('height') || Number(box?.[2]);
        if (width && height) return { width, height };
    }
    throw new Error(`cannot read image size (${ext}). only png, jpg, gif, bmp, svg`);
}

/** seconds, to one decimal like the editor */
export function soundDuration(buf, ext) {
    if (ext === 'wav') {
        const rate = buf.readUInt32LE(28);
        const data = buf.indexOf('data', 12);
        return Math.round((buf.readUInt32LE(data + 4) / rate) * 10) / 10;
    }
    if (ext !== 'mp3') throw new Error(`sound must be mp3 or wav (${ext})`);
    const RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
    const KBPS = {
        3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
        2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
    };
    let at = 0;
    if (buf.toString('latin1', 0, 3) === 'ID3') at = 10 + ((buf[6] << 21) | (buf[7] << 14) | (buf[8] << 7) | buf[9]);
    let seconds = 0;
    while (at + 4 < buf.length) {
        const version = (buf[at + 1] >> 3) & 3;
        const rate = RATES[version]?.[(buf[at + 2] >> 2) & 3];
        const kbps = KBPS[version === 3 ? 3 : 2][buf[at + 2] >> 4];
        if (buf[at] !== 0xff || (buf[at + 1] & 0xe0) !== 0xe0 || ((buf[at + 1] >> 1) & 3) !== 1 || !rate || !kbps) {
            at++;
            continue;
        }
        const samples = version === 3 ? 1152 : 576;
        seconds += samples / rate;
        at += Math.floor(((samples / 8) * kbps * 1000) / rate) + ((buf[at + 2] >> 1) & 1);
    }
    return Math.round(seconds * 10) / 10;
}
