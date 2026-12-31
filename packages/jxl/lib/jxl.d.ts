import type { JxlModule } from './decode.d.ts';
/** The Emscripten module (build/build.sh). */
export default function createJxl(options?: Record<string, unknown>): Promise<JxlModule>;
