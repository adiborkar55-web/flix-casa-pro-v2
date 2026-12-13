/** @type {import('next').NextConfig} */
const nextConfig = {
  trailingSlash: true,
  skipTrailingSlashRedirect: true,
  images: {
    unoptimized: true,
  },
  reactStrictMode: false,
  basePath: '',
  assetPrefix: '',
};

module.exports = nextConfig;
