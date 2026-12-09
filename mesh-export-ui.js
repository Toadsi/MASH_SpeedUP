(() => {
    const modes = {
        'ktp-pdf': ['.pdf', 'Рабочая программа PDF', 'Образовательная программа PDF',
            'Загрузите оба PDF. Проверьте дисциплину, темы и часы перед созданием черновика в МЭШ.'],
        word: ['.docx', 'Рабочая программа Word', '',
            'Использует оригинальные функции разбора таблицы и построения модулей. Результат — JSON плана для проверки.'],
        'word-native': ['.docx', 'Рабочая программа Word', '',
            'Показывает темы, занятия и учебные часы в таблице. Результат можно скачать в CSV.'],
        pair: ['.ods', 'Ведомость ODS', '',
            'Первый лист, строки 3–37. Алгоритм mesh_export подготавливает две оценки на одну пару.'],
        'five-pairs': ['.ods', 'Ведомость ODS', '',
            'Первый лист, строки 3–37. Алгоритм mesh_export распределяет студентов по пяти парам.'],
        attendance: ['.csv', 'Шаблон «Н» из журнала МЭШ', 'Внешний список отметок CSV',
            'Внешний файл должен содержать колонки Студент, schedule_lesson_id и absence. Результат загружается в «Сверить список Н из CSV» в журнале.'],
        performance: ['.csv', 'Ведомость CSV из журнала МЭШ', 'Копия ведомости для заполнения CSV',
            'Оба файла должны содержать колонку «Студент». Совпавшим строкам добавляется средний балл, результат сохраняется отдельным CSV.'],
    };
    const elements = Object.fromEntries(['mode', 'first', 'first-label', 'second', 'second-field', 'second-label',
        'hint', 'workflow', 'run', 'status', 'output', 'preview', 'save', 'draft', 'discipline', 'course', 'draft-name',
        'catalog-subject', 'specialty', 'qualification', 'year', 'basis', 'pdf-review', 'pdf-accepted', 'pdf-hours', 'create-draft']
        .map(id => [id, document.getElementById(id)]));
    const transport = window.chrome?.webview;
    const maxSize = 16 * 1024 * 1024;
    let pendingId = '';
    let result;
    let pdf;
    let lessonEdits = [];

    for (const button of document.querySelectorAll('[data-route]')) {
        button.addEventListener('click', () => transport?.postMessage({ type: 'speedmesh-open-route', route: button.dataset.route }));
    }
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') transport?.postMessage({ type: 'speedmesh-close-workspace' });
    });

    function updateMode() {
        const [extension, primary, secondary, hint] = modes[elements.mode.value];
        elements.first.accept = extension;
        elements['first-label'].textContent = primary;
        elements['second-label'].textContent = secondary;
        elements['second-field'].hidden = !secondary;
        elements.second.required = Boolean(secondary);
        elements.second.accept = extension;
        elements.hint.textContent = hint;
        elements.first.value = '';
        elements.second.value = '';
        elements.output.hidden = true;
        pdf = null;
        if (transport) elements.status.textContent = '';
    }

    function fileData(file) {
        if (!file || file.size === 0 || file.size > maxSize) throw new Error('Выберите непустой файл размером до 16 МБ.');
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(',', 2)[1]);
            reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
            reader.readAsDataURL(file);
        });
    }

    function renderTable(columns, values) {
        const table = document.createElement('table');
        const head = table.createTHead().insertRow();
        for (const column of columns) {
            const cell = document.createElement('th');
            cell.scope = 'col';
            cell.textContent = column;
            head.appendChild(cell);
        }
        const body = table.createTBody();
        const rows = values.slice(0, 200);
        for (const values of rows) {
            const row = body.insertRow();
            for (const value of values) {
                const cell = row.insertCell();
                if (value instanceof Node) cell.appendChild(value);
                else cell.textContent = value ?? '';
            }
        }
        elements.preview.replaceChildren(table);
        return rows.length;
    }

    function renderResult(data) {
        const count = renderTable(data.columns, data.rows);
        elements.status.textContent = data.summary +
            (data.rows.length > count ? ' Показано первых 200 строк. Файл содержит полный результат.' : '');
        elements.draft.hidden = true;
        elements['pdf-hours'].hidden = true;
        elements.save.hidden = false;
        elements.output.hidden = false;
        result = data;
    }

    function fillOptions(select, items) {
        select.replaceChildren(...items.map(([text, value]) => new Option(text, value)));
    }

    function renderCourse() {
        const subject = pdf.subjects[Number(elements.discipline.value)];
        const lessons = subject.lessons.filter(lesson => lesson.course === Number(elements.course.value));
        const updateHours = () => {
            const sum = lessonEdits.reduce((total, {hours}) => total + (Number(hours.value) || 0),
                lessons.slice(lessonEdits.length).reduce((total, lesson) => total + lesson.hours, 0));
            elements['pdf-hours'].textContent = `В черновике будет ${sum} акад. ч. Строка с 0 ч. пропускается.`;
        };
        const kinds = ['', 'ТЗ', 'ПЗ', 'ЛЗ', 'С', 'СР', 'К', 'ПА'];
        lessonEdits = lessons.slice(0, 200).map((lesson, index) => {
            const hours = document.createElement('input');
            Object.assign(hours, { type: 'number', min: '0', max: '350', step: '1', required: true, value: String(lesson.hours) });
            hours.setAttribute('form', 'draft');
            hours.setAttribute('aria-label', `Часы занятия ${index + 1}`);
            hours.addEventListener('input', updateHours);
            const kind = document.createElement('select');
            kind.setAttribute('aria-label', `Вид занятия ${index + 1}`);
            fillOptions(kind, kinds.map(value => [value || 'Выберите', value]));
            kind.value = lesson.kind;
            return { hours, kind };
        });
        const count = renderTable(['Семестр', 'Тема', 'Занятие', 'Вид', 'Часы'], lessons.map((lesson, index) =>
            [lesson.semester, lesson.topic, lesson.title, lessonEdits[index]?.kind, lessonEdits[index]?.hours]));
        elements.status.textContent = `Строк в таблице — ${lessons.length}.` +
            (count < lessons.length ? ` В таблице ниже первые ${count} строк.` : '') +
            (subject.warnings.length ? `\n${subject.warnings.join('\n')}` : '');
        elements['pdf-review'].hidden = subject.warnings.length === 0;
        elements['pdf-accepted'].checked = false;
        elements['pdf-accepted'].required = subject.warnings.length > 0;
        elements['create-draft'].disabled = false;
        elements['pdf-hours'].hidden = false;
        updateHours();
    }

    function selectDiscipline() {
        const subject = pdf.subjects[Number(elements.discipline.value)];
        elements['draft-name'].value = `${subject.code} ${subject.name}`;
        elements['catalog-subject'].value = subject.name;
        fillOptions(elements.course, [...new Set(subject.lessons.map(lesson => lesson.course))]
            .map(course => [`Курс ${course}`, String(course)]));
        renderCourse();
    }

    function renderPdf(data) {
        pdf = data;
        for (const field of ['specialty', 'qualification', 'year', 'basis']) elements[field].value = data.metadata[field];
        fillOptions(elements.discipline, data.subjects.map((subject, index) => [`${subject.code} ${subject.name}`, String(index)]));
        selectDiscipline();
        elements.output.hidden = elements.draft.hidden = false;
        elements.save.hidden = true;
    }

    elements.draft.addEventListener('submit', event => {
        event.preventDefault();
        if (!pdf || !transport) return;
        elements['create-draft'].disabled = true;
        transport.postMessage({ type: 'speedmesh-draft', index: Number(elements.discipline.value),
            course: Number(elements.course.value), name: elements['draft-name'].value,
            discipline: elements['catalog-subject'].value, specialty: elements.specialty.value,
            qualification: elements.qualification.value, year: elements.year.value, basis: elements.basis.value,
            edits: lessonEdits.map(({ hours, kind }, index) => ({ index, hours: Number(hours.value), kind: kind.value })) });
    });
    elements.discipline.addEventListener('change', selectDiscipline);
    elements.course.addEventListener('change', renderCourse);

    elements.mode.addEventListener('change', updateMode);
    elements.workflow.addEventListener('submit', async event => {
        event.preventDefault();
        if (!transport || pendingId) return;
        const mode = elements.mode.value;
        elements.output.hidden = true;
        elements.status.textContent = 'Обрабатываю файлы…';
        pendingId = crypto.randomUUID();
        elements.run.disabled = elements.mode.disabled = true;
        const files = [elements.first.files[0]];
        if (modes[mode][2]) files.push(elements.second.files[0]);
        try {
            transport.postMessage({ type: 'speedmesh-export', id: pendingId, mode, secondName: files[1]?.name,
                files: await Promise.all(files.map(fileData)) });
        } catch (error) {
            pendingId = '';
            elements.status.textContent = error.message;
            elements.run.disabled = elements.mode.disabled = false;
        }
    });

    transport?.addEventListener('message', event => {
        if (event.data?.type === 'speedmesh-draft-error') {
            elements['create-draft'].disabled = false;
            elements.status.textContent = event.data.error;
            return;
        }
        if (!pendingId || event.data?.id !== pendingId) return;
        pendingId = '';
        elements.run.disabled = elements.mode.disabled = false;
        const data = event.data.result;
        if (event.data.error || data?.error) {
            elements.status.textContent = event.data.error || data.error;
        } else if (Array.isArray(data?.subjects) && data.subjects.length) renderPdf(data);
        else if (Array.isArray(data?.rows) && Array.isArray(data.columns)) renderResult(data);
        else elements.status.textContent = 'Не получен результат сценария.';
    });
    elements.save.addEventListener('click', () => {
        if (!result) return;
        const json = result.fileName.endsWith('.json');
        const url = URL.createObjectURL(new Blob([json ? '' : '\uFEFF', result.artifact],
            { type: json ? 'application/json' : 'text/csv;charset=utf-8' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = result.fileName;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    const requested = new URLSearchParams(location.search).get('mode');
    if (Object.hasOwn(modes, requested)) elements.mode.value = requested;
    updateMode();
    if (!transport) {
        elements.run.disabled = true;
        elements.status.textContent = 'Откройте кабинет в приложении SpeedMesh.exe, чтобы обработать файлы.';
    }
})();
