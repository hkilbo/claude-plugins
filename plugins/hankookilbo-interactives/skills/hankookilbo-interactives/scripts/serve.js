#!/usr/bin/env node
/**
 * serve.js — 만든 페이지를 http://localhost:3000 에서 보여 준다 (외부 의존성 없음)
 *
 *   node serve.js <프로젝트 폴더> --detach   뒤에서 띄우고 바로 끝난다. 다른 프로젝트의 미리보기가 떠 있으면 바꿔 띄운다
 *   node serve.js --stop                     띄운 미리보기를 끈다
 *   node serve.js <프로젝트 폴더> [--port 3000]
 *
 * 포트가 3000 이어야 하는 이유: 폰트·헤더 CDN 과 추천 카드 API 가 허용하는 로컬 주소가 localhost:3000 뿐이다.
 * 주소를 실제와 같은 /interactive/<폴더 이름>/ 아래에 둔다. "/img/a.jpg" 처럼 올린 뒤에 깨질 경로가 미리보기에서도 깨져 보이게 하려는 것이다.
 */

const fs = require("fs");
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");

const DEFAULT_PORT = 3000;
const INFO_PATH = "/__hk_preview"; // 우리 미리보기인지 알아보고 끄는 자리
const STOP_HEADER = "x-hk-preview"; // 다른 웹페이지가 몰래 끄지 못하게 직접 붙인 헤더를 요구한다
const MIME = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".geojson": "application/json; charset=utf-8", ".csv": "text/csv; charset=utf-8",
  ".txt": "text/plain; charset=utf-8", ".xml": "application/xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
  ".avif": "image/avif", ".gif": "image/gif", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
  ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".ogg": "audio/ogg", ".wasm": "application/wasm", ".woff": "font/woff", ".woff2": "font/woff2", ".glb": "model/gltf-binary",
};

const rootOf = (dir) => fs.realpathSync(path.resolve(dir)); // 바로가기로 연 폴더도 같은 폴더로 본다
const isSameRoot = (a, b) => a === b || (process.platform === "win32" && a?.toLowerCase() === b?.toLowerCase()); // Windows 는 c:\\ 와 C:\\ 가 같다
const pagePathOf = (rootDir) => `/interactive/${encodeURIComponent(path.basename(rootOf(rootDir)))}/`;

function sendFile(req, res, file) {
  const { size } = fs.statSync(file);
  const headers = { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-store", "Accept-Ranges": "bytes" };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ""); // 영상은 구간 요청이 되어야 넘겨 볼 수 있다
  let [start, end] = [0, size - 1];
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end) return res.writeHead(416, { "Content-Range": `bytes */${size}` }).end();
    headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  }
  res.writeHead(headers["Content-Range"] ? 206 : 200, { ...headers, "Content-Length": size ? end - start + 1 : 0 });
  if (req.method === "HEAD" || !size) return res.end();
  fs.createReadStream(file, { start, end }).on("error", () => res.destroy()).pipe(res);
}

