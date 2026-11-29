import { describe, expect, it } from 'vitest';
import { creativeLutId, lutName, MemoryLutStorage, parseLutFile, validStoredLut } from './luts.ts';

/** An identity .cube of `n` points, red fastest. */
function identityCube(n: number, title = 'Identity', extra = ''): string {
  const lines = [`TITLE "${title}"`, `LUT_3D_SIZE ${n}`, extra];
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) lines.push(`${r / (n - 1)} ${g / (n - 1)} ${b / (n - 1)}`);
  return lines.join('\n');
}

describe('creative LUT library', () => {
  it('names a LUT by its table, not by its formatting', () => {
    const a = parseLutFile('a.cube', identityCube(3));
    const b = parseLutFile('b.cube', identityCube(3, 'Other title', '# a comment').replace(/\n/g, '\r\n'));
    expect(a.id).toMatch(/^[0-9a-f]{64}$/);
    expect(b.id).toBe(a.id);
    expect(parseLutFile('c.cube', identityCube(4)).id).not.toBe(a.id);
  });

  it('changes the id when one value changes', () => {
    const a = parseLutFile('a.cube', identityCube(2));
    const data = a.data.slice();
    data[0] = 0.001;
    expect(creativeLutId({ size: 2, data })).not.toBe(a.id);
  });

  it('takes the name from the file name', () => {
    expect(lutName('C:\\luts\\Teal Orange.CUBE')).toBe('Teal Orange');
    expect(lutName('/x/film.cube')).toBe('film');
    expect(lutName('.cube')).toBe('LUT');
    expect(lutName('x'.repeat(300) + '.cube')).toHaveLength(120);
  });

  it('refuses files that are not 3D LUTs', () => {
    expect(() => parseLutFile('x.cube', 'LUT_1D_SIZE 4\n0 0 0')).toThrow(/x\.cube is not a 3D \.cube LUT/);
    expect(() => parseLutFile('x.cube', 'hello')).toThrow(/x\.cube/);
    expect(() => parseLutFile('x.cube', 'LUT_3D_SIZE 2\n0 0 0')).toThrow(/entries/);
  });

  it('checks entries read back from storage', () => {
    const l = parseLutFile('a.cube', identityCube(2), 5);
    expect(validStoredLut(l)).toEqual(l);
    expect(validStoredLut({ ...l, data: new Float32Array(3) })).toBeNull();
    expect(validStoredLut({ ...l, id: 'x' })).toBeNull();
    expect(validStoredLut(null)).toBeNull();
  });

  it('keeps entries in memory storage', async () => {
    const s = new MemoryLutStorage();
    const l = parseLutFile('a.cube', identityCube(2));
    await s.put(l);
    expect((await s.list()).map((x) => x.id)).toEqual([l.id]);
    await s.delete(l.id);
    expect(await s.list()).toEqual([]);
  });
});
