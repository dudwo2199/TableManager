# TableManager 6단계 (스프라이트 읽기 + 이미지 열) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 타입이 `image`인 열의 셀에 Unity `Assets`의 실제 그림(PNG, 잘린 조각 포함)을 작은 썸네일로 보여 주고, 더블클릭하면 고르기 창에서 골라 넣고, 내보낼 때 없는 그림·같은 이름 그림을 경고로 알린다.

**Architecture:** 그림 쪽은 새 폴더 `src/assets/`에 모은다. 순수 함수(`.meta`·PNG 머리 읽기, 셀 값 해석)는 `meta.ts`와 `imageRef.ts`에 둔다. 에셋 폴더를 한 번 훑어 만든 색인과 조각·썸네일 캐시는 `ImageLibrary`가 맡는다. 색인은 처음 필요할 때 한 번만 만들고(`LibrarySource`), 고르기 창의 [새로 고침]으로 다시 만든다. 화면(App → Shell → TableEditor → Grid / ImagePicker)과 내보내기(`ExportFs.images`)는 같은 `LibrarySource`를 받아 쓴다. 내보내기 JSON은 바뀌지 않고, 이미지 검사 결과는 경고 글자로만 붙는다.

**Tech Stack:** 1~4단계와 같음. 새 의존성 없음. YAML 라이브러리도 쓰지 않는다(아래 판단).

**Spec:** `docs/superpowers/specs/2026-12-15-tablemanager-design.md` (개정 2). 이 계획은 10장 6단계, 9.6 이미지 열, 9.7 스프라이트 읽기, 9.10 규칙 10, 9.14의 스프라이트·이미지 열 테스트를 구현한다. 타일 팔레트(7단계 맵)는 이 계획의 `ImageLibrary`를 다시 쓴다.

**UI 시안:** 이미지 열과 고르기 창의 시안은 없다. 색·글꼴·대화 상자 모양은 `src/ui/editor/grid.css`의 `.dlg`·`.btn`·`.btn-primary`와 내보내기 창(`Export.dc.html`)을 따른다.

## 작성자 판단 (기획서가 빌더에게 맡긴 것)

