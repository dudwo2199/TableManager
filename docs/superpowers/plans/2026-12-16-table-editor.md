# TableManager 3~4단계 (표 편집기) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 엑셀 대신 툴 전용 파일 `.kgtm`을 원본으로 삼아, 기존 xlsx를 수식째 한 번에 가져오고, 웹에서 엑셀처럼 수식까지 편집·저장하고, `.kgtm`의 계산값으로 기존과 바이트 단위로 같은 JSON을 내보낸다.

**Architecture:** 파일 형식(`kgtm/`), 수식 계산(`formula/`), 가져오기(`xlsx/importXlsx.ts`), 편집 상태(`editor/`), 화면(`ui/`)을 나눈다. 계산은 HyperFormula 한 곳에서만 하고, 그 결과를 1단계의 `SheetData`로 바꿔 기존 `convertTable`·`exportAll`을 그대로 쓴다(내보내기 규칙은 손대지 않는다). 편집기는 HyperFormula 인스턴스를 살아 있는 상태로 들고 있고(참조 자동 보정·재계산·되돌리기를 엔진에 맡김), 그리드는 직접 만든 가상 스크롤 DOM 표다. `tablemanager.json`이 있는 작업 폴더만 편집기로 열고, 없으면 "엑셀에서 가져오기(전환)" 화면을 보여 준다. 2단계의 xlsx 내보내기 경로는 마지막에 지운다.

**Tech Stack:** 1~2단계와 같음 + HyperFormula `^4.0.0`(GPLv3, `licenseKey: 'gpl-v3'`). 그리드·그래프 라이브러리는 쓰지 않는다(아래 판단).

**Spec:** `docs/superpowers/specs/2026-12-15-tablemanager-design.md` (개정 2. 이 계획은 10장 3단계와 4단계를 함께 구현한다. 그래프·이미지 열·맵은 별도 계획.)

**UI 시안:** `docs/superpowers/mockups/Main.dc.html`(편집 화면), `Export.dc.html`(내보내기 창). 색·글꼴·배치는 시안과 1단계 `src/ui/app.css`를 따른다.

## 작성자 판단 (기획서가 빌더에게 맡긴 것)

- **3·4단계를 한 계획으로 묶는다.** 3단계만으로는 `.kgtm`을 만들 수 있어도 열어 고칠 수 없어서 사용자가 쓸 수 있는 결과가 없다. 대신 Task 1~8만 끝나도 "가져오기 → `.kgtm`에서 내보내기"가 동작하도록 순서를 잡았다(중간 배포 가능).
- **그리드는 직접 만든다.** 1~4행 머리 고정 + 틀 고정 열 + 출력 열 강조 + 수식 오류 강조를 라이브러리 위에서 맞추는 비용이, 고정 높이 행 가상 스크롤을 직접 만드는 비용보다 크다. 목표: 5000행 × 30열에서 스크롤이 끊기지 않음.
- **되돌리기**: 셀·행·열·시트 구조 변경은 HyperFormula의 `undo/redo`에 맡기고, 엔진이 모르는 것(열 너비·열 타입·틀 고정·시트 순서)은 편집기 쪽 기록으로 따로 쌓는다. 기록 하나는 `{ kind: 'engine' } | { kind: 'meta'; undo(); redo() }`.
- **`.kgtm` 세부**: 날짜·기간 셀은 `{ "v": 45352, "fmt": "datetime" }` 객체로 적는다. 문자 그대로 `'`나 `=`로 시작하는 문자열은 앞에 `'`를 하나 붙여 저장한다(읽을 때 하나 뗀다).
- **수식 결과 숫자**는 유효숫자 15자리로 맞춘다(`Number(v.toPrecision(15))`). 수식이 아닌 셀의 숫자는 손대지 않는다. HyperFormula의 자체 반올림(`smartRounding`)은 끈다.

## Global Constraints

- 라이선스 GPLv3. HyperFormula는 `licenseKey: 'gpl-v3'`. 새 의존성은 GPLv3 호환만.
- 화면 문구는 한국어(~요 말투). Edge/Chrome 전용.
- 시트 규칙: 1행 출력 여부(값이 1), 3행 설명, 4행 필드명, 5행~ 데이터, `def` 시트 제외(대소문자·앞뒤 공백 무시).
- 내보내기 JSON은 기존 Exporter와 **바이트 단위 동일**. 출력 셀의 수식 오류는 실패(위치 표시). 1단계 골든 픽스처(`tests/fixtures/`)를 그대로 기준으로 쓴다.
- `.kgtm`은 UTF-8 JSON, 2칸 들여쓰기, 행 하나가 한 줄. **열기 → 저장이 같은 바이트**.
- 저장·내보내기는 `createWritable()`(닫을 때 한 번에 반영). 저장 실패 시 편집 내용은 메모리에 남기고 알린다. xlsx로는 저장하지 않는다.
- 툴은 xlsx를 지우지 않는다.
- 커밋: 접두사 `[ADD]`/`[CHG]`/`[DEL]`/`[FIX]`, 한국어 본문, `Co-Authored-By` 줄 금지.

## Review Focus

