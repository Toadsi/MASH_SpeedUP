// ==========================================
// ⚙️ MESH Core: Логика меню (Без радара)
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
    const desktop = new URLSearchParams(location.search).has('desktop');
    if (desktop) document.body.classList.add('desktop');
    const toggles = [
        'autoGrader', 'highlightGrades', 'ktpModule', 'calcAttendance', 
        'speedUp', 'spyMode', 'architectMode', 'randomizerMode', 
        'timerMode', 'birthdayMode', 'homeworkMode',
        'materialAssignmentMode', 'homeworkAssignmentMode'
    ];

    const uiElements = {};
    toggles.forEach(key => { uiElements[key] = document.getElementById(key); });

    // --- 1. ЗАГРУЗКА НАСТРОЕК ---
    chrome.storage.sync.get([...toggles, 'assignmentMode'], (data) => {
        const migratedSettings = {};
        toggles.forEach(key => {
            if (uiElements[key]) {
                const defaultState = ['speedUp', 'spyMode', 'architectMode', 'homeworkMode', 'materialAssignmentMode', 'homeworkAssignmentMode'].includes(key) ? false : true;
                const isAssignmentToggle = key === 'materialAssignmentMode' || key === 'homeworkAssignmentMode';
                const savedValue = data[key] !== undefined
                    ? data[key]
                    : isAssignmentToggle
                        ? data.assignmentMode === true
                        : defaultState;
                uiElements[key].checked = savedValue !== undefined ? savedValue : defaultState;
                if (data[key] === undefined && isAssignmentToggle) {
                    migratedSettings[key] = uiElements[key].checked;
                }
            }
        });
        if (Object.keys(migratedSettings).length) chrome.storage.sync.set(migratedSettings);
    });

    function showToast(text = "✅ Сохранено!") {
        const toast = document.getElementById('toast');
        toast.innerHTML = text;
        toast.classList.add('show');
        setTimeout(() => toast.classList.remove('show'), 1500);
    }

    function notifyContentScript(message) {
        if (desktop) {
            chrome.tabs.query({}).then(tabs => Promise.allSettled(tabs
                .filter(tab => tab.id !== undefined)
                .map(tab => chrome.tabs.sendMessage(tab.id, message))
            )).catch(error => console.warn('Не удалось обновить окно МЭШ', error));
            return;
        }
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (tabs[0]?.url?.includes('mos.ru')) {
                chrome.tabs.sendMessage(tabs[0].id, message).catch(() => {});
            }
        });
    }

    // --- 2. АВТОСОХРАНЕНИЕ ТУМБЛЕРОВ ---
    toggles.forEach(key => {
        if (uiElements[key]) {
            uiElements[key].addEventListener('change', (e) => {
                const isChecked = e.target.checked;
                const settings = { [key]: isChecked };
                if (isChecked && key === 'homeworkMode') {
                    Object.assign(settings, { homeworkAssignmentMode: false, materialAssignmentMode: false });
                } else if (isChecked && ['homeworkAssignmentMode', 'materialAssignmentMode'].includes(key)) {
                    settings.homeworkMode = false;
                }
                for (const [name, enabled] of Object.entries(settings)) {
                    if (uiElements[name]) uiElements[name].checked = enabled;
                }
                chrome.storage.sync.set(settings, () => {
                    if (chrome.runtime.lastError) return showToast('❌ Не удалось сохранить настройки');
                    showToast();
                    notifyContentScript({ action: 'updateSettings', settings });
                });
            });
        }
    });

    // --- УТИЛИТЫ И КНОПКИ ---
    document.getElementById('resetArchBtn')?.addEventListener('click', () => {
        if (confirm('Внимание! Это удалит все скрытые элементы. Продолжить?')) {
            notifyContentScript({ action: 'resetDesign' });
            showToast("✅ Дизайн сброшен");
        }
    });

    document.getElementById('btn-guide')?.addEventListener('click', () => { 
        const url = chrome.runtime.getURL("guide.html");
        if (desktop) window.location.assign(url);
        else chrome.tabs.create({ url });
    });
    
    document.getElementById('btn-trophies')?.addEventListener('click', () => { 
        notifyContentScript({ action: 'showTrophies' }); 
    });

    const assignmentDescription = document.getElementById('assignmentDescription');
    const saveAssignmentDescription = document.getElementById('saveAssignmentDescription');
    if (assignmentDescription && saveAssignmentDescription) {
        chrome.storage.local.get(['assignmentDescription'], data => {
            assignmentDescription.value = data.assignmentDescription || '';
        });

        saveAssignmentDescription.addEventListener('click', () => {
            const description = assignmentDescription.value.trim();
            if (!description) {
                showToast('⚠️ Введите описание задания');
                assignmentDescription.focus();
                return;
            }
            chrome.storage.local.set({ assignmentDescription: description }, () => {
                if (chrome.runtime.lastError) {
                    showToast('❌ Не удалось сохранить описание');
                    return;
                }
                showToast('✅ Описание задания сохранено');
            });
        });
    }
});