- **`.meta`는 줄 단위로 읽는다.** `TextureImporter.spriteMode`가 `2`(Multiple)일 때만 `spriteSheet.sprites[]` 항목의 `name`과 `rect`(x, y, width, height)를 읽는다. Single(1)·None(0)이면 조각이 없다고 본다. Unity는 Single로 바꾼 뒤에도 옛 `sprites` 목록을 남겨 두는 일이 있기 때문이다. 항목 안의 `outline`·`physicsShape`·`bones` 같은 중첩 목록은 들여쓰기로 건너뛴다. 이름은 따옴표(`'…'`, `"…"`)로 감싼 YAML 표기도 푼다.
- **조각 영역은 위 기준으로 바꿔 들고 있는다.** `top = PNG 높이 - y - height`. PNG 높이는 파일 머리(IHDR)에서 바로 읽고, 그림을 디코드하지 않는다.
- **색인은 에셋 폴더 전체를 한 번 훑어 만든다.** 열마다 `imageDir` 아래만 따로 훑지 않고, 전체 색인에서 경로 앞부분으로 거른다. ParadoxLight 기준 PNG 844개라 한 번이면 충분하다. Unity가 무시하는 이름(`.`으로 시작, `~`로 끝)은 건너뛴다.
- **이름 비교:** 파일 이름은 대소문자까지 같아야 찾은 것으로 본다(Unity 로더가 이 글자를 그대로 쓴다). `imageDir` 경로 비교는 대소문자를 무시한다(사람이 적는 값이고 Windows 폴더는 대소문자를 가리지 않는다).
- **셀 값 해석:** 마지막 `#` 앞이 파일 이름, 뒤가 조각 이름이다. `#`이 없으면 파일 전체. 앞뒤 공백은 지우지 않는다(JSON에 그대로 나가므로 공백이 있으면 없는 그림이 맞다).
- **검사 대상:** `def`가 아닌 시트에서, 출력 열(1행 표시)이면서 타입이 `image`인 열의 5행부터, 계산된 값이 빈 칸이 아닌 셀. 출력하지 않는 열은 Unity로 안 나가니 검사하지 않는다. 수식 셀은 계산값으로 검사한다.
- **경고 위치 표기는 `시트!B7`**로 한다. 3~4단계의 가져오기 보고서와 같은 표기라 여러 시트 테이블에서도 위치를 찾을 수 있다. 기획서 예시의 `B7:` 앞에 시트 이름을 붙인 것이다.
- **에셋 폴더가 없거나 권한이 없으면** 이미지 검사를 건너뛰고 그 테이블에 경고 한 줄을 붙인다. 그리드는 썸네일 없이 이름만 보이고, 고르기 창은 에셋 폴더를 골라 달라는 안내만 보인다. 테이블 편집과 내보내기는 그대로 된다(9.2).
- **썸네일은 보이는 셀만** 요청한다(그리드는 이미 가상 스크롤이다). 캐시는 최근에 쓴 500개까지만 두고, 밀려나는 것은 `URL.revokeObjectURL`로 지운다.
- **상태줄 오류 수에는 이미지 문제를 넣지 않는다.** 모아 보기는 8단계 오류 목록에서 한다. 지금은 셀 빨강(없음)·호박색(같은 이름 여러 개)과 마우스를 올리면 나오는 설명으로 보인다.
- **고르기 창에서 고른 값은 언제나 글자로 넣는다**(`cellFromInput("'" + 값)`). 이름이 `=`나 `'`로 시작해도 수식이 되지 않는다. [선택 안 함]은 빈 칸(`null`)이다. 둘 다 되돌리기 한 번이다.
- **열 설정의 이미지 폴더**는 `Assets` 기준 상대 경로다. 앞의 `Assets/`는 떼고, 끝의 `/`도 뗀다. 절대 경로, `..`, `\`가 들어간 값은 거부한다(`project.ts`의 `isBadDir`와 같은 규칙).

## Global Constraints

- 라이선스 GPLv3. 새 의존성 없음.
- 화면 문구는 한국어(~요 말투). Edge/Chrome 전용.
- 시트 규칙: 1행 출력 여부(값이 1), 3행 설명, 4행 필드명, 5행~ 데이터, `def` 시트 제외(대소문자·앞뒤 공백 무시).
- 내보내기 JSON은 기존 Exporter와 **바이트 단위 동일**하다. 이미지 열 값은 문자열 그대로 나간다. 이미지 검사는 **경고**이고 내보내기를 막지 않는다(9.6). 1단계 골든 테스트(`src/export/golden.test.ts`)는 그대로 통과해야 한다.
- 경고 문구(그대로 쓴다):
  - `<시트>!<셀>: 이미지 없음 (<셀 값>)` — 파일이 없거나, `#조각`이 `.meta`에 없을 때
  - `<시트>!<셀>: 같은 이름 이미지 <N>개 (<폴더1>, <폴더2>, …)` — 폴더는 `Assets` 기준 경로(`Assets` 바로 아래면 `Assets`)
  - `<시트>!<셀>: 이미지 이름이 글자가 아님 (<보이는 값>)` — 숫자·참거짓·날짜 값
  - `이미지 확인 건너뜀 (Unity 에셋 폴더를 골라 주세요)` — 에셋 폴더가 없거나 권한이 없을 때, 이미지 출력 열이 있는 테이블에 한 줄
  - `이미지 확인 실패: <오류 내용>` — 에셋 폴더를 훑다가 실패했을 때
- Unity 경로는 모두 `Assets` 기준 상대 경로이고 `/`로 나눈다.
- `.kgtm` 형식은 바꾸지 않는다(`columns[i].type: "image"`, `imageDir`은 이미 있다).
- 커밋: 접두사 `[ADD]`/`[CHG]`/`[DEL]`/`[FIX]`, 한국어 본문, `Co-Authored-By` 줄 금지.

## Review Focus

1. **Unity가 실제로 쓴 `.meta`의 모양 차이**: Single로 바꿨는데 남아 있는 옛 `sprites` 목록, 조각마다 들어 있는 `outline: - - {x: 1, y: 2}` 같은 중첩 목록, 따옴표로 감싼 조각 이름. 이때 조각을 엉뚱하게 읽거나 이름을 놓치면 안 된다. → Task 1.
2. **같은 이름이 두 폴더에 있는데 열의 `imageDir`이 그중 한 폴더만 가리킬 때**: `imageDir` 안에서는 하나뿐이니 경고가 없어야 하고, `imageDir`이 없으면 "같은 이름 2개" 경고가 나와야 한다. → Task 2.
3. **에셋 폴더를 고르지 않았거나 권한이 만료됐을 때**: 그리드는 이름만 보이고, 고르기 창은 안내를 보이고, 내보내기는 성공하면서 "건너뜀" 한 줄만 붙어야 한다. 예외로 화면이 깨지면 안 된다. → Task 4, 5, 6.
4. **이미지 열의 수식 셀**(`="icon_"&A5&".png"`): 계산값으로 썸네일과 검사를 해야 한다. 수식 글자로 하면 안 된다. 값을 바꾸면 썸네일도 바뀌어야 한다. → Task 4, 5.
5. **이미지 열이 있는 5000행 표를 빠르게 스크롤할 때**: 보이는 셀만 썸네일을 요청하고, 캐시가 끝없이 커지지 않고, 폴더 훑기는 동시에 하나만 돌아야 한다. → Task 3, 5.

