import {buildSpeechHandler} from "./server/cloudSpeech.js";
const speech=buildSpeechHandler();
import {serveAtlantaCouncil} from "./server/atlantaCouncil.js";
import {serveFeed,serveCityDocument} from "./server/publicFeeds.js";
import {serveAtlanta} from "./server/atlanta.js";
import { createServer } from "node:http";
import { buildProviderHandler } from "./server/providers.js";
import { startGeorgiaScheduler } from "./server/archive.js";
import { buildLegivoHandler } from "./server/legivo.js";
const legivo = buildLegivoHandler();
const provider = buildProviderHandler();
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { runLcRecheck, startLcRecheckScheduler } from "./server/lcRecheck.js";
import { runXFeedSync, startXFeedScheduler } from "./server/xFeedSync.js";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const DIST = join(__dirname, "dist");
const PORT = process.env.PORT || 4000;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".webp": "image/webp",
  ".webm": "video/webm",
  ".mp4": "video/mp4",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
};

// Simple in-memory cache for frequently accessed files
const cache = new Map();
const MAX_CACHE_SIZE = 50 * 1024 * 1024; // 50 MB cache limit
let cacheSize = 0;

function serveFile(filePath, res) {
  // Check cache first
  if (cache.has(filePath)) {
    const { data, mime } = cache.get(filePath);
    res.writeHead(200, {
      "Content-Type": mime,
      "Content-Length": data.length,
      "Cache-Control": "public, max-age=31536000, immutable",
    });
    res.end(data);
    return true;
  }

  if (!existsSync(filePath)) return false;

  const stat = statSync(filePath);
  if (!stat.isFile()) return false;

  const data = readFileSync(filePath);
  const ext = extname(filePath);
  const mime = MIME[ext] || "application/octet-stream";

  // Cache assets (not index.html — it must always be fresh for SPA routing)
  const isAsset = !filePath.endsWith("index.html");
  if (
    isAsset &&
    stat.size < 2 * 1024 * 1024 &&
    cacheSize + stat.size < MAX_CACHE_SIZE
  ) {
    cache.set(filePath, { data, mime });
    cacheSize += stat.size;
  }

  // Hashed assets get long cache; index.html gets no-cache for SPA freshness
  const cacheControl = isAsset
    ? "public, max-age=31536000, immutable"
    : "no-cache";

  res.writeHead(200, {
    "Content-Type": mime,
    "Content-Length": data.length,
    "Cache-Control": cacheControl,
  });
  res.end(data);
  return true;
}

const server = createServer((req, res) => {
  let url, pathname;
  try {
    url = new URL(req.url, "http://localhost");
    pathname = decodeURIComponent(url.pathname);
    if (pathname.includes("\0")) throw new Error();
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (pathname === "/api/internal/cloud-speech") return speech(req,res);
  if (pathname === "/api/updates/georgia") return serveFeed(req,res,"georgia");
  if (pathname.startsWith("/api/civic/atlanta/documents/")) return serveCityDocument(req,res,pathname);
  if (pathname === "/api/civic/atlanta/council") return serveAtlantaCouncil(req,res,url);
  if (pathname === "/api/civic/atlanta/meetings") return serveFeed(req,res,"atlanta");
  if (pathname === "/api/civic/atlanta") return serveAtlanta(req,res);
  if (pathname === "/api/legivo") return legivo(req,res);
  if (/^\/api\/providers\/(georgia|analysis|speech)$/.test(pathname)) {
    return provider(req,res,pathname.split("/").at(-1));
  }

  // Manual / external trigger for the LC-number background scan.
  //   POST /api/lc-recheck            → run (default 90s budget), return summary
  // Protected by the x-recheck-secret header and a required LC_RECHECK_SECRET.
  if (pathname === "/api/lc-recheck") {
    if (req.method !== "POST") {
      res.writeHead(405, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Method Not Allowed" }));
      return;
    }
    const expected = process.env.LC_RECHECK_SECRET;
    if (!expected || process.env.PULSE_OFFLINE === "true" || req.headers["x-recheck-secret"] !== expected) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }
    const budgetParam = url.searchParams.get("budget");
    const budgetMs = budgetParam != null ? Number(budgetParam) : 90_000;
    runLcRecheck({ budgetMs: Number.isFinite(budgetMs) && budgetMs > 0 ? Math.min(budgetMs,90_000) : 90_000 })
      .then((summary) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(summary));
      })
      .catch((err) => {
        console.error("[lc-recheck] HTTP run failed:", err.message);
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Job failed" }));
      });
    return;
  }

  // Manual / external trigger for the official X early-alert collector.
  // Protected by x-x-sync-secret and a required X_SYNC_SECRET.
  if (pathname === "/api/x-feed-sync") {
    if (req.method !== "POST") {
      res.writeHead(405, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Method Not Allowed" }));
      return;
    }
    const expected = process.env.X_SYNC_SECRET;
    if (!expected || process.env.PULSE_OFFLINE === "true" || req.headers["x-x-sync-secret"] !== expected) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }
    runXFeedSync()
      .then((summary) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(summary));
      })
      .catch((error) => {
        console.error("[x-feed] HTTP run failed:", error.message);
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Job failed" }));
      });
    return;
  }

  // Try exact path first
  const filePath = resolve(DIST, "." + pathname);
  if ((filePath !== DIST && !filePath.startsWith(DIST+sep)) || pathname.startsWith("/api/")) {
    res.writeHead(404).end();
    return;
  }
  if (serveFile(filePath, res)) return;

  // SPA fallback: serve index.html for any non-file route
  const indexPath = join(DIST, "index.html");
  if (serveFile(indexPath, res)) return;

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Not Found");
});

server.listen(PORT, process.env.PULSE_OFFLINE === "true" ? "127.0.0.1" : "0.0.0.0", () => {
  console.log(`Static server running on port ${PORT}`);
  if (process.env.PULSE_OFFLINE === "true") return;
  startLcRecheckScheduler();
  startGeorgiaScheduler();
  startXFeedScheduler();
});
