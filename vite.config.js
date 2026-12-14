import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { seoPlugin } from './seo/plugin.js';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');

  return {
    plugins: [
      react(),
      tailwindcss(),
      // Builds gallery.html, sitemap.xml and robots.txt; adds the Search
      // Console tag only when VITE_GOOGLE_SITE_VERIFICATION is set.
      seoPlugin({ siteVerification: env.VITE_GOOGLE_SITE_VERIFICATION }),
    ],
  };
});
