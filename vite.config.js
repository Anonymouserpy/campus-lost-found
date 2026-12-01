import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// Serves the /api serverless handlers during `vite dev`, the way Vercel does.
// Handlers are loaded through Vite's SSR module loader so they share the same
// module graph and env vars as the rest of the app.
function localApi() {
  const readBody = (req) =>
    new Promise((resolve, reject) => {
      let data = "";
      req.on("data", (chunk) => { data += chunk; });
      req.on("end", () => resolve(data));
      req.on("error", reject);
    });

  return {
    name: "local-api",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = (req.url || "").split("?")[0];
        if (!url.startsWith("/api/")) return next();

        const name = url.replace(/^\/api\//, "").replace(/\.js$/, "");
        let handler;
        try {
          ({ default: handler } = await server.ssrLoadModule(`/api/${name}.js`));
        } catch (e) {
          console.error("[local-api]", e);
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          return res.end(JSON.stringify({ error: e.message }));
        }

        if (typeof handler !== "function") {
          res.statusCode = 404;
          res.setHeader("Content-Type", "application/json");
          return res.end(JSON.stringify({ error: `No API handler for ${url}` }));
        }

        req.query = Object.fromEntries(new URLSearchParams((req.url || "").split("?")[1] || ""));
        if (!["GET", "HEAD", "DELETE"].includes(req.method) || req.headers["content-length"]) {
          const raw = await readBody(req);
          if (raw) {
            try {
              req.body = JSON.parse(raw);
            } catch {
              req.body = {};
            }
          }
        }

        res.status = (code) => {
          res.statusCode = code;
          return res;
        };
        res.json = (body) => {
          if (!res.getHeader("Content-Type")) res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(body));
          return res;
        };

        try {
          await handler(req, res);
        } catch (e) {
          console.error("[local-api]", e);
          if (!res.headersSent) res.status(500).json({ error: e.message });
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Make .env / .env.local available to the API handlers via process.env.
  const env = loadEnv(mode, process.cwd(), "");
  for (const [key, value] of Object.entries(env)) {
    if (!(key in process.env)) process.env[key] = value;
  }

  return {
    plugins: [react(), localApi()],
  };
});