---

## 파일 구조

```
src/assets/meta.ts          .png.meta 조각 읽기, PNG 크기 읽기, 위 기준 영역
src/assets/imageRef.ts      셀 값 "file.png#slice" 나누기, imageDir 정리·검사
src/assets/library.ts       에셋 폴더 색인(ImageLibrary): 찾기, 조각, 해석, 썸네일
src/assets/source.ts        LibrarySource: 색인을 한 번만 만들고 다시 만들기
src/assets/check.ts         내보내기용 이미지 열 검사 → 경고 목록
src/export/runner.ts        (수정) ExportFs.images, 경고 붙이기
src/platform/project.ts     (수정) projectExportFs에 images 전달, isBadDir 내보내기
src/ui/App.tsx              (수정) 에셋 폴더 핸들 → LibrarySource
src/ui/Shell.tsx            (수정) images를 편집기·내보내기로 전달
src/ui/ExportPanel.tsx      (수정) 여러 줄 경고 보이기
src/ui/editor/TableEditor.tsx (수정) images 전달
src/ui/editor/Grid.tsx      (수정) 이미지 셀 그리기, 더블클릭·오른쪽 메뉴로 고르기 창
src/ui/editor/ImageCell.tsx 셀 안의 썸네일 + 이름
src/ui/editor/ImagePicker.tsx 이미지 고르기 창
src/ui/editor/ColumnDialog.tsx (수정) 이미지 폴더 정리·검사
tests/fixtures/unity/       실제 Unity .meta 샘플, 테스트용 PNG
e2e/images.spec.ts          이미지 열 E2E
```

---

### Task 1: `.meta`·PNG 읽기

**Files:**
- Create: `src/assets/meta.ts`, `tests/fixtures/unity/ColorIcons.png.meta`, `tests/fixtures/unity/single.png.meta`
- Test: `src/assets/meta.test.ts`

**Interfaces:**
- Produces:
  - `interface SpriteRect { name: string; x: number; y: number; width: number; height: number }`. Unity 기준이라 y는 아래에서 위로 잰다.
  - `interface SpriteSlice { name: string; left: number; top: number; width: number; height: number }`. 위 기준이다.
  - `parseSpriteMeta(text: string): SpriteRect[]`. spriteMode가 2가 아니면 `[]`.
  - `pngSize(bytes: Uint8Array): { width: number; height: number } | null`. PNG 서명과 IHDR이 아니면 null.
  - `toSlices(rects: SpriteRect[], imageHeight: number): SpriteSlice[]`.

- [ ] **Step 1: 실제 샘플 복사.** `C:/Users/dudwo/WorkSpace/ParadoxLight/Assets/Plugins/CircularScrollingList/_Demo/05-CustomContent/Sprites/ColorIcons.png.meta`(Unity 6000.3이 쓴 파일, 384×384 그림, 128×128 조각 8개, spriteMode 2)를 `tests/fixtures/unity/ColorIcons.png.meta`로 그대로 복사한다. 같은 프로젝트에서 `spriteMode: 1`인 `.png.meta` 하나를 골라 `single.png.meta`로 복사하고, 그 파일의 `sprites:` 아래에 옛 조각 항목 하나(`name: stale_0`, rect 0,0,16,16)를 손으로 넣는다. 이렇게 해서 "Single인데 옛 목록이 남은" 경우를 재현한다.
- [ ] **Step 2: 실패하는 테스트 작성** (`meta.test.ts`, `// @vitest-environment node`)
  - `ColorIcons.png.meta` → 8개. 첫 항목은 `{ name: 'ColorIcons_0', x: 0, y: 256, width: 128, height: 128 }`, 마지막 항목은 `ColorIcons_7`.
  - `toSlices`(높이 384): `ColorIcons_0` → `{ left: 0, top: 0, width: 128, height: 128 }`, `ColorIcons_6`(y 0) → `top: 256`.
  - `single.png.meta` → `[]`. `stale_0`이 나오면 안 된다.
  - 손으로 만든 문자열: 조각 사이에 `outline:` 아래 `- - {x: 1, y: 2}` 중첩 목록이 있어도 두 조각을 모두 읽는다. `name: 'a b'`와 `name: "c#d"`는 `a b`와 `c#d`로 읽는다.
  - 조각에 `rect`가 없거나 숫자가 아니면 그 조각만 버린다.
  - `pngSize`: 직접 만든 IHDR 바이트(가로 384, 세로 200) → `{ width: 384, height: 200 }`. 서명이 틀리거나 24바이트보다 짧으면 null.
