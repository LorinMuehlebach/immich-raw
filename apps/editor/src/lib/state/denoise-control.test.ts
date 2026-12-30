import type { Progress } from '@immich-raw/ai';
import type { LinearImage } from '@immich-raw/decoder';
import { describe, expect, it } from 'vitest';
import { blendDenoise, denoiseKey, denoiseSeconds, denoisedSources } from '../ai-denoise.ts';
import { CANCELLED, DenoiseControl, type DenoiseRun, type DenoiseStatus } from './denoise-control.ts';

const img = (w: number, h: number, v: number): LinearImage => ({ width: w, height: h, data: new Uint16Array(w * h * 3).fill(v), halfSize: false });
const DECODER = { name: 'libraw-wasm', version: '1.6.0', demosaic: 'AHD', libraw: '0.22' };
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<T>((a, b) => ((resolve = a), (reject = b)));
  return { promise, resolve, reject };
}

/** A control on a fake photo: the full decode and the model are promises the test settles. */
function setup(o: { kept?: Uint16Array } = {}) {
  const full = img(4, 2, 1000);
  const decode = deferred<LinearImage>();
  let model = deferred<Uint16Array>();
  const statuses: DenoiseStatus[] = [];
  const log = { renders: 0, decodes: 0, runs: 0, cancels: 0, reads: [] as string[], progress: null as ((p: Progress) => void) | null };
  let photo: { key: string } | null = { key: 'a:1' };
  const control = new DenoiseControl({
    photo: () =>
      photo && {
        key: photo.key,
        session: {
          full: () => {
            log.decodes++;
            return decode.promise;
          },
          decoder: DECODER,
          meta: { rgbCam: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] } as never,
        },
      },
    requestRender: () => void log.renders++,
    status: (s) => void statuses.push(s),
    readKept: async (key) => {
      log.reads.push(key);
      return o.kept ?? null;
    },
    denoise: (_key, _full, _cam, onProgress): DenoiseRun => {
      log.runs++;
      log.progress = onProgress;
      const run = model;
      return { promise: run.promise, cancel: () => (log.cancels++, run.reject(new Error(CANCELLED))) };
    },
  });
  return {
    control,
    full,
    decode,
    statuses,
    log,
    half: img(2, 1, 1000),
    newModel: () => (model = deferred<Uint16Array>()),
    model: () => model,
    open: (key: string | null) => (photo = key ? { key } : null),
  };
}

describe('AI Denoise helpers', () => {
  it('mixes the decode with the denoised photo by Amount', () => {
    const orig = Uint16Array.from([0, 1000, 65535]);
    const den = Uint16Array.from([100, 500, 60000]);
    expect([...blendDenoise(orig, den, 0)]).toEqual([0, 1000, 65535]);
    expect([...blendDenoise(orig, den, 50)]).toEqual([50, 750, 62768]);
    expect([...blendDenoise(orig, den, 100)]).toEqual([100, 500, 60000]);
    expect([...blendDenoise(orig, den, 140)]).toEqual([100, 500, 60000]);
  });

  it('halves the mix for the preview', () => {
    const s = denoisedSources(img(5, 4, 2000), new Uint16Array(5 * 4 * 3).fill(1000), 100);
    expect([s.full.width, s.full.height, s.half.width, s.half.height]).toEqual([5, 4, 2, 2]);
    expect(s.half.data.every((v) => v === 1000)).toBe(true);
  });

  it('keys a result by photo, decoder and size', () => {
    const k = denoiseKey('a:1', DECODER, 6000, 4000);
    expect(k).toContain('a:1');
    expect(denoiseKey('a:1', { ...DECODER, version: '1.7.0' }, 6000, 4000)).not.toBe(k);
    expect(denoiseKey('a:1', DECODER, 3000, 2000)).not.toBe(k);
  });

  it('estimates seconds from the tiles: a GPU in seconds, the CPU in minutes', () => {
    expect(denoiseSeconds(6000, 4000, { gpu: true, threads: 4 })).toBeLessThan(60);
    expect(denoiseSeconds(6000, 4000, { gpu: false, threads: 4 })).toBeGreaterThan(5 * 60);
    expect(denoiseSeconds(6000, 4000, { gpu: false, threads: 1 })).toBeGreaterThan(denoiseSeconds(6000, 4000, { gpu: false, threads: 4 }));
  });
});

