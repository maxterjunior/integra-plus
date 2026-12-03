import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": "/src" } },
  server: {
    port: 5173,
    // la API corre en :3000 bajo /api; el proxy evita CORS en desarrollo
    proxy: { "/api": "http://localhost:3000" },
  },
});
