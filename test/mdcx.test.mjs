import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Readable } from 'node:stream';
import { MdcxClient, normalizeMdcxMediaPath } from '../lib/mdcx.js';
import { apply } from '../index.js';

const API = '/plugins/dsh-media-shelf/api';
const API_KEY = 'test-mdcx-key-123456';
const API_KEY_B64 = Buffer.from(API_KEY, 'utf8').toString('base64url');

const RAW_CONFIG = {
  media_path: '/media',
  success_output_folder: 'JAV_output',
  failed_output_folder: 'failed',
  extrafanart_folder: 'extrafanart_copy',
  softlink_path: 'softlink',
  thread_number: 10,
  main_mode: 1,
  read_mode: 1,
  update_mode: 1,
  soft_link: false,
  auto_link: false,
  use_proxy: false,
  show_poster: true,
  emby_on: false,
  success_file_move: true,
  failed_file_move: true,
  success_file_rename: true,
  del_empty_folder: false,
  folder_name: 'actor/number',
  naming_file: 'number',
  naming_media: 'number title',
  mark_fixed: 'not_fixed',
  server_type: 'emby',
  api_key: 'SECRET-EMBY-API-KEY',
  theporndb_api_token: 'SECRET-TPDB-TOKEN',
  javdb: 'SECRET-JAVDB-COOKIE',
  javbus: { cookie: 'SECRET-JAVBUS' },
  proxy: 'http://proxyuser:proxypass@proxy.example:8080',
  translate_config: { llm_api_key: 'SECRET-LLM-KEY' },
  emby_url: 'http://internal-emby.example:8096',
};

