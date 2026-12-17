import type { NextConfig } from 'next';

// Local `npm run build` + `npm start` uses the normal Next.js server.
// Docker builds set NEXT_OUTPUT=standalone to emit `.next/standalone/server.js`.
const nextConfig: NextConfig = {
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' as const } : {}),
};

export default nextConfig;