- [ ] **Step 3: 실패 확인** — `npx vitest run src/assets/meta.test.ts` → FAIL (모듈 없음)
- [ ] **Step 4: 구현.** 줄 단위로 읽는다. `spriteMode:` 값을 먼저 본다. `spriteSheet:` → `sprites:` 줄의 들여쓰기 + `- `로 시작하는 줄이 새 항목이다. 항목 들여쓰기 + 2칸의 `name:`·`rect:`만 읽고, `rect:` 아래 한 단계 깊은 `x:`/`y:`/`width:`/`height:`를 읽는다. 항목 들여쓰기보다 얕은 줄이 나오면 목록이 끝난 것이다.
- [ ] **Step 5: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 6: 커밋** — `[ADD] Unity .meta 조각 읽기와 PNG 크기 읽기`

### Task 2: 셀 값 해석과 에셋 색인

**Files:**
- Create: `src/assets/imageRef.ts`, `src/assets/library.ts`
- Modify: `src/platform/project.ts` (`isBadDir`를 export)
- Test: `src/assets/imageRef.test.ts`, `src/assets/library.test.ts`

**Interfaces:**
- Consumes: Task 1 `parseSpriteMeta`, `pngSize`, `toSlices`. `src/platform/fakeFs.testutil.ts`의 `dir()`와 메모리 핸들.
- Produces:
  - `parseImageRef(value: string): { file: string; slice: string | null }`
  - `normalizeImageDir(text: string): { dir: string } | { error: string }`. 앞뒤 공백, 앞 `Assets/`(대소문자 무시), 끝 `/`를 정리한다. 빈 값은 `{ dir: '' }`. 나쁜 값이면 `{ error: '이미지 폴더는 Assets 안의 상대 경로로 적어 주세요 (예: Icons/Items)' }`.
  - `interface PngEntry { name: string; dir: string; file: FileSystemFileHandle; meta: FileSystemFileHandle | null }`. `dir`은 `Assets` 기준이고, 바로 아래면 `''`이다.
  - `type ImageStatus = { kind: 'ok'; entry: PngEntry; slice: SpriteSlice | null } | { kind: 'missing' } | { kind: 'duplicate'; dirs: string[] }`
  - `class ImageLibrary`
    - `static scan(assets: FileSystemDirectoryHandle): Promise<ImageLibrary>`
    - `readonly entries: readonly PngEntry[]`
    - `find(name: string, imageDir?: string): PngEntry[]`. `imageDir`이 없거나 `''`이면 `Assets` 전체에서 찾는다.
    - `slices(entry: PngEntry): Promise<SpriteSlice[]>`. 캐시하고, `.meta`가 없으면 `[]`.
    - `resolve(value: string, imageDir?: string): Promise<ImageStatus>`
  - `dirLabel(dir: string): string`. `''`이면 `'Assets'`, 아니면 그대로.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `parseImageRef('icon.png')` → `{ file: 'icon.png', slice: null }`. `'icons.png#sword'` → slice `'sword'`. `'a#b.png#c'` → `{ file: 'a#b.png', slice: 'c' }`. `' icon.png'`의 공백은 그대로 둔다.
  - `normalizeImageDir`: `'Assets/Icons/Items/'` → `'Icons/Items'`. `'assets/Icons'` → `'Icons'`. `'Assets'` → `''`. `''` → `''`. `'../x'`, `'C:/x'`, `'/x'`, `'a\\b'` → error.
  - 메모리 폴더 `Assets{ Icons{ a.png, a.png.meta(spriteMode 2, 조각 'a_0'), Sub{ b.png } }, Other{ a.png }, .hidden{ c.png }, Temp~{ d.png }, note.txt }`를 만든다. PNG 바이트는 `pngSize`가 읽을 수 있는 최소 PNG다.
    - `scan` → entries 4개(`.hidden`과 `Temp~`는 빠진다). `Icons/a.png`의 `meta`는 핸들이고, 나머지는 null이다.
    - `find('a.png')` → 2개. `find('a.png', 'icons')` → 1개(경로는 대소문자 무시). `find('A.png')` → 0개(이름은 대소문자 구분). `find('b.png', 'Icons')` → 1개(하위 폴더 포함).
    - `resolve('a.png')` → `duplicate`, dirs `['Icons', 'Other']`. `resolve('a.png', 'Icons')` → `ok`, slice null. `resolve('a.png#a_0', 'Icons')` → `ok`이고 slice가 위 기준이다. `resolve('a.png#nope', 'Icons')` → `missing`. `resolve('zzz.png')` → `missing`.
    - `slices`를 두 번 불러도 `.meta`는 한 번만 읽는다(읽기 횟수를 센다).
