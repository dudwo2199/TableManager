# TableManager

게임 데이터 테이블(`.kgtm`)을 편집하고 JSON으로 내보내는 웹 앱입니다. 기존 Python Exporter를 대체합니다.

웹 주소: https://dudwo2199.github.io/TableManager/

## 설치

Edge(또는 Chrome)로 위 주소를 열고, 주소창 오른쪽의 "앱 설치"를 누르면 한 번 연 뒤에는 오프라인에서도 열립니다.

## 처음 쓰기

1. [작업 폴더 고르기]로 `GameData` 폴더를 고릅니다.
2. 예전 엑셀 폴더(`*EXPORTER.xlsx` 목록과 `Data/*.xlsx`)라면 [엑셀에서 가져오기]가 열립니다. [모두 가져오기]를 누르면 테이블마다 `Data/*.kgtm` 파일이 만들어지고, 엑셀과 계산 결과가 다른 셀이나 지원하지 않는 함수가 있으면 보고서에 나옵니다. 가져오기는 한 번만 하면 됩니다.
3. 왼쪽 목록에서 테이블을 열어 고칩니다. 고치면 목록에 점이 붙습니다.
4. Ctrl+S로 저장합니다. `.kgtm`에서는 고친 행 한 줄만 바뀌므로 git diff로 변경을 바로 볼 수 있습니다.
5. [내보내기]를 누릅니다. 결과는 `GameData/Export`에 저장되고, `tablemanager.json`에 `unity.copyDir`가 있고 Unity 에셋 폴더를 골랐다면 그곳으로도 복사됩니다. Unity 에셋 폴더는 내보내기 창의 [Unity 에셋 폴더 고르기]로 고릅니다.

엑셀 파일은 지우지 않아요. 전환 뒤에는 `.kgtm`이 원본이에요.

## 단축키

| 키 | 동작 |
| --- | --- |
| Ctrl+S | 저장 |
| Ctrl+Z / Ctrl+Y | 되돌리기 / 다시 하기 |
| Ctrl+F | 찾기 |
| F2 | 셀 편집 |
| Delete | 선택한 셀 지우기 |

## 기존 Exporter와 다른 점

- 테이블은 엑셀 대신 `.kgtm` 파일(읽을 수 있는 텍스트)에 저장합니다. 목록과 설정은 `tablemanager.json`에 있습니다. 예전 `*EXPORTER.xlsx`와 `exporter_settings.json`은 처음 가져올 때만 읽고, 가져온 뒤에는 쓰지 않습니다.
- 출력 대상 셀에 수식 오류 값이 있으면 그 테이블은 실패로 처리합니다.
- 폴더 두 개(작업 폴더, Unity 에셋 폴더)는 PC마다 한 번만 고르면 됩니다. 이후에는 권한만 다시 허락하면 됩니다.
- 엑셀에서 가져올 때 줄바꿈이 들어간 셀(엑셀의 `_x000D_`)은 실제 줄바꿈으로 바꿉니다. 기존 도구는 `_x000D_` 글자가 그대로 남았습니다.
- 엑셀에서 가져올 때 1904 날짜 체계를 쓰는 통합 문서는 실패로 표시합니다. 기존 도구는 내보냈습니다.
- Unity 복사 위치는 가져올 때 예전 `exporter_settings.json`의 `copyDir`를 `tablemanager.json`으로 옮겨 씁니다.

## 개발

```
npm install
npm run dev       # http://localhost:1420
npm test          # 단위 테스트
npm run test:e2e  # E2E 테스트 (Edge 필요)
npm run build
```

## 배포

`main`에 push하면 GitHub Actions가 GitHub Pages로 배포합니다. 처음 배포할 때는 저장소 Settings → Pages → Source를 "GitHub Actions"로 바꿔야 합니다.
