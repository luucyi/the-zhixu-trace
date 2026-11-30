import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "TRACE_");
  const proxy = {
    "/api": {
      target: env.TRACE_API_PROXY_TARGET || "http://127.0.0.1:8000",
      changeOrigin: false,
    },
  };
  return {
    server: { proxy },
    preview: { proxy },
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            vendor: ["react", "react-dom", "react-router-dom"],
            markdown: ["react-markdown"],
          },
        },
      },
    },
  };
});
