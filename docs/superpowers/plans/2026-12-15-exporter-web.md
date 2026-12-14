# TableManager 1~2단계 (Exporter 웹 대체판) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 기존 Python Exporter(`ParadoxLight/GameData/exporter`)를 그대로 대체하는 웹 앱을 GitHub Pages에 배포한다. 기존 폴더 구조의 xlsx를 읽어 바이트 단위로 같은 JSON을 내보낸다.

**Architecture:** 변환 로직은 파일 형식과 무관한 `SheetData`(셀 격자) 위에서 동작하는 순수 함수로 만들고(3단계 `.kgtm`이 재사용), xlsx 읽기(SheetJS)와 폴더 접근(File System Access)은 그 바깥 층으로 둔다. 화면은 UI 시안의 "내보내기 창"(체크박스 목록 → 내보내기 → 진행 → 결과)을 따른다. 배포·오프라인 설치는 KGBone 방식을 따른다.

**Tech Stack:** TypeScript 5.9, React 19, Vite 7, Vitest 4 + jsdom + @testing-library/react, Playwright(설치된 Microsoft Edge), SheetJS CE 0.20.3(`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`, Apache-2.0), idb-keyval(Apache-2.0), Python 3 + openpyxl(픽스처 생성 전용).

**Spec:** `docs/superpowers/specs/2026-12-15-tablemanager-design.md` (개정 2. 이 계획은 10장 1~2단계를 구현한다. 3단계 이후는 별도 계획. 개정 2에 맞춰 Task 8·9·11을 고쳤다.)

## Global Constraints

- 라이선스 GPLv3. 모든 의존성은 GPLv3와 호환되는 라이선스여야 한다.
- 화면 문구는 한국어.
- 지원 브라우저: Edge/Chrome(File System Access). 없으면 안내 문구만 보여 준다.
- Vite `base: './'` (GitHub Pages 하위 경로 `/TableManager/`에서 동작).
- 시트 규칙: 1행 출력 여부(값이 1), 4행 필드명, 5행~ 데이터, 이름이 `def`(대소문자·앞뒤 공백 무시)인 시트 제외.
- 출력 JSON은 기존 Exporter와 **바이트 단위 동일**(`ensure_ascii=False`, `separators=(",", ":")`). 유일한 의도적 차이: 출력 대상 셀의 수식 오류 값은 실패로 처리.
- 오류·결과 메시지는 기존 Exporter 문구를 그대로 쓴다(각 태스크에 명시).
- 커밋: 접두사 `[ADD]`/`[CHG]`/`[DEL]`/`[FIX]`, 한국어 본문, `Co-Authored-By` 줄 금지.

## Review Focus

1. **브라우저 재시작 후 폴더 권한 만료** — 기억해 둔 폴더 핸들이 `prompt` 상태면 자동으로 읽지 말고 "권한 다시 허락" 버튼을 보여 줘야 한다. → Task 8 테스트.
2. **목록에 있는데 `Data/`에 xlsx가 없는 테이블 / 깨진 xlsx** — 그 테이블만 실패하고 나머지는 계속 내보내져야 한다. → Task 7 테스트.
3. **엑셀 수식 오류(`#REF!`, `#N/A`)가 출력 열에 있음** — 기존 Exporter는 문자열로 내보냈지만 이제 위치와 함께 실패. 출력하지 않는 열의 오류는 무시. → Task 5 테스트.
4. **극단적 숫자(1e-05, 1.5e-07, 2^53 이상 큰 수, 최대 double)** — 원본 Exporter(int 변환 후 Python `repr`)와 같은 표기여야 한다. → Task 3 테스트.
5. **Unity 복사 폴더가 지워졌거나 권한이 없음** — 내보내기는 성공, 결과에 경고만. → Task 7·8 테스트(중간 폴더를 만들지 않고 실패 → 경고).

---

## 파일 구조

```
package.json, tsconfig.json, vite.config.ts, playwright.config.ts, index.html, LICENSE, .gitignore
public/manifest.webmanifest, public/sw.js, public/icons/icon-192.png, icon-512.png
tools/vite-precache.mjs              빌드 후 sw.js에 캐시 목록 채우기 (KGBone에서 복사)
tools/make_fixtures.py               골든 픽스처 생성(원본 Exporter로 기대값 생성)
tests/fixtures/xlsx/*.xlsx           입력
tests/fixtures/expected/*.json       기대 출력 (원본 Exporter 결과)
tests/fixtures/expected/errors.json  오류 픽스처의 기대 메시지
src/main.tsx, src/pwa.ts
src/export/pyJson.ts                 Python json.dumps 호환 직렬화
src/export/temporal.ts               날짜·시간·기간 서식 판정과 문자열화 (openpyxl 호환)
src/export/sheet.ts                  SheetData / RawCell 타입
src/export/convert.ts                시트 → 행 객체, 테이블 → JSON 텍스트
src/export/runner.ts                 여러 테이블 내보내기 (파일 시스템 추상화 위)
src/xlsx/readXlsx.ts                 xlsx → SheetData[], 목록 시트 읽기
src/platform/workspace.ts            File System Access 작업 폴더 (ExportFs 구현)
src/platform/handleStore.ts          IndexedDB에 폴더 핸들 저장
src/ui/App.tsx, src/ui/ExportPanel.tsx, src/ui/app.css
e2e/export.spec.ts
.github/workflows/deploy-pages.yml
README.md
```

