import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_PREFIX = __dirname.endsWith(path.sep) ? __dirname : `${__dirname}${path.sep}`;
const HTTP_PORT = Number(process.env.PORT || 8080);
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 8443);
const HOST = "0.0.0.0";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".wasm": "application/wasm",
  ".so": "application/wasm",
  ".pk3": "application/octet-stream",
  ".bin": "application/octet-stream",
  ".zip": "application/zip",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8"
};

const PUBLIC_FILES = new Set(["index.html", "style.css", "app.js", "manifest.json"]);
const PUBLIC_DIRS = ["games/", "assets/", "vendor/", "node_modules/fflate/esm/"];

function isPublicRelativePath(relPosix) {
  if (!relPosix || relPosix.includes("..")) return false;
  if (relPosix.split("/").some((seg) => seg.startsWith("."))) return false;
  if (PUBLIC_FILES.has(relPosix)) return true;
  return PUBLIC_DIRS.some((prefix) => relPosix.startsWith(prefix));
}

function getLanIps() {
  const preferred = [];
  const fallback = [];
  const nets = os.networkInterfaces();
  const virtualRe = /(vethernet|wsl|docker|virtualbox|vmware|hyper-v|loopback|tailscale|zerotier)/i;
  for (const [ifaceName, entries] of Object.entries(nets)) {
    for (const info of entries || []) {
      if (info.family === "IPv4" && !info.internal && !info.address.startsWith("169.254.")) {
        if (virtualRe.test(ifaceName)) {
          fallback.push(info.address);
        } else {
          preferred.push(info.address);
        }
      }
    }
  }
  return [...preferred, ...fallback];
}

function streamFile(filePath, stat, req, res) {
  const ext = path.extname(filePath).toLowerCase();
  const size = stat.size;
  const contentType = MIME_TYPES[ext] || "application/octet-stream";
  const isImmutableAsset = ext === ".zip" || ext === ".wasm" || ext === ".so" || ext === ".pk3" || ext === ".bin";
  const etag = `W/"${size}-${Math.floor(stat.mtimeMs)}"`;

  const baseHeaders = {
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    ETag: etag,
    "Cache-Control": isImmutableAsset ? "public, max-age=3600" : "no-cache"
  };

  if (req.headers["if-none-match"] === etag && !req.headers.range) {
    res.writeHead(304, baseHeaders);
    res.end();
    return;
  }

  // Handle single HTTP Range requests (allows resumable ZIP downloads on mobile Wi-Fi)
  const rangeHeader = req.headers.range;
  let start = 0;
  let end = size - 1;
  let statusCode = 200;

  if (rangeHeader && size > 0) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match || (match[1] === "" && match[2] === "")) {
      res.writeHead(416, { "Content-Range": `bytes */${size}` });
      res.end();
      return;
    }
    if (match[1] === "") {
      const suffix = Number(match[2]);
      start = Math.max(0, size - suffix);
      end = size - 1;
    } else {
      start = Number(match[1]);
      end = match[2] === "" ? size - 1 : Math.min(size - 1, Number(match[2]));
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
      res.writeHead(416, { "Content-Range": `bytes */${size}` });
      res.end();
      return;
    }
    statusCode = 206;
    baseHeaders["Content-Range"] = `bytes ${start}-${end}/${size}`;
  }

  const chunkLen = size === 0 ? 0 : end - start + 1;
  baseHeaders["Content-Length"] = chunkLen;

  console.log(`[${statusCode}] ${req.method} ${path.relative(__dirname, filePath)} (${chunkLen} bytes)`);
  res.writeHead(statusCode, baseHeaders);

  if (req.method === "HEAD" || chunkLen === 0) {
    res.end();
    return;
  }

  const stream = fs.createReadStream(filePath, { start, end });
  res.on("close", () => {
    if (!stream.destroyed) stream.destroy();
  });
  stream.on("error", () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  stream.pipe(res);
}

const certKeyPath = path.join(__dirname, "certs", "key.pem");
const certPemPath = path.join(__dirname, "certs", "cert.pem");
const hasHttps = fs.existsSync(certKeyPath) && fs.existsSync(certPemPath);

function handleRequest(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" });
    res.end("Method Not Allowed");
    return;
  }

  let parsedUrl;
  let urlPath;
  try {
    parsedUrl = new URL(req.url || "/", "http://localhost");
    urlPath = decodeURIComponent(parsedUrl.pathname);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bad Request");
    return;
  }

  if (urlPath === "/mobile.html") {
    const params = new URLSearchParams(parsedUrl.search);
    params.set("play", "cs16");
    if (!params.has("mode")) params.set("mode", "mobile");
    res.writeHead(302, { Location: `/?${params.toString()}` });
    res.end();
    return;
  }

  if (urlPath === "/api/network") {
    const ips = getLanIps();
    const payload = JSON.stringify({
      httpPort: HTTP_PORT,
      httpsPort: hasHttps ? HTTPS_PORT : null,
      ips
    });
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": Buffer.byteLength(payload),
      "Cache-Control": "no-cache"
    });
    res.end(req.method === "HEAD" ? undefined : payload);
    return;
  }

  const normalizedRel = path.posix.normalize(urlPath).replace(/^\/+/, "");
  const relPosix = normalizedRel === "" ? "index.html" : normalizedRel;

  if (!isPublicRelativePath(relPosix)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  const filePath = path.resolve(__dirname, relPosix);
  if (!filePath.startsWith(ROOT_PREFIX)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Topilmadi (404)");
      return;
    }
    streamFile(filePath, stat, req, res);
  });
}

const httpServer = http.createServer(handleRequest);
httpServer.on("error", (err) => {
  console.error("[HTTP Server Error]", err.message);
});
httpServer.listen(HTTP_PORT, HOST, () => {
  const ips = getLanIps();
  console.log(`GameCloud HTTP:  http://127.0.0.1:${HTTP_PORT}`);
  for (const ip of ips) {
    console.log(`  Wi-Fi HTTP:    http://${ip}:${HTTP_PORT}`);
  }
});

if (hasHttps) {
  const httpsServer = https.createServer(
    {
      key: fs.readFileSync(certKeyPath),
      cert: fs.readFileSync(certPemPath)
    },
    handleRequest
  );
  httpsServer.on("error", (err) => {
    console.error("[HTTPS Server Error]", err.message);
  });
  httpsServer.listen(HTTPS_PORT, HOST, () => {
    const ips = getLanIps();
    console.log(`GameCloud HTTPS: https://127.0.0.1:${HTTPS_PORT}`);
    for (const ip of ips) {
      console.log(`  Wi-Fi HTTPS (PC + Telefon + Giroskop): https://${ip}:${HTTPS_PORT}/`);
    }
  });
}
