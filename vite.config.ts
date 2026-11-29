import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/**
 * The examples load the built bundle with a classic <script> tag, exactly as a
 * host page would. In the dev server there is no bundle, so this plugin swaps
 * the bundle tags for the TypeScript source and turns the inline example
 * scripts into modules so they still run after the library has loaded.
 */
function devExamples(): Plugin {
  return {
    name: "graph-dev-examples",
    apply: "serve",
    transformIndexHtml(html) {
      return html
        .replace(/<link[^>]*dist\/graphview\.css[^>]*>/, "")
        .replace(
          /<script src="[^"]*dist\/graphview\.js"><\/script>/,
          '<script type="module" src="/src/global.ts"></script>',
        )
        .replace(/<script>/g, '<script type="module">');
    },
  };
}

export default defineConfig({
  plugins: [devExamples()],
  resolve: {
    // Vite 8's native resolver (Rolldown) fails to follow real paths in some
    // synced folders on Windows (this repo lives in Dropbox) and then can't
    // find any npm package imported from source, such as react in the tests.
    preserveSymlinks: true,
  },
  server: { open: "/examples/index.html" },
  build: {
    lib: {
      entry: "src/lib.ts",
      name: "graph",
      formats: ["es", "umd"],
      fileName: (format) => (format === "es" ? "graphview.mjs" : "graphview.js"),
      cssFileName: "graphview",
    },
  },
  test: {
    environment: "jsdom",
  },
});
