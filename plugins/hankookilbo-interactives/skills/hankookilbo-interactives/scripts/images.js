#!/usr/bin/env node
/**
 * images.js — 공유 이미지 두 장을 만들고, 큰 사진을 줄인다 (이 컴퓨터의 Chrome·Edge 사용, 추가 설치 없음)
 *
 *   node images.js share <프로젝트 폴더>                      본문에서 가장 먼저 나오는 이미지로 만든다. 이미지가 없으면 첫 화면을 찍는다
 *   node images.js share <프로젝트 폴더> --from img/a.jpg     고른 이미지로 만든다
 *                                        [--position "50% 20%"]  잘리는 기준점 (기본 가운데). 얼굴이 잘릴 때 쓴다
 *   node images.js shrink <프로젝트 폴더> [--force]           전체 10MB 를 넘거나 2MB 넘는 사진이 있으면 줄인다. 원본은 .hk-originals/ 에 남긴다
 */

const fs = require("fs");
const path = require("path");
const { openBrowser } = require("./browser.js");
const { useServer } = require("./serve.js");
const { listFiles, SHARE_IMAGES } = require("./page_info.js");
const { readText } = require("./html.js");

const MB = 1024 * 1024;
const TARGET_TOTAL_BYTES = 10 * MB; // 권장 용량
const LARGE_IMAGE_BYTES = 2 * MB; // 업로드 화면이 경고하는 크기
const SMALL_ENOUGH_BYTES = 300 * 1024; // 이보다 작은 사진은 건드리지 않는다
const PASSES = [{ maxWidth: 1920, quality: 0.8 }, { maxWidth: 1440, quality: 0.72 }]; // 첫 번째로 부족하면 두 번째까지
const MIN_BODY_IMAGE_PX = 200; // 이보다 작으면 아이콘으로 본다
const IMAGE_MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".avif": "image/avif", ".gif": "image/gif", ".svg": "image/svg+xml" };

