// Launch options for a browser that renders on the GPU, for the e2e scripts that run the editor
// against a test Immich. Picks the flags by platform:
//   Windows: Microsoft Edge (BROWSER_CHANNEL overrides it) on Direct3D 11.
//   Linux:   Playwright's Chromium (or BROWSER_CHANNEL) headless on EGL, without the desktop's
//            DISPLAY / WAYLAND_DISPLAY (with them, Chromium falls back to software rendering and
//            the first slider fill times out).
// HEADED=1 shows the window (on Linux this keeps DISPLAY / WAYLAND_DISPLAY).

const HEADED = !!process.env.HEADED;

/**
 * Options for chromium.launch(). `extraArgs` are added to the platform's flags, `overrides`
 * replace any option.
 */
export function gpuLaunchOptions(extraArgs = [], overrides = {}) {
  if (process.platform === 'win32') {
    return {
      channel: process.env.BROWSER_CHANNEL ?? 'msedge',
      headless: !HEADED,
      args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', ...extraArgs],
      ...overrides,
    };
  }
  const env = { ...process.env };
  const args = ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist'];
  if (!HEADED) {
    delete env.DISPLAY;
    delete env.WAYLAND_DISPLAY;
    args.unshift('--ozone-platform=headless');
  }
  return {
    ...(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}),
    headless: !HEADED,
    env,
    args: [...args, ...extraArgs],
    ...overrides,
  };
}
