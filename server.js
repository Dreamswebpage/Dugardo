const http = require("http");
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const os = require("os");
const crypto = require("crypto");

const HOST = "0.0.0.0";
const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, "data"));
const PROJECTS_DIR = path.join(DATA_DIR, "projects");
const MAX_BODY_SIZE = 18 * 1024 * 1024;

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8"
};

async function ensureDirectories() {
  await fsp.mkdir(PROJECTS_DIR, { recursive: true });
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(payload));
}

function sendText(res, statusCode, text, contentType = "text/plain; charset=utf-8") {
  res.writeHead(statusCode, {
    "Content-Type": contentType,
    "Cache-Control": "no-store"
  });
  res.end(text);
}

function isPrivateIPv4(address) {
  return /^10\./.test(address)
    || /^192\.168\./.test(address)
    || /^172\.(1[6-9]|2\d|3[0-1])\./.test(address);
}

function interfaceScore(name, address) {
  let score = 0;
  const lower = String(name || "").toLowerCase();

  if (isPrivateIPv4(address)) score += 40;
  if (lower.includes("wi-fi") || lower.includes("wifi") || lower.includes("wireless")) score += 30;
  if (lower.includes("ethernet")) score += 24;
  if (lower.includes("virtualbox") || lower.includes("vmware") || lower.includes("hyper-v") || lower.includes("vethernet") || lower.includes("wsl")) score -= 40;
  if (lower.includes("loopback") || lower.includes("bluetooth") || lower.includes("tunnel")) score -= 20;

  return score;
}

