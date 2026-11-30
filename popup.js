document.addEventListener('DOMContentLoaded', function () {
    const listEl = document.getElementById('screenshot-list');
    const downloadBtn = document.getElementById('download-docx');
    const summarizeBtn = document.getElementById('summarize-captures');
    const settingsBtn = document.getElementById('open-settings');
    const consentEl = document.getElementById('ai-consent');
    const aiExportEl = document.getElementById('ai-export-insights');
    const aiResultEl = document.getElementById('ai-result');
    const countEl = document.getElementById('selection-count');
    let selected = {};
    let isSummarizing = false;
    let isExporting = false;
    let totalCaptureCount = 0;
    let settingsLoaded = false;

    // --------------- render thumbnails ---------------
    function renderStacks(stacks) {
        listEl.innerHTML = '';
        const dates = Object.keys(stacks).sort((a, b) => b.localeCompare(a));
        totalCaptureCount = dates.reduce((total, dateKey) => total + stacks[dateKey].length, 0);

        if (dates.length === 0) {
            listEl.innerHTML = `
                <div class="empty-state">
                    <svg width="48" height="48" viewBox="0 0 24 24" fill="none">
                        <rect x="3" y="3" width="18" height="18" rx="3" stroke="#9ca3af" stroke-width="1.5"/>
                        <circle cx="8.5" cy="8.5" r="1.5" fill="#9ca3af"/>
                        <path d="M21 15l-5-5L5 21" stroke="#9ca3af" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
                    </svg>
                    <p>No captures yet.<br/>Click "Select Area" on any page to start.</p>
                </div>`;
            countEl.textContent = '';
            downloadBtn.disabled = true;
            return;
        }

        downloadBtn.disabled = false;

        dates.forEach(dateKey => {
            const group = stacks[dateKey];
            const count = group.length;

            const hdr = document.createElement('div');
            hdr.className = 'stack-date';
            hdr.innerHTML = `${dateKey} <span class="count">${count}</span>`;
            listEl.appendChild(hdr);

            const row = document.createElement('div');
            row.className = 'thumb-row';

            group.forEach(entry => {
                const img = document.createElement('img');
                img.src = entry.dataUrl;
                img.title = entry.filename;
                img.dataset.date = dateKey;
                img.dataset.id = entry.id;
                img.addEventListener('click', () => {
                    img.classList.toggle('selected');
                    const key = img.dataset.date;
                    const id = img.dataset.id;
                    selected[key] = selected[key] || new Set();
                    if (img.classList.contains('selected')) {
                        selected[key].add(id);
                    } else {
                        selected[key].delete(id);
                        if (selected[key].size === 0) delete selected[key];
                    }
                    updateCount();
                    consentEl.checked = false;
                    aiResultEl.style.display = 'none';
                });
                row.appendChild(img);
            });

            listEl.appendChild(row);
        });

        updateCount();
    }

    // --------------- selection counter ---------------
    function updateCount() {
        const activeDates = Object.keys(selected).filter(k => selected[k].size > 0);
        const activeCount = activeDates.reduce((sum, k) => sum + selected[k].size, 0);
        if (activeCount === 0) {
            countEl.textContent = aiExportEl.checked
                ? 'Select 1–5 captures to include AI notes.'
                : 'Tip: Click images to select them for export';
        } else if (activeCount > 5) {
            countEl.textContent = 'AI features support up to 5 selected captures.';
        } else {
            countEl.innerHTML = `<span>${activeCount}</span> capture${activeCount > 1 ? 's' : ''} selected`;
        }
        summarizeBtn.disabled = activeCount === 0 || activeCount > 5 ||
            !consentEl.checked || isSummarizing || isExporting || !settingsLoaded;
        downloadBtn.disabled = totalCaptureCount === 0 || isExporting || isSummarizing ||
            (aiExportEl.checked && (activeCount === 0 || activeCount > 5 || !consentEl.checked || !settingsLoaded));
        aiExportEl.disabled = isExporting || isSummarizing;
        consentEl.disabled = isExporting || isSummarizing;
        listEl.style.pointerEvents = isExporting || isSummarizing ? 'none' : '';
        if (!isExporting) {
            downloadBtn.textContent = aiExportEl.checked ? 'Export with AI insights' : 'Export as Document';
        }
    }

    // load stacks from storage
    chrome.storage.local.get({ stacks: {} }, (result) => {
        if (chrome.runtime.lastError) {
            aiResultEl.textContent = `Could not load extension settings: ${chrome.runtime.lastError.message}`;
            aiResultEl.style.display = 'block';
            settingsLoaded = false;
        } else {
            settingsLoaded = true;
        }
        renderStacks((result && result.stacks) || {});
    });

    settingsBtn.addEventListener('click', () => {
        chrome.runtime.openOptionsPage(() => {
            if (chrome.runtime.lastError) {
                aiResultEl.textContent = `Could not open AI settings: ${chrome.runtime.lastError.message}`;
                aiResultEl.style.display = 'block';
            }
        });
    });

    consentEl.addEventListener('change', updateCount);
    aiExportEl.addEventListener('change', () => {
        consentEl.checked = false;
        aiResultEl.style.display = 'none';
        updateCount();
    });
    summarizeBtn.addEventListener('click', () => {
        const activeCount = Object.values(selected).reduce((sum, ids) => sum + ids.size, 0);
        if (activeCount === 0 || !consentEl.checked || isSummarizing) return;

        aiResultEl.textContent = 'Creating your brief…';
        aiResultEl.style.display = 'block';
        isSummarizing = true;
        updateCount();
        summarizeBtn.textContent = 'Working…';

        const selectedForBg = Object.fromEntries(
            Object.entries(selected).map(([date, ids]) => [date, Array.from(ids)])
        );
        chrome.runtime.sendMessage(
            { action: 'summarizeCaptures', selected: selectedForBg },
            (response) => {
                isSummarizing = false;
                consentEl.checked = false;
                updateCount();
                summarizeBtn.textContent = '✨ Summarize selected captures';
                if (chrome.runtime.lastError) {
                    aiResultEl.textContent = `AI request failed: ${chrome.runtime.lastError.message}`;
                } else if (!response || !response.ok) {
                    aiResultEl.textContent = `AI request failed: ${response && response.error ? response.error : 'No response from the extension.'}`;
                } else {
                    aiResultEl.textContent = response.summary;
                }
            }
        );
    });

    // --------------- download button — delegate to background worker ---------------
    downloadBtn.addEventListener('click', () => {
        const includeInsights = aiExportEl.checked;
        const activeCount = Object.values(selected).reduce((sum, ids) => sum + ids.size, 0);
        if (includeInsights && (activeCount === 0 || activeCount > 5 || !consentEl.checked)) {
            return;
        }

        const selectedForBg = Object.fromEntries(
            Object.entries(selected).map(([date, ids]) => [date, Array.from(ids)])
        );
        const hasSelection = Object.keys(selectedForBg).length > 0;
        isExporting = true;
        updateCount();

        chrome.storage.local.get({ stacks: {} }, (result) => {
            if (chrome.runtime.lastError) {
                isExporting = false;
                aiResultEl.textContent = `Export failed: ${chrome.runtime.lastError.message}`;
                aiResultEl.style.display = 'block';
                updateCount();
                return;
            }
            const stacks = result.stacks || {};
            if (Object.keys(stacks).length === 0) {
                isExporting = false;
                aiResultEl.textContent = 'There are no captures available to export.';
                aiResultEl.style.display = 'block';
                updateCount();
                return;
            }

            // Count how many images will be included
            const dateKeys = Object.keys(stacks).sort((a, b) => b.localeCompare(a));
            let count = 0;
            for (const dk of dateKeys) {
                for (const entry of stacks[dk]) {
                    if (!hasSelection || (selectedForBg[dk] && selectedForBg[dk].includes(entry.id))) count++;
                }
            }
            if (count === 0) {
                isExporting = false;
                aiResultEl.textContent = 'The selected captures are no longer available.';
                aiResultEl.style.display = 'block';
                updateCount();
                return;
            }

            downloadBtn.disabled = true;
            downloadBtn.textContent = includeInsights ? 'Adding AI notes…' : 'Building…';
            downloadBtn.classList.add('building');
            aiResultEl.style.display = 'none';

            chrome.runtime.sendMessage(
                { action: 'buildDocx', selected: selectedForBg, includeInsights },
                (response) => {
                    downloadBtn.classList.remove('building');
                    isExporting = false;
                    if (chrome.runtime.lastError) {
                        aiResultEl.textContent = `Export failed: ${chrome.runtime.lastError.message}`;
                    } else if (response && response.error) {
                        aiResultEl.textContent = `Export failed: ${response.error}`;
                    } else if (response && response.ok) {
                        consentEl.checked = false;
                        updateCount();
                        downloadBtn.textContent = '✓ Downloaded';
                        setTimeout(updateCount, 2500);
                    }
                    if (!response || !response.ok || chrome.runtime.lastError) {
                        aiResultEl.style.display = 'block';
                        updateCount();
                    }
                }
            );
        });
    });

});
