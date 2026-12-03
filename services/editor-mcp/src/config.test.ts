import { describe, expect, it } from 'vitest';
import { chromiumGpuArgs, parseGpu } from './config.ts';

describe('--gpu', () => {
  it('takes vulkan (the default) or egl', () => {
    expect(parseGpu(undefined)).toBeNull();
    expect(parseGpu('false')).toBeNull();
    expect(parseGpu('true')).toBe('vulkan');
    expect(parseGpu('Vulkan')).toBe('vulkan');
    expect(parseGpu('egl')).toBe('egl');
    expect(() => parseGpu('cuda')).toThrow(/vulkan or egl/);
  });

  it('asks ANGLE for a real GPU backend, not only to ignore the blocklist', () => {
    // --ignore-gpu-blocklist alone leaves headless Chromium on SwiftShader.
    expect(chromiumGpuArgs('egl')).toContain('--use-angle=gl-egl');
    expect(chromiumGpuArgs('vulkan')).toContain('--use-angle=vulkan');
    expect(chromiumGpuArgs(null)).toContain('--use-angle=swiftshader');
  });
});

describe('compareThumbs', () => {
  it('finds the largest block difference, and treats a size change as a failure', async () => {
    const { compareThumbs } = await import('./gpu-check.ts');
    const golden = { a: [2, 1, 10, 20, 30], b: [2, 1, 0, 0, 0] };
    const r = compareThumbs({ a: [2, 1, 10.5, 20, 31.2], b: [4, 1, 0, 0, 0, 0, 0] }, golden, 1);
    expect(r[0]).toEqual({ version: 1, name: 'a', diff: expect.closeTo(1.2, 5) });
    expect(r[1]!.diff).toBe(Infinity);
  });
});
