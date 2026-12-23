/**
 * browser.js — 이 컴퓨터에 깔린 Chrome·Edge 를 Node 내장 기능만으로 화면 없이 조종한다 (npm 패키지 없음)
 *
 * Chrome DevTools Protocol 을 파이프(--remote-debugging-pipe, fd 3·4)로 주고받는다. 포트를 열지 않는다.
 * images.js · qa_browser.js · 마무리 스킬의 대조 스크립트가 함께 쓴다.
 */

const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const INSTALL_DIR = path.join(os.homedir(), ".hk-interactives"); // Chrome·Edge 가 없을 때만 쓰는 검사용 브라우저 자리
const INSTALL_COMMAND = `npx --yes @puppeteer/browsers install chrome@stable --path "${INSTALL_DIR}"`;
const COMMAND_TIMEOUT_MS = 60000;
const LOAD_TIMEOUT_MS = 20000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function installedByUs() {
  const base = path.join(INSTALL_DIR, "chrome");
  const inApp = "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";
  return (fs.existsSync(base) ? fs.readdirSync(base) : []).flatMap((version) =>
    fs.readdirSync(path.join(base, version)).flatMap((dir) => [inApp, "chrome.exe", "chrome"].map((bin) => path.join(base, version, dir, bin))),
  );
}

