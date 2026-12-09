import json
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile


ROOT = Path(__file__).resolve().parents[1]
ADAPTER = ROOT / "desktop/mesh_export_adapter.py"
SOURCE = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.home() / "Documents/mesh_export"


def run(mode, *files):
    result = subprocess.run(
        [sys.executable, "-I", str(ADAPTER), mode, str(SOURCE), *map(str, files)],
        check=True, capture_output=True, text=True, timeout=10,
    )
    return json.loads(result.stdout)


def write_zip(path, member, contents):
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(member, contents)


def write_csv(path, contents):
    path.write_text(contents, encoding="utf-8-sig")


with tempfile.TemporaryDirectory(prefix="speedmesh-workflows-tests-") as temp:
    folder = Path(temp)
    word = folder / "plan.docx"

    def row(*values):
        return "<w:tr>" + "".join(
            f"<w:tc><w:p><w:r><w:t>{value}</w:t></w:r></w:p></w:tc>" for value in values
        ) + "</w:tr>"

    xml = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl>'
    xml += row("Тема 1. Алгоритмы", "", "Содержание", "")
    xml += row("", "", "Работа со списками", "2")
    xml += row("", "", "Практические занятия", "")
    xml += row("", "", "Сортировка", "3")
    xml += "</w:tbl></w:body></w:document>"
    write_zip(word, "word/document.xml", xml)
    response = run("word", word)
    assert response["rows"][1] == ["Алгоритмы", "Сортировка", "Практика", 3], response
    assert len(json.loads(response["artifact"])[0]["topics"][0]["lessons"]) == 5, response

    ods = folder / "marks.ods"
    ods_xml = '<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ' \
        'xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">' \
        '<office:body><office:spreadsheet><table:table>'
    for index in range(37):
        grade = "3,5" if index == 2 else "2,5" if index == 9 else "5"
        ods_xml += "<table:table-row>" + "".join(
            f"<table:table-cell><text:p>{value}</text:p></table:table-cell>"
            for value in (index, f"Студент {index}", grade)
        ) + "</table:table-row>"
    ods_xml += "</table:table></office:spreadsheet></office:body></office:document-content>"
    write_zip(ods, "content.xml", ods_xml)
    response = run("pair", ods)
    assert len(response["rows"]) == 35 and response["rows"][0] == ["1", "Студент 2", "3", "4"], response
    response = run("five-pairs", ods)
    assert len(response["rows"]) == 35 and response["rows"][7] == ["2", "Студент 9", "2", "3"], response

    template = folder / "absence-template.csv"
    local = folder / "absence-source.csv"
    write_csv(template, "student_profile_id;schedule_lesson_id;absence;Студент\n1;1;;Иванов Иван\n")
    write_csv(local, "schedule_lesson_id;absence;Студент\n1;Н;Ивaнов Иван\n2;Н;Иванов Иван\n")
    response = run("attendance", template, local)
    assert response["rows"] == [["1", "1", "Н", "Иванов Иван"]], response
    assert "сверки: 1" in response["summary"], response

    averages = folder / "averages.csv"
    external = folder / "external.csv"
    write_csv(averages, "Студент;Средний балл\nФёдоров Артём;4,6\nДвойник;2,1\n")
    write_csv(external, "Студент;Средний балл\nФедоров Артем;\nДвойник;3\nДвойник;4\n")
    response = run("performance", averages, external)
    assert [entry[-1] for entry in response["rows"]] == ["4,6", "3", "4"], response
    assert "Совпало: 1" in response["summary"], response

    assert SOURCE.is_dir()
    print("PASS: original DOCX/ODS, grade-pair planning, attendance and averages transforms.")
