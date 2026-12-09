(function() {
    if (window.top !== window.self) return;
    if (window.__MESH_HOMEWORK_SELECTOR__) return;
    window.__MESH_HOMEWORK_SELECTOR__ = true;

    const { test, cardSelector, lessonButton, lessonModal, lessonClose, cardId, itemId, currentId,
        onSchedule, monthIndex, pairCards, lessonDate, canClick, click, closed, disciplineCode, homeworkWarning } = meshSchedule;
    const noHomeworkSelector = test('LILessonInfoHomeworkOpenAbsencesCalendar');
    const calendarSaveSelector = test('LIHomeworkAbsencesSave');
    const selectedPairs = new Map();
    let featureEnabled = false;
    let isProcessing = false;

    const style = document.createElement('style');
    style.textContent = `
        .mesh-homework-selectable { cursor: pointer !important; }
        .mesh-homework-selected { outline: 2px solid #10b981 !important; outline-offset: -2px; box-shadow: 0 0 14px 3px rgba(16, 185, 129, .65) !important; }
        #mesh-homework-panel button { border: 0; border-radius: 5px; padding: 8px; font-weight: 600; cursor: pointer; }
        #mesh-homework-panel button:disabled { opacity: .5; cursor: default; }
    `;
    document.head.appendChild(style);

    const panel = document.createElement('section');
    panel.id = 'mesh-homework-panel';
    panel.style.cssText = 'position:fixed; top:90px; right:20px; width:230px; max-width:calc(100vw - 32px); padding:10px; box-sizing:border-box; display:none; flex-direction:column; gap:7px; background:#1e293b; color:#f8fafc; border:1px solid #334155; border-left:3px solid #10b981; border-radius:8px; box-shadow:0 8px 24px rgba(15,23,42,.35); z-index:9999999; font:13px Inter, sans-serif;';
    panel.innerHTML = `
        <div style="font-size:14px;font-weight:bold;color:#f1f5f9">Без домашнего задания</div>
        <div id="mesh-homework-count">Выбрано: 0</div>
        <div style="display:flex;gap:6px">
            <button id="mesh-homework-clear" type="button" style="flex:1;background:#334155;color:#e2e8f0">Сбросить</button>
            <button id="mesh-homework-apply" type="button" style="flex:2;background:#10b981;color:white" disabled>Применить</button>
        </div>
        <button id="mesh-homework-warnings" type="button" style="background:#334155;color:#e2e8f0" hidden>Выбрать красные домики</button>
        <div id="mesh-homework-status" role="status" style="max-height:80px;overflow:auto;color:#d5dbdb;font-size:11px;line-height:1.4"></div>
    `;
    document.body.appendChild(panel);


    function waitFor(check, timeout = 8000) {
        const deadline = Date.now() + timeout;
        return new Promise(resolve => {
            function poll() {
                const value = check();
                if (value || Date.now() >= deadline) resolve(value || null);
                else setTimeout(poll, 100);
            }
            poll();
        });
    }

    function findLessonModal() {
        return Array.from(document.querySelectorAll(lessonModal)).find(element => !closed(element));
    }

    function calendarRoot(modal) {
        if (closed(modal)) return null;
        const save = document.querySelector(calendarSaveSelector);
        const arrow = document.querySelector(test('LIHomeworkCalendarAbsences-NextMonth'));
        if (!save || !arrow) return null;
        let root = arrow.parentElement;
        while (root && root !== modal && !root.contains(save)) root = root.parentElement;
        return root && root !== modal && !closed(root) ? root : null;
    }

    function calendarMonth(root) {
        const heading = root.querySelector('header h4, h4')?.textContent || '';
        const match = heading.match(/([а-яё]+)\s+(\d{4})/i);
        if (!match) return null;
        const month = monthIndex(match[1]);
        return month < 0 ? null : { month, year: Number(match[2]) };
    }

    function calendarDay(root, target) {
        const matches = Array.from(root.querySelectorAll(test('AvailableDate'))).filter(element =>
            Number(element.textContent.trim()) === target.day && canClick(element)
        );
        return matches.length === 1 ? matches[0] : null;
    }

    function isMarked(day) {
        // В текущем календаре МЭШ выбранная дата получает этот класс без ARIA-состояния.
        return Boolean(day && (day.getAttribute('aria-selected') === 'true' ||
            day.getAttribute('aria-pressed') === 'true' || day.classList.contains('EFiSTtwmsyYDPS3n')));
    }

    async function navigateCalendar(modal, target) {
        for (let step = 0; step < 24; step++) {
            const root = calendarRoot(modal);
            const current = root && calendarMonth(root);
            if (!current) throw new Error('Не удалось определить месяц календаря');
            const delta = (target.year - current.year) * 12 + target.month - current.month;
            if (!delta) return root;
            const direction = delta > 0 ? 'Next' : 'Prev';
            const arrow = root.querySelector(test('LIHomeworkCalendarAbsences-' + direction + 'Month'));
            if (!canClick(arrow)) throw new Error('Нужный месяц недоступен');
            click(arrow);
            const changed = await waitFor(() => {
                const nextRoot = calendarRoot(modal);
                const next = nextRoot && calendarMonth(nextRoot);
                return next && (next.year !== current.year || next.month !== current.month);
            }, 1800);
            if (!changed) throw new Error('Календарь не перешёл на нужный месяц');
        }
        throw new Error('Не удалось перейти к месяцу занятия');
    }

    async function setNoHomeworkDate(modal, calendarButton, target, id) {
        click(calendarButton);
        if (!await waitFor(() => calendarRoot(modal), 5000)) throw new Error('Календарь дат не открылся');
        let root = await navigateCalendar(modal, target);
        const initialSave = root.querySelector(calendarSaveSelector);
        if (!initialSave?.disabled) throw new Error('В календаре уже есть несохранённые изменения');

        const day = calendarDay(root, target);
        if (!day) throw new Error('Дата занятия недоступна для выбора');
        if (isMarked(day)) return 'отметка уже стоит';
        click(day);
        const save = await waitFor(() => {
            const button = calendarRoot(modal)?.querySelector(calendarSaveSelector);
            return canClick(button) ? button : null;
        }, 4000);
        if (!save) throw new Error('МЭШ не разрешила сохранить выбранную дату');
        if (currentId() !== id) throw new Error('Открыто другое занятие');
        click(save);

        const completed = await waitFor(() => {
            const currentRoot = calendarRoot(modal);
            if (!currentRoot) return 'closed';
            const button = currentRoot.querySelector(calendarSaveSelector);
            return button?.disabled && button.getAttribute('loadable') !== 'true' &&
                isMarked(calendarDay(currentRoot, target)) ? 'saved' : null;
        }, 10000);
        if (completed === 'saved') return 'отметка сохранена';
        try {
            if (completed === 'closed' && currentId() === id) {
                const reopen = modal.querySelector(noHomeworkSelector);
                if (canClick(reopen)) {
                    click(reopen);
                    if (await waitFor(() => calendarRoot(modal), 3000)) {
                        root = await navigateCalendar(modal, target);
                        if (isMarked(calendarDay(root, target))) return 'отметка сохранена';
                    }
                }
            }
        } catch (error) {
            console.warn('Не удалось перепроверить отметку «Без ДЗ»', error);
        }
        const error = new Error('МЭШ не подтвердила сохранение. Проверьте эту дату в карточке занятия.');
        error.uncertain = true;
        throw error;
    }

    function render() {
        const cards = onSchedule() ? Array.from(document.querySelectorAll(cardSelector)) : [];
        panel.style.display = featureEnabled && cards.length ? 'flex' : 'none';
        const chosen = new Set(Array.from(selectedPairs.values()).flatMap(pair => pair.ids));
        cards.forEach(card => {
            card.classList.toggle('mesh-homework-selectable', featureEnabled);
            card.classList.toggle('mesh-homework-selected', featureEnabled && chosen.has(cardId(card)));
        });
        panel.querySelector('#mesh-homework-count').textContent = 'Выбрано пар: ' + selectedPairs.size;
        panel.querySelector('#mesh-homework-apply').disabled = isProcessing || !featureEnabled ||
            !selectedPairs.size || Boolean(currentId());
        panel.querySelector('#mesh-homework-clear').disabled = isProcessing || !selectedPairs.size;
        const warningButton = panel.querySelector('#mesh-homework-warnings');
        warningButton.hidden = !cards.some(card => card.querySelector(homeworkWarning));
        warningButton.disabled = isProcessing || Boolean(currentId());
    }

    function rememberPair(cards) {
        const first = cards[0];
        selectedPairs.set(cardId(first), { ids: cards.map(cardId), date: lessonDate(first), code: disciplineCode(first) });
    }

    document.addEventListener('click', event => {
        if (!featureEnabled || isProcessing || !onSchedule() || currentId()) return;
        const target = event.target instanceof Element ? event.target : event.target.parentElement;
        const card = target?.closest(cardSelector);
        if (!card || target.closest('button, a, ' + lessonButton + ', ' + test('buttonToMagazine'))) return;
        event.preventDefault();
        event.stopPropagation();
        const cards = pairCards(card);
        const key = cardId(cards[0]);
        if (selectedPairs.has(key)) selectedPairs.delete(key);
        else rememberPair(cards);
        render();
    }, true);

    async function processLesson(card, target) {
        const id = itemId(card);
        const link = card.querySelector(lessonButton);
        if (!id || !canClick(link)) throw new Error('Кнопка «К занятию» недоступна');
        click(link);
        const modal = await waitFor(() => currentId() === id && findLessonModal());
        if (!modal) throw new Error('МЭШ не открыла выбранное занятие');
        const action = await waitFor(() => {
            const button = modal.querySelector(noHomeworkSelector);
            return canClick(button) ? button : null;
        }, 4000);
        if (!action) throw new Error('Отметка «Без ДЗ» недоступна для этого занятия');
        return setNoHomeworkDate(modal, action, target, id);
    }

    function formatDate(date) {
        return [String(date.day).padStart(2, '0'), String(date.month + 1).padStart(2, '0'), date.year].join('.');
    }

    async function applyToSelectedLessons() {
        if (isProcessing || !featureEnabled || !selectedPairs.size || currentId()) return;
        const selected = Array.from(selectedPairs.entries());
        const status = panel.querySelector('#mesh-homework-status');
        if (selected.some(([, pair]) => !pair.date)) {
            status.textContent = 'Не удалось определить дату выбранного занятия. Выберите карточки заново.';
            return;
        }
        const summary = selected.map(([, pair]) => formatDate(pair.date) + ' ' + pair.code).join('\n');
        if (!window.confirm('Отметить «Без домашнего задания» для выбранных занятий?\n\n' + summary)) return;

        isProcessing = true;
        const results = [];
        render();
        try {
            for (const [key, pair] of selected) {
                status.textContent = 'Обрабатываю ' + formatDate(pair.date) + ' ' + pair.code + '…';
                let uncertain = false;
                try {
                    const card = Array.from(document.querySelectorAll(cardSelector)).find(element => cardId(element) === key);
                    const date = card && lessonDate(card);
                    if (!card || !date || formatDate(date) !== formatDate(pair.date)) throw new Error('Карточка занятия больше не отображается');
                    const message = await processLesson(card, pair.date);
                    selectedPairs.delete(key);
                    results.push('✓ ' + formatDate(pair.date) + ' ' + pair.code + ' — ' + message);
                } catch (error) {
                    uncertain = error.uncertain;
                    results.push('✗ ' + formatDate(pair.date) + ' ' + pair.code + ' — ' + error.message);
                }

                const modal = findLessonModal();
                const close = modal?.querySelector(lessonClose);
                if (canClick(close)) click(close);
                if (!await waitFor(() => !currentId() && !findLessonModal(), 4000)) {
                    results.push('МЭШ не вернулась к расписанию. Пакет остановлен.');
                    break;
                }
                if (uncertain) {
                    results.push('Пакет остановлен до проверки результата.');
                    break;
                }
            }
        } finally {
            isProcessing = false;
            render();
            status.textContent = results.join('\n');
        }
    }

    panel.querySelector('#mesh-homework-clear').addEventListener('click', () => {
        selectedPairs.clear();
        panel.querySelector('#mesh-homework-status').textContent = '';
        render();
    });
    panel.querySelector('#mesh-homework-warnings').addEventListener('click', () => {
        if (isProcessing || !featureEnabled || currentId()) return;
        for (const card of document.querySelectorAll(cardSelector)) {
            if (card.querySelector(homeworkWarning)) rememberPair(pairCards(card));
        }
        render();
    });
    panel.querySelector('#mesh-homework-apply').addEventListener('click', applyToSelectedLessons);
    panel.querySelector('#mesh-homework-status').style.whiteSpace = 'pre-wrap';

    const observer = new MutationObserver(mutations => {
        if (mutations.some(mutation => !mutation.target.closest?.('#mesh-homework-panel, #mesh-assignment-panel'))) render();
    });
    observer.observe(document.body, { childList: true, subtree: true });

    function updateFeatureState(enabled) {
        featureEnabled = enabled;
        if (!enabled && !isProcessing) selectedPairs.clear();
        render();
    }
    chrome.storage.sync.get(['homeworkMode'], data => updateFeatureState(data.homeworkMode === true));
    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === 'sync' && changes.homeworkMode) updateFeatureState(changes.homeworkMode.newValue === true);
    });
})();
