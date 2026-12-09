const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

test('PDF draft selects catalogue units, keeps ambiguous rows for review and saves once', async () => {
    const dom = new JSDOM('<main></main>', { runScripts: 'outside-only' });
    const { window } = dom;
    const { document } = window;
    const main = document.querySelector('main');
    const script = readFileSync(join(__dirname, '..', 'desktop', 'ktp-draft.js'), 'utf8');
    window.HTMLElement.prototype.getClientRects = () => [{ width: 1, height: 1 }];
    const field = (label, parent = main) => {
        const input = document.createElement('input');
        input.placeholder = label;
        parent.append(input);
        return input;
    };
    const button = (label, click, parent = main, id = '') => {
        const control = document.createElement('button');
        control.textContent = label;
        if (id) control.dataset.testId = id;
        control.onclick = click;
        parent.append(control);
        return control;
    };
    const popup = () => {
        const tooltip = document.createElement('div');
        tooltip.setAttribute('role', 'tooltip');
        main.append(tooltip);
        return tooltip;
    };
    const dropdown = (label, option, parent = main, selected = () => {}) => {
        const input = field(label, parent);
        input.onclick = () => {
            const tooltip = popup();
            button(option, () => {
                tooltip.remove();
                input.value = option;
                selected();
            }, tooltip);
        };
        return input;
    };

    let saves = 0;
    let published = 0;
    let courseTitle;
    const lessons = [];
    const topic = 'Моделирующая среда';
    const exact = 'Исследование методов получения моделированных сигналов';
    const attach = lesson => {
        const tooltip = popup();
        tooltip.append('Прикрепление дидактических единиц');
        field('Поиск по тематическому каркасу', tooltip);
        const section = document.createElement('section');
        const row = document.createElement('div');
        const title = document.createElement('div');
        const span = document.createElement('span');
        span.textContent = topic;
        title.append(span);
        row.append(title);
        section.append(row);
        tooltip.append(section);
        let units;
        button('Раскрыть', () => {
            units = document.createElement('div');
            units.innerHTML = `<div><label><div data-type="checkbox"><input type="checkbox"></div></label><span>${exact}</span></div>`;
            units.querySelector('[data-type=checkbox]').onclick = () => { units.querySelector('input').checked = true; };
            section.append(units);
        }, row);
        button('Сохранить', () => {
            lesson.unit = units.querySelector('input').checked ? exact : '';
            tooltip.remove();
        }, tooltip);
        button('Отмена', () => tooltip.remove(), tooltip);
    };

    const editor = () => {
        main.replaceChildren();
        button('+ Добавить тему', () => {
            const form = document.createElement('div');
            main.append(form);
            dropdown('Выберите тему из списка или начните вводить ее название...', topic, form, () => {
                button('Добавить тему', () => {
                    form.remove();
                    const card = document.createElement('section');
                    card.dataset.rbdDraggableId = 'topic-1';
                    card.innerHTML = `<header><span>${topic}</span></header>`;
                    main.append(card);
                    button('Добавить занятие', () => {
                        const lessonForm = document.createElement('div');
                        card.append(lessonForm);
                        const textarea = document.createElement('textarea');
                        textarea.dataset.testId = 'lessonName';
                        lessonForm.append(textarea);
                        dropdown('Выберите вид занятия...', 'практическое занятие', lessonForm)
                            .dataset.testId = 'lessonSelectClassType-selectSingleWrapper';
                        button('Добавить занятие', () => {
                            const lesson = { title: textarea.value };
                            lessons.push(lesson);
                            const slot = document.createElement('section');
                            const title = document.createElement('p');
                            title.textContent = lesson.title;
                            slot.append(title);
                            button('Добавить дидактические единицы', () => attach(lesson), slot);
                            lessonForm.replaceWith(slot);
                        }, lessonForm, 'addLesson');
                    }, card, 'add');
                }, form);
            });
        }, main, 'thematicPlanAdd');
        button('Сохранить как черновик 1 курс', () => {
            saves++;
            main.append('Тематический план 1 курса сохранен как черновик');
            Object.defineProperty(document.body, 'innerText', { value: main.textContent });
        });
        button('Опубликовать 1 курс', () => published++);
    };

    button('Создать с нуля', () => {
        main.replaceChildren();
        courseTitle = field('Введите наименование тематического плана...');
        dropdown('Начните вводить наименование цикла...', 'Общеобразовательный цикл (дополнительные учебные предметы)');
        field('Например: ОУП.01');
        dropdown('Начните вводить наименование дисциплины...', 'Физика');
        dropdown('Начните вводить наименование профессии/специальности...', 'Компьютерные системы и комплексы');
        dropdown('Начните вводить квалификацию...', 'Специалист по компьютерным системам');
        dropdown('Начните вводить год поступления...', '2026 - 2027');
        dropdown('Начните вводить программу обучения...', 'На базе 9 класса');
        dropdown('Начните вводить, например, 1 курс...', 'Курс 1');
        button('Следующий шаг', editor);
    });
    try {
        await window.eval(`(${script})`)({
            name: 'Проверка импорта', code: 'ДУП.03', subject: 'Физика', specialty: 'Компьютерные системы и комплексы',
            qualification: 'Специалист по компьютерным системам', year: '2026', basis: '9', course: 1,
            lessons: [{ topic, title: exact, kind: 'ПЗ', hours: 2 }, { topic, title: 'Неизвестное занятие', kind: 'ПЗ', hours: 1 }]
        }, 'test');
        const state = window.__speedmeshKtp;
        assert.equal(state.success, true, state.message);
        assert.equal(courseTitle.value, 'Проверка импорта');
        assert.deepEqual(lessons, [{ title: `${exact} (1/2)`, unit: exact }, { title: `${exact} (2/2)`, unit: exact },
            { title: 'Неизвестное занятие' }]);
        assert.deepEqual(Array.from(state.unresolved), [`${topic} · Неизвестное занятие`]);
        assert.equal(saves, 1);
        assert.equal(published, 0);
    } finally {
        window.close();
    }
});