---

### Task 1: 프로젝트 뼈대

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `src/main.tsx`, `src/ui/App.tsx`, `LICENSE`, `.gitignore`
- Test: `src/ui/App.test.tsx`

**Interfaces:**
- Produces: `npm test`(= `vitest run`), `npm run build`(= `tsc --noEmit && vite build`), `npm run dev`(포트 1420 고정), `npm run test:e2e`. `App` 기본 export 컴포넌트.

- [ ] **Step 1:** `package.json`(`"type": "module"`, name `tablemanager`), 의존성 설치: `react react-dom xlsx@https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz idb-keyval`, dev: `typescript@~5.9.3 vite@^7 @vitejs/plugin-react vitest@^4 jsdom @testing-library/react @testing-library/user-event @types/react @types/react-dom @playwright/test`. `tsconfig.json`은 KGBone `app/tsconfig.json`과 같은 옵션, `include: ["src"]`. `vite.config.ts`: `base: './'`, `server: { port: 1420, strictPort: true }`, `build: { outDir: 'dist', target: 'es2022' }`, `test: { environment: 'jsdom', include: ['src/**/*.test.ts?(x)'] }`. `LICENSE`는 GPLv3 전문. `.gitignore`: `node_modules/ dist/ test-results/ playwright-report/ __pycache__/`.
- [ ] **Step 2: 실패하는 테스트** `App.test.tsx`: `render(<App />)` 후 `screen.getByRole('heading', { name: 'TableManager' })`가 있다.
- [ ] **Step 3:** `npx vitest run src/ui/App.test.tsx` → FAIL(App 없음).
- [ ] **Step 4:** `App`이 `<h1>TableManager</h1>`를 그리게 하고, `main.tsx`에서 `#root`에 마운트.
- [ ] **Step 5:** `npm test` PASS, `npm run build` 성공(`dist/index.html` 생성).
- [ ] **Step 6: 커밋** `[ADD] 프로젝트 뼈대(Vite + React + TS, Vitest, GPLv3)`

---

### Task 2: 골든 픽스처

**Files:**
- Create: `tools/make_fixtures.py`, `tests/fixtures/xlsx/*`, `tests/fixtures/expected/*`

**Interfaces:**
- Produces: 픽스처 파일. 기대 JSON 파일명 = 입력 xlsx 이름에서 확장자만 `.json`. `errors.json` = `{ "<xlsx 이름(확장자 없음)>": "<원본 ExportResult.message>" }`.

- [ ] **Step 1:** `tools/make_fixtures.py <GameData 경로>` 작성. 하는 일:
  1. `<GameData>/Data/PL_CHARACTER.xlsx`, `PL_STAGE.xlsx`, `<GameData>/TF_EXPORTER.xlsx`를 `tests/fixtures/xlsx/`로 복사.
  2. openpyxl로 `EDGE.xlsx` 생성 (수식 없이 값만 — openpyxl로 쓴 수식은 계산값이 없다). 시트 `Main`과 시트 `" DEF "`(무시돼야 함). `Main` 열 구성:
     - 출력 플래그 변형: `1`, `"1"`, `1.0`, `" 1 "`, `0`, 빈 칸, `"x"` (출력되는 건 앞의 넷)
     - 필드명에 앞뒤 공백(`"  name  "`)
     - 값: 정수, `0.1`, `1e-05`, `1.5e-07`, `123456789.123`, `-0.5`, `3000000000000000.5`, `1.7976931348623157e308`, `True`/`False`, 한글, 따옴표·역슬래시·줄바꿈·탭·`\x01` 포함 문자열, 공백뿐인 문자열(생략돼야 함), 앞뒤 공백 있는 문자열(그대로)
     - 서식: `yyyy-mm-dd` 날짜 `45658`, `yyyy-mm-dd hh:mm:ss` `45658.5`, `hh:mm` `0.5`, `[h]:mm:ss` `1.5`와 `1.0000173611`, 서식 있는 `30`과 `61`
     - 완전히 빈 데이터 행 하나(생략돼야 함), 출력 열만 빈 행 하나(생략돼야 함)
  3. 오류 픽스처 xlsx: `ERR_EMPTY_FIELD.xlsx`(플래그 1인 C열 필드명 없음), `ERR_DUP_FIELD.xlsx`(A열·C열 필드명 `id` 중복), `ERR_ONLY_DEF.xlsx`(시트가 `def`뿐).
  4. 원본 Exporter를 `sys.path`에 넣고 `exporter.core.export_one(name, xlsx_dir, tmp_export_dir, None)`로 각 xlsx를 변환. 성공하면 결과 JSON을 `expected/`에 복사, 실패면 메시지를 `errors.json`에 기록.
