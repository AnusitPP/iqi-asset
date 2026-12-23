import type { NextConfig } from 'next';
import { fileURLToPath } from 'node:url';
// Vercel serves Express through the local /api adapter in the same deployment.
const backend = process.env.VERCEL === '1' ? undefined : process.env.IQI_BACKEND_ORIGIN;
const nextConfig: NextConfig = {
  reactStrictMode: true,
  webpack(config, { isServer }) {
    if (!isServer)
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        path: false,
        crypto: false,
      };
    return config;
  },
  env: {
    NEXT_PUBLIC_IQI_PADDLE_COMPARE:
      process.env.NODE_ENV === 'development' ||
      (process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_GIT_COMMIT_REF === 'dev')
        ? '1'
        : '0',
  },
  outputFileTracingRoot: fileURLToPath(new URL('..', import.meta.url)),
  outputFileTracingIncludes: {
    '/api/*': ['../backend/src/**/*', '../shared/**/*'],
  },
  serverExternalPackages: ['express', 'googleapis', 'sharp', 'heic-convert', 'exceljs'],
  distDir: process.env.IQI_PROXY_TEST === '1' ? '.next/proxy-verification' : '.next',
  experimental: { proxyClientMaxBodySize: '26mb', agentUpgrade: 'security' },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      ...(backend
        ? [{ source: '/api/:path*', destination: `${new URL(backend).origin}/api/:path*` }]
        : []),
      ...(process.env.NODE_ENV === 'development'
        ? [
            {
              source: '/ocr/runtime/:file(ort-wasm-simd-threaded\\.jsep\\.(?:mjs|wasm))',
              destination: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.24.3/dist/:file',
            },
          ]
        : []),
    ];
  },
};
export default nextConfig;
