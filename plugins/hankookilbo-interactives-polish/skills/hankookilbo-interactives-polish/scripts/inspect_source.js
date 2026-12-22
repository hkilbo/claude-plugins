#!/usr/bin/env node
/**
 * inspect_source.js — 외부에서 만든 페이지를 훑어 마무리에 필요한 값을 찾는다. 원본은 고치지 않는다
 *
 *   node inspect_source.js <작업 폴더> [--entry <시작 파일>]
 *
 * 알려 주는 것: 이미 만든 결과물이 있는지, 시작 파일, 제목·요약글 추천 재료, 폴더 이름을 주소로 쓸 수 있는지, 본문 첫 번째 이미지,
 * 배경·글자색, 스크롤 여부, 옮겨 심기/덧붙이기 중 무엇으로 할지와 그 이유, 없는 파일.
 */

const fs = require("fs");
const path = require("path");
const { openBrowser, serveStatic, findFirstImage, readJpegSize, decode, readText, SHARE_IMAGES, readBrief } = require("./shared.js");
const { NOT_PAGE_FILE, listResults, listSource, findEntries, isTemplatePage, readCode, chooseMode } = require("./source.js");

/** 페이지 안에서 실행: 화면을 그린 뒤에야 알 수 있는 것 */
function readScreen() {
  const textOf = (root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, (n) => (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(n.parentElement?.tagName ?? "") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
    let text = "";
    while (walker.nextNode()) text += " " + walker.currentNode.data;
    return text.replace(/\s+/g, " ").trim();
  };
  const scroller = document.scrollingElement;
  const [html, body] = [getComputedStyle(document.documentElement), getComputedStyle(document.body)];
  const isClear = (c) => /^rgba\(.*, 0\)$|^transparent$/.test(c);
  const hex = (c) => "#" + (c.match(/[\d.]+/g) ?? []).slice(0, 3).map((n) => Math.round(n).toString(16).padStart(2, "0")).join("");
  const gradient = [body, html].map((s) => s.backgroundImage).find((v) => v !== "none") ?? null;
  const solid = [body.backgroundColor, html.backgroundColor].find((c) => !isClear(c));
  const inGradient = gradient?.match(/rgba?\([^)]*\)/)?.[0];
  const canvasArea = [...document.querySelectorAll("canvas")].map((c) => c.getBoundingClientRect()).reduce((max, r) => Math.max(max, r.width * r.height), 0);
  const isLocked = [html, body].some((s) => /hidden|clip/.test(s.overflowY));
  return {
    renderedLength: textOf(document.body).length,
    preview: textOf(document.body).slice(0, 500),
    h1: document.querySelector("h1")?.textContent.replace(/\s+/g, " ").trim() ?? "",
    canvasRatio: canvasArea / (innerWidth * innerHeight),
    isScrollable: !isLocked && scroller.scrollHeight > innerHeight + 2,
    bg: hex(solid ?? inGradient ?? "rgb(255,255,255)"),
    text: hex(body.color),
    gradient,
  };
}

const staticTextLength = (html) =>
  decode(html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|noscript|template|title)\b[\s\S]*?<\/\1>/gi, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim().length;

/** 원본 페이지를 이루는 파일인가. 우리가 만든 zip, 원고, 나중에 넣은 공유 이미지는 아니다 */
const isPageFile = (name) => !/\.txt$/i.test(name) && !NOT_PAGE_FILE.test(path.basename(name)) && !SHARE_IMAGES.some((s) => s.file === name);

const hasShareImages = (dir) =>
  SHARE_IMAGES.every(({ file, width, height }) => {
    const size = fs.existsSync(path.join(dir, file)) ? readJpegSize(path.join(dir, file)) : null;
    return size?.width === width && size?.height === height;
  });

