#!/usr/bin/env node
/**
 * qa_browser.js — 이 컴퓨터의 Chrome·Edge 로 열어 공통영역 동작을 검사하고 화면을 찍는다 (추가 설치 없음)
 *
 *   node qa_browser.js <프로젝트 폴더> [--sections ".step, .era-card"] [--anchor-mobile 0.5] [--anchor-desktop 0.5]
 *
 * http://localhost:3000 에 이 프로젝트의 미리보기(serve.js)가 떠 있으면 그대로 쓰고, 없으면 잠깐 띄운다.
 * 검사: 헤더 마운트, <html data-*> 초기값·테마, 첫 요소가 GNB 아래에서 시작하는지, GNB 스크롤 규칙, 크레딧·추천 카드,
 * 웹폰트, 가로로 넘치는지, 콘솔 에러. 결과는 <프로젝트 폴더>/qa-report/ 의 report.json 과 스크린샷이다.
 * 스크린샷은 Claude 가 레이아웃 문제를 찾는 용도다. ✕ 가 있으면 종료 코드 1.
 *
 * --sections: 챕터(섹션) 요소 선택자. 주면 모바일·PC에서 챕터마다 한 장씩 찍는다 (mobile-01.png, desktop-01.png …).
 * --anchor-mobile / --anchor-desktop: 챕터 요소의 위쪽 끝을 화면 높이의 어느 지점(0~1)에 두고 찍을지. 없으면 가운데.
 */

const fs = require("fs");
const path = require("path");
const { openBrowser, isPreviewNoise } = require("./browser.js");
const { useServer } = require("./serve.js");

const EXPECTED_FONT_FAMILIES = ["Pretendard Variable", "NanumMyeongjo"]; // hk_fonts.css 제공 서체
const FONT_CDN_HOST = "assets.hankookilbo.com";
const EMBED_TIMEOUT_MS = 8000; // 임베드 로더가 헤더를 받아 붙일 시간
const SECTION_SETTLE_MS = 1800; // 챕터 전환 애니메이션(대개 0.8~1.6초)이 끝난 뒤 찍는다
const VIEWPORTS = [
  { name: "mobile", width: 375, height: 812, mobile: true },
  { name: "tablet", width: 768, height: 1024, mobile: true },
  { name: "desktop", width: 1440, height: 900 },
];
const GNB_STEPS = [[15, "hidden"], [400, "hidden"], [300, "solid"], [0, "transparent"]]; // references/common-area.md

function parseArgs() {
  const args = process.argv.slice(2);
  const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
  const ratio = (name) => (option(name) == null ? null : Number(option(name)));
  return { rootDir: args[0]?.startsWith("--") ? null : args[0], sections: option("--sections"), anchors: { mobile: ratio("--anchor-mobile"), desktop: ratio("--anchor-desktop") } };
}

/** 페이지 안에서 실행: 열린 직후의 공통영역 상태 */
function readLayout() {
  const root = document.documentElement;
  const wrapper = document.querySelector(".body-wrapper");
  const scroller = wrapper ?? document.scrollingElement;
  const embed = [...document.scripts].find((s) => /interactive-embed\.js/.test(s.src));
  const header = document.querySelector("interactive-header");
  const gnbH = header?.shadowRoot?.querySelector("header")?.getBoundingClientRect().height ?? null;
  const under = gnbH ? document.elementsFromPoint(innerWidth / 2, gnbH / 2).find((el) => el !== header) : null;
  const grounds = [wrapper, document.body, root].filter(Boolean);
  const nameOf = (el) => el.tagName.toLowerCase() + (typeof el.className === "string" && el.className ? "." + el.className.split(" ")[0] : "");
  return {
    isKeep: Boolean(document.getElementById("hk-keep-css")),
    nid: embed ? new URL(embed.src).searchParams.get("Nid") : null,
    hasEmbed: Boolean(embed),
    headerMounted: Boolean(header?.shadowRoot),
    state: root.dataset.state, gnb: root.dataset.gnb, theme: root.dataset.theme,
    creditsMode: root.dataset.credits === "end" ? "end" : "bottom",
    isScrollable: scroller.scrollHeight > scroller.clientHeight + 2,
    gnbH,
    padTop: parseFloat(getComputedStyle(wrapper ?? document.body).paddingTop),
    underGnb: under ? nameOf(under) : null,
    isUnderGnbClear: !under || grounds.includes(under),
    bgImages: grounds.filter((el) => getComputedStyle(el).backgroundImage !== "none").map(nameOf),
    hasBgColor: getComputedStyle(root).getPropertyValue("--hk-page-bg") !== "" || grounds.some((el) => !/^transparent$|, 0\)$/.test(getComputedStyle(el).backgroundColor)),
    recommendMounted: Boolean(document.querySelector("interactive-recommend")),
  };
}

