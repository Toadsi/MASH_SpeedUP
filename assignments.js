(function() {
    if (window.top !== window.self || window.__MESH_ASSIGNMENTS__) return;
    window.__MESH_ASSIGNMENTS__ = true;

    const { test, cardSelector, lessonButton, lessonModal, lessonClose, cardId, itemId: getScheduleItemId,
        currentId, onSchedule, canClick, click, dayIndex, lessonDate, monthIndex, homeworkWarning,
        closed: isClosed, disciplineCode: getDisciplineCode, pairCards: getPairCards } = meshSchedule;
    const pickerSelector = test('materialPickerModal');
    const editorSelector = test('HTManagerSidePage') + '[role="tooltip"]';
    const issueConfirmationSelector = test('HTManagerFooterAlertConfirmAddingHomeTask-confirm');
    const selectedClass = 'mesh-assignment-selected';
    const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
    let materialAssignmentEnabled = false;
    let homeworkAssignmentEnabled = false;
    let homeworkModeEnabled = false;
    let isProcessing = false;
    let libraryDenied = false;
    let libraryLoadFailed = false;
    const selectedCardIds = new Set();
    let assignmentDescription = '';

    const style = document.createElement('style');
    style.textContent = `
        .${selectedClass} { outline: 2px solid #06b6d4 !important; outline-offset: -2px; box-shadow: 0 0 14px 3px rgba(6, 182, 212, .55) !important; }
        #mesh-assignment-panel button { border: 0; border-radius: 5px; padding: 8px; font-weight: 600; cursor: pointer; }
        #mesh-assignment-panel button:disabled { opacity: .5; cursor: default; }
        body:has(${issueConfirmationSelector}) #mesh-assignment-panel { visibility: hidden; }
    `;
    document.head.appendChild(style);

    const panel = document.createElement('section');
    panel.id = 'mesh-assignment-panel';
    panel.style.cssText = 'position:fixed;bottom:20px;right:20px;width:255px;max-width:calc(100vw - 32px);max-height:calc(100vh - 40px);overflow:auto;padding:10px;box-sizing:border-box;display:none;flex-direction:column;gap:7px;background:#1e293b;color:#f8fafc;border:1px solid #334155;border-left:3px solid #06b6d4;border-radius:8px;box-shadow:0 8px 24px rgba(15,23,42,.35);z-index:9999999;font:13px Inter,sans-serif;';
    panel.innerHTML = `
        <div id="mesh-assignment-title" style="font-size:14px;font-weight:bold;color:#f1f5f9">Назначение материалов и ДЗ</div>
        <div id="mesh-assignment-selection">Нажмите на урок, чтобы выбрать его</div>
        <div id="mesh-assignment-period" hidden>
            <label for="mesh-assignment-period-select">Выбор по датам</label>
            <div style="display:flex;align-items:center;gap:6px;margin-top:4px">
                <select id="mesh-assignment-period-select" style="flex:1;min-width:0;font:inherit"></select>
                <button id="mesh-assignment-select-period" type="button" style="background:#334155;color:#e2e8f0">Выбрать</button>
            </div>
        </div>
        <div id="mesh-assignment-description-group" hidden>
            <label for="mesh-assignment-description">Описание задания</label>
            <textarea id="mesh-assignment-description" rows="3" maxlength="2000" required
                style="display:block;margin-top:4px;width:100%;box-sizing:border-box;resize:vertical;background:#0f172a;color:#f8fafc;border:1px solid #64748b;border-radius:5px;padding:7px;font:inherit"></textarea>
            <label for="mesh-assignment-due" style="display:block;margin-top:7px">Дата проверки</label>
            <select id="mesh-assignment-due" style="width:100%;margin-top:4px;font:inherit">
                <option value="default">Предложенная МЭШ</option>
                <option value="lesson">Дата выбранного занятия</option>
            </select>
        </div>
        <div style="display:flex;gap:6px">
            <button id="mesh-assignment-materials" type="button" style="flex:1;background:#0891b2;color:white" disabled>Назначить материалы</button>
            <button id="mesh-assignment-homework" type="button" aria-describedby="mesh-assignment-readiness" style="flex:1;background:#06b6d4;color:#082f49" disabled>Создать ДЗ с материалом</button>
        </div>
        <div id="mesh-assignment-readiness" style="color:#e2e8f0;font-size:12px" hidden></div>
        <button id="mesh-assignment-text-only" type="button" style="background:#334155;color:#e2e8f0" hidden>Создать ДЗ без материалов</button>
        <button id="mesh-assignment-warnings" type="button" style="background:#334155;color:#e2e8f0" hidden>Выбрать красные домики</button>
        <button id="mesh-assignment-clear" type="button" style="background:#334155;color:#e2e8f0">Сбросить выбор</button>
        <div id="mesh-assignment-status" role="status" style="max-height:110px;overflow:auto;white-space:pre-wrap;color:#d5dbdb;font-size:11px;line-height:1.4"></div>
    `;
    const descriptionInput = panel.querySelector('#mesh-assignment-description');
    const descriptionGroup = panel.querySelector('#mesh-assignment-description-group');
    const readiness = panel.querySelector('#mesh-assignment-readiness');
    const dueDateInput = panel.querySelector('#mesh-assignment-due');
    const textOnlyButton = panel.querySelector('#mesh-assignment-text-only');
    const period = panel.querySelector('#mesh-assignment-period');
    const periodSelect = panel.querySelector('#mesh-assignment-period-select');
    const selectPeriodButton = panel.querySelector('#mesh-assignment-select-period');

    document.addEventListener('speedmesh-library-auth-required', () => {
        libraryDenied = true;
        render();
    });
    document.addEventListener('speedmesh-library-ready', () => {
        libraryDenied = false;
        libraryLoadFailed = false;
        render();
    });

    function updateSavedDescription(value) {
        const updateField = descriptionInput.value === assignmentDescription;
        assignmentDescription = typeof value === 'string' ? value : '';
        if (updateField) descriptionInput.value = assignmentDescription;
        render();
    }

    function selectedCards() {
        return Array.from(document.querySelectorAll(cardSelector))
            .filter(card => selectedCardIds.has(cardId(card)));
    }

    function selectedLessonCards() {
        const seenPairs = new Set();
        return selectedCards().filter(card => {
            const pairCards = getPairCards(card);
            const pairKey = cardId(pairCards[0]) || '';
            if (!pairKey || seenPairs.has(pairKey)) return false;
            seenPairs.add(pairKey);
            return true;
        });
    }

    function toggleLessonPair(card) {
        const pairIds = getPairCards(card)
            .map(item => cardId(item))
            .filter(Boolean);
        if (pairIds.some(id => selectedCardIds.has(id))) {
            pairIds.forEach(id => selectedCardIds.delete(id));
        } else {
            pairIds.forEach(id => selectedCardIds.add(id));
        }
    }

    function updatePeriodChoices(scheduleCards) {
        const days = new Map();
        for (const card of scheduleCards) {
            const day = dayIndex(card);
            if (day && !days.has(day)) days.set(day, card);
        }
        const options = [['week', 'Вся неделя']];
        for (const [day, card] of Array.from(days.entries()).sort(([a], [b]) => a - b)) {
            const date = lessonDate(card);
            const label = date ? `${weekdays[day - 1]}, ${formattedLessonDate(date).slice(0, 5)}` : weekdays[day - 1];
            options.push([String(day), label]);
        }
        if (periodSelect.options.length === options.length && options.every(([value, label], index) =>
            periodSelect.options[index].value === value && periodSelect.options[index].textContent === label)) return;

        const previous = periodSelect.selectedOptions[0];
        periodSelect.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
        if (previous && options.some(([value, label]) => value === previous.value && label === previous.textContent)) {
            periodSelect.value = previous.value;
        }
    }

    function render() {
        const onSchedulePage = onSchedule();
        const anyAssignmentEnabled = materialAssignmentEnabled || homeworkAssignmentEnabled;
        const cards = selectedLessonCards();
        const hasSelection = cards.length > 0;
        const lessonOpen = Boolean(currentId());
        panel.style.display = anyAssignmentEnabled && onSchedulePage && !lessonOpen &&
            (!homeworkModeEnabled || isProcessing) ? 'flex' : 'none';
        const scheduleCards = Array.from(document.querySelectorAll(cardSelector));
        scheduleCards.forEach(card => {
            card.classList.toggle(selectedClass, anyAssignmentEnabled && !homeworkModeEnabled && selectedCardIds.has(cardId(card)));
        });

        const selection = panel.querySelector('#mesh-assignment-selection');
        const materialButton = panel.querySelector('#mesh-assignment-materials');
        const homeworkButton = panel.querySelector('#mesh-assignment-homework');
        const clearButton = panel.querySelector('#mesh-assignment-clear');
        const title = panel.querySelector('#mesh-assignment-title');
        materialButton.style.display = materialAssignmentEnabled ? '' : 'none';
        homeworkButton.style.display = homeworkAssignmentEnabled ? '' : 'none';
        period.hidden = !materialAssignmentEnabled;
        if (materialAssignmentEnabled) updatePeriodChoices(scheduleCards);
        periodSelect.disabled = selectPeriodButton.disabled = isProcessing || homeworkModeEnabled || lessonOpen || !scheduleCards.length;
        title.textContent = materialAssignmentEnabled && homeworkAssignmentEnabled
            ? 'Назначение материалов и ДЗ'
            : homeworkAssignmentEnabled
                ? 'Автоматическое ДЗ'
                : 'Назначение материалов';

        if (anyAssignmentEnabled && homeworkModeEnabled) {
            selection.textContent = 'Для выбора урока отключите «Без домашнего задания»';
        } else if (hasSelection) {
            const codes = cards.map(getDisciplineCode);
            const missingCodeCount = codes.filter(code => !code).length;
            selection.textContent = missingCodeCount
                ? `Выбрано занятий: ${cards.length}; у ${missingCodeCount} не распознан код дисциплины`
                : `Выбрано занятий: ${cards.length} (${Array.from(new Set(codes)).join(', ')})`;
        } else {
            selection.textContent = 'Нажмите на карточку урока; пара выберется целиком';
        }

        const allCodesFound = hasSelection && cards.every(card => getDisciplineCode(card));
        const warningButton = panel.querySelector('#mesh-assignment-warnings');
        warningButton.hidden = !homeworkAssignmentEnabled || !scheduleCards.some(card => card.querySelector(homeworkWarning));
        warningButton.disabled = isProcessing || lessonOpen;
        const canStart = !isProcessing && !homeworkModeEnabled && allCodesFound && !lessonOpen;
        const needsDescription = homeworkAssignmentEnabled && !descriptionInput.value.trim();
        materialButton.disabled = !canStart || !materialAssignmentEnabled || libraryDenied;
        homeworkButton.disabled = !canStart || !homeworkAssignmentEnabled || needsDescription || libraryDenied;
        textOnlyButton.hidden = !homeworkAssignmentEnabled || !hasSelection || !(libraryDenied || libraryLoadFailed);
        textOnlyButton.disabled = !canStart || needsDescription;
        descriptionGroup.hidden = !homeworkAssignmentEnabled || !hasSelection;
        descriptionInput.disabled = isProcessing;
        dueDateInput.disabled = isProcessing;

        let reason = '';
        if (hasSelection && !isProcessing) {
            if (lessonOpen) reason = 'Закройте карточку занятия, чтобы продолжить.';
            else if (allCodesFound && needsDescription) reason = 'Введите описание задания, чтобы активировать кнопку.';
            else if (libraryDenied) reason = 'Библиотека отклонила вход (401). Откройте МЭШ в браузере или войдите в Библиотеку МЭШ и обновите страницу.';
        }
        readiness.textContent = reason;
        readiness.hidden = !reason;
        clearButton.disabled = isProcessing || selectedCardIds.size === 0;
    }

    function setStatus(message) {
        panel.querySelector('#mesh-assignment-status').textContent = message;
    }

    function sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    async function waitFor(getValue, timeoutMs, message) {
        const deadline = Date.now() + timeoutMs;
        do {
            const value = getValue();
            if (value) return value;
            if (Date.now() >= deadline) throw new Error(message);
            await sleep(150);
        } while (true);
    }

    function waitForLibrary(getValue, timeoutMs, message) {
        return waitFor(() => {
            if (libraryDenied) throw new Error('Библиотека МЭШ отклонила вход (401)');
            return getValue();
        }, timeoutMs, message);
    }

    function visible(element) {
        return Boolean(element && element.getBoundingClientRect().width && element.getBoundingClientRect().height);
    }

    function rendered(element) {
        if (!visible(element)) return false;
        for (let current = element; current; current = current.parentElement) {
            const style = getComputedStyle(current);
            if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
        }
        return true;
    }

    async function waitUntilClosed(element, timeoutMs) {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            if (isClosed(element)) return true;
            await sleep(150);
        }
        return isClosed(element);
    }

    function exactButton(text, root = document) {
        return Array.from(root.querySelectorAll('button')).find(button =>
            rendered(button) && button.textContent.trim() === text
        ) || null;
    }

    function findFavoritesArticle(folderCode) {
        const picker = materialPicker();
        const mobileFolder = picker?.querySelector('[class*="mobileNav_"] h3');
        return Array.from(picker?.querySelectorAll('article') || []).reverse().find(article =>
            rendered(article) && Array.from(article.querySelectorAll('h2, h3, h4')).some(heading => {
                const text = heading.textContent.trim();
                const folderList = /^папки(?:\s*\d+)?$/i.test(text);
                return folderCode ? text === folderCode || (folderList && mobileFolder?.textContent.trim() === folderCode) : folderList;
            })
        ) || null;
    }

    function materialPicker() {
        return Array.from(document.querySelectorAll(pickerSelector)).findLast(element => !isClosed(element));
    }

    function visibleFilterChips() {
        return Array.from(materialPicker()?.querySelectorAll('[class*="selectedFilters_"] li > button') || [])
            .filter(button => rendered(button) && canClick(button));
    }

    async function clearLibraryFilters() {
        const picker = materialPicker();
        if (!picker) throw new Error('Окно библиотеки материалов закрылось');
        const search = Array.from(picker.querySelectorAll('input[placeholder]')).find(input =>
            rendered(input) && /^Поиск по материалам библиотеки/i.test(input.placeholder));
        if (search?.value) setTextField(search, '');

        let chips = visibleFilterChips();
        while (chips.length) {
            const count = chips.length;
            click(chips[0]);
            chips = await waitForLibrary(() => {
                const remaining = visibleFilterChips();
                return remaining.length < count ? remaining : null;
            }, 5000, 'МЭШ не сняла активный фильтр поиска');
        }

        const sidebar = () => materialPicker()?.querySelector('aside[class*="sidebar_"]');
        const toggle = () => materialPicker()?.querySelector(test('Sidebar.toggle'));
        const filtersTab = () => materialPicker()?.querySelector('button[data-id="filters"]');
        const reset = () => exactButton('Очистить фильтры', materialPicker() || picker);
        const compact = Array.from(picker.querySelectorAll('[class*="filtersPanel_"] nav > button:first-child')).find(rendered);
        if (canClick(compact)) {
            click(compact);
            const dialog = await waitForLibrary(() => {
                const modal = materialPicker()?.querySelector('[class*="filtersPanelModal_"]');
                return modal && exactButton('Закрыть', modal) ? modal : null;
            }, 5000, 'Не открылась компактная панель фильтров');
            try {
                const clear = exactButton('Очистить фильтры', dialog);
                if (canClick(clear)) {
                    click(clear);
                    await waitForLibrary(() => !canClick(exactButton('Очистить фильтры', dialog)), 5000,
                        'МЭШ не подтвердила снятие фильтров');
                }
            } finally {
                const close = exactButton('Закрыть', dialog);
                if (canClick(close)) click(close);
            }
            return;
        }

        const compactToggle = () => Array.from(materialPicker()?.querySelectorAll('button[class*="filterButton_"]') || [])
            .find(rendered);
        const counter = () => {
            const button = filtersTab() || compactToggle();
            const count = button?.textContent.match(/\d+/)?.[0];
            return button ? Number(count || 0) : null;
        };
        const wasCollapsed = rendered(toggle()) && sidebar()?.matches('[class*="hidden_"]');
        if (wasCollapsed) {
            click(toggle());
            await waitForLibrary(() => rendered(filtersTab()), 5000, 'Не открылась боковая панель фильтров библиотеки');
        }
        try {
            if (!reset()) {
                const compact = compactToggle();
                const tab = filtersTab() || (counter() > 0 && compact);
                if (!rendered(tab) || !canClick(tab)) return;
                click(tab);
                await waitForLibrary(reset, 5000, 'Не открылась вкладка «Фильтры»');
            }
            if (counter() === 0) return;
            const clear = reset();
            if (!canClick(clear)) throw new Error('МЭШ не открыла кнопку «Очистить фильтры»');
            click(clear);
            await waitForLibrary(() => counter() === 0 || (counter() === null && !canClick(reset())), 5000,
                'МЭШ не подтвердила снятие фильтров');
        } finally {
            if (wasCollapsed && rendered(toggle()) && !sidebar()?.matches('[class*="hidden_"]')) click(toggle());
        }
    }

    function getMaterialLabel(card) {
        const type = card.querySelector('[class*="type_"]')?.textContent.trim() || '';
        const name = card.querySelector('[class*="name_"]')?.textContent.trim() || '';
        return [name, type].filter(Boolean).join(' — ') || card.innerText.trim().split('\n').filter(Boolean).slice(0, 3).join(' ');
    }

    function hoverScheduleCard(card) {
        card.scrollIntoView({ block: 'center', inline: 'nearest' });
        const rect = card.getBoundingClientRect();
        const clientX = rect.left + rect.width / 2;
        const clientY = rect.top + rect.height / 2;
        const hit = document.elementFromPoint(clientX, clientY);
        const target = card.contains(hit) ? hit : card;
        const eventOptions = { bubbles: true, cancelable: true, view: window, clientX, clientY };
        if (typeof PointerEvent === 'function') {
            target.dispatchEvent(new PointerEvent('pointerover', { ...eventOptions, pointerType: 'mouse', isPrimary: true }));
            target.dispatchEvent(new PointerEvent('pointermove', { ...eventOptions, pointerType: 'mouse', isPrimary: true }));
        }
        target.dispatchEvent(new MouseEvent('mouseover', eventOptions));
        target.dispatchEvent(new MouseEvent('mousemove', eventOptions));
    }

    async function openLesson(card, action) {
        const scheduleItemId = getScheduleItemId(card);
        if (!scheduleItemId) throw new Error('Не удалось определить ID выбранного урока');
        await ensureScheduleReady();
        let opened = false;
        for (let attempt = 0; attempt < 2; attempt++) {
            const currentCard = await waitFor(
                () => Array.from(document.querySelectorAll(cardSelector)).find(item =>
                    getScheduleItemId(item) === scheduleItemId
                ),
                8000,
                `Карточка урока ${scheduleItemId} не отображается в расписании`
            );
            hoverScheduleCard(currentCard);
            const openButton = await waitFor(
                () => {
                    const refreshedCard = Array.from(document.querySelectorAll(cardSelector)).find(item =>
                        getScheduleItemId(item) === scheduleItemId
                    );
                    const button = refreshedCard?.querySelector(lessonButton);
                    return button && visible(button) && !button.disabled &&
                        button.getAttribute('aria-disabled') !== 'true'
                        ? button
                        : null;
                },
                8000,
                `В уроке ${scheduleItemId} не найдена доступная кнопка «К занятию»`
            );
            openButton.click();
            try {
                await waitFor(
                    () => currentId() === scheduleItemId,
                    5000,
                    `МЭШ не перешёл к выбранному уроку ${scheduleItemId}`
                );
                opened = true;
                break;
            } catch (error) {
                if (attempt === 1) throw error;
                await ensureScheduleReady();
                await sleep(500);
            }
        }
        if (!opened) throw new Error(`МЭШ не перешёл к выбранному уроку ${scheduleItemId}`);

        const pickerSelector = action === 'homework'
            ? test('LIHomeworkCreateHomework')
            : test('LIMaterialsAttachMaterials');
        const actionName = action === 'homework' ? '«Создать домашнее задание»' : '«Добавить материалы»';
        const actionButton = await waitFor(
            () => {
                const modal = Array.from(document.querySelectorAll(lessonModal)).find(rendered);
                return modal && Array.from(modal.querySelectorAll(pickerSelector)).find(button =>
                    rendered(button) && !button.disabled && button.getAttribute('aria-disabled') !== 'true'
                );
            },
            8000,
            `Урок ${scheduleItemId} открыт, но кнопка ${actionName} отсутствует или недоступна`
        );
        return actionButton;
    }

    async function closeLessonModal(lessonSection) {
        for (let attempt = 0; attempt < 3; attempt++) {
            const modal = lessonSection && !isClosed(lessonSection)
                ? lessonSection
                : Array.from(document.querySelectorAll(lessonModal)).find(item => !isClosed(item));
            if (!modal) return;
            const closeButton = modal.querySelector(lessonClose);
            if (closeButton) closeButton.click();
            if (await waitUntilClosed(modal, 2500)) {
                lessonSection = null;
                continue;
            }

            modal.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            if (!await waitUntilClosed(modal, 2500)) throw new Error('МЭШ не закрыл окно урока');
            lessonSection = null;
        }

        if (Array.from(document.querySelectorAll(lessonModal)).some(item => !isClosed(item)))
            throw new Error('Не удалось закрыть окно урока с кнопкой «Добавить материалы»');
    }

    async function closeAssignmentWindows(lessonSection) {
        const draft = homeworkSidePage();
        if (draft) {
            const back = draft.querySelector(test('HTManagerFooterClose'));
            if (canClick(back)) click(back);
            if (!await waitUntilClosed(draft, 4000)) throw new Error('МЭШ не закрыла черновик задания');
        }
        let pickerError = null;
        try {
            await closeMaterialPicker();
        } catch (error) {
            pickerError = error;
        }

        await closeLessonModal(lessonSection);
        const pickerStillOpen = Array.from(document.querySelectorAll(pickerSelector)).some(item => !isClosed(item));
        if (pickerError && pickerStillOpen) throw pickerError;
    }

    async function ensureScheduleReady() {
        await closeAssignmentWindows(null);
        await waitFor(
            () => !currentId() &&
                !Array.from(document.querySelectorAll(lessonModal + ', ' + pickerSelector)).some(item => !isClosed(item)),
            5000,
            'Предыдущее окно урока не закрылось; переход к следующему уроку отменён'
        );
    }

    async function openFavoritesFolder(code) {
        setStatus('Открываю «Избранное» в Библиотеке МЭШ…');
        await waitForLibrary(materialPicker, 8000, 'Не открылась библиотека материалов МЭШ');
        if (!findFavoritesArticle(code)) await openFavoritesTab();
        const activeFolder = await waitForLibrary(() => findFavoritesArticle(), 12000,
            'Не загрузился список папок в «Избранном»');
        const rootFolder = activeFolder.querySelector('[data-id="0"][class*="navItem_"]:not([class*="active_"])');
        if (rootFolder && !findFavoritesArticle(code)) click(rootFolder);
        setStatus('Сбрасываю поисковые фильтры библиотеки…');
        await clearLibraryFilters();

        if (!findFavoritesArticle(code)) {
            const folder = await waitForLibrary(
                () => Array.from(findFavoritesArticle()?.querySelectorAll('li') || []).find(item => item.textContent.trim() === code && rendered(item)),
                8000,
                `В «Избранном» не найдена папка «${code}»`
            );
            click(folder);
        }

        await waitForLibrary(
            () => findFavoritesArticle(code),
            12000,
            `Не открылось содержимое папки «${code}»`
        );
        await clearLibraryFilters();

        const displayedMaterials = () => {
            const article = findFavoritesArticle(code);
            if (!article) return null;
            const materials = Array.from(article.querySelectorAll('[class*="materialCard_"]')).filter(rendered);
            return materials.length ? materials : null;
        };
        const lateFilters = Symbol('lateFilters');
        const result = await waitForLibrary(
            () => visibleFilterChips().length ? lateFilters : displayedMaterials(),
            8000,
            `В папке «${code}» нет материалов`
        );
        if (result !== lateFilters) return result;

        // The library may finish applying lesson defaults after the folder header renders.
        await clearLibraryFilters();
        return waitForLibrary(() => !visibleFilterChips().length && displayedMaterials(), 8000,
            `После сброса фильтров в папке «${code}» нет материалов`);
    }

    async function openFavoritesTab() {
        const onboarding = exactButton('Хорошо, закрыть', materialPicker());
        if (canClick(onboarding)) click(onboarding);
        const mainLibrary = Array.from(materialPicker()?.querySelectorAll('[class*="partnersList_"] li') || [])
            .find(item => item.textContent.trim() === 'Библиотека МЭШ' && rendered(item));
        if (mainLibrary && !mainLibrary.matches('[class*="active_"]')) click(mainLibrary);
        const navigation = await waitForLibrary(
            () => {
                const picker = materialPicker();
                if (!picker) return null;
                const favorite = Array.from(picker.querySelectorAll('button[data-id="favorite"], [role="tab"]'))
                    .find(item => rendered(item) && item.textContent.trim() === 'Избранное') || exactButton('Избранное', picker);
                const compactMenu = picker.querySelector('[class*="mobileNav_"] button');
                return canClick(favorite) ? favorite : (rendered(compactMenu) && canClick(compactMenu) ? compactMenu : null);
            },
            8000,
            'Не открылась библиотека материалов МЭШ'
        );
        const mobileNavigation = navigation.closest('[class*="mobileNav_"]');
        const previousHeading = mobileNavigation?.querySelector('h3')?.textContent.trim();
        click(navigation);
        if (mobileNavigation) {
            const findMobileFavorite = () => Array.from(materialPicker()?.querySelectorAll('li, [role="tab"], button[data-id="favorite"]') || [])
                .find(item => rendered(item) && canClick(item) && item.textContent.trim() === 'Избранное');
            const favoriteOrBack = await waitForLibrary(() => {
                const favorite = findMobileFavorite();
                const header = materialPicker()?.querySelector('[class*="mobileNav_"]');
                const heading = header?.querySelector('h3')?.textContent.trim();
                const back = heading && heading !== previousHeading && header.querySelector('button');
                return favorite ? { favorite } : (rendered(back) ? { back } : null);
            }, 5000, 'Не открылось «Избранное» в компактном меню библиотеки');
            if (favoriteOrBack.back) {
                // From a folder the first button goes up a level before it opens the menu.
                click(favoriteOrBack.back);
            }
            const favorite = favoriteOrBack.favorite || await waitForLibrary(
                findMobileFavorite,
                5000,
                'Не открылось «Избранное» в компактном меню библиотеки'
            );
            click(favorite);
        }
    }

    async function closeMaterialPicker() {
        const modal = materialPicker();
        if (!modal) return;
        const labelledClose = Array.from(modal.querySelectorAll('button')).find(button =>
            rendered(button) && /^(Отмена|Закрыть)$/.test(
                (button.getAttribute('aria-label') || button.title || button.textContent).trim()
            )
        );
        const headerButtons = Array.from(modal.querySelectorAll('[class*="header_"] > button[class*="iconButton_"]'))
            .filter(button => rendered(button) && /^Прикрепление материалов|^Добавление материалов/.test(
                button.parentElement.querySelector('h3')?.textContent.trim() || ''));
        const cancel = labelledClose || (headerButtons.length === 1 ? headerButtons[0] : null);
        if (cancel) cancel.click();
        else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        if (!await waitUntilClosed(modal, 5000)) throw new Error('МЭШ не закрыл библиотеку материалов');
    }

    function hoverMaterialCard(card) {
        card.scrollIntoView({ block: 'center', inline: 'nearest' });
        const target = card.querySelector('[class*="name_"]') || card;
        const rect = target.getBoundingClientRect();
        const eventOptions = {
            bubbles: true,
            cancelable: true,
            view: window,
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + rect.height / 2
        };
        if (typeof PointerEvent === 'function') {
            target.dispatchEvent(new PointerEvent('pointerover', { ...eventOptions, pointerType: 'mouse', isPrimary: true }));
        }
        target.dispatchEvent(new MouseEvent('mouseover', eventOptions));
        target.dispatchEvent(new MouseEvent('mousemove', eventOptions));
    }

    function materialGoalAction(card, goal) {
        const goalNames = goal === 'lesson' ? ['lesson', 'learn'] : [goal];
        const actions = goalNames
            .map(name => card.querySelector(test('MaterialGoalsSelect.' + name)))
            .filter(Boolean);
        if (goal === 'lesson') {
            actions.push(...Array.from(card.querySelectorAll('button, [role="button"]')).filter(button =>
                button.textContent.replace(/\s+/g, ' ').trim() === 'К занятию'
            ));
        }
        return actions.find(candidate =>
            visible(candidate) && !candidate.disabled && candidate.getAttribute('aria-disabled') !== 'true'
        ) || null;
    }

    function materialGoalSelected(action) {
        const controls = [action, ...action.querySelectorAll('*')];
        const classNames = [];
        for (const control of controls) {
            if (control instanceof HTMLInputElement && control.type === 'checkbox') return control.checked;
            const checked = control.getAttribute('aria-checked');
            if (checked === 'true' || checked === 'false') return checked === 'true';
            const pressed = control.getAttribute('aria-pressed');
            if (pressed === 'true' || pressed === 'false') return pressed === 'true';
            const state = control.getAttribute('data-state');
            if (state === 'checked' || state === 'on') return true;
            if (state === 'unchecked' || state === 'off') return false;
            classNames.push(typeof control.className === 'string' ? control.className : '');
        }
        const classes = classNames.join(' ');
        if (/(?:^|[\s_-])(?:unchecked|unselected|inactive|off)(?:$|[\s_-])/i.test(classes)) return false;
        if (/(?:^|[\s_-])(?:checked|selected|active|on|isOn)(?:$|[\s_-])/i.test(classes)) return true;
        return null;
    }

    function selectedMaterialCount() {
        const text = materialPicker()?.querySelector('footer')?.innerText || '';
        const match = text.match(/выбрано материалов:\s*(\d+)/i);
        return match ? Number(match[1]) : /материалы не выбраны/i.test(text) ? 0 : null;
    }

    function materialAttachmentConfirmed() {
        return Array.from(document.querySelectorAll('[role="alert"], [role="status"], [class*="toast"], [class*="notification"]'))
            .some(element => visible(element) && /материал(?:ы|а)?[\s\S]*(?:добавлен|прикреплен|назначен)/i.test(element.innerText));
    }

    function homeworkSidePage() {
        return Array.from(document.querySelectorAll(editorSelector))
            .find(sidePage => !isClosed(sidePage)) || null;
    }

    function findHomeworkDescriptionEditor() {
        const sidePage = homeworkSidePage();
        if (!sidePage) return null;
        const candidates = Array.from(sidePage.querySelectorAll('textarea, [contenteditable="true"]'))
            .filter(element => rendered(element) && canClick(element) && !element.readOnly);
        const description = candidates.filter(element => /^Введите значение[.…]*$/i.test(element.placeholder || ''));
        return description.length === 1 ? description[0] : (candidates.length === 1 ? candidates[0] : null);
    }

    function setTextField(field, text) {
        if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) {
            const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')?.set;
            if (!setter) throw new Error('Не удалось заполнить поле ввода');
            setter.call(field, text);
        } else {
            field.textContent = text;
        }
        field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: text ? 'insertText' : 'deleteContentBackward', data: text || null }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function clickMaterialGoalSwitch(action) {
        const control = 'input[type="checkbox"], [role="switch"], [role="checkbox"], button, [class*="toggleSwitch_"]';
        const switchControl = action.matches(control) ? action : action.querySelector(control) || action;
        const rect = switchControl.getBoundingClientRect();
        const x = rect.width
            ? switchControl === action ? rect.right - Math.min(26, rect.width / 4) : rect.left + rect.width / 2
            : action.getBoundingClientRect().right - 18;
        const y = rect.height ? rect.top + rect.height / 2 : action.getBoundingClientRect().top + action.getBoundingClientRect().height / 2;
        const hitTarget = document.elementFromPoint(x, y);
        const target = hitTarget && (hitTarget === switchControl || switchControl.contains(hitTarget))
            ? hitTarget
            : switchControl;
        click(target);
    }

    async function attachMaterials(code, cards, scheduleItemId) {
        if (currentId() !== scheduleItemId) {
            throw new Error(`Перед выбором материалов открыт не выбранный урок ${scheduleItemId}`);
        }
        for (const card of cards) {
            hoverMaterialCard(card);
            const action = await waitFor(
                () => materialGoalAction(card, 'lesson'),
                3000,
                `После наведения не появилась кнопка «К занятию» на материале «${getMaterialLabel(card)}»`
            );
            if (materialGoalSelected(action) !== true) {
                clickMaterialGoalSwitch(action);
                if (materialGoalSelected(action) === false) {
                    await waitFor(
                        () => {
                            const currentAction = materialGoalAction(card, 'lesson');
                            return currentAction && materialGoalSelected(currentAction) === true;
                        },
                        3000,
                        `Переключатель «К занятию» не включился на материале «${getMaterialLabel(card)}»`
                    );
                } else {
                    await sleep(200);
                }
            }
        }

        const attachButton = await waitFor(
            () => {
                const button = Array.from(document.querySelectorAll(test('Footer.lesson_attachments'))).find(rendered);
                return button && rendered(button) && !button.disabled && button.getAttribute('aria-disabled') !== 'true'
                    ? button
                    : null;
            },
            15000,
            `Не найдена доступная кнопка «Добавить к занятию» для урока «${code}»`
        );
        if (currentId() !== scheduleItemId) {
            throw new Error(`Перед добавлением материалов открыт не выбранный урок ${scheduleItemId}`);
        }
        const pickerModal = Array.from(document.querySelectorAll(pickerSelector)).find(item => !isClosed(item));
        if (!pickerModal) throw new Error('Окно выбора материалов МЭШ уже закрыто');
        const previousSelectedCount = selectedMaterialCount();
        attachButton.click();
        await waitFor(
            () => {
                const currentSelectedCount = selectedMaterialCount();
                return isClosed(pickerModal) ||
                    (previousSelectedCount !== null && currentSelectedCount !== null && currentSelectedCount < previousSelectedCount) ||
                    materialAttachmentConfirmed();
            },
            15000,
            'МЭШ не подтвердил добавление материалов к уроку'
        );
    }

    async function attachHomeworkMaterials(cards, scheduleItemId) {
        if (currentId() !== scheduleItemId) {
            throw new Error(`Перед выбором материалов открыт не выбранный урок ${scheduleItemId}`);
        }
        const preselected = selectedMaterialCount();
        if (preselected > 0) throw new Error('В библиотеке уже выбраны материалы. Сбросьте выбор и запустите выдачу снова.');
        if (cards.length) setStatus('Выбираю материалы «К выполнению»…');
        for (const card of cards) {
            hoverMaterialCard(card);
            const action = await waitFor(
                () => materialGoalAction(card, 'execute'),
                3000,
                `После наведения не появился переключатель «К выполнению» на материале «${getMaterialLabel(card)}»`
            );
            if (materialGoalSelected(action) !== true) {
                const previousCount = selectedMaterialCount();
                clickMaterialGoalSwitch(action);
                await waitFor(() => {
                    const currentAction = materialGoalAction(card, 'execute');
                    const count = selectedMaterialCount();
                    return (currentAction && materialGoalSelected(currentAction) === true) ||
                        (previousCount !== null && count !== null && count > previousCount);
                }, 3000, `Не удалось выбрать «К выполнению» для материала «${getMaterialLabel(card)}»`);
            }
        }

        const attachButton = await waitFor(
            () => {
                const footer = materialPicker()?.querySelector('footer');
                const button = footer?.querySelector(test('Footer.homework_creation')) ||
                    (footer && (exactButton('Открыть описание', footer) || exactButton('Прикрепить к ДЗ', footer)));
                if (!rendered(button) || !canClick(button) || selectedMaterialCount() !== cards.length) return null;
                return button;
            },
            15000,
            cards.length ? 'МЭШ не подтвердила выбор всех материалов для домашнего задания' : 'МЭШ не открыла действие «Открыть описание»'
        );
        if (currentId() !== scheduleItemId) {
            throw new Error(`Перед прикреплением материалов открыт не выбранный урок ${scheduleItemId}`);
        }
        setStatus('Открываю описание ДЗ…');
        click(attachButton);
        await waitFor(
            () => findHomeworkDescriptionEditor(),
            15000,
            'МЭШ не открыл редактор ДЗ после прикрепления материалов'
        );
    }

    function formattedLessonDate(date) {
        return [String(date.day).padStart(2, '0'), String(date.month + 1).padStart(2, '0'), date.year].join('.');
    }

    function homeworkDateValue(sidePage) {
        const value = sidePage?.querySelector(test('calendarInput'))?.value?.trim();
        return /^\d{2}\.\d{2}\.\d{4}$/.test(value || '') ? value : '';
    }

    function homeworkCalendar() {
        return Array.from(document.querySelectorAll(test('undefined-calendarPopup'))).find(rendered);
    }

    function calendarYearMonth(calendar) {
        const heading = calendar?.querySelector('header h4, h4, header')?.textContent || '';
        const match = heading.match(/([а-яё]+)\s+(\d{4})/i);
        if (!match) return null;
        const month = monthIndex(match[1]);
        return month < 0 ? null : Number(match[2]) * 12 + month;
    }

    async function chooseHomeworkDate(sidePage, editor, target) {
        const expected = formattedLessonDate(target);
        if (homeworkDateValue(sidePage) === expected) return;

        const input = sidePage?.querySelector(test('calendarInput'));
        if (!rendered(input) || !canClick(input)) throw new Error('МЭШ не открыла поле даты проверки');
        input.focus();
        if (!homeworkCalendar()) click(input);
        await waitFor(homeworkCalendar, 4000, 'МЭШ не открыла календарь даты проверки');
        const desiredMonth = target.year * 12 + target.month;
        for (let step = 0; step < 24; step++) {
            const calendar = homeworkCalendar();
            const current = calendarYearMonth(calendar);
            if (current === null) throw new Error('Не удалось определить месяц календаря даты проверки');
            if (current === desiredMonth) break;
            const direction = desiredMonth < current ? 'arrowLeft' : 'arrowRight';
            const arrow = calendar.querySelector(test('calendar-undefined-calendarPopup-' + direction));
            if (!canClick(arrow) || getComputedStyle(arrow).pointerEvents === 'none') break;
            click(arrow);
            await waitFor(() => {
                const nextMonth = calendarYearMonth(homeworkCalendar());
                return nextMonth !== null && nextMonth !== current;
            }, 2000, 'МЭШ не переключила месяц календаря');
        }
        const calendar = homeworkCalendar();
        const day = calendarYearMonth(calendar) === desiredMonth &&
            calendar.querySelector(test('calendar-undefined-calendarPopup-day-' + target.day));
        const unavailable = 'МЭШ не позволяет выбрать ' + expected + ' как дату проверки для этого занятия';
        if (!rendered(day) || !canClick(day) || getComputedStyle(day).pointerEvents === 'none') throw new Error(unavailable);
        click(day);
        await waitFor(() => homeworkDateValue(sidePage) === expected, 4000, unavailable);
        if (homeworkCalendar()) {
            editor.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
            editor.focus();
            await waitFor(() => !homeworkCalendar(), 2500, 'МЭШ не закрыла календарь после выбора даты');
        }
    }

    async function fillHomeworkDescription(description, scheduleItemId, dueDate) {
        let editor = await waitFor(
            findHomeworkDescriptionEditor,
            6000,
            'После прикрепления материала не найдено поле описания ДЗ'
        );
        if (dueDate) {
            await chooseHomeworkDate(homeworkSidePage(), editor, dueDate);
            editor = await waitFor(findHomeworkDescriptionEditor, 6000, 'После выбора даты не найдено поле описания ДЗ');
        }
        if (currentId() !== scheduleItemId) throw new Error('Перед заполнением МЭШ переключилась на другое занятие');
        editor.focus();
        if (editor instanceof HTMLTextAreaElement && typeof document.execCommand === 'function') {
            editor.select();
            if (!document.execCommand('insertText', false, description)) setTextField(editor, description);
        } else {
            setTextField(editor, description);
        }
        const hasDescription = () => {
            const field = findHomeworkDescriptionEditor();
            return field && (field.value ?? field.textContent) === description;
        };
        await waitFor(hasDescription, 6000, 'МЭШ не сохранила введённое описание в черновике');

        const submitButton = await waitFor(
            () => {
                const sidePage = homeworkSidePage();
                const button = sidePage?.querySelector(test('HTManagerFooterSave'));
                return hasDescription() && rendered(button) && canClick(button) ? button : null;
            },
            6000,
            'Кнопка «Выдать задание» не стала доступна после заполнения описания'
        );
        const sidePage = homeworkSidePage();
        if (currentId() !== scheduleItemId || !sidePage?.contains(submitButton)) {
            throw new Error('Перед выдачей МЭШ переключилась на другое занятие');
        }
        const checkDate = homeworkDateValue(sidePage);
        if (dueDate && checkDate !== formattedLessonDate(dueDate)) {
            throw new Error('МЭШ изменила дату проверки перед выдачей задания');
        }
        await finishHomeworkIssue(sidePage, submitButton, scheduleItemId);
        return checkDate;
    }

    async function finishHomeworkIssue(sidePage, submitButton, scheduleItemId) {
        const confirmation = () => Array.from(document.querySelectorAll(issueConfirmationSelector)).find(rendered);
        const failure = 'МЭШ не подтвердила выдачу. Проверьте задание в карточке занятия перед повтором.';
        let closedAt;
        function issueFinished() {
            if (confirmation() || !isClosed(sidePage) || homeworkSidePage()) {
                closedAt = undefined;
                return false;
            }
            // A confirmation can briefly hide the editor before it is mounted.
            closedAt ??= Date.now();
            return Date.now() - closedAt >= 450;
        }

        try {
            if (confirmation()) throw new Error('Уже открыто окно подтверждения МЭШ. Проверьте текущее задание.');
            setStatus('Выдаю домашнее задание…');
            click(submitButton);

            const result = await waitFor(() => {
                const button = confirmation();
                if (button) {
                    closedAt = undefined;
                    return canClick(button) ? { button } : null;
                }
                return issueFinished() ? { button: null } : null;
            }, 10000, failure);
            if (result.button) {
                if (currentId() !== scheduleItemId || confirmation() !== result.button || !canClick(result.button)) {
                    throw new Error('Окно подтверждения изменилось. Проверьте текущее задание перед повтором.');
                }
                closedAt = undefined;
                click(result.button);
                await waitFor(issueFinished, 15000, failure);
            }
        } catch (error) {
            error.uncertain = true;
            throw error;
        }
    }

    async function processSelectedLesson(card, action, execute, withMaterials) {
        const code = getDisciplineCode(card);
        const scheduleItemId = getScheduleItemId(card);
        let lessonSection = null;
        let materials = [];
        let operationError = null;
        let checkDate = '';
        try {
            const openPicker = await openLesson(card, action);
            render();
            lessonSection = openPicker.closest(lessonModal);
            openPicker.click();
            if (withMaterials) {
                try { materials = await openFavoritesFolder(code); }
                catch (error) {
                    libraryLoadFailed = true;
                    throw error;
                }
            }
            checkDate = await execute({ code, materials, scheduleItemId });
        } catch (error) {
            operationError = error;
        }

        if (operationError?.uncertain) throw operationError;
        let cleanupError = null;
        try {
            await closeAssignmentWindows(lessonSection);
        } catch (error) {
            cleanupError = error;
        }

        if (operationError) {
            const message = cleanupError
                ? `${operationError.message}; дополнительно не удалось закрыть окно: ${cleanupError.message}`
                : operationError.message;
            throw new Error(message);
        }

        return {
            code,
            materialCount: materials.length,
            checkDate,
            cleanupError: cleanupError?.message || null
        };
    }

    async function runSelectedLessonAssignment(featureEnabled, execute, action, withMaterials = true) {
        if (isProcessing || homeworkModeEnabled || currentId()) return;
        if (withMaterials && libraryDenied) return;
        const cards = selectedLessonCards().map(card => action === 'homework'
            ? getPairCards(card).find(item => item.querySelector(homeworkWarning)) || card
            : card);
        if (!cards.length) {
            setStatus('Выберите один или несколько уроков с расписания.');
            return;
        }
        const selectedPairs = cards.map(card => getPairCards(card)
            .map(item => cardId(item))
            .filter(Boolean));
        const lessonIds = cards.map(cardId);
        if (lessonIds.some(id => !id)) {
            setStatus('Не удалось определить ID одного из выбранных уроков. Выберите уроки заново.');
            return;
        }
        if (cards.some(card => !getDisciplineCode(card))) {
            setStatus('У одного из выбранных уроков не удалось определить код дисциплины. Уберите его из выбора.');
            return;
        }
        if (!featureEnabled) {
            setStatus('Включите соответствующую функцию в настройках speedМЭШ.');
            return;
        }
        const description = descriptionInput.value.trim();
        const useLessonDate = action === 'homework' && dueDateInput.value === 'lesson';
        if (action === 'homework' && !description) {
            descriptionInput.focus();
            return;
        }

        const dates = cards.map(lessonDate);
        if (useLessonDate && dates.some(date => !date)) {
            setStatus('Не удалось определить дату выбранного занятия. Выберите занятия заново.');
            return;
        }
        if (action === 'materials') {
            const lessonSummary = cards.map((card, index) => {
                const lines = card.innerText.trim().split('\n').filter(Boolean);
                const date = dates[index] ? formattedLessonDate(dates[index]) + ' ' : '';
                return `${index + 1}. ${date}${getDisciplineCode(card)} — ${lines.slice(1, 3).join(' / ')}`;
            }).join('\n');
            if (!window.confirm([
                `Назначить материалы для ${cards.length} урок(ов)?`,
                'Для каждого урока будут использованы все материалы из папки «Избранного» с кодом дисциплины.',
                lessonSummary
            ].join('\n\n'))) {
                setStatus('Назначение отменено.');
                return;
            }
        }

        isProcessing = true;
        if (action === 'homework' && description !== assignmentDescription) {
            descriptionInput.value = description;
            chrome.storage.local.set({ assignmentDescription: description }).catch(error => {
                console.warn('Не удалось сохранить описание для следующих заданий', error);
            });
        }
        render();
        const results = [];
        let hadErrors = false;
        let hadFailedPair = false;
        let stopped = false;
        try {
            for (let index = 0; index < lessonIds.length; index++) {
                const selectedId = lessonIds[index];
                let code = '';
                setStatus(`Обрабатываю пару ${index + 1} из ${lessonIds.length} (ID ${selectedId})…`);
                try {
                    const card = Array.from(document.querySelectorAll(cardSelector))
                        .find(item => cardId(item) === selectedId);
                    if (!card) throw new Error('Карточка больше не отображается');
                    code = getDisciplineCode(card);
                    const result = await processSelectedLesson(card, action, context => execute({
                        ...context, description, dueDate: useLessonDate ? dates[index] : null,
                    }), withMaterials);
                    selectedPairs[index].forEach(id => selectedCardIds.delete(id));
                    render();
                    const checkDate = result.checkDate ? ', проверка ' + result.checkDate : '';
                    const summary = withMaterials ? `обработано ${result.materialCount} материал(ов)` : 'выдано ДЗ без материалов';
                    results.push(`✓ ${result.code} (${selectedId}): ${summary}${checkDate}`);
                    if (result.cleanupError) {
                        hadErrors = true;
                        results.push(`⚠ ${result.code} (${selectedId}): назначение выполнено, но окно не закрылось сразу: ${result.cleanupError}`);
                    }
                } catch (error) {
                    hadErrors = true;
                    hadFailedPair = true;
                    if (error.uncertain) {
                        selectedPairs[index].forEach(id => selectedCardIds.delete(id));
                        results.push(`✗ ${code} (${selectedId}): ${error.message}`);
                        stopped = true;
                        break;
                    }
                    results.push(`✗ ${code || `Урок ${index + 1}`} (${selectedId}): ${error.message}. Пара оставлена выделенной; изменения могли сохраниться частично.`);
                    if (withMaterials && libraryDenied) {
                        stopped = true;
                        break;
                    }
                }

                try {
                    await ensureScheduleReady();
                } catch (error) {
                    hadErrors = true;
                    stopped = true;
                    results.push(`✗ Не удалось закрыть окно перед следующей парой: ${error.message}. Остальные пары не запускались.`);
                    break;
                }

                if (index + 1 < lessonIds.length) await sleep(300);
            }

            if (stopped) {
                results.push('Пакет остановлен. Остальные пары не запускались.');
            } else if (hadErrors) {
                results.push(hadFailedPair
                    ? 'Пакет завершён с ошибками. Неуспешные пары оставлены выделенными для повтора.'
                    : 'Пакет обработан, расписание восстановлено после предупреждения о закрытии окна.');
            } else {
                results.push('Пакет обработан. Проверьте результаты в карточках уроков.');
            }
            setStatus(results.join('\n'));
        } finally {
            isProcessing = false;
            render();
        }
    }

    function assignMaterials() {
        return runSelectedLessonAssignment(
            materialAssignmentEnabled,
            ({ code, materials, scheduleItemId }) => attachMaterials(code, materials, scheduleItemId),
            'materials'
        );
    }

    function createHomework(withMaterials) {
        return runSelectedLessonAssignment(
            homeworkAssignmentEnabled,
            async ({ materials, scheduleItemId, description, dueDate }) => {
                await attachHomeworkMaterials(materials, scheduleItemId);
                return fillHomeworkDescription(description, scheduleItemId, dueDate);
            },
            'homework',
            withMaterials
        );
    }

    function updateFeatureState() {
        render();
    }

    panel.querySelector('#mesh-assignment-materials').addEventListener('click', assignMaterials);
    panel.querySelector('#mesh-assignment-homework').addEventListener('click', () => createHomework(true));
    textOnlyButton.addEventListener('click', () => createHomework(false));
    descriptionInput.addEventListener('input', render);
    selectPeriodButton.addEventListener('click', () => {
        if (selectPeriodButton.disabled || !materialAssignmentEnabled || !onSchedule() || currentId()) return;
        const value = periodSelect.value;
        const cards = Array.from(document.querySelectorAll(cardSelector))
            .filter(card => value === 'week' || dayIndex(card) === Number(value));
        if (!cards.length) return;
        selectedCardIds.clear();
        cards.forEach(card => selectedCardIds.add(cardId(card)));
        setStatus('');
        render();
    });
    panel.querySelector('#mesh-assignment-warnings').addEventListener('click', () => {
        if (isProcessing || homeworkModeEnabled || currentId()) return;
        for (const card of document.querySelectorAll(cardSelector)) {
            if (card.querySelector(homeworkWarning)) getPairCards(card).forEach(item => selectedCardIds.add(cardId(item)));
        }
        setStatus('');
        render();
    });
    panel.querySelector('#mesh-assignment-clear').addEventListener('click', () => {
        selectedCardIds.clear();
        setStatus('');
        render();
    });

    document.addEventListener('click', event => {
        if ((!materialAssignmentEnabled && !homeworkAssignmentEnabled) || homeworkModeEnabled || isProcessing || !onSchedule() || currentId()) return;
        const target = event.target instanceof Element ? event.target : event.target.parentElement;
        const card = target?.closest(cardSelector);
        if (!card || target.closest('#mesh-assignment-panel, button, a, ' + lessonButton + ', ' + test('buttonToMagazine'))) return;
        event.preventDefault();
        event.stopPropagation();
        toggleLessonPair(card);
        setStatus('');
        render();
    }, true);

    let renderScheduled = false;
    const observer = new MutationObserver(mutations => {
        if (renderScheduled || mutations.every(mutation => mutation.target.closest?.('#mesh-homework-panel, #mesh-assignment-panel'))) return;
        renderScheduled = true;
        requestAnimationFrame(() => {
            renderScheduled = false;
            render();
        });
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });

    chrome.storage.sync.get(['materialAssignmentMode', 'homeworkAssignmentMode', 'homeworkMode'], data => {
        materialAssignmentEnabled = data.materialAssignmentMode === true;
        homeworkAssignmentEnabled = data.homeworkAssignmentMode === true;
        homeworkModeEnabled = data.homeworkMode === true;
        updateFeatureState();
    });
    chrome.storage.local.get(['assignmentDescription'], data => updateSavedDescription(data.assignmentDescription));
    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === 'sync') {
            if (changes.materialAssignmentMode) materialAssignmentEnabled = changes.materialAssignmentMode.newValue === true;
            if (changes.homeworkAssignmentMode) homeworkAssignmentEnabled = changes.homeworkAssignmentMode.newValue === true;
            if (changes.homeworkMode) homeworkModeEnabled = changes.homeworkMode.newValue === true;
            updateFeatureState();
        }
        if (areaName === 'local' && changes.assignmentDescription) {
            updateSavedDescription(changes.assignmentDescription.newValue);
        }
    });

    const initInterval = setInterval(() => {
        if (!document.body) return;
        clearInterval(initInterval);
        document.body.appendChild(panel);
        render();
    }, 100);
})();
