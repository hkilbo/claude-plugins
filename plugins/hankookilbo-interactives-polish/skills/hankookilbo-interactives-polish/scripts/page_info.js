#!/usr/bin/env node
/**
 * page_info.js — 프로젝트에 지금 들어가 있는 값을 읽어 보여 준다 (외부 의존성 없음)
 *
 *   node page_info.js <프로젝트 폴더>
 *
 * "기사 키 들어갔어?", "공유 제목이랑 요약글 뭐로 들어갔어?", "이 페이지가 바깥 자료를 불러와?" 에 답할 때 쓴다.
 * pack.js 는 이 값으로 게재 요청문을 채운다. 올릴 파일 목록(listFiles)도 여기 한 곳에서 정한다.
 */

const fs = require("fs");
const path = require("path");
const { scanTags, decode, readText, findByline } = require("./html.js");

const NOT_UPLOADED = new Set(["node_modules", "qa-report", "compare-report", "brief.md", "brief.json", "Thumbs.db", "desktop.ini"]); // 점(.)으로 시작하는 것도 올리지 않는다
const PLACEHOLDER_KEY = "A0000000000000000000";
const SHARE_IMAGES = [
  { file: "share.jpg", width: 1200, height: 630, label: "페이스북·X" },
  { file: "share_kakao.jpg", width: 800, height: 800, label: "카카오톡" },
];

/** 글꼴을 내려받는 바깥 주소인가. 아이콘 글꼴(Font Awesome, Material Symbols …)은 글자 서체가 아니라서 뺀다 */
const FONT_SERVICE = /fonts\.(googleapis|gstatic)\.com|use\.typekit\.net|fonts\.adobe\.com|webfontworld|spoqa|cdn\.jsdelivr\.net\/[^"')\s]*(?:font|pretendard|noto|nanum|suit)[^"')\s]*/i;
const ICON_FONT = /font[- ]?awesome|material[-+ ]symbols|icon|glyph/i;
const isTextFontUrl = (url) => FONT_SERVICE.test(url) && !ICON_FONT.test(url);

/** 올리는 파일만 — [{ file(절대 경로), name(폴더 안 경로, / 구분), size }] */
function listFiles(rootDir, dir = rootDir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith(".") || NOT_UPLOADED.has(entry.name)) return [];
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return listFiles(rootDir, file);
    return entry.isFile() ? [{ file, name: path.relative(rootDir, file).split(path.sep).join("/"), size: fs.statSync(file).size }] : [];
  });
}

function readJpegSize(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 4 || buf.readUInt16BE(0) !== 0xffd8) return null;
  for (let i = 2; i + 9 < buf.length; ) {
    if (buf[i] !== 0xff) return null;
    const m = buf[i + 1];
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }; // SOFn: 길이(2) 정밀도(1) 높이(2) 너비(2)
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}