1. **수식 결과의 부동소수 꼬리**(`=0.1+0.2`, `=1/3*3`) — 엑셀처럼 `0.3`, `1`로 내보내야 하고, 가져온 `PL_CHARACTER`·`PL_STAGE`를 `.kgtm`에서 내보낸 결과가 1단계 골든과 같아야 한다. → Task 2, Task 8.
2. **엔진이 모르는 함수 / `#REF!`가 출력 열에 있음** — 가져오기 보고서에 함수 이름·셀이 나오고, 내보내기는 셀 위치와 함께 실패해야 한다. → Task 5, Task 8.
3. **저장 도중 실패**(권한 해제, 디스크 오류) — 기존 `.kgtm`은 그대로, 편집 내용도 그대로, 저장 안 한 표시도 그대로. → Task 7, Task 14.
4. **수식이 가리키는 위쪽에 행 삽입 / 열 삭제** — 참조가 자동으로 따라가고, 열 너비·열 타입도 같이 밀린다. 되돌리기 한 번으로 원래대로. → Task 10.
5. **엑셀에서 복사한 탭 구분 텍스트**(따옴표로 감싼 줄바꿈 셀, `=`로 시작하는 값, 빈 칸) — 붙여넣기 결과가 엑셀과 같아야 하고, 툴 안에서 복사한 수식은 상대 참조가 밀려야 한다. → Task 12.

---

## 파일 구조

```
src/kgtm/types.ts            KgtmDoc, KgtmSheet, KgtmCell, KgtmColumn 타입
src/kgtm/format.ts           parseKgtm(text) / serializeKgtm(doc), 문자열 이스케이프
src/formula/engine.ts        KgtmDoc → HyperFormula 인스턴스, 계산값 → SheetData
src/project/settings.ts      tablemanager.json 읽기·쓰기, 기존 구조에서 만들기
src/xlsx/importXlsx.ts       xlsx → KgtmDoc + 엑셀 저장 계산값
src/xlsx/importReport.ts     엔진 계산값과 엑셀 계산값 비교, 지원 안 하는 함수 목록
src/platform/project.ts      작업 폴더(.kgtm 목록·읽기·쓰기, tablemanager.json)
src/export/runner.ts         (수정) .kgtm에서 내보내기
src/editor/model.ts          편집 상태: 엔진 + 시트 메타 + 되돌리기 기록
src/editor/clipboard.ts      탭 구분 텍스트 ↔ 셀 값
src/ui/Shell.tsx             위 메뉴·왼쪽 목록·가운데 문서 자리
src/ui/ImportDialog.tsx      엑셀에서 가져오기 + 보고서
src/ui/editor/Grid.tsx       가상 스크롤 표
src/ui/editor/FormulaBar.tsx 셀 주소·수식·결과
src/ui/editor/SheetTabs.tsx  시트 탭(추가·이름 바꾸기·삭제·순서)
src/ui/editor/StatusBar.tsx  출력 열 수·데이터 행 수·오류 수
src/ui/editor/TableEditor.tsx 위 넷을 묶는 편집 화면
src/ui/ExportPanel.tsx       (수정) .kgtm 기준, 편집 중 문서는 저장 후 내보내기
```

---

### Task 1: `.kgtm` 형식

**Files:**
- Create: `src/kgtm/types.ts`, `src/kgtm/format.ts`
- Test: `src/kgtm/format.test.ts`

**Interfaces:**
- Produces:
  - `type KgtmCell = null | number | string | boolean | { v: number; fmt: 'datetime' | 'duration' }`. **메모리에서도 파일과 같은 표기를 쓴다**: `=`로 시작하는 문자열은 수식, 문자 그대로의 값이 `=`나 `'`로 시작하면 앞에 `'`를 하나 붙인 채로 들고 있다. `parseKgtm`은 문자열을 바꾸지 않는다.
  - `interface KgtmColumn { width?: number; type?: 'image'; imageDir?: string }`
  - `interface KgtmSheet { name: string; columns: KgtmColumn[]; frozen: { rows: number; cols: number }; rows: KgtmCell[][] }`
  - `interface KgtmDoc { format: 'tablemanager-table'; version: 1; sheets: KgtmSheet[] }`
  - `parseKgtm(text: string): KgtmDoc` — 형식이 틀리면 `KgtmFormatError`(메시지 한국어, 어느 시트인지 포함)
  - `serializeKgtm(doc: KgtmDoc): string`
  - `isFormula(cell: KgtmCell): cell is string` — `=`로 시작하는 문자열
  - `displayText(cell: KgtmCell): string` — 수식은 그대로, `'`로 시작하는 문자열은 `'` 하나를 뗀 값, null은 `''`, 날짜 셀은 `String(v)`
  - `cellFromInput(text: string): KgtmCell` — 사용자가 입력한 글자를 셀 값으로: `=`로 시작하면 수식, `Number()`로 읽히는 숫자 표기면 number, `TRUE`/`FALSE`(대소문자 무시)는 boolean, 빈 문자열은 null, `'`로 시작하면 `'`를 하나 더 붙인 문자열, 그 밖은 문자열 그대로

- [ ] **Step 1: 실패하는 테스트** `format.test.ts`:
  - 기획서 9.3의 예시 문서를 `serializeKgtm` → 결과가 들여쓰기 2칸, `rows`의 각 행이 한 줄(`[1, 1]`처럼 `, ` 구분), 마지막 줄바꿈 하나.
  - `serializeKgtm(parseKgtm(x)) === x` (예시 문서, 빈 시트, 빈 행 `[]`, 날짜 셀 객체, 한글, `null` 섞인 행).
  - `isFormula('=A1')===true`, `isFormula("'=A1")===false`, `displayText("'=A1")==='=A1'`, `displayText("''x")==="'x"`, `cellFromInput("'=A1")==="''=A1"`, `cellFromInput('12.5')===12.5`, `cellFromInput('true')===true`, `cellFromInput('')===null`, `cellFromInput('abc')==='abc'`.
  - 잘못된 입력: `format`이 다르면 `KgtmFormatError('테이블 파일이 아니에요')`, `rows`가 배열이 아니면 `'<시트이름> 시트: rows 형식이 맞지 않아요'`.
