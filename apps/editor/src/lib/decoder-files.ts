// Where the decoders' unbundled files are served (vite.config.ts staticRuntimeFiles): LibRaw at
// libraw/, the JPEG XL decoder for DNG 1.7 raws at jxl/. Call before the first decode.
import { setJxlUrl, setLibRawUrl } from '@immich-raw/decoder';

export function useDecoderFiles(): void {
  setLibRawUrl(`${import.meta.env.BASE_URL}libraw/index.js`);
  setJxlUrl(`${import.meta.env.BASE_URL}jxl/worker.js`);
}
