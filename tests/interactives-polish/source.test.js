// node --test tests/interactives-polish/*.test.js   (브라우저를 쓰지 않는 빠른 시험)
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const PLUGIN = path.join(ROOT, "plugins", "hankookilbo-interactives-polish");
const SCRIPTS = path.join(PLUGIN, "skills", "hankookilbo-interactives-polish", "scripts");
const { moveCss, moveJs, fixFonts, fixRefs, isMinified, chooseMode, findComposedPaths } = require(path.join(SCRIPTS, "source.js"));
const { buildZip, readZip } = require(path.join(SCRIPTS, "pack.js"));
const { namePattern } = require(path.join(SCRIPTS, "images.js"));
const { findExternalData } = require(path.join(SCRIPTS, "page_info.js"));

test("원본 CSS 를 템플릿 본문 안으로 옮긴다", () => {
  const cases = [
    ["button{color:red}", ":where(.source-body) button{color:red}"],
    ["html,body{margin:0}\n:root{--a:1}", "html,.source-body{margin:0}\n:root{--a:1}"],
    [".hero h1, h2.big , .title:hover{a:b}", ".hero h1, :where(.source-body) h2.big , :where(.source-body) .title:hover{a:b}"],
    ["@media (max-width:800px){ p{x:y} .titlebar{z:1} }\na{b:c}", "@media (max-width:800px){ :where(.source-body) p{x:y} .titlebar{z:1} }\n:where(.source-body) a{b:c}"],
    ["@keyframes f{from{a:b}to{c:d}} li:is(.a,.b)::before{content:'}{'}", "@keyframes f{from{a:b}to{c:d}} :where(.source-body) li:is(.a,.b)::before{content:'}{'}"],
    ["/* p{ } */ @import url(a.css); p{b:url(x;y)}", "/* p{ } */ @import url(a.css); :where(.source-body) p{b:url(x;y)}"],
    [":root *,html.x *::before{a:b} html .c{a:b}", ":root :where(main) *,html.x :where(main) *::before{a:b} html .c{a:b}"],
    [String.raw`.c-\[\"\"\]{a:b} p{c:";}"}`, String.raw`.c-\[\"\"\]{a:b} :where(.source-body) p{c:";}"}`],
    ["*,*::before{box-sizing:border-box} main{a:b}", "main *,main *::before{box-sizing:border-box} :where(.source-body) main{a:b}"],
    // body 의 우선순위(요소 하나)를 지킨다
    ["body.dark p{c:d} body.dark{e:f} body>.x{g:h}", "div:where(.source-body).dark p{c:d} .source-body.dark{e:f} div:where(.source-body) >.x{g:h}"],
    [".dark body{a:b} html.x body p{c:d}", ".dark .source-body{a:b} html.x div:where(.source-body) p{c:d}"],
    [".card{ & p{a:b} } ul>li{c:d}", ".card{ & p{a:b} } :where(.source-body) ul>li{c:d}"],
    // 장식(::before)의 위치·높이는 지우지 않는다
    ["body::before{content:'';position:fixed;height:100%}", ".source-body::before{content:'';position:fixed;height:100%}"],
    // 페이지 높이와 스크롤은 템플릿이 맡는다. 주석 뒤에 있거나 다른 선택자와 섞여 있어도 마찬가지다
    ["body{height:100%;overflow-x:hidden;max-width:720px;min-height:100vh}", ".source-body{max-width:720px;min-height:var(--screen-h)}"],
    ["body{margin:0;/* 가로 막기 */overflow-x:hidden}", ".source-body{margin:0;}"],
    ["html,body,#wrap{height:100%;margin:0}", "html,.source-body{margin:0}\n#wrap{height:100%;margin:0}"],
    ["body{position:relative}", ".source-body{position:relative}"],
    ["body{height:500px}", ".source-body{min-height:0;height:500px}"],
    // 스크롤 설정과 잠금은 .body-wrapper 로
    ["html{scroll-behavior:smooth}", "html{}\n.body-wrapper{scroll-behavior:smooth}"],
    ["body.modal-open{overflow:hidden}", ".source-body.modal-open{}\n.body-wrapper:has(> main > .source-body.modal-open){overflow:hidden}"],
    ["html.lock{overflow:hidden}", "html.lock{}\nhtml.lock .body-wrapper{overflow:hidden}"],
    // html 의 배경은 .body-wrapper 에 가리므로 본문 상자로. 상태가 붙었으면 그 상태일 때만
    ["html.dark{background:#000;--c:1}", "html.dark{--c:1}\nhtml.dark .body-wrapper > main{background:#000}"],
    // 글꼴도 본문 상자로. font 줄임꼴은 rem 의 기준이라 <html> 에도 남는다
    ["html{font-family:Jua}", "html{}\n:where(.source-body){font-family:Jua}"],
    ["html{font:62.5%/1.4 Jua,serif;color:red}", "html{font:62.5%/1.4 Jua,serif;color:red}\n:where(.source-body){font:62.5%/1.4 Jua,serif;font-size:inherit;font-weight:inherit;font-style:inherit;line-height:inherit}"],
    ["html{font-family:Jua;font:16px Arial}", "html{font:16px Arial}\n:where(.source-body){font-family:Jua;font:16px Arial;font-size:inherit;font-weight:inherit;font-style:inherit;line-height:inherit}"],
    ["html,body{font:16px Jua}", "html,.source-body{font:16px Jua}"],
    ["html{background:url(data:image/png;base64,AA==);font-size:62.5%}", "html{font-size:62.5%}\nhtml .body-wrapper > main{background:url(data:image/png;base64,AA==)}"],
    [".bodytext{a:b} .panel{height:100%}", ".bodytext{a:b} .panel{height:100%}"],
    ["p{a:b", ":where(.source-body) p{a:b"],
  ];
  for (const [from, to] of cases) assert.equal(moveCss(from), to);
});

const PRETENDARD_LINK = "https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css";
test("원본의 글꼴은 그대로 두고 Pretendard 만 기본 글꼴로 잇는다", () => {
  const kept = [
    "a{font-family:'Nanum Myeongjo',serif}b{font-family:Arial,sans-serif !important}c{font-family:'Font Awesome 6 Free'}d{font-family:monospace}",
    ":root{--serif:'Gowun Batang',serif;--one:Jua}h1{font-family:var(--serif)}p{font:700 20px/1.2 'Jua',cursive}",
    "a{font-family:'Pretendard JP',sans-serif}b{font-family:'Pretendard-Bold'}i{font-family:MyPretendard}p::after{content:'Pretendard 체험'}",
    "@import url('https://fonts.googleapis.com/css2?family=A:wght@400;700');@import url(https://fonts.googleapis.com/css2?family=B:wght@400;700);@import 'own.css';@font-face{font-family:A;src:url(a.woff2)}p{a:b}",
    ...["static/pretendard-jp", "variable/pretendardvariable-jp-dynamic-subset.min", "variable/pretendardvariable-gov", "static/pretendard-std"].map((name) => `@import url(https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/${name}.css);`),
    `/* @import url("${PRETENDARD_LINK}") */h1{font-family:Gugi}`,
    ":root{--a:url(fonts/pretendard/a.png);--b:url(fonts/pretendard)}",
    // 문자열과 주석 속의 글은 글꼴이 아니다
    `p::after{content:"font-family: Pretendard, x"}/* p{font-family:Pretendard} it's */b{background:url(data:image/svg+xml;font-family:Pretendard;x)}`,
  ];
  for (const css of kept) assert.equal(fixFonts(css), css);
  const mapped = [
    // 이름만 바꾸고 뒤에 적힌 글꼴은 둔다
    ["a{font-family:Pretendard}b{font-family:'PretendardVariable',\"Noto Sans JP\",sans-serif !important}", "a{font-family:'Pretendard Variable'}b{font-family:'Pretendard Variable',\"Noto Sans JP\",sans-serif !important}"],
    ["h1{font-family:'Jua', pretendard, sans-serif}", "h1{font-family:'Jua', 'Pretendard Variable', sans-serif}"],
    ["p{font:700 clamp(1rem,2vw,3rem)/1.5 \"Pretendard\",sans-serif}b{font:16px/1.5\"Pretendard\"}", "p{font:700 clamp(1rem,2vw,3rem)/1.5 'Pretendard Variable',sans-serif}b{font:16px/1.5'Pretendard Variable'}"],
    [":root{--f:Pretendard,system-ui;--g:'Pretendard-Regular'}p{font-family:var(--h,Pretendard),serif}", ":root{--f:'Pretendard Variable',system-ui;--g:'Pretendard Variable'}p{font-family:var(--h,'Pretendard Variable'),serif}"],
    ["p{font-family:'Pretendard'/*x*/,serif}b{font-family:/* 본문 */Pretendard}", "p{font-family:'Pretendard Variable'/*x*/,serif}b{font-family:/* 본문 */'Pretendard Variable'}"],
    ["@import url('https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css');p{a:b}", "p{a:b}"],
    // Tailwind 의 클래스 이름에는 \\" 가 들어간다
    [`.before\\:content-\\[\\"\\"\\]:before{--tw-content:"";content:var(--tw-content)}.a{font-family:Pretendard,serif}.b{background:url("a.png")}`, `.before\\:content-\\[\\"\\"\\]:before{--tw-content:"";content:var(--tw-content)}.a{font-family:'Pretendard Variable',serif}.b{background:url("a.png")}`],
    [":root{--글꼴:Pretendard,serif}", ":root{--글꼴:'Pretendard Variable',serif}"],
    [`/* @import url(${PRETENDARD_LINK}) */ @import"${PRETENDARD_LINK}";@import url("a.css");h1{a:b}`, `/* @import url(${PRETENDARD_LINK}) */ @import url("a.css");h1{a:b}`],
    ["@font-face{font-family:Pretendard;src:url(p.woff2)}@font-face{font-family:'Jua';src:url(j.woff2)}", "@font-face{font-family:'Jua';src:url(j.woff2)}"],
  ];
  for (const [from, to] of mapped) assert.equal(fixFonts(from), to);
});