- [ ] **Step 2:** `npx vitest run src/kgtm` → FAIL.
- [ ] **Step 3:** 구현. 직렬화는 `JSON.stringify`를 조각마다 쓰고 줄 배치는 직접 한다(행 배열·열 객체는 한 줄). `columns`가 없거나 `frozen`이 없는 입력은 `[]` / `{rows:4, cols:0}`으로 채워 읽는다(쓸 때는 항상 적는다).
- [ ] **Step 4:** PASS.
- [ ] **Step 5: 커밋** `[ADD] 테이블 파일(.kgtm) 형식 읽기·쓰기`

---

### Task 2: 수식 엔진 연결

**Files:**
- Modify: `package.json`(`hyperformula@^4.0.0`)
- Create: `src/formula/engine.ts`
- Test: `src/formula/engine.test.ts`

**Interfaces:**
- Consumes: `KgtmDoc`(Task 1), `SheetData`·`RawCell`(`src/export/sheet.ts`)
- Produces:
  - `createEngine(doc: KgtmDoc): HyperFormula` — 시트 이름 그대로, `licenseKey: 'gpl-v3'`, `smartRounding: false`, 수식이 아닌 셀은 `displayText`를 거친 값(이스케이프 뗀 문자열), 날짜 셀은 `v` 숫자.
  - `computedSheets(doc: KgtmDoc, hf: HyperFormula): SheetData[]` — 셀마다 계산값을 `RawCell`로: 수식 결과 숫자는 `Number(n.toPrecision(15))`, 오류는 `{ kind: 'error', code: '#REF!' }`처럼 엔진 오류 값, 날짜 셀(`fmt`)은 `{ kind: fmt, serial }`(수식 결과여도 셀에 `fmt`가 있으면 같다), 빈 문자열 결과는 `''`.
  - `computeDoc(doc: KgtmDoc): SheetData[]` — 위 둘을 묶은 편의 함수(내보내기·가져오기 보고서용).
  - `unsupportedFunctions(formula: string): string[]` — 수식 안의 함수 이름 중 엔진에 없는 것(대문자, 중복 제거).

- [ ] **Step 1: 실패하는 테스트** `engine.test.ts` (`// @vitest-environment node`):
  - `=100+A5` 류: A5=1이면 101.
  - `="KEY_HERO_NAME_"&A5` → `'KEY_HERO_NAME_1'`.
  - 다른 시트 참조 `=VLOOKUP(1,def!A1:B3,2,FALSE)`.
  - `=0.1+0.2` → `0.3`, `=1/3*3` → `1`, 수식 아닌 셀 `0.30000000000000004`는 그대로.
  - `=1/0` → `{kind:'error', code:'#DIV/0!'}`, `=NOSUCHFN(1)` → code `'#NAME?'`, `unsupportedFunctions('=NOSUCHFN(1)+SUM(1)')` → `['NOSUCHFN']`.
  - 날짜 셀 `{v:45352, fmt:'datetime'}` → `{kind:'datetime', serial:45352}`. `fmt`가 붙은 수식 셀 `=A1+1`도 `{kind, serial}`.
  - 이스케이프된 문자열 `"'=abc"` → `'=abc'`(수식 아님).
  - 시트 이름 `def`, 한글 시트 이름, 공백 있는 시트 이름(`'my sheet'!A1`) 참조.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** 구현. HyperFormula 4의 실제 API는 `node_modules/hyperformula`의 타입 정의로 확인한다(`buildFromSheets`, `getSheetId`, `getCellValue`, `CellError`, `getRegisteredFunctionNames`).
- [ ] **Step 4:** PASS. `npm run build` 성공(번들 크기 경고는 괜찮다).
- [ ] **Step 5: 커밋** `[ADD] 수식 엔진(HyperFormula) 연결과 계산값 변환`

---

### Task 3: 프로젝트 설정 `tablemanager.json`

**Files:**
- Create: `src/project/settings.ts`
- Test: `src/project/settings.test.ts`

