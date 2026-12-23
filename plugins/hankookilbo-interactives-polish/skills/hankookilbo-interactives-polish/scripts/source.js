/**
 * source.js — 외부에서 만든 원본을 읽는 규칙. inspect_source.js · prepare.js · compare_source.js 가 함께 쓴다
 *
 * 원본 폴더의 파일은 읽기만 한다. 결과물 폴더는 brief.json 이 들어 있는 폴더다.
 */

const fs = require("fs");
const path = require("path");
const { scanTags, readText, TEMPLATE, KEEP_PARTS } = require("./shared.js");

const TEXT_FILE = /\.(html?|css|m?js|json)$/i;
const ASSET_EXT = "jpe?g|png|webp|gif|svg|avif|ico|mp4|webm|mov|mp3|m4a|wav|ogg|json|geojson|topojson|csv|tsv|txt|vtt|srt|css|m?js|wasm|glb|gltf|bin|hdr|woff2?|ttf|otf|eot";
const FONT_FILE = /\.(woff2?|ttf|otf|eot)$/i;
const SKIP_DIR = new Set(["node_modules", "qa-report", "compare-report"]);
const NOT_PAGE_FILE = /\.(zip|docx?|hwpx?|pdf|pptx?|xlsx?|psd|ai|sketch|fig|md|map|php|phtml|asp|aspx|jsp|cgi|exe|dll|sh|bat|cmd|ps1|py|rb|pl)$|^(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|(vite|webpack|next|tailwind|postcss)\.config\..*|tsconfig.*\.json)$/i;
/** 페이지에서 뺄 다른 곳의 통계·광고·공유 스크립트 (공통 부분이 대신한다) */
const FOREIGN_SCRIPT = /googletagmanager\.com|google-analytics\.com|clarity\.ms|connect\.facebook\.net\/[^"']*fbevents|hotjar\.com|wcs\.naver\.(?:net|com)|developers\.kakao\.com|kakao_js_sdk|interactive-embed|hkAnalTag|hkFunc\.js|interactive\/lib\/js\/jquery/i;

/** 이름난 라이브러리 파일. 직접 쓴 코드가 아니므로 읽어서 고치지 않는다 */
const LIBRARY_FILE = /(^|\/)(jquery|gsap|scrolltrigger|swiper|slick|d3|chart|echarts|highcharts|plotly|leaflet|topojson|lodash|underscore|moment|dayjs|axios|anime|lottie|bootstrap|popper)([.-][\w.-]*)?\.m?js$/i;

const COMPOSED_REACH = 200; // 이름을 조합하는 식에서 확장자를 찾아볼 거리
const LONG_SCRIPT_LINES = 400; // 직접 쓴 스크립트가 이보다 길면 옮기다 어긋나기 쉽다
const MINIFIED_LINE = 1000;

const isResultDir = (dir) => fs.existsSync(path.join(dir, "brief.json"));

/** 원본 폴더의 파일 — [{ file, name }]. 결과물 폴더·점 파일·node_modules 는 뺀다 */
function listSource(root, dir = root) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.name.startsWith(".") || SKIP_DIR.has(entry.name)) return [];
    if (entry.isDirectory()) return isResultDir(file) ? [] : listSource(root, file);
    return entry.isFile() ? [{ file, name: path.relative(root, file).split(path.sep).join("/") }] : [];
  });
}

const listResults = (root) =>
  fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".") && isResultDir(path.join(root, e.name))).map((e) => path.join(root, e.name));

/** 시작 파일 후보를 그럴듯한 순서로. 빌드 결과물(dist 등)이 있으면 그것이 먼저다 */
function findEntries(root) {
  const depth = (name) => name.split("/").length;
  const score = ({ file, name }) => {
    const html = readText(file);
    const needsBuild = /<script[^>]+src=["'][^"']+\.(jsx|tsx|ts)["']/i.test(html);
    return (needsBuild ? 100 : 0) + (/(^|\/)(dist|build|out)\/index\.html$/i.test(name) ? -50 : 0) + (/(^|\/)index\.html?$/i.test(name) ? 0 : 5) + depth(name);
  };
  return listSource(root).filter((f) => /\.html?$/i.test(f.name)).map((f) => ({ ...f, score: score(f) })).sort((a, b) => a.score - b.score || a.name.localeCompare(b.name));
}

/** 공식 템플릿으로 만든 페이지인가. 이미 공통 부분이 들어 있어, 옮기면 바이라인과 공유 버튼이 두 벌이 된다 */
const isTemplatePage = (html) => /<style\b[^>]*\bid=["']?hk-(common|keep)-css\b/i.test(html);

const safeDecode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s; // % 가 그대로 든 이름
  }
};

