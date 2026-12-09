"""Run the original, reviewed data transforms without importing the browser scripts."""

import ast
from collections import Counter
import contextlib
import csv
import hashlib
import io
import json
import os
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET
import zipfile


REVIEWED = {
    ("ктп/import_docx_ktp.py", "parse_docx_table"): "08d62777c1a7d54b64caeeae9d7a0806933debbd82cd72f8dc9cd68e58726cb0",
    ("ктп/import_docx_ktp.py", "build_modules"): "a66c27eed91ed6f56ea972d79ae53d91e432555e65f71ac64f318f607aabb558",
    ("оценки/set_marks_meta_415.py", "load_ods_grades"): "da3b34e7f63b0e715fbc5e263bcb908ca36a2401fb55e358fab6eeb3c95bbbee",
    ("оценки/set_marks_meta_415.py", "plan_marks"): "30cc00bbb8fd3b373aeea7950ae141dc22c9c278be742db8641829002eea0e6c",
    ("оценки/distribute_recent_marks_meta_415.py", "load_ods_grades"): "da3b34e7f63b0e715fbc5e263bcb908ca36a2401fb55e358fab6eeb3c95bbbee",
    ("оценки/distribute_recent_marks_meta_415.py", "plan_distributed_marks"): "c5ceefb8642c79951fccf2f00b18f5ee929b2b7e244db3deeb0f2d341d7c952d",
    ("оценки/fill_academic_performance_table.py", "clean_name"): "b32bfe596a06a66ac9dcfc10861ea261ff3edb27f27c9448b29e0e2393138341",
    ("нки/batch_sync_attendance.py", "normalize_text"): "7855603e530a744213d66d448f2d6f68a9eb8088142107347c05ed7ec90b82c2",
}

MAX_INPUT = 16 * 1024 * 1024
HOMOGLYPH_MAP = dict(zip("aceopxyABCEHKMOPTX", "асеорхуАВСЕНКМОРТХ"))


def original(root, name, function, **globals_):
    file = (root / name).resolve(strict=True)
    if not file.is_relative_to(root) or file.stat().st_size > 1024 * 1024:
        raise ValueError("Не удалось проверить исходный скрипт: " + name)
    lines = file.read_text(encoding="utf-8-sig").splitlines()
    start = next((i for i, line in enumerate(lines) if line.startswith(f"def {function}(")), None)
    if start is None:
        raise ValueError("В исходном скрипте отсутствует функция " + function)
    end = next((i for i in range(start + 1, len(lines))
                if lines[i].strip() and not lines[i][0].isspace()), len(lines))
    fragment = "\n".join(lines[start:end]).rstrip()
    digest = hashlib.sha256(fragment.encode()).hexdigest()
    if digest != REVIEWED.get((name, function)):
        raise ValueError(f"Функция {function} изменилась. Для её запуска нужна версия из проверенного mesh_export.")
    module = ast.parse(fragment, filename=str(file))
    namespace = dict(globals_)
    exec(compile(module, str(file), "exec"), namespace)
    return namespace[function]


def input_file(path, suffix):
    if path.suffix.lower() != suffix or path.stat().st_size > MAX_INPUT:
        raise ValueError(f"Выберите файл {suffix} размером до 16 МБ.")


def check_archive(path, suffix, member):
    input_file(path, suffix)
    with zipfile.ZipFile(path) as archive:
        if archive.getinfo(member).file_size > MAX_INPUT:
            raise ValueError(f"Документ {path.name} слишком большой для разбора.")