async function startMockMdcx() {
  const state = { requests: [], putBodies: [], singleBodies: [], scrapeCount: 0, delayScrape: false };
  const send = (res, status, payload, delay = 0) => {
    setTimeout(() => {
      if (res.destroyed || res.writableEnded) return;
      try {
        res.statusCode = status;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(payload));
      } catch { /* connection closed by a timeout test */ }
    }, delay);
  };
  const server = http.createServer(async (req, res) => {
    let rawBody = '';
    for await (const chunk of req) rawBody += chunk;
    const url = new URL(req.url, 'http://127.0.0.1');
    const record = {
      method: req.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body: rawBody ? JSON.parse(rawBody) : undefined,
      apiKey: req.headers['x-api-key'],
    };
    state.requests.push(record);
    if (req.headers['x-api-key'] !== API_KEY) {
      return send(res, 401, { detail: 'Invalid API Key' });
    }
    if (url.pathname === '/api/v1/ws/connections') {
      return send(res, 200, { active_connections: 2, connections: [] });
    }
    if (url.pathname === '/api/v1/config/' && req.method === 'GET') return send(res, 200, RAW_CONFIG);
    if (url.pathname === '/api/v1/config/' && req.method === 'PUT') {
      state.putBodies.push(record.body);
      return send(res, 200, record.body);
    }
    if (url.pathname === '/api/v1/files/list') {
      const path = url.searchParams.get('path');
      if (path === '/media/forbidden') return send(res, 403, { detail: '服务器禁止访问指定的路径.' });
      return send(res, 200, {
        items: [
          { name: 'JAV_output', path: `${path}/JAV_output`, type: 'directory', size: null, last_modified: '2026-12-24T10:10:00', raw_extra: 'must not leak' },
          { name: 'movie.mp4', path: `${path}/movie.mp4`, type: 'file', size: 12345, last_modified: '2026-12-24T10:11:00' },
        ],
        total: 3,
      });
    }
    if (url.pathname === '/api/v1/legacy/sites') {
      return send(res, 200, {
        javbus: 'https://javbus.example/?token=SECRET-QUERY',
        other: 'https://user:pass@example.com/path',
        ignored: 5,
      });
    }
    if (url.pathname === '/api/v1/legacy/scrape' && req.method === 'POST') {
      state.scrapeCount += 1;
      return send(res, 200, { message: 'Scraping started.' }, state.delayScrape ? 180 : 0);
    }
    if (url.pathname === '/api/v1/legacy/scrape/single' && req.method === 'POST') {
      state.singleBodies.push(record.body);
      if (String(record.body?.url).includes('unsupported')) return send(res, 400, { detail: 'Unsupported URL' });
      return send(res, 200, { message: 'Single file scraping started.' });
    }
    return send(res, 404, { detail: 'Not Found' });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    state,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

test('MDCx client reads config/sites/files through headers and never leaks secrets', async () => {
  const mock = await startMockMdcx();
  try {
    const client = new MdcxClient({ baseUrl: mock.baseUrl, apiKey: API_KEY });
    assert.deepEqual(await client.test(), { activeConnections: 2 });

    const config = await client.getConfigSummary();
    assert.equal(config.sourceFieldCount, Object.keys(RAW_CONFIG).length);
    assert.equal(config.summary.media_path, '/media');
    assert.equal(config.summary.thread_number, 10);
    assert.equal(config.summary.use_proxy, false);
    const configText = JSON.stringify(config);
    for (const secret of ['SECRET-EMBY-API-KEY', 'SECRET-TPDB-TOKEN', 'SECRET-JAVDB-COOKIE', 'SECRET-JAVBUS', 'proxypass', 'SECRET-LLM-KEY', 'internal-emby.example', 'api_key', 'javbus', 'translate_config']) {
      assert.ok(!configText.includes(secret), `config summary must not contain ${secret}`);
    }

    const sites = await client.getSites();
    assert.deepEqual(Object.keys(sites).sort(), ['javbus', 'other']);
    assert.ok(!JSON.stringify(sites).includes('SECRET-QUERY'));
    assert.ok(!JSON.stringify(sites).includes('user:pass'));
    assert.ok(sites.other.startsWith('https://example.com/path'));
    assert.ok(sites.javbus.includes('***'));

    const listed = await client.listFiles();
    assert.equal(listed.path, '/media');
    assert.equal(listed.total, 3);
    assert.equal(listed.truncated, true);
    assert.equal(listed.items.length, 2);
    assert.deepEqual(listed.items[0], {
      name: 'JAV_output',
      path: '/media/JAV_output',
      type: 'directory',
      size: null,
      lastModified: '2026-12-24T10:10:00',
    });
    assert.equal(listed.items[1].size, 12345);
    assert.ok(!JSON.stringify(listed).includes('raw_extra'));
    assert.equal(mock.state.requests.at(-1).query.path, '/media');

    const nested = await client.listFiles({ path: '/media/JAV_output/' });
    assert.equal(nested.path, '/media/JAV_output');
    assert.equal(mock.state.requests.at(-1).query.path, '/media/JAV_output');

    for (const bad of ['/etc', '/mdcx-config', '/config', '/media/../etc', 'media', '/media\\..\\etc']) {
      assert.throws(() => normalizeMdcxMediaPath(bad), (error) => error.code === 'MDCX_PATH_FORBIDDEN' && error.status === 403, bad);
    }
    const before = mock.state.requests.length;
    await assert.rejects(client.listFiles({ path: '/etc' }), (error) => error.code === 'MDCX_PATH_FORBIDDEN');
    assert.equal(mock.state.requests.length, before, 'client-side path rejection must not send a request');
    await assert.rejects(client.listFiles({ path: '/media/forbidden' }), (error) => error.code === 'MDCX_FORBIDDEN' && error.status === 403);
    assert.ok(mock.state.requests.every((request) => request.apiKey === API_KEY));

    const wrongKey = 'wrong-secret-key-do-not-leak';
    await assert.rejects(new MdcxClient({ baseUrl: mock.baseUrl, apiKey: wrongKey }).getConfigSummary(), (error) => {
      return error.code === 'MDCX_UNAUTHORIZED' && !error.message.includes(wrongKey) && !error.message.includes(API_KEY);
    });
  } finally {
    await mock.close();
  }
});

test('MDCx writes require confirmation, PUT the complete config and never retry on timeout', async () => {
  const mock = await startMockMdcx();
  try {
    const client = new MdcxClient({ baseUrl: mock.baseUrl, apiKey: API_KEY });

    await assert.rejects(client.startScrape({ confirm: false }), (error) => error.code === 'CONFIRM_REQUIRED');
    assert.equal(mock.state.scrapeCount, 0);
    const scrape = await client.startScrape({ confirm: true });
    assert.equal(scrape.submitted, true);
    assert.match(scrape.note, /不代表已刮削完成/);
    assert.equal(mock.state.scrapeCount, 1);

    await assert.rejects(client.scrapeSingle({ path: '/media/movie.mp4', url: 'https://javdb.example/1', confirm: false }), (error) => error.code === 'CONFIRM_REQUIRED');
    await assert.rejects(client.scrapeSingle({ path: '/etc/passwd', url: 'https://javdb.example/1', confirm: true }), (error) => error.code === 'MDCX_PATH_FORBIDDEN');
    assert.equal(mock.state.singleBodies.length, 0);
    const single = await client.scrapeSingle({ path: '/media/movie.mp4', url: 'https://javdb.example/1', confirm: true });
    assert.equal(single.submitted, true);
    assert.equal(single.path, '/media/movie.mp4');
    assert.deepEqual(mock.state.singleBodies[0], { path: '/media/movie.mp4', url: 'https://javdb.example/1' });
    await assert.rejects(client.scrapeSingle({ path: '/media/movie.mp4', url: 'https://unsupported.example/1', confirm: true }), (error) => error.code === 'MDCX_BAD_REQUEST' && error.message.includes('Unsupported URL'));
    assert.equal(mock.state.singleBodies.length, 2, 'failed scrape_single must not be retried');

    await assert.rejects(client.updateConfig({ thread_number: 4 }, { confirm: false }), (error) => error.code === 'CONFIRM_REQUIRED');
    assert.equal(mock.state.putBodies.length, 0);
    await assert.rejects(client.updateConfig({ api_key: 'hacked' }, { confirm: true }), (error) => error.code === 'INVALID_ARGUMENT');
    await assert.rejects(client.updateConfig({ thread_number: 0 }, { confirm: true }), (error) => error.code === 'INVALID_ARGUMENT');
    assert.equal(mock.state.putBodies.length, 0);

    const updated = await client.updateConfig({ thread_number: 4, soft_link: true, folder_name: 'actor/number' }, { confirm: true });
    assert.deepEqual(updated.updated, ['thread_number', 'soft_link', 'folder_name']);
    assert.equal(updated.summary.thread_number, 4);
    assert.equal(mock.state.putBodies.length, 1);
    assert.deepEqual(mock.state.putBodies[0], { ...RAW_CONFIG, thread_number: 4, soft_link: true });
    const updatedText = JSON.stringify(updated);
    for (const secret of ['SECRET-EMBY-API-KEY', 'SECRET-TPDB-TOKEN', 'SECRET-JAVDB-COOKIE', 'SECRET-LLM-KEY', 'proxypass', 'api_key']) {
      assert.ok(!updatedText.includes(secret), `update result must not contain ${secret}`);
    }
    const requestsBefore = mock.state.requests.length;
    await assert.rejects(client.updateConfig({ thread_number: 3, folder_name: 'x' }, { confirm: false }), (error) => error.code === 'CONFIRM_REQUIRED');
    assert.equal(mock.state.requests.length, requestsBefore);

    mock.state.delayScrape = true;
    const impatient = new MdcxClient({ baseUrl: mock.baseUrl, apiKey: API_KEY, timeoutMs: 60 });
    const countBefore = mock.state.scrapeCount;
    await assert.rejects(impatient.startScrape({ confirm: true }), (error) => error.code === 'MDCX_TIMEOUT' && error.message.includes('不会自动重试'));
    assert.equal(mock.state.scrapeCount, countBefore + 1, 'timeout must not trigger another scrape request');
    await new Promise((resolve) => setTimeout(resolve, 200));
  } finally {
    await mock.close();
  }
});

test('MDCx WebSocket uses v1.mdcx plus browser-style key auth and redacts event data', async () => {
  class FakeWebSocket {
    static instances = [];
    static messages = [];
    static fail = false;
    constructor(url, protocols) {
      this.url = url;
      this.protocols = protocols;
      this.closed = false;
      this.closeCode = null;
      FakeWebSocket.instances.push(this);
      queueMicrotask(() => {
        if (FakeWebSocket.fail) {
          if (this.onerror) this.onerror(new Error(`handshake failed with ${API_KEY_B64}`));
          return;
        }
        if (this.onopen) this.onopen({});
        for (const message of FakeWebSocket.messages) {
          if (this.closed) break;
          if (this.onmessage) this.onmessage({ data: JSON.stringify(message) });
        }
      });
    }
    close(code) {
      this.closed = true;
      this.closeCode = code;
    }
  }
  FakeWebSocket.instances = [];
  FakeWebSocket.fail = false;
  FakeWebSocket.messages = [
    { type: 'connect', timestamp: '2026-12-24T13:49:06', message_id: 'm1', data: { status: 'connected' } },
    { type: 'progress', data: { progress: 3, total: 10, percentage: 30, description: `刮削中 ${API_KEY}` } },
    { type: 'notification', data: { title: '注意', content: 'Cookie: SECRET-CONTENT', level: 'info' } },
    { type: 'error', data: { error_code: 'E1', error_message: 'failed token=SECRET-TOKEN' } },
    { type: 'unknown_type', data: { secret: 'must be ignored' } },
    { type: 'status', data: { custom_value: 'hello', api_key: API_KEY } },
  ];

  const client = new MdcxClient({ baseUrl: 'http://mdcx.example:30892', apiKey: API_KEY, WebSocketImpl: FakeWebSocket });
  const result = await client.watchEvents({ durationSec: 30, maxEvents: 5 });
  assert.equal(result.connected, true);
  assert.equal(result.closedBy, 'max_events');
  assert.deepEqual(result.events.map((event) => event.type), ['connect', 'progress', 'notification', 'error', 'status']);
  const text = JSON.stringify(result);
  assert.ok(!text.includes(API_KEY));
  assert.ok(!text.includes(API_KEY_B64));
  assert.ok(!text.includes('SECRET-CONTENT'));
  assert.ok(!text.includes('SECRET-TOKEN'));
  assert.ok(result.events[1].data.description.includes('***'));
  assert.ok(result.events[2].data.content.includes('Cookie: ***'));
  assert.ok(result.events[3].data.errorMessage.includes('token=***'));
  const ws = FakeWebSocket.instances[0];
  assert.equal(ws.url, 'ws://mdcx.example:30892/api/v1/ws/');
  assert.deepEqual(ws.protocols, ['v1.mdcx', `base64.ws.key.${API_KEY_B64}`]);
  assert.equal(ws.closed, true);
  assert.equal(ws.closeCode, 1000);

  FakeWebSocket.fail = true;
  await assert.rejects(client.watchEvents({ durationSec: 10 }), (error) => {
    return error.code === 'MDCX_WS_ERROR' && !error.message.includes(API_KEY) && !error.message.includes(API_KEY_B64);
  });
});

function createHost(configRef, secretsRef) {
  let handler;
  const tools = {};
  const ctx = {
    logger: { warn() {}, info() {}, debug() {} },
    get(name) {
      if (name === 'credentials') {
        return {
          readRecord: async (key) => (secretsRef.current[key] ? { kind: 'api-key', key: secretsRef.current[key] } : null),
          modifyRecord: async (key, updater) => {
            const record = await updater(undefined);
            secretsRef.current[key] = record.key;
          },
          deleteRecord: async (key) => { delete secretsRef.current[key]; },
        };
      }
      if (name === 'configEditor') {
        return {
          edit: async (_entry, updater) => { configRef.current = await updater(configRef.current); },
        };
      }
      return undefined;
    },
    fiber: { entry: { id: 'dsh-media-shelf' } },
    inject(deps, callback) {
      if (deps.includes('webServer')) {
        callback({
          effect: (fn) => fn(),
          webServer: { register: (definition) => { handler = definition.handler; return () => {}; } },
        });
      }
      if (deps.includes('tools')) {
        callback({ effect: (fn) => fn(), tools: { register: (tool) => { tools[tool.name] = tool; return () => {}; } } });
      }
    },
  };
  apply(ctx, configRef.current);
  return { handler, tools };
}

async function callApi(handler, { method = 'GET', path, body } = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  req.method = method;
  req.url = `${API}${path}`;
  const res = {
    statusCode: 0,
    writableEnded: false,
    setHeader() {},
    end(data) {
      this.writableEnded = true;
      this.body = data ? JSON.parse(String(data)) : null;
    },
  };
  await handler(req, res, { principal: { kind: 'owner' } });
  return { status: res.statusCode, body: res.body };
}

test('MDCx host API saves credentials and mdcx tool exposes safe read/write actions', async () => {
  const mock = await startMockMdcx();
  const originalWebSocket = globalThis.WebSocket;
  try {
    const configRef = { current: { embyUrl: 'http://emby.example:8096' } };
    const secretsRef = { current: {} };
    const host = createHost(configRef, secretsRef);

    const initial = await callApi(host.handler, { path: '/status' });
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.body.mdcx, { url: '', hasKey: false, configured: false });
    assert.equal(host.tools.mdcx.name, 'mdcx');

    const tested = await callApi(host.handler, { method: 'POST', path: '/mdcx/test', body: { url: `${mock.baseUrl}/`, apiKey: API_KEY } });
    assert.equal(tested.status, 200);
    assert.deepEqual(tested.body.info, { activeConnections: 2 });
    assert.equal(configRef.current.mdcxUrl, undefined, 'test connection must not save config');
    assert.equal(secretsRef.current['dsh-media-shelf/mdcx'], undefined, 'test connection must not save key');
    assert.ok(!JSON.stringify(tested.body).includes(API_KEY));

    const saved = await callApi(host.handler, { method: 'POST', path: '/mdcx/save', body: { url: mock.baseUrl, apiKey: API_KEY } });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.body.mdcx, { url: mock.baseUrl, hasKey: true, configured: true });
    assert.equal(configRef.current.mdcxUrl, mock.baseUrl);
    assert.equal(configRef.current.embyUrl, 'http://emby.example:8096');
    assert.equal(secretsRef.current['dsh-media-shelf/mdcx'], API_KEY);
    assert.ok(!JSON.stringify(saved.body).includes(API_KEY));

    // A fresh instance after recomposition sees the saved MDCx URL/key and all tools.
    const reloaded = createHost(configRef, secretsRef);
    const status = await callApi(reloaded.handler, { path: '/status' });
    assert.equal(status.body.mdcx.configured, true);

    const configResult = await reloaded.tools.mdcx.execute({ action: 'config' }, {});
    assert.equal(configResult.ok, true);
    assert.equal(configResult.data.summary.media_path, '/media');
    const configText = JSON.stringify(configResult);
    for (const secret of [API_KEY, 'SECRET-EMBY-API-KEY', 'SECRET-TPDB-TOKEN', 'SECRET-JAVDB-COOKIE', 'SECRET-LLM-KEY', 'proxypass']) {
      assert.ok(!configText.includes(secret), `mdcx config tool must not leak ${secret}`);
    }

    const listed = await reloaded.tools.mdcx.execute({ action: 'list', path: '/media' }, {});
    assert.equal(listed.ok, true);
    assert.equal(listed.data.items.length, 2);
    const denied = await reloaded.tools.mdcx.execute({ action: 'list', path: '/etc' }, {});
    assert.equal(denied.ok, false);
    assert.match(denied.error, /\/media/);

    const scrapeBlocked = await reloaded.tools.mdcx.execute({ action: 'scrape' }, {});
    assert.equal(scrapeBlocked.ok, false);
    assert.match(scrapeBlocked.error, /confirm=true/);
    assert.equal(mock.state.scrapeCount, 0);
    const scraped = await reloaded.tools.mdcx.execute({ action: 'scrape', confirm: true }, {});
    assert.equal(scraped.ok, true);
    assert.equal(scraped.data.submitted, true);
    assert.equal(mock.state.scrapeCount, 1);

    const updated = await reloaded.tools.mdcx.execute({ action: 'update_config', changes: { thread_number: 8 }, confirm: true }, {});
    assert.equal(updated.ok, true);
    assert.deepEqual(updated.data.updated, ['thread_number']);
    assert.equal(mock.state.putBodies.length, 1);
    assert.equal(mock.state.putBodies[0].thread_number, 8);
    assert.equal(mock.state.putBodies[0].api_key, 'SECRET-EMBY-API-KEY');
    assert.ok(!JSON.stringify(updated).includes(API_KEY));
    const rejectedUpdate = await reloaded.tools.mdcx.execute({ action: 'update_config', changes: { api_key: 'new' }, confirm: true }, {});
    assert.equal(rejectedUpdate.ok, false);
    assert.equal(mock.state.putBodies.length, 1);

    class ToolWebSocket {
      static messages = [
        { type: 'connect', data: { status: 'connected' } },
        { type: 'progress', data: { progress: 1, total: 2, percentage: 50, description: 'working' } },
      ];
      constructor(url, protocols) {
        this.url = url;
        this.protocols = protocols;
        queueMicrotask(() => {
          if (this.onopen) this.onopen({});
          for (const message of ToolWebSocket.messages) {
            if (this.onmessage) this.onmessage({ data: JSON.stringify(message) });
          }
        });
      }
      close() { this.closed = true; }
    }
    globalThis.WebSocket = ToolWebSocket;
    const watched = await reloaded.tools.mdcx.execute({ action: 'watch_events', durationSec: 10, maxEvents: 2 }, {});
    assert.equal(watched.ok, true);
    assert.equal(watched.data.count, 2);
    assert.equal(watched.data.connected, true);

    const cleared = await callApi(reloaded.handler, { method: 'POST', path: '/mdcx/save', body: { url: mock.baseUrl, clearKey: true } });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.mdcx.hasKey, false);
    assert.equal(secretsRef.current['dsh-media-shelf/mdcx'], undefined);
  } finally {
    if (originalWebSocket === undefined) delete globalThis.WebSocket;
    else globalThis.WebSocket = originalWebSocket;
    await mock.close();
  }
});