- [ ] **Step 2:** `python tools/make_fixtures.py C:/Users/dudwo/WorkSpace/ParadoxLight/GameData` 실행 → `expected/`에 `PL_CHARACTER.json`, `PL_STAGE.json`, `EDGE.json`, `errors.json`(3개 키) 생성. `TF_EXPORTER.xlsx`는 변환하지 않는다(목록 파일).
- [ ] **Step 3:** `expected/errors.json`이 다음과 같은지 눈으로 확인: `ERR_EMPTY_FIELD` → `"Main — C열: 필드명(4행)이 비어 있음"`, `ERR_DUP_FIELD` → `"Main — 필드명 중복: id (A열, C열)"`, `ERR_ONLY_DEF` → `"변환할 시트 없음 (def만 있음)"`. 다르면 스크립트의 픽스처를 고친다(문구는 원본 기준이므로 원본 결과를 그대로 둔다).
- [ ] **Step 4: 커밋** `[ADD] 원본 Exporter로 만든 골든 픽스처와 생성 스크립트`

---

### Task 3: Python 호환 JSON 직렬화

**Files:**
- Create: `src/export/pyJson.ts`
- Test: `src/export/pyJson.test.ts`

**Interfaces:**
- Produces:
  - `type JsonValue = null | boolean | number | string | JsonValue[] | { [k: string]: JsonValue }`
  - `formatPyNumber(n: number): string`
  - `toPyJson(v: JsonValue): string` — Python `json.dumps(v, ensure_ascii=False, separators=(",", ":"))`와 같은 결과. 객체 키 순서는 삽입 순서.

- [ ] **Step 1: 실패하는 테스트**
  ```ts
  test.each([
    [0.1, '0.1'], [1e-5, '1e-05'], [0.0001, '0.0001'], [1.5e-7, '1.5e-07'],
    [123456789.123, '123456789.123'], [1.7976931348623157e308, BigInt(1.7976931348623157e308).toString()],
    [-0.5, '-0.5'], [3000000000000000.5, '3000000000000000.5'], [1e16 + 2.5, '10000000000000002'],
    [5, '5'], [1e21, '1000000000000000000000'], [-0, '0'],
  ])('formatPyNumber(%s)', (n, s) => expect(formatPyNumber(n)).toBe(s));
  test('toPyJson', () => {
    expect(toPyJson({ a: [1, 'a"b\\c\n\t\u0001한글', true, null] }))
      .toBe('{"a":[1,"a\\"b\\\\c\\n\\t\\u0001한글",true,null]}');
  });
  ```
  (정수는 Python `int`처럼 전체 자릿수로 쓴다 — Exporter가 정수로 떨어지는 실수를 int로 바꾸기 때문. 2^53 이상의 실수는 모두 정수라서 지수 표기(`e+16` 이상)는 실제로는 나오지 않는다.)
- [ ] **Step 2:** `npx vitest run src/export/pyJson.test.ts` → FAIL.
- [ ] **Step 3: 구현.** 문자열은 `JSON.stringify`(Python과 이스케이프가 같다). 숫자 규칙:
  - `Number.isInteger(n)` → `BigInt(n).toString()` (`-0` → `"0"`).
  - 그 외: JS의 최단 왕복 자릿수(`n.toExponential()`에서 가수 자릿수와 지수 `e`를 얻는다)는 Python `repr`과 같다. 표기만 바꾼다: `-4 <= e < 16`이면 고정소수점, 아니면 `d.ddde±XX`(지수 최소 2자리, 가수가 한 자리면 `.0` 없이 `1e-05`).
- [ ] **Step 4:** 테스트 PASS.
- [ ] **Step 5: 커밋** `[ADD] Python json.dumps 호환 직렬화`

---

### Task 4: 날짜·시간·기간 서식 (openpyxl 호환)

**Files:**
- Create: `src/export/temporal.ts`
- Test: `src/export/temporal.test.ts`

**Interfaces:**
- Produces:
  - `type TemporalKind = 'datetime' | 'duration'`
  - `temporalKind(numFmt: string | undefined): TemporalKind | null`
  - `formatTemporal(serial: number, kind: TemporalKind): string`

- [ ] **Step 1: 실패하는 테스트**
  - `temporalKind`: `'General'`→null, `'0.00'`→null, `'yyyy-mm-dd'`→datetime, `'m/d/yy'`→datetime, `'hh:mm'`→datetime, `'[h]:mm:ss'`→duration, `'[mm]:ss'`→duration, `'"day" 0'`→null(따옴표 안 무시), `'[Red]0.00'`→null, `'[$-412]yyyy-mm-dd'`→datetime, `'0;[Red]-0'`→null, `undefined`→null.
  - `formatTemporal` datetime: `45658`→`'2025-01-01T00:00:00'`, `45658.5`→`'2025-01-01T12:00:00'`, `0.5`→`'12:00:00'`, `0`→`'00:00:00'`, `30`→`'1900-01-30T00:00:00'`, `61`→`'1900-03-01T00:00:00'`, `45658.000005787`→`'2025-01-01T00:00:00.500000'`.
  - duration: `1.5`→`'1 day, 12:00:00'`, `2.25`→`'2 days, 6:00:00'`, `0.5`→`'12:00:00'`, `1.0000173611`→`'1 day, 0:00:01.500000'`, `0`→`'0:00:00'`.