/** 페이지 안에서 실행: 문서에 나오는 순서로 첫 번째 본문 이미지. 로고·아이콘·공통 부분은 건너뛴다 */
async function pickFirstImage(minPx) {
  const NOT_BODY = "interactive-header, interactive-recommend, .byline, .full-loader, nav, footer, .leaflet-container, .mapboxgl-map, .maplibregl-map"; // 지도 조각 그림은 본문 이미지가 아니다
  const NOT_PHOTO = /(^|[\W_])(logo|icon|ico|favicon|sprite|badge|btn|button|arrow|spinner|loader)s?([\W_\d]|$)/i;
  const urlOf = (value) => /url\(["']?(.*?)["']?\)/.exec(value || "")?.[1];
  for (const el of document.body.querySelectorAll("*")) {
    if (el.closest(NOT_BODY)) continue;
    const label = `${el.id} ${typeof el.className === "string" ? el.className : ""}`;
    const found = [
      el.tagName === "IMG" ? el.currentSrc || el.src : null,
      el.tagName === "VIDEO" ? el.poster : null,
      el.tagName === "image" ? el.href?.baseVal : null,
      ...[null, "::before", "::after"].map((pseudo) => urlOf(getComputedStyle(el, pseudo).backgroundImage)),
    ].filter(Boolean);
    for (const raw of found) {
      const url = new URL(raw, document.baseURI).href;
      const name = url.startsWith("data:") ? "" : decodeURIComponent(url.split(/[?#]/)[0].split("/").pop());
      if (NOT_PHOTO.test(name) || NOT_PHOTO.test(label)) continue;
      const image = new Image();
      image.src = url;
      if (!(await image.decode().then(() => true, () => false))) continue;
      const isSvg = /\.svg$/i.test(name) || url.startsWith("data:image/svg");
      const rect = el.getBoundingClientRect();
      const [width, height] = isSvg ? [rect.width, rect.height] : [image.naturalWidth, image.naturalHeight];
      if (Math.min(width, height) >= minPx) return { url, width: Math.round(width), height: Math.round(height), alt: el.alt ?? "" };
    }
  }
  return null;
}

/** 이미 열려 있는 페이지에서 첫 본문 이미지를 찾는다 (없으면 null) */
const findFirstImage = (page) => page.evaluate(pickFirstImage, MIN_BODY_IMAGE_PX);

async function toDataUrl(from) {
  if (/^data:/i.test(from)) return from;
  if (/^https?:/i.test(from)) {
    const response = await fetch(from);
    if (!response.ok) throw new Error(`이미지를 받을 수 없습니다 (${response.status}): ${from}`);
    return `data:${response.headers.get("content-type") || "image/jpeg"};base64,${Buffer.from(await response.arrayBuffer()).toString("base64")}`;
  }
  const mime = IMAGE_MIME[path.extname(from).toLowerCase()];
  if (!mime) throw new Error(`이미지 파일이 아닙니다: ${from}`);
  return `data:${mime};base64,${fs.readFileSync(from).toString("base64")}`;
}

/** 비율을 지킨 채 규격에 꽉 채워 자른다. 늘이거나 찌그러뜨리지 않는다 */
async function shareFromImage(browser, rootDir, from, position) {
  const dataUrl = await toDataUrl(from);
  let natural;
  for (const { file, width, height } of SHARE_IMAGES) {
    const page = await browser.newPage({ width, height });
    natural = await page.evaluate(
      async (src, position) => {
        document.body.style.cssText = "margin:0;background:#fff";
        const image = Object.assign(new Image(), { src });
        image.style.cssText = "display:block;width:100vw;height:100vh;object-fit:cover";
        image.style.objectPosition = position;
        await image.decode();
        document.body.append(image);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return { width: image.naturalWidth, height: image.naturalHeight };
      },
      dataUrl,
      position,
    );
    await page.screenshot(path.join(rootDir, file), { format: "jpeg", quality: 85 });
    await page.close();
  }
  return natural;
}

async function shareFromScreen(browser, rootDir, url) {
  for (const { file, width, height } of SHARE_IMAGES) {
    const page = await browser.newPage({ width, height });
    await page.goto(url);
    await page.wait(2500); // 첫 화면 애니메이션이 자리 잡을 시간
    await page.evaluate(() => {
      document.body.classList.remove("loading");
      const style = document.createElement("style");
      style.textContent = "interactive-header,interactive-recommend,.full-loader{display:none!important}:root{--gnb-h:0px!important}";
      document.head.append(style);
    });
    await page.wait(300);
    await page.screenshot(path.join(rootDir, file), { format: "jpeg", quality: 85 });
    await page.close();
  }
}

async function makeShareImages(rootDir, { from, position = "50% 50%" }) {
  if (!/^[\w\s.%-]+$/.test(position)) throw new Error(`--position 값이 올바르지 않습니다: ${position}`);
  const browser = await openBrowser();
  let server = null;
  try {
    let source = from && !/^(https?|data):/i.test(from) ? [path.resolve(rootDir, from), path.resolve(from)].find((f) => fs.existsSync(f)) : from;
    if (from && !source) throw new Error(`이미지를 찾을 수 없습니다: ${from}`);
    let label = from;
    if (!source) {
      server = await useServer(rootDir);
      const page = await browser.newPage({ width: 1440, height: 900 });
      await page.goto(server.url);
      await page.wait(1000);
      const first = await findFirstImage(page);
      await page.close();
      if (!first) {
        await shareFromScreen(browser, rootDir, server.url);
        console.log("본문에 쓸 이미지가 없어 첫 화면을 찍어 만들었습니다.");
      }
      source = first?.url;
      label = !first ? "" : first.url.startsWith("data:") ? "페이지 안에 박힌 이미지" : decodeURIComponent(first.url.startsWith(server.url) ? first.url.slice(server.url.length) : first.url);
      label = `본문 첫 번째 이미지 ${label}`;
    }
    const natural = source && (await shareFromImage(browser, rootDir, source, position));
    if (natural) console.log(`${label} (${natural.width}×${natural.height}) 로 만들었습니다.`);
    const small = SHARE_IMAGES.filter((s) => natural && (natural.width < s.width || natural.height < s.height));
    if (small.length) console.log(`! 원본이 ${small.map((s) => `${s.width}×${s.height}`).join(", ")} 보다 작아 흐려 보일 수 있습니다.`);
  } finally {
    await browser.close();
    server?.close();
  }
  for (const { file, width, height } of SHARE_IMAGES) console.log(`✓ ${file} ${width}×${height}`);
}

/** 페이지 안에서 실행: 폭을 줄이고 다시 저장한다. 투명한 곳이 없는 PNG 는 JPG 로 바꾼다 */
async function recompress(src, mime, maxWidth, quality, allowJpeg) {
  const image = Object.assign(new Image(), { src });
  await image.decode();
  const scale = Math.min(1, maxWidth / image.naturalWidth);
  const [width, height] = [Math.round(image.naturalWidth * scale), Math.round(image.naturalHeight * scale)];
  if (Math.max(width, height) > 16000) return null;
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, width, height);
  let type = mime;
  if (mime === "image/png" && allowJpeg) {
    const { data } = ctx.getImageData(0, 0, width, height);
    let opaque = true;
    for (let i = 3; i < data.length && opaque; i += 4) opaque = data[i] === 255;
    if (opaque) type = "image/jpeg";
  }
  return { type, width, height, base64: canvas.toDataURL(type, quality).split(",")[1] };
}

/** 글 속에서 이 파일 이름을 쓰는 자리만 찾는다. "1.png" 를 찾을 때 "11.png" 나 "아주 1.png" 가 걸리지 않게 앞 글자를 본다 */
const namePattern = (base) => {
  const forms = [...new Set([base, encodeURIComponent(base), encodeURI(base)])].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`(?<=["'\`(/=,]\\s*)(?:${forms.join("|")})`, "g");
};

const isAnimated = (bytes) => bytes.subarray(0, 4096).includes("ANIM") || bytes.subarray(0, 4096).includes("acTL"); // 움직이는 WebP·PNG 는 한 장이 되어 버린다

async function shrinkImages(rootDir, { force = false }) {
  const total = () => listFiles(rootDir).reduce((sum, f) => sum + f.size, 0);
  const photos = () => listFiles(rootDir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f.name) && !SHARE_IMAGES.some((s) => s.file === f.name));
  const before = total();
  const isNeeded = () => total() > TARGET_TOTAL_BYTES || photos().some((f) => f.size > LARGE_IMAGE_BYTES);
  if (!force && !isNeeded()) return console.log(`줄일 필요가 없습니다 (전체 ${(before / MB).toFixed(1)}MB).`);

  const texts = listFiles(rootDir).filter((f) => /\.(html?|css|m?js|json)$/i.test(f.name) && f.size < 10 * MB);
  const browser = await openBrowser();
  try {
    const page = await browser.newPage({ width: 800, height: 600 });
    for (const { maxWidth, quality } of PASSES) {
      for (const photo of photos()) {
        if (photo.size <= SMALL_ENOUGH_BYTES) continue;
        const bytes = fs.readFileSync(photo.file);
        const ext = path.extname(photo.name).toLowerCase();
        if (ext !== ".jpg" && ext !== ".jpeg" && isAnimated(bytes)) continue;
        // 이름을 .jpg 로 바꾸려면 그 이름을 쓰는 글자를 모두 찾을 수 있어야 한다. 스크립트가 이름을 조합하면 PNG 로 둔다
        const base = path.basename(photo.name);
        const jpgFile = photo.file.replace(/\.png$/i, ".jpg");
        const users = texts.filter((t) => namePattern(base).test(readText(t.file)));
        const isOnlyOne = photos().filter((p) => path.basename(p.name) === base).length === 1;
        const allowJpeg = ext === ".png" && users.length > 0 && isOnlyOne && !fs.existsSync(jpgFile);
        const result = await page.evaluate(recompress, `data:${IMAGE_MIME[ext]};base64,${bytes.toString("base64")}`, IMAGE_MIME[ext], maxWidth, quality, allowJpeg).catch(() => null);
        const output = result && Buffer.from(result.base64, "base64");
        if (!output || output.length > photo.size * 0.9) continue;
        const backup = path.join(rootDir, ".hk-originals", photo.name);
        if (!fs.existsSync(backup)) {
          fs.mkdirSync(path.dirname(backup), { recursive: true });
          fs.copyFileSync(photo.file, backup);
        }
        const isRenamed = ext === ".png" && result.type === "image/jpeg";
        fs.writeFileSync(isRenamed ? jpgFile : photo.file, output);
        if (isRenamed) {
          fs.rmSync(photo.file);
          for (const { file } of users) {
            fs.writeFileSync(file, readText(file).replace(namePattern(base), (n) => n.replace(/\.png$/i, ".jpg")));
          }
        }
        console.log(`✓ ${photo.name}${isRenamed ? " → .jpg" : ""}: ${(photo.size / MB).toFixed(1)}MB → ${(output.length / MB).toFixed(2)}MB (${result.width}×${result.height})`);
      }
      if (!isNeeded()) break;
    }
  } finally {
    await browser.close();
  }
  console.log(`전체 ${(before / MB).toFixed(1)}MB → ${(total() / MB).toFixed(1)}MB. 줄이기 전 사진은 .hk-originals/ 에 있습니다 (zip 에는 들어가지 않습니다).`);
  const big = listFiles(rootDir).filter((f) => f.size > LARGE_IMAGE_BYTES);
  if (big.length) console.log(`! 아직 큰 파일: ${big.map((f) => `${f.name} ${(f.size / MB).toFixed(1)}MB`).join(", ")}`);
}

async function main() {
  const [command, rootDir, ...rest] = process.argv.slice(2);
  const option = (name) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
  if (!["share", "shrink"].includes(command) || !rootDir || !fs.existsSync(path.join(rootDir, "index.html"))) {
    console.error('사용법: node images.js share <프로젝트 폴더> [--from <이미지>] [--position "50% 20%"]\n       node images.js shrink <프로젝트 폴더> [--force]');
    process.exit(1);
  }
  if (command === "share") await makeShareImages(rootDir, { from: option("--from"), position: option("--position") });
  else await shrinkImages(rootDir, { force: rest.includes("--force") });
}

module.exports = { findFirstImage, namePattern };
if (require.main === module)
  main().catch((e) => {
    console.error(`✕ ${e.message}`);
    process.exit(1);
  });
