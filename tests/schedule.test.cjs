const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInContext } = require('node:vm');
const { JSDOM } = require('jsdom');

const source = name => readFileSync(join(__dirname, '..', name), 'utf8');
const schedulePath = '/spo/teacher/account/schedule';

function makeFixture(t, settings) {
    const dom = new JSDOM('<!doctype html><body><main id="schedule"></main></body>', {
        url: 'https://school.mos.ru' + schedulePath,
        runScripts: 'outside-only',
        pretendToBeVisual: true,
    });
    const { window } = dom;
    const { document } = window;
    const area = document.querySelector('#schedule');
    const confirmations = [];
    const localSettings = {};
    t.after(() => window.close());
    window.confirm = message => (confirmations.push(message), true);
    window.chrome = {
        storage: {
            sync: { get: (_keys, callback) => callback(settings) },
            local: {
                get: (_keys, callback) => callback(localSettings),
                set: async values => { Object.assign(localSettings, values); },
            },
            onChanged: { addListener() {} },
        }
    };
    Object.defineProperty(window.HTMLElement.prototype, 'innerText', {
        get() { return this.textContent; },
    });
    window.HTMLElement.prototype.getBoundingClientRect = function () {
        const width = this.dataset.zeroWidth === 'yes' ? 0 : 90;
        return { width, height: 20, left: 0, top: 0, right: width, bottom: 20 };
    };
    window.HTMLElement.prototype.scrollIntoView = () => {};
    document.elementFromPoint = () => null;

    area.innerHTML = '<span data-test-id="scheduleHeaderPopperDateLeftOn">28 декабря – 3 января 2027 года</span>';
    function addCard(day, id, time, group, attribute = 'data-test-id') {
        const card = document.createElement('div');
        card.setAttribute(attribute, 'scheduleDay-' + day + '-Card-' + id);
        card.innerHTML = '<span class="time">' + time + '</span><span ' + attribute +
            '="undefined-TooltipContainer">ДУП.03 Моделирование ' + group + '</span>' +
            '<span ' + attribute + '="buttonToLesson">К занятию</span>';
        area.append(card);
        return card;
    }
    const first = addCard(1, '101', '09:00 - 09:45', 'Группа A');
    const second = addCard(1, '102', '09:55 - 10:40', 'Группа A', 'data-test-component');
    const another = addCard(1, '103', '11:00 - 11:45', 'Группа B');
    const following = addCard(2, '104', '09:00 - 09:45', 'Группа A');

    function openLesson(card, configure) {
        card.lastElementChild.addEventListener('click', () => {
            const id = (card.getAttribute('data-test-id') || card.getAttribute('data-test-component')).split('-').at(-1);
            window.history.replaceState(null, '', schedulePath + '?scheduleItemId=' + id);
            const modal = document.createElement('div');
            modal.setAttribute('data-test-id', 'LIModal');
            modal.innerHTML = '<button data-test-id="LIModal-Close">Закрыть</button>';
            modal.firstElementChild.addEventListener('click', () => {
                document.getElementById('mock-calendar')?.remove();
                modal.remove();
                window.history.replaceState(null, '', schedulePath);
            });
            document.body.append(modal);
            configure(modal, id);
        });
    }

    const load = name => runInContext(source(name), dom.getInternalVMContext(), { filename: name });
    return { window, document, confirmations, localSettings, first, second, another, following, openLesson, load };
}

async function waitUntil(predicate, message) {
    for (let step = 0; step < 100; step++) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(message);
}

test('Назначение материалов выбирает день или открытую неделю с учётом пар', async t => {
    const f = makeFixture(t, { materialAssignmentMode: true });
    f.load('schedule.js');
    f.load('assignments.js');
    await waitUntil(() => f.document.querySelector('#mesh-assignment-period-select'), 'Нет выбора по датам');
    const periodSelect = f.document.querySelector('#mesh-assignment-period-select');
    const button = f.document.querySelector('#mesh-assignment-select-period');
    const status = f.document.querySelector('#mesh-assignment-selection');
    const selected = () => Array.from(f.document.querySelectorAll('.mesh-assignment-selected'));
    assert.deepEqual(Array.from(periodSelect.options, option => option.textContent), ['Вся неделя', 'Пн, 28.12', 'Вт, 29.12']);

    f.following.firstElementChild.click();
    periodSelect.value = '1';
    button.click();
    assert.deepEqual(selected(), [f.first, f.second, f.another]);
    assert.match(status.textContent, /Выбрано занятий: 2/);

    f.second.firstElementChild.click();
    assert.deepEqual(selected(), [f.another]);
    periodSelect.value = 'week';
    button.click();
    assert.deepEqual(selected(), [f.first, f.second, f.another, f.following]);
    assert.match(status.textContent, /Выбрано занятий: 3/);
    assert.deepEqual(f.confirmations, []);

    f.document.querySelector('[data-test-id="scheduleHeaderPopperDateLeftOn"]').textContent = '4 - 10 января 2027 года';
    await waitUntil(() => periodSelect.options[1].textContent === 'Пн, 04.01', 'Дата выбора не обновилась при смене недели');
    periodSelect.value = '2';
    button.click();
    assert.deepEqual(selected(), [f.following]);
});