- [ ] **Step 2:** FAIL 확인.
- [ ] **Step 3: 구현** — openpyxl 3.1.5 규칙을 옮긴다.
  - 판정은 첫 `;` 앞부분만. duration: 정규식 `/\[hh?\](:mm(:ss(\.0*)?)?)?|\[mm?\](:ss(\.0*)?)?|\[ss?\](\.0*)?/i`. datetime: `"..."`와 `[...]`(단 `[h]`,`[hh]`,`[m]`,`[mm]`,`[s]`,`[ss]` 제외)를 지운 뒤 `/(?<![_\\])[dmhysDMHYS]/`가 있으면.
  - datetime: `day = floor(v)`, `ms = round((v - day) * 86400000)`. `0 <= v < 1`이고 ms가 하루 미만이면 시간만(`HH:MM:SS[.ffffff]`). 아니면 `0 < v < 60`이면 `day += 1`, 기준일 1899-12-30 + day + ms → `YYYY-MM-DDTHH:MM:SS[.ffffff]`. 계산은 UTC로.
  - duration: Python `timedelta(days=v)`를 ms 정밀도로 반올림 후 `str()` 형식: `[N day(s), ]H:MM:SS[.ffffff]`(시는 0 채움 없음).
- [ ] **Step 4:** PASS.
- [ ] **Step 5: 커밋** `[ADD] openpyxl 호환 날짜·시간·기간 변환`

---

### Task 5: 시트 변환기

**Files:**
- Create: `src/export/sheet.ts`, `src/export/convert.ts`
- Test: `src/export/convert.test.ts`

**Interfaces:**
- Consumes: `toPyJson`, `JsonValue`(Task 3), `formatTemporal`, `TemporalKind`(Task 4)
- Produces:
  ```ts
  // sheet.ts — 1부터 시작하는 행·열
  export type RawCell =
    | null | string | number | boolean
    | { kind: TemporalKind; serial: number }
    | { kind: 'error'; code: string };            // '#REF!' 등
  export interface SheetData { name: string; rowCount: number; colCount: number; cell(row: number, col: number): RawCell }
  export function gridSheet(name: string, rows: RawCell[][]): SheetData   // 테스트·후속 단계용
  // convert.ts
  export class ExportError extends Error {}
  export type Row = Record<string, JsonValue>;
  export function colLetter(col: number): string                       // 1 → 'A', 27 → 'AA'
  export function convertSheet(sheet: SheetData): Row[]
  export function convertTable(sheets: SheetData[]): { json: string; sheets: number; rows: number }
  ```

- [ ] **Step 1: 실패하는 테스트** (`gridSheet`로 만든 시트 사용. 원본 `tests/test_core.py`의 변환 경우를 옮긴다)
  - 기본: 플래그 `[1,1]`, 필드 `['id','name']`, 데이터 `[1,'a'],[2,'b']` → `[{id:1,name:'a'},{id:2,name:'b'}]`
  - 플래그 없는 열 제외 / 플래그 `'1'`, `1.0`, `' 1 '` 허용, `'x'`·`0` 제외
  - `2.0` → `2`, `2.5` 유지, `true` 유지
  - 빈 칸·공백뿐인 문자열 키 생략, 모든 키가 비면 행 생략, 데이터 행 없으면 `[]`
  - 필드명 공백 제거(`'  name  '` → `name`)
  - 필드명 없음 → `ExportError('C열: 필드명(4행)이 비어 있음')`
  - 중복 → `ExportError('필드명 중복: id (A열, C열)')`
  - 날짜 셀 `{kind:'datetime', serial:45658}` → `'2025-01-01T00:00:00'`
  - **새 동작**: 출력 열 B7의 `{kind:'error', code:'#REF!'}` → `ExportError('B7: 수식 오류 (#REF!)')`, 출력하지 않는 열의 오류는 무시
  - `convertTable`: 시트 이름 `'Def '`는 건너뜀; 시트 오류는 `'<시트명> — <메시지>'`로 다시 던짐; 남은 시트 없으면 `'변환할 시트 없음 (def만 있음)'`; `json`은 `{"시트":[...]}`을 `toPyJson`으로; `sheets`·`rows`는 개수
