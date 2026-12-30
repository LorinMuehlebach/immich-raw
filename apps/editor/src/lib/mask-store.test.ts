import { describe, expect, it } from 'vitest';
import type { Affine, AiSpec } from '@immich-raw/ai';
import { maskKey, packMask, unpackMask } from './mask-store.ts';

const out = { width: 64, height: 40, sToT: [1, 0, 0, 0, 1, 0, 0, 0, 1] as Affine };

describe('mask store', () => {
  it('gives back the same map, much smaller', async () => {
    const data = new Uint8Array(64 * 40);
    for (let i = 0; i < data.length; i++) data[i] = i % 64 < 30 ? 255 : i % 64 < 34 ? 128 : 0;
    const packed = await packMask({ width: 64, height: 40, empty: false, data });
    expect(packed.data!.byteLength).toBeLessThan(data.length / 4);
    const back = await unpackMask(packed);
    expect(back).toEqual({ width: 64, height: 40, empty: false, data });
  });

  it('keeps an empty map without its pixels', async () => {
    const packed = await packMask({ width: 8, height: 4, empty: true, data: new Uint8Array(32) });
    expect(packed.data).toBeNull();
    expect(await unpackMask(packed)).toEqual({ width: 8, height: 4, empty: true, data: new Uint8Array(32) });
  });

  it('refuses a map of another size than it says', async () => {
    const packed = await packMask({ width: 8, height: 4, empty: false, data: new Uint8Array(32).fill(9) });
    expect(await unpackMask({ ...packed, width: 9 })).toBeNull();
  });

  it('keys by photo, what is asked for, size and placement', () => {
    const sky: AiSpec = { target: 'sky' };
    const k = maskKey('a:c:a1', sky, out);
    expect(maskKey('a:c:a1', { target: 'sky' }, out)).toBe(k);
    expect(maskKey('b:c:a1', sky, out)).not.toBe(k);
    expect(maskKey('a:c:a1', { target: 'landscape', classes: ['water'] }, out)).not.toBe(k);
    expect(maskKey('a:c:a1', sky, { ...out, width: 65 })).not.toBe(k);
    expect(maskKey('a:c:a1', sky, { ...out, sToT: [1, 0, 0.01, 0, 1, 0, 0, 0, 1] })).not.toBe(k);
  });
});