def csv_table(path):
    input_file(path, ".csv")
    text = path.read_text(encoding="utf-8-sig")
    first = text.splitlines()[0] if text.strip() else ""
    if not first:
        raise ValueError(f"Файл {path.name} пуст.")
    delimiter = ";" if ";" in first else ","
    rows = csv.reader(io.StringIO(text), delimiter=delimiter, strict=True)
    headers = [value.strip() for value in next(rows)]
    if not all(headers) or len(headers) != len(set(headers)):
        raise ValueError(f"В файле {path.name} повторяются или отсутствуют заголовки.")
    result = []
    for line, values in enumerate(rows, 2):
        if not any(value.strip() for value in values):
            continue
        if len(result) >= 20000 or len(values) != len(headers):
            raise ValueError(f"Проверьте количество полей в строке {line} файла {path.name}.")
        result.append(dict(zip(headers, (value.strip() for value in values))))
    return headers, result


def require(headers, *columns):
    missing = [name for name in columns if name not in headers]
    if missing:
        raise ValueError("Отсутствуют колонки: " + ", ".join(missing))


def quote_formulas(value):
    text = str(value)
    return "'" + text if text.lstrip().startswith(("=", "+", "-", "@")) else text


def csv_result(title, headers, rows, summary):
    output = io.StringIO(newline="")
    writer = csv.writer(output, delimiter=";", lineterminator="\r\n")
    writer.writerow(headers)
    writer.writerows([quote_formulas(field) for field in row] for row in rows)
    return {"columns": headers, "rows": rows, "summary": summary,
            "fileName": title + ".csv", "artifact": output.getvalue()}


def word_plan(root, inputs):
    path, = inputs
    check_archive(path, ".docx", "word/document.xml")
    name = "ктп/import_docx_ktp.py"
    parse = original(root, name, "parse_docx_table", os=os, ET=ET, zipfile=zipfile)
    build = original(root, name, "build_modules")
    themes = parse(str(path))
    items = [item for theme in themes for item in theme["items"]]
    if not items or any(not 1 <= item["hours"] <= 200 for item in items) or sum(i["hours"] for i in items) > 4000:
        raise ValueError("Проверьте темы и часы в таблице рабочей программы.")
    modules = build(themes, [])
    rows = [[theme["title"], item["title"], item["mode"], item["hours"]]
            for theme in themes for item in theme["items"]]
    return {"columns": ["Тема", "Занятие", "Тип", "Часы"], "rows": rows,
            "summary": f"Тем: {len(themes)}. Академических часов: {sum(i['hours'] for i in items)}.",
            "fileName": "КТП — модули.json", "artifact": json.dumps(modules, ensure_ascii=False, indent=2)}


def ods_marks(root, inputs, distributed):
    path, = inputs
    check_archive(path, ".ods", "content.xml")
    script = ("оценки/distribute_recent_marks_meta_415.py" if distributed
              else "оценки/set_marks_meta_415.py")
    load = original(root, script, "load_ods_grades", ODS_PATH=str(path), zipfile=zipfile, ET=ET)
    try:
        raw = load()
    except IndexError as error:
        raise ValueError("Исходный шаблон читает строки 3–37 и первые три колонки первого листа.") from error
    records = []
    names = set()
    for entry in raw:
        name = entry["name"].strip()
        if not name or not entry["raw_mark"].strip():
            records.append({})
            continue
        if name in names:
            raise ValueError("В ODS повторяются ФИО. Различите студентов перед распределением.")
        names.add(name)
        records.append(entry)
    if distributed:
        pairs = [{"date": str(i + 1), "lessons": [2 * i + 1, 2 * i + 2]} for i in range(5)]
        groups = [records[index:index + 7] for index in range(0, 35, 7)]
        pairs_and_records = [([entry for entry in group if entry], pair) for group, pair in zip(groups, pairs)]
    else:
        pairs_and_records = [([entry for entry in records if entry], {"date": "1", "lessons": [1, 2]})]
    students = {name: index + 1 for index, name in enumerate(sorted(names))}
    rows = []
    for pair_records, pair in pairs_and_records:
        if distributed:
            # Keep the original group number even when a row in the template is blank.
            planner = original(root, script, "plan_distributed_marks", RECENT_PAIRS=[pair])
        else:
            planner = original(root, script, "plan_marks", LESSONS=[1, 2])
        tasks = planner(pair_records, students, set())
        first, second = pair["lessons"]
        grouped = {}
        for entry in tasks:
            if entry["grade"] in {"2", "3", "4", "5"}:
                grouped.setdefault(entry["student_name"], {})[entry["lesson_id"]] = entry["grade"]
        rows.extend([pair["date"], name, marks[first], marks[second]]
                    for name, marks in grouped.items() if first in marks and second in marks)
    headers = ["Пара", "Студент", "Первый урок", "Второй урок"]
    return csv_result("План оценок из ODS", headers, rows,
                      f"Строк с готовыми оценками: {len(rows)}. Пар в шаблоне: {len(pairs_and_records)}.")


