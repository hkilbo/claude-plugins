#!/usr/bin/env node
/**
 * text_image.js — 원본의 글자를 원본 글꼴 그대로 투명 배경 PNG 로 찍는다 (만든 사람의 컴퓨터에만 깔린 글꼴을 쓴 제목용)
 *
 *   node text_image.js <결과물 폴더> --selector "h1" [--out img/title.png] [--width 1440]
 *
 * 선택자는 "원본" 페이지 기준이다. 휴대폰용을 따로 찍으려면 --width 375 로 한 번 더 부른다.
 */

const fs = require("fs");
const path = require("path");
const { openBrowser, serveStatic, escapeAttr, readBrief } = require("./shared.js");

const SCALE = 2; // 고해상도 화면에서도 또렷하게

/** 페이지 안에서 실행: 고른 요소의 글자만 남기고 나머지는 투명하게. 찍을 자리를 돌려준다 */
async function isolate(selector) {
  await document.fonts.ready;
  const target = document.querySelector(selector);
  if (!target) return null;
  const style = document.createElement("style");
  style.textContent = `*, *::before, *::after { visibility: hidden !important; background: transparent !important; transition: none !important; }
    [data-hk-shot], [data-hk-shot] * { visibility: visible !important; opacity: 1 !important; }`;
  document.head.append(style);
  target.dataset.hkShot = "";
  for (let el = target; el; el = el.parentElement) el.style.setProperty("opacity", "1", "important");
  target.scrollIntoView({ block: "center", behavior: "instant" });
  await new Promise((r) => setTimeout(r, 300));
  const range = document.createRange();
  range.selectNodeContents(target);
  const rect = range.getBoundingClientRect();
  return { x: rect.x + scrollX - 4, y: rect.y + scrollY - 4, width: rect.width + 8, height: rect.height + 8, text: target.innerText.replace(/\s+/g, " ").trim(), tag: target.tagName.toLowerCase() };
}

async function main() {
  const args = process.argv.slice(2);
  const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
  const [folder, selector, width] = [args[0], option("--selector"), Number(option("--width", 1440))];
  const out = option("--out", width === 1440 ? "img/title.png" : `img/title-${width}.png`); // 휴대폰용이 PC용을 덮어쓰지 않게
  if (!folder || !selector || !fs.existsSync(path.join(folder, "brief.json"))) {
    console.error('사용법: node text_image.js <결과물 폴더> --selector "h1" [--out img/title.png] [--width 1440]');
    process.exit(1);
  }
  const rootDir = path.resolve(folder);
  const entry = path.resolve(rootDir, readBrief(rootDir).source);
  const server = await serveStatic(path.dirname(entry), 0, "/");
  const browser = await openBrowser();
  try {
    const page = await browser.newPage({ width, height: 900, mobile: width < 768 });
    await page.goto(`http://localhost:${server.address().port}/${encodeURIComponent(path.basename(entry))}`);
    await page.wait(1000);
    const spot = await page.evaluate(isolate, selector);
    if (!spot) throw new Error(`원본에서 "${selector}" 를 찾지 못했습니다`);
    if (!spot.text) throw new Error(`"${selector}" 에 글자가 없습니다`);
    await page.call("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
    const { x, y, width: w, height: h } = spot;
    const { data } = await page.call("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x, y, width: w, height: h, scale: SCALE } });
    const target = path.join(rootDir, out);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, Buffer.from(data, "base64"));
    console.log(`✓ ${out} (${Math.round(w * SCALE)}×${Math.round(h * SCALE)})\n본문에 넣을 코드:\n<${spot.tag}><img src="${out}" alt="${escapeAttr(spot.text)}" width="${Math.round(w)}" height="${Math.round(h)}" style="max-width:100%;height:auto"></${spot.tag}>`);
  } finally {
    await browser.close();
    server.close();
    server.closeAllConnections?.();
  }
}

main().catch((e) => {
  console.error(`✕ ${e.message}`);
  process.exit(1);
});
