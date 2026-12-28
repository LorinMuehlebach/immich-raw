import { describe, expect, it } from 'vitest';
import * as effects from './effects.ts';
import * as shaders from './shaders.ts';

// WebGL2 guarantees only 224 fragment uniform vectors; many phones allow 256 (Android:
// "FRAGMENT shader uniforms count exceeds MAX_FRAGMENT_UNIFORM_VECTORS(256)"). Large arrays
// belong in a uniform block (gl.ts), which doesn't count.
const LIMIT = 224;

/** Plain (non-block) uniform vectors of a fragment shader, without packing: an upper bound. */
function uniformVectors(glsl: string): number {
  const defines: Record<string, number> = {};
  for (const m of glsl.matchAll(/#define (\w+) (\d+)/g)) defines[m[1]] = Number(m[2]);
  let n = 0;
  for (const m of glsl.matchAll(/^uniform (?:(?:highp|mediump|lowp) )?(\w+) \w+(?:\[(\w+)\])?;/gm)) {
    const [, type, len] = m;
    if (type.includes('sampler')) continue;
    const count = len ? (defines[len] ?? Number(len)) : 1;
    n += count * (type.startsWith('mat') ? Number(type[3]) : 1);
  }
  return n;
}

describe('fragment shaders', () => {
  const all = Object.entries({ ...shaders, ...effects }).filter(
    (e): e is [string, string] => e[0].startsWith('FS_') && typeof e[1] === 'string',
  );

  it('are found', () => {
    expect(all.map(([name]) => name)).toContain('FS_TONE');
  });

  it.each(all)('%s fits in the fragment uniform vectors every WebGL2 device has', (_, glsl) => {
    expect(uniformVectors(glsl)).toBeLessThanOrEqual(LIMIT);
  });
});
