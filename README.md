# TableManager

게임 데이터 Excel 테이블을 JSON으로 내보내는 웹 앱입니다. 기존 Python Exporter를 대체합니다.

웹 주소: https://game-go-2026.github.io/TableManager/

## 설치

Edge(또는 Chrome)로 위 주소를 열고, 주소창 오른쪽의 "앱 설치"를 누르면 한 번 연 뒤에는 오프라인에서도 열립니다.

## 처음 쓰기

1. [작업 폴더 고르기]로 `GameData` 폴더를 고릅니다.
2. [Unity 에셋 폴더 고르기]로 Unity 프로젝트의 `Assets` 폴더를 고릅니다.
3. 내보낼 테이블을 고릅니다.
4. [내보내기]를 누릅니다. 결과는 `GameData/Export`에 저장되고, Unity 폴더로도 복사됩니다.

## 기존 Exporter와 다른 점

- 출력 대상 셀에 수식 오류 값이 있으면 그 테이블은 실패로 처리합니다.
- 폴더 두 개(작업 폴더, Unity 에셋 폴더)는 PC마다 한 번만 고르면 됩니다. 이후에는 권한만 다시 허락하면 됩니다.
- 줄바꿈이 들어간 셀(엑셀의 `_x000D_`)은 실제 줄바꿈으로 내보냅니다. 기존 도구는 `_x000D_` 글자가 그대로 남았습니다.
- 1904 날짜 체계를 쓰는 통합 문서는 실패로 표시합니다. 기존 도구는 내보냈습니다.
- 복사 위치는 기존 `exporter_settings.json`의 `copyDir`를 그대로 씁니다.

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