- [ ] **Step 2: 실패 확인** — `npx vitest run src/assets` → FAIL
- [ ] **Step 3: 구현.** `scan`은 `values()`로 재귀하며 확장자 `.png`(대소문자 무시) 파일을 모은다. 같은 폴더의 `<이름>.meta`를 같이 기억한다. `resolve`에서 조각을 찾을 때는 PNG 머리 24바이트만 읽어 높이를 얻는다(`file.slice(0, 24)`).
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: 커밋** — `[ADD] 에셋 폴더 색인과 이미지 셀 값 해석`

### Task 3: 썸네일과 색인 공급

**Files:**
- Create: `src/assets/source.ts`
- Modify: `src/assets/library.ts`
- Test: `src/assets/library.test.ts`, `src/assets/source.test.ts`

**Interfaces:**
- Produces:
  - `type DecodeImage = (blob: Blob) => Promise<{ width: number; height: number; draw(ctx: CanvasRenderingContext2D, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number): void; close(): void }>`. 기본값은 `createImageBitmap` + `ctx.drawImage`이다. 테스트에서 바꿔 끼운다.
  - `ImageLibrary.scan(assets, decode?: DecodeImage)`
  - `ImageLibrary.thumbnail(entry: PngEntry, slice: SpriteSlice | null, size: number): Promise<string | null>`. 결과는 object URL이고, 그리지 못하면 null이다. 키 `dir/name#slice@size`로 캐시하고, 최대 500개를 넘으면 가장 오래 안 쓴 것부터 revoke한다. 같은 키 요청이 동시에 오면 한 번만 만든다. 그림은 비율을 지키며 `size`×`size` 안에 가운데 맞춘다.
  - `ImageLibrary.dispose(): void`. 캐시의 URL을 모두 revoke한다.
  - `interface LibrarySource { get(): Promise<ImageLibrary>; refresh(): Promise<ImageLibrary>; peek(): ImageLibrary | null; subscribe(fn: () => void): () => void }`
  - `createLibrarySource(assets: FileSystemDirectoryHandle, scan?: typeof ImageLibrary.scan): LibrarySource`
    - `get`은 첫 호출에만 훑고, 진행 중이면 같은 Promise를 돌려준다.
    - `refresh`는 새로 훑은 뒤 이전 라이브러리를 `dispose`하고 구독자에게 알린다.
    - 실패하면 다음 `get`에서 다시 시도한다.
- [ ] **Step 1: 실패하는 테스트 작성**
  - 가짜 decode와 가짜 canvas(`document.createElement('canvas')`의 `getContext`·`toBlob`을 vi로 흉내)로 `thumbnail`을 시험한다.
    - 같은 키를 동시에 두 번 요청하면 decode가 1번만 불린다.
    - 조각 썸네일은 `draw`가 조각의 `left/top/width/height`로 불린다.
    - 501번째 키가 들어가면 첫 URL이 `URL.revokeObjectURL`로 지워진다.
    - decode가 실패하면 null이다.
  - `source`:
    - `get` 두 번(동시) → scan 1번.
    - `refresh` → scan 2번째가 불리고, 구독자가 불리고, 이전 라이브러리의 `dispose`가 불린다.
    - scan이 한 번 실패한 뒤 `get` → 다시 scan한다.
- [ ] **Step 2: 실패 확인** — `npx vitest run src/assets` → FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: 커밋** — `[ADD] 이미지 썸네일 캐시와 에셋 색인 공급`

### Task 4: 내보내기 이미지 검사

**Files:**
- Create: `src/assets/check.ts`
- Modify: `src/export/runner.ts`, `src/platform/project.ts`, `src/ui/App.tsx`(projectExportFs 호출만), `src/ui/ExportPanel.tsx`
- Test: `src/assets/check.test.ts`, `src/export/runner.test.ts`, `src/platform/project.test.ts`

**Interfaces:**
- Consumes: Task 2 `ImageLibrary.resolve`, `dirLabel`. Task 3 `LibrarySource`. 기존 `computeDoc`, `isFlagged`, `colLetter`, `valueText`(`src/editor/clipboard.ts`).
- Produces:
  - `checkImages(doc: KgtmDoc, sheets: SheetData[], lib: ImageLibrary): Promise<string[]>`. 문구는 Global Constraints 그대로다. 시트 순서, 행, 열 순서로 낸다.
  - `hasImageOutput(doc: KgtmDoc, sheets: SheetData[]): boolean`
  - `ExportFs.images: LibrarySource | null`. 새 필드이고, 기존 호출부·테스트는 `null`을 넣는다.
  - `projectExportFs(p, assets, images: LibrarySource | null = null)`
  - `ExportResult.warning`은 여러 줄일 수 있다(`\n`으로 잇는다). 복사 실패 경고가 있으면 첫 줄이다.
