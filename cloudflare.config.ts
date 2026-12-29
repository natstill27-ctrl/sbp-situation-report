import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'wing56-intel',
    compatibilityDate: '2026-12-29',
    assets: {
      notFoundHandling: 'single-page-application',
    },
  },
});
