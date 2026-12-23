# 한국일보 인터랙티브

한국일보 인터랙티브 기사 페이지를 원고·사진으로 새로 만드는 플러그인입니다. 기획 질문부터 브라우저에서 보며 고치기, 자체 점검, 전달용 zip 만들기까지 진행합니다. 사내 제작자와 외주 제작사가 같은 플러그인을 씁니다.

다른 AI나 도구로 **이미 만든 페이지**를 한국일보 규약에 맞게 고치려면 [`hankookilbo-interactives-polish`](../hankookilbo-interactives-polish)를 설치하세요. 둘 다 설치해도 됩니다.

## 설치

```bash
/plugin marketplace add hkilbo/claude-plugins
```

```bash
/plugin install hankookilbo-interactives@hankookilbo
```

설치 후 **새 세션부터** 스킬이 인식됩니다. 디자인 방향을 잡는 Anthropic 공식 `frontend-design` 플러그인이 함께 설치됩니다.
zip 을 풀어 `claude --plugin-dir <폴더>` 로 쓸 때는 이 플러그인이 자동으로 깔리지 않으므로 **먼저** `claude plugin install frontend-design@claude-plugins-official` 을 실행합니다. 안 깔려 있으면 플러그인이 아무 메시지 없이 로드되지 않습니다.

## 필요한 것

- **Git** — Mac에는 대개 있습니다. Windows에서 설치 첫 줄에 `git`을 찾을 수 없다고 나오면 [Git for Windows](https://git-scm.com/downloads/win)를 설치하고 새 창에서 다시 입력하세요.
- **Node.js** — 버전 22 이상을 권합니다.
- **Chrome 또는 Edge** — 이미 설치된 것을 씁니다. 공유 이미지 만들기와 화면 점검에 쓰입니다.

그 밖에 설치하는 것은 없습니다. 0.5.0까지 쓰던 Playwright·Python·zip 명령은 더 이상 필요하지 않습니다.

## 무엇을 할 수 있나

**새로 만들기** (`hankookilbo-interactives`) — "인터랙티브 페이지 만들어줘", "이 사진들로 스크롤 스토리 만들어줘" 처럼 말하면 기획 질문부터 시작합니다. 개발 지식이 없어도 질문에 답하면 됩니다.

1. 기획 인터뷰 — 연출 방식(스크롤 여정형, 예전/지금 비교 슬라이더, 타임라인, 지도 경로형, 풀스크린 갤러리, 화면 넘김 게임형), 크레딧 위치, 소재·원고, 메타 정보 확인
2. 공식 템플릿(`index.html` 한 파일)을 복사해 제작 — 설치·빌드가 없습니다. 한국일보 필수 스크립트·헤더·바이라인이 포함되고, 헤더·추천 카드는 `<html data-*>` 공통영역 API(v2)로 동작하고, 헤더 아이콘 색은 페이지 배경색을 보고 자동으로 맞춥니다
3. `localhost:3000`에 띄워 보면서 고치기 — 필수 식별자·메타 일치·헤더·GNB 동작 검사는 자동으로 돌고, 담당자는 브라우저에서 보고 고칠 곳만 말하면 됩니다
4. "마무리해줘"라고 하면 최종 검사 후 전달용 zip 생성 — zip 안에는 올릴 파일(`index.html`·`share.jpg`·`share_kakao.jpg`+본문 이미지·`data/`·따로 둔 `.css`·`.js`)만 들어 있어, 풀어서 그대로 올리면 됩니다

**라이브러리 고르기** (`hankookilbo-interactives-libs`) — 캐러셀, 스크롤 인터랙션, 지도, 지도 위 데이터, 상태 공유가 필요할 때 쓸 라이브러리와 붙이는 방법을 정합니다. 라이브러리 없이 CSS·vanilla JS로 충분한 경우도 함께 판단합니다.

## 한국일보 담당자에게 받아야 하는 것

- **기사 키**("A"+숫자 19자리) — 서비스기획부가 발행합니다. 없어도 zip은 만들 수 있고 게재 요청문에 "미입력"으로 적힙니다. 게시하기 전에는 실제 값이 있어야 합니다.
- **올리기** — 스킬이 만든 zip과 게재 요청문을 플랫폼개발부문에 보냅니다. 직접 올릴 권한이 있으면 zip을 풀어 나온 `<폴더명>` 폴더를 AWS 콘솔에서 S3 버킷의 `articles/` 아래에 그대로 올립니다.
