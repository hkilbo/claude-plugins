#!/usr/bin/env node
/**
 * compare_source.js — 원본과 결과물을 브라우저로 열어 빠진 것을 찾고, 같은 위치의 화면을 나란히 찍는다
 *
 *   node compare_source.js <결과물 폴더>
 *
 * 찾는 것: 원본에 있는데 결과물에 없는 글·링크·사진, 깨진 사진, 개수가 줄어든 영상·버튼·입력칸, 결과물에서만 나는 오류.
 * 그림은 <결과물 폴더>/compare-report/ 에 둔다 (왼쪽 원본, 오른쪽 결과물). 일부러 뺀 것(자체 메뉴·저작권 줄)은 빠진 글로 나오는 것이 정상이다.
 */

const fs = require("fs");
const path = require("path");
const { openBrowser, isPreviewNoise, serveStatic, useServer, sleep, readBrief } = require("./shared.js");

const SCREENS = [
  { name: "desktop", width: 1440, height: 900, stops: [0, 0.25, 0.5, 0.75, 1] },
  { name: "mobile", width: 375, height: 812, mobile: true, stops: [0, 0.5, 1] },
];

/** 페이지 안에서 실행: 스크롤에 반응해 시작한 애니메이션이 끝날 때까지 (길어도 3초) */
async function settle() {
  const nap = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = performance.now() + 3000;
  await nap(600);
  await Promise.race([new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), nap(1000)]);
  const isRunning = () => document.getAnimations().some((a) => a.playState === "running" && a.effect?.getComputedTiming().endTime !== Infinity);
  while (isRunning() && performance.now() < until) await nap(100);
}

/** 페이지 안에서 실행: 공통 부분을 뺀 내용물 */
function readContents() {
  const COMMON = "interactive-header, interactive-recommend, .full-loader, .byline:has(.share-tools)";
  const isOurs = (el) => Boolean(el?.closest(COMMON));
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walker.nextNode()) {
    const parent = walker.currentNode.parentElement;
    if (!parent || parent.closest("script, style, noscript, template") || isOurs(parent)) continue;
    const text = walker.currentNode.data.replace(/\s+/g, " ").trim();
    if (text.length > 1) texts.push(text);
  }
  const all = (selector) => [...document.querySelectorAll(selector)].filter((el) => !isOurs(el));
  return {
    texts,
    links: [...new Set(all("a[href]").map((a) => a.getAttribute("href")).filter((h) => /^(https?:)?\/\/|^(mailto|tel):/i.test(h)))],
    images: all("img").map((img) => ({ src: img.getAttribute("src")?.slice(0, 120) ?? "", alt: img.alt, broken: img.complete && !img.naturalWidth && Boolean(img.src) })),
    counts: Object.fromEntries(["video", "audio", "iframe", "canvas", "button", "input", "select", "textarea"].map((tag) => [tag, all(tag).length])),
  };
}

/** 페이지 안에서 실행: 본문 길이의 ratio 지점으로 간다. 결과물은 맨 끝 바이라인을 빼고 잰다 */
function scrollToRatio(ratio) {
  const scroller = document.querySelector(".body-wrapper") ?? document.scrollingElement;
  const byline = [...document.querySelectorAll(".byline")].filter((el) => el.querySelector(".share-tools")).pop();
  const end = byline?.getClientRects().length ? byline.getBoundingClientRect().top + scroller.scrollTop : scroller.scrollHeight;
  scroller.scrollTo({ top: Math.max(0, end - innerHeight) * ratio, behavior: "instant" });
}

async function visit(browser, url, outDir, side) {
  const shots = {};
  const errors = [];
  let contents;
  const visitOn = async (screen) => {
    const page = await browser.newPage(screen);
    await page.goto(url);
    await sleep(2000);
    // 끝까지 한 번 내려 늦게 나타나는 내용을 불러온 뒤 처음으로 돌아온다
    for (let i = 0; i <= 10; i++) {
      await page.evaluate(scrollToRatio, i / 10);
      await sleep(120);
    }
    if (screen.name === "desktop") contents = await page.evaluate(readContents);
    for (const stop of screen.stops) {
      await page.evaluate(scrollToRatio, stop);
      await page.evaluate(settle);
      const file = path.join(outDir, `.${side}-${screen.name}-${stop}.png`);
      shots[`${screen.name}-${stop}`] = await page.screenshot(file);
    }
    errors.push(...page.consoleErrors.filter((message) => !isPreviewNoise(message)));
    await page.close();
  };
  await Promise.all(SCREENS.map(visitOn));
  return { shots, contents, errors };
}

async function joinShots(browser, source, result, outDir) {
  const files = [];
  for (const { name, width, height, stops } of SCREENS) {
    const page = await browser.newPage({ width: width * 2 + 20, height: height + 40 });
    for (const [i, stop] of stops.entries()) {
      const urls = [source, result].map((v) => `data:image/png;base64,${fs.readFileSync(v.shots[`${name}-${stop}`]).toString("base64")}`);
      await page.evaluate(async (urls, width) => {
        document.body.style.cssText = "margin:0;background:#d00;display:flex;gap:20px;font:700 22px/40px sans-serif;color:#fff";
        document.body.replaceChildren(...urls.map((src, i) => {
          const box = document.createElement("div");
          box.append(["원본", "결과물"][i], Object.assign(new Image(width), { src, style: "display:block" }));
          return box;
        }));
        await Promise.all([...document.images].map((img) => img.decode()));
      }, urls, width);
      files.push(await page.screenshot(path.join(outDir, `${name}-${i + 1}.png`)));
    }
    await page.close();
  }
  for (const v of [source, result]) for (const file of Object.values(v.shots)) fs.rmSync(file, { force: true });
  return files;
}