**Interfaces:**
- Produces:
  - `interface ProjectSettings { version: 1; dataDir: string; exportDir: string; tables: string[]; unity: { copyDir: string; mapDir: string } }` (빈 `copyDir`은 `''` = 복사 안 함)
  - `parseSettings(text: string): ProjectSettings` — 빠진 필드는 기본값(`dataDir:'Data'`, `exportDir:'Export'`, `tables:[]`, `copyDir:''`, `mapDir`는 `copyDir`과 같게). 형식 오류는 `SettingsError('tablemanager.json 형식이 맞지 않아요: …')`.
  - `serializeSettings(s: ProjectSettings): string` — 기획서 9.2 예시 모양, 2칸 들여쓰기, 끝 줄바꿈. 왕복 동일.
  - `settingsFromLegacy(tables: string[], legacyCopyDir: string | null): ProjectSettings` — `legacyCopyDir`은 1단계 `toAssetsRelative` 결과(이미 `../Assets/` 뗀 값).
  - `copyDirError(s: ProjectSettings): string | null` — `copyDir`에 `..`, 절대 경로, `\`가 있으면 안내 문구.

- [ ] **Step 1: 실패하는 테스트**: 기획서 예시 왕복, 빈 객체 `{}` → 기본값, `tables`가 문자열 배열이 아니면 `SettingsError`, `settingsFromLegacy(['PL_CHARACTER'], '0_Common/TableDataJ')` → `unity.copyDir === unity.mapDir === '0_Common/TableDataJ'`, `copyDirError`에 `'../x'` / `'C:/x'` / `'a\\b'`.
- [ ] **Step 2~4:** FAIL → 구현 → PASS.
- [ ] **Step 5: 커밋** `[ADD] 프로젝트 설정 파일(tablemanager.json)`

---

### Task 4: xlsx 가져오기 변환

**Files:**
- Create: `src/xlsx/importXlsx.ts`
- Test: `src/xlsx/importXlsx.test.ts`

**Interfaces:**
- Consumes: Task 1 타입, `temporalKind`(`src/export/temporal.ts`), 1단계 `readXlsx.ts`의 PK 서명 검사·1904 검사·차트 시트 제외 규칙(같은 함수를 꺼내 재사용하고, 꺼내는 리팩터링은 이 태스크에서 한다)
- Produces:
  - `importXlsx(data: ArrayBuffer): { doc: KgtmDoc; cached: SheetData[] }` — `doc`은 셀마다 수식이 있으면 `'=' + 수식`(SheetJS `cellFormula: true`, 공유 수식 펼친 값, `_xlfn.`·`_xlws.` 접두사 제거), 없으면 값(날짜·기간 서식은 `{v, fmt}`, 오류 값 셀은 엑셀 표기 문자열 그대로가 아니라 **수식 `=#N/A`처럼 오류를 만드는 수식**으로). `'`·`=`로 시작하는 문자열 값은 Task 1 규칙으로 이스케이프. 열 너비(`!cols`의 `wpx`, 없으면 생략), 틀 고정(`!freeze`/`!panes`가 없으면 `{rows:4, cols:0}`), 병합 셀은 왼쪽 위만 남기고 나머지 null. 행 끝의 null은 잘라 낸다(빈 행은 `[]`).
  - `cached`는 엑셀이 저장해 둔 계산값(1단계 `readXlsxSheets`와 같은 `SheetData`).

- [ ] **Step 1: 실패하는 테스트** (`// @vitest-environment node`, 픽스처 `tests/fixtures/*.xlsx`):
  - `PL_CHARACTER.xlsx`를 가져오면 수식 셀이 1개 이상 있고 모두 `=`로 시작.
  - 수식 셀의 수식 문자열이 원본 xlsx 시트 XML의 `<f>`와 같다(공유 수식은 펼친 결과). 공유 수식이 든 픽스처가 없으면 `rawXlsx.testutil.ts`로 `<f t="shared" ref="B2:B4" si="0">A2+1</f>`를 만들어 B3이 `=A3+1`이 되는지 본다.
  - `EDGE.xlsx`의 날짜·기간 셀이 `{v, fmt}`.
  - 문자열 `'=not formula'` 셀이 이스케이프되어 들어간다.
  - 병합 셀, 열 너비(값이 있으면 숫자), 차트 시트 제외, 1904 통합 문서는 1단계와 같은 `ExportError('1904 날짜 체계는 지원하지 않음')`.
- [ ] **Step 2~4:** FAIL → 구현 → PASS. `src/xlsx/readXlsx.test.ts`도 그대로 PASS.
- [ ] **Step 5: 커밋** `[ADD] 엑셀(xlsx) 파일을 수식째 테이블 파일로 바꾸기`

---

### Task 5: 가져오기 비교 보고서

**Files:**
- Create: `src/xlsx/importReport.ts`
- Test: `src/xlsx/importReport.test.ts`

**Interfaces:**
- Consumes: `computeDoc`, `unsupportedFunctions`(Task 2), `importXlsx`(Task 4)
- Produces:
  - `interface ImportReport { mismatches: { sheet: string; cell: string; excel: string; engine: string }[]; unsupported: { name: string; cells: string[] }[] }` (`cell`은 `'B7'` 같은 주소, 값은 사람이 읽는 표기)
  - `buildImportReport(doc: KgtmDoc, cached: SheetData[]): ImportReport` — 수식 셀만 비교. 숫자는 양쪽을 유효숫자 15자리로 맞춘 뒤 같으면 일치. 날짜 셀은 serial 비교. 오류는 코드 비교.

- [ ] **Step 1: 실패하는 테스트**:
  - 실제 픽스처 `PL_CHARACTER.xlsx`, `PL_STAGE.xlsx`, `TF_EXPORTER.xlsx` → `mismatches`와 `unsupported`가 모두 빈 배열(기획서 9.11: 실제 테이블은 `+`, `&`, `VLOOKUP`만 쓴다).
  - 손으로 만든 `doc`/`cached`로 불일치 하나(`B7`, 엑셀 `3`, 엔진 `4`)와 모르는 함수 `NOSUCHFN`이 `B2`, `B3`에 쓰인 경우.
- [ ] **Step 2~4:** FAIL → 구현 → PASS.
- [ ] **Step 5: 커밋** `[ADD] 가져오기 계산 비교 보고서`

---

### Task 6: 작업 폴더(.kgtm) 읽기·쓰기

**Files:**
- Create: `src/platform/project.ts`
- Test: `src/platform/project.test.ts`

