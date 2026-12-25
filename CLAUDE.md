# 엄마의 일기장 (mom-diary)

엄마가 글·목소리로 일기를 쓰고, 아들(동탁·동학)이 읽고 반응·답장하는 웹앱.
**엄마가 실제로 매일 쓰는 서비스라서, 끊기지 않게 하는 것이 최우선.**

## 구조

| 위치 | 역할 | 배포 |
|---|---|---|
| `index.html` | 화면 전체 (HTML/CSS/JS 한 파일). `manifest.webmanifest`·`icon-*.png`·`apple-touch-icon.png`은 홈 화면 아이콘용. `badge-96.png`은 알림 상태 표시줄용 | GitHub Pages: `main` 브랜치에 push하면 https://odh-dev.github.io/mom-diary/ 에 반영 |
| `server/Code.js` | Apps Script 서버 (`doPost` API) | clasp로 push한 뒤 배포 |
| `push/worker.js` | 폰 알림 보내는 곳 (Cloudflare Worker `mom-diary-push`). 일기 내용은 거치지 않음 | Cloudflare에 배포 (아래 '알림 서버') |
| `sw.js` | 서비스 워커: 끊겼을 때 화면, 폰 알림 받기. **화면 파일 목록이 바뀌면 `CACHE` 버전(v2…)을 올릴 것** | index.html과 같음 |
| `server/appsscript.json` | Apps Script 설정 (웹앱: 배포자 권한으로 실행, 익명 접근 허용) | 위와 같음 |
| `server/Index.html` | 예전 Apps Script 안 화면. 지금 `doGet`은 이 파일을 쓰지 않음 | 위와 같음 |
| `server/.clasp.json` | scriptId (비밀값 아님) | - |

- Apps Script 프로젝트 ID: `1wIM2d-c4tnrtgVlgPJNYQDhY829KJOk18D4Pz1FJ30hvt_UJ7Mo56Gdo`
- **웹앱 배포 ID (고정): `AKfycbwBN4vqze8nUU_T6rZX3fFUSTNwmNDfPSskkxuZPFpuGvWBOLtKqnDSv_jU2YW7ZN2YMw`**
  `index.html`의 `var API = ...`가 이 주소를 부름. 새 배포를 만들지 말고 항상 이 ID를 업데이트할 것.
- 데이터: 구글 시트 `SHEET_ID`(Code.js), 탭 `일기` / `반응`. 녹음·사진은 드라이브 폴더 `엄마의 일기장 녹음`.
  - `일기` 열: id, 날짜, 날씨, 기분, 내용, 처음 쓴 시각, 고친 시각, 녹음 파일, 사진 파일
  - 글은 항상 앞에 `'`를 붙여 저장(`plain_`) → 시트가 "11/8" 같은 글을 날짜로 바꾸지 않게. 읽을 때는 `'`가 안 보임
  - `반응` 종류: `read` · `heard`(목소리 들음) · `react` · `reply`(아들, 그리고 엄마의 되답장) · `voice`(목소리 답장, 내용 칸 = 드라이브 파일 id) · `hi`(아들의 오늘 안부, 일기id 칸에 `h-날짜`, 하루 한 줄) · `ask`(아들 질문, 일기id 칸에 `q-…`) · `answer`(질문 → 답한 일기 id) · `dismiss`(엄마가 '다음에')

### API
화면은 `POST {fn, args, key}`를 보냄 (`Content-Type: text/plain`, CORS 사전 요청을 피하려고).
`key`는 출입증(`t.…`) 또는 비밀번호. 응답은 `{ok, result}` 또는 `{ok:false, error}`.
- 들어오기: `login(비밀번호, 이름)` → `{ok, who, token}`. 화면은 token만 폰에 저장하고 비밀번호는 저장하지 않음. 비밀번호를 바꾸면 그 사람 token은 저절로 무효
- 비밀번호를 6시간 동안 20번 틀리면 비밀번호 입장이 잠김(token을 가진 폰은 계속 됨). `FAIL_LIMIT`
- 엄마 전용: `getRecent`(옛 화면용), `saveEntry`(글·녹음·사진, `answer`로 질문 연결), `deleteEntry`, `dismissQuestion`
- 가족: `getAllForFamily`, `markRead`, `markHeard`, `react`, `reply`(글 또는 목소리), `deleteReply`(내 것만), `getReplyAudio`, `sayHi`(아들만, `HIS` 문장만), `ask`(아들만), `getQuestions`
- `getAudio`, `getPhoto`: 엄마 또는 가족
- `saveEntry`는 새 일기도 화면이 id(16진수 8자리)를 정해서 보냄(`isNew:true`). 같은 id로 다시 보내면 덮어쓰므로 두 번 저장되지 않음