test("원본 폴더에 없는 글꼴 파일은 주소를 빼고, 하나도 없으면 선언을 빼고 알린다", () => {
  const files = { "fonts/a.woff": 1 };
  const missing = [];
  const fix = (css) => fixFonts(css, { fromDir: "css", resolve: (ref, dir) => files[path.posix.join(dir, ref.split("?")[0])], onMissing: (name) => missing.push(name) });
  assert.equal(
    fix(`@font-face{font-family:"A";src:url("../fonts/a.eot");src:local("A"),url("../fonts/a.eot?#iefix") format("embedded-opentype"),url(../fonts/a.woff) format("woff");font-weight:700}`),
    `@font-face{font-family:"A";src:local("A"),url(../fonts/a.woff) format("woff");font-weight:700}`,
  );
  const remote = "@font-face{font-family:C;src:url(data:font/woff2;charset=utf-8;base64,AA==) format('woff2'),url(//cdn.example.com/c.woff2)}";
  assert.equal(fix(remote), remote);
  assert.deepEqual(missing, []);
  assert.equal(fix(`@font-face{font-family:'B 글꼴';src:local("B"),url("file:///C:/Users/me/b.ttf")}p{a:b}`), "p{a:b}");
  assert.deepEqual(missing, ["B 글꼴"]);
  assert.equal(fix("@font-face{font-family:A;font-weight:700;src:url(b.woff)}"), "");
  assert.deepEqual(missing, ["B 글꼴", "A (굵기 700)"]);
  // 주석 속의 선언은 없는 것이고, 원본 폴더 밖의 파일은 있는지 알 수 없다
  for (const css of ["/* @font-face{font-family:Old;src:url(old.woff)} */", "@font-face{font-family:C;src:url(../../fonts/c.woff2)}"]) assert.equal(fix(css), css);
  assert.equal(missing.length, 2);
});

test("파일 주소를 실제 이름의 상대 경로로 바꾼다", () => {
  const files = { "사진/둘째.jpg": { name: "사진/둘째.jpg" }, "img/a.png": { name: "img/a.png" } };
  const resolve = (ref, dir) => files[path.posix.normalize(ref.startsWith("/") ? ref.slice(1) : path.posix.join(dir, ref)).split("?")[0].normalize("NFC").toLowerCase()] ?? null;
  assert.equal(fixRefs('<img src="/사진/둘째.JPG">', { resolve }), '<img src="사진/둘째.jpg">');
  assert.equal(fixRefs("a{b:url(/img/a.png?v=1)}", { resolve, fromDir: "css" }), "a{b:url(../img/a.png?v=1)}");
  assert.equal(fixRefs('<img src="./img/a.png"><img src="https://x.com/img/a.png">', { resolve }), '<img src="./img/a.png"><img src="https://x.com/img/a.png">');
});