def unique_values(entries, key, value):
    unique = {}
    duplicates = set()
    for entry in entries:
        identity = key(entry)
        if identity in unique:
            duplicates.add(identity)
        unique[identity] = value(entry)
    return {k: v for k, v in unique.items() if k not in duplicates}


def attendance(root, inputs):
    template, local = inputs
    cols, targets = csv_table(template)
    source_cols, source = csv_table(local)
    require(cols, "student_profile_id", "schedule_lesson_id", "absence", "Студент")
    require(source_cols, "schedule_lesson_id", "absence", "Студент")
    normalize = original(root, "нки/batch_sync_attendance.py", "normalize_text", HOMOGLYPH_MAP=HOMOGLYPH_MAP)

    def key(entry):
        return (" ".join(normalize(entry["Студент"]).replace("ё", "е").split()), entry["schedule_lesson_id"])

    available = unique_values(targets, key, lambda entry: entry)
    requested = {key(entry) for entry in source if entry["absence"].upper() == "Н"}
    matches = [available[item] for item in sorted(requested) if item in available]
    rows = [[entry["student_profile_id"], entry["schedule_lesson_id"], "Н", entry["Студент"]] for entry in matches]
    return csv_result("Сверка отметок Н", ["student_profile_id", "schedule_lesson_id", "absence", "Студент"], rows,
                      f"Совпало: {len(rows)}. Требуют ручной сверки: {len(requested) - len(rows)}.")


def performance(root, inputs):
    mesh, external = inputs
    columns, data = csv_table(mesh)
    external_columns, rows = csv_table(external)
    require(columns, "Студент", "Средний балл")
    require(external_columns, "Студент")
    normalize = original(root, "оценки/fill_academic_performance_table.py", "clean_name", re=re)
    averages = unique_values(data, lambda row: normalize(row["Студент"]), lambda row: row["Средний балл"])
    if "Средний балл" not in external_columns:
        external_columns.append("Средний балл")
    counts = Counter(normalize(row["Студент"]) for row in rows)
    matched = 0
    for row in rows:
        name = normalize(row["Студент"])
        if name and name in averages and counts[name] == 1:
            row["Средний балл"] = averages[name]
            matched += 1
    return csv_result("Сводная ведомость", external_columns,
                      [[row.get(column, "") for column in external_columns] for row in rows],
                      f"Совпало: {matched}. Требуют ручной сверки: {len(rows) - matched}.")


def main():
    mode, directory, *paths = sys.argv[1:]
    root = Path(directory).resolve(strict=True)
    inputs = [Path(item) for item in paths]
    action = {
        "word": word_plan,
        "pair": lambda root, files: ods_marks(root, files, False),
        "five-pairs": lambda root, files: ods_marks(root, files, True),
        "attendance": attendance,
        "performance": performance,
    }[mode]
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            response = action(root, inputs)
    except (OSError, ValueError, KeyError, ET.ParseError, zipfile.BadZipFile, csv.Error) as error:
        json.dump({"error": str(error)}, sys.stdout, ensure_ascii=True)
        return
    json.dump(response, sys.stdout, ensure_ascii=True)


if __name__ == "__main__":
    main()