### 알림 서버 (push/worker.js)
- 주소 `https://mom-diary-push.d-smart-erp-fd204f.workers.dev`, KV `mom-diary-push`(바인딩 `STORE`), cron `30 * * * *`. 엄마가 고른 시각(9·13·18·20시 반)에 오늘의 질문(그날 일기가 없을 때만), 저녁 8시 반에는 20시간 넘게 새 일기를 안 연 아들에게 한 번만
- 알림 서명 열쇠는 Worker가 처음 한 번 스스로 만들어 KV `vapid`에 둠. **지우면 모든 폰이 알림을 다시 켜야 함**
- 알림 문장은 `compose()`에 있음. 일기·답장 내용은 넣지 않음(잠금 화면에 보여서)
- 이곳이 멈춰도 일기장은 정상. 화면은 알림이 안 되면 '카톡으로 알리기'를 띄움

## 비밀값: 코드·저장소에 절대 적지 않기
저장소가 **공개**라서, 비밀번호는 Apps Script **스크립트 속성**에만 둔다.
(편집기 → 프로젝트 설정 ⚙️ → 스크립트 속성)

| 속성 | 형식 |
|---|---|
| `FAMILY_PIN` | 가족이 같이 쓰는 비밀번호. 화면에서 이름을 고른 뒤 입력. 있으면 `PINS`는 쓰지 않음 (2026-12-26) |
| `PINS` | `FAMILY_PIN`이 없을 때만 쓰는 예전 방식. JSON `{"비밀번호":"이름", ...}`. 이름은 `엄마`/`동탁`/`동학` |
| `TOKEN_SECRET` | 출입증을 만드는 값. 코드가 처음에 스스로 만듦. 지우면 모두 비밀번호를 다시 넣어야 함 |
| `MOM_KEY` | 더 이상 쓰지 않음 (2026-11-13 정리). 지워도 됨 |
| `FMT`, `FOLDER_ID`, `VISITS`(아들이 마지막으로 연 시각) | 코드가 직접 관리함. 건드리지 말 것 |

- 속성이 비어 있거나 JSON이 깨지면 **모든 요청이 거절됨** (열려 버리지 않게 막아 둔 것).
- 비밀번호를 바꿀 때는 속성만 고치면 되고, 다시 배포할 필요 없음.
- 커밋 전에 `git diff`에 비밀번호나 열쇠가 들어 있지 않은지 확인할 것.

## 개발·배포

clasp는 `~/.local/bin/clasp`에 설치돼 있음 (전역 npm 권한 문제 때문에 사용자 폴더에 설치).
로그인: `~/.local/bin/clasp login` (`~/.clasprc.json`에 저장됨)

### 화면 (index.html)
1. 수정한 뒤 로컬에서 열어 확인 (실제 API를 부르므로, 시험할 때 저장·삭제는 조심)
2. `git commit` 후 `git push`. 1~2분 뒤 Pages에 반영됨

### 서버 (server/): 서비스가 끊기지 않는 순서
배포 ID는 특정 **버전**에 고정돼 있음. `clasp push`는 HEAD만 바꾸므로 실제 사이트에는 영향이 없음.
```sh
cd server
clasp push -f                                   # HEAD에 올리기 (실제 사이트 영향 없음)
clasp create-version "무엇을 바꿨는지"              # 새 버전 번호 N 생성
clasp create-deployment -V N -d "TEMP test"     # 임시 배포로 먼저 시험
#   → 임시 주소로 읽기 요청 시험 (아래 '확인 방법')
clasp update-deployment AKfycbwBN4vqze8nUU_T6rZX3fFUSTNwmNDfPSskkxuZPFpuGvWBOLtKqnDSv_jU2YW7ZN2YMw -V N -d "설명"
#   → 실제 주소로 다시 시험
clasp delete-deployment <임시 배포 ID>
```
- 스크립트 속성이 새로 필요한 변경이면 **속성을 먼저 넣고** 배포할 것.
- 되돌리기: `clasp list-versions`로 이전 버전 번호를 찾아 `clasp update-deployment <고정 ID> -V <이전 번호>`.
- 새 권한(OAuth 범위)이 필요한 코드면 편집기에서 한 번 실행해 승인해야 웹앱이 동작함.
- `Code.js` 바꾼 뒤에는 `git commit`도 잊지 말 것 (저장소가 서버 코드의 원본).

### 확인 방법 (읽기 요청만)
```sh
curl -sL -H 'Content-Type: text/plain;charset=utf-8' \
  --data '{"fn":"getAllForFamily","args":["<PIN>"],"key":"<PIN>"}' \
  https://script.google.com/macros/s/<배포ID>/exec
```
- `-X POST`를 붙이면 안 됨. 302 리다이렉트를 따라갈 때도 POST를 보내서 에러 HTML이 옴. `--data`만 쓰면 curl이 리다이렉트 때 GET으로 바꿔 줌.
- 확인할 것: 엄마 PIN으로 `getRecent` 성공, 아들 PIN으로 `getAllForFamily` 성공(`who` 맞는지), 틀린 PIN·빈 key·`constructor` 거절.
- 일기 내용은 개인적인 것이므로 출력할 때 개수만 볼 것.