- [ ] **Step 2:** FAIL 확인.
- [ ] **Step 3: 구현** — 원본 `core.py`의 `_is_flagged`(`parseFloat`가 아니라 앞뒤 공백 제거 후 전체가 숫자이고 값이 1), `_output_columns`, `convert_sheet`, `_export_one`의 시트 루프를 그대로 옮긴다. 플래그·필드 판정은 `RawCell`이 문자열·숫자일 때만(날짜·오류 셀은 플래그 아님, 필드명은 `String(...)`).
- [ ] **Step 4:** PASS.
- [ ] **Step 5: 커밋** `[ADD] 시트 → JSON 변환기(기존 Exporter 규칙)`

---

### Task 6: xlsx 읽기 + 골든 테스트

**Files:**
- Create: `src/xlsx/readXlsx.ts`
- Test: `src/xlsx/readXlsx.test.ts`

**Interfaces:**
- Consumes: `SheetData`, `RawCell`(Task 5), `temporalKind`(Task 4), `convertTable`, `ExportError`(Task 5)
- Produces:
  - `readXlsxSheets(data: ArrayBuffer): SheetData[]` — 실패 시 `ExportError('파일을 열 수 없음 (다른 프로그램에서 사용 중?)')`
  - `readTableList(data: ArrayBuffer, fileName: string): string[]` — `목록` 시트 B2부터 첫 빈 칸까지, 공백 제거·중복 제거. 시트 없으면 `ExportError('<fileName>에 \'목록\' 시트 없음')`, 못 열면 `ExportError('<fileName> 파일을 열 수 없음 (다른 프로그램에서 사용 중?)')`

- [ ] **Step 1: 실패하는 테스트**
  - 골든: `tests/fixtures/expected/*.json`(errors.json 제외) 각각에 대해 같은 이름 xlsx를 `fs.readFileSync`로 읽어 `convertTable(readXlsxSheets(buf)).json`이 기대 파일 내용과 **문자열 동일**.
  - 오류 골든: `errors.json`의 각 항목에 대해 `convertTable(readXlsxSheets(buf))`가 그 메시지의 `ExportError`를 던진다.
  - `readTableList(TF_EXPORTER.xlsx, 'TF_EXPORTER.xlsx')` → `['PL_CHARACTER', 'PL_STAGE']`(원본 `read_list` 결과).
  - 깨진 바이트(`new Uint8Array([1,2,3]).buffer`) → 열 수 없음 오류.
- [ ] **Step 2:** FAIL 확인.
- [ ] **Step 3: 구현** — `XLSX.read(data, { type: 'array', cellDates: false, cellNF: true, cellFormula: false })`. 시트의 `!ref` 범위로 `rowCount`/`colCount`. 셀 매핑: `t:'s'`→문자열, `t:'b'`→bool, `t:'e'`→`{kind:'error', code: cell.w}`, `t:'n'`→ `temporalKind(cell.z)`가 있으면 `{kind, serial: cell.v}` 아니면 숫자, 없음/`'z'`→null. 병합 셀은 SheetJS 기본대로(왼쪽 위만 값). 1904 날짜 체계 통합문서(`wb.Workbook?.WBProps?.date1904`)는 `ExportError('1904 날짜 체계는 지원하지 않음')`.
- [ ] **Step 4:** PASS. 골든이 다르면 차이 나는 첫 위치를 출력하도록 테스트 실패 메시지를 만든다.
- [ ] **Step 5: 커밋** `[ADD] xlsx 읽기(SheetJS)와 원본 Exporter 골든 테스트`

---

### Task 7: 내보내기 실행기

**Files:**
- Create: `src/export/runner.ts`
- Test: `src/export/runner.test.ts`

**Interfaces:**
- Consumes: `readXlsxSheets`(Task 6), `convertTable`, `ExportError`(Task 5)
- Produces:
  ```ts
  export interface ExportFs {
    dataDirName: string;                                         // 메시지용, 보통 'Data'
    readData(fileName: string): Promise<ArrayBuffer | null>;     // 없으면 null
    writeExport(fileName: string, text: string): Promise<void>;  // Export/ 폴더(없으면 생성)
    copy: null | { dirName: string; write(fileName: string, text: string): Promise<void> };
  }
  export interface ExportResult { name: string; ok: boolean; message: string; sheets: number; rows: number; warning: string }
  export type Progress = { type: 'table'; index: number; name: string } | { type: 'done'; index: number; result: ExportResult };
  export function exportOne(name: string, fs: ExportFs): Promise<ExportResult>   // 던지지 않는다
  export function exportAll(names: string[], fs: ExportFs, onProgress?: (p: Progress) => void): Promise<ExportResult[]>
  ```