test('Переход в журнал запоминает оба часа пары с красной книжкой', t => {
    const f = makeFixture(t, {});
    f.load('schedule.js');
    const warning = f.document.createElement('span');
    warning.setAttribute('data-test-component', 'WARNING-Book');
    f.second.append(warning);
    const journal = f.document.createElement('span');
    journal.setAttribute('data-test-id', 'buttonToMagazine');
    f.first.append(journal);
    journal.click();
    assert.deepEqual(JSON.parse(f.window.sessionStorage.getItem('speedmeshWarningGradeLessons')), [101, 102]);
});

test('Без ДЗ открывает выбранную пару, пересекает границу года и повторно не снимает отметку', async t => {
    const f = makeFixture(t, { homeworkMode: true });
    const saves = [];
    const monthClicks = [];
    let stored = false;
    f.openLesson(f.first, (modal, id) => {
        const action = f.document.createElement('button');
        action.setAttribute('data-test-id', 'LILessonInfoHomeworkOpenAbsencesCalendar');
        action.textContent = 'Без домашнего задания';
        action.addEventListener('click', () => {
            const root = f.document.createElement('div');
            root.id = 'mock-calendar';
            let december = false;
            function renderCalendar() {
                root.innerHTML = '<header><h4>' + (december ? 'Декабрь 2026 г.' : 'Январь 2027 г.') + '</h4>' +
                    '<svg data-test-id="LIHomeworkCalendarAbsences-PrevMonth"></svg>' +
                    '<svg data-test-id="LIHomeworkCalendarAbsences-NextMonth"></svg></header>' +
                    '<span data-test-id="AvailableDate">' + (december ? '28' : '3') + '</span>' +
                    '<button data-test-id="LIHomeworkAbsencesSave" disabled>Сохранить</button>';
                const previous = root.querySelector('[data-test-id$="PrevMonth"]');
                assert.equal(previous.click, undefined);
                previous.addEventListener('click', () => {
                    monthClicks.push('previous');
                    december = true;
                    renderCalendar();
                });
                const day = root.querySelector('[data-test-id="AvailableDate"]');
                const save = root.querySelector('button');
                day.classList.toggle('EFiSTtwmsyYDPS3n', december && stored);
                day.addEventListener('click', () => {
                    day.classList.toggle('EFiSTtwmsyYDPS3n');
                    save.disabled = false;
                });
                save.addEventListener('click', () => {
                    saves.push([id, day.textContent]);
                    stored = day.classList.contains('EFiSTtwmsyYDPS3n');
                    root.remove();
                });
            }
            renderCalendar();
            // The calendar can be attached outside the lesson dialog.
            f.document.body.append(root);
        });
        modal.append(action);
    });
    f.load('schedule.js');
    f.load('homework.js');
    const status = f.document.querySelector('#mesh-homework-status');
    const apply = f.document.querySelector('#mesh-homework-apply');
    f.second.firstElementChild.click();
    assert.equal(f.document.querySelectorAll('.mesh-homework-selected').length, 2);
    assert.ok(!f.another.classList.contains('mesh-homework-selected'));
    assert.ok(!f.following.classList.contains('mesh-homework-selected'));
    apply.click();
    await waitUntil(() => status.textContent.includes('отметка сохранена') && !f.window.location.search, 'Ожидалось подтверждение отметки');
    assert.match(f.confirmations[0], /28\.12\.2026/);
    assert.deepEqual(saves, [['101', '28']]);
    assert.equal(monthClicks.length, 2);

    f.first.firstElementChild.click();
    apply.click();
    await waitUntil(() => status.textContent.includes('отметка уже стоит') && !f.window.location.search, 'Ожидался пропуск уже отмеченной даты');
    assert.deepEqual(saves, [['101', '28']]);
});