**Interfaces:**
- Consumes: Task 1, Task 3, 1단계 `src/platform/workspace.ts`의 `writeText`(abort 처리 포함)·`permissionOf`·`requestPermission`·legacy 읽기(`findListFile`, `readTableList`, `exporter_settings.json` 읽기)
- Produces:
  - `type OpenedFolder = { kind: 'project'; root; settings: ProjectSettings; settingsError: string | null } | { kind: 'legacy'; root; tables: string[]; copyDir: string | null }` — `tablemanager.json`이 있으면 project, 없고 `*EXPORTER.xlsx`가 있으면 legacy, 둘 다 없으면 `ExportError('작업 폴더에 tablemanager.json이나 *EXPORTER.xlsx가 없어요')`.
  - `openFolder(root: FileSystemDirectoryHandle): Promise<OpenedFolder>`
  - `readTable(p: project, name: string): Promise<KgtmDoc | null>`(없으면 null, `KgtmFormatError`는 그대로 던짐)
  - `writeTable(p, name, doc): Promise<void>`(`<dataDir>/<name>.kgtm`, `createWritable`, 실패 시 abort 후 다시 던짐)
  - `tableExists(p, name): Promise<boolean>`
  - `writeSettings(p, s): Promise<void>`
  - `readDataXlsx(root, dataDir, name): Promise<ArrayBuffer | null>`(가져오기용)

- [ ] **Step 1: 실패하는 테스트**: 1단계 `workspace.test.ts`의 가짜 디렉터리 핸들 헬퍼를 재사용(필요하면 `src/platform/fakeFs.testutil.ts`로 꺼낸다). project/legacy/없음 세 경우, `writeTable` 후 `readTable` 왕복, 쓰기 도중 실패하면 abort가 불리고 기존 파일 내용이 그대로, `tablemanager.json` 형식 오류는 `settingsError`에 담기고 기본 설정으로 열린다.
- [ ] **Step 2~4:** FAIL → 구현 → PASS.
- [ ] **Step 5: 커밋** `[ADD] 작업 폴더의 테이블 파일·설정 파일 읽기·쓰기`

---

### Task 7: 엑셀에서 가져오기 화면

**Files:**
- Create: `src/ui/ImportDialog.tsx`
- Modify: `src/ui/App.tsx`(legacy 폴더를 열면 이 화면), `src/ui/app.css`
- Test: `src/ui/ImportDialog.test.tsx`

**Interfaces:**
- Consumes: Task 3·4·5·6
- Produces: `ImportDialog` props `{ folder: OpenedFolder; deps: ImportDeps; onDone(settings: ProjectSettings): void }`, `ImportDeps`는 `readDataXlsx`, `tableExists`, `writeTable`, `writeSettings`, `confirmOverwrite(names: string[]): Promise<boolean>`을 주입받는다(테스트에서 가짜로).

동작:
- legacy 폴더: 목록 시트의 테이블을 모두 체크한 목록 + [모두 가져오기]. 진행 막대, 테이블마다 결과(`가져왔어요` / 실패 이유) + 보고서(불일치 셀 표, 지원하지 않는 함수 목록). 이미 `.kgtm`이 있으면 한 번에 묻는다("3개 테이블 파일이 이미 있어요. 덮어쓸까요?").
- 끝나면 `settingsFromLegacy`로 `tablemanager.json`을 쓰고 `onDone`. 실패한 테이블이 있어도 성공한 것은 남고, `tables`에는 성공한 것만.
- project 폴더에서 [엑셀에서 가져오기]: xlsx 파일 여러 개를 고르기 창으로(`showOpenFilePicker`, `.xlsx`) → 같은 흐름, 끝나면 `tables`에 새 이름을 추가해 저장.
- 문구는 "엑셀 파일은 지우지 않아요." 를 화면에 적는다.

- [ ] **Step 1: 실패하는 테스트**: 두 테이블 성공 → `writeTable` 두 번, `writeSettings`가 `tables` 두 개로 한 번. 하나는 xlsx 없음 → "Data/PL_X.xlsx 파일 없음", `tables`엔 하나. 덮어쓰기 거절 → 쓰지 않음. 보고서에 모르는 함수가 있으면 함수 이름과 셀이 보인다.
- [ ] **Step 2~4:** FAIL → 구현 → PASS.
- [ ] **Step 5: 커밋** `[ADD] 엑셀에서 가져오기 화면(덮어쓰기 확인, 계산 비교 보고서)`

---

### Task 8: `.kgtm`에서 내보내기

**Files:**
- Modify: `src/export/runner.ts`, `src/platform/workspace.ts`(또는 `project.ts`로 옮김), `src/ui/ExportPanel.tsx`, `src/ui/App.tsx`
- Test: `src/export/runner.test.ts`, `src/export/golden.test.ts`(신규)

**Interfaces:**
- Consumes: `computeDoc`(Task 2), Task 6
- Produces: `ExportFs.readTable(name): Promise<KgtmDoc | null>`가 `readData` 자리를 대신한다(1단계 `readData`·`readXlsxSheets` 경로는 지운다). 없을 때 메시지 `'<dataDir>/<이름>.kgtm 파일 없음'`, 형식 오류는 `'테이블 파일을 읽을 수 없음: <KgtmFormatError 메시지>'`. 나머지 메시지·경고·복사 동작은 1단계 그대로.