async function main() {
  const args = process.argv.slice(2);
  const folder = args[0];
  if (!folder || !fs.existsSync(folder)) {
    console.error("사용법: node inspect_source.js <작업 폴더> [--entry <시작 파일>]");
    process.exit(1);
  }
  const root = path.resolve(folder);
  const say = (label, value) => console.log(`${label}: ${value}`);

  const entries = findEntries(root);
  const results = listResults(root);
  for (const dir of results) {
    const brief = readBrief(dir);
    const isDone = fs.existsSync(path.join(dir, "index.html"));
    const newer = isDone && brief.preparedAt ? listSource(root).filter((f) => isPageFile(f.name) && fs.statSync(f.file).mtimeMs > Date.parse(brief.preparedAt)).map((f) => f.name) : [];
    say("이미 만든 결과물", `${path.relative(root, dir)}/ — ${brief.title || "제목 없음"}${isDone ? "" : " (값만 적어 둔 상태. prepare.js 부터 이어서)"}, 공유 이미지 ${hasShareImages(dir) ? "있음" : "없음"}`);
    if (newer.length) say("결과물보다 나중에 바뀐 원본", newer.join(", "));
  }
  if (isResult(root)) say("안내", "이 폴더가 결과물 폴더입니다. 원본은 한 단계 위에 있습니다");

  // 공식 템플릿 페이지가 여럿이면(받은 폴더 안에 주소 이름으로 복사해 고치는 중) 폴더 이름과 주소가 같은 것이 작업 중인 페이지다
  const isInOwnFolder = ({ file }) => {
    const html = readText(file);
    return isTemplatePage(html) && ["/", '"'].some((end) => html.includes(`/interactive/${path.basename(path.dirname(file))}${end}`));
  };
  const likely = entries[0] && isTemplatePage(readText(entries[0].file)) ? entries.find(isInOwnFolder) ?? entries[0] : entries[0];
  const picked = args.includes("--entry") ? path.resolve(root, args[args.indexOf("--entry") + 1]) : likely?.file;
  if (!picked) {
    console.log("페이지 파일(.html)이 없습니다. 원고·사진만 있으면 hankookilbo-interactives 스킬로 새로 만드세요 (없으면 /plugin install hankookilbo-interactives@hankookilbo).");
    process.exit(results.length ? 0 : 3);
  }
  say("시작 파일", path.relative(root, picked));
  if (entries.length > 1) say("다른 .html", entries.filter((e) => e.file !== picked).map((e) => e.name).join(", "));
  const pageDir = path.dirname(picked);
  if (!isResult(pageDir) && isTemplatePage(readText(picked))) {
    say("안내", `이미 한국일보 공식 템플릿으로 만든 페이지입니다. 옮기지 말고 이 폴더를 바로 검사하고 zip 을 만드세요 (SKILL.md 「이미 규약에 맞춘 페이지」): ${pageDir}`);
    say("공유 이미지 두 장", hasShareImages(pageDir) ? "있음" : "없음 — 만들지 물어보세요");
    return;
  }
  if (/<script[^>]+src=["'][^"']+\.(jsx|tsx|ts)["']/i.test(readText(picked))) say("! 빌드 필요", "소스만 있고 빌드 결과물이 없습니다. references/convert-rules.md 「빌드가 필요한 원본」");

  const code = readCode(picked);
  const server = await serveStatic(code.root, 0, "/");
  const browser = await openBrowser();
  let screen, first, missing;
  try {
    const page = await browser.newPage({ width: 1440, height: 900 });
    await page.goto(`http://localhost:${server.address().port}/${encodeURIComponent(path.basename(picked))}`);
    await page.wait(1500);
    screen = await page.evaluate(readScreen);
    first = await findFirstImage(page);
    if (!screen.isScrollable) {
      await page.resize(375, 812, true); // PC 에서는 한 화면이어도 휴대폰에서 넘치면 스크롤되는 페이지다
      await page.wait(500);
      screen.isScrollable = (await page.evaluate(readScreen)).isScrollable;
    }
    missing = [...new Set(page.failedRequests.filter((r) => r.url.startsWith("http://localhost")).map((r) => decodeURIComponent(new URL(r.url).pathname)))].filter((p) => p !== "/favicon.ico");
  } finally {
    await browser.close();
    server.close();
  }
  screen.staticLength = staticTextLength(code.html);
  const { mode, reasons } = chooseMode(code, screen);
  const meta = (key) => decode(code.tags.find((t) => t.name === "meta" && [t.attrs.name, t.attrs.property].includes(key))?.attrs.content);
  const folderName = path.basename(root);

  say("제목 재료", [decode(code.tags.find((t) => t.name === "title")?.content), screen.h1].filter(Boolean).join(" / ") || "없음");
  say("요약글 재료", meta("description") || meta("og:description") || "없음 — 본문을 읽고 추천하세요");
  say("본문 앞부분", screen.preview);
  say("주소로 쓸 폴더 이름", /^[a-z0-9]+(-[a-z0-9]+)*$/.test(folderName) ? folderName : `"${folderName}" 은 주소로 쓸 수 없습니다. 제목으로 영어 주소를 정하세요`);
  if (!results.length) say("공유 이미지 두 장", hasShareImages(code.root) ? "규격에 맞는 것이 이미 있습니다 — 묻지 말고 그대로 쓰세요" : "없음 — 만들지 물어보세요");
  const firstName = first && (first.url.startsWith("data:") ? "페이지 안에 박힌 이미지" : first.url.startsWith("http://localhost") ? decodeURIComponent(new URL(first.url).pathname.slice(1)) : first.url);
  say("본문 첫 번째 이미지", first ? `${firstName} (${first.width}×${first.height})` : "없음 — 만들면 첫 화면을 찍어 씁니다");
  say("배경색 / 글자색", `${screen.bg} / ${screen.text}${screen.gradient ? " (배경에 그라데이션·이미지가 있습니다. 첫 색을 골랐습니다)" : ""}`);
  say("크레딧 위치", screen.isScrollable ? "bottom (아래로 스크롤되는 페이지)" : `end (한 화면 페이지. 마지막 화면에서 showCredits 를 부른다. 마지막 화면이 없으면 ${mode === "keep" ? '"stage": true 와 bottom' : "bottom"})`);
  say("방식", mode === "keep" ? "keep — 원본을 그대로 두고 공통 부분만 덧붙이기" : "move — 공식 템플릿에 옮겨 심기");
  for (const reason of reasons) console.log(`  · ${reason}`);
  if (missing.length) say("원본에서도 없는 파일", missing.join(", "));
}
const isResult = (dir) => fs.existsSync(path.join(dir, "brief.json"));

main().catch((e) => {
  console.error(`✕ ${e.message}`);
  process.exit(1);
});
