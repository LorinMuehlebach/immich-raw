// node spikes/raw-denoise/run.mjs <models-dir> <out-dir> [--synthetic <clean RAW>] [--real <noisy RAW>] [--webgpu] [--fast]
//   models-dir: model_bayer.onnx and model_linear.onnx (darktable-ai's rawdenoise-nind.dtmodel, unzipped)
//               and scunet_color_real_psnr.onnx(.data) (the editor's AI Denoise model)
//   --webgpu:   onnxruntime-web's WebGPU backend (Chromium on Vulkan; needs /dev/dri), else WASM, 4 threads
//   --fast:     one ISO and a smaller crop (for a quick check)
// Writes <out-dir>/*.png (side-by-side crops) and <out-dir>/result-<ep>.json.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i < 0 ? undefined : args.splice(i, 2)[1];
};
const webgpu = args.includes("--webgpu");
const fast = args.includes("--fast");
const synthRaw = flag("--synthetic");
const realRaw = flag("--real");
const [modelsDir, outDir] = args
  .filter((a) => !a.startsWith("--"))
  .map((p) => resolve(p));
if (!modelsDir || !outDir)
  throw new Error(
    "Usage: node spikes/raw-denoise/run.mjs <models-dir> <out-dir> [--synthetic <RAW>] [--real <RAW>] [--webgpu] [--fast]",
  );
mkdirSync(outDir, { recursive: true });

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const fsUrl = (p) => `/@fs${resolve(p)}`;
const isolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "credentialless",
};
const allow = [
  repo,
  modelsDir,
  ...[synthRaw, realRaw].filter(Boolean).map((p) => dirname(resolve(p))),
];
const server = await createServer({
  root: here,
  configFile: false,
  logLevel: "error",
  server: { port: 0, host: "127.0.0.1", headers: isolation, fs: { allow } },
  optimizeDeps: { exclude: ["onnxruntime-web"] },
});
await server.listen();
const env = { ...process.env };
delete env.WAYLAND_DISPLAY;
delete env.DISPLAY;
const gpuArgs = webgpu
  ? [
      "--ignore-gpu-blocklist",
      "--use-gl=angle",
      "--use-angle=vulkan",
      "--enable-features=Vulkan",
      "--enable-unsafe-webgpu",
    ]
  : [];
const browser = await chromium.launch({
  headless: true,
  env,
  args: [...gpuArgs, "--ozone-platform=headless"],
});
const ep = webgpu ? "webgpu" : "wasm";
const methods = ["ahd", "scunet", "bayer", "linear"];
try {
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.error("page error:", e.message));
  page.on(
    "console",
    (m) => m.type() === "error" && console.error("[page]", m.text()),
  );
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(
    () => typeof globalThis.__setup === "function",
    null,
    { timeout: 60000 },
  );
  const setup = await page.evaluate((c) => globalThis.__setup(c), {
    ortBase: `${fsUrl(join(repo, "node_modules/onnxruntime-web/dist"))}/`,
    libraw: fsUrl(join(repo, "packages/libraw/lib/index.js")),
    ep,
    models: {
      bayer: fsUrl(join(modelsDir, "model_bayer.onnx")),
      linear: fsUrl(join(modelsDir, "model_linear.onnx")),
      scunet: fsUrl(join(modelsDir, "scunet_color_real_psnr.onnx")),
      scunetData: fsUrl(join(modelsDir, "scunet_color_real_psnr.onnx.data")),
    },
  });
  const result = { ep, setup };
  console.error("setup", JSON.stringify(setup));
  const save = (sheets) => {
    for (const [k, v] of Object.entries(sheets))
      if (v)
        writeFileSync(join(outDir, `${k}-${ep}.png`), Buffer.from(v, "base64"));
  };
  if (synthRaw) {
    const t0 = Date.now();
    const r = await page.evaluate((o) => globalThis.__synthetic(o), {
      raw: fsUrl(synthRaw),
      fx: Number(process.env.FX ?? 0.5),
      fy: Number(process.env.FY ?? 0.5),
      w: fast ? 512 : 1024,
      h: fast ? 512 : 768,
      isos: fast ? [12800] : [3200, 12800, 51200],
      fullWell: 50000,
      readNoise: 3,
      methods,
      view: { x: fast ? 128 : 384, y: fast ? 128 : 256, size: 256 },
    });
    save(r.sheets);
    delete r.sheets;
    result.synthetic = r;
    console.error(
      `synthetic done in ${((Date.now() - t0) / 1000).toFixed(0)} s`,
    );
  }
  if (realRaw) {
    const t0 = Date.now();
    const r = await page.evaluate((o) => globalThis.__real(o), {
      raw: fsUrl(realRaw),
      fx: Number(process.env.RX ?? 0.5),
      fy: Number(process.env.RY ?? 0.5),
      w: fast ? 1024 : 2048,
      h: fast ? 1024 : 1536,
      methods,
      view: { x: fast ? 384 : 896, y: fast ? 384 : 640, size: 256 },
      gain: process.env.GAIN ? Number(process.env.GAIN) : undefined,
    });
    save(r.sheets);
    delete r.sheets;
    result.real = r;
    console.error(`real done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
  result.timing = await page.evaluate(() => globalThis.__report());
  writeFileSync(
    join(outDir, `result-${ep}.json`),
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify(result, null, 2));
} finally {
  await browser.close();
  await server.close();
}
