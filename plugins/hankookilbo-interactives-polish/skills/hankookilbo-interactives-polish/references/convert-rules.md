# 고치는 규칙 — 외부에서 만든 페이지를 한국일보 규약에 맞추기

> `prepare.js`가 결과물 폴더를 만들고 「할 일」을 줄 번호로 알려 준 뒤, 그 줄을 고칠 때 읽는다.
> 규약의 근거는 같은 폴더의 `common-area.md`(헤더·크레딧)·`byline-and-share.md`·`theming.md`·`structure.md`·`template-overview.md`에 있다. 새로 만드는 스킬과 함께 쓰는 문서라, 막힐 때 필요한 곳만 찾아본다. 거기 나오는 `hankookilbo-interactives-libs`·`frontend-design`·`brief.md`와 "글꼴은 두 가지만, 글꼴 파일 금지"는 새로 만들 때의 이야기라 여기서는 쓰지 않는다. 여기에는 **원본을 어떻게 바꾸는지**만 있다.

## 두 방식

| | 옮겨 심기 `move` (기본) | 덧붙이기 `keep` |
|---|---|---|
| 하는 일 | 공식 템플릿에 원본의 본문·스타일·스크립트를 옮긴다 | 원본 코드는 두고 필수 메타·통계·헤더·바이라인·제어 코드만 넣는다 |
| 스크롤 | `.body-wrapper` | 원본 그대로 (창 스크롤) |
| 쓰는 때 | 아래 이유가 하나도 없을 때 | `inspect_source.js`가 이유를 하나라도 찾았을 때 |

`keep` 이유: React·Vue 등으로 빌드한 페이지, 화면의 글을 스크립트가 그리는 페이지, 캔버스 게임·3D, GSAP `pin`·`scrub`, 창 스크롤 라이브러리(Lenis, fullPage 등),
긴 스크립트(400줄 초과), 압축된 스크립트, 스타일을 층(`@layer`)으로 나눈 페이지(Tailwind 4), 스타일을 클래스 이름으로 만들어 내는 페이지(Tailwind CDN), 옮기면 배경이 달라지는 페이지(좁은 본문에 깐 그라데이션·사진, 반투명 배경), `<html data-theme>`로 화면 색을 바꾸는 페이지. 사용자에게 묻지 않고 정하며, 이유는 `brief.json`의 `modeReason`에 적는다.

`move`로 시작했는데 대조 결과가 원본과 달라지고 **두 번 고쳐도 같아지지 않으면** `keep`으로 바꾼다. `brief.json`의 `mode`를 `keep`으로 고치고
`prepare.js "<결과물 폴더>" --again`을 돌린다. 지금까지의 결과물은 `.hk-before-…/`에 남고, 공유 이미지는 그대로 쓴다.

## `prepare.js`가 이미 해 둔 것

다시 하지 않는다.

- 제목·요약글·주소·게시일·바이라인·기사 키를 들어갈 자리마다 채움
- 원본의 글꼴(이름, 링크, `@import`, `@font-face`, 글꼴 파일)을 그대로 옮김. 기본 글꼴 `var(--font-base)`(Pretendard, `hk_fonts.css`)는 두 경우에만 씀
  - 원본이 글꼴을 정하지 않은 글. `keep`에서는 `<style id="source-font">`가 가장 약한 순위로 깔아 두므로 원본에 정한 글꼴이 늘 이긴다
  - 원본도 Pretendard를 쓰는 글. 원본의 Pretendard 링크·파일은 빼고 이름만 `'Pretendard Variable'`로 바꾼다(뒤에 적힌 글꼴은 그대로). Pretendard JP·GOV·Std는 다른 글꼴이라 원본 것을 쓴다. 스크립트가 `Pretendard`를 이름으로 부르면(캔버스 등) 링크·파일을 남긴다
- 원본 폴더에 파일이 없는 `@font-face`를 빼고 `!`로 알림
- 헤더·바이라인·추천 기사는 원본의 글꼴과 상관없이 기본 글꼴로 나옴
- 템플릿과 이름이 같은 원본의 CSS 변수(`--font-serif`, `--gnb-h` 등)를 `--page-…`로 바꿈
- 다른 통계·공유 스크립트(GA, 태그 관리자(GTM), Clarity, Hotjar, 네이버, 카카오 등)와 원본 메타·파비콘을 뺌. 페이지를 움직이는 코드에 통계 호출이 섞여 있으면 남기고 할 일로 알림
- `/`로 시작하는 주소와 대소문자가 다른 파일 이름을 맞춤, 안 쓰는 파일·원고·소스는 옮기지 않고 이름만 알림. 사진·영상·자료는 빠진 것일 수 있어 `!`로 따로 알림.
  `img/${i}.jpg`처럼 이름을 조합해 부르는 폴더에서는 확장자가 맞는 파일을 옮기고 이름을 알림. 링크로 걸린 첨부 파일(PDF 등)도 옮김
