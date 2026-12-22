/**
 * 옮긴 페이지를 실제 브라우저에서 원본과 비교한다 — 글자만 봐서는 알 수 없는 위치·색·겹침·스크롤
 * Chrome·Edge 가 없으면 건너뛴다. 3000번 포트를 쓰지 않는다
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const SCRIPTS = path.join(__dirname, "..", "..", "plugins", "hankookilbo-interactives-polish", "skills", "hankookilbo-interactives-polish", "scripts");
const { openBrowser, findBrowser } = require(path.join(SCRIPTS, "browser.js"));
const { serveStatic } = require(path.join(SCRIPTS, "serve.js"));
const PREPARE = path.join(SCRIPTS, "prepare.js");
const DESKTOP = { width: 1280, height: 800 };
const TOLERANCE_PX = 1;
const skip = findBrowser() ? false : "Chrome·Edge 가 없음";

let browser;
before(async () => {
  if (!skip) browser = await openBrowser();
});
after(() => browser?.close());

/** 원본과 결과물을 각각 열어 use 에 넘긴다. 시험하려는 상자에는 data-t 를 붙인다 */
async function compare({ head = "", body, bodyAttrs = "", htmlAttrs = "", mode, viewport = DESKTOP, ...brief }, use) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hk-compare-"));
  const servers = [];
  const pages = [];
  try {
    const original = path.join(root, "original");
    const out = path.join(root, "result-page");
    for (const dir of [original, out]) fs.mkdirSync(dir);
    fs.writeFileSync(path.join(original, "index.html"), `<!DOCTYPE html><html${htmlAttrs}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>원본</title>${head}</head><body${bodyAttrs}>${body}</body></html>`);
    fs.writeFileSync(path.join(out, "brief.json"), JSON.stringify({ source: "../original/index.html", mode, title: "제목", description: "요약글", date: "2026. 12. 28", byline: [["취재", "홍길동 기자"]], colors: { bg: "#ffffff", text: "#111111" }, ...brief }));
    const { status, stderr } = spawnSync(process.execPath, [PREPARE, out], { encoding: "utf8" });
    assert.equal(status, 0, stderr);
    for (const dir of [original, out]) {
      const server = await serveStatic(dir, 0, "/");
      servers.push(server);
      const page = await browser.newPage(viewport);
      pages.push(page);
      await page.goto(`http://localhost:${server.address().port}/`);
    }
    await pages[0].wait(500); // 공통 스크립트가 자리를 잡을 때까지
    await use(...pages);
  } finally {
    for (const page of pages) await page.close();
    for (const server of servers) server.closeAllConnections(), server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

/** data-t 상자마다 첫 상자를 기준으로 한 위치·크기와, 화면에 실제로 칠해진 색 (위쪽 가운데) */
async function measure(page) {
  const { data } = await page.call("Page.captureScreenshot", { format: "png" });
  return page.evaluate(async (png) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const boxes = [...document.querySelectorAll("[data-t]")].map((el) => ({ name: el.dataset.t, rect: el.getBoundingClientRect() }));
    const top = boxes[0].rect.top;
    return boxes.map(({ name, rect }) => ({
      name, x: rect.left, y: rect.top - top, width: rect.width, height: rect.height,
      color: [...context.getImageData(rect.left + rect.width / 2, rect.top + Math.min(rect.height, 100) / 2, 1, 1).data].slice(0, 3).join(","),
    }));
  }, data);
}

async function assertSame(original, result) {
  const [before, after] = [await measure(original), await measure(result)];
  assert.equal(after.length, before.length);
  before.forEach((box, i) => {
    for (const key of ["x", "y", "width", "height"]) assert.ok(Math.abs(box[key] - after[i][key]) <= TOLERANCE_PX, `${box.name} 의 ${key}: 원본 ${box[key]} → 결과 ${after[i][key]}`);
    assert.equal(after[i].color, box.color, `${box.name} 의 색`);
  });
}
const box = (name, style = "") => `<div data-t="${name}" style="width:200px;height:100px;${style}"></div>`;

