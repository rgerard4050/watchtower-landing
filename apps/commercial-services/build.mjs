import {createRequire} from 'node:module';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {copyFile, mkdir, readdir} from 'node:fs/promises';

const root = dirname(fileURLToPath(import.meta.url));
const destination = process.argv[2] && resolve(process.argv[2]);
if (!destination) throw new Error('Pass an empty artifact directory.');
await mkdir(destination, {recursive:true});
if ((await readdir(destination)).length) throw new Error('Output must be empty.');
const require = createRequire(join(process.env.OAS_REUSE_DEPENDENCIES || root, 'package.json'));
const {build} = await import(pathToFileURL(require.resolve('vite')));
const tailwind = require('@tailwindcss/postcss');
const alias = ['react/jsx-runtime','react','react-dom/client','lucide-react','tailwindcss'].map(name => ({
  find: name,
  replacement: {
    'lucide-react': () => join(dirname(require.resolve('lucide-react/package.json')), require('lucide-react/package.json').module),
    tailwindcss: () => require.resolve('tailwindcss/index.css')
  }[name]?.() || require.resolve(name)
}));
await build({root, configFile:false, resolve:{alias},
  css:{postcss:{plugins:[tailwind({base:root})]}},
  build:{outDir:destination, emptyOutDir:false}});
await mkdir(join(destination,'api'));
await copyFile(join(root,'api/commercial.js'),join(destination,'api/commercial.js'));
await copyFile(join(root,'api/operator-email-callback.js'),join(destination,'api/operator-email-callback.js'));
await copyFile(join(root,'vercel.json'),join(destination,'vercel.json'));

// The private worksheet is generated separately and must never enter the public build.
await mkdir(join(destination,'api/_lib'));
await copyFile(join(root,'api/_lib/orders.cjs'),join(destination,'api/_lib/orders.cjs'));
await copyFile(join(root,'audit.html'),join(destination,'audit.html'));