function findBrowser() {
  const candidates = [process.env.HK_BROWSER];
  if (process.platform === "darwin") {
    for (const root of ["/Applications", path.join(os.homedir(), "Applications")])
      candidates.push(`${root}/Google Chrome.app/Contents/MacOS/Google Chrome`, `${root}/Microsoft Edge.app/Contents/MacOS/Microsoft Edge`);
  } else if (process.platform === "win32") {
    for (const root of [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(Boolean))
      candidates.push(path.join(root, "Google/Chrome/Application/chrome.exe"), path.join(root, "Microsoft/Edge/Application/msedge.exe"));
  } else {
    for (const dir of (process.env.PATH || "").split(":"))
      for (const bin of ["google-chrome", "google-chrome-stable", "microsoft-edge", "chromium", "chromium-browser"]) candidates.push(path.join(dir, bin));
  }
  return [...candidates, ...installedByUs()].find((file) => file && fs.existsSync(file)) ?? null;
}

/** 브라우저가 없으면 설치 안내를 찍고 끝낸다 */
function requireBrowser() {
  const bin = findBrowser();
  if (bin) return bin;
  console.error(`이 컴퓨터에서 Chrome 과 Edge 를 찾지 못했습니다. 사용자 허락을 받고 검사용 브라우저를 한 번 설치하세요:\n  ${INSTALL_COMMAND}`);
  process.exit(2);
}

async function openBrowser() {
  const bin = requireBrowser();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "hk-browser-"));
  const args = ["--headless=new", "--remote-debugging-pipe", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--mute-audio", "--hide-scrollbars", `--user-data-dir=${profile}`];
  // 리눅스 컨테이너(CI)에서 root 로 돌면 샌드박스를 쓸 수 없다
  if (process.platform === "linux" && process.getuid?.() === 0) args.push("--no-sandbox");
  const child = spawn(bin, [...args, "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], windowsHide: true });

  let lastId = 0;
  const pending = new Map();
  const listeners = new Set();
  let failure = null;
  const failAll = (message) => {
    failure ??= message;
    for (const { reject } of pending.values()) reject(new Error(message));
    pending.clear();
  };
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.once("exit", () => failAll("브라우저가 꺼졌습니다."));
  child.once("error", (e) => failAll(`브라우저를 켤 수 없습니다: ${e.message}`));
  child.stdio[3].on("error", () => {});

  let chunks = [];
  child.stdio[4].on("data", (data) => {
    let from = 0;
    for (let at; (at = data.indexOf(0, from)) >= 0; from = at + 1) {
      const message = JSON.parse(Buffer.concat([...chunks, data.subarray(from, at)]).toString("utf8"));
      chunks = [];
      const waiter = pending.get(message.id);
      if (waiter) {
        pending.delete(message.id);
        message.error ? waiter.reject(new Error(message.error.message)) : waiter.resolve(message.result);
      } else for (const listener of [...listeners]) listener(message);
    }
    if (from < data.length) chunks.push(data.subarray(from));
  });

  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      if (failure) return reject(new Error(failure));
      const id = ++lastId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`브라우저가 응답하지 않습니다 (${method})`));
      }, COMMAND_TIMEOUT_MS);
      const done = (fn) => (value) => (clearTimeout(timer), fn(value));
      pending.set(id, { resolve: done(resolve), reject: done(reject) });
      child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
    });

  async function newPage({ width, height, mobile = false }) {
    const { browserContextId } = await send("Target.createBrowserContext"); // 쿠키·저장소를 페이지마다 비운다
    const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const call = (method, params) => send(method, params, sessionId);
    const page = { consoleErrors: [], failedRequests: [], call };
    const urls = new Map();
    let onLoad = () => {};
    const listener = ({ sessionId: from, method, params }) => {
      if (from !== sessionId) return;
      if (method === "Page.loadEventFired") onLoad();
      else if (method === "Page.javascriptDialogOpening") call("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
      else if (method === "Network.requestWillBeSent") urls.set(params.requestId, params.request.url);
      else if (method === "Network.responseReceived" && params.response.status >= 400) page.failedRequests.push({ url: params.response.url, failure: `HTTP ${params.response.status}` });
      else if (method === "Network.loadingFailed" && !params.canceled) page.failedRequests.push({ url: urls.get(params.requestId) ?? "", failure: params.errorText });
      else if (method === "Runtime.exceptionThrown") page.consoleErrors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
      else if (method === "Runtime.consoleAPICalled" && params.type === "error") page.consoleErrors.push(params.args.map((a) => a.value ?? a.description ?? "").join(" "));
      else if (method === "Log.entryAdded" && params.entry.level === "error") page.consoleErrors.push([params.entry.text, params.entry.url].filter(Boolean).join(" — "));
    };
    listeners.add(listener);
    for (const domain of ["Page", "Runtime", "Network", "Log"]) await call(`${domain}.enable`);
    page.resize = (w, h, isMobile = mobile) => call("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: isMobile });
    await page.resize(width, height);
    // 이 컴퓨터가 어두운 화면이어도 결과가 달라지지 않게 밝은 화면으로 본다
    await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
    // 여러 화면을 함께 열면 일부가 가려진 탭이 되어 스크롤 효과가 멈춘다. 모두 보이는 탭으로 다루게 한다
    await call("Emulation.setFocusEmulationEnabled", { enabled: true });

    page.wait = sleep;
    page.goto = async (url) => {
      const loaded = new Promise((resolve) => (onLoad = () => resolve(true)));
      const { errorText } = await call("Page.navigate", { url });
      if (errorText) throw new Error(`${url} 을 열 수 없습니다 (${errorText})`);
      return Promise.race([loaded, sleep(LOAD_TIMEOUT_MS).then(() => false)]);
    };
    /** 페이지 안에서 함수를 실행하고 결과(JSON 으로 옮길 수 있는 값)를 돌려받는다 */
    page.evaluate = async (fn, ...args) => {
      const expression = typeof fn === "string" ? fn : `(${fn})(...${JSON.stringify(args)})`;
      const { result, exceptionDetails } = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    };
    page.screenshot = async (file, { format = "png", quality } = {}) => {
      const { data } = await call("Page.captureScreenshot", { format, quality });
      fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
      fs.writeFileSync(file, Buffer.from(data, "base64"));
      return file;
    };
    page.close = async () => {
      listeners.delete(listener);
      await send("Target.disposeBrowserContext", { browserContextId }).catch(() => {});
    };
    return page;
  }

  async function close() {
    await send("Browser.close").catch(() => {});
    await Promise.race([exited, sleep(5000).then(() => child.kill())]);
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // Windows 는 막 꺼진 브라우저의 임시 폴더를 잠시 잡고 있을 수 있다. 임시 폴더라 남아도 된다
    }
  }

  return { newPage, close };
}

/** 공통 스크립트가 미리보기 주소에서만 내는 오류 (로그인 확인, 파비콘). 페이지 잘못이 아니라서 결과에서 뺀다 */
const isPreviewNoise = (text) => /member-api\.hankookilbo\.com|image\.hankookilbo\.com\/o\/img\/favicon\.ico/.test(text);

module.exports = { isPreviewNoise, openBrowser, findBrowser, INSTALL_COMMAND, sleep };