/** rootDir 를 port 로 서빙한다. port 0 이면 빈 포트를 쓴다. prefix 는 페이지가 놓이는 주소 */
function serveStatic(rootDir, port, prefix = pagePathOf(rootDir)) {
  const root = rootOf(rootDir);
  const server = http.createServer((req, res) => {
    let pathname;
    try {
      pathname = decodeURIComponent(req.url.split(/[?#]/)[0]);
    } catch {
      return res.writeHead(400).end();
    }
    if (pathname === INFO_PATH) {
      if (req.method === "POST" && req.headers[STOP_HEADER] === "stop") {
        res.end("bye");
        server.close();
        server.closeAllConnections?.();
        return;
      }
      return res.writeHead(200, { "Content-Type": MIME[".json"] }).end(JSON.stringify({ root }));
    }
    if (prefix !== "/" && (pathname === "/" || pathname === "/index.html" || pathname + "/" === decodeURIComponent(prefix))) return res.writeHead(302, { Location: prefix }).end();
    if (!pathname.startsWith(decodeURIComponent(prefix))) return res.writeHead(404).end();
    let file = path.join(root, pathname.slice(decodeURIComponent(prefix).length));
    const relative = path.relative(root, file);
    if (relative.startsWith("..") || path.isAbsolute(relative)) return res.writeHead(403).end();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file)) return res.writeHead(404).end();
    sendFile(req, res, file);
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

/** 그 포트에 무엇이 떠 있나 — null(없음) | { root }(우리 미리보기) | { other: true } */
async function whatIsOn(port) {
  try {
    const response = await fetch(`http://localhost:${port}${INFO_PATH}`, { signal: AbortSignal.timeout(1500), redirect: "manual" });
    const info = await response.json().catch(() => null);
    return info?.root ? { root: info.root } : { other: true };
  } catch (e) {
    return e.name === "TimeoutError" ? { other: true } : null;
  }
}

async function stopPreview(port) {
  await fetch(`http://localhost:${port}${INFO_PATH}`, { method: "POST", headers: { [STOP_HEADER]: "stop" } }).catch(() => {});
  for (let i = 0; i < 20 && (await whatIsOn(port)); i++) await new Promise((r) => setTimeout(r, 100));
}

/**
 * 검사용: 이 프로젝트가 이미 떠 있으면 그 주소를, 아니면 잠깐 띄워서 돌려준다.
 * 다른 것이 3000 을 쓰고 있으면 멈춘다 — 엉뚱한 페이지를 검사하지 않으려는 것이다
 */
async function useServer(rootDir, port = DEFAULT_PORT) {
  const root = rootOf(rootDir);
  const url = `http://localhost:${port}${pagePathOf(root)}`;
  const running = await whatIsOn(port);
  if (isSameRoot(running?.root, root)) return { url, close: () => {} };
  if (running) throw new Error(`localhost:${port} 에 ${running.root ? `다른 폴더(${running.root})의 미리보기가` : "다른 프로그램이"} 떠 있습니다. ${running.root ? "serve.js 로 이 폴더를 먼저 띄우세요." : "그 프로그램을 끄고 다시 실행하세요."}`);
  const server = await serveStatic(root, port);
  return { url, close: () => (server.close(), server.closeAllConnections?.()) };
}

async function main() {
  const args = process.argv.slice(2);
  const portAt = args.indexOf("--port");
  const port = portAt >= 0 ? Number(args[portAt + 1]) : DEFAULT_PORT;
  const folder = args.find((a, i) => !a.startsWith("--") && (portAt < 0 || i !== portAt + 1));
  const running = await whatIsOn(port);

  if (args.includes("--stop")) {
    if (running?.root) await stopPreview(port);
    console.log(running?.root ? "미리보기를 껐습니다." : "떠 있는 미리보기가 없습니다.");
    return;
  }
  if (!folder || !fs.existsSync(path.join(folder, "index.html"))) {
    console.error(folder ? `index.html 이 없습니다: ${path.resolve(folder)}` : "사용법: node serve.js <프로젝트 폴더> [--detach] [--port 3000]");
    process.exit(1);
  }
  const root = rootOf(folder);
  const ready = `미리보기: http://localhost:${port}  (크롬 주소창에 넣어 여세요)`;
  if (running?.other) {
    console.error(`localhost:${port} 를 다른 프로그램이 쓰고 있습니다. 그 프로그램을 끄고 다시 실행하세요.`);
    process.exit(1);
  }
  if (isSameRoot(running?.root, root)) return console.log(`이미 떠 있습니다.\n${ready}`);
  if (running) {
    await stopPreview(port);
    console.log(`다른 폴더(${running.root})의 미리보기를 끄고 새로 띄웁니다.`);
  }
  if (args.includes("--detach")) {
    spawn(process.execPath, [__filename, root, "--port", String(port)], { detached: true, stdio: "ignore", windowsHide: true, cwd: path.dirname(root) }).unref();
    for (let i = 0; i < 50; i++) {
      await new Promise((r) => setTimeout(r, 100));
      if (isSameRoot((await whatIsOn(port))?.root, root)) return console.log(ready);
    }
    console.error("미리보기를 띄우지 못했습니다. --detach 를 빼고 다시 실행해 오류를 확인하세요.");
    process.exit(1);
  }
  await serveStatic(root, port).catch((e) => {
    console.error(`localhost:${port} 를 열 수 없습니다 (${e.code || e.message}).`);
    process.exit(1);
  });
  console.log(ready);
}

module.exports = { serveStatic, useServer, pagePathOf, DEFAULT_PORT };
if (require.main === module) main();
