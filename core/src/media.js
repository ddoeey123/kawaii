// Reading a reference to copy (video, picture or music), in the same Edge/Chrome that runs works: nothing else to install.
import fs from 'node:fs';
import path from 'node:path';
import { openEngine } from './engine.js';

const TYPES = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg' };

// runs inside the page. stage units are Entry's: 480x270 around the centre, up is +y; the source is fitted into it whole
async function setup(type) {
    const blob = new Blob([await (await fetch('/media')).arrayBuffer()], { type });
    const bytes = () => blob.arrayBuffer();
    const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
    const once = (node, name) => new Promise((ok, no) => {
        const unreadable = () => no(new Error('this browser cannot read the file (needs Chrome or Edge; try mp4, png, mp3)'));
        const guard = setTimeout(unreadable, 30000); // never wait for ever on a damaged file
        node.addEventListener(name, () => { clearTimeout(guard); ok(); }, { once: true });
        node.addEventListener('error', () => { clearTimeout(guard); unreadable(); }, { once: true });
    });
    let source = null;
    let width = 0;
    let height = 0;
    let duration = 0;
    if (type.startsWith('image')) {
        source = new Image();
        const ready = once(source, 'load');
        source.src = URL.createObjectURL(blob);
        await ready;
        [width, height] = [source.naturalWidth, source.naturalHeight];
    } else if (type.startsWith('video')) {
        source = document.createElement('video');
        source.muted = true;
        source.preload = 'auto';
        const ready = once(source, 'loadeddata');
        source.src = URL.createObjectURL(blob);
        await ready;
        // a recorded webm does not say how long it is until it has been sought to the end
        if (!Number.isFinite(source.duration)) {
            source.currentTime = 1e9;
            // the length may arrive after the seek itself
            for (let i = 0; !Number.isFinite(source.duration) || source.seeking; i++) {
                if (i > 600) throw new Error('the length of this video cannot be read: save it as mp4');
                await new Promise((r) => setTimeout(r, 50));
            }
        }
        [width, height, duration] = [source.videoWidth, source.videoHeight, source.duration];
    }
    const seek = async (t) => {
        if (!duration) return;
        const to = Math.max(0, Math.min(duration - 0.001, t));
        if (Math.abs(source.currentTime - to) < 1e-4) return;
        const seen = once(source, 'seeked');
        source.currentTime = to;
        await seen;
    };
    const fit = () => Math.min(480 / width, 270 / height); // stage px per source px
    const stage = (w, h) => {
        const out = canvas(w, h);
        const c = out.getContext('2d', { willReadFrequently: true });
        c.fillStyle = '#000';
        c.fillRect(0, 0, w, h);
        const k = fit() * (w / 480);
        c.drawImage(source, (w - width * k) / 2, (h - height * k) / 2, width * k, height * k);
        return out;
    };
    const label = (c, text, x, y) => {
        c.font = '12px monospace';
        c.fillStyle = 'rgba(0,0,0,.6)';
        c.fillRect(x, y, c.measureText(text).width + 8, 15);
        c.fillStyle = '#fff';
        c.fillText(text, x + 4, y + 11);
    };
    const grid = (c, x0, y0, w) => {
        const k = w / 480;
        c.strokeStyle = 'rgba(0,255,255,.35)';
        c.lineWidth = 1;
        c.font = '10px monospace';
        for (let x = -200; x <= 200; x += 40) {
            c.beginPath();
            c.moveTo(x0 + (x + 240) * k, y0);
            c.lineTo(x0 + (x + 240) * k, y0 + 270 * k);
            c.stroke();
            c.fillStyle = '#0ff';
            c.fillText(x, x0 + (x + 240) * k + 2, y0 + 270 * k - 3);
        }
        for (let y = -120; y <= 120; y += 40) {
            c.beginPath();
            c.moveTo(x0, y0 + (135 - y) * k);
            c.lineTo(x0 + w, y0 + (135 - y) * k);
            c.stroke();
            c.fillStyle = '#0ff';
            c.fillText(y, x0 + 2, y0 + (135 - y) * k - 2);
        }
    };
    // the channels of [from, until] at `rate`
    const audio = async (rate, from, until) => {
        const context = new OfflineAudioContext(1, 1, rate);
        const decoded = await context.decodeAudioData(await bytes()).catch(() => { throw new Error('no readable sound in this file'); });
        const cut = [Math.round((from ?? 0) * rate), until === null ? decoded.length : Math.round(until * rate)];
        return Array.from({ length: Math.min(2, decoded.numberOfChannels) }, (_, ch) => decoded.getChannelData(ch).subarray(...cut));
    };
    window.kwMedia = {
        info: () => ({ width, height, duration }),
        async sheet(times, withGrid) {
            const n = times.length;
            const cols = n === 1 ? 1 : n <= 4 ? 2 : n <= 15 ? 3 : 4;
            const rows = Math.ceil(n / cols);
            const w = Math.floor(Math.min(n === 1 ? 960 : (1284 - 4 * (cols - 1)) / cols, ((1500 / rows - 4) * 16) / 9));
            const h = Math.round((w * 9) / 16);
            const out = canvas(cols * w + (cols - 1) * 4, rows * (h + 4) - 4);
            const c = out.getContext('2d');
            c.fillStyle = '#f0f';
            c.fillRect(0, 0, out.width, out.height);
            for (const [i, t] of times.entries()) {
                await seek(t);
                const x = (i % cols) * (w + 4);
                const y = Math.floor(i / cols) * (h + 4);
                c.drawImage(stage(w, h), x, y);
                if (withGrid) grid(c, x, y, w);
                if (duration) label(c, `${Math.round(t * 1000) / 1000}s`, x, y);
            }
            return out.toDataURL('image/png');
        },
        // times where the whole picture changes at once
        async cuts(from, until) {
            const step = until - from > 60 ? 1 / 12 : 1 / 24;
            const found = [];
            let last = null;
            for (let t = from; t < until; t += step) {
                await seek(t);
                const now = stage(64, 36).getContext('2d').getImageData(0, 0, 64, 36).data;
                if (last) {
                    let sum = 0;
                    for (let i = 0; i < now.length; i += 4) sum += Math.abs(now[i] - last[i]) + Math.abs(now[i + 1] - last[i + 1]) + Math.abs(now[i + 2] - last[i + 2]);
                    if (sum / (64 * 36 * 3) > 25 && !(found.length && t - found.at(-1) < 0.2)) found.push(t);
                }
                last = now;
            }
            return found.map((t) => Math.round(t * 100) / 100);
        },
        // one element, at the source's own resolution; `key` makes that flat colour see-through
        async crop(t, x, y, w, h, key) {
            await seek(t);
            const k = fit();
            const out = canvas(Math.round(w / k), Math.round(h / k));
            const c = out.getContext('2d');
            const sx = (x - w / 2 + (width * k) / 2) / k;
            const sy = ((height * k) / 2 - (y + h / 2)) / k;
            c.drawImage(source, -sx, -sy);
            if (key) {
                const want = [1, 3, 5].map((i) => parseInt(key.slice(i, i + 2), 16));
                const image = c.getImageData(0, 0, out.width, out.height);
                const d = image.data;
                for (let i = 0; i < d.length; i += 4) {
                    const off = Math.hypot(d[i] - want[0], d[i + 1] - want[1], d[i + 2] - want[2]);
                    d[i + 3] = Math.min(d[i + 3], Math.max(0, (off - 40) * 4));
                }
                c.putImageData(image, 0, 0);
            }
            return out.toDataURL('image/png');
        },
        async wav(from, until) {
            const channels = await audio(44100, from, until);
            const n = channels.length;
            const data = channels[0].length * n * 2;
            const out = new DataView(new ArrayBuffer(44 + data));
            const text = (at, s) => [...s].forEach((ch, i) => out.setUint8(at + i, ch.charCodeAt(0)));
            text(0, 'RIFF');
            out.setUint32(4, 36 + data, true);
            text(8, 'WAVEfmt ');
            out.setUint32(16, 16, true);
            out.setUint16(20, 1, true);
            out.setUint16(22, n, true);
            out.setUint32(24, 44100, true);
            out.setUint32(28, 44100 * n * 2, true);
            out.setUint16(32, n * 2, true);
            out.setUint16(34, 16, true);
            text(36, 'data');
            out.setUint32(40, data, true);
            channels.forEach((samples, ch) => samples.forEach((v, i) => out.setInt16(44 + (i * n + ch) * 2, Math.max(-1, Math.min(1, v)) * 32767, true)));
            const all = new Uint8Array(out.buffer);
            let s = '';
            for (let i = 0; i < all.length; i += 32768) s += String.fromCharCode(...all.subarray(i, i + 32768));
            return btoa(s);
        },
        // tempo from how loudness jumps repeat; `hits` are the strongest jumps (accents to cue on)
        async beats(from, until) {
            const channels = await audio(22050, from, until);
            const samples = channels[0].map((v, i) => channels.reduce((sum, c) => sum + c[i], 0) / channels.length);
            const loud = [];
            for (let i = 0; i + 441 <= samples.length; i += 441) {
                let sum = 0;
                for (let j = 0; j < 441; j++) sum += samples[i + j] ** 2;
                loud.push(Math.log1p(100 * Math.sqrt(sum / 441)));
            }
            const raw = loud.map((v, i) => Math.max(0, v - (loud[i - 1] ?? v)));
            const onset = raw.map((v, i) => v + 0.5 * ((raw[i - 1] ?? 0) + (raw[i + 1] ?? 0)));
            const at = (i) => { const k = Math.floor(i); return (onset[k] ?? 0) * (1 - i + k) + (onset[k + 1] ?? 0) * (i - k); };
            let best = null;
            for (let bpm = 60; bpm <= 200; bpm += 0.5) {
                const lag = 3000 / bpm;
                let sum = 0;
                for (let i = Math.ceil(lag); i < onset.length; i++) sum += onset[i] * at(i - lag);
                // half and double tempo repeat just as well: lean to the usual range
                const score = (sum / (onset.length - lag)) * Math.exp(-0.5 * Math.log2(bpm / 120) ** 2);
                if (!best || score > best.score) best = { bpm, lag, score };
            }
            let first = { p: 0, sum: -1 };
            for (let p = 0; p < best.lag; p++) {
                let sum = 0;
                for (let i = p; i < onset.length; i += best.lag) sum += at(i);
                if (sum > first.sum) first = { p, sum };
            }
            const mean = raw.reduce((a, b) => a + b, 0) / raw.length;
            const spread = Math.sqrt(raw.reduce((a, b) => a + (b - mean) ** 2, 0) / raw.length);
            const peaks = raw.map((v, i) => ({ v, i })).filter(({ v }) => v > mean + 2 * spread).sort((a, b) => b.v - a.v);
            const hits = [];
            for (const { i } of peaks) if (hits.length < 40 && hits.every((h) => Math.abs(h - i) >= 8)) hits.push(i);
            const time = (i) => Math.round(((from ?? 0) + i * 0.02) * 100) / 100;
            return { bpm: best.score > 0 ? best.bpm : 0, first: time(first.p), hits: hits.sort((a, b) => a - b).map(time) };
        },
        // the reference and the work's stage at the same moments, side by side
        async compare(shots) {
            const n = shots.length;
            const cols = n > 4 ? 2 : 1;
            const w = cols === 1 ? 640 : 320;
            const h = (w * 9) / 16;
            const out = canvas(cols * (2 * w + 4) + (cols - 1) * 12, Math.ceil(n / cols) * (h + 4) - 4);
            const c = out.getContext('2d');
            c.fillStyle = '#f0f';
            c.fillRect(0, 0, out.width, out.height);
            const off = [];
            const small = (image) => {
                const s = canvas(96, 54).getContext('2d', { willReadFrequently: true });
                s.drawImage(image, 0, 0, 96, 54);
                return s.getImageData(0, 0, 96, 54).data;
            };
            for (const [i, shot] of shots.entries()) {
                const work = new Image();
                const ready = once(work, 'load');
                work.src = shot.url;
                await ready;
                await seek(shot.ref);
                const x = (i % cols) * (2 * w + 16);
                const y = Math.floor(i / cols) * (h + 4);
                const frame = stage(w, h);
                c.drawImage(frame, x, y);
                c.drawImage(work, x + w + 4, y, w, h);
                label(c, `source ${Math.round(shot.ref * 1000) / 1000}s`, x, y);
                label(c, `work ${shot.label}`, x + w + 4, y);
                const a = small(frame);
                const b = small(work);
                let sum = 0;
                for (let k = 0; k < a.length; k += 4) sum += Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]);
                off.push(Math.round((sum / (96 * 54 * 3 * 255)) * 1000) / 10);
            }
            return { url: out.toDataURL('image/png'), off };
        },
    };
}

