async (plan, runId) => {
    const state = window.__speedmeshKtp = { runId, done: false, success: false, message: '', unresolved: [] };
    const normalize = value => (value || '').toLocaleLowerCase('ru').replaceAll('ё', 'е')
        .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const same = (left, right) => normalize(left).replaceAll(' ', '') === normalize(right).replaceAll(' ', '');
    const visible = element => element?.getClientRects().length && getComputedStyle(element).visibility !== 'hidden';
    const usable = element => visible(element) && !element.disabled && element.getAttribute('aria-disabled') !== 'true';
    const query = (selector, root = document) => [...root.querySelectorAll(selector)].filter(visible);
    const field = text => query('input[placeholder],textarea[placeholder]').find(item => item.placeholder === text);
    const button = (label, root = document) => query('button,[role=button]', root).find(item => usable(item) && same(item.textContent, label));
    const byId = id => query(`[data-test-id="${id}"]`)[0];
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    const wait = async (read, label, ms = 15000) => {
        const deadline = Date.now() + ms;
        do {
            const result = read();
            if (result) return result;
            await pause(100);
        } while (Date.now() < deadline);
        throw new Error(label);
    };
    const set = (element, value) => {
        element.focus();
        const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const option = label => query('[role=tooltip]').flatMap(tip => query('button,[role=option],li,span,div', tip))
        .filter(node => same(node.textContent, label)).at(-1);
    async function choose(input, value, search = value) {
        const control = await wait(input, `МЭШ не показала поле для «${value}».`);
        control.click();
        if (!option(value) && search && control instanceof HTMLInputElement && !control.readOnly) set(control, search);
        const match = await wait(() => option(value), `В справочнике МЭШ не найден вариант «${value}».`);
        match.click();
        await pause(140);
    }

    function topicCard(title) {
        return query('section[data-rbd-draggable-id^="topic-"]').find(card =>
            query('header span', card).some(span => same(span.textContent, title)));
    }

    async function openTopic(title) {
        const card = await wait(() => topicCard(title), `МЭШ не добавила тему «${title}».`);
        if (!query('[data-rbd-droppable-id^="topic-"], [data-test-id="add"]', card).length) {
            const expand = query('header button', card).at(-1);
            if (expand) expand.click();
        }
        return card;
    }

    const kinds = { 'ТЗ': 'теоретическое занятие', 'ПЗ': 'практическое занятие', 'ЛЗ': 'лабораторное занятие',
        'С': 'семинар', 'СР': 'самостоятельная работа', 'К': 'консультация (ПА)' };

    async function addLesson(topic, title, kind) {
        const card = await openTopic(topic);
        const aside = () => query('section[data-rbd-draggable-id^="aside-topic-"]').find(item =>
            query('header span', item).some(span => same(span.textContent, topic)));
        const add = await wait(() => (aside() && button('Добавить занятие', aside())) ||
            button('Добавить занятие', topicCard(topic) || card) ||
            query('[data-test-id="add"]', topicCard(topic) || card).filter(usable).at(-1),
            `В теме «${topic}» не появилась кнопка добавления занятия.`);
        add.click();
        const titleField = await wait(() => byId('lessonName'), 'МЭШ не открыла форму занятия.');
        if (kind === 'ПА') {
            const attestation = await wait(() => byId('lessonAttestationClassSwitch'), 'МЭШ не показала режим ПА.');
            (attestation.querySelector('[data-type=radio]') || attestation).click();
        } else {
            await choose(() => byId('lessonSelectClassType-selectSingleWrapper') || field('Выберите вид занятия...'), kinds[kind], '');
        }
        set(await wait(() => byId('lessonName') || titleField, 'МЭШ не показала поле названия занятия.'), title);
        const submit = await wait(() => usable(byId('addLesson')) && byId('addLesson'),
            `МЭШ не разрешила сохранить занятие «${title}».`);
        submit.click();
        await wait(() => !submit.isConnected || !visible(submit), `МЭШ не подтвердила добавление занятия «${title}».`);
    }

    function attachButton(topic, title) {
        const card = topicCard(topic);
        if (!card) return null;
        const match = query('p,span,div', card).find(node => node.childElementCount === 0 && same(node.textContent, title));
        for (let block = match?.parentElement; block && block !== card; block = block.parentElement) {
            const attach = button('Добавить дидактические единицы', block);
            if (attach) return attach;
        }
        return null;
    }

    const unitDialog = () => query('[role=tooltip]').find(item => item.textContent.includes('Прикрепление дидактических единиц') &&
        item.querySelector('input[placeholder="Поиск по тематическому каркасу"]'));
    const tokens = title => new Set(normalize(title).split(' ').filter(word => word.length > 3)
        .map(word => word.length > 6 ? word.slice(0, -2) : word));

    function matchUnits(title, units) {
        const parts = new Set([title, ...title.split(/[.;!?]+/).map(part => part.trim()).filter(part => part.length >= 7)]);
        const matches = new Set();
        for (const part of parts) {
            const exact = units.filter(unit => same(unit.name, part));
            if (exact.length === 1) { matches.add(exact[0]); continue; }
            if (exact.length > 1) continue;
            const queryTokens = tokens(part);
            if (queryTokens.size < 3) continue;
            const scored = units.map(unit => {
                const unitTokens = tokens(unit.name);
                const common = [...queryTokens].filter(word => unitTokens.has(word)).length;
                return { unit, score: common >= 3 ? 2 * common / (queryTokens.size + unitTokens.size) : 0 };
            }).sort((left, right) => right.score - left.score);
            if (scored[0]?.score >= 0.86 && scored[0].score - (scored[1]?.score ?? 0) >= 0.17) matches.add(scored[0].unit);
        }
        return [...matches];
    }

    async function attachUnits(topic, title, sourceTitle) {
        await openTopic(topic);
        const attach = await wait(() => attachButton(topic, title), `Откройте занятие «${title}».`, 2500).catch(() => null);
        if (!attach) return false;
        attach.click();
        const dialog = await wait(unitDialog, 'МЭШ не открыла справочник дидактических единиц.');
        const topicRow = await wait(() => query('span', dialog).find(span => same(span.textContent, topic))?.parentElement?.parentElement,
            `В справочнике нет раздела «${topic}».`, 3500).catch(() => null);
        if (topicRow) {
            const branch = query('button', topicRow)[0];
            const unitsInTopic = () => query('input[type=checkbox]', topicRow.parentElement);
            if (branch && !unitsInTopic().length) branch.click();
            const units = (await wait(() => {
                const candidates = unitsInTopic().flatMap(input => {
                    const label = input.closest('label');
                    const name = label && [...label.parentElement.querySelectorAll(':scope > span')]
                        .map(span => span.textContent.trim()).find(Boolean);
                    return name ? [{ input, name }] : [];
                });
                return candidates.length ? candidates : null;
            }, 'Раздел справочника пуст.', 2000).catch(() => []));
            const matches = matchUnits(sourceTitle, units);
            if (matches.length) {
                for (const { input } of matches) if (!input.checked) (input.closest('[data-type=checkbox]') || input).click();
                const save = await wait(() => button('Сохранить', dialog), 'МЭШ не разрешила сохранить выбранные единицы.');
                save.click();
                await wait(() => !unitDialog(), 'МЭШ не закрыла справочник после сохранения.');
                return true;
            }
        }
        const cancel = await wait(() => button('Отмена', dialog) || button('Закрыть', dialog) ||
            query('[data-test-id$="-footerSidePage-actionBarSecondaryButton"]', dialog)[0], 'Не удалось закрыть справочник.');
        cancel.click();
        await wait(() => !unitDialog(), 'МЭШ не закрыла справочник.');
        return false;
    }

    try {
        state.message = 'Открываю форму нового КТП…';
        (await wait(() => button('Создать с нуля'), 'МЭШ не открыла новый КТП. Проверьте вход в кабинет.')).click();
        const title = await wait(() => field('Введите наименование тематического плана...'), 'МЭШ не открыла общие сведения.');
        set(title, plan.name);
        if (!/^ДУП\./i.test(plan.code)) throw new Error(`Цикл для кода «${plan.code}» нужно выбрать вручную.`);
        await choose(() => field('Начните вводить наименование цикла...'), 'Общеобразовательный цикл (дополнительные учебные предметы)', '');
        set(await wait(() => field('Например: ОУП.01'), 'МЭШ не показала поле кода дисциплины.'), plan.code);
        await choose(() => field('Начните вводить наименование дисциплины...'), plan.subject, plan.subject.split(' ')[0]);
        await choose(() => field('Начните вводить наименование профессии/специальности...'), plan.specialty,
            plan.specialty.split(' ').slice(0, 2).join(' '));
        await choose(() => field('Начните вводить квалификацию...') || query('input[placeholder]').find(input => /квалификац/i.test(input.placeholder)),
            plan.qualification, plan.qualification.split(' ').slice(0, 2).join(' '));
        await choose(() => field('Начните вводить год поступления...'), `${plan.year} - ${Number(plan.year) + 1}`, plan.year);
        await choose(() => field('Начните вводить программу обучения...'), `На базе ${plan.basis} класса`, '');
        await choose(() => field('Начните вводить, например, 1 курс...'), `Курс ${plan.course}`, '');
        query('h1,h2,h3,h4,h5,h6').find(heading => same(heading.textContent, 'Общие сведения тематического плана'))?.click();
        (await wait(() => button('Следующий шаг'), 'МЭШ не разрешила перейти к тематическому плану.')).click();

        const hours = plan.lessons.reduce((sum, lesson) => sum + lesson.hours, 0);
        let current = 0;
        for (const lesson of plan.lessons) {
            if (!topicCard(lesson.topic)) {
                state.message = `Добавляю тему «${lesson.topic}»…`;
                const add = await wait(() => query('[data-test-id="thematicPlanAdd"], [data-test-id="thematicPlanAddEmpty"]')
                    .filter(item => usable(item) && same(item.textContent, 'Добавить тему')).at(-1), 'МЭШ не показала кнопку добавления темы.');
                add.click();
                await choose(() => field('Выберите тему из списка или начните вводить ее название...'), lesson.topic, '');
                await wait(() => button('Добавить тему'), `МЭШ не разрешила добавить тему «${lesson.topic}».`);
                const submit = query('button').filter(item => usable(item) && item.textContent.trim() === 'Добавить тему').at(-1);
                if (!submit) throw new Error('Не найдена кнопка сохранения темы.');
                submit.click();
                await wait(() => topicCard(lesson.topic), `МЭШ не подтвердила добавление темы «${lesson.topic}».`);
            }
            let missing = false;
            for (let hour = 1; hour <= lesson.hours; hour++) {
                state.message = `Занятие ${++current} из ${hours} · ${lesson.topic}`;
                const title = lesson.hours === 1 ? lesson.title : `${lesson.title} (${hour}/${lesson.hours})`;
                await addLesson(lesson.topic, title, lesson.kind);
                if (lesson.kind !== 'ПА' && !await attachUnits(lesson.topic, title, lesson.title)) missing = true;
            }
            if (missing) state.unresolved.push(`${lesson.topic} · ${lesson.title}`);
        }

        state.message = 'Сохраняю КТП как черновик…';
        const save = await wait(() => query('button').find(item => usable(item) && item.textContent.trim().startsWith('Сохранить как черновик')),
        'МЭШ не показала кнопку сохранения черновика.');
        save.click();
        await wait(() => document.body.innerText.match(/тематический план.{0,45}сохран[её]н как черновик/i),
            'МЭШ не подтвердила сохранение. Проверьте список черновиков перед повторным запуском.');
        state.success = true;
        state.message = `Черновик КТП сохранён. Добавлено занятий: ${current}.`;
    } catch (error) {
        state.message = error.message;
    } finally {
        state.done = true;
    }
}