function getLocalNetworkUrl() {
  const interfaces = os.networkInterfaces();
  const candidates = [];

  for (const [name, iface] of Object.entries(interfaces)) {
    if (!iface) continue;
    for (const address of iface) {
      if (address.family === "IPv4" && !address.internal) {
        candidates.push({
          address: address.address,
          score: interfaceScore(name, address.address)
        });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  if (candidates[0]?.address) {
    return `http://${candidates[0].address}:${PORT}`;
  }

  return `http://localhost:${PORT}`;
}

function normalizeBaseUrl(value) {
  const raw = String(value || "").trim().replace(/\/+$/, "");
  if (!raw) return "";
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

function getBaseUrl(req) {
  const configured = normalizeBaseUrl(process.env.PUBLIC_BASE_URL);
  if (configured) {
    return configured;
  }

  if (req) {
    const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
    const forwardedHost = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim();
    const host = forwardedHost || String(req.headers.host || "").trim();
    const proto = forwardedProto || (req.socket?.encrypted ? "https" : "http");
    if (host) {
      return `${proto}://${host}`;
    }
  }

  return getLocalNetworkUrl();
}

function sanitizeProject(project, baseUrlOverride = "") {
  const baseUrl = baseUrlOverride || project.baseUrl;
  return {
    id: project.id,
    createdAt: project.createdAt,
    title: project.title,
    prompt: project.prompt,
    transcript: project.transcript,
    imageDataUrl: project.imageDataUrl,
    audioDataUrl: project.audioDataUrl,
    baseUrl,
    shareUrl: `${baseUrl}/player/${project.id}`,
    scanUrl: `${baseUrl}/scanner`,
    audioName: project.audioName,
    audioType: project.audioType
  };
}

function isValidProjectId(value) {
  return /^[a-f0-9]{8}$/i.test(String(value || ""));
}

async function fileExists(filePath) {
  try {
    await fsp.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildSitemapXml(baseUrl) {
  const urls = ["/", "/scanner"];
  const entries = urls.map((urlPath) => {
    return `<url><loc>${escapeHtml(`${baseUrl}${urlPath}`)}</loc></url>`;
  }).join("");

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}</urlset>`;
}

async function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_SIZE) {
        reject(new Error("Request body too large. Keep audio under roughly 12 MB."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function saveProject(payload, req) {
  const requestedId = String(payload.id || "").trim().toLowerCase();
  const id = isValidProjectId(requestedId) ? requestedId : crypto.randomUUID().slice(0, 8);
  const createdAt = new Date().toISOString();
  const baseUrl = normalizeBaseUrl(payload.baseUrl) || getBaseUrl(req);
  const shareUrl = `${baseUrl}/player/${id}`;
  const scanUrl = `${baseUrl}/scanner`;

  const project = {
    id,
    createdAt,
    title: String(payload.title || "Cyber Echo Design").slice(0, 120),
    prompt: String(payload.prompt || "").slice(0, 5000),
    transcript: String(payload.transcript || "").slice(0, 5000),
    imageDataUrl: String(payload.imageDataUrl || ""),
    audioDataUrl: String(payload.audioDataUrl || ""),
    audioName: String(payload.audioName || "session-audio.webm").slice(0, 180),
    audioType: String(payload.audioType || "audio/webm").slice(0, 120),
    baseUrl,
    shareUrl,
    scanUrl
  };

  if (!project.prompt || !project.imageDataUrl || !project.audioDataUrl) {
    throw new Error("Missing prompt, image, or audio data.");
  }

  const filePath = path.join(PROJECTS_DIR, `${id}.json`);
  if (await fileExists(filePath)) {
    throw new Error("Project id already exists. Generate a new artwork and save again.");
  }
  await fsp.writeFile(filePath, JSON.stringify(project, null, 2), "utf8");
  return sanitizeProject(project, baseUrl);
}

async function loadProject(id) {
  const filePath = path.join(PROJECTS_DIR, `${id}.json`);
  const raw = await fsp.readFile(filePath, "utf8");
  return JSON.parse(raw);
}

function getSafePublicPath(urlPath) {
  let requested = urlPath === "/" ? "/index.html" : urlPath;
  requested = decodeURIComponent(requested.split("?")[0]);
  const normalized = path.normalize(requested).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(PUBLIC_DIR, normalized);
  if (!filePath.startsWith(PUBLIC_DIR)) return null;
  return filePath;
}

async function serveStatic(req, res) {
  const filePath = getSafePublicPath(req.url || "/");
  if (!filePath) {
    sendText(res, 400, "Bad request");
    return;
  }

  try {
    const stats = await fsp.stat(filePath);
    if (stats.isDirectory()) {
      sendText(res, 403, "Forbidden");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const type = MIME_TYPES[ext] || "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": type,
      "Cache-Control": ext === ".html" ? "no-store" : "public, max-age=300"
    });
    fs.createReadStream(filePath).pipe(res);
  } catch {
    sendText(res, 404, "Not found");
  }
}

async function servePublicFile(res, relativePath, contentType) {
  const filePath = path.join(PUBLIC_DIR, relativePath);
  const data = await fsp.readFile(filePath);
  res.writeHead(200, {
    "Content-Type": contentType,
    "Cache-Control": "no-store"
  });
  res.end(data);
}

function buildPlayerHtml(project) {
  const safeProject = sanitizeProject(project);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(safeProject.title)} | Cyber Echo Player</title>
    <style>
      :root { color-scheme: dark; --bg: #050816; --bg2: #0c1231; --line: rgba(117, 239, 255, 0.18); --cyan: #6ff6ff; --teal: #16f0b4; --pink: #ff5bd7; --text: #eefaff; --muted: #93adc2; }
      * { box-sizing: border-box; }
      body { margin: 0; min-height: 100vh; font-family: Bahnschrift, "Segoe UI", sans-serif; color: var(--text); background: radial-gradient(circle at top, rgba(255, 91, 215, 0.14), transparent 35%), radial-gradient(circle at bottom right, rgba(22, 240, 180, 0.18), transparent 30%), linear-gradient(160deg, var(--bg), var(--bg2)); overflow: hidden; }
      body::before, body::after { content: ""; position: fixed; inset: 0; pointer-events: none; }
      body::before { background: linear-gradient(rgba(111, 246, 255, 0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(111, 246, 255, 0.06) 1px, transparent 1px); background-size: 42px 42px; mask-image: linear-gradient(to bottom, rgba(0, 0, 0, 0.5), black); }
      body::after { background: linear-gradient(to bottom, transparent, rgba(255,255,255,0.05), transparent); animation: scan 6s linear infinite; }
      @keyframes scan { 0% { transform: translateY(-100%); } 100% { transform: translateY(100%); } }
      .shell { position: relative; z-index: 1; width: min(1080px, calc(100vw - 32px)); margin: 24px auto; padding: 24px; display: grid; gap: 20px; }
      .hero { display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 20px; }
      .panel { border: 1px solid var(--line); border-radius: 24px; background: rgba(4, 12, 28, 0.82); box-shadow: 0 24px 80px rgba(0,0,0,0.45), inset 0 0 30px rgba(111, 246, 255, 0.04); overflow: hidden; position: relative; }
      .art-wrap { min-height: 70vh; background: linear-gradient(180deg, rgba(111, 246, 255, 0.1), transparent), url("${safeProject.imageDataUrl}") center/cover no-repeat; }
      .art-wrap::after { content: ""; position: absolute; inset: 0; background: radial-gradient(circle at center, transparent 0 32%, rgba(5, 8, 22, 0.9) 74%), linear-gradient(120deg, rgba(255, 91, 215, 0.12), transparent 40%), linear-gradient(320deg, rgba(22, 240, 180, 0.12), transparent 50%); }
      .hud { position: absolute; inset: auto 24px 24px 24px; z-index: 2; display: grid; gap: 10px; }
      .pill { width: fit-content; padding: 8px 12px; border-radius: 999px; font-size: 12px; letter-spacing: 0.18em; text-transform: uppercase; color: var(--cyan); border: 1px solid rgba(111, 246, 255, 0.26); background: rgba(6, 14, 32, 0.85); }
      .sidebar { padding: 24px; display: grid; gap: 18px; align-content: start; }
      h1 { margin: 0; font-size: clamp(1.9rem, 4vw, 3.2rem); letter-spacing: 0.04em; }
      p { margin: 0; color: var(--muted); line-height: 1.6; }
      .label { color: var(--cyan); font-size: 12px; letter-spacing: 0.18em; text-transform: uppercase; }
      .prompt { padding: 16px; border-radius: 20px; background: rgba(8, 18, 40, 0.8); border: 1px solid rgba(111, 246, 255, 0.16); }
      button, a.button { appearance: none; border: none; border-radius: 999px; padding: 14px 20px; font: inherit; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; cursor: pointer; color: #041019; background: linear-gradient(135deg, var(--cyan), var(--teal)); box-shadow: 0 12px 30px rgba(22, 240, 180, 0.28); text-decoration: none; text-align: center; }
      .button.alt { color: var(--text); background: linear-gradient(135deg, rgba(255, 91, 215, 0.16), rgba(111, 246, 255, 0.08)); border: 1px solid rgba(111, 246, 255, 0.18); box-shadow: none; }
      audio { width: 100%; filter: drop-shadow(0 10px 20px rgba(0, 0, 0, 0.3)); }
      .meta { display: grid; gap: 12px; }
      .meta span { display: block; font-size: 14px; }
      @media (max-width: 900px) { body { overflow: auto; } .hero { grid-template-columns: 1fr; } .art-wrap { min-height: 42vh; } }
    </style>
  </head>
  <body>
    <main class="shell">
      <section class="hero">
        <article class="panel art-wrap">
          <div class="hud">
            <div class="pill">Cyber Tattoo Playback</div>
            <div class="pill">${escapeHtml(safeProject.id)}</div>
          </div>
        </article>
        <aside class="panel sidebar">
          <div class="label">Audio Reactive Design</div>
          <h1>${escapeHtml(safeProject.title)}</h1>
          <p>Custom scanner se trigger hua player. Yeh artwork original uploaded ya recorded audio se paired hai, aur same design brief ko preserve karta hai.</p>
          <div class="prompt">
            <div class="label">Design Prompt</div>
            <p>${escapeHtml(safeProject.prompt)}</p>
          </div>
          <div class="meta">
            <span><strong>Created:</strong> ${escapeHtml(new Date(safeProject.createdAt).toLocaleString())}</span>
            <span><strong>Audio:</strong> ${escapeHtml(safeProject.audioName || "Captured session")}</span>
          </div>
          <button id="play">Play Original Audio</button>
          <audio id="audio" controls preload="metadata" src="${safeProject.audioDataUrl}"></audio>
          <a class="button alt" href="/" target="_self">Open Creator</a>
        </aside>
      </section>
    </main>
    <script>
      const playButton = document.getElementById("play");
      const audio = document.getElementById("audio");
      playButton.addEventListener("click", async () => {
        try { await audio.play(); } catch (error) { console.error(error); }
      });
    </script>
  </body>
</html>`;
}

async function handleApi(req, res) {
  const parsedUrl = new URL(req.url, `http://${req.headers.host}`);
  if (req.method === "GET" && parsedUrl.pathname === "/api/health") {
    sendJson(res, 200, { ok: true });
    return true;
  }
  if (req.method === "GET" && parsedUrl.pathname === "/api/network-info") {
    sendJson(res, 200, { baseUrl: getBaseUrl(req) });
    return true;
  }
  if (req.method === "POST" && parsedUrl.pathname === "/api/projects") {
    try {
      const raw = await readRequestBody(req);
      const payload = JSON.parse(raw || "{}");
      const project = await saveProject(payload, req);
      sendJson(res, 201, { project });
    } catch (error) {
      sendJson(res, 400, { error: error.message || "Unable to save project." });
    }
    return true;
  }
  if (req.method === "GET" && parsedUrl.pathname.startsWith("/api/projects/")) {
    const id = parsedUrl.pathname.split("/").pop();
    try {
      const project = await loadProject(id);
      sendJson(res, 200, { project: sanitizeProject(project, getBaseUrl(req)) });
    } catch {
      sendJson(res, 404, { error: "Project not found." });
    }
    return true;
  }
  return false;
}

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url, `http://${req.headers.host}`);
    if (await handleApi(req, res)) return;
    if (req.method === "GET" && parsedUrl.pathname === "/sitemap.xml") {
      sendText(res, 200, buildSitemapXml(getBaseUrl(req)), "application/xml; charset=utf-8");
      return;
    }
    if (req.method === "GET" && parsedUrl.pathname === "/scanner") {
      await servePublicFile(res, "scanner.html", "text/html; charset=utf-8");
      return;
    }
    if (req.method === "GET" && /^\/player\/[\w-]+$/.test(parsedUrl.pathname)) {
      const id = parsedUrl.pathname.split("/").pop();
      try {
        const project = await loadProject(id);
        sendText(res, 200, buildPlayerHtml(project), "text/html; charset=utf-8");
      } catch {
        sendText(res, 404, "<h1>Project not found</h1>", "text/html; charset=utf-8");
      }
      return;
    }
    if (req.method === "GET") {
      await serveStatic(req, res);
      return;
    }
    sendText(res, 405, "Method not allowed");
  } catch (error) {
    console.error(error);
    sendJson(res, 500, { error: "Internal server error" });
  }
});

ensureDirectories()
  .then(() => {
    server.listen(PORT, HOST, () => {
      console.log(`Cyber Audio Tattoo Lab running on ${getBaseUrl()}`);
    });
  })
  .catch((error) => {
    console.error("Failed to start server:", error);
    process.exit(1);
  });