async function open(file) {
    const type = TYPES[path.extname(file).slice(1).toLowerCase()];
    if (!type) throw new Error(`ref reads video, picture or music files (${Object.keys(TYPES).join(' ')})`);
    if (!fs.existsSync(file)) throw new Error(`file not found: ${file}`);
    const browser = await openEngine({ page: '<!doctype html><meta charset="utf-8"><script>window.__ready = true</script>', files: new Map([['media', fs.readFileSync(file)]]), scale: 1 });
    try {
        await browser.evaluate(`(${setup})(${JSON.stringify(type)})`);
    } catch (e) {
        await browser.close();
        throw e;
    }
    return { type, call: (name, ...args) => browser.evaluate(`kwMedia.${name}(${args.map((a) => JSON.stringify(a ?? null)).join(',')})`), close: browser.close };
}

const save = (file, data) => {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    const bytes = Buffer.from(data.slice(data.indexOf(',') + 1), 'base64');
    fs.writeFileSync(file, bytes);
    return `${path.resolve(file)} (${Math.ceil(bytes.length / 1024)} KB)`;
};
const seconds = (value, flag) => {
    if (value === undefined) return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) throw new Error(`${flag} takes seconds`);
    return n;
};

/** `ref FILE [--at 1,2 | --from s --until s --step s] [--grid] [--cuts] [--beats] [--crop x,y,w,h [--key #rrggbb]] [--sound out.wav]` */
export async function ref(file, opt = {}) {
    const from = seconds(opt.from, '--from');
    const until = seconds(opt.until, '--until');
    const media = await open(file);
    try {
        const { width, height, duration } = await media.call('info');
        const sounding = media.type.startsWith('audio') || media.type.startsWith('video');
        const out = [`${path.basename(file)}: ${width ? `${width}x${height}` : 'sound'}${duration ? `, ${Math.round(duration * 100) / 100}s` : ''}`];
        const given = opt.at === undefined ? [] : String(opt.at).split(',').map((t) => seconds(t, '--at'));
        if (opt.crop) {
            const box = String(opt.crop).split(',').map(Number);
            if (box.length !== 4 || box.some((v) => !Number.isFinite(v)) || !(box[2] > 0 && box[3] > 0)) throw new Error('--crop x,y,w,h in stage units (x,y = the centre of the area; --grid shows them)');
            if (opt.key && !/^#[0-9a-fA-F]{6}$/.test(opt.key)) throw new Error('--key #rrggbb');
            const target = opt.o ?? '.kawai/shots/crop.png';
            const url = await media.call('crop', given[0] ?? from ?? 0, ...box, opt.key);
            out.push(`cropped ${save(target, url)}`, `same size and place in a work: picture "${target.replaceAll('\\', '/')}" + scale ${Number(Math.min(480 / width, 270 / height).toFixed(4))} ${Number(Math.min(480 / width, 270 / height).toFixed(4))} + at ${box[0]} ${box[1]}`);
            return out.join('\n');
        }
        if (opt.sound) {
            const data = await media.call('wav', from, until);
            out.push(`sound ${save(opt.sound, data)}  (a work may be 50 MB at most: keep only the part it plays)`);
        }
        if (opt.beats) {
            const b = await media.call('beats', from, until);
            out.push(`bpm ${b.bpm}, first beat ${b.first}s`, `accents (s): ${b.hits.join(' ')}`);
        }
        if (width) {
            if (opt.cuts && duration) out.push(`cuts: ${(await media.call('cuts', from ?? 0, Math.min(until ?? duration, duration))).join(' ') || 'none'}`);
            // a sheet unless only the sound was asked about
            if (given.length || opt.grid || opt.step || !(opt.sound || opt.beats || opt.cuts)) {
                // a time past the end would show the last frame under another name
                let times = duration ? given.filter((t) => t < duration) : given;
                if (times.length < given.length) out.push(`past the end, left out: ${given.filter((t) => t >= duration).join(' ')}`);
                if (given.length && !times.length) return out.join('\n');
                if (!times.length && !duration) times = [0];
                if (!times.length) {
                    const a = from ?? 0;
                    const b = Math.min(until ?? duration, duration);
                    const step = seconds(opt.step, '--step') || (b - a) / 12;
                    for (let i = 0; a + i * step < b - 1e-6 && times.length < 48; i++) times.push(a + i * step + 0.001);
                }
                if (times.length > 48) throw new Error('at most 48 frames on one sheet: narrow --from/--until');
                out.push(`frames ${save(opt.o ?? '.kawai/shots/ref.png', await media.call('sheet', times, Boolean(opt.grid)))}`);
            }
        } else if (!sounding) throw new Error('nothing to read in this file');
        return out.join('\n');
    } finally {
        await media.close();
    }
}

/** `play --ref FILE [--offset s]`: the shots of a run beside the source, work time t beside source time t + offset */
export async function compare(file, offset, taken, folder) {
    const media = await open(file);
    try {
        const { duration } = await media.call('info');
        const shots = taken.map(([label, url]) => ({ label, url, ref: Math.max(0, Math.min(duration || Infinity, parseFloat(label) + offset)) }));
        const { url, off } = await media.call('compare', shots);
        const saved = save(path.join(folder, 'compare.png'), url);
        return `compare ${saved}: ${shots.map((s, i) => `${s.label} differs ${off[i]}%`).join(', ')}  (a rough figure: look at the picture)`;
    } finally {
        await media.close();
    }
}
