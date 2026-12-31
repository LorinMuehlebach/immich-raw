// The editor's JPEG XL worker (packages/decoder/src/jxl.ts): one message of codestreams in, their
// pixels back (transferred), or { error }. jxl.wasm is found next to jxl.js.
import createJxl from './jxl.js';
import { decodeCodestreams } from './decode.js';

const module = createJxl();

self.onmessage = async (e) => {
  try {
    const tiles = decodeCodestreams(await module, e.data.codestreams);
    self.postMessage({ tiles }, tiles.map((t) => t.data.buffer));
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