- (`keep`) 빌드할 때 `/`로 정한 기준 주소를 올린 자리에 맞게 바꿈 (webpack의 `r.p="/"`, Vite의 `return"/"+e`)
- 페이지 안에 박힌 큰 이미지와 바깥 주소의 `<img>`를 `img/` 파일로 뺌
- (`move`) 원본의 `body`를 `<main>` 안의 상자 `<div class="source-body">`로 바꿈. `body`의 클래스·속성·`body { … }` 규칙과 스크립트의 `document.body`(→ `hkPage.body`)·`$("body")`가
  모두 이 상자를 가리킨다. 새로 고칠 때도 `body`가 아니라 `.source-body`를 쓴다
- (`move`) 원본의 배경을 그대로 옮김. `body`의 배경색·사진·그라데이션은 `.source-body`에, `html`의 배경은 본문 양옆까지 깔리게 그 바깥 `<main>`에 들어간다.
  원본에 없던 자리(헤더 자리·바이라인)와 본문 양옆은 원본의 배경색(`--bg-base`)이 되고, 어두운 화면 버튼처럼 나중에 색이 바뀌어도 따라간다 (`source-bridge`)
- (`move`) 스크립트가 태그 이름으로 찾는 것(`querySelectorAll("button")`)을 본문 안으로 좁힘 (공유 버튼까지 잡지 않게)
- (`move`) `button { … }`·`h2 { … }`·`.title { … }`처럼 바이라인까지 번지는 규칙 앞에 `:where(.source-body)`를 붙여 본문 안으로 좁힘 (우선순위는 그대로)
- (`move`) 템플릿이 없애는 기본 여백·글머리표·링크 밑줄을 본문 안에서 되살림 (`<style id="source-reset">`)
- (`move`) `window.scrollY`·`addEventListener("scroll")`·`$("html, body").animate`·`body.style.overflow`·`body.modal-open { overflow: hidden }`을 `.body-wrapper` 기준으로 바꿈 (스크립트에서는 `hkPage.scroller`).
  `hkPage`는 `<head>`의 `<script id="source-bridge">`가 정한다. 새로 고치는 코드에서도 이 이름을 쓴다.
  `href="#"`(맨 위로)도 움직이게 이음

## `move`에서 고치는 것

| 원본에 있는 것 | 고치는 법 |
|---|---|
| 배경이 그라데이션인 페이지의 맨 끝 | 본문 끝 색과 바이라인 배경(`--bg-base`)이 달라 줄이 생기면 `.byline { background-color: <그라데이션의 끝 색> }`. 글자가 읽히는지 본다 |
| 첫 화면·한 화면 `100vh`·`100dvh` | `var(--screen-h)`. 스크롤 중간의 장식용 화면은 그대로 두어도 된다 |
| `position: sticky; top: 0` | `top: var(--sticky-top)` |
| `position: fixed; top: 0`인 진행 막대·목차 | `top: var(--gnb-h); transition: top .3s`에 `html[data-gnb="hidden"] <선택자> { top: 0 }`을 함께 둔다. 헤더는 내리면 숨으므로 따라 올라가지 않으면 위에 빈 띠가 남는다. 본문은 `z-index`를 아무리 올려도 헤더 아래에 깔린다. 화면 전체를 덮는 팝업은 `inset: 0`을 두고, 닫기 버튼과 내용이 헤더에 가리지 않게 `padding-top: var(--gnb-h)`를 준다 |
| 자체 로고·메뉴 줄, 저작권 줄, 공유 버튼, 바이라인 | 공통 부분과 겹치므로 뺀다. **본문 안을 오가는 목차**(챕터 이동)는 내용이므로 남기고 위치만 옮긴다. 로고만 빼서 남은 목차의 자리가 바뀌면 정렬을 맞춘다. 뺀 것은 결과를 알릴 때 말한다 |
| 공통 부분과 겹치는 클래스 `.hidden`·`.loading`·`.byline`·`.full-loader`·`.body-wrapper` | 원본 쪽 이름을 바꾼다 (`.hidden` → `.is-hidden`). HTML·CSS·JS를 모두 |
| `offset().top`, `getBoundingClientRect().top + scrollY` | `.body-wrapper` 기준으로 맞춘다. jQuery `offset().top`은 화면 기준값이 되므로 스크롤 값과 비교하는 식이면 `$(".body-wrapper").scrollTop()`을 더한다. 간단하면 `IntersectionObserver`로 바꾼다 |
| 페이지 전체를 감싸 스스로 스크롤하는 상자 (`height: 100vh; overflow-y: scroll`) | 높이와 `overflow`를 지워 `.body-wrapper`가 스크롤하게 한다. `scroll-snap-type`은 `.body-wrapper`로 옮긴다 |
| `const doc = document.documentElement`처럼 이름을 붙여 쓰는 것 | 스크롤 값·높이를 읽는 데 쓰면 `hkPage.scroller`로. 클래스나 CSS 변수를 다는 데 쓰면 그대로 |
| 스크롤 라이브러리 | 스크롤 컨테이너를 `.body-wrapper`로 지정한다. GSAP ScrollTrigger는 `scroller: ".body-wrapper"`, Scrollama는 `root` |
| 스크립트가 그리는 **기사 글** | `<main>` 안에 HTML로 옮긴다. 퀴즈 문항·차트 수치 같은 상호작용 데이터는 그대로 둔다 |
| 한 화면씩 바뀌는 페이지 (`data-credits="end"`) | `.source-body { position: relative; height: var(--screen-h); overflow: hidden }`으로 두고, 마지막 화면으로 갈 때 `hkCommon.showCredits(마지막 화면 요소)`, 처음으로 돌아갈 때 `hkCommon.hideCredits()`. 마지막 화면은 `overflow-y: auto` (바이라인이 그 안에 붙는다) |
| 한 화면인데 마지막 화면이 없는 페이지 (지도·차트 하나) | `credits`를 `bottom`으로 둔다. 본문 높이는 `var(--screen-h)`, 바이라인은 그 아래로 스크롤해서 본다 |

