/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    // Enable Turbopack for faster development
    turbo: {
      // Add any Turbopack specific configurations if needed
    },
  },
  // Disable body parsing for API routes that handle file uploads
  api: {
    bodyParser: false,
    externalResolver: true,
  },
  // Configure webpack to handle specific modules
  webpack: (config: { resolve: { fallback: any; }; }, { isServer }: any) => {
    if (!isServer) {
      // Prevents server-only modules from being included in client bundles
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        net: false,
        tls: false,
      };
    }
    return config;
  },
}

module.exports = nextConfig