/** 원본 안의 파일을 대소문자·한글 표기(NFC/NFD)·앞의 / 가 달라도 찾아 준다 */
function makeResolver(root) {
  const key = (name) => name.normalize("NFC").toLowerCase();
  const index = new Map(listSource(root).map((f) => [key(f.name), f]));
  return (ref, fromDir = "") => {
    const clean = safeDecode(ref.split(/[?#]/)[0]);
    const inPage = clean.startsWith("/") ? clean.slice(1) : path.posix.join(fromDir, clean);
    return index.get(key(path.posix.normalize(inPage))) ?? null;
  };
}

/**
 * 파일 주소 하나를 실제 파일 이름에 맞춘 상대 경로로 고친다 ("/img/A.JPG" → "img/a.jpg"). 원본에 없는 파일이면 그대로 둔다.
 * fromDir 은 주소의 기준 폴더 (CSS·import 문은 그 파일의 폴더, HTML·JS 의 나머지는 페이지 폴더)
 */
function fixRef(ref, { resolve, fromDir = "", onUse = () => {}, isModule = false }) {
  if (/^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(ref)) return ref;
  const found = resolve(ref, fromDir);
  if (!found) return ref;
  onUse(found);
  const wrote = ref.split(/[?#]/)[0];
  const isEncoded = /%[0-9a-f]{2}/i.test(wrote);
  let right = path.posix.relative(fromDir, found.name.normalize("NFC"));
  const plain = safeDecode(wrote.replace(/^\.\//, ""));
  // 자모로 풀린 한글(NFD)을 % 로 적은 주소는 올린 뒤 파일 이름과 어긋나므로 다시 적는다
  if (!wrote.startsWith("/") && (isEncoded ? plain : plain.normalize("NFC")) === right) return ref.normalize("NFC");
  if (isModule && !right.startsWith(".")) right = `./${right}`; // import 는 ./ 없이 적으면 브라우저가 거부한다
  return (isEncoded ? encodeURI(right) : right) + ref.slice(wrote.length);
}

/** 글 속의 파일 주소를 모두 고친다. onUse 는 찾은 파일마다 불린다 */
function fixRefs(text, options) {
  const fixOne = (ref) => fixRef(ref, options);
  const REF = new RegExp(`(["'\`(])([^"'\`()<>\\n{}]*?\\.(?:${ASSET_EXT})(?:[?#][^"'\`()<>\\s]*)?)(?=\\\\?["'\`)])`, "gi"); // 문자열 안의 \" 도 끝으로 본다
  const PAREN_REF = new RegExp(`(["'\`])([^"'\`<>\\n{}()]*\\([^"'\`<>\\n{}]*\\.(?:${ASSET_EXT})(?:[?#][^"'\`<>\\s]*)?)(?=\\\\?\\1)`, "gi"); // "사진 (1).jpg"
  return text
    .replace(/(\bsrcset\s*=\s*["'])([^"']*)/gi, (_, head, set) => head + set.split(/(?<=\s[\d.]+[wx])\s*,\s*|,\s+/).map((part) => part.trim().replace(/^(.*?)(\s+[\d.]+[wx])?$/, (_m, ref, size = "") => fixOne(ref) + size)).join(", "))
    .replace(/(\s(?:src|href|poster|data-src)=)([^\s"'>]+)/gi, (_, head, ref) => head + fixOne(ref)) // 따옴표 없는 속성
    .replace(/(url\(\s*(?:&quot;|&#39;)?)([^"'()<>&]+?)(?=(?:&quot;|&#39;)?\s*\))/gi, (_, head, ref) => head + fixOne(ref))
    .replace(REF, (_, quote, ref) => quote + fixOne(ref))
    .replace(PAREN_REF, (_, quote, ref) => quote + fixOne(ref));
}

/** JS 파일의 import·export 문과 new URL(…, import.meta.url) — 페이지가 아니라 그 파일의 폴더가 기준이다 */
const fixImports = (js, options) =>
  js
    .replace(/(\bfrom\s*|\bimport\s*\(?\s*)(["'`])(\.{0,2}\/[^"'`$\n]+)\2/g, (_, head, quote, ref) => head + quote + fixRef(ref, { ...options, isModule: true }) + quote)
    .replace(/(\bnew\s+URL\(\s*)(["'`])([^"'`\n]+)\2(?=\s*,\s*import\.meta\.url)/g, (_, head, quote, ref) => head + quote + fixRef(ref, options) + quote);

const lower = (s) => s.normalize("NFC").toLowerCase();
const NAME_END = /[\\"'`<>()?#\s$]/; // 파일 이름이 끝나는 글자
// 이어 붙이는 식의 나머지를 이름 모양으로 — `${i}.jpg` → "*.jpg", '" + c + "/" + n + ".png"' → "*/*.png"
function readJoined(rest) {
  if (rest.startsWith("${")) return rest.replace(/\$\{[^{}`\n]*\}/g, "*").split(NAME_END)[0] || "*";
  let [joined, at] = ["", 1];
  const PIECE = /\s*\+\s*(?:(["'`])((?:\\.|(?!\1)[^\\\n])*)\1|(?:[^;\n"'`,{}()+]|\((?:[^()\n]|\([^()\n]*\))*\))+)/y;
  for (let piece; (PIECE.lastIndex = at), (piece = PIECE.exec(rest)); at = PIECE.lastIndex) {
    const text = piece[1] ? piece[2].replace(/\$\{[^{}`\n]*\}/g, "*") : "*";
    const end = text.search(NAME_END);
    if (end >= 0) return joined + text.slice(0, end);
    joined += text;
  }
  return joined;
}
// 스크립트가 이름을 조합해 부르는 파일의 모양을 찾는다 — `img/photo${i}.jpg` → "img/photo*.jpg", "img/" + c + "/" + n → "img/*/*".
// 확장자가 자료 쪽에 있어 알 수 없으면 * 로 끝난다
const findComposedPaths = (code) =>
  [...code.matchAll(/["'`(]([^"'`()<>\s$]*\/)([^"'`()<>\s$/]*)(?=["'`]|\$\{)/g)].flatMap(({ 0: all, 1: dir, 2: prefix, index }) => {
    const rest = code.slice(index + all.length, index + all.length + COMPOSED_REACH);
    const isJoined = /^(\$\{|["'`]\s*\+)/.test(rest);
    const from = lower(dir.replace(/^(?:\.{0,2}\/)+/, ""));
    if (!from || dir.includes("://") || (!isJoined && prefix)) return [];
    return (from + lower(prefix) + (isJoined ? lower(readJoined(rest)) : "*")).replace(/\/$/, "/*").replace(/\*+/g, "*");
  });
const PAGE_ASSET = /\.(jpe?g|png|webp|gif|svg|avif|mp4|webm|mov|mp3|m4a|wav|ogg|m?js|css|json|geojson|topojson|wasm|glb|gltf|vtt|srt)$/i;
/** 확장자를 모르면 페이지에 흔히 쓰는 파일만 맞는 것으로 본다. 원고·연락처(csv·txt·heic …)가 딸려 가지 않게 */
const matchesComposed = (name, shape) =>
  new RegExp(`(^|/)${shape.split("*").map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")}$`).test(name) && (/\.\w{2,7}$/.test(shape) || PAGE_ASSET.test(name));

/**
 * 빌드 도구가 "/" 부터 적어 둔 기준 주소(webpack 의 r.p="/", Vite 의 return"/"+e)를 올린 자리에 맞춘다. 올린 주소는 /interactive/이름/ 이다.
 * Vite 는 판에 따라 이 주소를 페이지나 스크립트 파일에 이어 붙이므로, 어느 쪽이든 맞게 완전한 주소로 만든다. fromDir 은 스크립트 파일의 폴더.
 * import.meta 는 모듈에서만 쓸 수 있으므로 모듈이고, 받은 이름을 그대로 붙이는 함수일 때만 바꾼다
 */
const fixBuildBase = (js, fromDir = "") => {
  const fixed = js.replace(/(\b[\w$]+\.p\s*=\s*)(["'])\/((?:[\w.-]+\/)*)\2/g, "$1$2./$3$2");
  const isModule = /\bimport\.meta\b|\bexport\s*[{*]|\bimport\s*(?:\(\s*["'`]|["'{*])/.test(js);
  if (!js.includes("modulepreload") || !isModule || js.includes("System.register")) return fixed;
  const toRoot = "../".repeat(fromDir ? fromDir.split("/").length : 0) || "./";
  return fixed.replace(/(\bfunction\s*[\w$]*\s*\(\s*([\w$]+)\s*\)\s*\{\s*return)\s*(["'`])\/\3(?=\s*\+\s*\2\s*;?\s*\})/g, `$1 new URL("${toRoot}",import.meta.url).href`);
};

/** 괄호 밖의 쉼표로 나눈다 — 선택자, 글꼴 목록, @font-face 의 src */
const splitSelectors = (list) => {
  const parts = [""];
  let depth = 0;
  for (const c of list) {
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    if (c === "," && !depth) parts.push("");
    else parts[parts.length - 1] += c;
  }
  return parts;
};

/**
 * 글꼴 규칙: 원본의 글꼴을 그대로 쓴다. Pretendard 만 한국일보 기본 글꼴(hk_fonts.css)로 잇는다.
 * 글꼴을 정하지 않은 글에는 prepare.js 가 기본 글꼴을 깔아 둔다
 */
// 이름이 꼭 Pretendard 인 것만. Pretendard JP·GOV·Std 나 굵기가 이름에 든 Pretendard-Bold 는 다른 글꼴이라 원본 것을 쓴다
const PRETENDARD_NAME = "Pretendard(?:[ -]?(?:Variable|Regular))?";
const PRETENDARD = new RegExp(`url\\([^)]*\\)|(?<name>(["'])${PRETENDARD_NAME}\\2|(?<![\\p{L}\\d_"'-])${PRETENDARD_NAME})(?=\\s*(?:[,;)!}]|/\\*|$))`, "giu");
const PRETENDARD_CSS = /^(?:https?:)?\/\/(?!.*\/combine\/).*\/pretendard(?!(?:variable)?-?(?:jp|gov|std))[\w.-]*\.css/i;
/** 스크립트나 자료가 직접 부르는 이름인가 (캔버스, 압축된 React, Lottie). 이름을 바꿔 줄 수 없으므로 원본의 선언을 남겨야 한다 */
const NAMES_PRETENDARD = /\bPretendard(?! Variable\b)/i;

/** 글꼴 목록에서 Pretendard 의 이름만 hk_fonts.css 가 주는 이름으로 바꾼다 */
const mapFontFamily = (value) => value.replace(PRETENDARD, (all, ...rest) => (rest.at(-1).name ? "'Pretendard Variable'" : all));

const URL_REF = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi;
/** @font-face 하나. 원본 폴더에 없는 파일은 주소를 빼고, 남는 주소가 없으면 선언을 뺀다 */
function fixFontFace(rule, { resolve, fromDir = "", keepPretendard, onMissing = () => {} }) {
  const read = (name) => new RegExp(`(?<![\\w-])${name}\\s*:\\s*([^;}]+)`, "i").exec(rule)?.[1].trim() ?? "";
  const family = read("font-family");
  if (!keepPretendard && mapFontFamily(family) === "'Pretendard Variable'") return "";
  const isMissing = (text) =>
    [...text.matchAll(URL_REF)].some(([, a, b, c]) => {
      const ref = a ?? b ?? c;
      const isOutside = path.posix.join(fromDir, ref).startsWith("../"); // 원본 폴더 밖은 볼 수 없다. 두면 self_check.js 가 없는 파일로 알린다
      return !/^(?:data:|blob:|https?:|\/\/)/i.test(ref) && !isOutside && !resolve(ref, fromDir);
    });
  if (!resolve || !isMissing(rule)) return rule;
  let hasSource = false;
  const fixed = rule.replace(/(?<![\w-])(src\s*:\s*)((?:url\((?:"[^"]*"|'[^']*'|[^)]*)\)|[^;}])+)(;?)/gi, (_, head, value, close) => {
    const left = splitSelectors(value).filter((one) => !isMissing(one)).join(",").trim();
    hasSource ||= /url\(/i.test(left);
    return left && head + left + close;
  });
  if (hasSource) return fixed;
  const weight = read("font-weight");
  onMissing(family.replace(/["']/g, "") + (weight && ` (굵기 ${weight})`));
  return "";
}

// 주석·이스케이프(\")·문자열·주소는 건너뛰고 @import, @font-face, 글꼴을 정하는 선언(변수 포함)만 찾는다
const FONT_RULES = new RegExp(
  [
    String.raw`\/\*[\s\S]*?\*\/`,
    String.raw`\\[\s\S]`,
    String.raw`(?<load>@import\s*(?:url\(\s*)?["']?(?<url>[^"')\s]+)[^;{}]*(?:;|$))`,
    String.raw`(?<face>@font-face\s*\{[^}]*\})`,
    String.raw`(?<![\w-])(?<head>(?:font|font-family|--[^\s:;{}()"'\\]+)\s*:)(?<value>(?:"[^"]*"|'[^']*'|[^;{}!"']+)+)`,
    String.raw`"[^"\\\n]*(?:\\[\s\S][^"\\\n]*)*"|'[^'\\\n]*(?:\\[\s\S][^'\\\n]*)*'`,
    String.raw`url\(\s*[^"'\s)][^)]*\)`,
  ].join("|"),
  "gi",
);
const fixFonts = (css, options = {}) =>
  css.replace(FONT_RULES, (all, ...rest) => {
    const { load, url, face, head, value } = rest.at(-1);
    if (load) return PRETENDARD_CSS.test(url) && !options.keepPretendard ? "" : all;
    return face ? fixFontFace(face, options) : head ? head + mapFontFamily(value) : all;
  });

/** 템플릿이 쓰는 CSS 변수 이름(--font-serif, --gnb-h …). 원본에 같은 이름이 있으면 서로 덮어쓴다 */
const TEMPLATE_VARS = new Set([TEMPLATE, KEEP_PARTS].flatMap((file) => [.../<style id="hk-(?:common|keep)-css">[\s\S]*?<\/style>/.exec(readText(file))[0].matchAll(/--([\w-]+)\s*:/g)].map((m) => m[1])));

/** 원본이 선언한 변수 가운데 템플릿과 이름이 겹치는 것을 --page-… 로 바꾸는 함수 */
function makeVarRenamer(texts) {
  const clashes = [...TEMPLATE_VARS].filter((name) => texts.some((t) => new RegExp(`--${name}(?:\\s*:|["'\`])`).test(t)));
  const rename = clashes.length ? (text) => text.replace(new RegExp(`--(${clashes.join("|")})(?![\\w-])`, "g"), "--page-$1") : (text) => text;
  return { clashes, rename };
}

/** 요소 이름만으로 쓴 규칙(button, h2 …)과 바이라인과 겹치는 클래스. 공통 바이라인까지 번지는 것들이다 */
const LEAKY = /^(?:[a-z][\w-]*|\.(?:title|copy|post-date|share-tools|byline))(?![\w-])/i;
const BODY = /^([^\s>+~]+\s*[\s>]\s*)?body(?![\w-])([^\s>+~]*)\s*([\s\S]*)$/i;
/** 페이지 자체에 대한 규칙 — html, :root, body, body.dark … (body::before 같은 장식은 아니다) */
const PAGE_RULE = /^(?:(?:[^\s>+~]+\s*[\s>]\s*)?body|html|:root)(?![\w-])[^\s>+~]*$/i;
const isPageRule = (one) => PAGE_RULE.test(one.trim()) && !/::?(before|after)$/i.test(one.trim());

/**
 * 원본의 선택자를 템플릿 안에서 같은 뜻이 되게 바꾼다. 원본의 body 노릇은 <main> 안의 .source-body 가 한다.
 * 규칙끼리의 우선순위가 바뀌지 않게 :where() 로 감싼다 — div:where(.source-body) 는 body 와 우선순위가 같다
 */
function mapSelector(selector) {
  const [, gap, one, tail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(selector);
  const mapped = () => {
    const body = BODY.exec(one);
    if (body) {
      const [, before = "", mods, rest] = body;
      const outer = before && `${before.replace(/[\s>]+$/, "")} `;
      return rest ? `${outer}div:where(.source-body)${mods} ${rest}` : `${outer}.source-body${mods}`;
    }
    const [, page, all] = /^((?:html|:root)(?![\w-])[^\s>+~]*\s+)(\*[\s\S]*)$/i.exec(one) ?? [];
    if (all) return `${page}:where(main) ${all}`; // 우선순위가 오르면 뒤에 정한 h1 의 글꼴을 덮는다
    if (/^(html|:root)(?![\w-])/i.test(one)) return one;
    if (/^(\*|::?(before|after|selection))/i.test(one)) return `main ${one}`; // 템플릿의 h1·p 초기화보다 앞서야 한다
    return LEAKY.test(one) ? `:where(.source-body) ${one}` : one;
  };
  return gap + mapped() + tail;
}

/** 페이지에 대한 선택자 → 스크롤을 맡은 .body-wrapper. body.modal-open 처럼 상태가 붙으면 그 상태일 때만 */
function toWrapper(selector) {
  const one = selector.trim();
  const [, before = "", mods] = BODY.exec(one) ?? [];
  if (mods === undefined) return /^(html|:root)$/i.test(one) ? ".body-wrapper" : `${one} .body-wrapper`;
  const outer = /^(html|:root)?[\s>]*$/i.test(before) ? "" : `${before.replace(/[\s>]+$/, "")} `;
  return `${outer}.body-wrapper${mods ? `:has(> main > .source-body${mods})` : ""}`;
}

/**
 * html·body 규칙 옮기기. 템플릿에서는 .body-wrapper 가 스크롤하고 .source-body 가 배경과 글자색을 맡으므로
 * 스크롤에 관한 것과 스크롤 잠금은 .body-wrapper 로, html 의 글꼴은 .source-body 로, html 의 배경은 본문 양옆까지 깔리게
 * 바깥의 <main> 으로 보내고, 템플릿이 정하는 높이는 뺀다
 */
function mapPageRule(selectors, rule) {
  const close = rule.endsWith("}") ? "}" : "";
  const inner = rule.slice(0, rule.length - close.length).replace(/\/\*[\s\S]*?\*\//g, "");
  const take = (text, names) => {
    const taken = [];
    const left = text.replace(new RegExp(`(?<=^|[;{])(\\s*)(${names})\\s*:\\s*((?:url\\([^)]*\\)|"[^"]*"|'[^']*'|[^;}])*);?`, "gi"), (all, space, name, value) => {
      if (/^position$/i.test(name) && !/^(fixed|absolute)/i.test(value)) return all;
      if (/^height$/i.test(name) && !/^(auto|100%|[\d.]+[dsl]?vh)/i.test(value)) return all;
      taken.push([name.toLowerCase(), value.trim()]);
      return space;
    });
    return { left, taken };
  };
  const { left, taken } = take(inner, "overflow(?:-[xy])?|height|position|scroll-behavior|scroll-snap-type|scroll-padding(?:-top)?");
  const kept = left.replace(/(min-height\s*:\s*)100(?:[dsl]?vh|%)/gi, "$1var(--screen-h)");
  const moved = "background(?:-[a-z]+)*|font-family"; // 글자색은 <html> 에 두면 본문까지 물려받는다
  // font 줄임꼴은 rem 의 기준이라 <html> 에도 남긴다. 본문 상자에서는 글꼴 이름만 쓰고 크기·굵기는 <html> 에서 물려받는다
  const onlyFamily = ["size", "weight", "style"].map((name) => [`font-${name}`, "inherit"]).concat([["line-height", "inherit"]]);
  const forHtml = { left: take(kept, moved).left, taken: take(kept, `${moved}|font`).taken.flatMap((one) => (one[0] === "font" ? [one, ...onlyFamily] : [one])) };
  const isBody = (one) => BODY.test(one.trim());
  const groups = [];
  const add = (list, text) => {
    if (!list.length) return;
    const last = groups.at(-1);
    if (last?.text === text) last.list.push(...list);
    else groups.push({ list: [...list], text });
  };
  const pages = selectors.filter(isPageRule);
  const [htmls, bodies] = [pages.filter((one) => !isBody(one)), pages.filter(isBody)];
  add(htmls, forHtml.left);
  add(bodies, /(?<![\w-])height\s*:/i.test(kept) ? `min-height:0;${kept}` : kept); // 정해진 높이(500px)는 .source-body 의 최소 높이보다 앞선다
  add(selectors.filter((one) => !isPageRule(one)), inner);
  const tidy = (declarations) => declarations.map((d) => d.join(":")).join(";");
  const extra = [];
  // html.dark 처럼 상태가 붙은 것은 그 상태일 때만. 우선순위는 0 으로 두어 원본의 body 글꼴이 이긴다
  const onBody = htmls.map((one) => (/^(html|:root)$/i.test(one.trim()) ? ":where(.source-body)" : `:where(${one.trim()} .source-body)`));
  const isBackground = ([name]) => name.startsWith("background");
  const [backgrounds, texts] = [forHtml.taken.filter(isBackground), forHtml.taken.filter((one) => !isBackground(one))];
  if (backgrounds.length && htmls.length) extra.push(`${[...new Set(htmls.map((one) => `${one.trim()} .body-wrapper > main`))].join(",")}{${tidy(backgrounds)}}`);
  if (texts.length && htmls.length && !bodies.length) extra.push(`${[...new Set(onBody)].join(",")}{${tidy(texts)}}`);
  const scrolls = taken.filter(([name]) => name.startsWith("scroll-"));
  if (scrolls.length) extra.push(`${[...new Set(pages.map(toWrapper))].join(",")}{${tidy(scrolls)}}`);
  const locks = taken.filter(([name]) => name.startsWith("overflow"));
  const stateful = pages.map(toWrapper).filter((one) => one !== ".body-wrapper");
  if (locks.length && stateful.length) extra.push(`${[...new Set(stateful)].join(",")}{${tidy(locks)}}`);
  return groups.map(({ list, text }) => `${list.map(mapSelector).join(",")}{${text}`).join("}\n") + close + extra.map((one) => `\n${one}`).join("");
}

/** 원본 CSS 를 템플릿 본문 안에서 똑같이 먹히게 바꾼다 */
function moveCss(css) {
  let out = "";
  let at = 0;
  const skipTo = (i) => {
    // 주석·따옴표는 건너뛰고 다음 글자 위치를 준다
    if (css[i] === "\\") return i + 2; // .content-\[\"\"\]
    if (css.startsWith("/*", i)) return (css.indexOf("*/", i + 2) + 1 || css.length) + 1;
    if (css[i] === '"' || css[i] === "'") {
      let end = i + 1;
      while (end < css.length && css[end] !== css[i]) end += css[end] === "\\" ? 2 : 1;
      return end + 1;
    }
    return i + 1;
  };
  for (let i = 0; i < css.length; ) {
    if (css[i] === ";" || css[i] === "}") {
      out += css.slice(at, ++i);
      at = i;
    } else if (css[i] === "{") {
      const [, space, prelude] = /^((?:\s|\/\*[\s\S]*?\*\/)*)([\s\S]*)$/.exec(css.slice(at, i));
      const isGroup = /^@(media|supports|layer|container)\b/i.test(prelude);
      out += space;
      at = ++i;
      if (isGroup) out += `${prelude}{`;
      if (isGroup) continue; // 안쪽 규칙도 같은 방법으로 본다
      for (let depth = 1; i < css.length && depth; ) {
        if (css[i] === "{") depth++;
        else if (css[i] === "}") depth--;
        i = skipTo(i);
      }
      const rule = css.slice(at, i);
      const selectors = splitSelectors(prelude);
      if (prelude.startsWith("@")) out += `${prelude}{${rule}`;
      else if (selectors.some(isPageRule) && !rule.includes("{")) out += mapPageRule(selectors, rule);
      else out += `${selectors.map(mapSelector).join(",")}{${rule}`;
      at = i;
    } else i = skipTo(i);
  }
  return out + css.slice(at);
}

/**
 * 템플릿의 초기화(여백·글머리표·링크 밑줄 …)를 본문 안에서만 브라우저 기본값으로 되돌린다. 원본 스타일은 이 뒤에 온다.
 * isolation 은 z-index:-1 로 깐 배경(캔버스·그라데이션 층)이 본문 배경 뒤로 숨지 않게, 바이라인의 z-index 는 원본의 팝업 아래에 있게 한다
 */
/** 한국일보 헤더·추천 카드·바이라인은 원본이 !important 로 글꼴을 정해도 기본 글꼴로 */
const HK_PARTS = ":is(interactive-header,interactive-recommend,#hk-common-byline,.byline:has(> .share-tools))";
const HK_FONT = `${HK_PARTS},${HK_PARTS} :not(svg,svg *){font-family:var(--font-base) !important}`;

const RESTORE_CSS = `${HK_FONT}
:where(.source-body){box-sizing:revert;display:flow-root;min-height:var(--screen-h);margin:8px;isolation:isolate;scroll-margin-top:var(--gnb-h)}
.body-wrapper > main{display:flow-root}
body{color:inherit}
.body-wrapper > .byline{z-index:-1}
:where(.source-body) *{box-sizing:revert}
:where(.source-body) :is(h1,h2,h3,h4,h5,h6,p,ul,ol){margin:revert;padding:revert;list-style:revert}
:where(.source-body) a{color:revert;text-decoration:revert}
:where(.source-body) :is(input,button,select){font:revert;cursor:revert}
:where(.source-body) :is(input,button,select,textarea){font-family:var(--font-base)}
:where(.source-body) label{cursor:revert}
:where(.source-body) img{max-width:revert}
:where(.source-body) .hidden{position:revert;width:revert;height:revert;overflow:revert;clip:revert}`;

/**
 * 브라우저 안에서 실행: 화면 바탕에 깔리는 색과 그 위에서 읽히는 글자색.
 * 브라우저는 <html> 에 배경이 있으면 그것을, 없으면 <body> 의 배경을 화면 전체에 칠한다. boxes 는 그 차례이고 마지막이 본문이다
 */
function readPageColors(boxes = [document.documentElement, document.body]) {
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const read = (color, under) => {
    context.clearRect(0, 0, 1, 1);
    for (const one of [under, color].filter(Boolean)) {
      context.fillStyle = one;
      context.fillRect(0, 0, 1, 1);
    }
    return [...context.getImageData(0, 0, 1, 1).data];
  };
  const lightness = (rgb) => rgb.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0.05);
  const isReadable = (one, other) => Math.max(lightness(one), lightness(other)) / Math.min(lightness(one), lightness(other)) >= 4.5;
  const isBright = (rgb) => lightness(rgb) > 0.23;
  const styles = boxes.map((el) => getComputedStyle(el));
  const alphaOf = (style) => read(style.backgroundColor)[3] / 255;
  const box = styles.findIndex((style) => style.backgroundImage !== "none" || alphaOf(style));
  const image = box < 0 || styles[box].backgroundImage === "none" ? "" : styles[box].backgroundImage;
  const alpha = box < 0 ? 0 : alphaOf(styles[box]);
  const first = /\b(?:rgba?|hsla?|okl(?:ab|ch)|l(?:ab|ch)|color)\([^()]*\)/.exec(image)?.[0];
  let bg = read(alpha ? styles[box].backgroundColor : first, "#fff").slice(0, 3);
  const text = read(styles.at(-1).color, "#fff").slice(0, 3);
  // 사진이나 반투명 덮개만 있으면 색을 알 수 없다. 글자가 읽히지 않는 색이면 글자색을 믿고 반대로 본다
  const isGuess = image && !alpha && (!first || read(first)[3] < 255);
  if (isGuess && !isReadable(bg, text)) bg = isBright(text) ? [17, 17, 17] : [255, 255, 255];
  const hex = (rgb) => "#" + rgb.map((c) => c.toString(16).padStart(2, "0")).join("");
  return {
    box, // 배경을 정한 상자의 차례. 아무도 정하지 않았으면 -1
    bg: hex(bg),
    text: isReadable(bg, text) ? hex(text) : isBright(bg) ? "#111111" : "#ffffff",
    hasColor: alpha > 0,
    hasImage: image !== "",
    isSeeThrough: alpha ? alpha < 1 : !image.includes("url(") && /rgba\(|\/ [\d.]+%?\)/.test(image),
  };
}

/** 옮긴 스크립트가 쓰는 이름. 문자열이나 onclick="…" 안에서도 깨지지 않게 따옴표 없는 짧은 이름으로 바꿔 넣는다 */
const PAGE_BRIDGE = `window.hkPage = {
  get scroller() { return document.querySelector(".body-wrapper"); }, // 스크롤하는 상자
  get body() { return document.querySelector(".body-wrapper > main > :first-child"); }, // 원본의 body
};
// 헤더 자리·본문 양옆·바이라인의 바탕을 원본의 배경색에 맞춘다. 어두운 화면 단추처럼 나중에 바뀌는 색도 따라간다
(() => {
  const root = document.documentElement;
  ${readPageColors}
  document.addEventListener("DOMContentLoaded", () => {
    const { body } = hkPage;
    const main = body.parentElement;
    const apply = () => {
      if (!body.classList.contains("source-body")) body.classList.add("source-body"); // className = "dark" 처럼 통째로 바꿨을 때
      const { box, bg, text, hasColor } = readPageColors([root, main, body]);
      // <html> 에 직접 붙은 배경(클래스·스크립트)은 템플릿에 가려지므로 <main> 에 칠한다
      const own = getComputedStyle(root);
      for (const name of ["Color", "Image", "Size", "Position", "Repeat", "Attachment"]) main.style["background" + name] = box === 0 ? own["background" + name] : "";
      // 배경을 정하지 않았으면 브라우저의 바탕색, 그라데이션·사진뿐이면 project-style 에 적어 둔 색
      const colors = box < 0 ? ["Canvas", "CanvasText"] : hasColor ? [bg, text] : ["", ""];
      ["--bg-base", "--font-col-base"].forEach((name, i) => root.style.getPropertyValue(name) === colors[i] || root.style.setProperty(name, colors[i]));
    };
    apply();
    const observer = new MutationObserver(apply);
    for (const el of [root, body]) {
      observer.observe(el, { attributes: true });
      el.addEventListener("transitionend", (event) => event.target === el && apply());
    }
    for (const type of ["load", "resize", "change"]) addEventListener(type, apply);
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      root.style.removeProperty("--bg-base"); // 이름이 같아도(Canvas) 색은 바뀌었으므로 다시 적어 헤더에 알린다
      apply();
    });
  });
})();`;
const SCROLLER = "hkPage.scroller";
const SOURCE_BODY = "hkPage.body";

/** 스크립트가 요소를 찾는 선택자를 본문 안으로 좁힌다 — "button" 은 공유 버튼까지, "main" 은 템플릿의 <main> 을 찾는다 */
function mapQuery(selector) {
  if (/[<`]|\$\{/.test(selector)) return selector;
  return splitSelectors(selector)
    .map((part) => {
      const [, gap, one, tail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(part);
      if (/^body(?![\w-])/i.test(one)) return `${gap}.source-body${one.slice(4)}${tail}`;
      const isOutside = /^(html|head|script|link|meta|style|title)(?![\w-])/i.test(one);
      return LEAKY.test(one) && !isOutside ? `${gap}.source-body ${one}${tail}` : part;
    })
    .join(",");
}

/** 원본에서 $ 가 jQuery 가 아니라 직접 만든 함수인가 (const $ = (id) => document.getElementById(id)) */
const definesDollar = (js) => /\b(?:const|let|var|function)\s+\$\s*(?:=|\()|,\s*\$\s*=\s*(?:\(|function|document|\w+\s*=>)/.test(js);

/**
 * 원본 스크립트의 창 스크롤을 .body-wrapper 로, body 를 .source-body 로 바꾼다.
 * 뜻이 분명한 것만 바꾸고 나머지는 prepare.js 의 할 일 목록에 남긴다
 */
function moveJs(js, { hasOwnDollar = definesDollar(js) } = {}) {
  const page = "document\\.(?:documentElement|body|scrollingElement)";
  const swap = (text, re, to) => text.replace(typeof re === "string" ? new RegExp(re, "g") : re, to);
  let out = js;
  out = swap(out, /(?<![.\w$])(?:(?:window|document)\.)?(addEventListener|removeEventListener)(\(\s*["']scroll["'])/g, `${SCROLLER}.$1$2`);
  out = swap(out, /\b(?:window|document)\.onscroll\b/g, `${SCROLLER}.onscroll`);
  out = swap(out, /\bwindow\.(?:scrollY|pageYOffset)\b/g, `${SCROLLER}.scrollTop`);
  out = swap(out, /\bwindow\.(scrollTo|scrollBy)\(/g, `${SCROLLER}.$1(`);
  out = swap(out, /\bwindow\.scroll\(/g, `${SCROLLER}.scrollTo(`);
  out = swap(out, `(\\{[^{}=]*\\bscroll(?:Top|Height)\\b[^{}=]*\\}\\s*=\\s*)${page}\\b(?!\\.)`, `$1${SCROLLER}`);
  out = swap(out, `\\b${page}\\.(scrollTop|scrollHeight)\\b`, `${SCROLLER}.$1`);
  out = swap(out, /\bdocument\.scrollingElement\b/g, SCROLLER);
  out = swap(out, /\bdocument\.(?:body|documentElement)\.style\.(overflow(?:Y)?)\b/g, `${SCROLLER}.style.$1`);
  out = swap(out, /\$\(\s*["'](?:html\s*,\s*body|body\s*,\s*html|html|body)["']\s*\)(?=(?:\.stop\([^)]*\))?\.(?:animate|scrollTop)\()/g, `$$(${SCROLLER})`);
  out = swap(out, /\$\(\s*(?:window|document)\s*\)(\.(?:scrollTop\(|scroll\(|(?:on|off|trigger)\(\s*["']scroll["']))/g, `$$(${SCROLLER})$1`);
  out = swap(out, /\$\(\s*document\s*\)\.height\(\)/g, `${SCROLLER}.scrollHeight`);
  out = swap(out, /(\bdocument\.querySelector(?:All)?\(\s*)(["'])((?:(?!\2)[^\\\n])*)\2/g, (_, head, quote, selector) => head + quote + mapQuery(selector) + quote);
  if (!hasOwnDollar) out = swap(out, /((?<![\w$.])(?:\$|jQuery)\(\s*)(["'])((?:(?!\2)[^\\\n])*)\2(?=\s*[),])/g, (_, head, quote, selector) => head + quote + mapQuery(selector) + quote);
  out = swap(out, /\bdocument\.getElementsByTagName\(\s*["']body["']\s*\)\[0\]/gi, SOURCE_BODY);
  out = swap(out, /\bdocument(\.getElementsByTagName\(\s*["'](?!html|head|script|link|meta|style|title))/gi, `${SOURCE_BODY}$1`);
  return swap(out, /\bdocument\.body\b/g, SOURCE_BODY);
}

/** 한 줄로 압축한 코드인가. 길기만 한 자료 줄(const DATA=[…])은 코드가 아니다 */
function isMinified(text) {
  const isCode = (line) => (line.match(/\bfunction\b|=>|\breturn\b|\bif\s*\(|&&|\|\|/g) ?? []).length > line.length / 300;
  const packed = text.split("\n").filter((line) => line.length > MINIFIED_LINE && isCode(line));
  return packed.reduce((sum, line) => sum + line.length, 0) > text.length / 2;
}

/** 원본의 코드를 한데 모은다 — html, 인라인 스크립트·스타일, 함께 쓰는 .js·.css */
function readCode(entry) {
  const root = path.dirname(entry);
  const html = readText(entry);
  const { tags } = scanTags(html);
  const resolve = makeResolver(root);
  const local = (list, attr) => list.map((t) => t.attrs[attr] && !/^(https?:)?\/\//i.test(t.attrs[attr]) && resolve(t.attrs[attr])).filter(Boolean);
  const scripts = tags.filter((t) => t.name === "script");
  const styles = tags.filter((t) => t.name === "link" && /stylesheet/i.test(t.attrs.rel ?? ""));
  const files = (list) => list.map((f) => ({ name: f.name, text: readText(f.file) }));
  return {
    root, html, tags,
    remote: [...scripts.map((t) => t.attrs.src), ...styles.map((t) => t.attrs.href)].filter((u) => /^(https?:)?\/\//i.test(u ?? "")),
    js: [...scripts.filter((t) => !t.attrs.src).map((t) => ({ name: path.basename(entry), text: t.content })), ...files(local(scripts, "src"))],
    css: [...tags.filter((t) => t.name === "style").map((t) => ({ name: path.basename(entry), text: t.content })), ...files(local(styles, "href"))],
  };
}

/** 옮겨 심기(move)와 덧붙이기(keep) 중 무엇이 원본을 덜 바꾸는가. 이유가 하나라도 있으면 keep */
function chooseMode(code, seen) {
  const js = code.js.map((s) => s.text).join("\n");
  const libs = [...code.remote, ...code.js.map((s) => s.name)].join("\n");
  const reasons = [];
  if (seen && seen.renderedLength > 200 && seen.staticLength < seen.renderedLength * 0.4) reasons.push(`화면의 글을 스크립트가 그립니다 (HTML 에 적힌 글 ${seen.staticLength}자 / 화면 ${seen.renderedLength}자)`);
  if (/id=["'](root|app|__next|svelte)["'][^>]*>\s*<\/div>/i.test(code.html)) reasons.push("React·Vue 같은 도구로 빌드한 페이지입니다");
  if (seen?.canvasRatio >= 0.5) reasons.push("화면의 절반 이상이 캔버스(게임·3D)입니다");
  if (/three(\.module)?(\.min)?\.js|\/three@|pixi|phaser|babylon|\bp5(\.min)?\.js|\/p5@|unity/i.test(libs)) reasons.push("게임·3D 라이브러리를 씁니다");
  if (/\bpin\s*:\s*(true|["'`.\w])|\bscrub\s*:/.test(js) && /ScrollTrigger/.test(js + libs)) reasons.push("스크롤에 맞춰 화면을 고정하거나 움직입니다 (GSAP ScrollTrigger)");
  const scrollLib = /(fullpage|lenis|locomotive|scrollmagic|skrollr|\baos\b|scrollama)/i.exec(libs)?.[1];
  if (scrollLib) reasons.push(`창 스크롤에 맞춘 라이브러리를 씁니다 (${scrollLib})`);
  if (/@tailwindcss\/browser|tailwindcss@4/i.test(libs) || code.css.some((c) => /@layer\s+[\w-]+\s*\{/.test(c.text))) reasons.push("스타일을 층(@layer)으로 나눈 페이지라 템플릿의 기본 스타일에 밀립니다 (Tailwind 4 등)");
  if (/cdn\.tailwindcss\.com/i.test(libs) || /type=["']text\/tailwindcss["']/i.test(code.html)) reasons.push("스타일을 클래스 이름으로 만들어 내는 페이지입니다 (Tailwind CDN)");
  if (code.css.some((c) => /(?:^|[\s,{}]|html|:root)\[\s*data-theme\b/.test(c.text))) reasons.push("<html data-theme> 으로 화면 색을 바꿉니다. 템플릿이 헤더 색을 같은 이름으로 적어 원본의 값을 덮습니다");
  if (seen?.isBackgroundWider) reasons.push("배경이 본문 밖까지 번지거나 비칩니다. 옮기면 양옆이나 바탕의 색이 달라집니다 (좁은 본문에 깐 그라데이션·무늬, 반투명 배경)");
  const own = code.js.filter((s) => !LIBRARY_FILE.test(s.name));
  const lines = own.filter((s) => !isMinified(s.text)).reduce((sum, s) => sum + s.text.split("\n").filter((l) => l.trim()).length, 0);
  if (lines > LONG_SCRIPT_LINES) reasons.push(`직접 쓴 스크립트가 깁니다 (${lines}줄)`);
  const minified = own.filter((s) => isMinified(s.text) && s.text.length > 30000);
  if (minified.length) reasons.push(`읽어서 고칠 수 없는 압축된 스크립트가 있습니다 (${minified.map((s) => s.name).join(", ")})`);
  return { mode: reasons.length ? "keep" : "move", reasons };
}

module.exports = {
  TEXT_FILE, FONT_FILE, NOT_PAGE_FILE, LIBRARY_FILE, FOREIGN_SCRIPT, listSource, listResults, findEntries, isTemplatePage, makeResolver, fixRef, fixRefs, fixImports, findComposedPaths, matchesComposed, fixBuildBase,
  fixFonts, mapFontFamily, PRETENDARD_CSS, NAMES_PRETENDARD, makeVarRenamer, moveCss, moveJs, definesDollar, RESTORE_CSS, HK_FONT, PAGE_BRIDGE, readPageColors, isMinified, readCode, chooseMode,
};