const safeName = (src) => {
  const name = src.split(/[?#]/)[0].split("/").pop();
  try {
    return decodeURIComponent(name).normalize("NFC").toLowerCase();
  } catch {
    return name;
  }
};

async function main() {
  const folder = process.argv[2];
  if (!folder || !fs.existsSync(path.join(folder, "brief.json"))) {
    console.error("사용법: node compare_source.js <결과물 폴더>");
    process.exit(1);
  }
  const rootDir = path.resolve(folder);
  const entry = path.resolve(rootDir, readBrief(rootDir).source);
  const outDir = path.join(rootDir, "compare-report");
  fs.rmSync(outDir, { recursive: true, force: true });

  const sourceServer = await serveStatic(path.dirname(entry), 0, "/");
  const resultServer = await useServer(rootDir);
  const browser = await openBrowser();
  let source, result, files;
  try {
    [source, result] = await Promise.all([
      visit(browser, `http://localhost:${sourceServer.address().port}/${encodeURIComponent(path.basename(entry))}`, outDir, "source"),
      visit(browser, resultServer.url, outDir, "result"),
    ]);
    files = await joinShots(browser, source, result, outDir);
  } finally {
    await browser.close();
    sourceServer.close();
    sourceServer.closeAllConnections?.();
    resultServer.close();
  }

  const squash = (s) => s.replace(/\s+/g, "").normalize("NFC");
  const [a, b] = [source.contents, result.contents];
  const resultText = squash([...b.texts, ...b.images.map((i) => i.alt)].join("")); // 글자를 그림으로 바꾼 제목은 alt 에 남아 있다
  const missingTexts = [...new Set(a.texts)].filter((t) => !resultText.includes(squash(t)));
  const missingLinks = a.links.filter((h) => !b.links.includes(h));
  const broken = b.images.filter((i) => i.broken);
  const nameOf = (src) => (src.startsWith("data:") ? "페이지 안에 박힌 이미지" : safeName(src));
  const kept = new Set(b.images.map((i) => nameOf(i.src)));
  const lostImages = b.images.length < a.images.length ? a.images.filter((i) => !kept.has(nameOf(i.src))).map((i) => `${nameOf(i.src)}${i.alt ? ` (${i.alt})` : ""}`) : [];
  const fewer = Object.entries(a.counts).filter(([tag, n]) => b.counts[tag] < n);
  const key = (message) => message.split("\n")[0].replace(/localhost:\d+/g, "").replace(/\/interactive\/[^/]+/g, "");
  const known = new Set(source.errors.map(key));
  const newErrors = [...new Set(result.errors.filter((e) => !known.has(key(e))).map((e) => e.split("\n")[0]))];
  fs.writeFileSync(path.join(outDir, "report.json"), JSON.stringify({ missingTexts, missingLinks, lostImages, broken, counts: { source: a.counts, result: b.counts }, newErrors }, null, 2));

  let problems = 0;
  const say = (isOk, label, items = []) => {
    if (!isOk) problems++;
    console.log(`${isOk ? "✓" : "✕"} ${label}`);
    for (const item of items.slice(0, 30)) console.log(`    ${item}`);
    if (items.length > 30) console.log(`    … 외 ${items.length - 30}개`);
  };
  console.log(`\n=== 원본 대조: ${path.basename(rootDir)} ===\n`);
  say(!missingTexts.length, `글 ${a.texts.length}곳 중 빠진 글 ${missingTexts.length}곳`, missingTexts.map((t) => (t.length > 100 ? `${t.slice(0, 100)}…` : t)));
  say(!missingLinks.length, `링크 ${a.links.length}개 중 빠진 링크 ${missingLinks.length}개`, missingLinks);
  say(b.images.length >= a.images.length && !broken.length, `사진 원본 ${a.images.length}장 / 결과물 ${b.images.length}장, 깨진 사진 ${broken.length}장`, [...lostImages.map((n) => `없어짐: ${n}`), ...broken.map((i) => `깨짐: ${i.src}`)]);
  say(!fewer.length, fewer.length ? "줄어든 요소" : "영상·버튼·입력칸 개수가 줄지 않음", fewer.map(([tag, n]) => `<${tag}> ${n} → ${b.counts[tag]}`));
  if (newErrors.length) say(false, "결과물에서만 나는 오류", newErrors);
  console.log(`\n나란히 찍은 화면 (직접 열어 비교하세요):`);
  for (const file of files) console.log(`  ${file}`);
  console.log(`\n${problems ? "✕ 항목마다 되돌리거나, 규칙 때문에 뺀 것이면 사용자에게 알릴 목록에 넣으세요." : "빠진 것이 없습니다. 화면이 같은지는 그림으로 확인하세요."}\n`);
  process.exit(problems ? 1 : 0);
}

main().catch((e) => {
  console.error(`✕ ${e.message}`);
  process.exit(1);
});
