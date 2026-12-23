#!/usr/bin/env node
/**
 * prepare.js — 원본으로 결과물 폴더를 만들고, 제목·주소·바이라인 같은 값을 채운다. 원본은 고치지 않는다
 *
 *   node prepare.js <결과물 폴더>                   brief.json 을 읽어 만든다. 이미 만든 폴더면 값만 다시 채운다
 *   node prepare.js <결과물 폴더> --slug new-name   주소(폴더 이름)를 바꾼다
 *   node prepare.js <결과물 폴더> --again           원본에서 처음부터 다시 옮긴다. 지금 것은 결과물 폴더 안 .hk-before-<시각>/ 에 남긴다
 *
 * brief.json (결과물 폴더 안. 올리지 않는다):
 *   {
 *     "source": "../index.html",            원본 시작 파일 (결과물 폴더 기준)
 *     "mode": "move",                       move = 공식 템플릿에 옮겨 심기, keep = 원본에 공통 부분만 덧붙이기
 *     "modeReason": "…",                    그 방식을 고른 이유
 *     "title": "…", "description": "…",
 *     "date": "2026. 12. 28",               모르면 비운다. 페이지에는 오늘 날짜가, 게재 요청문에는 (확인 필요)가 적힌다
 *     "byline": [["취재", "홍길동 기자"], ["사진", "김하나 기자"]],
 *     "newsId": "",                         받았을 때만 (A + 숫자 19자리)
 *     "credits": "bottom",                  bottom | end
 *     "stage": false,                       keep 전용. 한 화면 페이지인데 마지막 화면을 알 수 없을 때 true
 *     "colors": { "bg": "#fff4e0", "text": "#14213d" }
 *   }
 */

const fs = require("fs");
const path = require("path");
const { scanTags, applyEdits, setAttr, findByline, decode, escapeText, escapeAttr, readText, readBrief, listFiles, TEMPLATE, KEEP_PARTS, PLACEHOLDER_KEY } = require("./shared.js");
const {
  TEXT_FILE, FONT_FILE, NOT_PAGE_FILE, LIBRARY_FILE, FOREIGN_SCRIPT, listSource, makeResolver, fixRef, fixRefs, fixImports, findComposedPaths, matchesComposed, fixBuildBase,
  fixFonts, mapFontFamily, PRETENDARD_CSS, NAMES_PRETENDARD, makeVarRenamer, moveCss, moveJs, definesDollar, RESTORE_CSS, HK_FONT, PAGE_BRIDGE, isMinified, isTemplatePage } = require("./source.js");

const SITE = "https://www.hankookilbo.com/interactive";
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const EMBEDDED_MIN_LENGTH = 20000; // 이보다 긴 data: 이미지는 파일로 뺀다
const DOWNLOAD_TIMEOUT_MS = 15000;
const DOWNLOAD_MAX_BYTES = 30 * 1024 * 1024;
const IMAGE_EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/svg+xml": "svg", "image/avif": "avif" };
const DATA_FILE = /\.(txt|csv|tsv)$/i; // 사람이 읽는 자료라 비공개 내용이 섞이기 쉽다
const MAYBE_USED = /\.(jpe?g|png|webp|gif|svg|avif|mp4|webm|mov|mp3|m4a|wav|ogg|json|geojson|topojson|csv|tsv|wasm|glb|gltf|vtt|srt)$/i; // 빠지면 페이지에 구멍이 나는 파일
const TEXT_ATTR = /^(alt|title|placeholder|label|content|aria-.*)$/i; // 글이 들어가는 속성. "명단.csv" 라고 적혀 있어도 파일 주소가 아니다
const DOCUMENT_FILE = /\.(pdf|docx?|hwpx?|pptx?|xlsx?|zip)$/i; // 링크로 걸어 둔 첨부 파일
const FONT_ATTRS = ["font-family", "face"]; // SVG 와 옛 <font>. 여기에는 CSS 변수를 쓸 수 없다
const EXECUTABLE = /^(|module|text\/javascript|application\/javascript)$/i;
const blockContent = (html, id) => new RegExp(`<(style|script) id="${id}">[\\s\\S]*?</\\1>`).exec(html)[0];

const fail = (message) => {
  console.error(`✕ ${message}`);
  process.exit(1);
};

// ─── 원본에서 읽어 온 것 다듬기 ───

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  const ext = IMAGE_EXT[(response.headers.get("content-type") ?? "").split(";")[0].trim()];
  if (!response.ok || !ext) return null;
  const bytes = Buffer.from(await response.arrayBuffer());
  return bytes.length <= DOWNLOAD_MAX_BYTES ? { ext, bytes } : null;
}

