const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const {
  createServer,
  extractOutputText,
  parseImageInsights,
  validateImages,
  validateProviderConfig
} = require('./server');
const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1ioAAAAASUVORK5CYII=';
const providerSettings = {
  apiUrl: 'https://api.openai.com/v1',
  model: 'gpt-4.1-mini',
  apiKey: 'test-key'
};

let server;
let baseUrl;

before(async () => {
  server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test('health endpoint reports a ready backend', async () => {
  const response = await fetch(`${baseUrl}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
});

test('AI endpoint rejects missing provider credentials', async () => {
  const response = await fetch(`${baseUrl}/api/summarize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ images: [tinyPng] })
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /AI API base URL/);
});

test('summary endpoint sends selected images to the provider and returns its brief', async () => {
  let providerRequest;
  const configuredServer = createServer({
    fetchImpl: async (url, options) => {
      providerRequest = { url, options };
      return new Response(JSON.stringify({ output_text: 'A concise research brief.' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  });
  await new Promise((resolve) => configuredServer.listen(0, '127.0.0.1', resolve));
  const configuredUrl = `http://127.0.0.1:${configuredServer.address().port}`;

  try {
    const response = await fetch(`${configuredUrl}/api/summarize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...providerSettings, images: [tinyPng] })
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { summary: 'A concise research brief.' });
    assert.equal(providerRequest.url, 'https://api.openai.com/v1/responses');
    assert.equal(providerRequest.options.headers.Authorization, 'Bearer test-key');
    assert.equal(JSON.parse(providerRequest.options.body).input[0].content.length, 2);
  } finally {
    await new Promise((resolve, reject) => configuredServer.close((error) => error ? reject(error) : resolve()));
  }
});

test('insights endpoint returns ordered, validated notes for each screenshot', async () => {
  let providerRequest;
  const configuredServer = createServer({
    fetchImpl: async (url, options) => {
      providerRequest = { url, options };
      return new Response(JSON.stringify({
        output_text: JSON.stringify({
          items: [
            { title: 'Dashboard', points: ['Shows weekly activity.', 'Highlights recent changes.'] },
            { title: 'Settings', points: ['Contains privacy controls.'] }
          ]
        })
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  });
  await new Promise((resolve) => configuredServer.listen(0, '127.0.0.1', resolve));
  const configuredUrl = `http://127.0.0.1:${configuredServer.address().port}`;

  try {
    const response = await fetch(`${configuredUrl}/api/insights`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...providerSettings, images: [tinyPng, tinyPng] })
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      items: [
        { title: 'Dashboard', points: ['Shows weekly activity.', 'Highlights recent changes.'] },
        { title: 'Settings', points: ['Contains privacy controls.'] }
      ]
    });
    assert.match(JSON.parse(providerRequest.options.body).input[0].content[0].text, /exactly 2 items/);
  } finally {
    await new Promise((resolve, reject) => configuredServer.close((error) => error ? reject(error) : resolve()));
  }
});

test('test connection uses the supplied provider settings', async () => {
  let providerRequest;
  const configuredServer = createServer({
    fetchImpl: async (url, options) => {
      providerRequest = { url, options };
      return new Response(JSON.stringify({ output_text: 'Connection successful.' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  });
  await new Promise((resolve) => configuredServer.listen(0, '127.0.0.1', resolve));
  const configuredUrl = `http://127.0.0.1:${configuredServer.address().port}`;

  try {
    const response = await fetch(`${configuredUrl}/api/test-connection`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(providerSettings)
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      ok: true,
      message: 'AI provider connection successful.'
    });
    assert.equal(providerRequest.url, 'https://api.openai.com/v1/responses');
  } finally {
    await new Promise((resolve, reject) => configuredServer.close((error) => error ? reject(error) : resolve()));
  }
});

test('validates screenshot count and PNG data URLs', () => {
  assert.throws(() => validateImages([]), /between 1 and 5/);
  assert.throws(() => validateImages(['not-an-image']), /valid PNG/);
  assert.throws(() => validateImages(['data:image/png;base64,aGVsbG8=']), /PNG image data/);
  assert.deepEqual(validateImages([tinyPng]), [tinyPng]);
});

test('restricts provider URL to explicitly allowed HTTPS hosts', () => {
  assert.throws(
    () => validateProviderConfig({ ...providerSettings, apiUrl: 'http://api.openai.com/v1' }, new Set(['api.openai.com'])),
    /must use HTTPS/
  );
  assert.throws(
    () => validateProviderConfig({ ...providerSettings, apiUrl: 'https://127.0.0.1:8080/v1' }, new Set(['api.openai.com'])),
    /host is not enabled/
  );
  assert.equal(
    validateProviderConfig(providerSettings, new Set(['api.openai.com'])).endpoint.href,
    'https://api.openai.com/v1/responses'
  );
});

test('extracts text from both Responses API output shapes', () => {
  assert.equal(extractOutputText({ output_text: '  concise brief  ' }), 'concise brief');
  assert.equal(extractOutputText({
    output: [{ content: [{ type: 'output_text', text: 'Brief from content.' }] }]
  }), 'Brief from content.');
});

test('requires image notes for each screenshot and limits their length', () => {
  assert.throws(() => parseImageInsights('{"items":[]}', 1), /incomplete set/);
  assert.throws(() => parseImageInsights('not JSON', 1), /invalid image notes/);
  assert.deepEqual(
    parseImageInsights(JSON.stringify({
      items: [{ title: '  Caption  ', points: [' point ', '', 'second', 'third', 'extra'] }]
    }), 1),
    [{ title: 'Caption', points: ['point', 'second', 'third', 'extra'] }]
  );
});
