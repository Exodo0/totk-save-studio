import { copyFileSync } from 'node:fs';
copyFileSync(new URL('../node_modules/fflate/umd/index.js', import.meta.url), new URL('../public/vendor/fflate.js', import.meta.url));
copyFileSync(new URL('../node_modules/fflate/LICENSE', import.meta.url), new URL('../public/vendor/fflate-LICENSE', import.meta.url));