const COMMON_HOST = /(^|\.)(hankookilbo\.com|kakaocdn\.net|googletagmanager\.com|w3\.org|schema\.org|facebook\.com|twitter\.com|x\.com)$/i;
const LIBRARY_HOST = /(^|\.)(jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|esm\.(sh|run)|tailwindcss\.com|code\.jquery\.com|ajax\.googleapis\.com|d3js\.org|plot\.ly|gstatic\.com|fonts\.googleapis\.com)$/i;
const TRACKER_URL = /\/\/([\w-]+\.)*(google-analytics\.com|analytics\.google\.com|doubleclick\.net|facebook\.net)\/|\/ads\/ga-audiences/i; // 한국일보 통계가 부르는 주소
const DATA_CALL = /(?:fetch|axios(?:\.\w+)?|(?:d3\.)?(?:json|csv|tsv|xml|text)|\.open\(\s*["'`]\w+["'`]\s*,|\.src\s*=|\.load(?:Data)?|EventSource|WebSocket)\s*\(?\s*["'`]((?:https?|wss?):\/\/[^"'`\s$]+)/gi;
const DATA_URL = /(?:https?|wss?):\/\/[^"'`\s\\)<>]*(?:docs\.google\.com|script\.google\.com|sheets\.googleapis|firebase|supabase|airtable|api\.|\/api\/|\.json|\.csv|\.geojson|\{z\}|youtube\.com|vimeo\.com)[^"'`\s\\)<>]*/gi;

/** 페이지 바깥에서 불러오는 자료의 주소. 공통 스크립트·라이브러리·그냥 링크(<a>)는 뺀다 */
function findExternalData(rootDir) {
  const urls = new Set();
  for (const { file, name, size } of listFiles(rootDir)) {
    if (!/\.(html?|css|m?js)$/i.test(name) || size > 10 * 1024 * 1024) continue;
    const text = readText(file);
    if (/\.html?$/i.test(name))
      for (const { name: tag, attrs } of scanTags(text).tags)
        if (["script", "img", "iframe", "video", "audio", "source", "embed", "object"].includes(tag)) for (const url of [attrs.src, attrs.poster, attrs.data]) url && urls.add(url.replace(/^\/\//, "https://"));
    for (const m of text.matchAll(DATA_CALL)) urls.add(m[1]);
    for (const m of text.matchAll(DATA_URL)) urls.add(m[0]);
    for (const m of text.matchAll(/url\(\s*["']?(https?:\/\/[^"')]+)/gi)) urls.add(m[1]);
  }
  // 화면 검사 때 실제로 불러온 주소도 합친다 — 스크립트가 만들어 낸 주소는 글자만 봐서는 모른다
  const report = path.join(rootDir, "qa-report", "report.json");
  if (fs.existsSync(report)) for (const url of JSON.parse(fs.readFileSync(report, "utf-8")).externalRequests ?? []) urls.add(url);
  const hosts = new Map();
  for (const url of urls) {
    const host = /^(?:https?|wss?):\/\/([^/:?#]+)/i.exec(url)?.[1];
    if (host && !TRACKER_URL.test(url) && !COMMON_HOST.test(host) && !LIBRARY_HOST.test(host) && !/^(localhost|127\.)/.test(host) && !hosts.has(host)) hosts.set(host, url);
  }
  return [...hosts].map(([host, example]) => ({ host, example }));
}

function readInfo(rootDir) {
  const html = readText(path.join(rootDir, "index.html"));
  const { tags } = scanTags(html);
  const meta = (key) => decode(tags.find((t) => t.name === "meta" && (t.attrs.name === key || t.attrs.property === key))?.attrs.content);
  const byline = html.slice(findByline(html)?.start ?? html.length);
  const url = meta("og:url");
  const key = meta("hk:nw_newsid");
  return {
    title: decode(tags.find((t) => t.name === "title")?.content),
    description: meta("description"),
    url,
    slug: /\/interactive\/([^/]+)\/$/.exec(url)?.[1] ?? "",
    newsId: /^A\d{19}$/.test(key) && key !== PLACEHOLDER_KEY ? key : null,
    postDate: decode(/class="post-date"[^>]*>\s*(?:Posted by\s*)?([^<]*)/.exec(byline)?.[1]),
    byline: [...byline.matchAll(/<dt>([^<]*)<\/dt>\s*<dd>([^<]*)<\/dd>/g)].map((m) => `${decode(m[1])} ${decode(m[2])}`),
    shareImages: SHARE_IMAGES.map((spec) => {
      const file = path.join(rootDir, spec.file);
      const size = fs.existsSync(file) ? readJpegSize(file) : null;
      return { ...spec, ok: size?.width === spec.width && size?.height === spec.height };
    }),
    external: findExternalData(rootDir),
    totalBytes: listFiles(rootDir).reduce((sum, f) => sum + f.size, 0),
  };
}

function main() {
  const rootDir = process.argv[2];
  if (!rootDir || !fs.existsSync(path.join(rootDir, "index.html"))) {
    console.error("사용법: node page_info.js <프로젝트 폴더>");
    process.exit(1);
  }
  const info = readInfo(rootDir);
  const lines = [
    ["공유 제목", info.title],
    ["요약글", `${info.description} (${info.description.length}자)`],
    ["주소", info.url],
    ["게시일", info.postDate],
    ["바이라인", info.byline.join(" / ") || "이름 없음"],
    ["기사 키", info.newsId ?? "아직 없음"],
    ...info.shareImages.map((s) => [`공유 이미지 ${s.width}×${s.height} (${s.label})`, s.ok ? `있음 — ${s.file}` : "없음"]),
    ["외부 자료 연결", info.external.length ? info.external.map((e) => `${e.host} (${e.example.length > 80 ? `${e.example.slice(0, 80)}…` : e.example})`).join(" / ") : "없음"],
    ["용량", `${(info.totalBytes / 1024 / 1024).toFixed(1)}MB`],
  ];
  for (const [label, value] of lines) console.log(`${label}: ${value}`);
}

module.exports = { FONT_SERVICE, ICON_FONT, isTextFontUrl, listFiles, readInfo, readJpegSize, findExternalData, SHARE_IMAGES, PLACEHOLDER_KEY };
if (require.main === module) main();