const LAYOUTS = {
  "본문 뒤에 깐 배경": { head: "<style>body{margin:0;background:#fff}.bg{position:fixed;inset:0;z-index:-1;background:rgb(20,60,200)}</style>", body: `<div class="bg"></div>${box("투명")}${box("칠함", "background:rgb(200,0,0)")}` },
  "body::before 로 깐 배경": { head: "<style>body{margin:0;position:relative}body::before{content:'';position:absolute;inset:0;z-index:-1;height:600px;background:rgb(20,60,200)}</style>", body: `${box("투명")}${box("칠함", "background:rgb(200,0,0)")}` },
  "가운데로 모은 body": { head: "<style>body{max-width:720px;margin:0 auto;padding:20px}</style>", body: box("상자", "width:auto;background:rgb(0,120,0)") },
  "기본 여백": { body: `${box("상자", "background:rgb(0,120,0)")}<ul style="font-size:16px;line-height:20px"><li data-t="목록" style="background:rgb(9,9,9);color:transparent">글</li></ul>${box("다음", "background:rgb(0,0,120)")}` },
  "옆으로 세우는 body": { head: "<style>body{margin:0;display:flex;justify-content:center;gap:10px}</style>", body: `${box("왼쪽", "background:rgb(200,0,0)")}${box("오른쪽", "background:rgb(0,0,200)")}` },
  "양 끝으로 벌리는 body": { head: "<style>body{margin:0;display:flex;flex-direction:column;justify-content:space-between;gap:30px;height:500px}</style>", body: `${box("위", "background:rgb(200,0,0)")}${box("아래", "background:rgb(0,0,200)")}` },
  "격자 body": { head: "<style>body{margin:0;display:grid;grid-template-columns:300px 1fr;gap:10px}</style>", body: `${box("왼쪽", "background:rgb(200,0,0)")}${box("오른쪽", "background:rgb(0,0,200)")}` },
  "body 에 붙는 클래스": { head: "<style>body{margin:0;background:#fff}body.dark{background:rgb(10,10,40)}body.dark .on{background:rgb(200,200,0)}.on{background:rgb(1,1,1)}</style>", body: `${box("투명")}<div class="on" data-t="상자" style="width:200px;height:100px"></div><script>document.body.classList.add("dark")</script>` },
  "html 에 붙는 어두운 배경 (꺼짐)": { head: "<style>html{background:rgb(250,250,250)}html.dark{background:rgb(0,0,0)}body{margin:0}</style>", body: `${box("투명")}${box("칠함", "background:rgb(200,0,0)")}` },
  "html 에 붙는 어두운 배경 (켜짐)": { htmlAttrs: ' class="dark"', head: "<style>html{background:rgb(250,250,250)}html.dark{background:rgb(0,0,0)}body{margin:0}</style>", body: `${box("투명")}${box("칠함", "background:rgb(200,0,0)")}` },
};
for (const mode of ["move", "keep"])
  for (const [name, source] of Object.entries(LAYOUTS)) test(`${mode}: ${name}`, { skip }, () => compare({ ...source, mode }, assertSame));

/** 바이라인이 본문이 끝난 자리에 화면 폭으로 있고, 끝까지 내리면 모두 보이는가 */
async function assertBylineBelow(page) {
  const { byline, bottom, width, height } = await page.evaluate(() => {
    const { left, top, width, height } = document.getElementById("hk-common-byline").getBoundingClientRect();
    return { byline: { left, top, width, height }, bottom: Math.max(...[...document.querySelectorAll("[data-t]")].map((el) => el.getBoundingClientRect().bottom)), width: innerWidth, height: innerHeight };
  });
  assert.ok(byline.top >= bottom - TOLERANCE_PX, `본문 끝 ${bottom}, 바이라인 ${byline.top}`);
  assert.ok(Math.abs(byline.left) <= TOLERANCE_PX && Math.abs(byline.width - width) <= TOLERANCE_PX && byline.height > 50, JSON.stringify(byline));
  const seen = await page.evaluate(() => {
    for (const el of [document.scrollingElement, document.body]) el.scrollTo({ top: 1e6, behavior: "instant" });
    return document.getElementById("hk-common-byline").getBoundingClientRect().bottom;
  });
  assert.ok(Math.abs(seen - height) <= TOLERANCE_PX || seen < height, `끝까지 내렸을 때 바이라인 아래쪽 ${seen} / ${height}`);
}
const PHONE = { width: 375, height: 812, mobile: true };
const TALL = (name) => box(name, "width:320px;height:1500px;background:rgb(200,0,0)");

