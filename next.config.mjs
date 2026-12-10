/** @type {import('next').NextConfig} */
const nextConfig = {
  // Allow tunnel hosts (ngrok/cloudflared) so the dev server's HMR and assets
  // work when testing on a phone over HTTPS without changing API endpoints.
  allowedDevOrigins: [
    '*.ngrok-free.app',
    '*.ngrok.io',
    '*.ngrok.app',
    '*.trycloudflare.com',
  ],
  poweredByHeader: false,
  experimental: { optimizePackageImports: ['lucide-react', '@phosphor-icons/react'], agentUpgrade: 'security' },
  images: { formats: ['image/webp', 'image/avif'] },
  async headers() {
    return [
      { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' }] },
      { source: '/manifest.json', headers: [{ key: 'Content-Type', value: 'application/manifest+json' }] },
      { source: '/:path*', headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: process.env.NODE_ENV === 'development' ? 'no-referrer-when-downgrade' : 'strict-origin-when-cross-origin' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
        { key: 'Permissions-Policy', value: 'geolocation=(), microphone=(), camera=(self), payment=()' },
        { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'" },
      ] },
      { source: '/security/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }, { key: 'Cache-Control', value: 'no-store' }] },
    ];
  },
  async rewrites() {
    // Keep browser API calls same-origin so the Vercel app can reach the live API
    // without requiring the API host to whitelist each frontend deployment URL.
    return [
      // Bare tx-dashboard.nexuspayapp.xyz serves the public dashboard (add the host
      // to this Vercel project). Same path keeps working on the main app domain.
      { source: '/', has: [{ type: 'host', value: 'tx-dashboard.nexuspayapp.xyz' }], destination: '/tx-dashboard' },
      { source: '/', has: [{ type: 'host', value: 'security.nexuspayapp.xyz' }], destination: '/security' },
      { source: '/api/:path*', destination: `${process.env.API_UPSTREAM_ORIGIN || (process.env.NODE_ENV === 'development' ? 'http://127.0.0.1:8000' : 'https://nexuspay-backend-test.vercel.app')}/api/:path*` },
    ];
  },
  async redirects() {
    // BOT Chain is served through the shared multi-chain screens; keep old links working.
    return [
      { source: '/botchain', destination: '/home', permanent: false },
      { source: '/send', destination: '/crypto', permanent: false },
      { source: '/receive/share-qr', destination: '/receive', permanent: false },
      { source: '/receive/amount', destination: '/receive', permanent: false },
    ];
  },
};
export default nextConfig;
