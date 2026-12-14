"""골든 픽스처 생성기. 원본 Python Exporter로 기대 JSON을 만든다.

사용: python tools/make_fixtures.py <GameData 경로>
GameData 아래는 읽기만 한다. 재실행하면 출력을 덮어쓴다.
"""
import json
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path

import openpyxl

sys.dont_write_bytecode = True
sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent.parent
XLSX_DIR = ROOT / "tests" / "fixtures" / "xlsx"
EXPECTED_DIR = ROOT / "tests" / "fixtures" / "expected"

# (플래그, 필드명, {행번호: 값}, 서식)
# \x01은 XML 1.0에서 쓸 수 없고 openpyxl 리더도 _x0001_ 이스케이프를 풀지 않아 xlsx로 만들 수 없다.
LONG = "따옴표\" 역슬래시\\ 줄바꿈\n 탭\t 끝"
EDGE_COLUMNS = [
    (1, "id", {5: 1, 8: 2}, None),
    (1, "flag_int", {5: 10}, None),
    ("1", "flag_str", {5: 11}, None),
    (1.0, "flag_float", {5: 12}, None),
    (" 1 ", "flag_space", {5: 13}, None),
    (0, "flag_zero", {5: 14, 7: 99}, None),
    (None, "flag_blank", {5: 15}, None),
    ("x", "flag_x", {5: 16}, None),
    (1, "  name  ", {5: "trim"}, None),
    (1, "v_int", {5: 42}, None),
    (1, "v_01", {5: 0.1}, None),
    (1, "v_1e5", {5: 1e-05}, None),
    (1, "v_15e7", {5: 1.5e-07}, None),
    (1, "v_big", {5: 123456789.123}, None),
    (1, "v_neg", {5: -0.5}, None),
    (1, "v_huge", {5: 3000000000000000.5}, None),
    (1, "v_max", {5: 1.7976931348623157e308}, None),
    (1, "v_true", {5: True}, None),
    (1, "v_false", {5: False}, None),
    (1, "v_kor", {5: "한글 텍스트"}, None),
    (1, "v_escape", {5: LONG}, None),
    (1, "v_blank", {5: "   "}, None),
    (1, "v_padded", {5: "  keep  "}, None),
    (1, "d_date", {5: 45658}, "yyyy-mm-dd"),
    (1, "d_datetime", {5: 45658.5}, "yyyy-mm-dd hh:mm:ss"),
    (1, "d_time", {5: 0.5}, "hh:mm"),
    (1, "d_dur15", {5: 1.5}, "[h]:mm:ss"),
    (1, "d_dur_frac", {5: 1.0000173611}, "[h]:mm:ss"),
    (1, "d_fmt30", {5: 30}, "yyyy-mm-dd"),
    (1, "d_fmt61", {5: 61}, "yyyy-mm-dd hh:mm:ss"),
]


def build_edge(path):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Main"
    for c, (flag, field, cells, fmt) in enumerate(EDGE_COLUMNS, start=1):
        if flag is not None:
            ws.cell(1, c, flag)
        ws.cell(3, c, f"설명 {c}")
        ws.cell(4, c, field)
        for r, v in cells.items():
            cell = ws.cell(r, c, v)
            if fmt:
                cell.number_format = fmt
    # 6행은 완전히 빈 행, 7행은 출력 열이 빈 행(flag_zero만 값 있음), 8행은 id=2
    ws2 = wb.create_sheet(" DEF ")
    ws2["A1"] = 1
    ws2["A4"] = "ignored"
    ws2["A5"] = "x"
    wb.save(path)
    patch_max_float(path)


def patch_max_float(path):
    """openpyxl은 float를 16자리로 써서 1.797693134862316e+308이 되고 읽을 때 inf가 된다.
    17자리 repr로 바꿔 쓴다."""
    path = Path(path)
    tmp = path.with_suffix(".tmp")
    with zipfile.ZipFile(path) as zin, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename == "xl/worksheets/sheet1.xml":
                old = b"<v>1.797693134862316e+308</v>"
                assert old in data
                data = data.replace(old, b"<v>1.7976931348623157e+308</v>")
            zout.writestr(item, data)
    tmp.replace(path)


def build_err(path, sheets):
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    for title, cols in sheets:
        ws = wb.create_sheet(title)
        for c, (flag, field, val) in enumerate(cols, start=1):
            ws.cell(1, c, flag)
            if field is not None:
                ws.cell(4, c, field)
            ws.cell(5, c, val)
    wb.save(path)


def main():
    if len(sys.argv) != 2:
        sys.exit("사용: python tools/make_fixtures.py <GameData 경로>")
    game = Path(sys.argv[1]).resolve()
    sys.path.insert(0, str(game))
    from exporter import core

    XLSX_DIR.mkdir(parents=True, exist_ok=True)
    EXPECTED_DIR.mkdir(parents=True, exist_ok=True)
    for f in EXPECTED_DIR.glob("*.json"):
        f.unlink()

    for src in (game / "Data" / "PL_CHARACTER.xlsx", game / "Data" / "PL_STAGE.xlsx",
                game / "TF_EXPORTER.xlsx"):
        shutil.copyfile(src, XLSX_DIR / src.name)

    build_edge(XLSX_DIR / "EDGE.xlsx")
    build_err(XLSX_DIR / "ERR_EMPTY_FIELD.xlsx",
              [("Main", [(1, "id", 1), (0, "x", 1), (1, None, 5)])])
    build_err(XLSX_DIR / "ERR_DUP_FIELD.xlsx",
              [("Main", [(1, "id", 1), (0, "x", 1), (1, "id", 5)])])
    build_err(XLSX_DIR / "ERR_ONLY_DEF.xlsx", [("def", [(1, "id", 1)])])

    names = ["PL_CHARACTER", "PL_STAGE", "EDGE",
             "ERR_EMPTY_FIELD", "ERR_DUP_FIELD", "ERR_ONLY_DEF"]
    errors = {}
    with tempfile.TemporaryDirectory() as tmp:
        for name in names:
            res = core.export_one(name, XLSX_DIR, tmp, None)
            if res.ok:
                shutil.copyfile(Path(tmp) / f"{name}.json", EXPECTED_DIR / f"{name}.json")
            else:
                errors[name] = res.message
            print(name, res.ok, res.message)
    with open(EXPECTED_DIR / "errors.json", "w", encoding="utf-8", newline="") as f:
        f.write(json.dumps(errors, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