for (const display of ["flex", "grid", "block"])
  for (const height of ["min-height:100vh", "height:100vh", "height:100%", "min-height:0"])
    for (const [length, body] of [["짧은", `${box("왼쪽")}${box("오른쪽")}`], ["긴", TALL("본문")]])
      test(`바이라인은 본문 아래에 화면 폭으로 놓인다 (body ${display}, ${height}, ${length} 본문)`, { skip }, () =>
        compare({ mode: "keep", viewport: PHONE, head: `<style>html{height:100%}body{margin:0;display:${display};justify-content:center;${height}}</style>`, body }, async (original, result) => {
          await assertSame(original, result);
          await assertBylineBelow(result);
        }));

test("본문이 나중에 길어져도 바이라인이 따라 내려간다", { skip }, () =>
  compare({ mode: "keep", head: "<style>html,body,#root{height:100%}body{margin:0;display:flex}</style>", body: `<div id="root"><div id="grow">${box("처음")}</div></div>` }, async (_, result) => {
    await result.evaluate(() => (document.getElementById("grow").innerHTML += '<div data-t="결과" style="height:2000px;width:200px"></div>'));
    await result.wait(600);
    await assertBylineBelow(result);
  }));

for (const display of ["block", "flex"])
  test(`스크립트가 body 끝에 덧붙인 본문 뒤로 바이라인이 옮겨 간다 (body ${display})`, { skip }, () =>
    compare({ mode: "keep", head: `<style>body{margin:0;display:${display};flex-wrap:wrap}</style>`, body: box("처음") }, async (_, result) => {
      await result.evaluate(() => document.body.insertAdjacentHTML("beforeend", '<div data-t="나중" style="height:1200px;width:100%"></div><div id="popup" style="position:fixed;height:50px">창</div>'));
      await result.wait(600);
      await assertBylineBelow(result);
    }));

test("body 가 직접 스크롤하는 페이지에서도 바이라인이 끝에 있다", { skip }, () =>
  compare({ mode: "keep", head: "<style>html,body{height:100%;overflow:auto}body{margin:0;display:flex}</style>", body: TALL("본문") }, (_, result) => assertBylineBelow(result)));

test("한 화면에 가둔 원본도 body 의 정렬을 지킨다", { skip }, () =>
  compare({ mode: "keep", stage: true, head: "<style>body{margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px}</style>", body: `${box("위", "background:rgb(200,0,0)")}${box("아래", "background:rgb(0,0,200)")}` }, async (original, result) => {
    await assertSame(original, result);
    await assertBylineBelow(result);
  }));

for (const viewport of [DESKTOP, PHONE])
  test(`한 화면에 가둔 원본도 칸 나누기를 지킨다 (${viewport.width}px)`, { skip }, () =>
    compare({ mode: "keep", stage: true, viewport, head: '<meta name="viewport" content="width=device-width"><style>body{margin:0;height:100vh}@media (min-width:800px){body{display:grid;grid-template:"a b" 1fr / 320px 1fr;gap:10px}}</style>', body: `<div data-t="목록" style="background:rgb(200,0,0);height:200px"></div><div data-t="지도" style="background:rgb(0,0,200);height:300px"></div>` }, async (original, result) => {
      await assertSame(original, result);
      await assertBylineBelow(result);
    }));

test("스크립트가 만든 버튼도 눌린다", { skip }, () =>
  compare({ mode: "move", head: "<style>body{margin:0}</style>", body: `<div style="height:3000px"></div><p id="box"></p><script>document.getElementById("box").innerHTML='<button id="made" onclick="window.scrollTo(0,0);document.body.classList.add(&quot;up&quot;)">위로</button>'</script>` }, async (_, result) => {
    const [top, isUp] = await result.evaluate(() => {
      const scroller = document.querySelector(".body-wrapper");
      scroller.scrollTop = 900;
      document.getElementById("made").click();
      return [scroller.scrollTop, document.querySelector(".source-body").classList.contains("up")];
    });
    assert.deepEqual([top, isUp], [0, true]);
    assert.deepEqual(result.consoleErrors.filter((e) => /Syntax|Reference/.test(e)), []);
  }));