- [ ] **Step 1: 실패하는 테스트 작성**
  - `check.test.ts`(Task 2의 메모리 폴더 재사용):
    - 출력 열 `B`가 image이고 `imageDir` 없음, 5~9행이 `a.png`, `zzz.png`, `null`, `="b"&".png"`(계산값 `b.png`), `3`이다.
      → `['S!B5: 같은 이름 이미지 2개 (Icons, Other)', 'S!B6: 이미지 없음 (zzz.png)', 'S!B9: 이미지 이름이 글자가 아님 (3)']`
    - 같은 열에 `imageDir: 'Icons'`를 주면 B5 경고가 없다.
    - 출력하지 않는 image 열, 1~4행, `def` 시트는 검사하지 않는다.
    - `Assets` 바로 아래 파일이 겹치면 폴더 이름이 `Assets`로 나온다.
  - `runner.test.ts`:
    - images가 null이고 image 출력 열이 있으면 성공하고 warning이 `이미지 확인 건너뜀 (Unity 에셋 폴더를 골라 주세요)`이다. image 열이 없으면 warning이 빈 문자열이다.
    - images가 있으면 경고 두 줄이 붙고 JSON은 검사가 없을 때와 같은 바이트다.
    - `get()`이 실패하면 `이미지 확인 실패: <메시지>`이고, 그래도 ok다.
    - 복사 실패와 이미지 경고가 같이 있으면 `복사 실패: …`가 첫 줄이다.
  - `project.test.ts`: `projectExportFs(p, assets, src).images === src`.
- [ ] **Step 2: 실패 확인** — `npx vitest run src/assets src/export src/platform` → FAIL
- [ ] **Step 3: 구현.** runner는 JSON을 쓴 뒤에 검사한다. 검사가 느려도 JSON 쓰기는 이미 끝난 상태다. ExportPanel의 결과 설명은 `white-space: pre-line`으로 줄바꿈을 보이고, 경고는 20줄까지 보인 뒤 `… 외 <N>개`로 줄인다. App의 `projectExportFs(folder, assets)` 호출에는 아직 `null`을 넘긴다(Task 5에서 바꾼다).
- [ ] **Step 4: 통과 확인** — 같은 명령 + `npx vitest run src/export/golden.test.ts` → PASS
- [ ] **Step 5: 커밋** — `[ADD] 내보낼 때 이미지 열 검사 경고`

### Task 5: 그리드 이미지 셀과 연결

**Files:**
- Create: `src/ui/editor/ImageCell.tsx`
- Modify: `src/ui/App.tsx`, `src/ui/Shell.tsx`, `src/ui/editor/TableEditor.tsx`, `src/ui/editor/Grid.tsx`, `src/ui/editor/grid.css`, `src/ui/editor/ColumnDialog.tsx`
- Test: `src/ui/editor/ImageCell.test.tsx`, `src/ui/editor/Grid.test.tsx`, `src/ui/App.test.tsx`, `src/ui/editor/GridMenu.test.tsx`(열 설정)

**Interfaces:**
- Consumes: Task 2 `ImageLibrary.resolve`, `normalizeImageDir`. Task 3 `LibrarySource`, `thumbnail`.
- Produces:
  - `ShellProps.images: LibrarySource | null`, `TableEditorProps.images?: LibrarySource | null`, `GridProps.images?: LibrarySource | null`
  - `ImageCell({ source, value, imageDir }: { source: LibrarySource | null; value: string; imageDir?: string })`
    - 썸네일(22px)과 이름을 보인다.
    - 상태에 따라 `data-image="ok" | "missing" | "duplicate" | "loading" | "off"`를 단다.
    - missing·duplicate이면 `title`에 Global Constraints의 문구에서 위치를 뺀 글자(`이미지 없음 (…)`, `같은 이름 이미지 2개 (…)`)를 단다.
  - App: 에셋 핸들이 있고 권한이 있으면 `useMemo`로 `createLibrarySource(handle)`를 만든다. 핸들이 바뀌면 새로 만들고, 이전 것의 `peek()?.dispose()`를 부른다. Shell과 `projectExportFs(folder, assets, images)`에 넘긴다.