test("srcset·따옴표 없는 속성·&quot; 로 감싼 url 의 파일도 찾는다", () => {
  const used = [];
  const resolve = (ref) => (/^img\//.test(ref) ? { name: ref } : null);
  fixRefs('<img srcset="img/a.webp 1x,img/b.webp 2x"><img src=img/c.jpg alt=x><i style="background:url(&quot;img/d.jpg&quot;)"></i><b style="background:url( img/e.jpg )"></b>', { resolve, onUse: (f) => used.push(f.name) });
  assert.deepEqual(used.sort(), ["img/a.webp", "img/b.webp", "img/c.jpg", "img/d.jpg", "img/e.jpg"]);
});

test("원본 스크립트의 창 스크롤과 body 를 템플릿에 맞춘다", () => {
  const [S, B] = ["hkPage.scroller", "hkPage.body"];
  const cases = [
    ['window.addEventListener("scroll", f)', `${S}.addEventListener("scroll", f)`],
    ["document.addEventListener('scroll', f)", `${S}.addEventListener('scroll', f)`],
    ['addEventListener("scroll", f); el.addEventListener("scroll", g)', `${S}.addEventListener("scroll", f); el.addEventListener("scroll", g)`],
    ["window.scrollY + window.pageYOffset", `${S}.scrollTop + ${S}.scrollTop`],
    ["window.scroll({top:0}); window.scrollTo(0,0)", `${S}.scrollTo({top:0}); ${S}.scrollTo(0,0)`],
    ["const {scrollTop, scrollHeight, clientHeight} = document.documentElement;", `const {scrollTop, scrollHeight, clientHeight} = ${S};`],
    ["document.documentElement.scrollHeight - innerHeight", `${S}.scrollHeight - innerHeight`],
    ["document.body.style.overflow = 'hidden'", `${S}.style.overflow = 'hidden'`],
    ["document.body.style.background = c; document.body.classList.add('dark'); document.body.append(x)", `${B}.style.background = c; ${B}.classList.add('dark'); ${B}.append(x)`],
    ["document.querySelectorAll('button, .card, body > section')", "document.querySelectorAll('.source-body button, .card, .source-body > section')"],
    ['document.querySelector("main"); document.querySelector("#a"); document.querySelector("meta[name=x]")', 'document.querySelector(".source-body main"); document.querySelector("#a"); document.querySelector("meta[name=x]")'],
    ["document.getElementsByTagName('li')", `${B}.getElementsByTagName('li')`],
    ["$('html, body').animate({scrollTop:0}); $(window).on('scroll', f); $('body').addClass('x'); $('<li>')", "$(hkPage.scroller).animate({scrollTop:0}); $(hkPage.scroller).on('scroll', f); $('.source-body').addClass('x'); $('<li>')"],
    // $ 를 직접 만들어 쓰면 선택자가 아닐 수 있으므로 건드리지 않는다
    ["const $ = (id) => document.getElementById(id); $('main')", "const $ = (id) => document.getElementById(id); $('main')"],
  ];
  for (const [from, to] of cases) assert.equal(moveJs(from), to);
});

test("문자열 안의 코드를 바꿔도 스크립트가 깨지지 않는다", () => {
  const sources = [
    `el.innerHTML = "<button onclick='window.scrollTo(0,0)'>위로</button>"`,
    `el.innerHTML = '<button onclick="window.scrollTo(0,0)">위로</button>'`,
    "el.innerHTML = `<button onclick=\"document.body.classList.add('a');$('html, body').animate({scrollTop:0})\">위로</button>`",
    `el.setAttribute("onclick","document.body.classList.remove('open')")`,
    `console.log("document.body 준비됨", $(document).height())`,
    `s = "window.addEventListener('scroll', f); document.getElementsByTagName('li')"`,
  ];
  for (const source of sources) {
    const quotes = (text) => text.replace(/[^"'`]/g, "");
    assert.doesNotThrow(() => new Function(moveJs(source)), moveJs(source));
    assert.ok(quotes(moveJs(source)).length <= quotes(source).length, source); // 따옴표를 더 넣지 않는다
  }
});

test("자료가 긴 줄과 압축된 코드를 구별한다", () => {
  assert.equal(isMinified(`const DATA=[${'{"name":"역","lat":37.1},'.repeat(300)}];\nwindow.addEventListener("scroll", f);`), false);
  assert.equal(isMinified("function a(b){return b&&c||d}var e=()=>a(1);if(e){}".repeat(60)), true);
});

test("Tailwind 는 원본에 덧붙이기로 정한다", () => {
  const code = (remote, html = "") => ({ html, remote, js: [], css: [] });
  assert.equal(chooseMode(code(["https://cdn.tailwindcss.com"])).mode, "keep");
  assert.equal(chooseMode(code([], '<style type="text/tailwindcss">')).mode, "keep");
  assert.equal(chooseMode(code(["https://cdn.jsdelivr.net/npm/chart.js"])).mode, "move");
  assert.equal(chooseMode(code([]), { isBackgroundWider: true }).mode, "keep");
  const withCss = (text) => chooseMode({ ...code([]), css: [{ name: "a.css", text }] }).mode;
  for (const css of ['[data-theme="dark"]{--c:#111}', "a{b:c}html[data-theme=dark] p{d:e}", ":root[data-theme=dark]{--c:#111}"]) assert.equal(withCss(css), "keep", css);
  for (const css of ["body[data-theme=dark]{a:b}", ".card[data-theme=dark]{a:b}"]) assert.equal(withCss(css), "move", css);
});

test("이름을 조합해 부르는 파일의 모양을 읽는다", () => {
  const cases = [
    ["`img/photo${i}.jpg`", "img/photo*.jpg"],
    ['"static/js/"+e+".js"', "static/js/*.js"],
    ['"img/"+String(i).padStart(3,"0")+".jpg"', "img/*.jpg"],
    ['"img/"+f(g(x))+"-"+names[i+1]+".PNG?v=2"', "img/*-*.png"],
    [String.raw`"<img src=\"img/"+i+".jpg\">"`, "img/*.jpg"],
    ["`img/photo${pad({n:i})}.jpg`", "img/photo*"],
    ["`img/photo${big?`_l`:`_s`}.jpg`", "img/photo*"],
    // 하위 폴더까지 조합
    ["`img/${c}/${n}.jpg`", "img/*/*.jpg"],
    ['"img/"+c+"/"+n+".jpg"', "img/*/*.jpg"],
    ['BASE = "img/" + city + "/"', "img/*/*"],
    // 확장자가 자료 쪽에 있으면 모르는 것으로 둔다. 뒤에 나오는 다른 파일의 확장자를 가져오지 않는다
    [`'<img src="img/'+d.f+'" alt="'+d.n+'"><img src="img/arrow.svg">'`, "img/*"],
    ['{src:"img/"+f, icon:"img/arrow.svg"}', "img/*"],
    ['t.src="img/"+e,t.alt="",n.src="img/arrow.svg"', "img/*"],
    ['const BASE = "img/"', "img/*"],
    // 파일 이름이 아닌 것
    ['"https://a.com/b/"; "img/a.jpg"; "/"; type("text/plain"); "Mon/Tue"'],
  ];
  for (const [code, ...want] of cases) assert.deepEqual(findComposedPaths(code), want, code);
});

test("사진 이름을 바꿀 때 비슷한 이름은 건드리지 않는다", () => {
  const text = '<img src="img/1.png"><img src="img/11.png"><img src="1.png"> url(map1.png) "아주 1.png"';
  assert.equal(text.replace(namePattern("1.png"), "1.jpg"), '<img src="img/1.jpg"><img src="img/11.png"><img src="1.jpg"> url(map1.png) "아주 1.png"');
});

test("한국일보 통계가 부르는 주소는 외부 자료가 아니다", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hk-external-"));
  try {
    fs.mkdirSync(path.join(root, "qa-report"));
    fs.writeFileSync(path.join(root, "index.html"), "<p>글</p>");
    const externalRequests = ["https://analytics.google.com/g/collect?v=2", "https://stats.g.doubleclick.net/g/collect", "https://www.google.co.kr/ads/ga-audiences?v=1", "https://docs.google.com/spreadsheets/d/1/pub?output=csv", "https://www.google.com/maps/embed?pb=1"];
    fs.writeFileSync(path.join(root, "qa-report", "report.json"), JSON.stringify({ externalRequests }));
    assert.deepEqual(findExternalData(root).map((e) => e.host), ["docs.google.com", "www.google.com"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("한글 이름이 든 zip 을 만들고 되읽는다", () => {
  const files = readZip(buildZip([{ name: "a/사진.txt".normalize("NFD"), data: Buffer.from("가나다") }]));
  assert.equal(files.get("a/사진.txt".normalize("NFC")).toString(), "가나다");
});

/** 02 원본을 옮긴 뒤 다 고친 것으로 만들고, tamper 로 문제를 심어 self_check 가 잡는지 본다 */
function checkTampered(tamper) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hk-check-"));
  try {
    const out = path.join(root, "test-page");
    fs.mkdirSync(out);
    fs.copyFileSync(path.join(__dirname, "fixtures", "05-external-data", "index.html"), path.join(root, "index.html"));
    fs.writeFileSync(path.join(out, "brief.json"), JSON.stringify({ source: "../index.html", mode: "move", title: "제목", description: "요약글", date: "2026. 12. 28", byline: [["취재", "홍길동 기자"]], newsId: "A2026122212340000001" }));
    assert.equal(spawnSync(process.execPath, [path.join(SCRIPTS, "prepare.js"), out]).status, 0);
    const page = path.join(out, "index.html");
    fs.writeFileSync(page, tamper(fs.readFileSync(page, "utf-8"), out) ?? fs.readFileSync(page, "utf-8"));
    return spawnSync(process.execPath, [path.join(SCRIPTS, "self_check.js"), out], { encoding: "utf8" }).stdout.split("\n").filter((l) => /^\s*✕/.test(l) && !/공유 이미지 share/.test(l));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
const inMain = (extra) => (html) => html.replace("</main>", `${extra}</main>`);
const addFonts = (html) => html.replace("</head>", '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Jua"><style>@font-face{font-family:A;src:url(a.woff2)}</style></head>');
const PROBLEMS = {
  "문제 없음": [(html) => html, 0],
  "없는 파일": [inMain('<img src="img/none.jpg" alt="">'), 1],
  "/ 로 시작하는 경로": [inMain('<img src="/img/none.jpg" alt="">'), 1],
  "http 자료": [inMain('<img src="http://example.com/a.jpg" alt="">'), 1],
  "원본의 글꼴": [(html, out) => (fs.writeFileSync(path.join(out, "a.woff2"), "1"), addFonts(html)), 0],
  "새로 만든 페이지의 다른 글꼴": [(html, out) => (fs.writeFileSync(path.join(out, "a.woff2"), "1"), addFonts(html).replace('id="source-reset"', 'id="reset"')), 3],
  "올릴 수 없는 파일": [(html, out) => void fs.writeFileSync(path.join(out, "run.py"), "1"), 1],
  "대소문자가 다른 파일": [(html, out) => (fs.writeFileSync(path.join(out, "A.jpg"), "1"), inMain('<img src="a.jpg" alt="">')(html)), 1],
  "주소와 폴더 이름이 다름": [(html) => html.replaceAll("/interactive/test-page/", "/interactive/other/"), 1],
  "다른 통계": [(html) => html.replace("</head>", '<script async src="https://www.googletagmanager.com/gtag/js?id=G-ABCDEF1234"></script></head>'), 1],
  "본문의 OOO 와 API 주소, 임베드 번호는 문제가 아님": [inMain('<p class="byline">첫 장</p><p class="title">장 제목</p><p>피해자 OOO 씨</p><div data-src="visualisation/15489312"></div><script>fetch(API + "/stations.json")</script>'), 0],
  "따옴표를 &quot; 로 적은 배경 사진": [(html, out) => (fs.writeFileSync(path.join(out, "b.gif"), "1"), inMain('<i style="background:url(&quot;b.gif&quot;)"></i>')(html)), 0],
  "없는 첨부 파일": [inMain('<a href="자료/a.pdf">a</a>'), 1],
  "바이라인 자리 값": [(html) => html.replace("홍길동 기자", "OOO 기자"), 1],
};
for (const [name, [tamper, count]] of Object.entries(PROBLEMS)) {
  test(`검사: ${name}`, () => {
    const bad = checkTampered(tamper);
    assert.equal(bad.length, count, bad.join("\n") || "잡지 못했다");
  });
}

const PIXEL = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
/** 작은 원본을 만들어 옮겨 본다. files 의 값이 null 이면 그림 파일 */
function convert(files, brief, use, { args = [], folder = "test-page" } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hk-convert-"));
  try {
    for (const [name, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      fs.writeFileSync(path.join(root, name), content ?? PIXEL);
    }
    const out = path.join(root, folder);
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, "brief.json"), JSON.stringify({ source: "../index.html", mode: "move", title: "제목", description: "요약글", date: "2026. 12. 28", byline: [["취재", "홍길동 기자"]], colors: { bg: "#ffffff", text: "#111111" }, ...brief }));
    const run = (script, ...rest) => spawnSync(process.execPath, [script, out, ...rest], { encoding: "utf8" });
    const { stdout, stderr, status } = run(path.join(SCRIPTS, "prepare.js"), ...args);
    const read = (name) => fs.readFileSync(path.join(out, name), "utf-8");
    use({
      root, out, status, log: stdout + stderr, read, again: (...rest) => run(path.join(SCRIPTS, "prepare.js"), ...rest),
      page: fs.existsSync(path.join(out, "index.html")) ? read("index.html") : "",
      names: fs.existsSync(out) ? fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(out, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join("/").normalize("NFC")).sort() : [],
      check: () => run(path.join(SCRIPTS, "self_check.js")).stdout,
      failures: () => run(path.join(SCRIPTS, "self_check.js")).stdout.split("\n").filter((l) => /^✕/.test(l) && !/공유 이미지 share/.test(l)),
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
const doc = (head, body = "<h1>제목</h1>", bodyAttrs = "", htmlAttrs = "") => `<!DOCTYPE html><html${htmlAttrs}><head><meta name="viewport" content="width=device-width"><title>원본</title>${head}</head><body${bodyAttrs}>${body}</body></html>`;

test("원본을 결과물로 잘못 잡으면 아무것도 바꾸지 않고 멈춘다", () => {
  const original = doc("", "<p>원본</p>");
  convert({ "page/index.html": original }, { source: "index.html" }, ({ status, read, root }) => {
    assert.equal(status, 1);
    assert.equal(read("index.html"), original);
    assert.ok(!fs.existsSync(path.join(root, "renamed")));
  }, { folder: "page", args: ["--slug", "renamed"] });
  convert({ "page/index.html": original, "index.html": original }, {}, ({ status, read }) => {
    assert.equal(status, 1);
    assert.equal(read("index.html"), original);
  }, { folder: "page" });
});

test("결과물 폴더에 다른 파일이 있으면 멈춘다", () => {
  const original = doc("", "<p>원본</p>");
  convert({ "index.html": original, "page/img/a.jpg": "사용자 사진", "page/인터뷰.txt": "x" }, {}, ({ status, read, log }) => {
    assert.equal(status, 1);
    assert.match(log, /만들지 않은 파일이 있습니다/);
    assert.equal(read("img/a.jpg"), "사용자 사진");
  }, { folder: "page" });
  // 대소문자만 다른 이름이나 바로가기로 같은 폴더를 가리켜도 알아본다
  convert({ "page/main.html": original }, { source: "../PAGE/main.html" }, ({ status, read }) => {
    assert.equal(status, 1);
    assert.equal(read("main.html"), original);
  }, { folder: "page" });
});

test("brief.json 을 새로 써도 손본 결과물을 알아보고, 다시 옮겨야 적용되는 값은 알린다", () => {
  convert({ "index.html": doc("", "<p>하나</p>") }, { mode: "keep" }, ({ out, again, read }) => {
    const { preparedAt, ...brief } = JSON.parse(read("brief.json"));
    fs.writeFileSync(path.join(out, "brief.json"), JSON.stringify({ ...brief, title: "새 제목", stage: true }));
    const { status, stdout } = again();
    assert.equal(status, 0);
    assert.match(read("index.html"), /<title>새 제목<\/title>/);
    assert.match(stdout, /^! mode·stage·colors 를 바꾼 것은 아직 적용되지 않았습니다/m);
    for (let i = 0; i < 2; i++) assert.equal(again("--again").status, 0); // 잇달아 다시 옮겨도 된다
    assert.match(read("index.html"), /<div class="hk-keep-stage">/);
    assert.equal(fs.readdirSync(out).filter((n) => n.startsWith(".hk-before-")).length, 2);
  });
});

test("원고·연락처·소스는 어느 방식으로도 옮기지 않고 알린다", () => {
  const files = { "index.html": doc("", '<div id="root"></div><script src="static/js/main.js"></script><img src="img/a.gif">'), "static/js/main.js": 'load("static/js/"+id+".chunk.js");x("data/list.csv")', "static/js/7.chunk.js": "1", "img/a.gif": null, "img/안 쓴 사진.gif": null, "data/list.csv": "a,b", "명단.csv": "x", "취재원 연락처.txt": "x", "메모.rtf": "x", "src/App.jsx": "x", "원본사진/DSC_0001.heic": "x" };
  for (const mode of ["keep", "move"])
    convert(files, { mode }, ({ names, log }) => {
      assert.deepEqual(names, ["brief.json", "data/list.csv", "img/a.gif", "index.html", "static/js/7.chunk.js", "static/js/main.js"]);
      assert.match(log, /옮기지 않은 파일.*취재원 연락처\.txt/);
    });
});

test("이름을 조합해 부르는 폴더에서도 원고·연락처는 옮기지 않고, 짐작해 옮긴 것은 알린다", () => {
  const secret = { "data/제보자 연락처.csv": "x", "data/인터뷰 원고.txt": "x", "data/원본.heic": "x", "data/메모.rtf": "x", "data/db.sqlite": "x", "text/plainnote.txt": "x", "image/원본1.tif": "x", "명단.csv": "x" };
  const files = { "index.html": doc("", '<p title="명단.csv">"명단.csv" (명단.csv)</p><script src="app.js"></script>'), "app.js": 'fetch("data/" + k + ".json"); const p = `img/${n}.jpg`; send("text/plain"); const t = "image/";', "data/seoul.json": '{"photo":"img/s.gif"}', "img/1.jpg": null, "img/s.gif": null, "img/2.png": null, ...secret };
  for (const mode of ["keep", "move"])
    convert(files, { mode }, ({ names, log }) => {
      assert.deepEqual(names, ["app.js", "brief.json", "data/seoul.json", "img/1.jpg", "img/s.gif", "index.html"]);
      assert.match(log, /^! 스크립트가 이름을 조합해 부르는 폴더라 .*data\/seoul\.json, img\/1\.jpg/m);
    });
  convert({ "index.html": doc("", '<select><option value="data/a.csv">가</option></select>'), "data/a.csv": "x" }, {}, ({ names, log }) => {
    assert.ok(names.includes("data/a.csv"));
    assert.match(log, /^! 올리면 누구나 볼 수 있는 자료 파일입니다.*data\/a\.csv/m);
  });
});

test("자료에 확장자까지 적은 사진, 하위 폴더, 문자열 속 태그의 사진을 빠뜨리지 않고, 못 찾은 것은 알린다", () => {
  const code = String.raw`const D=[{f:"a.jpg",n:"가"},{f:"b.jpg",n:"나"}];
D.map((d) => '<img src="img/'+d.f+'" alt="'+d.n+'"><img src="icon/arrow.svg">');
const spot = (c, n) => ${"`spot/${c}/${n}.jpg`"};
box.innerHTML = "<img src=\"pic/c.jpg\"><img src=\"/pic/d.jpg\">";
["seoul.csv"].forEach((f) => fetch("data/" + f));
const DIR = "./late"; show(DIR + "/" + n + ".jpg");`;
  const used = ["data/seoul.csv", "icon/arrow.svg", "img/a.jpg", "img/b.jpg", "pic/c.jpg", "pic/d.jpg", "spot/jeju/1.jpg", "spot/seoul/1.jpg"];
  const files = Object.fromEntries([...used, "late/1.jpg", "data/연락처.csv", "메모.txt"].map((name) => [name, /csv|txt/.test(name) ? "x" : null]));
  for (const mode of ["keep", "move"])
    convert({ "index.html": doc("", `<div id="box"></div><script>${code}</script>`), ...files }, { mode }, ({ names, page, log }) => {
      assert.deepEqual(names, ["brief.json", ...used.slice(0, 4), "index.html", ...used.slice(4)].sort());
      assert.match(page, /src=\\"pic\/d\.jpg\\"/);
      assert.match(log, /^! 쓰는 곳을 찾지 못해 옮기지 않은 사진·영상·자료입니다.*: (?=.*late\/1\.jpg)(?=.*연락처\.csv)(?!.*메모)/m);
      assert.match(log, /^· 옮기지 않은 파일 .*메모\.txt/m);
    });
});

test("모듈의 import 는 그 파일의 폴더를 기준으로 찾는다", () => {
  const files = { "index.html": doc("", '<script type="importmap">{"imports":{"lib":"/js/lib.js"}}</script><script type="module" src="js/main.js"></script>'), "js/main.js": 'import { a } from "./utils.js";\nimport b from "/js/abs.js";\nimport lib from "lib";import(`/js/late.js`)', "js/utils.js": "export const a=1", "js/abs.js": "export default 1", "js/lib.js": "export default 1", "js/late.js": "1" };
  convert(files, {}, ({ names, read, page, check }) => {
    assert.deepEqual(names, ["brief.json", "index.html", "js/abs.js", "js/late.js", "js/lib.js", "js/main.js", "js/utils.js"]);
    assert.match(read("js/main.js"), /from "\.\/utils\.js";\nimport b from "\.\/abs\.js";\nimport lib from "lib";import\(`\.\/late\.js`\)/);
    assert.match(page, /"lib":"\.\/js\/lib\.js"/);
    assert.doesNotMatch(check(), /찾지 못함/);
  });
});

test("글꼴 변수의 이름이 템플릿과 같으면 바꾼다", () => {
  const files = { "index.html": doc(`<style>:root{--font-serif:'Noto Serif KR',serif;--font-base:16px;--gnb-h:50px}h1{font-family:var(--font-serif);font-size:var(--font-base)}</style>`, `<p style="font-family:'Nanum Myeongjo',serif;top:var(--gnb-h)">글</p>`) };
  convert(files, {}, ({ page, failures }) => {
    assert.match(page, /--page-font-serif:'Noto Serif KR',serif;--page-font-base:16px;--page-gnb-h:50px/);
    assert.match(page, /h1\{font-family:var\(--page-font-serif\);font-size:var\(--page-font-base\)\}/);
    assert.match(page, /<p style="font-family:'Nanum Myeongjo',serif;top:var\(--page-gnb-h\)">/);
    assert.deepEqual(failures(), []);
  });
});

const FONT_PAGE = {
  "index.html": doc(
    `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Jua&amp;display=swap"><link rel="stylesheet" href="${PRETENDARD_LINK}"><link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Gugi" onload="this.onload=null;this.rel='stylesheet'"><link rel="stylesheet" href="css/a.css"><style>.x{a:b}</style><style>/* 글꼴 */ @import url('https://fonts.googleapis.com/css2?family=Dokdo:wght@400;700');h1{font-family:Dokdo}</style>`,
    '<p style="font-family:Pretendard">글</p><svg><text font-family="Pretendard" x="1">글</text><text font-family="Jua">글</text></svg><font face="궁서">글</font>',
  ),
  "css/a.css": "@font-face{font-family:H;src:url(/Fonts/h.woff2)}@font-face{font-family:Pretendard;src:url(../fonts/p.woff2)}@font-face{font-family:Lost;src:url(lost.ttf)}",
  "fonts/h.woff2": "h", "fonts/p.woff2": "p",
};
for (const mode of ["move", "keep"])
  test(`${mode}: 원본의 글꼴 링크와 글꼴 파일을 옮기고 Pretendard 는 뺀다`, () =>
    convert(FONT_PAGE, { mode }, ({ page, names, read, log, failures }) => {
      for (const family of ["Jua", "Gugi", "Dokdo"]) assert.ok(page.includes(`css2?family=${family}`), family);
      assert.ok(!page.includes(PRETENDARD_LINK));
      assert.match(log, /기본 글꼴로 이었습니다.*pretendard\.min\.css/);
      assert.deepEqual(names, ["brief.json", "css/a.css", "fonts/h.woff2", "index.html"]);
      assert.equal(read("css/a.css"), "@font-face{font-family:H;src:url(../fonts/h.woff2)}");
      assert.match(log, /파일이 없는 글꼴입니다.*: Lost$/m);
      assert.match(page, /<p style="font-family:'Pretendard Variable'">글<\/p><svg><text font-family="'Pretendard Variable'" x="1">글<\/text><text font-family="Jua">글<\/text><\/svg><font face="궁서">/);
      // @import 는 <style> 의 맨 앞에 있어야 먹힌다
      assert.match(page, /<style[^>]*>\s*(\/\* 글꼴 \*\/ )?@import url\('[^']*family=Dokdo:wght@400;700'\);/);
      assert.deepEqual(failures(), []);
    }));

test("스크립트나 자료가 Pretendard 를 이름으로 부르면 원본의 선언을 남긴다", () => {
  const css = `<link rel="stylesheet" href="${PRETENDARD_LINK}"><style>@font-face{font-family:PretendardVariable;src:url(p.woff2)}p{font-family:Pretendard}</style>`;
  const callers = [
    { "index.html": doc(css, '<p>글</p><canvas id="c"></canvas><script>c.getContext("2d").font = "20px PretendardVariable"</script>') },
    { "index.html": doc(css, '<p>글</p><script>fetch("anim.json")</script>'), "anim.json": '{"fonts":{"list":[{"fFamily":"pretendard"}]}}' },
  ];
  for (const files of callers)
    for (const mode of ["move", "keep"])
      convert({ ...files, "p.woff2": "p" }, { mode }, ({ page, names, failures }) => {
        assert.ok(page.includes(PRETENDARD_LINK) && page.includes("@font-face{font-family:PretendardVariable;") && names.includes("p.woff2"));
        assert.match(page, /p\{font-family:'Pretendard Variable'\}/);
        assert.deepEqual(failures(), []);
      });
});

test("move: 여러 <style> 의 @import 를 맨 앞에 모은다", () => {
  const url = (family) => `https://fonts.googleapis.com/css2?family=${family}:wght@400;700`;
  const styles = [
    `<style>@charset "utf-8";@import url('${url("Jua")}');h1{a:b}</style>`,
    `<style>@import "${url("Gugi")}"</style>`,
    `<style>\n<!--\n/* 1 */ /* 2 */\n@layer reset,base;@import url(${encodeURI("own.css")}) screen;h2{a:b}\n--></style>`,
    `<style media="print">@import"p1.css";@import url("p2.css") layer(x) (orientation:landscape);nav{display:none}</style>`,
    `<style media="(min-width:900px)">@import url("own.css") screen;</style>`,
    `<style>@layer b,u;@layer b{h3{a:b}}</style>`,
  ];
  convert({ "index.html": doc(styles.join("")), "own.css": "p{c:d}", "p1.css": "#n{display:none}", "p2.css": "#m{display:none}" }, {}, ({ page, names, failures }) => {
    const style = /<style id="project-style">\n([\s\S]*?)<\/style>/.exec(page)[1];
    assert.deepEqual(style.slice(0, style.indexOf(":root{")).trim().split("\n"), [
      `@import url('${url("Jua")}');`,
      `@import "${url("Gugi")}";`,
      "@layer reset,base;",
      "@import url(own.css) screen;",
      '@import"p1.css" print;',
      '@import url("p2.css") layer(x) print and (orientation:landscape);',
      '@import url("own.css") screen and (min-width:900px);',
    ]);
    assert.doesNotMatch(style, /@charset|<!--|-->/);
    assert.match(style, /\}\s*@layer b,u;\s*@layer b\{/);
    assert.match(style, /@media print\{\s*:where\(\.source-body\) nav\{display:none\}\s*\}/);
    assert.ok(["own.css", "p1.css", "p2.css"].every((name) => names.includes(name)));
    assert.deepEqual(failures(), []);
  });
});

test("move: 세미콜론을 빠뜨린 @import 가 템플릿의 색을 삼키지 않는다", () =>
  convert({ "index.html": doc('<style>@import url("own.css")\nh1{a:b}p{c:d;e:f}</style>'), "own.css": "p{c:d}" }, {}, ({ page }) => assert.match(page, /<style id="project-style">\n:root\{\s*--bg-base:/)));

test("설정 파일에만 적힌 Pretendard 때문에 원본의 글꼴 파일을 올리지 않는다", () =>
  convert({ "index.html": doc("<style>@font-face{font-family:Pretendard;src:url(p.woff2)}p{font-family:Pretendard}</style>"), "p.woff2": "p", "package.json": '{"dependencies":{"pretendard":"1"}}', "tailwind.config.js": 'module.exports={f:["Pretendard"]}' }, {}, ({ page, names }) => {
    assert.ok(!page.includes("@font-face") && !names.includes("p.woff2"));
  }));

test("이름에 괄호가 든 파일도 옮긴다", () => {
  const files = { "index.html": doc(`<style>@font-face{font-family:N;src:url("fonts/Nanum (1).woff2")}</style>`, `<img src="/img/사진 (2).JPG" alt="가"><script>show("img/b(3).png")</script>`), "fonts/Nanum (1).woff2": "n", "img/사진 (2).jpg": null, "img/b(3).png": "b" };
  for (const mode of ["move", "keep"])
    convert(files, { mode }, ({ page, names, failures }) => {
      for (const name of ["fonts/Nanum (1).woff2", "img/사진 (2).jpg", "img/b(3).png"]) assert.ok(names.includes(name) && page.includes(name), name);
      assert.deepEqual(failures(), []);
    });
});

test("긴 CSS 에서도 글꼴 찾기가 느려지지 않는다", () => {
  const inputs = ["@import url(a.css) " + "a{b:c}".repeat(2e5), "@import url(x.css) ".repeat(5e3), "/* 1 */".repeat(5e3) + "p{a:b}", `@font-face{font-family:A;src:url("data:font/woff2;base64,${"A".repeat(5e6)}")}`, "font:".repeat(1e5)];
  for (const css of inputs) {
    const started = performance.now();
    fixFonts(css);
    assert.ok(performance.now() - started < 3000, `${css.slice(0, 30)}: ${Math.round(performance.now() - started)}ms`);
  }
});

test("body·html 의 속성과 SVG 말풍선, 인쇄용 스타일을 잃지 않는다", () => {
  const files = { "index.html": doc('<style media="print">p{display:none}</style>', '<a href="#">맨 위로</a><button onclick="document.body.classList.toggle(\'dark\');window.scrollTo(0,0)">밤</button><svg><path d="M0 0"><title>서울</title></path></svg>', ' class="page" id="home" data-page="a" style="color:red"', ' data-theme="dark" class="js"') };
  convert(files, {}, ({ page }) => {
    assert.match(page, /<html lang="ko" data-theme="dark" class="js" data-state/);
    assert.match(page, /<div class="source-body page" id="home" data-page="a" style="color:red">/);
    assert.match(page, /<title>서울<\/title>/);
    assert.match(page, /@media print\{\n:where\(\.source-body\) p\{display:none\}\n\}/);
    assert.match(page, /<a href="#home">/);
    assert.match(page, /onclick="hkPage\.body\.classList\.toggle\('dark'\);hkPage\.scroller\.scrollTo\(0,0\)"/);
  });
});

test("통계 호출이 섞인 페이지 스크립트는 남기고, 통계뿐인 것은 뺀다", () => {
  const files = { "index.html": doc("<script>window.dataLayer=[];function gtag(){dataLayer.push(arguments)}gtag('config','G-OTHER1')</script>", "<button id=b>답</button><script>document.getElementById('b').onclick=()=>{gtag('event','x');next()}</script>") };
  convert(files, {}, ({ page, log }) => {
    assert.ok(!page.includes("G-OTHER1"));
    assert.match(page, /next\(\)/);
    assert.match(log, /■ 카카오톡 공유 버튼·다른 통계 호출은 빼기/);
  });
});

test("통계 설치 코드에 자료나 함수가 섞여 있으면 남긴다", () => {
  const install = "window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} gtag('js', new Date()); gtag('config', 'G-OTHER1');";
  convert({ "index.html": doc(`<script>${install}\nconst QUIZ=["가"];\nfunction next(){}</script>`) }, {}, ({ page, log }) => {
    assert.match(page, /const QUIZ=\["가"\];\nfunction next\(\)\{\}/);
    assert.match(log, /■ 카카오톡 공유 버튼·다른 통계 호출은 빼기/);
  });
  const others = [
    `// 통계\n${install}`,
    "!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};t=b.createElement(e);t.src=v}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','1');fbq('track','PageView');",
    "if (window.Kakao && !window.Kakao.isInitialized()) { window.Kakao.init('abc'); }",
    "(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','GTM-ABC123');",
    '(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window, document, "clarity", "script", "abc123");',
    "(function(h,o,t,j,a,r){h.hj=h.hj||function(){(h.hj.q=h.hj.q||[]).push(arguments)};h._hjSettings={hjid:123,hjsv:6};a=o.getElementsByTagName('head')[0];r=o.createElement('script');r.async=1;r.src=t+h._hjSettings.hjid+j+h._hjSettings.hjsv;a.appendChild(r);})(window,document,'https://static.hotjar.com/c/hotjar-','.js?sv=');",
    'if(!wcs_add) var wcs_add = {}; wcs_add["wa"] = "abc123"; if(window.wcs) { wcs_do(); }',
  ];
  const pages = ['$(function(){$(".choice").on("click",function(){next()})});', "(function(){next()})();", "!function(){next()}();", "(function($){next()})(jQuery);", "!function(e,t){next()}(window,document);"];
  for (const mode of ["move", "keep"])
    for (const code of others) {
      convert({ "index.html": doc(`<script id="other">${code}</script>`) }, { mode }, ({ page, log }) => {
        assert.ok(!page.includes('id="other"'), code);
        assert.match(log, /다른 통계·공유 스크립트를 뺐습니다/);
      });
      // 앞이나 뒤에 페이지의 코드가 있으면 통째로 남긴다
      const mixed = pages.flatMap((own) => [`${own}\n${code}`, `${code}\n${own}`]).map((text) => `<script>${text}</script>`);
      convert({ "index.html": doc(mixed.join("\n")) }, { mode }, ({ page, log }) => {
        assert.equal(page.match(/next\(\)/g)?.length, mixed.length, code);
        assert.match(log, /■ 카카오톡 공유 버튼·다른 통계 호출은 빼기/);
      });
    }
});

test("통계의 noscript 조각을 빼고, 섞여서 남은 통계는 검사에서 잡는다", () => {
  const gtm = "j.src='https://www.googletagmanager.com/gtm.js?id='+i;})(window,'GTM-ABC123');";
  const body = '<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-ABC123"></iframe></noscript><noscript>스크립트를 켜 주세요</noscript>';
  for (const mode of ["move", "keep"])
    convert({ "index.html": doc(`<script>const QUIZ=[1];(function(w,i){${gtm}</script>`, body) }, { mode }, ({ page, log, failures }) => {
      assert.ok(!page.includes("ns.html") && page.includes("스크립트를 켜 주세요") && page.includes("QUIZ"));
      assert.match(log, /■ 카카오톡 공유 버튼·다른 통계 호출은 빼기/);
      assert.match(failures().join(), /다른 곳의 통계 코드 없음 — GTM-ABC123/);
    });
});

test("압축된 파일 안의 통계를 할 일로 알리고, 페이스북 게시물 스크립트는 남긴다", () => {
  const files = { "index.html": doc('<script src="https://connect.facebook.net/ko_KR/sdk.js"></script><script src="https://connect.facebook.net/en_US/fbevents.js"></script>', '<script src="m.js"></script>'), "m.js": 'load("https://www.google-analytics.com/analytics.js");start({gtmId:"GTM-ABC1234"})' };
  convert(files, { mode: "keep" }, ({ out, page, log, failures }) => {
    assert.ok(page.includes("sdk.js") && !page.includes("fbevents.js"));
    assert.match(log, /■ 카카오톡 공유 버튼·다른 통계 호출은 빼기[\s\S]*m\.js:1/);
    assert.match(failures().join(), /다른 곳의 통계 코드 없음/);
    fs.writeFileSync(path.join(out, "m.js"), 'load("");start({gtmId:""})'); // 문서에 적은 대로 고치면 통과한다
    assert.deepEqual(failures(), []);
  });
});

test("빌드된 페이지의 기준 주소와 글꼴 미리 받기를 고친다", () => {
  const js = `var r={};r.p="/";n.p="/_next/";img.src=r.p+"static/media/logo.jpg";const u=function(e){return"/"+e},s=function(){return"/"+this.source};document.querySelector('link[rel="modulepreload"]')`;
  const files = { "index.html": doc('<link rel="preload" href="/fonts/a.woff2" as="font" crossorigin>', '<div id="root"></div><script src="/static/js/main.js"></script>'), "static/js/main.js": js, "static/media/logo.jpg": null, "fonts/a.woff2": "x" };
  // 모듈이 아닌 파일에는 import.meta 를 넣지 않는다 (문법 오류로 통째로 멈춘다)
  convert(files, { mode: "keep" }, ({ read }) => assert.doesNotThrow(() => new Function(read("static/js/main.js"))));
  files["static/js/main.js"] += ';import("./late.js")';
  convert(files, { mode: "keep" }, ({ names, read, log, failures }) => {
    assert.match(read("static/js/main.js"), /r\.p="\.\/";n\.p="\.\/_next\/";.*return new URL\("\.\.\/\.\.\/",import\.meta\.url\)\.href\+e\},s=function\(\)\{return"\/"\+this\.source/);
    assert.ok(names.includes("static/media/logo.jpg") && !names.includes("fonts/a.woff2"));
    assert.match(log, /기준 주소/);
    assert.deepEqual(failures(), []);
  });
});

test("공개되면 안 되는 주석과 연락처를 할 일로 알린다", () => {
  convert({ "index.html": doc("", "<!-- 취재원 김씨 010-1234-5678 --><!--$--><p>글</p>") }, { mode: "keep" }, ({ log }) => {
    assert.match(log, /■ 올리면 누구나 볼 수 있는 주석/);
    assert.match(log, /■ 전화번호·메일 주소로 보임/);
  });
});

test("덧붙이기는 원본의 주석과 스크립트를 그대로 둔다", () => {
  const script = 's.startsWith("<!--");IMPORTANT();t.endsWith("-->")';
  convert({ "index.html": doc("", `<div id="root"><!--$-->글<!--/$--></div><script>${script}</script>`) }, { mode: "keep" }, ({ page, failures }) => {
    assert.ok(page.includes(script));
    assert.ok(page.includes("<!--$-->글<!--/$-->"));
    assert.deepEqual(failures(), []);
  });
});

test("링크로 걸린 첨부 파일을 옮긴다", () => {
  convert({ "index.html": doc("", '<a href="자료/보고서.pdf">보고서</a>'), "자료/보고서.pdf": "x", "자료/초안.pdf": "x" }, {}, ({ names, log }) => {
    assert.deepEqual(names, ["brief.json", "index.html", "자료/보고서.pdf"]);
    assert.match(log, /첨부 파일을 함께 옮겼습니다/);
  });
});

test("한국일보 공통 코드는 할 일에 나오지 않는다", () => {
  for (const mode of ["move", "keep"]) convert({ "index.html": doc("") }, { mode }, ({ log }) => assert.match(log, /\(0곳\)/));
});

test("놓치기 쉬운 것이 할 일에 나온다", () => {
  const long = `const DATA=[${'{"name":"역","lat":37.1},'.repeat(300)}];`;
  convert({ "index.html": doc("", '<a href="about.html">소개</a><p class="byline">첫 장</p><script src="app.js"></script>'), "app.js": `${long}\nconst h = document.documentElement;\nif (scrollY > 10) go();` }, {}, ({ log }) => {
    for (const what of ["문서 전체의 스크롤 값", "창 스크롤", "다른 페이지로 가는 링크", "공통 바이라인과 이름이 겹침"]) assert.match(log, new RegExp(`■ ${what}`));
  });
  const css = `.a{color:red}${".b{margin:0 auto}".repeat(400)}header.top{position:sticky;top:0}`;
  convert({ "index.html": doc('<link rel="stylesheet" href="assets/a.css">'), "assets/a.css": css }, { mode: "keep" }, ({ log }) => assert.match(log, /■ 화면 맨 위에 붙이는 것이면[\s\S]*header\.top\{position:sticky/));
});

test("게시일을 모르면 비워 두고, 정해지면 채운다", () => {
  convert({ "index.html": doc("") }, { date: "" }, ({ out, page, again, read }) => {
    assert.match(page, /Posted by \d{4}\. \d{2}\. \d{2}</);
    const brief = JSON.parse(read("brief.json"));
    assert.equal(brief.date, "");
    fs.writeFileSync(path.join(out, "brief.json"), "\uFEFF" + JSON.stringify({ ...brief, date: "2027년 1월 5일" }));
    assert.equal(again().status, 0);
    assert.match(read("index.html"), /Posted by 2027\. 01\. 05</);
  });
});

test("다시 옮기면 지금 결과물을 남겨 두고 새로 만든다", () => {
  convert({ "index.html": doc("", "<p>하나</p>") }, {}, ({ root, out, again, read }) => {
    fs.writeFileSync(path.join(out, "index.html"), read("index.html").replace("하나", "고친 글"));
    fs.writeFileSync(path.join(out, "share.jpg"), PIXEL);
    fs.writeFileSync(path.join(root, "index.html"), doc("", "<p>둘</p>"));
    assert.equal(again("--again").status, 0);
    assert.match(read("index.html"), /<p>둘<\/p>/);
    const aside = fs.readdirSync(out).find((n) => n.startsWith(".hk-before-"));
    assert.match(read(`${aside}/index.html`), /고친 글/);
    assert.ok(fs.existsSync(path.join(out, "share.jpg")));
  });
});

const hashAll = (dir) =>
  fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath ?? e.path, e.name)).sort()
    .map((f) => `${path.relative(dir, f)} ${crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex")}`).join("\n");

const FIXTURES = [
  { dir: "01-single-html", source: "index.html", mode: "move", credits: "bottom", failures: [] },
  { dir: "02-folder-korean", source: "골목 이야기.html", mode: "move", credits: "bottom", failures: ["http://"] },
  { dir: "03-react-build", source: "index.html", mode: "keep", credits: "bottom", failures: [] },
  { dir: "04-quiz-one-screen", source: "index.html", mode: "move", credits: "end", failures: ["크레딧 배선"] },
  { dir: "05-external-data", source: "index.html", mode: "move", credits: "bottom", failures: [] },
  { dir: "06-gsap-pin", source: "index.html", mode: "keep", credits: "bottom", failures: [] },
];
for (const { dir, source, mode, credits, failures } of FIXTURES) {
  test(`${dir}: 원본은 그대로, 결과물은 손으로 고칠 것만 남는다`, () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "hk-polish-"));
    try {
      const [work, out] = [path.join(root, "work"), path.join(root, "work", "test-page")];
      fs.cpSync(path.join(__dirname, "fixtures", dir), work, { recursive: true });
      const before = hashAll(work);
      fs.mkdirSync(out);
      const brief = { source: `../${source}`, mode, credits, title: '제목 "하나" & 둘', description: "요약글", date: "2026-12-28", byline: [["취재", "홍길동 기자"]], colors: { bg: "#111", text: "#fff" } };
      fs.writeFileSync(path.join(out, "brief.json"), JSON.stringify(brief));
      const run = (...args) => spawnSync(process.execPath, args, { encoding: "utf8" });
      const prepared = run(path.join(SCRIPTS, "prepare.js"), out);
      assert.equal(prepared.status, 0, prepared.stderr);

      const checked = run(path.join(SCRIPTS, "self_check.js"), out).stdout;
      const bad = checked.split("\n").filter((l) => /^\s*✕/.test(l) && !/share(_kakao)?\.jpg/.test(l));
      assert.equal(bad.length, failures.length, bad.join("\n"));
      for (const name of failures) assert.ok(bad.some((l) => l.includes(name)), `${name} 실패가 나와야 한다`);
      const html = fs.readFileSync(path.join(out, "index.html"), "utf-8");
      assert.match(html, /<title>제목 "하나" &amp; 둘<\/title>/);
      assert.match(html, /Posted by 2026\. 12\. 28/);

      // 값을 바꾸고 주소를 바꿔도 본문은 그대로다
      const renamed = run(path.join(SCRIPTS, "prepare.js"), out, "--slug", "new-name");
      assert.equal(renamed.status, 0, renamed.stderr);
      const again = fs.readFileSync(path.join(work, "new-name", "index.html"), "utf-8");
      assert.equal(again, html.replaceAll("/interactive/test-page/", "/interactive/new-name/"));
      fs.rmSync(path.join(work, "new-name"), { recursive: true });
      assert.equal(hashAll(work), before, "원본이 바뀌었다");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
}

test("두 플러그인이 함께 쓰는 파일이 같다", () => {
  const { status, stderr } = spawnSync(process.execPath, [path.join(ROOT, "scripts", "sync-interactives.mjs"), "--check"], { encoding: "utf8" });
  assert.equal(status, 0, stderr);
});

test("플러그인 폴더만 있어도 움직이고, 안내하는 문서가 모두 들어 있다", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hk-install-"));
  try {
    // 설치하면 이 폴더만 cache/<마켓플레이스>/<플러그인>/<버전>/ 에 복사된다. Windows 의 git 은 줄바꿈도 \r\n 으로 바꾼다
    const installed = path.join(root, "2.0.0");
    fs.cpSync(PLUGIN, installed, { recursive: true });
    const skill = path.join(installed, "skills", "hankookilbo-interactives-polish");
    const docs = fs.readdirSync(skill, { recursive: true }).filter((name) => /\.(js|md|html)$/.test(name)).map((name) => path.join(skill, name));
    for (const file of docs) {
      const text = fs.readFileSync(file, "utf8");
      for (const [ref] of text.matchAll(/\b(?:references|scripts|assets)\/[\w./-]+\.(?:md|js|html)\b/g)) assert.ok(fs.existsSync(path.join(skill, ref)), `${path.basename(file)} → ${ref}`);
      if (file.endsWith(".md")) for (const [, ref] of text.matchAll(/`([a-z-]+\.md)`/g)) assert.ok(ref === "brief.md" || fs.existsSync(path.join(skill, "references", ref)), `${path.basename(file)} → ${ref}`);
      fs.writeFileSync(file, text.replace(/\r?\n/g, "\r\n"));
    }
    const out = path.join(root, "work", "my-page");
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(root, "work", "index.html"), doc("<style>body{background:#fff}</style>", "<h1>제목</h1><p>글</p>"));
    for (const mode of ["move", "keep"]) {
      fs.writeFileSync(path.join(out, "brief.json"), JSON.stringify({ source: "../index.html", mode, title: "제목", description: "요약", date: "2026. 12. 28", byline: [["취재", "홍길동 기자"]] }));
      const run = (name, ...args) => spawnSync(process.execPath, [path.join(skill, "scripts", name), out, ...args], { encoding: "utf8" });
      const made = run("prepare.js", ...(mode === "keep" ? ["--again"] : []));
      assert.equal(made.status, 0, made.stderr);
      const problems = run("self_check.js").stdout.split("\n").filter((line) => /^\s*(✕|! 공통 블록)/.test(line) && !/공유 이미지 share/.test(line));
      assert.deepEqual(problems, [], mode);
      assert.equal(run("page_info.js").status, 0);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("공식 템플릿으로 만든 페이지는 다시 옮기지 않는다", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hk-official-"));
  try {
    const page = path.join(root, "subway-line");
    const out = path.join(page, "new-page");
    fs.mkdirSync(out, { recursive: true });
    fs.copyFileSync(path.join(SCRIPTS, "..", "assets", "template", "index.html"), path.join(page, "index.html"));
    const run = (name, ...args) => spawnSync(process.execPath, [path.join(SCRIPTS, name), ...args], { encoding: "utf8" });
    for (const folder of [page, root]) {
      const { status, stdout } = run("inspect_source.js", folder);
      assert.equal(status, 0);
      assert.match(stdout, /이미 한국일보 공식 템플릿으로 만든 페이지/);
      assert.doesNotMatch(stdout, /방식:/);
    }
    // 폴더 이름이 주소와 달라 주소 이름의 폴더에 복사해 고치는 중이면 그 복사본을 고른다
    const copy = path.join(page, "line-one");
    fs.mkdirSync(copy);
    fs.writeFileSync(path.join(copy, "index.html"), fs.readFileSync(path.join(page, "index.html"), "utf8").replaceAll("{FOLDER_NAME}", "line-one"));
    assert.match(run("inspect_source.js", page).stdout, /시작 파일: line-one\/index\.html/);
    for (const mode of ["move", "keep"]) {
      const brief = JSON.stringify({ source: "../index.html", mode, title: "제목", description: "요약", date: "", byline: [["취재", "홍길동 기자"]] });
      fs.writeFileSync(path.join(out, "brief.json"), brief);
      const { status, stderr } = run("prepare.js", out);
      assert.equal(status, 1);
      assert.match(stderr, /두 벌/);
      assert.deepEqual(fs.readdirSync(out), ["brief.json"]);
      assert.equal(fs.readFileSync(path.join(out, "brief.json"), "utf8"), brief);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("사진·영상의 출처를 확인하거나 화면에 적으라는 안내가 없다", () => {
  const plugins = path.join(__dirname, "..", "..", "plugins");
  const docs = ["hankookilbo-interactives", "hankookilbo-interactives-polish"].flatMap((name) => fs.readdirSync(path.join(plugins, name), { recursive: true }).filter((file) => file.endsWith(".md")).map((file) => path.join(plugins, name, file)));
  assert.ok(docs.length > 5);
  for (const file of docs)
    for (const line of fs.readFileSync(file, "utf8").split("\n").filter((one) => /출처|사용 권한/.test(one)))
      assert.match(line, /않|그대로 옮/, `${path.relative(plugins, file)}: ${line}`);
});