describe('AI Denoise for the open photo', () => {
  it('leaves the decode alone while it is off, and never loads anything', () => {
    const t = setup();
    const s = t.control.sources(0, t.half, null);
    expect(s.half).toBe(t.half);
    expect(t.log.decodes).toBe(0);
    expect(t.control.status.state).toBe('off');
  });

  it('shows a kept result without running the model', async () => {
    const t = setup({ kept: new Uint16Array(4 * 2 * 3).fill(500) });
    expect(t.control.sources(100, t.half, null).half).toBe(t.half);
    expect(t.control.status.state).toBe('looking');
    t.decode.resolve(t.full);
    await tick();
    expect(t.control.status.state).toBe('ready');
    expect(t.log.renders).toBe(1);
    const s = t.control.sources(100, t.half, null);
    expect(s.full!.data[0]).toBe(500);
    expect(s.half.width).toBe(2);
    expect(t.log.runs).toBe(0);
    // Amount 50: half way; the same mix is handed out until the Amount changes.
    const m = t.control.sources(50, t.half, null);
    expect(m.full!.data[0]).toBe(750);
    expect(t.control.sources(50, t.half, null)).toEqual(m);
    // Off again: the decode, as it is.
    expect(t.control.sources(0, t.half, null).half).toBe(t.half);
    expect(t.control.status.state).toBe('off');
  });

  it('says it needs computing when nothing is kept, and never computes on its own', async () => {
    const t = setup();
    t.control.sources(100, t.half, null);
    t.decode.resolve(t.full);
    await tick();
    expect(t.control.status.state).toBe('missing');
    for (let i = 0; i < 3; i++) t.control.sources(100, t.half, null);
    expect(t.log.runs).toBe(0);
    expect(t.log.reads).toHaveLength(1);
  });

  it('computes on request, with progress, and then renders with it', async () => {
    const t = setup();
    t.decode.resolve(t.full);
    const done = t.control.compute();
    // Pressed twice: still one run.
    void t.control.compute();
    await tick();
    expect(t.log.runs).toBe(1);
    t.log.progress!({ kind: 'work', label: 'AI Denoise', done: 3, total: 10 });
    expect(t.control.status).toEqual({ state: 'working', label: 'AI Denoise', done: 3, total: 10 });
    t.log.progress!({ kind: 'download', label: 'AI Denoise model', loaded: 5e6, total: 31e6 });
    expect(t.control.status).toMatchObject({ label: 'Downloading the AI Denoise model', done: 5e6 });
    t.model().resolve(new Uint16Array(4 * 2 * 3).fill(200));
    await done;
    expect(t.control.status.state).toBe('ready');
    expect(t.control.sources(100, t.half, null).full!.data[0]).toBe(200);
  });

  it('stops on Cancel, even while the full decode still loads', async () => {
    const t = setup();
    const done = t.control.compute();
    expect(t.control.status).toMatchObject({ state: 'working', label: 'Loading full resolution' });
    t.control.cancel();
    expect(t.control.status.state).toBe('missing');
    t.decode.resolve(t.full);
    await done;
    expect(t.log.runs).toBe(0);
    // And during the model run.
    const again = t.control.compute();
    await tick();
    t.control.cancel();
    await again;
    expect(t.log.cancels).toBe(1);
    expect(t.control.status.state).toBe('missing');
  });

  it('reports a failure, and Compute tries again', async () => {
    const t = setup();
    t.decode.resolve(t.full);
    const first = t.control.compute();
    await tick();
    t.model().reject(new Error('out of memory'));
    await first;
    expect(t.control.status).toEqual({ state: 'failed', message: 'out of memory' });
    t.newModel();
    const second = t.control.compute();
    await tick();
    t.model().resolve(new Uint16Array(24));
    await second;
    expect(t.control.status.state).toBe('ready');
  });

  it('forgets everything when another photo opens', async () => {
    const t = setup();
    t.decode.resolve(t.full);
    const done = t.control.compute();
    await tick();
    t.open('b:2');
    expect(t.control.sources(0, t.half, null).half).toBe(t.half);
    expect(t.log.cancels).toBe(1);
    await done;
    expect(t.control.status.state).toBe('off');
  });

  it('computes for an export that needs it, and refuses one it could not get', async () => {
    const t = setup();
    expect(await t.control.forExport(0, t.full)).toBeNull();
    t.decode.resolve(t.full);
    const ex = t.control.forExport(60, t.full);
    await tick();
    t.model().resolve(new Uint16Array(24).fill(0));
    const r = await ex;
    expect(r!.full.data[0]).toBe(400);
    expect(r!.half.width).toBe(2);

    const u = setup();
    u.decode.resolve(u.full);
    const fails = u.control.forExport(100, u.full);
    await tick();
    u.model().reject(new Error('no WebGPU'));
    await expect(fails).rejects.toThrow('AI Denoise: no WebGPU');
  });
});