const LONG_PAGE = {
  head: "<style>body{margin:0}body.modal-open{overflow:hidden}#pop{display:none;position:fixed;inset:0;z-index:50;background:rgb(200,0,0)}body.modal-open #pop{display:block}</style>",
  body: `<div style="height:3000px"></div><div id="pop"></div><a id="up" href="#">위로</a>
<script>window.addEventListener("scroll",()=>{document.documentElement.dataset.seen=Math.round(window.scrollY)});function openPop(){document.body.classList.add("modal-open")}</script>`,
};
for (const mode of ["move", "keep"]) {
  test(`${mode}: 스크롤을 알아차리고, 맨 위로 가고, 팝업이 뜨면 멈춘다`, { skip }, () =>
    compare({ ...LONG_PAGE, mode }, async (_, result) => {
      const wheel = async (deltaY) => {
        await result.call("Input.dispatchMouseEvent", { type: "mouseWheel", x: 600, y: 400, deltaX: 0, deltaY });
        await result.wait(400);
        return result.evaluate(() => ({ seen: Number(document.documentElement.dataset.seen), top: document.querySelector(".body-wrapper")?.scrollTop ?? scrollY }));
      };
      const down = await wheel(900);
      assert.ok(down.top > 500 && Math.abs(down.seen - down.top) <= 2, JSON.stringify(down));
      await result.evaluate(() => document.getElementById("up").click());
      await result.wait(1200);
      assert.ok((await wheel(0)).top < 100, "맨 위로 링크");
      const start = await wheel(300);
      await result.evaluate(() => openPop());
      assert.equal((await wheel(900)).top, start.top, "팝업이 떠 있는 동안");
    }));
  test(`${mode}: 팝업이 바이라인 위에 뜬다`, { skip }, () =>
    compare({ ...LONG_PAGE, mode }, async (_, result) => {
      const onTop = await result.evaluate(() => {
        (document.querySelector(".body-wrapper") ?? document.scrollingElement).scrollTop = 1e6;
        openPop();
        return document.elementFromPoint(600, 700).id;
      });
      assert.equal(onTop, "pop");
    }));
}

test("이어서 할 때 원본이 바뀐 것만 알린다", { skip }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hk-resume-"));
  try {
    const out = path.join(root, "result-page");
    fs.mkdirSync(out);
    fs.writeFileSync(path.join(root, "index.html"), "<!DOCTYPE html><title>원본</title><h1>제목</h1>");
    fs.writeFileSync(path.join(out, "brief.json"), JSON.stringify({ source: "../index.html", mode: "move", title: "제목", description: "요약글", date: "", byline: [["취재", "홍길동 기자"]], colors: { bg: "#fff", text: "#111" } }));
    assert.equal(spawnSync(process.execPath, [PREPARE, out]).status, 0);
    const later = new Date(Date.now() + 60000);
    const touch = (name) => (fs.appendFileSync(path.join(root, name), " "), fs.utimesSync(path.join(root, name), later, later));
    const inspect = () => spawnSync(process.execPath, [path.join(path.dirname(PREPARE), "inspect_source.js"), root], { encoding: "utf8" }).stdout;
    for (const name of ["result-page.zip", "원고.docx", "메모.txt", "share.jpg"]) touch(name);
    assert.doesNotMatch(inspect(), /나중에 바뀐 원본/);
    touch("index.html");
    assert.match(inspect(), /나중에 바뀐 원본: index\.html/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("여러 화면을 함께 열어도 모두 보이는 탭으로 움직인다", { skip }, async () => {
  const pages = await Promise.all([1440, 768, 390, 360].map((width) => browser.newPage({ width, height: 800 })));
  const states = await Promise.all(pages.map((page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(document.visibilityState))))));
  await Promise.all(pages.map((page) => page.close()));
  assert.deepEqual(states, ["visible", "visible", "visible", "visible"]);
});