- [ ] **Step 1: 실패하는 테스트 작성**
  - `ImageCell.test.tsx`(가짜 LibrarySource):
    - ok → `<img>`의 src가 thumbnail URL이고 이름 글자가 보인다.
    - missing → `data-image="missing"`, title `이미지 없음 (zzz.png)`.
    - duplicate → `data-image="duplicate"`.
    - source가 null → `data-image="off"`, 이름만 보이고 img는 없다.
    - value가 바뀌면 새로 해석한다.
    - 언마운트 뒤에 도착한 결과는 무시한다(경고 없음).
  - `Grid.test.tsx`:
    - image 열의 5행 이상 셀에는 `ImageCell`이 그려지고, 1~4행과 일반 열은 글자 그대로다.
    - 수식 셀은 계산값으로 그린다.
    - 보이지 않는 행(가상 스크롤 밖)은 resolve를 부르지 않는다.
  - `GridMenu.test.tsx`: 열 설정에서 이미지 폴더 `Assets/Icons/`를 저장하면 `imageDir`이 `'Icons'`다. `../x`면 오류 문구가 보이고 저장하지 않는다.
  - `App.test.tsx`: 에셋 폴더를 고르면 Shell에 images가 넘어간다. 권한이 없으면 null이다.
- [ ] **Step 2: 실패 확인** — `npx vitest run src/ui` → FAIL
- [ ] **Step 3: 구현.** `GridRow`의 `renderCell`에서 `columns[c-1]?.type === 'image' && r > BAND_ROWS`이고 값이 문자열이면 `<ImageCell>`을 넣는다. 이미지 열은 `columns`가 바뀌면 다시 그려야 하므로 `RowContext`에 이미지 열 정보를 넣는다. 문자열이 아닌 값은 지금처럼 글자로 그린다. 스타일은 `.img-cell`(가로 배치, 썸네일 22px)이고, 상태 표시는 `[data-image="missing"]`이 빨강 글자 + 빨강 테두리, `[data-image="duplicate"]`가 호박색 글자다.
- [ ] **Step 4: 통과 확인** — `npx vitest run` 전체 → PASS
- [ ] **Step 5: 커밋** — `[ADD] 이미지 열 셀에 썸네일 표시, 열 설정 이미지 폴더 검사`

### Task 6: 이미지 고르기 창

**Files:**
- Create: `src/ui/editor/ImagePicker.tsx`
- Modify: `src/ui/editor/Grid.tsx`, `src/ui/editor/grid.css`
- Test: `src/ui/editor/ImagePicker.test.tsx`, `src/ui/editor/Grid.test.tsx`

**Interfaces:**
- Consumes: Task 2 `entries`, `slices`, `find`, `parseImageRef`. Task 3 `LibrarySource`, `thumbnail`. 기존 `cellFromInput`, `model.setCell`.
- Produces:
  - `ImagePicker({ source, imageDir, current, onPick, onClose, onPickAssets }: { source: LibrarySource | null; imageDir?: string; current: string | null; onPick(value: string | null): void; onClose(): void; onPickAssets?(): void })`
  - 창 이름(`role="dialog"`, aria-label)은 `이미지 고르기`다.
  - 왼쪽은 폴더 트리(`entries`의 `dir`로 만든다). 처음에는 `imageDir` 폴더가 열리고 선택되어 있다(없으면 `Assets`).
  - 위쪽은 이름 검색 상자(aria-label `이름 검색`)다. 고른 폴더와 그 하위에서 대소문자를 무시하고 부분 일치로 찾는다.
  - 가운데는 썸네일(64px) 목록이다. 조각이 있는 PNG는 `조각 <N>개` 버튼으로 펼쳐 조각마다 보인다. `current`에 해당하는 항목이 처음부터 고른 상태다.
  - 아래 버튼은 [새로 고침](`source.refresh()`), [선택 안 함], [취소], [고르기]다. [고르기]는 항목을 골라야 켜진다. 항목을 더블클릭하면 바로 고른다.
  - `source`가 null이면 목록 대신 `Unity 에셋 폴더를 골라 주세요.`와 [Unity 에셋 폴더 고르기](`onPickAssets`)를 보인다.
  - 훑는 중에는 `이미지 폴더를 읽고 있어요…`를 보인다. 실패하면 `이미지 폴더를 읽지 못했어요 (<오류>)`를 보이고, [새로 고침]으로 다시 시도한다.
  - 고른 값은 `name` 또는 `name#slice`다.
  - Grid: 이미지 열의 5행 이상 셀을 더블클릭하면 편집 대신 고르기 창을 연다(F2와 글자 입력은 지금처럼 편집이다). 오른쪽 메뉴에 `이미지 고르기…`를 추가한다(이미지 열 5행 이상일 때만). 고르면 `model.setCell(sheet, row, col, value === null ? null : cellFromInput("'" + value))`이다.
  - `onPickAssets`는 Shell → TableEditor → Grid로 기존 `onPickAssets`를 넘긴다.
