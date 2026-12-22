/**
 * html.js — index.html 을 글자 위치 그대로 읽는 최소 스캐너 (외부 의존성 없음)
 *
 * 원본의 글자를 바꾸지 않고 필요한 자리만 고치려고 파서로 다시 쓰지 않는다. 다른 스크립트가 함께 쓴다.
 */

const TAG = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
const RAW_TEXT = new Set(["script", "style", "title", "textarea"]); // 안의 < 를 태그로 보지 않는 요소

const decode = (s) =>
  (s ?? "").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();
const escapeText = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttr = (s) => escapeText(s).replace(/"/g, "&quot;");

function readAttrs(source) {
  const attrs = {};
  for (const m of source.matchAll(/([^\s=/"'>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    const name = m[1].toLowerCase();
    if (!(name in attrs)) attrs[name] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return attrs;
}

/** 여는 태그 목록. content·elementEnd 는 script·style·title·textarea 에만 있다 */
function scanTags(html) {
  const tags = [];
  const closes = [];
  TAG.lastIndex = 0;
  for (let m; (m = TAG.exec(html)); ) {
    if (!m[2]) continue; // 주석
    const name = m[2].toLowerCase();
    if (m[1]) {
      closes.push({ name, start: m.index, end: TAG.lastIndex });
      continue;
    }
    const tag = { name, start: m.index, end: TAG.lastIndex, source: m[0], attrs: readAttrs(m[3]) };
    if (RAW_TEXT.has(name)) {
      const close = new RegExp(`</${name}\\s*>`, "gi");
      close.lastIndex = tag.end;
      const c = close.exec(html);
      tag.content = html.slice(tag.end, c ? c.index : html.length);
      tag.elementEnd = c ? close.lastIndex : html.length;
      TAG.lastIndex = tag.elementEnd;
    }
    tags.push(tag);
  }
  return { tags, closes };
}

/** [{start,end,text}] 를 뒤에서부터 적용한다. 같은 자리에 넣는 것은 준 순서를 지킨다 */
function applyEdits(source, edits) {
  return edits
    .map((e, i) => ({ ...e, i }))
    .sort((a, b) => b.start - a.start || b.i - a.i)
    .reduce((out, e) => out.slice(0, e.start) + e.text + out.slice(e.end), source);
}

/** 태그 글자 안의 속성 값 하나만 바꾼다. value 는 이미 이스케이프된 글자 */
const setAttr = (source, name, value) => source.replace(new RegExp(`(\\s${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*=\\s*)("[^"]*"|'[^']*'|[^\\s"'>]+)`, "i"), (_, head) => `${head}"${value}"`);

/** 공통 바이라인의 자리 { start, shareAt }. 원본에도 class="byline" 이 있을 수 있어 공유 버튼이 든 맨 뒤의 것을 고른다 */
function findByline(html) {
  const shareAt = html.lastIndexOf('<ul class="share-tools">');
  const start = [...html.slice(0, Math.max(shareAt, 0)).matchAll(/<(?:div|footer)\b[^>]*\bclass="byline"/g)].pop()?.index;
  return start === undefined ? null : { start, shareAt };
}

/** UTF-8 이 아니면 EUC-KR 로 읽는다 (예전 편집기로 저장한 페이지). Windows 의 줄바꿈(\r\n)은 \n 으로 맞춘다 — git 이 템플릿까지 바꿔 받는다 */
function readText(file) {
  const bytes = require("fs").readFileSync(file);
  const decodeAs = (name, options) => new TextDecoder(name, options).decode(bytes).replace(/\r\n/g, "\n");
  try {
    return decodeAs("utf-8", { fatal: true }); // 맨 앞의 BOM 도 여기서 떨어진다
  } catch {
    return decodeAs("euc-kr");
  }
}

module.exports = { scanTags, applyEdits, setAttr, findByline, decode, escapeText, escapeAttr, readText };