/** 원본 → 결과물 폴더로 파일을 옮기면서 글을 다듬는 도구 */
function makeCarrier({ entry, outDir, mode, log }) {
  const root = path.dirname(entry);
  const files = listSource(root);
  const resolve = makeResolver(root);
  const queue = [];
  const taken = new Set();
  const use = (found) => {
    if (taken.has(found.name) || found.file === entry || NOT_PAGE_FILE.test(path.basename(found.name))) return;
    taken.add(found.name);
    queue.push(found);
  };
  const codeTexts = files.filter((f) => /\.(html?|css|m?js)$/i.test(f.name) && !LIBRARY_FILE.test(f.name)).map((f) => readText(f.file));
  const { clashes, rename } = makeVarRenamer(codeTexts);
  if (clashes.length) log.push(`공통 부분과 이름이 겹치는 CSS 변수를 --page-… 로 바꿨습니다: ${clashes.map((n) => `--${n}`).join(", ")}`);
  const hasOwnDollar = codeTexts.some(definesDollar);
  const keepPretendard =
    files.some((f) => /\.(m?js|json)$/i.test(f.name) && !NOT_PAGE_FILE.test(path.basename(f.name)) && !LIBRARY_FILE.test(f.name) && NAMES_PRETENDARD.test(readText(f.file))) ||
    scanTags(readText(entry)).tags.some((tag) => tag.name === "script" && NAMES_PRETENDARD.test(tag.content ?? ""));
  const isBaseFontUrl = (url) => !keepPretendard && PRETENDARD_CSS.test(url);
  const lostFonts = new Set();
  const written = []; // 옮긴 코드. 이름을 조합해 부르는 파일을 여기서 찾는다
  const composed = [];
  const named = new Set(); // 코드에 이름이 그대로 적힌 자료 파일 — ["seoul.csv"].map((f) => fetch("data/" + f))
  const guessed = []; // 이름을 조합해 부른다고 보고 옮긴 파일
  const write = (name, data) => {
    const target = path.join(outDir, name.normalize("NFC"));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  };
  let imageCount = 0;
  let hasFixedBase = false;
  const extract = (text, prefix = "") =>
    text.replace(/data:(image\/[\w+.-]+);base64,([A-Za-z0-9+/=]+)/g, (all, mime, data) => {
      if (all.length < EMBEDDED_MIN_LENGTH || !IMAGE_EXT[mime]) return all;
      const name = `img/embedded-${++imageCount}.${IMAGE_EXT[mime]}`;
      write(name, Buffer.from(data, "base64"));
      log.push(`페이지 안에 박힌 이미지를 ${name} 으로 뺐습니다`);
      return prefix + name;
    });
  const tidyCss = (css, fromDir = "") => {
    const fonts = fixFonts(css, { resolve, fromDir, keepPretendard, onMissing: (family) => lostFonts.add(family) });
    return extract(fixRefs(mode === "move" ? moveCss(fonts) : fonts, { resolve, fromDir, onUse: use }), fromDir ? "../".repeat(fromDir.split("/").length) : "");
  };
  const tidyJs = (js, { fromDir = "", name = "" } = {}) => {
    const based = mode === "keep" ? fixBuildBase(js, fromDir) : js;
    if (based !== js && !hasFixedBase) log.push('빌드할 때 정한 기준 주소 "/" 를 올린 자리에 맞게 바꿨습니다');
    hasFixedBase ||= based !== js;
    const fixed = fixRefs(fixImports(based, { resolve, fromDir, onUse: use }), { resolve, onUse: use });
    written.push(fixed);
    return mode === "keep" || LIBRARY_FILE.test(name) || isMinified(js) ? fixed : moveJs(fixed, { hasOwnDollar });
  };
  /** 실행되지 않는 <script> — importmap, JSON 자료, 화면 조각 */
  const tidyData = (tag) => {
    if (/importmap/i.test(tag.attrs.type)) return tag.content.replace(/(["'])(\.{0,2}\/[^"'\n]+)\1/g, (_, quote, ref) => quote + fixRef(ref, { resolve, onUse: use, isModule: true }) + quote);
    return /html|template/i.test(tag.attrs.type) ? tidyHtml(tag.content) : fixRefs(tag.content, { resolve, onUse: use });
  };
  /** 태그 안의 글꼴·이벤트·파일 주소를 고친다 */
  const tidyTag = (tag) => {
    let { source } = tag;
    const attrs = { ...tag.attrs };
    const set = (name, raw) => {
      if (raw === attrs[name]) return;
      attrs[name] = raw;
      source = setAttr(source, name, raw);
    };
    const change = (name, fixed) => {
      if (fixed !== decode(tag.attrs[name])) set(name, escapeAttr(fixed));
    };
    if (tag.attrs.style) change("style", fixFonts(decode(tag.attrs.style)));
    for (const name of FONT_ATTRS) if (tag.attrs[name]) change(name, mapFontFamily(decode(tag.attrs[name])));
    if (mode === "move") for (const name of Object.keys(tag.attrs)) if (/^on[a-z]+$/.test(name) && tag.attrs[name]) change(name, moveJs(decode(tag.attrs[name]), { hasOwnDollar }));
    const linked = tag.name === "a" && DOCUMENT_FILE.test((tag.attrs.href ?? "").split(/[?#]/)[0]) ? resolve(decode(tag.attrs.href)) : null;
    if (linked) {
      change("href", fixRef(decode(tag.attrs.href), { resolve }));
      if (!taken.has(linked.name)) log.push(`링크로 걸린 첨부 파일을 함께 옮겼습니다: ${linked.name}`);
      taken.add(linked.name);
      write(linked.name, fs.readFileSync(linked.file));
    }
    for (const [name, raw] of Object.entries(attrs)) {
      if (!raw || TEXT_ATTR.test(name)) continue;
      const fixed = fixRefs(` ${name}="${raw}"`, { resolve, onUse: use }).slice(name.length + 3, -1);
      if (fixed !== raw) set(name, fixed.replace(/"/g, "&quot;"));
    }
    return source;
  };
  function tidyHtml(html) {
    const edits = scanTags(html).tags.map((tag) => ({ start: tag.start, end: tag.end, text: tidyTag(tag) })).filter((e) => e.text !== html.slice(e.start, e.end));
    return extract(applyEdits(html, edits)); // 태그 밖의 글은 건드리지 않는다
  }
  /** 외부 주소의 <img> 를 받아 img/ 에 둔다. 받지 못하면 그대로 두고 알린다 */
  async function localizeImages(html) {
    const isRemote = (tag) => tag.name === "img" && /^(https?:)?\/\//i.test(tag.attrs.src ?? "");
    const names = new Map();
    for (const raw of new Set(scanTags(html).tags.filter(isRemote).map((t) => t.attrs.src))) {
      const url = raw.replace(/&amp;/g, "&").replace(/^\/\//, "https://");
      const got = await download(url).catch(() => null);
      if (!got) {
        log.push(`! 바깥 사진을 받지 못했습니다: ${url}`);
        continue;
      }
      const name = `img/remote-${++imageCount}.${got.ext}`;
      write(name, got.bytes);
      names.set(raw, name);
      log.push(`바깥 사진을 받아 ${name} 으로 넣었습니다 (${url})`);
    }
    return applyEdits(html, scanTags(html).tags.filter((t) => isRemote(t) && names.has(t.attrs.src)).map((t) => ({ start: t.start, end: t.end, text: setAttr(t.source, "src", names.get(t.attrs.src)) })));
  }
  /** 이름을 조합해 부르는 파일(`img/${i}.jpg`)과, 빌드된 페이지에서 쓰는 스크립트 옆의 나머지 조각을 더한다 */
  function useComposed() {
    for (const code of written.splice(0)) {
      composed.push(...findComposedPaths(code));
      for (const [, name] of code.matchAll(/["'`]([^"'`\\/\n<>]+\.(?:csv|tsv|txt))["'`]/gi)) named.add(name.normalize("NFC").toLowerCase());
    }
    const scriptDirs = new Set(mode === "keep" ? [...taken].filter((n) => /\.m?js$/i.test(n) && n.includes("/")).map(path.posix.dirname) : []);
    for (const file of files) {
      if (taken.has(file.name)) continue;
      const name = file.name.normalize("NFC").toLowerCase();
      const isChunk = /\.(m?js|css|wasm)$/i.test(name) && scriptDirs.has(path.posix.dirname(file.name));
      if (isChunk || (!/\.html?$/i.test(name) && composed.some((c) => matchesComposed(name, c) || (c.endsWith("*") && named.has(path.posix.basename(name)) && matchesComposed(name, `${c}${path.posix.extname(name)}`))))) use(file);
      if (taken.has(file.name) && !/\.(m?js|css|wasm)$/i.test(name)) guessed.push(file.name);
    }
  }
  /** 쓰는 파일을 끝까지 따라가며 옮긴다 (css 안의 배경 사진, js 안의 데이터 …) */
  function flush() {
    do {
      for (let found; (found = queue.shift()); ) {
        const dir = path.posix.dirname(found.name);
        const fromDir = dir === "." ? "" : dir;
        if (/\.css$/i.test(found.name)) write(found.name, tidyCss(rename(readText(found.file)), fromDir));
        else if (/\.m?js$/i.test(found.name)) write(found.name, tidyJs(rename(readText(found.file)), { fromDir, name: found.name }));
        else if (/\.(json|geojson)$/i.test(found.name)) write(found.name, fixRefs(readText(found.file), { resolve, onUse: use })); // 자료에 적힌 사진 주소
        else write(found.name, fs.readFileSync(found.file));
      }
      useComposed();
    } while (queue.length);
    if (lostFonts.size) log.push(`! 원본 폴더에 파일이 없는 글꼴입니다. 원본에서도 그 글자는 다른 글꼴로 보입니다. 5단계에서 알리세요: ${[...lostFonts].join(", ")}`);
    if (guessed.length) log.push(`! 스크립트가 이름을 조합해 부르는 폴더라 함께 옮겼습니다. 페이지에 나오지 않는 사진·자료가 섞였으면 결과물에서 지우세요: ${guessed.join(", ")}`);
    const data = [...taken].filter((name) => DATA_FILE.test(name));
    if (data.length) log.push(`! 올리면 누구나 볼 수 있는 자료 파일입니다. 연락처 같은 비공개 내용이 없는지 열어 보세요: ${data.join(", ")}`);
  }
  return { isBaseFontUrl, rename, tidyCss, tidyJs, tidyData, tidyHtml, localizeImages, flush, taken, files };
}

/** 여는 태그와 그 짝까지 통째로 (script·style·title 은 내용 포함) */
const whole = (tag) => ({ start: tag.start, end: tag.elementEnd ?? tag.end, text: "" });
const TRACKER_CALL = /\bgtag\s*\(|Kakao\.init\s*\(|GoogleAnalyticsObject|fbq\s*\(|googletagmanager\.com|clarity\.ms|hotjar\.com|\bwcs_do\b/;
/** 통계 설치 코드에 나오는 문장들. 이것을 다 지우고도 글자가 남으면 페이지의 코드가 섞인 것이다 */
const TRACKER_CODE = [
  /\/\*[\s\S]*?\*\/|(?<!:)\/\/[^\n]*/g,
  // 설치 코드는 한 글자 이름을 5개 넘게 받는다. 넓게 잡으면 앞에 있는 페이지의 (function(){…})() 까지 지워진다
  /[(!]\s*function\s*\(\s*(?:\w\s*,\s*){4,}\w\s*\)\s*\{[\s\S]{0,900}?\}\s*\)?\s*\([^()]*(?:googletagmanager|google-analytics|connect\.facebook|dataLayer|["']clarity["']|hotjar)[^()]*\)/g,
  /\bfunction\s+gtag\s*\(\s*\)\s*\{[^}]*\}/g,
  /\b(?:window\.)?dataLayer\s*=\s*(?:window\.)?(?:dataLayer\s*\|\|\s*)?\[\]/g,
  /\bif\s*\([^;{}]*\bKakao\b[^;{}]*?\)(?=\s*\{?\s*(?:window\.)?Kakao)/g,
  /\bif\s*\(\s*!?\s*(?:window\.)?wcs(?:_add)?\s*\)|\b(?:var\s+)?wcs_add\s*(?:\[[^\]]*\]\s*)?=\s*(?:\{\s*\}|["'][^"'\n]*["'])/g, // 네이버
  /\b(?:window\.)?(?:gtag|fbq|ga|dataLayer\.push|Kakao\.init|wcs_do)\s*\((?:[^()]|\([^()]*\))*\)/g,
];
const isOnlyTracker = (code) => TRACKER_CALL.test(code) && !/[\p{L}\d]/u.test(TRACKER_CODE.reduce((rest, re) => rest.replace(re, ""), code));
/** 스크립트를 끈 브라우저용 통계 조각 — <noscript><iframe src="…ns.html"> */
const dropTrackerNoscript = (html) => html.replace(/<noscript\b[^>]*>(?:(?!<\/noscript)[\s\S])*<\/noscript\s*>/gi, (all) => (/googletagmanager\.com|google-analytics\.com|facebook\.com\/tr\b|clarity\.ms|hotjar\.com|wcs\.naver\./i.test(all) ? "" : all));
/** 다른 곳의 통계·공유 스크립트인가. 페이지의 코드나 자료가 섞여 있으면 남기고 할 일로 알린다 */
const isForeign = (tag) => (tag.attrs.src ? FOREIGN_SCRIPT.test(tag.attrs.src) : isOnlyTracker(tag.content ?? ""));
/** 스타일 링크. 미리 받아 두었다가 onload 에서 rel 을 stylesheet 로 바꾸는 것도 있다 */
const isStylesheet = ({ name, attrs }) => name === "link" && (/stylesheet/i.test(attrs.rel ?? "") || (/^style$/i.test(attrs.as ?? "") && /stylesheet/i.test(attrs.onload ?? "")));
/** 글꼴 파일을 미리 받는 링크. 없어도 글꼴은 나오고, 안 쓰는 파일이 딸려 올라가지 않게 뺀다 */
const isFontPreload = ({ attrs }) => /preload|prefetch/i.test(attrs.rel ?? "") && (/^font$/i.test(attrs.as ?? "") || FONT_FILE.test((attrs.href ?? "").split(/[?#]/)[0]));
const isDroppedLink = (tag, { isBaseFontUrl }) => tag.name === "link" && (isFontPreload(tag) || /icon|preconnect|dns-prefetch|canonical|manifest/i.test(tag.attrs.rel ?? "") || isBaseFontUrl(tag.attrs.href ?? ""));
const isDroppedMeta = (tag) => tag.name === "meta" && (tag.attrs.charset !== undefined || /^(description|keywords|author|generator|theme-color|viewport|title)$|^(og|twitter|fb|article|hk|kakao)[:_]/i.test(tag.attrs.name ?? tag.attrs.property ?? "") || /content-type/i.test(tag.attrs["http-equiv"] ?? ""));

function bodyRange(html, { tags, closes }) {
  const open = tags.find((t) => t.name === "body");
  const headClose = closes.find((t) => t.name === "head");
  const close = closes.filter((t) => t.name === "body").pop() ?? closes.filter((t) => t.name === "html").pop();
  return { open, start: open?.end ?? headClose?.end ?? 0, end: close?.start ?? html.length };
}

const attrText = (attrs) => Object.entries(attrs).map(([k, v]) => (v === "" ? ` ${k}` : ` ${k}="${escapeAttr(decode(v))}"`)).join("");
const noteDropped = (tag, log) => {
  if (PRETENDARD_CSS.test(tag.attrs.href ?? "")) log.push(`Pretendard 는 한국일보 기본 글꼴로 이었습니다. 뺀 링크: ${tag.attrs.href}`);
  if (tag.name === "script") log.push(`다른 통계·공유 스크립트를 뺐습니다: ${tag.attrs.src ?? tag.content.trim().replace(/\s+/g, " ").slice(0, 60)}`);
};
const noteViewport = (tags, log) => {
  if (!tags.some((t) => t.name === "meta" && t.attrs.name === "viewport")) log.push("원본에 휴대폰 화면 설정(viewport)이 없습니다. 휴대폰에서 원본은 PC 화면을 줄인 모습으로, 결과물은 휴대폰 폭에 맞춰 보입니다 (다른 것이 정상)");
};

/** href="#" (맨 위로)는 창을 올리는 주소라 .body-wrapper 에서는 움직이지 않는다. 본문 상자의 이름으로 잇는다 */
function linkToTop(body, bodyId, scripts, log) {
  if (!/\shref\s*=\s*["']#(top)?["']/i.test(body)) return { body, id: bodyId };
  if (scripts.some((s) => /\[href[\^*$]?=\\?["']?#\\?["']?\]|===?\s*["']#["']/.test(s.code))) {
    log.push('! 스크립트가 href="#" 을 골라 쓰고 있어 그대로 두었습니다. "맨 위로" 링크가 움직이는지 확인하세요');
    return { body, id: bodyId };
  }
  const hasTop = /\sid\s*=\s*["']top["']/i.test(body);
  const id = bodyId || (hasTop ? "page-top" : "top");
  return { body: body.replace(hasTop ? /(\shref\s*=\s*)["']#["']/gi : /(\shref\s*=\s*)["']#(?:top)?["']/gi, `$1"#${id}"`), id };
}

const LEADING_RULE = /^(?:\s|\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/)*(?:@charset\s[^;{}]*;|(@layer\s[^;{}]*;)|(@import\s*(?:url\(\s*(?:"[^"]*"|'[^']*'|[^)]*)\s*\)|"[^"]*"|'[^']*'))((?:\s*(?:layer\b(?:\([^)]*\))?|supports\((?:[^()]|\([^()]*\))*\)))*)([^;{}]*)(?:;|$))/i;
/** 화면 조건 둘을 함께 건다. 종류(print, screen)는 앞에, (min-width:…) 는 뒤에 와야 한다 */
const joinMedia = (a, b) => (!a || !b ? a || b : b.startsWith("(") ? `${a} and ${b}` : a.startsWith("(") ? `${b} and ${a}` : b);
/** <style> 맨 앞의 @import 를 떼어 낸다. 여러 <style> 을 하나로 합치면 맨 앞이 아니게 되어 브라우저가 무시하기 때문이다. media 는 그 <style> 의 조건 */
function splitImports(css, media) {
  const imports = [];
  const layers = []; // @import 앞의 층 순서는 함께 옮기고, 뒤에 @import 가 없으면 제자리에 둔다
  let rest = css;
  for (let found; (found = LEADING_RULE.exec(rest)); ) {
    const [all, layer, load, scope = "", query = ""] = found;
    rest = rest.slice(all.length);
    if (layer) layers.push(layer);
    if (load) imports.push(...layers.splice(0), `${[load, scope.trim(), joinMedia(media, query.trim())].filter(Boolean).join(" ")};`);
    if (!layers.length) css = rest;
  }
  return { imports, css: css.trim() };
}

/** 옮겨 심기: 공식 템플릿을 복사하고 본문·스타일·스크립트를 정해진 자리에 넣는다 */
async function buildMoved(source, carrier, brief, log) {
  let page = readText(TEMPLATE);
  const scan = scanTags(source);
  const { open, start, end } = bodyRange(source, scan);
  const links = [];
  const styles = [];
  const imports = [];
  const scripts = [];
  const cuts = [];
  noteViewport(scan.tags, log);
  for (const tag of scan.tags) {
    if (tag.name === "title" && isInsideSvg(source, tag)) continue; // 지도·차트의 말풍선
    const inBody = tag.start >= start && tag.start < end;
    if (tag.name === "style") {
      const media = /^\s*all\s*$/i.test(tag.attrs.media ?? "") ? "" : (tag.attrs.media ?? "").trim();
      const own = splitImports(carrier.tidyCss(tag.content.replace(/^\s*<!--|-->\s*$/g, "")), media); // 옛 페이지는 스타일을 <!-- --> 로 감싼다
      imports.push(...own.imports);
      styles.push(media ? `@media ${media}{\n${own.css}\n}` : own.css);
    } else if (isStylesheet(tag) && !isDroppedLink(tag, carrier)) links.push(carrier.tidyHtml(tag.source));
    else if (isStylesheet(tag)) noteDropped(tag, log);
    else if (tag.name === "script" && !isForeign(tag)) scripts.push({ attrs: tag.attrs, open: carrier.tidyHtml(tag.source), code: EXECUTABLE.test(tag.attrs.type ?? "") ? carrier.tidyJs(tag.content) : carrier.tidyData(tag) });
    else if (tag.name === "script") noteDropped(tag, log);
    if (inBody && ["style", "script", "link", "meta", "title"].includes(tag.name)) cuts.push({ ...whole(tag), start: tag.start - start, end: (tag.elementEnd ?? tag.end) - start });
  }
  let body = applyEdits(source.slice(start, end), cuts).replace(/<!--[\s\S]*?-->/g, "").replace(/\n\s*\n+/g, "\n").trim();
  body = await carrier.localizeImages(carrier.tidyHtml(body));
  const top = linkToTop(body, open?.attrs.id, scripts, log);
  body = top.body;

  const last = scripts.at(-1);
  const isInline = last && !last.attrs.src && (last.attrs.type ?? "") === "" && !last.attrs.id;
  const projectScript = isInline ? scripts.pop().code.trim() : "";
  const others = scripts.map((s) => `${s.open}${s.attrs.src ? "" : s.code}</script>`).join("\n");

  const [bg, text] = [brief.colors?.bg ?? "#fff", brief.colors?.text ?? "#111"];
  const put = (find, replace) => {
    if (!page.includes(find)) throw new Error(`템플릿에서 자리를 찾지 못했습니다: ${find.slice(0, 40)}`);
    page = page.replace(find, () => replace);
  };
  put('<style id="project-style">\n:root{\n  --bg-base:#111;\n  --font-col-base:#fff;\n}\n', `<script id="source-bridge">\n${PAGE_BRIDGE}\n</script>\n<style id="source-reset">\n${RESTORE_CSS}\n</style>\n${links.length ? links.join("\n") + "\n" : ""}\n<style id="project-style">\n${imports.map((one) => `${one}\n`).join("")}:root{\n  --bg-base:${bg};\n  --font-col-base:${text};\n}\n${styles.filter(Boolean).join("\n\n")}\n`);
  // 원본 <body> 의 class·style·data-* 는 body 노릇을 하는 .source-body 로, <html> 의 것은 <html> 로 옮긴다
  const bodyAttrs = { ...open?.attrs, id: top.id, class: ["source-body", open?.attrs.class].filter(Boolean).join(" ") };
  for (const name of Object.keys(bodyAttrs)) {
    if (/^on/.test(name)) log.push(`! 원본 <body> 의 ${name}="${bodyAttrs[name]}" 은 옮기지 않았습니다. 프로젝트 스크립트 끝에 넣으세요`);
    if (/^on/.test(name) || bodyAttrs[name] === undefined) delete bodyAttrs[name];
  }
  put("  <main>\n  </main>", `  <main>\n${carrier.tidyHtml(`<div${attrText(bodyAttrs)}>`)}\n${body}\n</div>\n  </main>`);
  put('<script id="project-script">\n', `${others ? others + "\n\n" : ""}<script id="project-script">\n${projectScript}\n`);
  const htmlAttrs = Object.fromEntries(Object.entries(scan.tags.find((t) => t.name === "html")?.attrs ?? {}).filter(([name]) => !/^(lang|xmlns.*|data-(state|gnb|credits))$/.test(name)));
  if (Object.keys(htmlAttrs).length) put('<html lang="ko"', `<html lang="ko"${attrText(htmlAttrs)}`);
  return page;
}

/** 덧붙이기: 원본 코드는 두고 필수 메타·스크립트·바이라인·제어 코드만 넣는다 */
async function buildKept(source, carrier, brief, log) {
  const template = readText(TEMPLATE);
  const parts = readText(KEEP_PARTS);
  const headCommon = template.slice(template.indexOf("<head>") + 6, template.indexOf('<style id="hk-common-css">')).trim();
  const byline = /<footer id="hk-common-byline"[\s\S]*?<\/footer>/.exec(parts)[0];

  const scan = scanTags(source);
  const edits = [];
  noteViewport(scan.tags, log);
  for (const tag of scan.tags) {
    const viewport = tag.name === "meta" && tag.attrs.name === "viewport";
    if (viewport && /user-scalable|maximum-scale/i.test(tag.attrs.content ?? "")) log.push("원본의 확대 막기 설정(viewport)을 뺐습니다. 게임이면 확대되지 않는지 확인하세요");
    const content = (text) => ({ start: tag.end, end: tag.end + tag.content.length, text });
    if ((tag.name === "title" && !isInsideSvg(source, tag)) || isDroppedMeta(tag) || isDroppedLink(tag, carrier) || tag.name === "base" || (tag.name === "script" && isForeign(tag))) {
      edits.push(whole(tag));
      noteDropped(tag, log);
      continue;
    }
    edits.push({ start: tag.start, end: tag.end, text: carrier.tidyHtml(tag.source) });
    if (tag.name === "style") edits.push(content(carrier.tidyCss(tag.content)));
    else if (tag.name === "script" && tag.content.trim()) edits.push(content(EXECUTABLE.test(tag.attrs.type ?? "") ? carrier.tidyJs(tag.content) : carrier.tidyData(tag)));
  }
  // 주석은 그대로 둔다. Next·Vue 등은 <!--$--> 같은 주석을 표시로 삼아 화면을 이어 붙인다
  let page = applyEdits(source, edits);

  let next = scanTags(page);
  const html = next.tags.find((t) => t.name === "html");
  const htmlTag = `<html${attrText({ ...html?.attrs, lang: "ko", "data-state": "intro", "data-gnb": "transparent", "data-credits": "bottom" })}>`;
  page = html ? page.slice(0, html.start) + htmlTag + page.slice(html.end) : `<!DOCTYPE html>\n${htmlTag}\n${page.replace(/^\s*<!doctype[^>]*>/i, "")}\n</html>`;

  next = scanTags(page);
  const head = next.tags.find((t) => t.name === "head");
  const headClose = next.closes.find((t) => t.name === "head");
  // 헤더 아이콘과 바이라인 색은 body·html 의 배경색으로 정해진다. 그라데이션·사진뿐이면 읽을 색이 없으므로 이름으로 알려 준다.
  // html 에 배경색을 깔면 body 의 배경이 화면 전체로 번지지 못해 양옆이 단색이 된다
  const keepCss = `${blockContent(parts, "hk-keep-css")}\n<style id="project-style">\n:root{--hk-page-bg:${brief.colors?.bg ?? "#fff"}}\n${HK_FONT}\n</style>`;
  // 원본이 글꼴을 정하지 않은 글에만 먹히게, 가장 약한 자리(맨 먼저 나온 @layer)에 둔다
  const baseFont = '<style id="source-font">\n@layer hk-base-font{html,input,button,select,textarea{font-family:var(--font-base)}}\n</style>';
  const { open, start, end } = bodyRange(page, next);
  const at = (position, text) => ({ start: position, end: position, text });
  const inserts = head && headClose ? [at(head.end, `\n${headCommon}\n${baseFont}\n`), at(headClose.start, `${keepCss}\n`)] : [at(open?.start ?? next.tags.find((t) => t.name === "html").end, `\n<head>\n${headCommon}\n${baseFont}\n${keepCss}\n</head>\n`)];
  if (brief.stage) inserts.push(at(start, '\n<div class="hk-keep-stage">'));
  inserts.push(at(end, `${brief.stage ? "</div>\n" : ""}${byline}\n${blockContent(parts, "hk-keep-js")}\n${blockContent(parts, "hk-common-js")}\n`));
  return carrier.localizeImages(applyEdits(page, inserts));
}
const isInsideSvg = (html, tag) => {
  const before = html.slice(0, tag.start);
  return before.lastIndexOf("<svg") > before.lastIndexOf("</svg");
};

// ─── 값 채우기 (두 방식 공통) ───

function fillValues(html, brief, slug) {
  const url = `${SITE}/${slug}/`;
  const key = brief.newsId || PLACEHOLDER_KEY;
  const shareTitle = `[인터랙티브] ${brief.title}`;
  const values = {
    description: brief.description, "og:description": brief.description, "twitter:description": brief.description,
    "og:url": url, "twitter:url": url, "og:image": `${url}share.jpg`, "twitter:image": `${url}share.jpg`, kakao_og_image: `${url}share_kakao.jpg`,
    "og:title": shareTitle, "twitter:title": shareTitle, "hk:nw_title": shareTitle, "hk:nw_newsid": key, "hk:nw_pagecode": `hk_news_read_${key}`,
  };
  const { tags } = scanTags(html);
  const edits = [];
  let hasTitle = false;
  for (const tag of tags) {
    const value = tag.name === "meta" ? values[tag.attrs.name ?? tag.attrs.property] : undefined;
    if (value !== undefined) edits.push({ start: tag.start, end: tag.end, text: tag.source.replace(/content=("[^"]*"|'[^']*')/, () => `content="${escapeAttr(value)}"`) });
    else if (tag.name === "title" && !hasTitle) {
      hasTitle = true;
      edits.push({ start: tag.end, end: tag.end + tag.content.length, text: escapeText(brief.title) });
    } else if (tag.name === "script" && /interactive-embed\.js/.test(tag.attrs.src ?? "")) edits.push({ start: tag.start, end: tag.end, text: tag.source.replace(/\?Nid=[^"'&]*/, `?Nid=${key}`) });
    else if (tag.name === "html") edits.push({ start: tag.start, end: tag.end, text: tag.source.replace(/data-credits="[^"]*"/, `data-credits="${brief.credits === "end" ? "end" : "bottom"}"`) });
  }
  const page = applyEdits(html, edits);
  const spot = findByline(page);
  if (!spot) return page;
  let byline = page.slice(spot.start, spot.shareAt);
  byline = byline.replace(/(class="title"[^>]*>)[^<]*/, (_, head) => head + escapeText(brief.title));
  byline = byline.replace(/(class="post-date"[^>]*>)[^<]*/, (_, head) => `${head}Posted by ${escapeText(brief.date || formatDate(new Date()))}`);
  if (brief.byline?.length) {
    const lines = brief.byline.map(([role, names]) => `<dl><dt>${escapeText(role)}</dt><dd>${escapeText(names)}</dd></dl>`);
    byline = byline.replace(/([ \t]*)<dl>[\s\S]*<\/dl>/, (_, indent) => lines.map((line) => indent + line).join("\n"));
  }
  return page.slice(0, spot.start) + byline + page.slice(spot.shareAt);
}

const formatDate = (day) => [day.getFullYear(), String(day.getMonth() + 1).padStart(2, "0"), String(day.getDate()).padStart(2, "0")].join(". ");

function checkBrief(brief) {
  if (!brief.title?.trim()) fail("brief.json 에 title(제목)이 없습니다.");
  if (!brief.description?.trim()) fail("brief.json 에 description(요약글)이 없습니다.");
  if (brief.newsId && !/^A\d{19}$/.test(brief.newsId)) fail(`기사 키 형식이 아닙니다: ${brief.newsId} (A + 숫자 19자리)`);
  if (brief.byline && !brief.byline.every((line) => Array.isArray(line) && line.length === 2)) fail('byline 은 [["취재", "홍길동 기자"], …] 꼴이어야 합니다.');
  if (!["move", "keep"].includes(brief.mode)) fail('brief.json 의 mode 는 "move" 또는 "keep" 입니다. inspect_source.js 가 알려 준 값을 쓰세요.');
  const date = (brief.date ?? "").match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  brief.date = date ? formatDate(new Date(Number(date[1]), Number(date[2]) - 1, Number(date[3]))) : "";
}

// ─── 남은 할 일 ───

/** 글 전체에서 찾는다 — 규칙이 여러 줄에 걸쳐 있어도 잡힌다 */
const TODO = [
  { modes: "move", re: /(?<![.\w$-])(?:window\.)?(?:scrollY|pageYOffset)\b|(?<![.\w$])(?:window\.)?(?:scrollTo|scrollBy)\(|\bonscroll\s*=/g, what: "창 스크롤 → .body-wrapper" },
  { modes: "move", re: /\bdocument\.documentElement\b(?!\s*\.\s*(?:style|classList|className|dataset|lang|\w+Attribute|clientWidth|clientHeight|requestFullscreen))/g, what: "문서 전체의 스크롤 값·높이를 읽는 것이면 → .body-wrapper" },
  { modes: "move", re: /\.offset\(\)\.top|getBoundingClientRect\(\)\.top\s*\+/g, what: "문서 기준 위치 계산 → .body-wrapper 의 scrollTop 을 더해 맞추기" },
  { modes: "move", re: /\b(?:min-|max-)?height\s*:\s*100[dsl]?vh|\bh-screen\b/g, what: "첫 화면·한 화면 높이면 var(--screen-h)" },
  { modes: "move", re: /overflow(?:-y)?\s*:\s*(?:auto|scroll)/g, what: "페이지 전체를 스크롤하는 안쪽 상자면 높이·overflow 를 지워 .body-wrapper 가 스크롤하게" },
  { modes: "move", re: /position\s*:\s*(?:-webkit-)?sticky/g, what: "화면 맨 위에 붙이는 것이면 top: var(--sticky-top)" },
  { modes: "keep", re: /position\s*:\s*(?:-webkit-)?sticky|(?<=class=["'][^"']*)\b(?:fixed|sticky)\b(?=[^"']*\b(?:top|inset)-0\b)|(?<=class=["'][^"']*)\b(?:top|inset)-0\b(?=[^"']*\b(?:fixed|sticky)\b)/g, what: "화면 맨 위에 붙이는 것이면 top: var(--gnb-h). 로고·제목만 있는 줄이면 숨기기" },
  { modes: "move keep", re: /position\s*:\s*fixed(?![^}]*\bbottom\s*:\s*0(?![^}]*\btop))/g, what: "화면 위쪽을 덮으면 top: var(--gnb-h) 부터" },
  { modes: "move", re: /position\s*:\s*absolute[^}]*inset\s*:\s*0/g, what: "한 화면 페이지의 화면이면 .source-body 를 한 화면 높이로" },
  { modes: "move", re: /\.(?:hidden|loading|full-loader|byline)(?![\w-])[^{};"']*\{/g, what: "공통 부분과 이름이 겹침 → 다른 이름으로" },
  { modes: "move keep", re: /class=["'](?:[^"']*\s)?byline(?=[\s"'])/g, what: "공통 바이라인과 이름이 겹침 → 다른 이름으로. 원본의 바이라인이면 빼기" },
  { modes: "move keep", re: /<(?:nav|header|footer)\b/g, what: "로고·메뉴·저작권 줄이면 공통 부분과 겹치니 빼기" },
  { modes: "move keep", re: /<a\b[^>]*\shref=["'](?!https?:|\/\/|mailto:|tel:|#)[^"'#?]+\.html?(?=[?#"'])/g, what: "다른 페이지로 가는 링크 → 올리는 페이지는 하나라 끊어짐. 알리기" },
  { modes: "move keep", re: /Kakao\.(?:Link|Share|init)|kakao\.link|\bgtag\s*\(|\bfbq\s*\(|\bgtm\.js\b|["']GTM-[A-Z0-9]+["']|google-analytics\.com|clarity\.ms|hotjar\.com|\bwcs_do\b/gi, what: "카카오톡 공유 버튼·다른 통계 호출은 빼기 (공통 부분이 맡음)" },
  { modes: "move keep", re: /BrowserRouter|createBrowserRouter|location\.pathname/g, what: "주소(/interactive/이름/)에 따라 화면이 달라지면 안 됨" },
  { modes: "move keep", re: /["'(]http:\/\/(?!www\.w3\.org|localhost)/g, what: "http:// → https:// 또는 파일로" },
  { modes: "move keep", re: /document\.write\(/g, what: "document.write → HTML 로" },
  { modes: "keep", re: /<!--(?!\[if)(?=(?:(?!-->)[\s\S])*[가-힣])/g, what: "올리면 누구나 볼 수 있는 주석 → 취재 메모·이름·연락처면 지우기" },
  { modes: "move keep", re: /(?<!\d)01[016789][-. ]?\d{3,4}[-. ]?\d{4}(?!\d)|[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/gi, what: "전화번호·메일 주소로 보임 → 독자에게 보일 것이 아니면 지우기" },
  { modes: "move", re: /\bdata-theme\b|\bdataset\.theme\b/g, what: "공통 부분도 <html data-theme> 을 씀(light·dark). 그 밖의 값을 쓰면 다른 이름으로" },
];
const COMMON_BLOCKS = ["hk-common-css", "hk-keep-css", "hk-keep-js", "source-reset", "source-bridge", "hk-common-js"];
const EXCERPT_BEFORE = 80;
const EXCERPT_LENGTH = 110;

function printTodo(rootDir, mode) {
  const blank = (text) => text.replace(/[^\n]/g, " ");
  const template = readText(TEMPLATE);
  const commonCode = [...scanTags(template).tags.filter((t) => t.name === "script" && !t.attrs.id && t.content?.trim()).map((t) => t.content), ...(template.match(/<!--[\s\S]*?-->/g) ?? [])];
  const found = [];
  for (const { file, name } of listFiles(rootDir)) {
    if (!TEXT_FILE.test(name) || /\.json$/i.test(name) || LIBRARY_FILE.test(name)) continue;
    let text = readText(file);
    if (/\.m?js$/i.test(name) && isMinified(text)) continue; // 압축된 스크립트는 읽어서 고치지 않는다
    if (name === "index.html") {
      for (const id of COMMON_BLOCKS) text = text.replace(new RegExp(`<(style|script) id="${id}">[\\s\\S]*?</\\1>`), blank);
      for (const code of commonCode) text = text.replace(code, blank); // 한국일보 통계·카카오 설정
      const byline = findByline(text);
      if (byline) text = text.slice(0, byline.start) + blank(text.slice(byline.start, byline.shareAt)) + text.slice(byline.shareAt);
    }
    for (const { modes, re, what } of TODO) {
      if (!modes.includes(mode)) continue;
      const seen = new Set();
      for (const { index } of text.matchAll(re)) {
        const lineStart = text.lastIndexOf("\n", index - 1) + 1;
        const lineEnd = text.indexOf("\n", index) < 0 ? text.length : text.indexOf("\n", index);
        // 한 줄로 압축된 글이면 걸린 자리 앞뒤만 보여 준다
        const before = text.slice(Math.max(lineStart, index - EXCERPT_BEFORE), index);
        const from = lineEnd - lineStart <= EXCERPT_LENGTH * 2 ? lineStart : index - before.length + before.search(/[^}>]*$/);
        if (seen.has(from)) continue;
        seen.add(from);
        found.push({ what, where: `${name}:${text.slice(0, index).split("\n").length}`, line: text.slice(from, Math.min(lineEnd, from + EXCERPT_LENGTH)).trim() });
      }
    }
  }
  console.log(`\n할 일 — references/convert-rules.md 를 보고 하나씩 확인하세요 (${found.length}곳)`);
  for (const what of new Set(found.map((f) => f.what))) {
    const places = found.filter((f) => f.what === what);
    console.log(`\n■ ${what}`);
    for (const f of places.slice(0, 12)) console.log(`  ${f.where}  ${f.line}`);
    if (places.length > 12) console.log(`  … 외 ${places.length - 12}곳`);
  }
}

/** 결과물 폴더에 있어도 옮긴 페이지가 아닌 것 — 점 파일, brief.json, 공유 이미지 */
const isKeptName = (name) => name.startsWith(".") || /^(brief\.json|share(_kakao)?\.jpg|thumbs\.db|desktop\.ini)$/i.test(name);

/** 지금 결과물을 결과물 폴더 안 .hk-before-<시각>/ 으로 옮긴다. 점(.)으로 시작해 zip 에 들어가지 않는다. 공유 이미지는 그대로 쓴다 */
function setAside(outDir) {
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 17); // 1/1000초까지
  const aside = path.join(outDir, `.hk-before-${stamp}`);
  fs.mkdirSync(aside);
  fs.copyFileSync(path.join(outDir, "brief.json"), path.join(aside, "brief.json"));
  const moved = [];
  try {
    for (const name of fs.readdirSync(outDir).filter((n) => !isKeptName(n))) {
      fs.renameSync(path.join(outDir, name), path.join(aside, name));
      moved.push(name);
    }
  } catch (e) {
    for (const name of moved) fs.renameSync(path.join(aside, name), path.join(outDir, name)); // 반만 옮겨진 채로 두지 않는다
    fail(`${e.path} 를 옮길 수 없습니다 (${e.code}). 이 폴더의 파일을 열어 둔 프로그램을 닫고 다시 실행하세요. 결과물은 그대로입니다.`);
  }
  return path.basename(aside);
}

/** 페이지를 만들 때만 쓰이는 값. 나중에 바꾸면 다시 옮겨야 한다 */
const layoutOf = ({ mode, stage, colors }) => ({ mode, stage: Boolean(stage), bg: colors?.bg, text: colors?.text });

async function main() {
  const args = process.argv.slice(2);
  let outDir = args[0] && path.resolve(args[0]);
  const briefPath = () => path.join(outDir, "brief.json");
  if (!outDir || !fs.existsSync(briefPath())) fail("사용법: node prepare.js <결과물 폴더> [--slug 새-이름] [--again]  — 결과물 폴더에 brief.json 이 있어야 합니다.");
  const brief = readBrief(outDir);
  checkBrief(brief);
  // 원본을 결과물로 잘못 알고 덮어쓰거나 폴더 이름을 바꾸지 않게, 무엇이든 하기 전에 확인한다
  const realOf = (file) => (fs.existsSync(file) ? fs.realpathSync.native(file) : file); // 바로가기, 대소문자만 다른 이름도 같은 폴더로 본다
  const fromOut = path.relative(realOf(outDir), realOf(path.resolve(outDir, brief.source ?? "")));
  if (brief.source && !fromOut.startsWith("..") && !path.isAbsolute(fromOut)) fail(`원본(${brief.source})이 결과물 폴더 안에 있습니다. 원본을 덮어쓰지 않도록 멈췄습니다. 작업 폴더 안에 새 폴더를 만들고 그 안에 brief.json 을 두세요.`);
  const oldPage = fs.existsSync(path.join(outDir, "index.html")) ? readText(path.join(outDir, "index.html")) : "";
  const isOurs = Boolean(brief.preparedAt) || /<style id="(hk-keep-css|source-reset)">/.test(oldPage);
  const others = fs.readdirSync(outDir).filter((name) => !isKeptName(name));
  if (!isOurs && others.length) fail(`${path.basename(outDir)}/ 에 prepare.js 가 만들지 않은 파일이 있습니다 (${others.slice(0, 5).join(", ")}). 덮어쓰거나 함께 올리지 않도록 멈췄습니다. 다른 이름의 새 폴더를 쓰세요.`);

  const renamed = args.includes("--slug") ? args[args.indexOf("--slug") + 1] : null;
  if (renamed) {
    if (!SLUG.test(renamed)) fail(`"${renamed}" 은 주소로 쓸 수 없습니다. 영어 소문자·숫자·하이픈(-)만 됩니다.`);
    const target = path.join(path.dirname(outDir), renamed);
    if (target !== outDir) {
      if (fs.existsSync(target)) fail(`${renamed} 폴더가 이미 있습니다.`);
      fs.renameSync(outDir, target);
      console.log(`폴더 이름을 ${path.basename(outDir)} → ${renamed} 로 바꿨습니다. 미리보기를 다시 띄우세요.`);
      const oldZip = `${outDir}.zip`;
      if (fs.existsSync(oldZip)) console.log(`! 예전 이름의 zip 이 남아 있습니다: ${oldZip} — 보내지 마세요.`);
      outDir = target;
    }
  }
  const slug = path.basename(outDir);
  if (!SLUG.test(slug)) fail(`결과물 폴더 이름 "${slug}" 은 주소로 쓸 수 없습니다. 영어 소문자·숫자·하이픈(-)만 됩니다.`);

  const findSource = () => {
    const entry = path.resolve(outDir, brief.source ?? "");
    if (!brief.source || !fs.existsSync(entry) || !fs.statSync(entry).isFile()) fail(`원본을 찾을 수 없습니다: ${brief.source || "(source 가 비었습니다)"}`);
    if (isTemplatePage(readText(entry))) fail(`원본(${brief.source})은 이미 한국일보 공식 템플릿으로 만든 페이지입니다. 옮기면 바이라인과 공유 버튼이 두 벌이 됩니다. 그 폴더를 바로 검사하고 zip 을 만드세요 (SKILL.md 「이미 규약에 맞춘 페이지」).`);
    return entry;
  };
  const indexPath = path.join(outDir, "index.html");
  if (args.includes("--again") && fs.existsSync(indexPath)) {
    findSource(); // 옮길 수 없으면 지금 결과물을 치우기 전에 멈춘다
    console.log(`지금까지의 결과물은 ${slug}/${setAside(outDir)}/ 에 남겼습니다 (올리지 않습니다).`);
  }
  const isNew = !fs.existsSync(indexPath);
  const log = [];
  let page;
  if (isNew) {
    const entry = findSource();
    Object.assign(brief, { preparedAt: new Date().toISOString(), preparedWith: layoutOf(brief) });
    fs.writeFileSync(briefPath(), JSON.stringify(brief, null, 2) + "\n"); // 옮기다 멈춰도 다음에 우리가 만들던 폴더인 줄 안다
    const carrier = makeCarrier({ entry, outDir, mode: brief.mode, log });
    const source = carrier.rename(dropTrackerNoscript(readText(entry)));
    page = brief.mode === "keep" ? await buildKept(source, carrier, brief, log) : await buildMoved(source, carrier, brief, log);
    carrier.flush();
    const left = carrier.files.filter((f) => !carrier.taken.has(f.name) && f.file !== entry && !NOT_PAGE_FILE.test(path.basename(f.name)));
    const [assets, others] = [left.filter((f) => MAYBE_USED.test(f.name)), left.filter((f) => !MAYBE_USED.test(f.name))].map((list) => list.map((f) => f.name).join(", "));
    if (assets) log.push(`! 쓰는 곳을 찾지 못해 옮기지 않은 사진·영상·자료입니다. 스크립트가 이름을 만들어 부르는 파일이면 빠진 것입니다. 원본 코드에서 확인하고, 쓰는 것이면 결과물의 같은 자리에 복사하세요: ${assets}`);
    if (others) log.push(`옮기지 않은 파일 (페이지에서 쓰는 곳을 찾지 못함): ${others}`);
  } else page = readText(indexPath);

  fs.writeFileSync(indexPath, fillValues(page, brief, slug));
  fs.writeFileSync(briefPath(), JSON.stringify(brief, null, 2) + "\n");
  console.log(isNew ? `✓ ${slug}/ 를 만들었습니다 (${brief.mode === "keep" ? "원본에 덧붙이기" : "템플릿에 옮겨 심기"}, 파일 ${listFiles(outDir).length}개)` : `✓ ${slug}/ 의 제목·요약글·주소·게시일·바이라인${brief.newsId ? `·기사 키(${brief.newsId})를` : "을"} 다시 채웠습니다`);
  if (!brief.date) console.log(`! 게시일이 비어 있어 페이지에 오늘 날짜(${formatDate(new Date())})를 넣었습니다. 게재 요청문에는 '확인 필요'로 적힙니다. 정해지면 brief.json 의 date 에 넣고 다시 실행하세요.`);
  const isLayoutChanged = brief.preparedWith && JSON.stringify(brief.preparedWith) !== JSON.stringify(layoutOf(brief));
  if (isLayoutChanged) console.log("! mode·stage·colors 를 바꾼 것은 아직 적용되지 않았습니다. --again 을 붙여 다시 실행하면 원본에서 새로 옮깁니다 (손으로 고친 것은 빠지고 .hk-before-…/ 에 남습니다).");
  for (const line of log) console.log(line.startsWith("!") ? line : `· ${line}`);
  if (isNew) printTodo(outDir, brief.mode);
}

main().catch((e) => fail(e.stack));