- [ ] **Step 1: 실패하는 테스트 작성**
  - `ImagePicker.test.tsx`(Task 2 모양의 가짜 라이브러리):
    - `imageDir: 'Icons'`로 열면 `a.png`와 `b.png`(하위 폴더)가 보이고 `Other/a.png`는 안 보인다.
    - 검색 `B`면 `b.png`만 보인다.
    - `a.png`의 `조각 1개`를 펼쳐 `a_0`을 고르고 [고르기]를 누르면 `onPick('a.png#a_0')`이다.
    - [선택 안 함] → `onPick(null)`. Esc → `onClose`.
    - `current: 'b.png'`면 처음부터 `b.png`가 고른 상태다(`aria-selected`).
    - source가 null이면 안내와 버튼이 보이고, 버튼을 누르면 `onPickAssets`가 불린다.
    - scan이 실패하면 오류 문구가 보이고, [새로 고침]을 누르면 refresh가 불린다.
  - `Grid.test.tsx`:
    - 이미지 열 5행 셀을 더블클릭하면 창이 열리고 편집 입력이 생기지 않는다. 일반 열은 지금처럼 편집이다.
    - 고르면 셀 값이 `'a.png'` 글자가 되고, 되돌리기 한 번에 원래 값으로 돌아간다.
    - 이름이 `=x.png`인 파일을 고르면 수식이 아니라 글자로 들어간다(`model.input`이 `"'=x.png"`).
- [ ] **Step 2: 실패 확인** — `npx vitest run src/ui/editor` → FAIL
- [ ] **Step 3: 구현.** 썸네일 목록도 보이는 것만 그린다. 고정 크기 칸이므로 스크롤 위치로 범위를 계산하는 단순 가상 목록이면 된다. 같은 이름이 여러 폴더에 있으면 이름 아래에 폴더 경로를 흐리게 보인다.
- [ ] **Step 4: 통과 확인** — `npx vitest run` 전체 → PASS
- [ ] **Step 5: 커밋** — `[ADD] 이미지 고르기 창`

### Task 7: E2E와 README

**Files:**
- Create: `e2e/images.spec.ts`, `tests/fixtures/unity/ColorIcons.png`(384×384 PNG, 직접 생성), `tests/fixtures/unity/icon_a.png`(16×16, 직접 생성)
- Modify: `README.md`

- [ ] **Step 1: PNG 픽스처 만들기.** Node `zlib`로 단색 PNG를 만드는 짧은 스크립트를 한 번 돌려 두 파일을 만들고 커밋한다. 스크립트는 커밋하지 않는다. 외부 그림은 쓰지 않는다(라이선스).
- [ ] **Step 2: E2E 작성** (`e2e/editor.spec.ts`의 OPFS 방식을 따른다. `showDirectoryPicker`는 부를 때마다 `Work`, `Assets` 순서로 돌려준다)
  - 작업 폴더: `tablemanager.json`과 `Data/ITEM.kgtm`. 시트 `ITEM`의 B열은 출력 열, `type: "image"`, `imageDir: "Icons"`이고, 5행 `icon_a.png`, 6행 `ColorIcons.png#ColorIcons_4`, 7행 `nope.png`이다.
  - Assets 폴더: `Icons/icon_a.png`, `Icons/Sheet/ColorIcons.png` + `ColorIcons.png.meta`(Task 1 픽스처), `Other/icon_a.png`.
  - 흐름:
    1. 폴더를 고르고 ITEM을 연다. 이 시점에는 에셋 폴더가 없어서 `td[data-addr="B5"] [data-image="off"]`다.
    2. 내보내기 창에서 에셋 폴더를 고르면 B5가 `ok`(img가 보임), B7이 `missing`이 된다.
    3. B7을 더블클릭하고 `조각 8개`를 펼쳐 `ColorIcons_0`을 고르면 B7 글자가 `ColorIcons.png#ColorIcons_0`이고 `ok`다.
    4. 내보내면 성공하고 경고가 없다. B7을 `nope.png`로 되돌려(Ctrl+Z) 다시 내보내면 결과에 `ITEM!B7: 이미지 없음 (nope.png)`가 보인다.
    5. `Export/ITEM.json`에는 B열 값이 문자열 그대로 들어 있다.
- [ ] **Step 3: 실행** — `npm run test:e2e` → 4 passed
- [ ] **Step 4: README** — "이미지 열" 절을 넣는다. 내용은 열 설정에서 타입 이미지와 폴더를 정하는 법, 셀 값 형식(`파일.png`, `파일.png#조각`), 더블클릭 고르기, 내보낼 때 경고(막지 않음), Unity 에셋 폴더가 필요하다는 점이다.
- [ ] **Step 5: 전체 확인** — `npx vitest run`, `npm run build`, `npm run test:e2e` 모두 통과한다.
- [ ] **Step 6: 커밋** — `[ADD] 이미지 열 E2E 테스트와 README 설명`