- [ ] **Step 1: 실패하는 테스트** (메모리 가짜 `ExportFs`, 입력은 픽스처 xlsx)
  - 성공: `{ok:true, message:'완료', sheets:1, rows:<기대 행 수>, warning:''}`, `writeExport('PL_CHARACTER.json', <골든 텍스트>)` 호출
  - 없는 파일: `message === 'Data/NOPE.xlsx 파일 없음'`
  - 깨진 파일: `'파일을 열 수 없음 (다른 프로그램에서 사용 중?)'`, 다른 테이블은 계속 성공
  - 시트 오류: 메시지 `'Main — C열: 필드명(4행)이 비어 있음'`, `writeExport` 호출 안 됨(기존 JSON 보존)
  - `writeExport`가 던지면 `'JSON 저장 실패: <원인 메시지>'`
  - 복사 실패(`copy.write`가 던짐): `ok:true`, `warning === '복사 실패: <dirName>'`
  - 예상 못한 예외: `'예기치 않은 오류: <메시지>'`
  - `exportAll`의 `onProgress`가 테이블마다 `table` → `done` 순서로 불린다
- [ ] **Step 2:** FAIL. **Step 3:** 구현(원본 `export_one` 흐름). **Step 4:** PASS.
- [ ] **Step 5: 커밋** `[ADD] 여러 테이블 내보내기 실행기`

---

### Task 8: 작업 폴더와 Unity 에셋 폴더 (File System Access)

**Files:**
- Create: `src/platform/handleStore.ts`, `src/platform/workspace.ts`
- Test: `src/platform/workspace.test.ts`

**Interfaces:**
- Consumes: `ExportFs`(Task 7), `readTableList`(Task 6)
- Produces:
  ```ts
  // handleStore.ts (idb-keyval)
  export type HandleKey = 'workspace' | 'assets';          // 작업 폴더(GameData), Unity Assets 폴더
  export function saveHandle(key: HandleKey, h: FileSystemDirectoryHandle | null): Promise<void>
  export function loadHandle(key: HandleKey): Promise<FileSystemDirectoryHandle | null>
  // workspace.ts
  export function fsAccessSupported(): boolean
  export function findListFile(names: string[]): string   // 'exporter.xlsx'로 끝남(대소문자 무시), '~$' 시작 제외
  export function toAssetsRelative(copyDir: string): string | null
  export type Permission = 'granted' | 'prompt' | 'denied';
  export function permissionOf(h: FileSystemDirectoryHandle): Promise<Permission>      // queryPermission readwrite
  export function requestPermission(h: FileSystemDirectoryHandle): Promise<boolean>   // 사용자 클릭 안에서만 호출
  export interface Workspace { root: FileSystemDirectoryHandle; listFile: string; tables: string[]; copyDir: string | null }
  export function openWorkspace(root: FileSystemDirectoryHandle): Promise<Workspace>   // 목록 + exporter_settings.json 읽기
  export function workspaceFs(ws: Workspace, assets: FileSystemDirectoryHandle | null): ExportFs
  ```
- 오류 문구(원본): 목록 파일 없음 `'*EXPORTER.xlsx 목록 파일 없음'`, 여러 개 `'*EXPORTER.xlsx 목록 파일이 여러 개: a.xlsx, b.xlsx'`(이름 정렬).
- 복사 위치 규칙(기획서 9.2): 작업 폴더의 `exporter_settings.json`의 `copyDir`(예: `../Assets/0_Common/1_LocalBundles/TableDataJ`)에서 앞의 `../Assets/`를 뗀 경로를 Unity Assets 폴더 핸들 기준으로 쓴다. 파일이 없거나, JSON이 깨졌거나, `copyDir`이 비었거나, `../Assets/`로 시작하지 않으면 `copyDir: null`(복사 안 함).

- [ ] **Step 1: 실패하는 테스트**
  - `findListFile`: `['TF_EXPORTER.xlsx','a.xlsx']`→`'TF_EXPORTER.xlsx'`, `['exporter.XLSX']`→그대로, `['~$TF_EXPORTER.xlsx']`→없음 오류, 둘이면 여러 개 오류.
  - `toAssetsRelative`: `'../Assets/0_Common/1_LocalBundles/TableDataJ'`→`'0_Common/1_LocalBundles/TableDataJ'`, `'..\\Assets\\A\\B'`→`'A/B'`, `'../Assets/A/'`→`'A'`, `''`→null, `'C:/Unity/Assets/A'`→null, `'../Other/A'`→null.
  - 가짜 디렉터리 핸들(메모리 객체로 `values()`, `getDirectoryHandle`, `getFileHandle`, `createWritable` 흉내)로:
    - `openWorkspace`가 `tables`와 `copyDir`을 읽는다(`exporter_settings.json` 없으면 `copyDir: null`).
    - `workspaceFs`의 `readData`가 `Data/` 안 파일을 주고 없으면 null, `writeExport`가 `Export/`를 만들고 쓴다.
    - `copy`: `assets`가 null이거나 `copyDir`이 null이면 null. 있으면 `dirName`은 경로 마지막 이름(`'TableDataJ'`), `write`는 Assets 아래 경로를 따라가 쓴다. **중간 폴더를 만들지 않는다**: 없으면 `write`가 던지고(→ Task 7이 경고로 바꿈).
  - `permissionOf`가 `queryPermission` 결과를 그대로 준다.
