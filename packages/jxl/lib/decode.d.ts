// Types of decode.js (see ../README.md).

export interface JxlModule {
  HEAPU8: Uint8Array;
  _malloc(size: number): number;
  _free(ptr: number): void;
}

/** One decoded codestream: lossless samples as stored, or (colorimetric) linear sRGB floats. */
export interface DecodedJxl {
  width: number;
  height: number;
  channels: number;
  /** Bits per sample in the codestream. */
  bits: number;
  /** Lossy (XYB): linear sRGB, 1 = white. */
  colorimetric: boolean;
  data: Uint16Array | Float32Array;
}

export function decodeCodestreams(mod: JxlModule, codestreams: Uint8Array[]): DecodedJxl[];
