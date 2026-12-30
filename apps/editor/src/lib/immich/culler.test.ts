import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CullerError,
  cullerStatus,
  DEFAULT_CULL_OPTIONS,
  getPicks,
  loadCullOptions,
  lookupCull,
  parseCullOptions,
  recullGroup,
  saveCullOptions,
  setCullerFetch,
  startRun,
  stopRun,
  waitForRun,
} from './culler.ts';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const html = (status: number) => new Response('<html>Bad Gateway</html>', { status, headers: { 'content-type': 'text/html' } });

afterEach(() => setCullerFetch((input, init) => fetch(input, init)));

describe('stored options', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('remembers the choices, with defaults for anything missing', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
    expect(loadCullOptions()).toEqual(DEFAULT_CULL_OPTIONS);
    saveCullOptions({ ...DEFAULT_CULL_OPTIONS, smiles: false });
    expect(loadCullOptions()).toEqual({ ...DEFAULT_CULL_OPTIONS, smiles: false });
  });

  it('works without storage', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(() => saveCullOptions(DEFAULT_CULL_OPTIONS)).not.toThrow();
    expect(loadCullOptions()).toEqual(DEFAULT_CULL_OPTIONS);
  });
});

describe('culler client', () => {
  it('a missing service (proxy error page) means "not installed"', async () => {
    setCullerFetch(async () => html(502));
    expect(await cullerStatus(true)).toBeNull();
    expect(await lookupCull(['a'])).toBeNull();
  });

  it('a network error means "not installed" too', async () => {
    setCullerFetch(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await lookupCull(['a'])).toBeNull();
  });

  it("the service's own errors are reported", async () => {
    setCullerFetch(async () => json(403, { message: "this service works on another Immich user's library" }));
    await expect(startRun({ kind: 'day', date: '2024-05-01' }, true)).rejects.toThrow(CullerError);
    await expect(startRun({ kind: 'day', date: '2024-05-01' }, true)).rejects.toThrow(/another Immich user/);
  });

  it('changes carry the editor header, reads do not need it', async () => {
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/runs')) return json(202, { runId: 'r1' });
      return json(200, { items: {} });
    });
    setCullerFetch(f);
    expect(await startRun({ kind: 'album', id: 'x' }, false)).toBe('r1');
    await lookupCull(['a']);
    const [, post] = f.mock.calls[0]!;
    expect(post?.method).toBe('POST');
    expect((post?.headers as Record<string, string>)['X-Raw-Editor']).toBe('1');
    expect(JSON.parse(String(post?.body))).toEqual({ scope: { kind: 'album', id: 'x' }, dryRun: false });
    expect(f.mock.calls[0]![0]).toBe(`${import.meta.env.BASE_URL}culler/api/v1/runs`);
  });

  it('sorts a group again', async () => {
    const f = vi.fn(async () => json(202, { runId: 'r2' }));
    setCullerFetch(f);
    expect(await recullGroup('g/1')).toBe('r2');
    const [url, init] = f.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toBe(`${import.meta.env.BASE_URL}culler/api/v1/groups/g%2F1/recull`);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['X-Raw-Editor']).toBe('1');
  });

  it('asks for force and sends edits only when wanted', async () => {
    const f = vi.fn(async () => json(202, { runId: 'r4' }));
    setCullerFetch(f);
    const scope = { kind: 'assets' as const, ids: ['a', 'b'] };
    const edits = { remove: ['a'], join: { c: ['b'] } };
    await startRun(scope, true, { force: true, edits });
    await startRun(scope, true, { edits: { remove: [], join: {} } });
    const bodies = f.mock.calls.map((c) => JSON.parse(String((c as unknown as [string, RequestInit])[1].body)));
    expect(bodies).toEqual([
      { scope, dryRun: true, force: true, edits },
      { scope, dryRun: true },
    ]);
  });

  it("sends the Auto-stack options as the service's settings sections", async () => {
    const f = vi.fn(async () => json(202, { runId: 'r3' }));
    setCullerFetch(f);
    await startRun({ kind: 'day', date: '2024-05-01' }, true, { options: { ...DEFAULT_CULL_OPTIONS, smiles: false, people: false } });
    const [, init] = f.mock.calls[0]! as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).options).toEqual({
      lighting: { people_first: true, raw_source: 'file' },
      people: { enabled: false },
      smiles: { enabled: false },
      eyes: { enabled: true },
      brackets: { enabled: true },
      grouping: { link_similarity: 0.92 },
    });
  });

  it('turns moments off with a zero threshold, and previews a suggestion on top of the options', async () => {
    const f = vi.fn(async () => json(202, { runId: 'r4' }));
    setCullerFetch(f);
    const scope = { kind: 'day' as const, date: '2024-05-01' };
    await startRun(scope, true, { options: { ...DEFAULT_CULL_OPTIONS, moments: false, brackets: false } });
    await startRun(scope, true, { options: DEFAULT_CULL_OPTIONS, settings: { blur: { min_ratio: 0.6 }, eyes: { max_open_gap: 0.4 } } });
    await startRun(scope, true, { settings: { ranking: { eyes_weight: 0.3 } } });
    const options = f.mock.calls.map((c) => JSON.parse(String((c as unknown as [string, RequestInit])[1].body)).options);
    expect(options[0].grouping).toEqual({ link_similarity: 0.92, moment_similarity: 0 });
    expect(options[0].brackets).toEqual({ enabled: false });
    expect(options[1].grouping).toEqual({ link_similarity: 0.92 });
    expect(options[1].blur).toEqual({ min_ratio: 0.6 });
    expect(options[1].eyes).toEqual({ enabled: true, max_open_gap: 0.4 });
    expect(options[2]).toEqual({ ranking: { eyes_weight: 0.3 } });
  });

  it('reads the picks summary', async () => {
    const summary = { stacks: 10, overruled: 2, bySource: { you: 2, favourite: 0 }, byReason: {}, minPicks: 3, suggestions: [] };
    setCullerFetch(async () => json(200, summary));
    expect(await getPicks()).toEqual(summary);
    setCullerFetch(async () => html(404));
    expect(await getPicks()).toBeNull();
  });

  it('reads stored options, with defaults for anything missing', () => {
    expect(parseCullOptions(null)).toEqual(DEFAULT_CULL_OPTIONS);
    expect(parseCullOptions({ smiles: false, eyes: 'no' })).toEqual({ ...DEFAULT_CULL_OPTIONS, smiles: false });
    // The similarity: within the slider's range, to two decimals; anything else gives the default.
    expect(parseCullOptions({ similarity: 0.874 }).similarity).toBe(0.87);
    expect(parseCullOptions({ similarity: 0.5 }).similarity).toBe(0.8);
    expect(parseCullOptions({ similarity: 1 }).similarity).toBe(0.98);
    expect(parseCullOptions({ similarity: '0.9' }).similarity).toBe(0.92);
  });

  it("asks for RAW exposure from Immich's preview only when chosen (no RAW download)", async () => {
    const f = vi.fn(async () => json(202, { runId: 'r7' }));
    setCullerFetch(f);
    const scope = { kind: 'day' as const, date: '2024-05-01' };
    await startRun(scope, true, { options: DEFAULT_CULL_OPTIONS });
    await startRun(scope, true, { options: { ...DEFAULT_CULL_OPTIONS, previewExposure: true } });
    const options = f.mock.calls.map((c) => JSON.parse(String((c as unknown as [string, RequestInit])[1].body)).options);
    expect(options[0].lighting).toEqual({ people_first: true, raw_source: 'file' });
    expect(options[1].lighting).toEqual({ people_first: true, raw_source: 'preview' });
    expect(parseCullOptions({}).previewExposure).toBe(false);
    // Exact exposure: the chosen photos measured from their RAW files, on top of the option.
    await startRun(scope, true, { options: { ...DEFAULT_CULL_OPTIONS, previewExposure: true }, settings: { lighting: { raw_ids: ['a', 'b'] } } });
    const last = JSON.parse(String((f.mock.calls[2] as unknown as [string, RequestInit])[1].body)).options;
    expect(last.lighting).toEqual({ people_first: true, raw_source: 'preview', raw_ids: ['a', 'b'] });
  });

  it('asks for a release run (every stack of the culler on these photos taken apart)', async () => {
    const f = vi.fn(async () => json(202, { runId: 'r6' }));
    setCullerFetch(f);
    expect(await startRun({ kind: 'assets', ids: ['a', 'b'] }, false, { release: true })).toBe('r6');
    const [, init] = f.mock.calls[0]! as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ scope: { kind: 'assets', ids: ['a', 'b'] }, dryRun: false, release: true });
  });

  it('sends auto select only when it is on (older cullers refuse the section), its bar within range', async () => {
    const f = vi.fn(async () => json(202, { runId: 'r5' }));
    setCullerFetch(f);
    const scope = { kind: 'day' as const, date: '2024-05-01' };
    await startRun(scope, true, { options: DEFAULT_CULL_OPTIONS });
    await startRun(scope, true, { options: { ...DEFAULT_CULL_OPTIONS, autoSelect: true, minAesthetic: 4.8 } });
    const options = f.mock.calls.map((c) => JSON.parse(String((c as unknown as [string, RequestInit])[1].body)).options);
    expect(options[0].aesthetic).toBeUndefined();
    expect(options[1].aesthetic).toEqual({ select: true, min_score: 4.8 });
    expect(parseCullOptions({ autoSelect: true, minAesthetic: 9 })).toMatchObject({ autoSelect: true, minAesthetic: 6.5 });
    expect(parseCullOptions({ minAesthetic: 4.66 }).minAesthetic).toBe(4.7);
  });

  it('turns the aesthetic score off only when asked, and auto select with it', async () => {
    const f = vi.fn(async () => json(202, { runId: 'r8' }));
    setCullerFetch(f);
    const scope = { kind: 'day' as const, date: '2024-05-01' };
    await startRun(scope, true, { options: { ...DEFAULT_CULL_OPTIONS, aesthetic: false, autoSelect: true } });
    const options = JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body)).options;
    expect(options.aesthetic).toEqual({ enabled: false });
    expect(parseCullOptions({}).aesthetic).toBe(true);
  });

  it('waits for a run to finish', async () => {
    const states = ['queued', 'running', 'done'];
    setCullerFetch(async () => json(200, { id: 'r1', status: states.shift() }));
    const seen: string[] = [];
    const run = await waitForRun('r1', (r) => seen.push(r.status), undefined, 1);
    expect(run.status).toBe('done');
    expect(seen).toEqual(['queued', 'running', 'done']);
  });

  it('stops a run, and waiting ends when it was stopped', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const states = ['queued', 'running', 'stopped'];
    setCullerFetch(async (url, init) => {
      calls.push([url, init]);
      if (init?.method === 'POST') return json(202, { runId: 'r1' });
      return json(200, { id: 'r1', status: states.shift(), error: 'Stopped' });
    });
    await stopRun('r/1');
    expect(calls[0]![0]).toBe(`${import.meta.env.BASE_URL}culler/api/v1/runs/r%2F1/stop`);
    expect((calls[0]![1]!.headers as Record<string, string>)['X-Raw-Editor']).toBe('1');
    const run = await waitForRun('r1', undefined, undefined, 1);
    expect(run.status).toBe('stopped');
  });

  it('asks the culler to watch a run only when wanted', async () => {
    const f = vi.fn(async () => json(202, { runId: 'r7' }));
    setCullerFetch(f);
    await startRun({ kind: 'assets', ids: ['a'] }, true, { watched: true });
    await startRun({ kind: 'assets', ids: ['a'] }, true);
    const bodies = f.mock.calls.map((c) => JSON.parse(String((c as unknown as [string, RequestInit])[1].body)));
    expect(bodies[0].watched).toBe(true);
    expect(bodies[1].watched).toBeUndefined();
  });

  it('asks to forget the measurements only together with taking the stacks apart', async () => {
    const f = vi.fn(async () => json(202, { runId: 'r6' }));
    setCullerFetch(f);
    await startRun({ kind: 'assets', ids: ['a'] }, false, { release: true, forget: true });
    await startRun({ kind: 'assets', ids: ['a'] }, false, { release: true });
    const bodies = f.mock.calls.map((c) => JSON.parse(String((c as unknown as [string, RequestInit])[1].body)));
    expect(bodies[0]).toMatchObject({ release: true, forget: true, dryRun: false });
    expect(bodies[1].forget).toBeUndefined();
  });

  it('asks only for the photos measured since the last poll', async () => {
    const replies = [
      { id: 'r1', status: 'running', partial: { items: [{ frameId: 'a', assetIds: ['a'], metrics: {} }], next: 1 } },
      { id: 'r1', status: 'running', partial: { items: [{ frameId: 'b', assetIds: ['b'], metrics: {} }], next: 2 } },
      { id: 'r1', status: 'done', partial: { items: [], next: 2 } },
    ];
    const urls: string[] = [];
    setCullerFetch(async (input) => {
      urls.push(String(input));
      return json(200, replies.shift());
    });
    const got: string[] = [];
    await waitForRun('r1', (r) => got.push(...(r.partial?.items ?? []).map((i) => ('frameId' in i ? i.frameId : ''))), undefined, 1);
    expect(urls.map((u) => u.slice(u.indexOf('?')))).toEqual(['?since=0', '?since=1', '?since=2']);
    expect(got).toEqual(['a', 'b']);
  });
});
