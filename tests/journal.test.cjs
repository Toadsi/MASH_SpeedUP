const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInContext } = require('node:vm');
const { JSDOM } = require('jsdom');

function journal(t, mode = 'Быстрый режим') {
    const html = '<button data-test-id="JournalControlPanelMode">' + mode + '</button>' +
        '<table><thead><tr><th>Студент</th>' +
        '<th><span data-test-id="scheduleLessonCell-201-WARNING">11</span></th>' +
        '<th><span data-test-id="scheduleLessonCell-202-DEFAULT">12</span></th><th>Ср.</th></tr></thead>' +
        '<tbody><tr><td><span title="Фамилия">Фамилия И.</span></td>' +
        '<td id="open"><div data-test-id="markCell-101_201_55" data-disabled-by="NOT_DISABLED"></div></td>' +
        '<td id="marked"><div data-test-id="markCell-101_202_55" data-disabled-by="NOT_DISABLED">н</div></td>' +
        '<td>4,25</td></tr><tr><td><span title="Студент">Студент А.</span></td>' +
        '<td id="archive"><div data-test-id="markCell-102_201_55" data-disabled-by="IS_ARCHIVE"></div></td>' +
        '<td id="another"><div data-test-id="markCell-102_202_55" data-disabled-by="NOT_DISABLED"></div></td><td>4,70</td></tr></tbody></table>';
    const dom = new JSDOM(html, {
        url: 'https://school.mos.ru/spo/teacher/study-process/journal/my/1',
        runScripts: 'outside-only',
    });
    t.after(() => dom.window.close());
    const { window } = dom;
    window.setInterval = () => 0;
    window.chrome = { runtime: { getURL: name => name, onMessage: { addListener() {} } } };
    Object.defineProperty(window.HTMLElement.prototype, 'offsetHeight', { get: () => 22 });
    window.HTMLElement.prototype.getBoundingClientRect = () => ({ top: 257, left: 0, width: 30, height: 20 });
    window.fetch = () => assert.fail('Предпросмотр не должен обращаться к серверу');
    const load = name => runInContext(readFileSync(join(__dirname, '..', name), 'utf8'), dom.getInternalVMContext(), { filename: name });
    load('schedule.js');
    load('content.js');
    return { window, document: window.document, load };
}

test('Красные книжки предварительно выбирают только предупреждения, оставляя архив пустым', t => {
    const { window, document } = journal(t);
    window.sessionStorage.setItem('speedmeshWarningGradeLessons', JSON.stringify([201]));
    window.runCoreLogic();
    document.querySelector('#mesh-cp-warnings').click();
    assert.deepEqual(Array.from(document.querySelectorAll('.mesh-col-selected'), node => node.textContent), ['11']);
    document.querySelector('#mesh-cp-apply').click();
    assert.equal(document.querySelector('#open').dataset.robotTargetGrade, '4');
    assert.equal(document.querySelector('#archive').dataset.robotTargetGrade, undefined);
    assert.equal(document.querySelector('#another').dataset.robotTargetGrade, undefined);
    assert.equal(document.querySelector('#mesh-global-grade').value, 'POSITIVE');
});

test('Сверка Н выделяет точное соответствие, пропускает отметки и закрытые ячейки', async t => {
    const { window, document, load } = journal(t, 'Отметки об отсутствии');
    window.runCoreLogic();
    assert.equal(document.querySelector('.mesh-phantom-grade'), null);
    load('journal-tools.js');
    const input = document.querySelector('#mesh-attendance-file');
    const content = 'student_profile_id;schedule_lesson_id;absence\r\n101;201;Н\r\n101;202;н\r\n102;201;Н\r\n102;202;\r\n';
    Object.defineProperty(input, 'files', { value: [{ size: content.length, text: async () => content }] });
    input.dispatchEvent(new window.Event('change'));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(Array.from(document.querySelectorAll('.mesh-attendance-review'), cell => cell.id), ['open'],
        document.querySelector('#mesh-journal-tools-status').textContent);
    assert.match(document.querySelector('#mesh-journal-tools-status').textContent, /Уже отмечено: 1/);
    assert.match(document.querySelector('#mesh-journal-tools-status').textContent, /Остальные для сверки: 1/);
    document.querySelector('#mesh-clear-attendance').click();
    assert.equal(document.querySelector('.mesh-attendance-review'), null);
});

test('Ведомость выгружает имена и средний балл в CSV', async t => {
    const { window, document, load } = journal(t);
    let downloaded = null;
    window.URL.createObjectURL = blob => { downloaded = blob; return 'blob:fixture'; };
    window.URL.revokeObjectURL = () => {};
    let fileName = null;
    window.HTMLAnchorElement.prototype.click = function () { fileName = this.download; };
    load('journal-tools.js');
    document.querySelector('#mesh-export-progress').click();
    assert.equal(fileName, 'Ведомость МЭШ.csv');
    const csv = await new Promise((resolve, reject) => {
        const reader = new window.FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsText(downloaded);
    });
    assert.match(csv, /"101";"Фамилия И\.";"4,25";"1";"0";"0"/);
    assert.match(csv, /"102";"Студент А\.";"4,70";"0";"0";"0"/);
});

test('План ODS подготавливает оценки по двум выбранным урокам и сохраняет уже заполненную ячейку', async t => {
    const { window, document, load } = journal(t);
    window.runCoreLogic();
    load('journal-tools.js');
    const file = document.querySelector('#mesh-grade-plan-file');
    const csv = 'Пара;Студент;Первый урок;Второй урок\n1;Фамилия;3;4\n1;Студент;5;4\n';
    Object.defineProperty(file, 'files', { value: [{ size: csv.length, text: async () => csv }] });
    file.dispatchEvent(new window.Event('change'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(document.querySelector('#mesh-grade-plan-options').hidden, false);
    document.querySelector('#mesh-grade-plan-lessons').click();
    const headers = Array.from(document.querySelectorAll('.mesh-col-selectable'));
    assert.equal(headers.length, 2);
    headers.forEach(header => header.click());
    document.querySelector('#mesh-cp-apply').click();
    assert.equal(document.querySelector('#open').dataset.robotTargetGrade, '3');
    assert.equal(document.querySelector('#marked').dataset.robotTargetGrade, undefined);
    assert.equal(document.querySelector('#archive').dataset.robotTargetGrade, undefined);
    assert.equal(document.querySelector('#another').dataset.robotTargetGrade, '4');
});