async function readFonts(expected) {
  await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 8000))]);
  const faces = [...document.fonts].map((f) => ({ family: f.family.replace(/^["']|["']$/g, ""), status: f.status }));
  return [...new Set([...expected, ...faces.map((f) => f.family)])].map((family) => {
    const mine = faces.filter((f) => f.family === family);
    return { family, isOriginal: !expected.includes(family), declared: mine.length > 0, loaded: mine.some((f) => f.status === "loaded"), error: mine.some((f) => f.status === "error") };
  });
}

const jumpTo = (page, y) =>
  page.evaluate((y) => (document.querySelector(".body-wrapper") ?? document.scrollingElement).scrollTo({ top: y, behavior: "instant" }), y);

/** 끝까지 조금씩 내린다 — 늦게 불러오는 사진과 스크롤 오류가 드러나게 한다 */
const scrollThrough = (page) =>
  page.evaluate(async () => {
    const scroller = document.querySelector(".body-wrapper") ?? document.scrollingElement;
    for (let y = 0, i = 0; y < scroller.scrollHeight && i < 400; y += 400, i++) {
      scroller.scrollTo({ top: y, behavior: "instant" });
      await new Promise((r) => setTimeout(r, 80));
    }
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: "instant" });
  });

async function captureSections(page, viewport, { sections, anchor, outDir }) {
  const count = await page.evaluate((selector) => document.querySelectorAll(selector).length, sections);
  if (!count) page.consoleErrors.push(`--sections "${sections}" 에 맞는 요소가 없습니다`);
  for (let i = 0; i < count; i++) {
    await page.evaluate(
      (selector, i, anchor) => {
        const scroller = document.querySelector(".body-wrapper") ?? document.scrollingElement;
        const rect = document.querySelectorAll(selector)[i].getBoundingClientRect();
        const dy = anchor == null ? rect.top + rect.height / 2 - innerHeight / 2 : rect.top - innerHeight * anchor;
        scroller.scrollBy({ top: dy, behavior: "instant" });
      },
      sections, i, anchor,
    );
    await page.wait(SECTION_SETTLE_MS);
    await page.screenshot(path.join(outDir, `${viewport.name}-${String(i + 1).padStart(2, "0")}.png`));
  }
  await jumpTo(page, 0);
  return count;
}

async function main() {
  const { rootDir, sections, anchors } = parseArgs();
  if (!rootDir || !fs.existsSync(path.join(rootDir, "index.html"))) {
    console.error('사용법: node qa_browser.js <프로젝트 폴더> [--sections "<챕터 선택자>"]');
    process.exit(1);
  }
  const outDir = path.join(rootDir, "qa-report");
  fs.rmSync(outDir, { recursive: true, force: true });
  const server = await useServer(rootDir);
  const browser = await openBrowser();
  const report = { url: server.url, viewports: [], consoleErrors: [], failedRequests: [], externalRequests: [] };
  const external = new Set();
  let layout, fonts, end, gnbSteps;

  try {
    const inspect = async (viewport, i) => {
      const page = await browser.newPage(viewport);
      if (!(await page.goto(server.url))) page.consoleErrors.push("페이지를 불러오는 데 20초가 넘게 걸립니다");
      const isFirst = i === 0;
      if (isFirst) {
        for (let waited = 0; waited < EMBED_TIMEOUT_MS && !(layout = await page.evaluate(readLayout)).headerMounted; waited += 250) await page.wait(250);
        await page.wait(1000); // 로딩 화면이 걷히고 헤더가 자리 잡을 시간
        layout = await page.evaluate(readLayout);
        if (layout.isScrollable) {
          gnbSteps = [];
          for (const [y] of GNB_STEPS) {
            await jumpTo(page, y);
            await page.wait(200);
            gnbSteps.push(await page.evaluate(() => ({ gnb: document.documentElement.dataset.gnb, state: document.documentElement.dataset.state, y: (document.querySelector(".body-wrapper") ?? document.scrollingElement).scrollTop })));
          }
        }
        fonts = await page.evaluate(readFonts, EXPECTED_FONT_FAMILIES);
      } else await page.wait(1500);
      await page.screenshot(path.join(outDir, `${viewport.name}-top.png`));
      const shots = sections && viewport.name !== "tablet" ? await captureSections(page, viewport, { sections, anchor: anchors[viewport.name], outDir }) : 0;
      await scrollThrough(page);
      await page.wait(isFirst ? 1500 : 500);
      if (isFirst)
        end = await page.evaluate(() => ({
          state: document.documentElement.dataset.state,
          gnb: document.documentElement.dataset.gnb,
          recommendVisible: Boolean(document.querySelector("interactive-recommend")?.shadowRoot?.querySelector("aside")),
          isBylineVisible: Boolean(document.querySelector(".byline")?.getClientRects().length),
        }));
      await page.screenshot(path.join(outDir, `${viewport.name}-end.png`));
      const overflow = await page.evaluate(() => {
        const wrapper = document.querySelector(".body-wrapper") ?? document.scrollingElement;
        const amount = Math.max(0, wrapper.scrollWidth - wrapper.clientWidth);
        const isClipped = (el) => {
          for (let p = el.parentElement; p && p !== wrapper && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== "visible") return true;
          return false;
        };
        const wide = amount > 1 ? [...document.body.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > wrapper.clientWidth + 1 && !isClipped(el)) : [];
        const names = wide.filter((el) => !wide.some((other) => other !== el && el.contains(other))).slice(0, 3).map((el) => el.outerHTML.slice(0, 80).split(">")[0] + ">");
        return { amount, names };
      });
      for (const url of await page.evaluate(() => performance.getEntriesByType("resource").map((e) => e.name))) if (/^https?:/.test(url) && !url.startsWith("http://localhost")) external.add(url);
      report.viewports[i] = { name: viewport.name, width: viewport.width, height: viewport.height, sectionShots: shots, overflow };
      report.consoleErrors.push(...page.consoleErrors.filter((message) => !isPreviewNoise(message)).map((message) => `[${viewport.name}] ${message}`));
      report.failedRequests.push(...page.failedRequests.filter((r) => !isPreviewNoise(r.url)).map((r) => ({ viewport: viewport.name, ...r })));
      await page.close();
    };
    await Promise.all(VIEWPORTS.map(inspect));
  } finally {
    await browser.close();
    server.close();
  }
  Object.assign(report, { layout, fonts, gnbSteps, end, externalRequests: [...external] });
  fs.writeFileSync(path.join(outDir, "report.json"), JSON.stringify(report, null, 2));

  let failCount = 0;
  const say = (mark, text) => (mark === "✕" && failCount++, console.log(`  ${mark} ${text}`));
  const judge = (ok, text, hint = "") => say(ok ? "✓" : "✕", text + (ok ? "" : ` — ${hint}`));
  const isLocal = (r) => r.url.startsWith("http://localhost");

  console.log(`\n=== 화면 검사: ${path.resolve(rootDir)} ===\n\n화면 (${outDir})`);
  for (const v of report.viewports) judge(v.overflow.amount <= 1, `${v.name} ${v.width}×${v.height}${v.sectionShots ? `, 챕터 ${v.sectionShots}장` : ""}`, `화면보다 ${v.overflow.amount}px 넓어 옆으로 밀립니다. 폭을 줄이세요: ${v.overflow.names.join(" ") || "요소를 특정하지 못함"}`);

  console.log("\n공통영역");
  judge(layout.hasEmbed && layout.nid, `임베드 스크립트 Nid=${layout.nid ?? "없음"}`, "<head> 에 interactive-embed.js?Nid=<기사 키> 가 있어야 합니다");
  judge(layout.headerMounted, "헤더", "붙지 않았습니다. CDN CORS 허용 목록(localhost:3000) 문제일 수 있습니다. 프론트개발팀 확인");
  judge(layout.state === "intro" && layout.gnb === "transparent" && ["light", "dark"].includes(layout.theme), `처음 상태 state=${layout.state} gnb=${layout.gnb} theme=${layout.theme}`, "<html> 의 data-state·data-gnb 와 hk-common-js 블록을 확인하세요");
  if (layout.headerMounted) {
    judge(Math.abs(layout.padTop - layout.gnbH) < 1, `첫 요소가 헤더 아래에서 시작 (여백 ${layout.padTop}px / 헤더 ${layout.gnbH}px)`, layout.isKeep ? "body 위 여백이 헤더 높이와 다릅니다. 원본 CSS 가 덮어쓰고 있는지 확인하세요" : "hk-common-css 블록의 --gnb-h·.body-wrapper padding 을 확인하세요");
    judge(layout.isUnderGnbClear, `헤더 뒤가 비어 있음 (${layout.underGnb})`, "헤더 자리를 덮는 요소가 있습니다. top: var(--gnb-h) 부터 시작하게 하세요");
  }
  judge(!layout.bgImages.length || (layout.isKeep && layout.hasBgColor), layout.bgImages.length ? "배경에 그라데이션·이미지가 있고 기준 색도 있음 — 헤더 로고가 잘 보이는지 화면으로 확인" : "배경 단색", `${layout.bgImages.join(", ")} 에 배경 이미지·그라데이션이 있습니다. ${layout.isKeep ? "project-style 에 :root { --hk-page-bg: <첫 화면 색> } 을 넣으세요" : "안쪽 요소로 옮기세요"}`);
  // 본문이 짧으면 400px 을 내리기 전에 바이라인에 닿아 헤더가 다시 나온다 (정상)
  const isTooShort = gnbSteps?.some(({ state, y }, i) => state === "credits" || Math.abs(y - GNB_STEPS[i][0]) > 1);
  if (isTooShort) judge(gnbSteps.at(-1).gnb === "transparent", "본문이 짧아 헤더 숨김은 건너뜀, 맨 위로 돌아오면 투명", "hk-common-js 블록을 확인하세요");
  else if (gnbSteps) judge(GNB_STEPS.every(([, want], i) => gnbSteps[i].gnb === want), `헤더 숨김 ${GNB_STEPS.map(([y], i) => `${y}:${gnbSteps[i].gnb}`).join(" → ")}`, `기대값 ${GNB_STEPS.map(([y, want]) => `${y}:${want}`).join(" → ")}`);
  else say("-", "스크롤 없는 페이지: 헤더는 크레딧 전까지 투명합니다");
  if (layout.creditsMode === "bottom") {
    judge(end.state === "credits" && end.gnb === "solid" && end.isBylineVisible, `맨 끝 state=${end.state} gnb=${end.gnb} 바이라인 ${end.isBylineVisible ? "보임" : "안 보임"}`, "옆으로 밀리는 화면이 있으면 그것부터 고치세요(휴대폰이 화면을 줄여 보여 위치가 어긋납니다). 없으면 hk-common-js 블록과 .byline 위치를 확인하세요");
    say(end.recommendVisible ? "✓" : "!", `맨 끝 추천 카드 ${end.recommendVisible ? "보임" : "안 보임 — 기사 키가 없거나 추천할 기사가 없으면 뜨지 않을 수 있습니다"}`);
  } else judge(end.state !== "credits", '크레딧(data-credits="end")이 미리 뜨지 않음 — 마지막 화면은 직접 눌러 확인하세요', "끝까지 내리는 것만으로 크레딧이 떴습니다");

  console.log("\n글꼴");
  for (const f of fonts.filter((f) => f.isOriginal)) say(f.loaded ? "✓" : f.error ? "!" : "-", `원본 글꼴 ${f.family}: ${f.loaded ? "불러옴" : f.error ? "실패 — 원본에서는 나오는지 보고, 나오면 주소나 파일을 고치세요" : "첫 화면에서 쓰지 않음"}`);
  for (const f of fonts.filter((f) => !f.isOriginal)) say(f.loaded ? "✓" : !f.declared || f.error ? "✕" : "-", `${f.family}: ${f.loaded ? "불러옴" : !f.declared ? "선언 없음 — <head> 의 hk_fonts.css 링크 확인" : f.error ? "실패 — CDN CORS 허용 목록(localhost:3000) 문제일 수 있습니다. 프론트개발팀 확인" : "첫 화면에서 쓰지 않음"}`);
  if (report.failedRequests.some((r) => r.url.includes(FONT_CDN_HOST))) say("!", `${FONT_CDN_HOST} 요청 실패 — 코드가 아니라 CDN 허용 목록 문제입니다`);

  const missing = [...new Set(report.failedRequests.filter(isLocal).map((r) => decodeURIComponent(r.url)))];
  if (missing.length) {
    console.log("\n없는 파일");
    for (const url of missing) say("✕", url);
  }
  const others = report.failedRequests.filter((r) => !isLocal(r));
  if (others.length) {
    console.log("\n실패한 바깥 요청");
    for (const r of others) say("!", `[${r.viewport}] ${r.url} (${r.failure})`);
  }
  if (report.consoleErrors.length) {
    console.log("\n콘솔 에러");
    for (const message of new Set(report.consoleErrors)) say("!", message.split("\n")[0]);
  }
  console.log(`\n${failCount ? `${failCount}개 항목 실패 — 고친 뒤 다시 돌리세요` : "화면 검사 통과"}\n`);
  process.exit(failCount ? 1 : 0);
}

main().catch((e) => {
  console.error(`✕ ${e.message}`);
  process.exit(1);
});
