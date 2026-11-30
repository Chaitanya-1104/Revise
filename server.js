const http = require('node:http');

const MAX_BODY_BYTES = 32 * 1024 * 1024;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_IMAGES = 5;

function getAllowedOrigins(configuredOrigin) {
  return configuredOrigin
    ? configuredOrigin.split(',').map((origin) => origin.trim()).filter(Boolean)
    : null;
}

function isAllowedOrigin(origin, configuredOrigins) {
  if (!origin) return true;
  if (configuredOrigins) return configuredOrigins.includes(origin);
  try {
    const url = new URL(origin);
    return url.protocol === 'chrome-extension:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  } catch {
    return false;
  }
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    let bodyBytes = 0;
    let oversized = false;
    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      if (oversized) return;
      bodyBytes += Buffer.byteLength(chunk);
      if (bodyBytes > MAX_BODY_BYTES) {
        oversized = true;
        reject(Object.assign(new Error('Request body is too large.'), { statusCode: 413 }));
        return;
      }
      body += chunk;
    });
    request.on('end', () => {
      if (oversized) return;
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(Object.assign(new Error('Request must contain valid JSON.'), { statusCode: 400 }));
      }
    });
    request.on('error', reject);
  });
}

function validateImages(images) {
  if (!Array.isArray(images) || images.length === 0 || images.length > MAX_IMAGES) {
    throw Object.assign(new Error(`Provide between 1 and ${MAX_IMAGES} screenshots.`), { statusCode: 400 });
  }

  return images.map((image) => {
    if (typeof image !== 'string') {
      throw Object.assign(new Error('Each screenshot must be a PNG data URL.'), { statusCode: 400 });
    }
    const match = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(image);
    if (!match) {
      throw Object.assign(new Error('Each screenshot must be a valid PNG data URL.'), { statusCode: 400 });
    }
    const bytes = Buffer.from(match[1], 'base64');
    const hasPngSignature = bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
    if (!hasPngSignature) {
      throw Object.assign(new Error('Each screenshot must contain PNG image data.'), { statusCode: 400 });
    }
    if (bytes.length > MAX_IMAGE_BYTES) {
      throw Object.assign(new Error('Each screenshot must be smaller than 4 MB.'), { statusCode: 413 });
    }
    return image;
  });
}

function extractOutputText(result) {
  if (typeof result.output_text === 'string') return result.output_text.trim();
  const pieces = (result.output || []).flatMap((item) => item.content || [])
    .filter((item) => item.type === 'output_text' && typeof item.text === 'string')
    .map((item) => item.text);
  return pieces.join('\n').trim();
}

function parseImageInsights(text, expectedCount) {
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    throw new Error('The AI provider returned invalid image notes. Please try again.');
  }

  if (!result || !Array.isArray(result.items) || result.items.length !== expectedCount) {
    throw new Error('The AI provider returned an incomplete set of image notes. Please try again.');
  }

  return result.items.map((item, index) => {
    if (!item || typeof item.title !== 'string' || !Array.isArray(item.points)) {
      throw new Error(`The AI provider returned invalid notes for screenshot ${index + 1}.`);
    }
    const title = item.title.trim();
    const points = item.points
      .filter((point) => typeof point === 'string')
      .map((point) => point.trim())
      .filter(Boolean)
      .slice(0, 4);
    if (!title || points.length < 1) {
      throw new Error(`The AI provider returned incomplete notes for screenshot ${index + 1}.`);
    }
    return { title: title.slice(0, 160), points: points.map((point) => point.slice(0, 300)) };
  });
}

function validateProviderConfig(payload, allowedApiHosts) {
  const { apiUrl, model, apiKey } = payload || {};
  if (typeof apiUrl !== 'string' || apiUrl.length > 2048) {
    throw Object.assign(new Error('Provide a valid AI API base URL.'), { statusCode: 400 });
  }
  let url;
  try {
    url = new URL(apiUrl);
  } catch {
    throw Object.assign(new Error('Provide a valid AI API base URL.'), { statusCode: 400 });
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw Object.assign(new Error('The AI API URL must use HTTPS and must not contain credentials, a query, or a fragment.'), { statusCode: 400 });
  }
  if (!allowedApiHosts.has(url.hostname.toLowerCase())) {
    throw Object.assign(new Error('This AI API host is not enabled on the backend.'), { statusCode: 403 });
  }
  if (typeof model !== 'string' || !model.trim() || model.length > 200) {
    throw Object.assign(new Error('Provide a model name of 200 characters or fewer.'), { statusCode: 400 });
  }
  if (typeof apiKey !== 'string' || !apiKey.trim() || apiKey.length > 4096) {
    throw Object.assign(new Error('Provide a valid AI provider API key.'), { statusCode: 400 });
  }
  const basePath = url.pathname.replace(/\/+$/, '') || '/v1';
  url.pathname = basePath.endsWith('/responses') ? basePath : `${basePath}/responses`;
  return { endpoint: url, model: model.trim(), apiKey };
}

