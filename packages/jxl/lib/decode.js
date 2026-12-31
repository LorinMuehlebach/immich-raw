// Decodes JPEG XL codestreams with the WebAssembly libjxl in jxl.js / jxl.wasm (build/decode.c):
// shared by worker.js (the editor) and the tests (Node). See index.d.ts.

/** Each codestream to { width, height, channels, bits, colorimetric, data }, in order. */
export function decodeCodestreams(mod, codestreams) {
  const out = [];
  for (const bytes of codestreams) {
    const at = mod._malloc(bytes.length);
    mod.HEAPU8.set(bytes, at);
    const rc = mod._jxl_decode(at, bytes.length);
    mod._free(at);
    if (rc !== 0) throw new Error(`JPEG XL decode failed (${rc})`);
    const width = mod._jxl_width();
    const height = mod._jxl_height();
    const channels = mod._jxl_channels();
    const colorimetric = mod._jxl_colorimetric() === 1;
    const n = width * height * channels;
    const ptr = mod._jxl_pixels();
    // Copied out: the next decode frees the buffer.
    const data = colorimetric ? new Float32Array(mod.HEAPF32.buffer, ptr, n).slice() : new Uint16Array(mod.HEAPU16.buffer, ptr, n).slice();
    out.push({ width, height, channels, bits: mod._jxl_bits(), colorimetric, data });
    mod._jxl_release();
  }
  return out;
}
