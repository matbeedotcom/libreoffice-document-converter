import { defineConfig } from 'tsup';
import type { Plugin } from 'esbuild';

/**
 * esbuild plugin that stubs Node.js built-in modules for browser/IIFE builds.
 * Returns empty exports so the bundler doesn't error on unresolvable imports.
 */
function stubNodeBuiltins(): Plugin {
  const NODE_BUILTINS = new Set([
    'zlib', 'child_process', 'fs', 'fs/promises', 'path', 'os', 'crypto',
    'http', 'https', 'net', 'tls', 'stream', 'util', 'events', 'buffer',
    'url', 'worker_threads', 'module', 'assert', 'querystring',
  ]);

  return {
    name: 'stub-node-builtins',
    setup(build) {
      // Match Node.js built-in modules
      build.onResolve({ filter: /.*/ }, (args) => {
        if (NODE_BUILTINS.has(args.path) || args.path.startsWith('node:')) {
          return { path: args.path, namespace: 'stub-node-builtins' };
        }
        return undefined;
      });

      // Return empty module for each stubbed import
      build.onLoad({ filter: /.*/, namespace: 'stub-node-builtins' }, () => {
        return {
          contents: 'module.exports = {};',
          loader: 'js',
        };
      });
    },
  };
}

/**
 * esbuild plugin that stubs native/optional npm packages for browser builds (e.g. sharp, detect-libc).
 */
function stubNativePackages(): Plugin {
  const NATIVE_PACKAGES = new Set([
    'sharp', 'detect-libc',
  ]);

  return {
    name: 'stub-native-packages',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (NATIVE_PACKAGES.has(args.path)) {
          return { path: args.path, namespace: 'stub-native-packages' };
        }
        return undefined;
      });

      build.onLoad({ filter: /.*/, namespace: 'stub-native-packages' }, () => {
        return {
          contents: 'module.exports = {};',
          loader: 'js',
        };
      });
    },
  };
}

export default defineConfig([
  // Node.js build (main entry points)
  {
    entry: {
      index: 'src/index.ts',
      server: 'src/server.ts',
    },
    format: ['cjs', 'esm'],
    dts: true,
    sourcemap: true,
    clean: true,
    target: 'node18',
    platform: 'node',
    splitting: false,
    treeshake: true,
    minify: false,
    outDir: 'dist',
    external: ['path', 'url', 'fs', 'fs/promises', 'http', 'worker_threads', 'crypto', 'module'],
  },
  // Worker thread (separate build, no DTS)
  {
    entry: {
      'node.worker': 'src/node.worker.ts',
      subprocess: 'src/subprocess.cts',
      'fork-worker': 'src/fork-worker.cts',
      'subprocess.worker': 'src/subprocess.worker.cts',
    },
    format: ['cjs'],
    dts: false,
    sourcemap: true,
    clean: false,
    target: 'node18',
    platform: 'node',
    splitting: false,
    treeshake: true,
    minify: false,
    outDir: 'dist',
    external: ['path', 'url', 'fs', 'fs/promises', 'worker_threads', '../wasm/loader.cjs'],
    // Bundle converter and editor into subprocess-worker so it's self-contained
    noExternal: ['./converter-node.js', './editor/index.js'],
  },
  // Browser build
  {
    entry: {
      browser: 'src/browser.ts',
    },
    format: ['esm'],
    dts: true,
    sourcemap: true,
    target: 'es2022',
    platform: 'browser',
    splitting: false,
    treeshake: true,
    minify: true,
    outDir: 'dist',
    external: ['zlib', 'child_process', 'fs', 'path', 'os', 'crypto', 'http', 'https', 'net', 'tls', 'stream', 'util', 'events', 'buffer', 'url', 'worker_threads', 'module', 'detect-libc', 'sharp'],
    // Define Node.js globals as undefined for browser
    define: {
      'process.versions': 'undefined',
    },
  },
  // Types-only entry (ESM only, no .d.cts - safe for Turbopack/bundlers)
  {
    entry: {
      'types-entry': 'src/types-entry.ts',
    },
    format: ['esm'],
    dts: true,
    sourcemap: true,
    target: 'es2022',
    platform: 'neutral',
    splitting: false,
    treeshake: true,
    minify: false,
    outDir: 'dist',
  },
  // Browser Web Worker build (classic worker, IIFE format)
  {
    entry: {
      'browser.worker': 'src/browser.worker.ts',
    },
    format: ['iife'],
    dts: false,
    sourcemap: true,
    target: 'es2022',
    platform: 'browser',
    splitting: false,
    treeshake: true,
    minify: true,
    outDir: 'dist',
    // IIFE format doesn't support `external` — esbuild can't leave imports
    // unresolved with no module system. Use plugins to stub Node builtins
    // and native packages instead.
    esbuildPlugins: [stubNodeBuiltins(), stubNativePackages()],
    define: {
      'process.versions': 'undefined',
    },
  },
]);
