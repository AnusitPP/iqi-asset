import { copyFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

if (process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_GIT_COMMIT_REF === 'dev') {
  const require = createRequire(import.meta.url);
  const runtime = dirname(require.resolve('onnxruntime-web/wasm'));
  const output = new URL('../public/ocr/runtime/', import.meta.url);
  await mkdir(output, { recursive: true });
  await Promise.all(
    ['ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.jsep.wasm'].map((file) =>
      copyFile(join(runtime, file), new URL(file, output)),
    ),
  );
}
