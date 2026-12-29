// Isolated Vite process: local example screens do not initialize Supabase.
process.env.VITE_SUPABASE_URL = "";
process.env.VITE_SUPABASE_ANON_KEY = "";
const { createServer } = await import("vite");
const server = await createServer({
  mode: "piezas-preview",
  server: { host: "127.0.0.1", port: 5193, strictPort: true, open: false },
});
await server.listen();
console.log("Vista local: http://127.0.0.1:5193/dev/cuotas-piezas.html");
