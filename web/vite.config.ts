import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The browser calls /api/*, the server forwards it to upload-api without the /api prefix.
// This also avoids CORS. In Docker: API_URL=http://upload-api:3000.
const target = process.env["API_URL"] || "http://localhost:3000";
const proxy = {
  "/api": { target, rewrite: (path: string) => path.replace(/^\/api/, "") },
};

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy },
  preview: { port: 5173, host: true, allowedHosts: true, proxy },
});