async function callProvider({ payload, prompt, images = [], detail = 'low', allowedApiHosts, fetchImpl }) {
  const { endpoint, model, apiKey } = validateProviderConfig(payload, allowedApiHosts);
  const content = [
    { type: 'input_text', text: prompt },
    ...images.map((image_url) => ({ type: 'input_image', image_url, detail }))
  ];
  let providerResponse;
  try {
    providerResponse = await fetchImpl(endpoint.toString(), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(60_000),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model,
        input: [{ role: 'user', content }],
        max_output_tokens: 700
      })
    });
  } catch (error) {
    if (error.name === 'TimeoutError') {
      throw Object.assign(new Error('AI provider request timed out.'), { statusCode: 504 });
    }
    throw Object.assign(new Error(`Could not connect to the AI provider: ${error.message}`), { statusCode: 502 });
  }
  const providerResult = await providerResponse.json().catch(() => ({}));
  if (!providerResponse.ok) {
    console.error('AI provider request failed with status', providerResponse.status);
    throw Object.assign(
      new Error(providerResult.error?.message || `AI provider returned HTTP ${providerResponse.status}.`),
      { statusCode: providerResponse.status >= 500 ? 502 : 400 }
    );
  }
  const outputText = extractOutputText(providerResult);
  if (!outputText) {
    throw Object.assign(new Error('The AI provider returned an empty response.'), { statusCode: 502 });
  }
  return outputText;
}

function createServer({
  fetchImpl = fetch,
  allowedOrigin,
  allowedApiHosts = 'api.openai.com'
} = {}) {
  const configuredOrigins = getAllowedOrigins(allowedOrigin);
  const apiHosts = new Set(allowedApiHosts.split(',').map((host) => host.trim().toLowerCase()).filter(Boolean));
  return http.createServer(async (request, response) => {
    const origin = request.headers.origin;
    if (!isAllowedOrigin(origin, configuredOrigins)) {
      response.writeHead(403, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: 'This origin is not allowed.' }));
      return;
    }
    if (origin) {
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Vary', 'Origin');
      response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
    if (request.method === 'OPTIONS') {
      response.writeHead(204);
      response.end();
      return;
    }
    if (request.method === 'GET' && request.url === '/health') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ ok: true }));
      return;
    }
    const isSummaryRequest = request.method === 'POST' && request.url === '/api/summarize';
    const isInsightsRequest = request.method === 'POST' && request.url === '/api/insights';
    const isTestRequest = request.method === 'POST' && request.url === '/api/test-connection';
    if (!isSummaryRequest && !isInsightsRequest && !isTestRequest) {
      response.writeHead(404, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: 'Not found.' }));
      return;
    }

    try {
      const payload = await readJson(request);
      if (isTestRequest) {
        await callProvider({
          payload,
          prompt: 'Reply with the words "Connection successful".',
          allowedApiHosts: apiHosts,
          fetchImpl
        });
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ ok: true, message: 'AI provider connection successful.' }));
        return;
      }

      const images = validateImages(payload.images);
      const isInsightsRequest = request.url === '/api/insights';
      const prompt = isSummaryRequest
        ? 'Create a concise research brief from these browser screenshot captures. Describe the shared topic, extract visible key points, and list useful follow-up questions or actions. Do not invent illegible details. Use clear headings and only include information supported by the screenshots.'
        : `For each screenshot, write a short descriptive title and 2-4 concise key points grounded only in visible content. Preserve screenshot order. Do not infer illegible details. Return only valid JSON in this exact shape: {"items":[{"title":"...","points":["...","..."]}]} with exactly ${images.length} items.`;
      const outputText = await callProvider({
        payload,
        prompt,
        images,
        detail: isInsightsRequest ? 'high' : 'low',
        allowedApiHosts: apiHosts,
        fetchImpl
      });
      const result = isSummaryRequest
        ? { summary: outputText }
        : { items: parseImageInsights(outputText, images.length) };
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(result));
    } catch (error) {
      const statusCode = error.statusCode || 500;
      if (statusCode >= 500) console.error('AI summary request failed:', error.message);
      if (!response.headersSent && !response.destroyed) {
        response.writeHead(statusCode, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ error: error.message || 'AI summary request failed.' }));
      }
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  const server = createServer({
    allowedOrigin: process.env.ALLOWED_EXTENSION_ORIGINS,
    allowedApiHosts: process.env.AI_API_ALLOWED_HOSTS || 'api.openai.com'
  });
  server.listen(port, host, () => {
    console.log(`Revise AI backend listening on http://${host}:${port}`);
  });
}

module.exports = {
  callProvider,
  createServer,
  extractOutputText,
  parseImageInsights,
  validateImages,
  validateProviderConfig
};