- [ ] **Step 1: 실패하는 테스트**:
  - `golden.test.ts`(`// @vitest-environment node`): `PL_CHARACTER.xlsx`, `PL_STAGE.xlsx`, `EDGE.xlsx`를 `importXlsx` → `serializeKgtm` → `parseKgtm` → `computeDoc` → `convertTable`한 JSON이 `tests/fixtures/expected/*.json`과 바이트 단위로 같다.
  - 1단계 오류 픽스처(`ERR_*`)를 같은 경로로 돌린 메시지가 `errors.json`과 같다.
  - runner: `.kgtm` 없음 / 형식 오류 / 출력 열에 `=1/0` → `'<시트> — B5: 수식 오류 (#DIV/0!)'`(1단계 `convert.ts`의 오류 문구 그대로).
- [ ] **Step 2~4:** FAIL → 구현 → PASS. `e2e/export.spec.ts`를 `.kgtm` + `tablemanager.json` 픽스처로 바꾸고(`GameData/Data/*.kgtm`은 테스트 안에서 `importXlsx`로 만들어 넣는다) `npm run test:e2e` PASS.
- [ ] **Step 5: 커밋** `[CHG] 내보내기를 테이블 파일(.kgtm) 기준으로 전환(xlsx 내보내기 경로 제거)`

여기까지로 "가져오기 → 내보내기"가 동작한다. 아래부터 편집기.

---

### Task 9: 편집 모델 — 셀 편집과 되돌리기

**Files:**
- Create: `src/editor/model.ts`
- Test: `src/editor/model.test.ts`

**Interfaces:**
- Consumes: Task 1·2
- Produces: `class TableModel`
  - `static open(doc: KgtmDoc): TableModel`, `toDoc(): KgtmDoc`(편집 안 했으면 `serializeKgtm(toDoc())`가 원본 텍스트와 같다)
  - `sheets: readonly { id: number; name: string }[]`(화면 순서), `rowCount(sheet)`, `colCount(sheet)`(내용이 있는 범위)
  - `input(sheet, row, col): KgtmCell`(수식줄에 보일 원래 값), `value(sheet, row, col): RawCell`(계산값, Task 2와 같은 규칙)
  - `setCell(sheet, row, col, cell: KgtmCell)`, `setCells(sheet, row, col, cells: KgtmCell[][])`(한 번의 되돌리기 단위)
  - `undo(): boolean`, `redo(): boolean`, `canUndo`, `canRedo`
  - `dirty: boolean`(저장 시점과 다르면 true), `markSaved()`
  - `subscribe(fn: () => void): () => void`(바뀌면 알림)
  - 행·열은 1부터(1단계 `SheetData`와 같게).

- [ ] **Step 1: 실패하는 테스트**: A1=1, A2=`=A1*2` → A1을 5로 바꾸면 `value(A2)`=10. `setCells` 3칸 → undo 한 번에 셋 다 원래대로, redo로 다시. 편집 후 원래 값으로 되돌리면 `dirty` false(저장 시점 기준). `toDoc` 왕복 바이트 동일(PL_CHARACTER 가져온 문서). 날짜 셀 `fmt` 유지.
- [ ] **Step 2~4:** FAIL → 구현 → PASS.
- [ ] **Step 5: 커밋** `[ADD] 표 편집 모델(셀 편집, 즉시 재계산, 되돌리기)`

---

### Task 10: 편집 모델 — 행·열·시트·열 설정

**Files:**
- Modify: `src/editor/model.ts`
- Test: `src/editor/model.test.ts`

**Interfaces:**
- Produces(`TableModel`에 추가): `insertRows(sheet, at, count)`, `deleteRows(sheet, at, count)`, `insertCols`, `deleteCols`, `addSheet(name?)`(기본 이름 `Sheet<n>`), `removeSheet(sheet)`(마지막 시트는 못 지움 → `false`), `renameSheet(sheet, name)`(중복·빈 이름 → 오류 문구 반환), `moveSheet(sheet, toIndex)`, `columns(sheet)`, `setColumn(sheet, col, patch: Partial<KgtmColumn>)`, `frozen(sheet)`, `setFrozen(sheet, rows, cols)`. 모두 되돌리기 단위 하나.

- [ ] **Step 1: 실패하는 테스트**: B1=`=A5` 상태에서 1행 위에 2행 삽입 → B3=`=A7`. C열 삭제 → 그 오른쪽 열의 `columns[]`(너비·타입)가 한 칸 당겨진다, 삭제된 열을 가리키던 수식은 `#REF!`. 시트 이름 바꾸기 → 다른 시트의 `=def!A1`이 `=새이름!A1`. 시트 순서 바꾸기·열 너비 바꾸기·틀 고정 각각 undo/redo. 섞인 순서(셀 편집 → 열 너비 → 행 삽입)를 undo 세 번 하면 처음 문서와 바이트 동일.
- [ ] **Step 2~4:** FAIL → 구현 → PASS.
- [ ] **Step 5: 커밋** `[ADD] 행·열 삽입/삭제, 시트 관리, 열 설정(참조 자동 보정, 되돌리기)`

---

### Task 11: 그리드 화면

**Files:**
- Create: `src/ui/editor/Grid.tsx`, `src/ui/editor/FormulaBar.tsx`, `src/ui/editor/grid.css`
- Test: `src/ui/editor/Grid.test.tsx`

**Interfaces:**
- Consumes: `TableModel`(Task 9·10)
- Produces: `<Grid model sheet selection onSelect onEdit />`, `<FormulaBar model sheet selection />`. `selection = { row, col, row2, col2 }`(1부터).

