import { defineConfig } from "vite";

function need(name: string): string {
  const value = process.env[name];
  if (!value)
    throw new Error(`${name} is not set: run make demo from the root`);
  return value;
}

const rpc = new URL(need("RPC_URL"));

export default defineConfig({
  server: {
    // Google sends the browser back only to a redirect URI its client lists
    port: Number(process.env.LOGIN_PORT ?? 5173),
    strictPort: true,
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${process.env.SERVER_PORT ?? 8080}`,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
      // The page never sees the RPC's URL, which may hold an API key
      "/rpc": {
        target: rpc.origin,
        changeOrigin: true,
        rewrite: () => rpc.pathname + rpc.search,
      },
    },
  },
  define: {
    "import.meta.env.VITE_GOOGLE_CLIENT_ID": JSON.stringify(
      need("GOOGLE_CLIENT_ID"),
    ),
  },
});
