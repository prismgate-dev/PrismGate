import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
const appVersion = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
const alias = {
  '@prismgate/core-contracts': path.resolve('../packages/core-contracts/src/index.ts'),
  '@prismgate/core-contracts/registry.generated.js': path.resolve('../packages/core-contracts/src/registry.generated.ts'),
  '@prismgate/ui': path.resolve('../packages/ui/src/index.ts'),
};
mkdirSync('dist', { recursive: true });
for (const name of ['main', 'preload', 'service'])
  await build({
    entryPoints: [name === 'service' ? '../packages/gateway/src/service.ts' : 'src/' + name + '.ts'],
    outfile: 'dist/' + name + '.cjs',
    bundle: true,
    nodePaths: ['node_modules'],
    alias,
    platform: 'node',
    packages: name === 'service' ? 'bundle' : 'external',
    format: 'cjs',
    define: { __PRISMGATE_APP_VERSION__: JSON.stringify(appVersion) },
  });
await build({
  entryPoints: ['src/index.tsx'],
  outfile: 'dist/view.js',
  bundle: true,
  jsx: 'automatic',
  nodePaths: ['node_modules'],
  alias,
  define: { 'process.env.NODE_ENV': '"production"' },
  platform: 'browser',
});
copyFileSync('src/index.html', 'dist/index.html');
copyFileSync('../assets/logo.svg', 'dist/logo.svg');
copyFileSync('../plugins/core-mcp/shared/mcp-tools.json', 'mcp-tools.json');