async function verifyHomeworkFolderAndDate(t, due) {
    const f = makeFixture(t, { homeworkAssignmentMode: true, homeworkMode: false });
    const denyLibrary = due === 'library-denied';
    const collapsed = due === 'partner-and-collapsed-filters';
    const compact = due === 'compact-filters';
    const requiresConfirmation = due === 'issue-confirmation';
    const warning = f.document.createElement('button');
    warning.setAttribute('data-test-component', 'WARNING-Home');
    f.second.insertBefore(warning, f.second.lastElementChild);
    const issued = [];
    const confirmations = [];
    const steps = [];
    let dateClicks = 0;
    function configureHomework(modal, id) {
        const create = f.document.createElement('button');
        create.setAttribute('data-test-id', 'LIHomeworkCreateHomework');
        create.textContent = 'Создать домашнее задание';
        create.addEventListener('click', () => {
            const picker = f.document.createElement('div');
            picker.setAttribute('data-test-id', 'materialPickerModal');
            picker.innerHTML = '<div class="header_test"><h3>Прикрепление материалов</h3><button class="iconButton_test"></button></div>' +
                '<nav><button>Избранное</button></nav><article></article>' +
                '<footer><span>Материалы не выбраны</span><button data-test-id="Footer.homework_creation">Открыть описание</button></footer>';
            picker.querySelector('.iconButton_test').addEventListener('click', () => picker.remove());
            const article = picker.querySelector('article');
            const chosen = new Set();
            const favorite = picker.querySelector('nav button');
            const search = f.document.createElement('input');
            if (compact) picker.querySelector('footer button').textContent = 'Прикрепить к ДЗ';
            if (collapsed) {
                const partners = f.document.createElement('ul');
                partners.className = 'partnersList_test';
                partners.innerHTML = '<li>Библиотека МЭШ</li><li class="active_test">УБ ЦОК</li>';
                favorite.style.display = 'none';
                favorite.dataset.id = 'favorite';
                partners.firstElementChild.addEventListener('click', () => {
                    steps.push('main library');
                    favorite.style.display = '';
                });
                picker.prepend(partners);
                search.placeholder = 'Поиск по материалам библиотеки...';
                search.value = 'Посторонний запрос';
                search.addEventListener('input', () => {
                    assert.equal(search.value, '');
                    steps.push('search cleared');
                });
                picker.prepend(search);
            }
            favorite.addEventListener('click', () => {
                if (denyLibrary) {
                    setTimeout(() => f.document.dispatchEvent(new f.window.Event('speedmesh-library-auth-required')), 10);
                    return;
                }
                article.innerHTML = '<h3>Папки1</h3><ul><li>ДУП.03</li></ul>';
                article.querySelector('li').addEventListener('click', () => {
                    article.innerHTML = '<h3>ДУП.03</h3><h3>Материалы</h3><h2>Не нашлось подходящих материалов</h2>';
                    addClear('folder', () => {
                        article.querySelector('h2').remove();
                        for (const [index, attribute] of ['data-test-component', 'data-test-id'].entries()) {
                            const card = f.document.createElement('div');
                            card.className = 'materialCard_example';
                            card.innerHTML = '<div class="name_label">Материал</div>' +
                                '<div ' + attribute + '="MaterialGoalsSelect.execute">К выполнению</div>';
                            card.lastElementChild.addEventListener('click', () => {
                                chosen.add(index);
                                card.lastElementChild.classList.add('isOn_current');
                                picker.querySelector('footer span').textContent = 'Выбрано материалов: ' + chosen.size;
                            });
                            article.append(card);
                        }
                    });
                });
                addClear('favorites', () => {});
            });
            function addClear(location, afterClear) {
                const button = f.document.createElement('button');
                button.textContent = 'Очистить фильтры';
                if (collapsed) {
                    picker.querySelector('aside')?.remove();
                    const sidebar = f.document.createElement('aside');
                    sidebar.className = 'sidebar_test hidden_test';
                    sidebar.innerHTML = '<button data-test-component="Sidebar.toggle"></button>';
                    const filtersTab = f.document.createElement('button');
                    filtersTab.dataset.id = 'filters';
                    filtersTab.textContent = 'Фильтры2';
                    sidebar.firstElementChild.addEventListener('click', () => {
                        if (sidebar.classList.toggle('hidden_test')) {
                            filtersTab.remove();
                            button.remove();
                            return;
                        }
                        sidebar.append(filtersTab);
                    });
                    filtersTab.addEventListener('click', () => sidebar.append(button));
                    button.addEventListener('click', () => { filtersTab.textContent = 'Фильтры0'; });
                    picker.append(sidebar);
                } else if (compact) {
                    picker.querySelector('.filtersPanel_test')?.remove();
                    const bar = f.document.createElement('div');
                    bar.className = 'filtersPanel_test';
                    bar.innerHTML = '<nav><button>2</button></nav>';
                    picker.append(bar);
                    bar.querySelector('button').addEventListener('click', () => {
                        const modal = f.document.createElement('div');
                        modal.className = 'filtersPanelModal_test';
                        const close = f.document.createElement('button');
                        close.textContent = 'Закрыть';
                        close.addEventListener('click', () => modal.remove());
                        button.addEventListener('click', () => { bar.querySelector('button').textContent = ''; }, { once: true });
                        modal.append(button, close);
                        picker.append(modal);
                    });
                } else {
                    article.append(button);
                }
                button.addEventListener('click', () => {
                    steps.push(location);
                    button.remove();
                    afterClear();
                });
            }
            picker.querySelector('footer button').addEventListener('click', () => {
                assert.equal(chosen.size, denyLibrary ? 0 : 2);
                const editor = f.document.createElement('div');
                editor.setAttribute('data-test-id', 'HTManagerSidePage');
                editor.setAttribute('role', 'tooltip');
                editor.dataset.zeroWidth = 'yes';
                editor.innerHTML = '<section><textarea placeholder="Введите значение..."></textarea>' +
                    (collapsed ? '<textarea placeholder="Дополнительное поле"></textarea>' : '') +
                    '<input data-test-id="calendarInput" value="03.01.2027">' +
                    '<button data-test-id="HTManagerFooterClose">Назад</button>' +
                    '<button data-test-id="HTManagerFooterSave" disabled>' + (collapsed ? 'Прикрепить ДЗ' : 'Выдать задание') + '</button></section>';
                const field = editor.querySelector('textarea');
                const date = editor.querySelector('input');
                const back = editor.querySelector('[data-test-id="HTManagerFooterClose"]');
                const submit = editor.querySelector('[data-test-id="HTManagerFooterSave"]');
                field.addEventListener('input', () => { submit.disabled = !field.value; });
                let calendar;
                date.addEventListener('click', () => {
                    calendar = f.document.createElement('div');
                    calendar.setAttribute('data-test-id', 'undefined-calendarPopup');
                    calendar.innerHTML = '<header><h4>Январь 2027 г.</h4></header>' +
                        '<svg data-test-id="calendar-undefined-calendarPopup-arrowLeft"></svg>';
                    calendar.querySelector('svg').addEventListener('click', () => {
                        calendar.querySelector('h4').textContent = 'Декабрь 2026 г.';
                        const day = f.document.createElement('span');
                        day.setAttribute('data-test-id', 'calendar-undefined-calendarPopup-day-28');
                        day.textContent = '28';
                        if (due === 'blocked') day.style.pointerEvents = 'none';
                        day.addEventListener('click', () => {
                            dateClicks++;
                            date.value = '28.12.2026';
                        });
                        calendar.append(day);
                    });
                    f.document.body.append(calendar);
                });
                field.addEventListener('mousedown', () => calendar?.remove());
                back.addEventListener('click', () => {
                    calendar?.remove();
                    editor.remove();
                });
                function issue() {
                    issued.push({ id, description: field.value, chosen: Array.from(chosen), date: date.value });
                    editor.remove();
                    picker.remove();
                }
                submit.addEventListener('click', () => {
                    if (!requiresConfirmation) return issue();
                    assert.deepEqual(issued.map(task => task.id), id === '102' ? [] : ['102']);
                    assert.equal(f.document.querySelector('#mesh-assignment-panel').style.display, 'none');
                    editor.setAttribute('aria-hidden', 'true');
                    f.window.setTimeout(() => {
                        const dialog = f.document.createElement('div');
                        dialog.innerHTML = '<h3>Выдача домашнего задания студентам</h3><button>Отмена</button>' +
                            '<button data-test-component="HTManagerFooterAlertConfirmAddingHomeTask-confirm" disabled>Выдать домашнее задание</button>';
                        const confirm = dialog.lastElementChild;
                        confirm.addEventListener('click', () => {
                            confirmations.push(id);
                            dialog.remove();
                            issue();
                        });
                        f.document.body.append(dialog);
                        f.window.setTimeout(() => { confirm.disabled = false; }, 180);
                    }, 150);
                });
                f.document.body.append(editor);
            });
            f.document.body.append(picker);
        });
        modal.append(create);
    }
    f.openLesson(f.second, configureHomework);
    if (requiresConfirmation) f.openLesson(f.another, configureHomework);
    for (const name of ['schedule.js', 'homework.js', 'assignments.js']) f.load(name);
    await waitUntil(() => f.document.querySelector('#mesh-assignment-panel'), 'Панель ДЗ не появилась');
    assert.equal(f.document.querySelector('#mesh-assignment-period').hidden, true);
    const selectWarnings = f.document.querySelector('#mesh-assignment-warnings');
    assert.equal(selectWarnings.hidden, false);
    selectWarnings.click();
    assert.equal(f.document.querySelectorAll('.mesh-assignment-selected').length, 2);
    if (requiresConfirmation) f.another.firstElementChild.click();
    const submit = f.document.querySelector('#mesh-assignment-homework');
    const description = f.document.querySelector('#mesh-assignment-description');
    const readiness = f.document.querySelector('#mesh-assignment-readiness');
    assert.equal(submit.disabled, true);
    assert.equal(description.parentElement.hidden, false);
    assert.match(readiness.textContent, /Введите описание задания/);
    description.value = '  ';
    description.dispatchEvent(new f.window.Event('input', { bubbles: true }));
    assert.equal(submit.disabled, true);
    description.value = ' Прочитайте материал. ';
    description.dispatchEvent(new f.window.Event('input', { bubbles: true }));
    assert.equal(submit.disabled, false);
    assert.equal(readiness.hidden, true);
    if (due === 'available' || due === 'blocked') f.document.querySelector('#mesh-assignment-due').value = 'lesson';
    submit.click();
    const status = f.document.querySelector('#mesh-assignment-status');
    if (denyLibrary) {
        await waitUntil(() => status.textContent.includes('Пакет остановлен'), 'ДЗ с материалами должно остановиться при 401');
        assert.deepEqual(issued, []);
        assert.match(status.textContent, /Библиотека МЭШ отклонила вход \(401\)/);
        assert.equal(f.document.querySelectorAll('.mesh-assignment-selected').length, 2);
        const textOnly = f.document.querySelector('#mesh-assignment-text-only');
        assert.equal(textOnly.hidden, false);
        assert.equal(textOnly.disabled, false);
        textOnly.click();
    }
    await waitUntil(() => /Пакет обработан|Пакет завершён/.test(status.textContent), 'Пакет ДЗ не завершился');
    const expectedSteps = collapsed ? ['main library', 'search cleared', 'favorites', 'folder'] : ['favorites', 'folder'];
    if (requiresConfirmation) expectedSteps.push('favorites', 'folder');
    assert.deepEqual(steps, denyLibrary ? [] : expectedSteps);
    if (due === 'blocked') {
        assert.deepEqual(issued, []);
        assert.match(status.textContent, /МЭШ не позволяет выбрать 28\.12\.2026/);
    } else {
        const expected = due === 'available' ? '28.12.2026' : '03.01.2027';
        const lessonIds = requiresConfirmation ? ['102', '103'] : ['102'];
        assert.deepEqual(issued, lessonIds.map(id => ({ id, description: 'Прочитайте материал.', chosen: denyLibrary ? [] : [0, 1], date: expected })));
        assert.deepEqual(confirmations, requiresConfirmation ? lessonIds : []);
        assert.ok(status.textContent.includes('проверка ' + expected));
    }
    assert.equal(dateClicks, due === 'available' ? 1 : 0);
    assert.deepEqual(f.confirmations, [], 'Выдача ДЗ запускается без дополнительного подтверждения пользователя');
    assert.equal(f.localSettings.assignmentDescription, 'Прочитайте материал.');
    assert.equal(f.window.location.search, '');
    assert.equal(f.document.querySelectorAll('.mesh-assignment-selected').length, due === 'blocked' ? 2 : 0);
}

for (const [due, label] of [
    ['default', 'дата МЭШ'],
    ['available', 'доступная дата занятия'],
    ['blocked', 'недоступная дата занятия'],
]) {
    test('ДЗ из списка папок без заголовка «Избранное» — ' + label, t => verifyHomeworkFolderAndDate(t, due));
}

test('Отказ библиотеки сохраняет выбранную пару и предлагает отдельное ДЗ без материалов', t =>
    verifyHomeworkFolderAndDate(t, 'library-denied'));

test('Автоматическое ДЗ возвращается из каталога партнёра, сбрасывает свёрнутые фильтры и заполняет описание', t =>
    verifyHomeworkFolderAndDate(t, 'partner-and-collapsed-filters'));

test('Автоматическое ДЗ сбрасывает фильтры в компактном окне и открывает редактор через «Прикрепить к ДЗ»', t =>
    verifyHomeworkFolderAndDate(t, 'compact-filters'));

test('Автоматическое ДЗ сразу запускает выдачу и само подтверждает её для каждой пары', t =>
    verifyHomeworkFolderAndDate(t, 'issue-confirmation'));
