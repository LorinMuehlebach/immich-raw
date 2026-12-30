// JPEG XL DNGs (DNG 1.7, Compression 52546: recent Samsung and Apple phones, Adobe's DNG Converter)
// for LibRaw, which can't decode JPEG XL: the file is rewritten with its tiles decoded
// (@immich-raw/dng decompressJxlDng) by the WebAssembly libjxl of packages/jxl, in a worker of its
// own. Any other file goes to LibRaw as it is.
import { decompressJxlDng, jxlRawIfd, type DecodeJxlTiles, type JxlTile } from '@immich-raw/dng';

// packages/jxl/lib, served unbundled next to the editor (its worker finds jxl.js and jxl.wasm
// relative to itself), like LibRaw.
let jxlWorkerUrl = '/immich-raw/jxl/worker.js';

/** Where to load the JPEG XL worker (packages/jxl/lib/worker.js) from. */
export function setJxlUrl(url: string): void {
  jxlWorkerUrl = url;
}

/** Decodes codestreams in a worker started for them and stopped after. */
export const decodeJxlInWorker: DecodeJxlTiles = (codestreams) =>
  new Promise<JxlTile[]>((resolve, reject) => {
    const worker = new Worker(jxlWorkerUrl, { type: 'module' });
    const end = () => worker.terminate();
    worker.onmessage = (e: MessageEvent<{ tiles?: JxlTile[]; error?: string }>) => {
      end();
      if (e.data.tiles) resolve(e.data.tiles);
      else reject(new Error(`JPEG XL: ${e.data.error ?? 'the decoder failed'}`));
    };
    worker.onerror = (e) => {
      end();
      reject(new Error(`JPEG XL: the decoder couldn't start (${e.message || jxlWorkerUrl})`));
    };
    // Copies of just the codestreams (a view would send the whole file), handed over.
    const own = codestreams.map((c) => c.slice());
    worker.postMessage({ codestreams: own }, own.map((c) => c.buffer));
  });

/** Whether LibRaw needs the file rewritten first (a JPEG XL DNG). */
export function isJxlDng(bytes: Uint8Array): boolean {
  return jxlRawIfd(bytes) !== null;
}

const rewritten = new WeakMap<Uint8Array, Promise<Uint8Array>>();

/**
 * The bytes to give LibRaw: a JPEG XL DNG rewritten without JPEG XL (once per file: the half and
 * full decode of a session share it), any other file as it is.
 */
export function librawBytes(bytes: Uint8Array, decode: DecodeJxlTiles = decodeJxlInWorker): Promise<Uint8Array> {
  if (!isJxlDng(bytes)) return Promise.resolve(bytes);
  let p = rewritten.get(bytes);
  if (!p) {
    p = decompressJxlDng(bytes, decode);
    rewritten.set(bytes, p);
    p.catch(() => rewritten.delete(bytes));
  }
  return p;
}
