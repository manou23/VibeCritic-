import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import sitemap from '@astrojs/sitemap';
import pagefind from 'astro-pagefind';

// Keep GitHub Pages working while allowing Cloudflare Pages to use the root path.
const isCloudflarePages = process.env.CF_PAGES === '1';
const site =
  process.env.PUBLIC_SITE_URL ||
  (isCloudflarePages
    ? 'https://vibecritic.pages.dev'
    : 'https://manou23.github.io');

export default defineConfig({
  site,
  base: isCloudflarePages ? '/' : '/VibeCritic-',
  trailingSlash: 'always',
  compressHTML: true,
  integrations: [
    sitemap({
      // Limited-evidence articles carry a noindex directive and must not be advertised in XML sitemaps.
      filter: (page) => !page.includes('/reviews/movie-heart-of-the-beast-1263337/'),
    }),
    pagefind(),
  ],
  vite: {
    plugins: [tailwindcss()],
    build: { minify: 'esbuild', cssMinify: 'esbuild' },
  },
});
