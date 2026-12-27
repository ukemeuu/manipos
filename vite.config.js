import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Emits a list of every built file so the service worker can precache the
// complete app shell + lazy chunks for true offline POS use.
function offlineManifestPlugin() {
  return {
    name: "manipos-offline-manifest",
    apply: "build",
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle)
        .filter((name) => !name.endsWith(".map"))
        .map((name) => name.replace(/^\.?\//, ""));
      this.emitFile({
        type: "asset",
        fileName: "sw-manifest.json",
        source: JSON.stringify({ generatedAt: new Date().toISOString(), files }),
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), offlineManifestPlugin()],
  build: {
    target: "es2020",
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-react": ["react", "react-dom"],
          "vendor-motion": ["framer-motion"],
          "vendor-icons": ["lucide-react"],
          "vendor-supabase": ["@supabase/supabase-js"],
          "vendor-charts": ["recharts"],
          "vendor-pdf": ["jspdf", "jspdf-autotable", "html2canvas"]
        }
      }
    },
    chunkSizeWarningLimit: 1000
  }
});
