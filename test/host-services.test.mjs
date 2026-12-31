import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Readable } from 'node:stream';
import { apply } from '../index.js';

const API = '/plugins/dsh-media-shelf/api';

function createHost(configRef, secretsRef, options = {}) {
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
          edit: async (_entry, updater) => {
            if (options.failEdit) throw new Error('mock config save failure');
            configRef.current = await updater(configRef.current);
          },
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
        callback({
          effect: (fn) => fn(),
          tools: { register: (tool) => { tools[tool.name] = tool; return () => {}; } },
        });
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

test('single-service save rolls back credential changes when configEditor.edit fails', async () => {
  const configRef = {
    current: {
      embyUrl: 'http://old-emby.example:8096',
      qbUrl: 'http://old-qb.example:8080',
      qbUsername: 'old-qb',
      qnapUrl: 'http://old-qnap.example:5000',
      qnapUsername: 'old-qnap',
      mdcxUrl: 'http://old-mdcx.example:30892',
    },
  };
  const secretsRef = {
    current: {
      'dsh-media-shelf/emby': 'old-emby-key',
      'dsh-media-shelf/qbittorrent': ' old-qb-pass ',
      'dsh-media-shelf/qnap': ' old-qnap-pass ',
      'dsh-media-shelf/mdcx': 'old-mdcx-key',
    },
  };
  const host = createHost(configRef, secretsRef, { failEdit: true });

  const embyFail = await callApi(host.handler, { method: 'POST', path: '/emby/save', body: { url: 'http://new-emby:8096', apiKey: 'new-emby-key' } });
  assert.equal(embyFail.status, 500);
  assert.equal(secretsRef.current['dsh-media-shelf/emby'], 'old-emby-key');

  const qbFail = await callApi(host.handler, { method: 'POST', path: '/qbittorrent/save', body: { url: 'http://new-qb:8080', username: 'u', clearPassword: true } });
  assert.equal(qbFail.status, 500);
  assert.equal(secretsRef.current['dsh-media-shelf/qbittorrent'], ' old-qb-pass ');

  const qnapFail = await callApi(host.handler, { method: 'POST', path: '/qnap/save', body: { url: 'http://new-qnap:5000', username: 'u', password: 'new-password' } });
  assert.equal(qnapFail.status, 500);
  assert.equal(secretsRef.current['dsh-media-shelf/qnap'], ' old-qnap-pass ');

  const mdcxFail = await callApi(host.handler, { method: 'POST', path: '/mdcx/save', body: { url: 'http://new-mdcx:30892', clearKey: true } });
  assert.equal(mdcxFail.status, 500);
  assert.equal(secretsRef.current['dsh-media-shelf/mdcx'], 'old-mdcx-key');
});

test('Host tools emby, qbittorrent, and qnap_files execute and render outputs cleanly', async () => {
  const seenRefresh = [];
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    let body = '';
    for await (const chunk of req) body += chunk;
    const json = (status, data, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(data));
    };
    // Emby endpoints
    if (u.pathname === '/emby/System/Info' && u.searchParams.get('api_key') === 'emby-secret') {
      return json(200, { ServerName: 'MockEmby', Version: '4.8.0', Id: 's1' });
    }
    if (u.pathname === '/emby/Items' && u.searchParams.get('api_key') === 'emby-secret') {
      return json(200, { Items: [{ Id: 'm1', Name: 'Frieren', Type: 'Series', ProductionYear: 2023 }], TotalRecordCount: 1 });
    }
    if (u.pathname === '/emby/Items/m1/Refresh' && req.method === 'POST') {
      seenRefresh.push(Object.fromEntries(u.searchParams));
      res.writeHead(204);
      return res.end();
    }
    if (u.pathname === '/api/v2/torrents/delete' && req.method === 'POST') {
      res.writeHead(200);
      return res.end('');
    }
    // qBittorrent endpoints
    if (u.pathname === '/api/v2/auth/login') {
      res.writeHead(200, { 'set-cookie': 'SID=qb-sid; Path=/', 'content-type': 'text/plain' });
      return res.end('Ok.');
    }
    if (u.pathname === '/api/v2/auth/logout') {
      res.writeHead(200);
      return res.end('');
    }
    if (u.pathname === '/api/v2/app/version') return res.end('v5.0.0');
    if (u.pathname === '/api/v2/app/webapiVersion') return res.end('2.11.0');
    if (u.pathname === '/api/v2/app/defaultSavePath') return res.end('/downloads');
    if (u.pathname === '/api/v2/transfer/info') return json(200, { connection_status: 'connected', dl_info_speed: 2048, up_info_speed: 512 });
    if (u.pathname === '/api/v2/torrents/info') {
      return json(200, [{ hash: 'a'.repeat(40), name: 'Movie.mkv', state: 'downloading', progress: 0.25, dlspeed: 1024, upspeed: 0, save_path: '/downloads' }]);
    }
    // QNAP endpoints
    if (u.pathname === '/cgi-bin/authLogin.cgi') {
      res.writeHead(200, { 'content-type': 'text/xml' });
      return res.end('<QDocRoot><authPassed>1</authPassed><authSid>qnap-sid</authSid></QDocRoot>');
    }
    if (u.pathname === '/cgi-bin/authLogout.cgi') {
      res.writeHead(200, { 'content-type': 'text/xml' });
      return res.end('<QDocRoot><authPassed>1</authPassed></QDocRoot>');
    }
    if (u.pathname === '/cgi-bin/filemanager/utilRequest.cgi' && u.searchParams.get('func') === 'get_tree') {
      return json(200, [{ id: '/media', text: 'media', real_total: 3 }]);
    }
    if (u.pathname === '/cgi-bin/filemanager/utilRequest.cgi' && u.searchParams.get('func') === 'delete') {
      return json(200, { status: 1, success: 'true' });
    }
    res.writeHead(404);
    res.end('not found');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const configRef = {
      current: {
        embyUrl: baseUrl,
        qbUrl: baseUrl,
        qbUsername: 'demo',
        qnapUrl: baseUrl,
        qnapUsername: 'nas',
      },
    };
    const secretsRef = {
      current: {
        'dsh-media-shelf/emby': 'emby-secret',
        'dsh-media-shelf/qbittorrent': 'qb-pass',
        'dsh-media-shelf/qnap': 'qnap-pass',
      },
    };
    const host = createHost(configRef, secretsRef);

    const embySearch = await host.tools.emby.execute({ action: 'search', query: 'Frieren' }, {});
    assert.equal(embySearch.ok, true);
    assert.equal(embySearch.data.items[0].name, 'Frieren');
    assert.match(host.tools.emby.output.render({ action: 'search' }, embySearch)[0].text, /Frieren/);

    const embyRefresh = await host.tools.emby.execute({ action: 'refresh', itemId: 'm1' }, {});
    assert.equal(embyRefresh.ok, true);
    assert.equal(seenRefresh[0].ReplaceAllMetadata, 'false');
    assert.equal(seenRefresh[0].ReplaceAllImages, 'false');

    const qbStatus = await host.tools.qbittorrent.execute({ action: 'status' }, {});
    assert.equal(qbStatus.ok, true);
    assert.match(host.tools.qbittorrent.output.render({ action: 'status' }, qbStatus)[0].text, /qBittorrent v5\.0\.0/);

    const qbList = await host.tools.qbittorrent.execute({ action: 'list' }, {});
    assert.equal(qbList.ok, true);
    assert.match(host.tools.qbittorrent.output.render({ action: 'list' }, qbList)[0].text, /Movie\.mkv/);

    const qnapShares = await host.tools.qnap_files.execute({ action: 'shares' }, {});
    assert.equal(qnapShares.ok, true);
    assert.match(host.tools.qnap_files.output.render({ action: 'shares' }, qnapShares)[0].text, /\/media/);

    // Destructive actions require explicit confirm=true
    const qbDeleteBlocked = await host.tools.qbittorrent.execute({ action: 'delete', hashes: 'a'.repeat(40), deleteFiles: true }, {});
    assert.equal(qbDeleteBlocked.ok, false);
    assert.match(qbDeleteBlocked.error, /confirm=true/);
    const qbDeleteOk = await host.tools.qbittorrent.execute({ action: 'delete', hashes: 'a'.repeat(40), deleteFiles: true, confirm: true }, {});
    assert.equal(qbDeleteOk.ok, true);

    const qnapDeleteBlocked = await host.tools.qnap_files.execute({ action: 'delete', paths: ['/media/old.mkv'] }, {});
    assert.equal(qnapDeleteBlocked.ok, false);
    assert.match(qnapDeleteBlocked.error, /confirm=true/);
    const qnapDeleteOk = await host.tools.qnap_files.execute({ action: 'delete', paths: ['/media/old.mkv'], confirm: true }, {});
    assert.equal(qnapDeleteOk.ok, true);

    // Health check endpoint and media_shelf_health tool
    const healthApi = await callApi(host.handler, { method: 'POST', path: '/health/test-all', body: {} });
    assert.equal(healthApi.status, 200);
    assert.equal(healthApi.body.summary.configured, 3);
    assert.equal(healthApi.body.summary.healthy, 3);
    assert.equal(healthApi.body.summary.failed, 0);
    assert.equal(healthApi.body.results.emby.ok, true);
    assert.equal(healthApi.body.results.qbittorrent.ok, true);
    assert.equal(healthApi.body.results.qnap.ok, true);
    assert.equal(healthApi.body.results.jackett.configured, false);
    assert.equal(healthApi.body.results.mdcx.configured, false);
    assert.ok(!JSON.stringify(healthApi.body).includes('emby-secret'));

    const healthTool = await host.tools.media_shelf_health.execute({}, {});
    assert.equal(healthTool.ok, true);
    assert.match(host.tools.media_shelf_health.output.render({}, healthTool)[0].text, /已配置 3 \/ 5，正常 3，异常 0/);
  } finally {
    server.close();
  }
});
