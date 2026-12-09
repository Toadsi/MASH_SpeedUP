const meshSchedule = (() => {
    const lessonPath = '/spo/teacher/account/schedule';
    const test = id => `:is([data-test-id="${id}"], [data-test-component="${id}"])`;
    const cardSelector = ':is([data-test-id^="scheduleDay-"][data-test-id*="-Card-"], [data-test-component^="scheduleDay-"][data-test-component*="-Card-"])';
    const lessonButton = test('buttonToLesson');
    const lessonModal = test('LIModal');
    const lessonClose = test('LIModal-Close');
    const homeworkWarning = test('WARNING-Home');
    const gradeWarning = test('WARNING-Book') + ', ' + test('ERROR-Book');
    const magazineLink = test('buttonToMagazine');
    const gradeWarningKey = 'speedmeshWarningGradeLessons';
    const cardId = card => card?.getAttribute('data-test-id') ?? card?.getAttribute('data-test-component');
    const itemId = card => cardId(card)?.match(/-Card-(\d+)$/)?.[1];
    const dayIndex = card => Number(cardId(card)?.match(/^scheduleDay-([1-7])-Card-/)?.[1]);
    const currentId = () => new URLSearchParams(location.search).get('scheduleItemId');
    const onSchedule = () => location.pathname === lessonPath || location.pathname === `${lessonPath}/`;
    const codePattern = /[А-ЯЁA-Z]{2,6}(?:\.\d{2,3}){1,3}/i;
    const monthTokens = ['янв', 'фев', 'мар', 'апр', 'ма', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
    const monthIndex = text => monthTokens.findIndex(token => text.toLowerCase().startsWith(token));

    function course(card) {
        return Array.from(card.querySelectorAll(test('undefined-TooltipContainer')))
            .map(label => label.textContent.replace(/\s+/g, ' ').trim())
            .find(text => codePattern.test(text)) || '';
    }

    function disciplineCode(card) {
        return (course(card) || card.innerText).match(codePattern)?.[0].toLocaleUpperCase('ru-RU') || '';
    }

    function timeRange(card) {
        const match = card.innerText.match(/(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})/);
        if (!match) return null;
        const [, startHour, startMinute, endHour, endMinute] = match.map(Number);
        return [startHour * 60 + startMinute, endHour * 60 + endMinute];
    }

    function consecutive(first, second) {
        const previous = timeRange(first);
        const next = timeRange(second);
        if (!previous || !next) return false;
        const gap = next[0] - previous[1];
        return gap >= 0 && gap <= 25;
    }

    function pairCards(card) {
        const key = course(card);
        const day = dayIndex(card);
        if (!key || !day) return [card];
        const dayCards = Array.from(document.querySelectorAll(cardSelector)).filter(candidate => dayIndex(candidate) === day);
        const index = dayCards.indexOf(card);
        if (index < 0) return [card];

        let start = index;
        while (start > 0 && course(dayCards[start - 1]) === key && consecutive(dayCards[start - 1], dayCards[start])) start--;
        const first = start + Math.floor((index - start) / 2) * 2;
        const next = dayCards[first + 1];
        return next && course(next) === key && consecutive(dayCards[first], next) ? [dayCards[first], next] : [card];
    }

    function lessonDate(card) {
        const day = dayIndex(card);
        const week = document.querySelector(test('scheduleHeaderPopperDateLeftOn'))?.textContent || '';
        const end = Array.from(week.matchAll(/(\d{1,2})\s+([а-яё]+)\s+(\d{4})/gi)).at(-1);
        if (!day || !end) return null;
        const month = monthIndex(end[2]);
        if (month < 0) return null;
        const date = new Date(Date.UTC(Number(end[3]), month, Number(end[1])));
        if (date.getUTCMonth() !== month || date.getUTCDay() !== 0) return null;
        date.setUTCDate(date.getUTCDate() - (7 - day));
        return { day: date.getUTCDate(), month: date.getUTCMonth(), year: date.getUTCFullYear() };
    }

    function canClick(element) {
        return Boolean(element && !element.closest('[disabled], [aria-disabled="true"]'));
    }

    function click(element) {
        if (typeof element.click === 'function') element.click();
        else element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    }

    function closed(element) {
        if (!element?.isConnected || element.getAttribute('aria-hidden') === 'true') return true;
        const style = getComputedStyle(element);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || 1) === 0) return true;
        return !element.getBoundingClientRect().width && !element.firstElementChild?.getBoundingClientRect().width;
    }

    document.addEventListener('click', event => {
        if (!onSchedule()) return;
        const card = event.target.closest?.(magazineLink)?.closest(cardSelector);
        if (!card) return;
        const key = course(card);
        const lessons = new Set();
        if (key) {
            for (const entry of document.querySelectorAll(cardSelector)) {
                if (course(entry) === key && entry.querySelector(gradeWarning)) {
                    pairCards(entry).forEach(item => lessons.add(Number(itemId(item))));
                }
            }
        }
        sessionStorage.setItem(gradeWarningKey, JSON.stringify(Array.from(lessons).filter(Boolean)));
    }, true);

    function warningGradeLessons() {
        try {
            return new Set(JSON.parse(sessionStorage.getItem(gradeWarningKey) || '[]'));
        } catch {
            return new Set();
        }
    }

    return { test, cardSelector, lessonButton, lessonModal, lessonClose, homeworkWarning, cardId, itemId, dayIndex, currentId,
        onSchedule, monthIndex, disciplineCode, pairCards, lessonDate, canClick, click, closed, warningGradeLessons };
})();
