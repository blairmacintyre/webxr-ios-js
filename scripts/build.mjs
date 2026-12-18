import * as esbuild from 'esbuild';

const watch = process.argv.includes('--watch');
const banner = { js: '/* webxr-ios-js: WebXR for WebXR Browser on iOS. MPL-2.0. */' };
const common = {
  entryPoints: ['src/index.ts'],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  banner,
  logLevel: 'info',
};
const builds = [
  { ...common, outfile: 'dist/webxr-ios.js', minify: true, sourcemap: true },
  { ...common, outfile: 'dist/webxr-ios.dev.js' },
];

if (watch) {
  for (const options of builds) await (await esbuild.context(options)).watch();
} else {
  await Promise.all(builds.map((options) => esbuild.build(options)));
}
