import { RECIPE_VERSION, canonicalJson, defaultRecipe, type Recipe } from '@immich-raw/recipe';
import { describe, expect, it } from 'vitest';
import { History, HISTORY_LIMIT, editableJson } from './history.ts';
import { MAX_BYTES, diffJson, packHistory, patchJson, stepsKeyFor, unpackHistory, type StoredSteps } from './history-store.ts';

/** A history of `n` steps: exposure, then brush strokes added one by one (lists that grow). */
function longHistory(n: number, pointsPerStroke = 40): History {
  const h = new History();
  const r = defaultRecipe();
  h.reset(r, 'Open');
  const strokes: unknown[] = [];
  for (let k = 1; k < n; k++) {
    if (k % 3) r.basic.exposure = Math.round(((k % 40) / 10 - 2) * 100) / 100;
    else {
      strokes.push({ points: Array.from({ length: pointsPerStroke }, (_, j) => Math.round(Math.sin(k * 7 + j) * 1e4) / 1e4), size: k % 9 });
      (r as unknown as { masks: unknown[] }).masks = [{ id: 'm1', name: 'Brush', components: [{ kind: 'brush', strokes: structuredClone(strokes) }] }];
    }
    r.basic.contrast = k; // every step differs
    h.commit(r, `Step ${k}`);
  }
  return h;
}

describe('diffJson / patchJson', () => {
  const cases: [unknown, unknown][] = [
    [undefined, { a: 1 }],
    [{ a: 1, b: [1, 2, 3] }, { a: 2, b: [1, 2, 3, 4] }],
    [{ a: [1, 2, 3, 4] }, { a: [1, 3, 4] }],
    [{ a: { b: { c: 1 } }, d: 1 }, { a: { b: { c: 1, e: [null, true] } } }],
    [{ a: [{ x: 1 }, { x: 2 }] }, { a: [{ x: 1 }, { x: 3, y: 'z' }] }],
    [{ a: 1 }, { a: [1] }],
    [{ a: [1, 2] }, { a: { 0: 1 } }],
    [{ a: 'same' }, { a: 'same' }],
  ];
  it.each(cases)('turns %j into %j', (a, b) => {
    const d = diffJson(structuredClone(a) as never, b as never);
    if (JSON.stringify(a) === JSON.stringify(b)) expect(d).toBeNull();
    else expect(patchJson(structuredClone(a) as never, d!)).toEqual(b);
  });

  it('stores an appended item, not the whole list', () => {
    const long = Array.from({ length: 100 }, (_, k) => ({ k, v: 'x'.repeat(20) }));
    const d = diffJson({ list: long }, { list: [...long, { k: 100, v: 'new' }] });
    expect(JSON.stringify(d).length).toBeLessThan(80);
  });
});

describe('packHistory / unpackHistory', () => {
  it('keeps every step, its label, time and the current one', async () => {
    const h = longHistory(60);
    h.jump(58); // the saved edit is one step back; the last is redo
    const packed = (await packHistory(h.entries()))!;
    expect(packed).toMatchObject({ schema: 1, version: RECIPE_VERSION, index: 58, count: 60 });
    const back = (await unpackHistory(JSON.parse(JSON.stringify(packed))))!;
    expect(back).toEqual(h.entries());
  });

  it('keeps 500 steps small', async () => {
    const h = longHistory(HISTORY_LIMIT + 50);
    const e = h.entries();
    expect(e.steps.length).toBe(HISTORY_LIMIT);
    expect(e.steps[0]!.label).toBe('Open');
    const packed = (await packHistory(e))!;
    expect(packed.count).toBe(HISTORY_LIMIT);
    expect(packed.gz.length).toBeLessThan(MAX_BYTES);
    const whole = e.steps.reduce((n, s) => n + s.state.length, 0);
    expect(packed.gz.length).toBeLessThan(whole / 50);
    expect(await unpackHistory(packed)).toEqual(e);
  });

  it('drops the oldest steps after the first when it is too big, never the saved one', async () => {
    const h = longHistory(300, 400);
    h.jump(279); // saved with 20 steps undone
    const e = h.entries();
    const packed = (await packHistory(e, 16 * 1024))!;
    expect(packed.gz.length).toBeLessThanOrEqual(16 * 1024);
    expect(packed.count).toBeLessThan(300);
    const back = (await unpackHistory(packed))!;
    expect(back.steps[0]).toEqual(e.steps[0]); // the photo before its first edit
    expect(back.steps[back.index]).toEqual(e.steps[e.index]); // the saved edit
    expect(back.steps.at(-1)).toEqual(e.steps.at(-1)); // the undone steps stay while they fit
    expect(back.steps.slice(1).map((s) => s.label)).toEqual(e.steps.slice(e.steps.length - back.steps.length + 1).map((s) => s.label));
  });

  it('writes steps canonical, even with integer keys', async () => {
    const steps = [{ m: { b: 1 } }, { m: { b: 1, '10': 1, '2': 2, a: 0 } }, { m: { '10': 3, '2': 2, a: 0 } }].map((s, k) => ({ label: `s${k}`, at: '', state: canonicalJson(s) }));
    const back = await unpackHistory(await packHistory({ steps, index: 2 }));
    expect(back!.steps).toEqual(steps);
  });

  it('stores nothing when there is only the opening step', async () => {
    const h = new History();
    h.reset(defaultRecipe());
    expect(await packHistory(h.entries())).toBeNull();
  });

  it('migrates steps written by an older version', async () => {
    const r = defaultRecipe();
    const h = new History();
    h.reset(r);
    r.basic.exposure = 1;
    h.commit(r, 'Exposure +1.00');
    const packed = (await packHistory(h.entries()))!;
    // A version 1 step lacking a setting added since comes back with its default.
    const old = await unpackHistory({ ...packed, version: 1 } satisfies StoredSteps);
    expect(old!.steps.map((s) => (JSON.parse(s.state) as Recipe).basic.exposure)).toEqual([0, 1]);
    expect(old!.steps[1]!.state).toBe(editableJson(r));
  });

  it('reads nothing from a missing or broken value', async () => {
    expect(await unpackHistory(undefined)).toBeNull();
    expect(await unpackHistory({ schema: 2, gz: '' })).toBeNull();
    expect(await unpackHistory({ schema: 1, gz: 'not gzip' })).toBeNull();
  });

  it('keeps a virtual copy apart', () => {
    expect(stepsKeyFor(null)).toBe('raw-editor.steps');
    expect(stepsKeyFor('abc')).toBe('raw-editor.steps.abc');
  });
});

describe('History.restore', () => {
  it('continues a stored history: undo goes back to its first step', () => {
    const stored = longHistory(10).entries();
    const h = new History();
    h.restore(stored);
    const r = JSON.parse(stored.steps[9]!.state) as Recipe;
    // The saved edit is where the stored history ends: no extra step.
    expect(h.commit({ ...defaultRecipe(), ...r }, 'Open (saved edit)')).toBe(false);
    expect(h.jump(0)).toEqual(JSON.parse(stored.steps[0]!.state));
    expect(h.list().steps.length).toBe(10);
  });
});