- [ ] **Step 2:** FAIL. **Step 3:** 구현. 쓰기는 `createWritable()` → `write(text)` → `close()`. **Step 4:** PASS.
- [ ] **Step 5: 커밋** `[ADD] 작업 폴더·Unity 에셋 폴더 열기와 폴더 핸들 기억(File System Access)`

---

### Task 9: 화면 (UI 시안 "내보내기 창" 기준)

**Files:**
- Create: `src/ui/ExportPanel.tsx`, `src/ui/app.css`
- Modify: `src/ui/App.tsx`
- Test: `src/ui/App.test.tsx`, `src/ui/ExportPanel.test.tsx`

**Interfaces:**
- Consumes: Task 7, Task 8 전부
- Produces: `App({ deps?: AppDeps })`, `AppDeps = { fsAccessSupported; pickDirectory(): Promise<FileSystemDirectoryHandle>; loadHandle; saveHandle; permissionOf; requestPermission; openWorkspace; workspaceFs; exportAll }`. 기본값은 실제 구현.

시각 기준: UI 시안 https://claude.ai/artifact/5LWWxXukdBDBuzdjaKfbx6 의 "내보내기 창" 아트보드. 어두운 화면 — 바탕 `#181B22`, 패널 `#20242D`, 보조 패널 `#1C2028`, 선 `#2C313D`, 글자 `#E6E8EE`, 흐린 글자 `#9AA1B2`, 강조(주 버튼·체크) `#F0B44C`(위 글자 `#1A1406`), 성공 `#8FD19E`, 실패 `#FF8A93`, 경로 글꼴 IBM Plex Mono, 본문 IBM Plex Sans KR(Google Fonts `<link>`를 `index.html`에). 2단계에는 편집기가 없으므로 이 패널이 앱의 본 화면이다.

```
TableManager                                          [작업 폴더 바꾸기]
┌──────────────────────────────┬──────────────────────────────────────┐
│ 내보낼 테이블                 │ 결과                  성공 1 / 실패 1 │
│ ☑ 전체 선택                   │ ▬▬▬▬▬▬▬▬▬▬▬▬▬ (진행 막대)             │
│ ☑ PL_CHARACTER               │ ┌ PL_CHARACTER.json          완료 ┐ │
│ ☑ PL_STAGE                   │ │ 시트 1개, 3행. Unity 폴더에도 복사했어요. │
│ 저장 위치  GameData/Export     │ └─────────────────────────────────┘ │
│ Unity로 복사                  │ ┌ PL_STAGE.json              실패 ┐ │
│  0_Common/.../TableDataJ      │ │ PL_STAGE — B7: 수식 오류 (#REF!) │ │
│  [Unity 에셋 폴더 고르기]      │ └─────────────────────────────────┘ │
├──────────────────────────────┴──────────────────────────────────────┤
│                                                      [내보내기]     │
└─────────────────────────────────────────────────────────────────────┘
```

- [ ] **Step 1: 실패하는 테스트** (가짜 deps)
  - `fsAccessSupported()`가 false면 `'Edge 또는 Chrome에서 열어 주세요'` 안내만 보인다.
  - 저장된 작업 폴더가 없으면 `[작업 폴더 고르기]` 버튼만 보이고, 누르면 `pickDirectory` → `saveHandle('workspace', h)` → 목록이 뜬다.
  - 저장된 작업 폴더 권한이 `granted`면 시작 시 바로 목록이 뜬다. `prompt`면 목록을 읽지 않고 `[권한 다시 허락]` 버튼이 보이며, 누르면 `requestPermission` 후 목록이 뜬다. (Unity 에셋 폴더도 같은 규칙, 버튼 문구 `[Unity 에셋 폴더 권한 다시 허락]`.)
  - 목록의 테이블은 체크박스로 보이고 처음엔 모두 선택. `전체 선택` 체크박스가 전체를 켜고 끈다. 하나라도 꺼지면 전체 선택도 꺼진다.
  - 아무것도 선택 안 하고 [내보내기] → `'내보낼 테이블을 고르세요.'`
  - [내보내기] → `exportAll`이 **목록 순서대로** 선택된 이름으로 호출되고, 완료 후 `'성공 1'`, `'실패 1'`, 실패 메시지, 성공 줄의 `'시트 1개, 3행.'`이 보인다. 복사됐으면 `'Unity 폴더에도 복사했어요.'`, 경고가 있으면 경고 문구가 그 줄에 보인다.
  - Unity로 복사: `copyDir`이 null이면 `'exporter_settings.json에 복사 위치가 없어요. 복사는 건너뛰어요.'`. `copyDir`은 있는데 Unity 에셋 폴더가 없으면 경로와 `[Unity 에셋 폴더 고르기]` 버튼, 고르면 `saveHandle('assets', h)` 후 버튼이 사라진다.
  - 목록 파일 오류(`ExportError`)는 화면에 그 메시지로 보인다.
- [ ] **Step 2:** FAIL. **Step 3:** 구현. **Step 4:** PASS.
- [ ] **Step 5: 커밋** `[ADD] 내보내기 화면(테이블 선택, Unity 복사, 진행·결과)`

