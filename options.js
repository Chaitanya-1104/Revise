document.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('settings-form');
    const backendUrlInput = document.getElementById('backend-url');
    const apiUrlInput = document.getElementById('ai-api-url');
    const modelInput = document.getElementById('ai-model');
    const apiKeyInput = document.getElementById('ai-api-key');
    const saveButton = document.getElementById('save-settings');
    const testButton = document.getElementById('test-connection');
    const statusEl = document.getElementById('status');
    const defaults = {
        aiApiUrl: REVISE_CONFIG.DEFAULT_AI_API_URL,
        aiModel: REVISE_CONFIG.DEFAULT_AI_MODEL,
        aiApiKey: ''
    };

    backendUrlInput.value = REVISE_CONFIG.BACKEND_BASE_URL;
    chrome.storage.local.get(defaults, (result) => {
        if (chrome.runtime.lastError) {
            showStatus(`Could not load settings: ${chrome.runtime.lastError.message}`, 'error');
            return;
        }
        apiUrlInput.value = result.aiApiUrl || defaults.aiApiUrl;
        modelInput.value = result.aiModel || defaults.aiModel;
        apiKeyInput.value = result.aiApiKey || '';
    });

    form.addEventListener('submit', (event) => {
        event.preventDefault();
        let settings;
        try {
            settings = readFormSettings();
        } catch (error) {
            showStatus(error.message, 'error');
            return;
        }
        saveSettings(settings, () => showStatus('AI settings saved in this browser.', 'success'));
    });

    testButton.addEventListener('click', async () => {
        let settings;
        try {
            settings = readFormSettings();
        } catch (error) {
            showStatus(error.message, 'error');
            return;
        }

        setBusy(true);
        showStatus('Testing the AI provider connection…');
        try {
            const response = await fetch(new URL('/api/test-connection', REVISE_CONFIG.BACKEND_BASE_URL), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(settings)
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(result.error || `Backend returned HTTP ${response.status}.`);
            }
            showStatus(result.message || 'AI provider connection successful.', 'success');
        } catch (error) {
            showStatus(`Connection failed: ${error.message}`, 'error');
        } finally {
            setBusy(false);
        }
    });

    function readFormSettings() {
        let apiUrl;
        try {
            apiUrl = new URL(apiUrlInput.value.trim());
        } catch {
            throw new Error('Enter a valid AI API base URL.');
        }
        if (apiUrl.protocol !== 'https:' || apiUrl.username || apiUrl.password ||
            apiUrl.search || apiUrl.hash) {
            throw new Error('The AI API URL must be HTTPS and must not contain credentials, a query, or a fragment.');
        }

        const model = modelInput.value.trim();
        const apiKey = apiKeyInput.value.trim();
        if (!model) throw new Error('Enter a model name.');
        if (model.length > 200) throw new Error('Model name must be 200 characters or fewer.');
        if (!apiKey) throw new Error('Enter your AI provider API key.');
        if (apiKey.length > 4096) throw new Error('API key is too long.');
        const apiPath = apiUrl.pathname.replace(/\/+$/, '') || '/v1';
        return { apiUrl: apiUrl.origin + apiPath, model, apiKey };
    }

    function saveSettings(settings, onSaved) {
        chrome.storage.local.set(settings, () => {
            if (chrome.runtime.lastError) {
                showStatus(`Could not save settings: ${chrome.runtime.lastError.message}`, 'error');
                return;
            }
            onSaved();
        });
    }

    function showStatus(message, kind = '') {
        statusEl.textContent = message;
        statusEl.dataset.kind = kind;
    }

    function setBusy(busy) {
        saveButton.disabled = busy;
        testButton.disabled = busy;
    }
});