## `keep`에서 고치는 것

원본이 움직이는 방식을 바꾸지 않는다. 아래에 걸리는 것만 고친다. `project-style` 블록에 덮어쓰는 규칙을 추가하는 것이 기본이고, 압축된 파일은 손대지 않는다.

| 원본에 있는 것 | 고치는 법 |
|---|---|
| 화면 위에 고정된 메뉴·진행 막대 | `project-style`에서 `top: var(--gnb-h)`와 `html[data-gnb="hidden"] <선택자> { top: 0 }`. 로고·제목만 있는 줄이면 `display: none`. 헤더의 `z-index`는 650이다. 이보다 큰 고정 요소는 헤더를 가린다 |
| 휴대폰에서 옆으로 밀림 | `project-style`에 폭을 줄이는 규칙 (예: `img { max-width: 100%; height: auto }`) |
| 헤더 로고가 배경에 묻힘 | 배경은 바꾸지 않고 로고 색만 바꾼다. `project-style`에 `:root { --hk-header-bg: <첫 화면 색> }`을 넣으면 그 색의 밝기에 맞춰 로고가 검은색이나 흰색이 된다 |
| 바이라인 글자가 배경에 묻힘 (그라데이션의 끝 등) | `project-style`에 `#hk-common-byline { --hk-text: #fff !important }` (밝은 배경이면 `#111`) |
| 한 화면 게임·퀴즈 | 마지막 화면이 분명하면 `credits: "end"` + `hkCommon.showCredits(요소)`. 알 수 없으면 `brief.json`에 `"stage": true`를 넣고 `prepare.js "<결과물 폴더>" --again` — 원본을 헤더 아래 한 화면에 가두고 바이라인을 그 아래에 둔다. 손으로 고친 것은 빠지므로 다른 것보다 먼저 정한다 |
| 주소에 따라 화면이 바뀌는 앱 (React Router 등) | 올린 주소가 `/interactive/<이름>/`이라 빈 화면이 된다. 소스가 있으면 `HashRouter`나 `basename`으로 고쳐 다시 빌드한다. 소스가 없으면 「못 하는 것」으로 알린다 |
| 빌드된 페이지인데 사진·조각 파일을 `/`나 `/_next/`에서 찾음 (대조에서 깨진 사진, 화면 검사에서 없는 파일) | 압축된 파일에서도 기준 주소만은 고친다. 그 글자(`"/_next/"` 등)를 찾아 `"./_next/"`로 바꾼다. 그래도 안 되면 소스가 있어야 한다 — 「못 하는 것」으로 알린다 |
| 압축된 파일 안의 다른 통계 (`self_check.js`의 "다른 곳의 통계 코드 없음"이 ✕) | 압축된 파일에서도 통계의 주소와 번호 글자만은 지운다. `"https://www.google-analytics.com/analytics.js"`, `"GTM-ABC1234"` 같은 문자열을 찾아 `""`로 바꾸고, 페이지가 그대로 움직이는지 본다 |
| 원본에 남은 주석 | `keep`은 주석을 지우지 않는다(React 등이 표시로 쓴다). 취재 메모·이름·연락처가 든 것만 지운다. `<!--$-->` 같은 기호 주석은 둔다 |