화면(시안 `Main.dc.html`):
- 행 높이 30px 고정, 열 머리(A, B, …) 위에 고정, 행 번호 왼쪽 고정. 1~4행은 머리 띠(1행은 `● 출력`/`○ 안 함`으로 보이고 출력 열은 호박색 위 테두리, 출력 안 하는 열은 흐리게, 4행 아래 굵은 선). `frozen.cols`만큼 왼쪽 열 고정.
- 보이는 행·열만 그린다(위아래 5행 여유). 내용 범위 + 50행, + 5열까지 빈 칸을 보여 준다.
- 수식 오류 셀은 빨간 글자 + 셀 배경, 숫자는 오른쪽 정렬, 날짜는 `formatTemporal`로.
- 키보드: 화살표·Tab·Enter 이동, Shift+화살표 범위, 글자 입력·F2·더블클릭으로 편집 시작, Enter 확정, Esc 취소, Delete로 지우기, Ctrl+Z/Ctrl+Y.
- 수식줄: 셀 주소 / `fx` 원래 값 / `결과` 계산값. 수식줄에서 고쳐도 된다.

- [ ] **Step 1: 실패하는 테스트**: 5000행 문서를 그려도 `td` 수가 200 미만. `B5`를 고르고 `=A5+1` 입력 후 Enter → 셀에 계산값, 수식줄에 `=A5+1`. 1행 값이 1인 열 머리 칸에 `● 출력`. 오류 셀에 `aria-invalid="true"`. Esc 하면 값이 그대로.
- [ ] **Step 2~4:** FAIL → 구현 → PASS. `npm run dev`로 띄워 PL_CHARACTER(가져온 `.kgtm`)를 열어 스크롤이 끊기지 않는지 눈으로 확인하고, 결과를 보고서에 적는다.
- [ ] **Step 5: 커밋** `[ADD] 표 그리드(가상 스크롤, 머리 행·틀 고정, 수식줄, 키보드 편집)`

---

### Task 12: 복사·붙여넣기와 찾기

**Files:**
- Create: `src/editor/clipboard.ts`, `src/ui/editor/FindBar.tsx`
- Modify: `src/ui/editor/Grid.tsx`
- Test: `src/editor/clipboard.test.ts`, `src/ui/editor/Grid.test.tsx`

**Interfaces:**
- Produces:
  - `toTsv(cells: string[][]): string`, `fromTsv(text: string): string[][]` — 엑셀 규칙: 탭·줄바꿈·따옴표가 든 칸은 `"…"`로 감싸고 안의 `"`는 `""`, 끝의 줄바꿈 하나는 무시, `\r\n`/`\n` 둘 다.
  - 붙여넣기: 툴 안에서 복사한 것(복사 때 기억한 텍스트와 클립보드 텍스트가 같음)은 수식을 상대 참조를 밀어서 붙인다(HyperFormula `copy`/`paste`). 밖에서 온 텍스트는 칸마다 `cellFromInput`. 붙여넣기 한 번 = 되돌리기 하나.
  - 찾기(Ctrl+F): 보이는 값과 수식 둘 다에서 찾기, 다음/이전, 몇 번째/전체 개수, 찾은 셀로 이동.

- [ ] **Step 1: 실패하는 테스트**: `fromTsv('a\t"b\nc"\r\n1\t=2\n')` → `[['a','b\nc'],['1','=2']]`, `toTsv`와 왕복. A1=`=B1` 복사 → A2에 붙이기 → `=B2`. 밖에서 온 `'1\t\t3'` → 숫자 1, null, 숫자 3. 찾기 `KEY_HERO` → 전체 개수와 첫 셀 선택.
- [ ] **Step 2~4:** FAIL → 구현 → PASS.
- [ ] **Step 5: 커밋** `[ADD] 복사·붙여넣기(엑셀과 탭 구분 텍스트), 찾기`

---

### Task 13: 시트 탭, 행·열 메뉴, 상태줄

**Files:**
- Create: `src/ui/editor/SheetTabs.tsx`, `src/ui/editor/StatusBar.tsx`, `src/ui/editor/ContextMenu.tsx`
- Test: `src/ui/editor/SheetTabs.test.tsx`, `src/ui/editor/StatusBar.test.tsx`

동작:
- 시트 탭: 클릭 전환, `+`로 추가, 더블클릭 이름 바꾸기(중복이면 오류 문구), 오른쪽 클릭 메뉴 [이름 바꾸기] [삭제](확인) [왼쪽으로] [오른쪽으로]. `def` 탭에 `(내보내지 않음)`.
- 행 번호·열 머리 오른쪽 클릭: [위에 행 삽입] [아래에 행 삽입] [행 삭제] / [왼쪽에 열 삽입] [오른쪽에 열 삽입] [열 삭제] [열 설정…](너비, 타입: 일반/이미지, 이미지 폴더) [여기까지 틀 고정]. 열 머리 경계 끌기로 너비.
- 상태줄: `출력 열 N개 · 데이터 M행 · 오류 K개`(오류 0이면 `오류 없음`). 오류 개수는 출력 열·5행~ 셀의 수식 오류만 센다(내보내기를 막는 것과 같은 기준). 오류 개수를 누르면 첫 오류 셀로 이동.

- [ ] **Step 1: 실패하는 테스트**: 탭 추가·이름 중복 오류·`def` 표시. 상태줄 숫자(PL_CHARACTER 기준 값은 시안처럼 출력 열 수와 데이터 행 수를 실제로 세서). 출력 안 하는 열의 `#REF!`는 오류 수에 안 들어간다.
- [ ] **Step 2~4:** FAIL → 구현 → PASS.
- [ ] **Step 5: 커밋** `[ADD] 시트 탭, 행·열 메뉴, 열 설정, 상태줄`

