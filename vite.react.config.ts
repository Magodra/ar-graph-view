import { defineConfig, type Plugin } from "vite";

/**
 * Builds the optional React wrapper, `dist/react.mjs` (`ar-graph-view/react`),
 * after the main build. ES module only. React and the core stay imports, so an
 * app that uses both gets one copy of the core.
 */
function coreAsPackage(): Plugin {
  return {
    name: "graph-core-as-package",
    enforce: "pre",
    resolveId(id, importer) {
      if (id === "./index" && importer?.replaceAll("\\", "/").endsWith("/src/react.ts")) {
        return { id: "ar-graph-view", external: true };
      }
      return null;
    },
  };
}

export default defineConfig({
  plugins: [coreAsPackage()],
  resolve: { preserveSymlinks: true }, // see vite.config.ts
  build: {
    emptyOutDir: false,
    lib: {
      entry: "src/react.ts",
      formats: ["es"],
      fileName: () => "react.mjs",
    },
    rollupOptions: {
      external: (id) => id === "react" || id.startsWith("react/"),
    },
  },
});