## 화면 기능 메모
### 덜어내기 원칙 (새 기능을 넣기 전에 볼 것)
- 지금 필요한 것만 보이고 나머지는 누르면 나옴. 화면에 버튼을 하나 더하려면 하나를 빼거나 창(`openPanel`) 안에 넣을 것
- 색은 종이·잉크·살구에, 지금 누를 버튼 하나만 빨강(`--mic`). 테이프·점선·기울임·여러 색 카드는 쓰지 않음(표지만 예외)
- 일기 카드: 날짜 한 줄 + 내용 + 읽음 한 줄 + 반응 4개·답장하기 한 줄. 고치기·지우기는 '고치기' 버튼(`entryMenu`), 답장칸은 눌렀을 때만(`talkSet`)
- 엄마 소식(`showNews`)은 아들마다 가장 중요한 것 한 줄. 아들 질문은 따로 카드 없이 오늘의 질문 자리(`openQ`/`showPrompt`)
- 아들 화면 위에는 버튼 두 개(안부 보내기·엄마한테 묻기)만, 편지가 먼저
### 엄마 화면의 원칙 (고칠 때 꼭 지킬 것)
- **어디를 누르는지 보고 알게 (2026-12-25)**: 이름은 '녹음하기 → 녹음 끝내기 → 저장하기' 셋으로 통일. 빨강(`--mic`)은 '지금 누를 버튼' 하나에만 쓰고, 그 위에 할 일 한 문장(`#cue`). 나머지는 글자가 적힌 테두리 버튼(`.small`). 아이콘만 있는 버튼·밑줄 글씨 버튼은 엄마 화면에 쓰지 않음
- 한 번에 하나만: 처음엔 마이크와 기분 얼굴만, 녹음 중엔 녹음만, 저장할 것이 생기면 저장하기가 바로 아래에. 기분·사진·날씨는 '기분·사진 붙이기'를 눌러야 나옴(`syncBar`, `extraOpen`)
- **저장하기 버튼은 저장할 것이 생기는 순간부터 항상 화면 안에 보여야 함**(`#saveBar`, sticky). 예전엔 녹음 뒤 버튼이 화면 밖에 있었음
- 다 하면 끝났다고 분명히: 오늘 남겼으면 `#doneBox`(`showDay`)
- 연속 기록·빠진 날·"며칠째 안 왔어요" 같은 말은 쓰지 않음 (엄마도 아들도 부담스럽지 않게)
- `PROMPTS`는 index.html과 push/worker.js, `HIS`는 index.html·server/Code.js·push/worker.js가 똑같아야 함
- 기분만 남긴 날(글·목소리·사진 없음)은 같은 날 나중에 남긴 말과 한 장으로 합쳐짐(같은 id)
### 2026-12-25 업그레이드
- 폰 알림: 새 일기·답장·반응·질문. 켜기 카드(`renderPush`)와 설정 창(`openSettings`). 아이폰은 홈 화면에 추가한 뒤에만 가능
- 알려 주기(`tell`): 알림이 모두 가면 짧은 안내만, 못 가면 '카톡으로 알리기'(`nudge`)
- 저장 전 목소리·사진은 IndexedDB(`mom-diary`/`kv`/`media`)에, 글은 localStorage `draft`에 보관. 못 보낸 일기는 `pending` 표시 → 연결되면 `resend()`
- 불러온 일기는 localStorage `cache`에 두고 먼저 보여 줌(나가기 하면 지움)
- 목록은 바뀐 카드만 다시 그림(`render`의 `sig`/`soc`). **통째로 다시 그리면 듣던 목소리와 쓰던 답장이 끊김**
- 읽음은 화면에 1.2초 이상 보였을 때만(`watchReads`), 목소리를 80% 넘게 들으면 '들었어요'
- 녹음은 `record()` 하나를 일기와 답장이 같이 씀. 한 번에 하나(`live`)
- 카톡 안 브라우저면 폰의 기본 브라우저로 넘김(`leaveKakao`)
- 날마다 바뀌는 질문 `PROMPTS`, 기념일 인사 `dressUp()`

### 그 전부터 있던 것
- 카톡으로 알리기: 저장·반응·답장·질문 뒤 아래쪽에 뜨는 카드. `navigator.share`(폰 공유 창) → 안 되면 문장+주소를 복사.
- 질문: 아들이 "엄마한테 묻기"로 남기면 엄마의 오늘의 질문으로 나오고, 그 상태로 글·목소리를 보내면 답으로 연결됨(기분만 보내면 답이 아님).
- 사진: 화면에서 긴 쪽 1600px JPEG로 줄여서 올림. 카드에 자동으로 불러옴(동시 2개).
- 글씨 크기: 설정 창, `--fs`(1 / 1.15 / 1.3), localStorage `fs`.
- 홈 화면 추가: 안드로이드 크롬 `beforeinstallprompt`가 오면 안내 카드. 아이콘은 `manifest.webmanifest`.
- 목소리 → 글자 자동 변환은 넣지 않음: 갤럭시 크롬에서 녹음과 음성 인식을 동시에 돌리면 녹음이 망가질 수 있어서. 글로 쓰기 탭의 키보드 마이크를 쓰도록 안내.
