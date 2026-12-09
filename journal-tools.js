(() => {
    if (window.top !== window.self) return;

    const route = /^\/spo\/teacher\/(?:study-process\/journal|mentor\/journals)\//;
    const highlight = 'mesh-attendance-review';
    const style = document.createElement('style');
    style.textContent = '.' + highlight + '{outline:2px solid #0e7490!important;outline-offset:-2px}';
    document.head.appendChild(style);

    const tools = document.createElement('details');
    tools.id = 'mesh-journal-tools';
    tools.style.cssText = 'position:fixed;bottom:18px;left:18px;z-index:9999999;background:#1e293b;color:#fff;padding:10px;border-radius:8px;font:13px/1.4 sans-serif;display:none;max-width:280px';
    tools.innerHTML = '<summary style="cursor:pointer">Ведомость и посещаемость</summary>' +
        '<div style="display:grid;gap:7px;margin-top:8px">' +
        '<button type="button" id="mesh-export-progress">Скачать ведомость CSV</button>' +
        '<button type="button" id="mesh-import-grade-plan">Подготовить оценки из CSV</button>' +
        '<input id="mesh-grade-plan-file" type="file" accept=".csv,text/csv" hidden>' +
        '<div id="mesh-grade-plan-options" hidden><label for="mesh-grade-plan-pair">Пара из файла</label> ' +
        '<select id="mesh-grade-plan-pair"></select> <button type="button" id="mesh-grade-plan-lessons">Выбрать два урока</button></div>' +
        '<div id="mesh-attendance-tools" hidden>' +
        '<button type="button" id="mesh-export-attendance">Скачать шаблон для отметок «Н»</button> ' +
        '<button type="button" id="mesh-import-attendance">Сверить список «Н» из CSV</button>' +
        '<input id="mesh-attendance-file" type="file" accept=".csv,text/csv" hidden>' +
        '<button type="button" id="mesh-next-attendance" hidden>Показать следующую ячейку</button>' +
        '<button type="button" id="mesh-clear-attendance" hidden>Снять подсветку</button>' +
        '</div><div id="mesh-journal-tools-status" role="status"></div></div>';
    document.body.appendChild(tools);

    const status = tools.querySelector('#mesh-journal-tools-status');
    const attendance = tools.querySelector('#mesh-attendance-tools');
    const fileInput = tools.querySelector('#mesh-attendance-file');
    const nextButton = tools.querySelector('#mesh-next-attendance');
    const clearButton = tools.querySelector('#mesh-clear-attendance');
    const gradeButton = tools.querySelector('#mesh-import-grade-plan');
    const gradeFile = tools.querySelector('#mesh-grade-plan-file');
    const gradeOptions = tools.querySelector('#mesh-grade-plan-options');
    const gradePair = tools.querySelector('#mesh-grade-plan-pair');
    let gradePlans = new Map();
    let reviewKeys = new Set();
    let reviewCells = [];
    let lastCell = null;
    let journalPath = location.pathname;
    let attendanceMode = false;

    function currentRows() {
        const rows = [];
        for (const element of document.querySelectorAll(SELECTORS.tableRows)) {
            if (!element.offsetHeight) continue;
            const firstCell = element.querySelector(SELECTORS.tableCells);
            const nameLabel = firstCell?.querySelector('span[title]');
            const name = nameLabel?.textContent.trim();
            if (!name) continue;
            const entries = [];
            for (const cell of element.querySelectorAll(SELECTORS.tableCells)) {
                const mark = findMarkCell(cell);
                const item = readMarkCell(mark);
                if (item) entries.push({ ...item, cell, mark, text: mark.textContent.trim() });
            }
            if (entries.length) rows.push({
                name, entries, average: getSuggestedFromRow(element),
                studentId: entries[0].studentId, fullName: nameLabel.title.trim() || name,
            });
        }
        return rows;
    }

    function quoteCsv(value) {
        const plain = String(value ?? '');
        const safe = /^[\s\uFEFF]*[=+\-@]/.test(plain) ? "'" + plain : plain;
        return '"' + safe.replace(/"/g, '""') + '"';
    }

    function download(name, table) {
        const csv = '\uFEFF' + table.map(line => line.map(quoteCsv).join(';')).join('\r\n');
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function parseCsv(text) {
        const input = text.replace(/^\uFEFF/, '');
        const separator = input.split(/\r?\n/, 1)[0].includes(';') ? ';' : ',';
        const rows = [];
        let row = [];
        let value = '';
        let quoted = false;
        for (let index = 0; index < input.length; index++) {
            const ch = input[index];
            if (ch === '"') {
                if (quoted && input[index + 1] === '"') { value += '"'; index++; }
                else quoted = !quoted;
            } else if (!quoted && (ch === separator || ch === '\n')) {
                row.push(value.trim());
                value = '';
                if (ch === '\n') { rows.push(row); row = []; }
            } else value += ch;
        }
        if (quoted) throw new Error('Проверьте кавычки в файле CSV.');
        if (row.length || value.trim()) rows.push([...row, value.trim()]);
        return rows.filter(record => record.some(Boolean));
    }

    function reviewAttendance() {
        for (const cell of reviewCells) cell.classList.remove(highlight);
        reviewCells = [];
        const rows = currentRows();
        const matching = new Map();
        for (const { entries } of rows) {
            for (const entry of entries) {
                const key = entry.studentId + ':' + entry.lessonId;
                if (!reviewKeys.has(key)) continue;
                // If several columns refer to the same student and lesson, leave them for manual review.
                matching.set(key, matching.has(key) ? null : entry);
            }
        }
        let alreadyMarked = 0;
        for (const entry of matching.values()) {
            if (!entry) continue;
            if (/^[Нн]$/.test(entry.text)) alreadyMarked++;
            else if (!entry.text && isCellUnlocked(entry.cell, entry.mark)) {
                entry.cell.classList.add(highlight);
                reviewCells.push(entry.cell);
            }
        }
        status.textContent = 'Подсвечено пустых ячеек: ' + reviewCells.length +
            '. Уже отмечено: ' + alreadyMarked +
            '. Остальные для сверки: ' + (reviewKeys.size - reviewCells.length - alreadyMarked) + '.';
        nextButton.hidden = !reviewCells.length;
        clearButton.hidden = false;
    }

    function clearReview() {
        for (const cell of reviewCells) cell.classList.remove(highlight);
        reviewCells = [];
        reviewKeys.clear();
        lastCell = null;
        nextButton.hidden = true;
        clearButton.hidden = true;
        status.textContent = '';
    }

    function normalizeStudent(name) {
        return name.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
    }

    function canPreviewGrades() {
        if (!extSettings.autoGrader) {
            status.textContent = 'Включите «Умные оценки» в настройках speedМЭШ.';
            return false;
        }
        if (document.querySelector('[data-robot-target-grade]')) {
            status.textContent = 'Сначала отправьте или сбросьте уже выделенные оценки.';
            return false;
        }
        return !isRobotActive && !isAbsenceModeActive() && route.test(location.pathname);
    }

    function previewGradePair(plan, headers) {
        if (!canPreviewGrades()) return;
        const ids = headers.map(getHeaderLessonId);
        if (ids.length !== 2 || !ids.every(Boolean) || ids[0] === ids[1]) {
            status.textContent = 'Для плана из ODS выберите два разных столбца с занятиями.';
            return;
        }
        const matched = new Map();
        for (const row of currentRows()) {
            const key = normalizeStudent(row.fullName);
            matched.set(key, matched.has(key) ? null : row.entries);
        }
        let prepared = 0;
        for (const [name, grades] of plan) {
            const entries = matched.get(name);
            if (!entries || !grades) continue;
            for (const [index, lesson] of ids.entries()) {
                const matches = entries.filter(entry => entry.lessonId === lesson);
                if (matches.length !== 1) continue;
                const { cell, mark } = matches[0];
                const phantom = cell.querySelector('.mesh-phantom-grade');
                if (!phantom || hasCellContent(cell) || !isCellUnlocked(cell, mark)) continue;
                phantom.dataset.active = 'true';
                phantom.dataset.grade = grades[index];
                updatePhantomVisuals(phantom, cell);
                prepared++;
            }
        }
        status.textContent = 'Подготовлено оценок: ' + prepared + ' из ' + plan.size * 2 + '.' +
            (prepared ? ' Проверьте выделение перед отправкой.' : ' Сверьте ФИО и доступность ячеек.');
    }

    tools.querySelector('#mesh-export-progress').addEventListener('click', () => {
        const rows = currentRows();
        if (!rows.length) { status.textContent = 'Откройте журнал со списком студентов.'; return; }
        download('Ведомость МЭШ.csv', [
            ['ID студента', 'Студент', 'Средний балл', 'Н', 'У', 'Б'],
            ...rows.map(row => [
                row.studentId, row.name, row.average ? row.average.toFixed(2).replace('.', ',') : '',
                ...['Н', 'У', 'Б'].map(mark => row.entries.filter(entry => entry.text.toUpperCase() === mark).length),
            ]),
        ]);
        status.textContent = 'Студентов в выгрузке: ' + rows.length + '.';
    });
    tools.querySelector('#mesh-export-attendance').addEventListener('click', () => {
        const rows = currentRows();
        if (!rows.length) { status.textContent = 'Откройте журнал со списком студентов.'; return; }
        const labels = new Map(findDateColumnHeaders().map(header => [
            getHeaderLessonId(header),
            header.textContent.trim(),
        ]));
        download('Шаблон отметок Н.csv', [
            ['student_profile_id', 'schedule_lesson_id', 'absence', 'Студент', 'День месяца'],
            ...rows.flatMap(row => row.entries.map(entry => [
                entry.studentId, entry.lessonId, /^[Нн]$/.test(entry.text) ? 'Н' : '',
                row.name, labels.get(entry.lessonId),
            ])),
        ]);
        status.textContent = 'Поставьте «Н» в столбце absence и загрузите файл для сверки.';
    });
    tools.querySelector('#mesh-import-attendance').addEventListener('click', () => fileInput.click());
    gradeButton.addEventListener('click', () => { if (canPreviewGrades()) gradeFile.click(); });
    gradeFile.addEventListener('change', async () => {
        const file = gradeFile.files[0];
        gradeFile.value = '';
        if (!file) return;
        const sourceJournal = location.pathname;
        try {
            if (file.size > 4_000_000) throw new Error('Файл CSV должен быть меньше 4 МБ.');
            const [headers, ...rows] = parseCsv(await file.text());
            if (sourceJournal !== location.pathname || isAbsenceModeActive()) return;
            const indexes = ['Пара', 'Студент', 'Первый урок', 'Второй урок'].map(name => headers?.indexOf(name) ?? -1);
            if (indexes.includes(-1)) throw new Error('Загрузите CSV из сценария «Оценки из ODS».');
            const plans = new Map();
            for (const row of rows) {
                const [pair, name, first, second] = indexes.map(index => row[index]);
                if (!/^[1-5]$/.test(pair) || !name || ![first, second].every(grade => /^[2-5]$/.test(grade))) {
                    throw new Error('Проверьте номера пар, ФИО и оценки в CSV.');
                }
                if (!plans.has(pair)) plans.set(pair, new Map());
                const plan = plans.get(pair);
                const key = normalizeStudent(name);
                plan.set(key, plan.has(key) ? null : [first, second]);
            }
            if (!plans.size) throw new Error('В CSV нет оценок.');
            gradePlans = plans;
            gradePair.replaceChildren(...Array.from(plans.keys()).sort().map(pair => new Option(pair, pair)));
            gradeOptions.hidden = false;
            status.textContent = 'План загружен. Выберите пару из файла и два столбца в журнале.';
        } catch (error) {
            gradePlans.clear();
            gradeOptions.hidden = true;
            status.textContent = error.message;
        }
    });
    tools.querySelector('#mesh-grade-plan-lessons').addEventListener('click', () => {
        const plan = gradePlans.get(gradePair.value);
        if (!plan || !canPreviewGrades()) return;
        startColumnPicker(false, headers => previewGradePair(plan, headers));
    });
    fileInput.addEventListener('change', async () => {
        const file = fileInput.files[0];
        fileInput.value = '';
        if (!file) return;
        const sourceJournal = location.pathname;
        try {
            if (file.size > 4_000_000) throw new Error('Файл CSV должен быть меньше 4 МБ.');
            const [headers, ...rows] = parseCsv(await file.text());
            if (sourceJournal !== location.pathname || !isAbsenceModeActive()) return;
            const indexes = ['student_profile_id', 'schedule_lesson_id', 'absence'].map(name => headers?.indexOf(name) ?? -1);
            if (indexes.includes(-1)) throw new Error('Используйте шаблон CSV и заполните в нём столбец absence.');
            const keys = new Set();
            for (const row of rows) {
                const [student, lesson, mark] = indexes.map(index => row[index]);
                if (mark?.toUpperCase() !== 'Н') continue;
                if (!/^[1-9]\d*$/.test(student) || !/^[1-9]\d*$/.test(lesson)) {
                    throw new Error('У строки с отметкой «Н» отсутствует корректный ID студента или занятия.');
                }
                keys.add(student + ':' + lesson);
            }
            if (!keys.size) throw new Error('В столбце absence нет отметок «Н».');
            clearReview();
            reviewKeys = keys;
            reviewAttendance();
        } catch (error) {
            status.textContent = error.message;
        }
    });
    nextButton.addEventListener('click', () => {
        const previous = lastCell;
        reviewAttendance();
        if (!reviewCells.length) return;
        lastCell = reviewCells[(reviewCells.indexOf(previous) + 1) % reviewCells.length];
        lastCell.scrollIntoView({ block: 'center', inline: 'center' });
    });
    clearButton.addEventListener('click', clearReview);

    function updateTools() {
        const mode = isAbsenceModeActive();
        if (location.pathname !== journalPath || attendanceMode !== mode) {
            clearReview();
            gradePlans.clear();
            gradeOptions.hidden = true;
        }
        journalPath = location.pathname;
        attendanceMode = mode;
        tools.style.display = route.test(journalPath) && document.querySelector(SELECTORS.markCells) ? '' : 'none';
        attendance.hidden = !mode;
        gradeButton.hidden = mode;
    }
    setInterval(updateTools, 1000);
    updateTools();
})();