---

### Task 14: 편집 화면 묶기 — 목록, 열기, 저장

**Files:**
- Create: `src/ui/Shell.tsx`, `src/ui/editor/TableEditor.tsx`
- Modify: `src/ui/App.tsx`, `src/ui/ExportPanel.tsx`(창으로 띄우기), `src/ui/app.css`
- Test: `src/ui/Shell.test.tsx`

동작(시안 `Main.dc.html`):
- 위: `TableManager`, 메뉴(파일·편집·시트·도움말 — 이번에는 파일[새 테이블, 엑셀에서 가져오기, 저장, 작업 폴더 바꾸기], 편집[되돌리기, 다시 실행, 찾기]만), [저장], [내보내기].
- 왼쪽: 작업 폴더 이름, **테이블** 목록(`settings.tables` 순서, 저장 안 한 문서는 호박색 점), [새 테이블](이름 입력 → 기본 시트 하나, 1~4행 비어 있음, `tables`에 추가), [엑셀에서 가져오기](Task 7).
- 열려 있는 테이블들은 메모리에 남는다(목록에서 오가도 편집 유지). 
- 저장: Ctrl+S / [저장] → `writeTable`. 실패하면 "저장하지 못했어요: <이유>. 편집 내용은 그대로 있어요." 를 보이고 `dirty` 유지. 저장 안 한 문서가 있으면 창을 닫을 때 `beforeunload` 경고.
- [내보내기]: 1단계 내보내기 창을 띄운다. 저장 안 한 테이블이 내보낼 목록에 있으면 먼저 저장하고, 저장이 실패한 테이블은 내보내지 않고 결과에 "저장 실패로 내보내지 않음".
- `.kgtm`을 읽지 못하면 그 테이블만 "열 수 없어요: <이유>" 를 보여 준다.

- [ ] **Step 1: 실패하는 테스트**(가짜 deps): 목록 클릭 → 편집 화면, 셀 고치면 목록에 점, Ctrl+S → `writeTable` 한 번·점 사라짐, `writeTable`이 실패하면 오류 문구·점 유지, 다른 테이블로 갔다 오면 편집 내용 유지, 내보내기 전 자동 저장.
- [ ] **Step 2~4:** FAIL → 구현 → PASS.
- [ ] **Step 5: 커밋** `[ADD] 편집 화면(테이블 목록, 열기, 저장, 저장 안 한 표시, 내보내기 연결)`

---

### Task 15: `.kgtm` 파일 연결

**Files:**
- Modify: `public/manifest.webmanifest`, `src/main.tsx` 또는 `src/ui/App.tsx`
- Test: `src/ui/App.test.tsx`

**Interfaces:**
- Produces: manifest `file_handlers: [{ "action": "./", "accept": { "application/x-tablemanager": [".kgtm"] } }]`. `window.launchQueue`로 들어온 파일은, 열린 작업 폴더의 `dataDir` 안 파일이면 그 테이블을 열고, 아니면 "작업 폴더 밖의 파일이에요. 작업 폴더를 먼저 열어 주세요." 안내(작업 폴더 밖 단독 편집은 이번 범위 아님).

- [ ] **Step 1~4:** 테스트(가짜 `launchQueue`) → FAIL → 구현 → PASS.
- [ ] **Step 5: 커밋** `[ADD] 설치한 앱에 .kgtm 파일 연결`

---

### Task 16: E2E와 사용 안내

**Files:**
- Create: `e2e/editor.spec.ts`
- Modify: `README.md`

- [ ] **Step 1:** `e2e/editor.spec.ts`(1단계 `export.spec.ts`의 OPFS 가짜 폴더 방식): legacy 폴더(`TF_EXPORTER.xlsx`, `exporter_settings.json`, `Data/PL_*.xlsx`) → 작업 폴더 고르기 → 가져오기 화면 → [모두 가져오기] → 보고서 "불일치 없음" → `PL_CHARACTER` 열기 → 데이터 셀 하나 고치고 Ctrl+S → OPFS의 `.kgtm`에 바뀐 값 → [내보내기] → `성공 2` → 고친 값이 `Export/PL_CHARACTER.json`에 있다. 그리고 고치기 전 상태로 되돌려 저장하고 다시 내보내면 골든과 바이트 동일.
- [ ] **Step 2:** `npm run test:e2e` PASS(두 스펙 모두).
- [ ] **Step 3:** README: "처음 쓰기"를 가져오기(전환) → 편집 → 저장 → 내보내기로 고치고, 단축키 표(Ctrl+S, Ctrl+Z/Y, Ctrl+F, F2, Delete), "엑셀 파일은 지우지 않아요. 전환 뒤에는 `.kgtm`이 원본이에요." 를 적는다.
- [ ] **Step 4:** `npm test`, `npx tsc --noEmit`, `npm run build` 모두 통과.
- [ ] **Step 5: 커밋** `[ADD] 편집기 E2E 테스트와 README 갱신`

---

## 완료 확인

- `npm test`, `npm run build`, `npm run test:e2e` 모두 통과.
- 실제 `ParadoxLight/GameData`를 열어 가져오기 → 보고서에 불일치·모르는 함수 없음 → 바로 내보내기 → ParadoxLight 저장소 `git diff`에 `Export/*.json` 변경 없음.
- 셀 하나 고치고 저장 → `git diff`에 `.kgtm`의 그 행 한 줄만 바뀐다.
- push 후 Pages에서 편집·저장·내보내기가 된다.