---

### Task 10: 설치형 웹 앱과 Pages 배포

**Files:**
- Create: `public/manifest.webmanifest`, `public/sw.js`, `public/icons/icon-192.png`, `public/icons/icon-512.png`, `tools/vite-precache.mjs`, `src/pwa.ts`, `.github/workflows/deploy-pages.yml`
- Modify: `vite.config.ts`(precache 플러그인), `index.html`(manifest 링크), `src/main.tsx`(`registerServiceWorker()` 호출)
- Test: `tools/vite-precache.test.ts`(vitest include에 `tools/**/*.test.ts` 추가)

**Interfaces:**
- Produces: `registerServiceWorker(): void`(`src/pwa.ts`), `fillServiceWorker(source, files)`(`tools/vite-precache.mjs`, KGBone과 같은 시그니처)

- [ ] **Step 1:** KGBone의 `tools/vite-precache.mjs`, `app/public/sw.js`, `app/src/pwa.ts`를 복사하고 이름만 바꾼다(캐시 접두사 `tablemanager-`, 플러그인 이름 `tablemanager-precache`). manifest: name/short_name `TableManager`, description `게임 데이터 테이블 편집·JSON 내보내기`, `lang: ko`, `display: standalone`, `start_url`·`scope`·`id`: `./`. 이번 단계엔 `file_handlers` 없음(3단계에서 `.kgtm` 추가). 아이콘은 단색 배경에 "TM" 글자로 생성(도구 자유).
- [ ] **Step 2: 실패하는 테스트** `fillServiceWorker`: `sw.js`는 목록에서 빠지고 `index.html`은 `'./'`, 내용이 바뀌면 VERSION이 바뀐다.
- [ ] **Step 3:** FAIL → 구현 → PASS.
- [ ] **Step 4:** `npm run build` 후 `dist/sw.js`의 `FILES`에 `./`와 `assets/...js`가 들어 있는지 확인.
- [ ] **Step 5:** `deploy-pages.yml`: KGBone 워크플로에서 Rust 단계와 MCP 테스트를 뺀 것(`npm ci` → `npm test` → `npm run build` → `upload-pages-artifact`(path `dist`) → `deploy-pages`). 트리거 `push: main`, `workflow_dispatch`.
- [ ] **Step 6: 커밋** `[ADD] 설치형 웹 앱(오프라인 캐시)과 GitHub Pages 배포 워크플로`

---

### Task 11: E2E와 사용 안내

**Files:**
- Create: `playwright.config.ts`, `e2e/export.spec.ts`, `README.md`

**Interfaces:**
- Consumes: 완성된 앱

- [ ] **Step 1:** `playwright.config.ts`는 KGBone과 같게(`channel: 'msedge'`, `baseURL: 'http://localhost:1420'`, `webServer: npm run dev`).
- [ ] **Step 2: 테스트** `e2e/export.spec.ts`: `page.addInitScript`로 `window.showDirectoryPicker`를 OPFS(`navigator.storage.getDirectory()`) 아래 폴더를 차례로 돌려주게 바꾼다(첫 호출 `GameData`, 두 번째 `Assets`). 테스트 시작 시 `GameData`에 `TF_EXPORTER.xlsx`, `exporter_settings.json`(`{"copyDir": "../Assets/TableDataJ"}`), `Data/PL_CHARACTER.xlsx`, `Data/PL_STAGE.xlsx`를, `Assets`에 빈 `TableDataJ/` 폴더를 만들어 둔다. [작업 폴더 고르기] → [Unity 에셋 폴더 고르기] → [내보내기] → `'성공 2'` → OPFS의 `GameData/Export/PL_CHARACTER.json`과 `Assets/TableDataJ/PL_CHARACTER.json`이 골든과 같다.
- [ ] **Step 3:** `npm run test:e2e` PASS.
- [ ] **Step 4:** `README.md`: 한 줄 소개, 웹 주소(`https://dudwo2199.github.io/TableManager/`), Edge로 열고 "앱 설치", 처음 쓰기(작업 폴더 `GameData` 고르기 → Unity `Assets` 폴더 고르기 → 테이블 고르기 → 내보내기), 기존 Exporter와 다른 점(수식 오류 셀은 실패, 폴더 두 개는 PC마다 한 번 고름, 복사 위치는 기존 `exporter_settings.json`을 그대로 씀), 처음 배포할 때 저장소 Settings → Pages → Source를 "GitHub Actions"로.
- [ ] **Step 5: 커밋** `[ADD] E2E 테스트와 README`

---

## 완료 확인

- `npm test`, `npm run build`, `npm run test:e2e` 모두 통과.
- 실제 `ParadoxLight/GameData` 폴더를 열어 내보낸 `Export/*.json`이 기존 Python Exporter 결과와 같은지 `git diff`(ParadoxLight 저장소)로 확인 — 변경 없음이어야 한다.
- push 후 Pages 주소에서 열리고 Edge "앱 설치"가 된다.
