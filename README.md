
# Revise

Revise is a Manifest V3 Chrome extension for capturing page regions, organizing screenshots locally, exporting them to DOCX, and creating optional AI notes and research briefs from selected captures.

## AI features

1. Use Node.js 20 or newer.
2. Start the backend for local development:

   ```sh
   npm start
   ```

   Optional server settings are `PORT` (defaults to `3000`), `HOST` (defaults to `127.0.0.1`), `AI_API_ALLOWED_HOSTS` (defaults to `api.openai.com`), and `ALLOWED_EXTENSION_ORIGINS`.
3. In Chrome, open `chrome://extensions`, enable Developer mode, and choose **Load unpacked** to select this directory.
4. Open the extension's **AI settings** page. Enter your provider's API base URL, model, and API key, then choose **Test AI connection**. The default provider URL and model are in `config.js`.
5. Capture one or more screenshots, select up to five captures in the popup, and check the consent box to use AI. Choose **Summarize selected captures** for a brief, or enable **Add an AI heading and key points** and choose **Export with AI insights** to put per-screenshot notes into the DOCX. Leave the AI option off for image-only export without an AI request.

The extension's backend URL is fixed in `config.js`; it defaults to `http://127.0.0.1:3000` for local development. Before publishing, set `BACKEND_BASE_URL` to your deployed HTTPS backend URL and update its allowed extension origin. Users do not need to run a server once the extension points to your deployed service.

The provider API key is stored in the user's local Chrome extension storage and sent with AI requests to the configured Revise backend. The backend uses it for that provider request and does not persist it. Protect the connection with HTTPS. The backend only calls exact HTTPS hostnames listed in `AI_API_ALLOWED_HOSTS`; add custom provider hosts to that server-side setting. Provider APIs must support the OpenAI Responses API request format. AI-generated notes can be inaccurate, so review them before relying on or sharing the document.

Before exposing a hosted backend publicly, add authentication and rate limiting, and publish an appropriate privacy policy. CORS origin checks are not authentication.

## Tests

Run backend validation tests with:

```sh
npm test
```

## Extension permissions

The capture toolbar is injected into web pages and calls `chrome.tabs.captureVisibleTab` after a selection is made. `activeTab` alone is not sufficient for that page-injected toolbar flow: Chrome grants it after the user invokes the extension action, not when they click the injected page control. The extension therefore requests `<all_urls>` host access. Reload the unpacked extension and accept the updated site-access permission before testing captures. Review whether to replace this broad access with an action-triggered capture flow before publishing.
