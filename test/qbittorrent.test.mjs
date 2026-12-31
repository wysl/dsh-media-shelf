import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { QbittorrentClient, normalizeHashList, normalizeUrls } from '../lib/qbittorrent.js';

const GOOD_PASSWORD = 'qb-test-password';
const SESSION = 'mock-sid-session';

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function startMock() {
  const state = { seen: [], loginCount: 0, logoutCount: 0, add: null, torrentQuery: null, actions: [] };
  const torrent = {
    hash: 'a'.repeat(40), name: 'Example Movie', state: 'pausedUP', progress: 0.5, size: 1000, downloaded: 500,
    dlspeed: 0, upspeed: 0, eta: 86400, ratio: 0.25, category: 'media', save_path: '/share/CACHEDEV1_DATA/media',
    num_seeds: 3, num_leechs: 2, added_on: 1700000000, completion_on: 0,
  };
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://localhost');
    const body = await readBody(req);
    state.seen.push({ method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), hasCookie: Boolean(req.headers.cookie), referer: req.headers.referer });
    const send = (status, text, headers = {}) => { res.writeHead(status, headers); res.end(text); };
    if (u.pathname === '/api/v2/auth/login' && req.method === 'POST') {
      const form = new URLSearchParams(body);
      if (form.get('username') === 'demo' && form.get('password') === GOOD_PASSWORD) {
        state.loginCount += 1;
        return send(200, 'Ok.', { 'set-cookie': `SID=${SESSION}; Path=/; HttpOnly; SameSite=Strict`, 'content-type': 'text/plain' });
      }
      return send(200, 'Fails.', { 'content-type': 'text/plain' });
    }
    if (u.pathname === '/api/v2/auth/logout' && req.method === 'POST') {
      state.logoutCount += 1;
      return send(200, '');
    }
    if (req.headers.cookie !== `SID=${SESSION}`) return send(403, 'Forbidden', { 'content-type': 'text/plain' });
    if (u.pathname === '/api/v2/app/version') return send(200, 'v4.4.5', { 'content-type': 'text/plain' });
    if (u.pathname === '/api/v2/app/webapiVersion') return send(200, '2.8.5', { 'content-type': 'text/plain' });
    if (u.pathname === '/api/v2/app/defaultSavePath') return send(200, '/share/CACHEDEV1_DATA/media', { 'content-type': 'text/plain' });
    if (u.pathname === '/api/v2/transfer/info') return send(200, JSON.stringify({ connection_status: 'connected', dl_info_speed: 1234, up_info_speed: 5678, dl_info_data: 100000, up_info_data: 200000 }), { 'content-type': 'application/json' });
    if (u.pathname === '/api/v2/torrents/info') {
      state.torrentQuery = Object.fromEntries(u.searchParams);
      return send(200, JSON.stringify([torrent]), { 'content-type': 'application/json' });
    }
    if (u.pathname === '/api/v2/torrents/add' && req.method === 'POST') {
      state.add = Object.fromEntries(new URLSearchParams(body));
      return send(200, 'Ok.', { 'content-type': 'text/plain' });
    }
    if (u.pathname === '/api/v2/torrents/files') {
      return send(200, JSON.stringify([{ index: 0, name: 'Movie/video.mkv', size: 900, progress: 0.5, priority: 1 }]), { 'content-type': 'application/json' });
    }
    if (u.pathname === '/api/v2/torrents/categories') {
      return send(200, JSON.stringify({ anime: { name: 'anime', savePath: '/downloads/anime' }, movies: { name: 'movies', savePath: '/downloads/movies' } }), { 'content-type': 'application/json' });
    }
    if (['/api/v2/torrents/pause', '/api/v2/torrents/resume', '/api/v2/torrents/delete', '/api/v2/torrents/setCategory', '/api/v2/torrents/setLocation', '/api/v2/torrents/recheck', '/api/v2/torrents/reannounce'].includes(u.pathname) && req.method === 'POST') {
      state.actions.push({ path: u.pathname, form: Object.fromEntries(new URLSearchParams(body)) });
      return send(200, '', { 'content-type': 'text/plain' });
    }
    return send(404, 'not found', { 'content-type': 'text/plain' });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}`, state };
}

test('normalize helpers validate torrent URLs and hashes', () => {
  assert.deepEqual(normalizeUrls('magnet:?xt=urn:btih:abc\nhttps://example.test/a.torrent'), ['magnet:?xt=urn:btih:abc', 'https://example.test/a.torrent']);
  assert.throws(() => normalizeUrls('file:///etc/passwd'), /只支持/);
  assert.throws(() => normalizeUrls(''), /缺少参数 urls/);
  assert.deepEqual(normalizeHashList(`${'A'.repeat(40)},${'b'.repeat(40)}`), ['a'.repeat(40), 'b'.repeat(40)]);
  assert.deepEqual(normalizeHashList('all'), ['all']);
  assert.throws(() => normalizeHashList('not-a-hash'), /种子哈希无效/);
});

test('QbittorrentClient logs in, reads version/path/transfer info, and logs out', async () => {
  const { server, url, state } = await startMock();
  try {
    const client = new QbittorrentClient({ baseUrl: url, username: 'demo', password: GOOD_PASSWORD, timeoutMs: 4000 });
    const info = await client.test();
    assert.equal(info.name, 'qBittorrent');
    assert.equal(info.version, 'v4.4.5');
    assert.equal(info.webapiVersion, '2.8.5');
    assert.equal(info.defaultSavePath, '/share/CACHEDEV1_DATA/media');
    assert.equal(info.connectionStatus, 'connected');
    assert.equal(state.loginCount, 1);
    assert.equal(state.logoutCount, 1);
    assert.ok(state.seen.some((entry) => entry.path === '/api/v2/auth/login' && entry.method === 'POST'));
    assert.ok(state.seen.filter((entry) => entry.path.startsWith('/api/v2/app')).every((entry) => entry.hasCookie && entry.referer === url + '/'));
    const serialized = JSON.stringify(info);
    assert.ok(!serialized.includes(GOOD_PASSWORD) && !serialized.includes(SESSION));

    const bad = new QbittorrentClient({ baseUrl: url, username: 'demo', password: 'wrong-secret-password', timeoutMs: 4000 });
    await assert.rejects(() => bad.test(), (error) => {
      assert.match(error.message, /登录失败/);
      assert.ok(!error.message.includes('wrong-secret-password') && !error.message.includes(SESSION));
      return true;
    });
  } finally {
    server.close();
  }
});

test('QbittorrentClient lists torrents and performs add/pause/resume/delete actions', async () => {
  const { server, url, state } = await startMock();
  try {
    const client = new QbittorrentClient({ baseUrl: url, username: 'demo', password: GOOD_PASSWORD, timeoutMs: 4000 });
    const list = await client.listTorrents({ filter: 'paused', category: 'media', hashes: 'a'.repeat(40) });
    assert.equal(list.length, 1);
    assert.equal(list[0].name, 'Example Movie');
    assert.deepEqual(state.torrentQuery, { filter: 'paused', category: 'media' });

    const added = await client.addTorrents({
      urls: ['magnet:?xt=urn:btih:first', 'https://example.test/second.torrent'],
      savePath: '/share/CACHEDEV1_DATA/media/movies',
      category: 'movies',
      paused: true,
    });
    assert.equal(added.added, 2);
    assert.equal(state.add.urls, 'magnet:?xt=urn:btih:first\nhttps://example.test/second.torrent');
    assert.equal(state.add.savepath, '/share/CACHEDEV1_DATA/media/movies');
    assert.equal(state.add.category, 'movies');
    assert.equal(state.add.paused, 'true');
    assert.equal(state.add.stopped, 'true');

    const hashA = 'A'.repeat(40);
    const hashB = 'b'.repeat(40);
    await client.pauseTorrents({ hashes: `${hashA},${hashB}` });
    await client.resumeTorrents({ hashes: 'all' });
    const files = await client.getTorrentFiles({ hash: hashA });
    assert.equal(files.count, 1);
    assert.equal(files.files[0].name, 'Movie/video.mkv');
    const cats = await client.getCategories();
    assert.deepEqual(cats.categories.map((c) => c.name), ['anime', 'movies']);
    await client.setCategory({ hashes: hashA, category: 'anime' });
    await client.setLocation({ hashes: hashA, location: '/downloads/anime' });
    await client.recheckTorrents({ hashes: hashA });
    await client.reannounceTorrents({ hashes: hashA });
    const removed = await client.deleteTorrents({ hashes: hashA, deleteFiles: true });
    assert.deepEqual(removed, { action: 'delete', hashes: [hashA.toLowerCase()], deleteFiles: true });
    assert.deepEqual(state.actions.map((entry) => entry.path), [
      '/api/v2/torrents/pause',
      '/api/v2/torrents/resume',
      '/api/v2/torrents/setCategory',
      '/api/v2/torrents/setLocation',
      '/api/v2/torrents/recheck',
      '/api/v2/torrents/reannounce',
      '/api/v2/torrents/delete',
    ]);
    assert.deepEqual(state.actions[0].form, { hashes: `${hashA.toLowerCase()}|${hashB}` });
    assert.deepEqual(state.actions[1].form, { hashes: 'all' });
    assert.deepEqual(state.actions[2].form, { hashes: hashA.toLowerCase(), category: 'anime' });
    assert.deepEqual(state.actions[3].form, { hashes: hashA.toLowerCase(), location: '/downloads/anime' });
    assert.deepEqual(state.actions[6].form, { hashes: hashA.toLowerCase(), deleteFiles: 'true' });
    assert.equal(state.loginCount, 11);
    assert.equal(state.logoutCount, 11);
    assert.equal(state.seen.filter((entry) => entry.path === '/api/v2/auth/login').length, 11);
  } finally {
    server.close();
  }
});

test('QbittorrentClient falls back to v5.0+ /stop and /start when /pause and /resume return 404', async () => {
  const actions = [];
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://localhost');
    const body = await readBody(req);
    const send = (status, text, headers = {}) => { res.writeHead(status, headers); res.end(text); };
    if (u.pathname === '/api/v2/auth/login') return send(200, 'Ok.', { 'set-cookie': `SID=${SESSION}; Path=/` });
    if (u.pathname === '/api/v2/auth/logout') return send(200, '');
    if (u.pathname === '/api/v2/torrents/stop' || u.pathname === '/api/v2/torrents/start') {
      actions.push({ path: u.pathname, form: Object.fromEntries(new URLSearchParams(body)) });
      return send(200, '');
    }
    return send(404, 'Not Found');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const client = new QbittorrentClient({ baseUrl: url, username: 'demo', password: GOOD_PASSWORD, timeoutMs: 4000 });
    const hash = 'c'.repeat(40);
    await client.pauseTorrents({ hashes: hash });
    await client.resumeTorrents({ hashes: 'all' });
    assert.deepEqual(actions, [
      { path: '/api/v2/torrents/stop', form: { hashes: hash } },
      { path: '/api/v2/torrents/start', form: { hashes: 'all' } },
    ]);
  } finally {
    server.close();
  }
});