## 두 방식 모두

| 원본에 있는 것 | 고치는 법 |
|---|---|
| 원본 폴더에 글꼴 파일이 없음 (`prepare.js`가 `!`로 알림) | 다른 글꼴로 바꾸지 않는다. 5단계에서 글꼴 이름을 알리고 파일을 받으면 결과물의 같은 자리에 넣고 뺀 `@font-face`를 되살린다 |
| 글꼴 파일이 커서 용량을 넘음 (`self_check.js`의 용량이 ✕) | 페이지에서 쓰지 않는 굵기의 `@font-face`와 그 파일만 지운다. `.woff2`가 함께 있으면 같은 글꼴의 `.ttf`·`.otf`·`.woff`도 지운다 |
| `prepare.js`가 쓰는 곳을 찾지 못해 옮기지 않은 사진·영상·자료 (`!`) | **눌러야 나오는 사진은 검사에서도 안 잡히므로 여기서 확인한다.** 원본 코드에서 그 폴더 이름과 파일 이름(확장자를 뺀 부분도)을 찾는다. `DIR + "/" + name + ".jpg"`처럼 이름을 만들어 부르면 쓰는 파일이다. 결과물의 같은 자리에 복사하고 눌러서 나오는지 본다. 코드에 흔적이 없으면 안 쓰는 파일이니 그대로 둔다. 사용자에게 묻지 않는다 |
| `prepare.js`가 이름을 조합해 부른다고 보고 옮긴 파일 | 알려 준 이름을 훑어본다. 페이지에 나오지 않는 것(편집 전 원본 사진, 안 쓴 자료)은 결과물에서 지운다. 자료 파일(`.csv`·`.txt`)은 열어서 연락처 같은 비공개 내용이 없는지 본다. 페이지가 쓰는 파일에 그런 내용이 있으면 지우지 말고 5단계에서 알린다 |
| 다른 `.html`로 가는 링크 | 올리는 페이지는 `index.html` 하나라 끊어진다. 그 페이지를 한 페이지로 합칠지 따로 올릴지는 사용자가 정할 일이라 5단계에서 알린다 |
| 원본의 `class="byline"` | 원본의 바이라인이면 뺀다(이름은 2단계 추천에 쓴다). 다른 뜻으로 쓴 것이면 이름을 바꾼다 |
| 페이지 길이로 계산하는 진행 막대 | 바이라인까지 길이에 들어가 본문 끝에서 다 차지 않는다. 읽을 수 있는 코드면 본문 상자(`move`는 `.source-body`) 높이로 바꾸고, 압축된 파일이면 한 줄로 알린다 |
| jQuery·GSAP 같은 라이브러리 | 버전을 바꾸거나 빼지 않는다. `http://` 주소만 `https://`로 바꾼다 |

## 빌드가 필요한 원본

`.jsx`·`.tsx` 소스만 있고 `dist`·`build`·`out`이 없는 폴더다. 원본 폴더에서는 빌드하지 않는다(파일이 바뀐다).

1. 원본을 임시 폴더로 복사한다 (`node_modules` 제외).
2. 임시 폴더에서 `npm install` → 주소가 상대 경로가 되게 빌드한다. Vite는 `npx vite build --base=./`, Next.js는 `output: "export"`, Create React App은 `package.json`에 `"homepage": "."`.
3. 빌드 결과물을 원본 폴더 옆이 아니라 **작업 폴더 안** `dist/`에 복사하고 `inspect_source.js`부터 다시 한다.

시작하기 전에 "이 페이지는 한 번 변환해야 해서 프로그램을 내려받아야 합니다. 진행할까요?"라고 묻고, 좋다고 하면 한다.

## 바꾸지 않는 것

- **글.** 오탈자가 보여도 고치지 않고 알리기만 한다.
- **사진·영상과 그 출처 글.** 출처가 있든 없든 묻지도, 확인하지도, 목록으로 알리지도 않는다. 원본에 적힌 출처 글은 다른 글처럼 그대로 옮긴다.
- **색·배치·움직임.** 규칙 때문에 꼭 바뀌는 것(위 표)만 바꾼다. 더 예쁘게 고치지 않는다.
- **외부 자료 연결**(구글시트, 지도, API). 그대로 두고 게재 요청문에 자동으로 적히게 한다.
- `hk-common-css`·`hk-keep-css`·`hk-keep-js`·`hk-common-js` 블록과 `<ul class="share-tools">`. 고치면 `self_check.js`가 잡는다.
