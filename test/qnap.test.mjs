import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { QnapFileStationClient, normalizeQnapPath, normalizeQnapPaths } from '../lib/qnap.js';

const PASSWORD = 'qnap-test-password';
const SID = 'qnap-mock-sid';

async function startMock() {
  const state = { logins: 0, logouts: 0, calls: [], connectionHeaders: [], logoutCalls: [] };
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://localhost');
    state.connectionHeaders.push(req.headers.connection);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString('utf8');
    const json = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (u.pathname === '/cgi-bin/authLogin.cgi' && req.method === 'POST') {
      const form = new URLSearchParams(body);
      if (form.get('user') === 'demo' && form.get('pwd') === Buffer.from(PASSWORD).toString('base64')) {
        state.logins += 1;
        res.writeHead(200, { 'content-type': 'text/xml' });
        return res.end('<?xml version="1.0"?><QDocRoot><authPassed><![CDATA[1]]></authPassed><authSid><![CDATA[' + SID + ']]></authSid></QDocRoot>');
      }
      res.writeHead(200, { 'content-type': 'text/xml' });
      return res.end('<QDocRoot><authPassed><![CDATA[0]]></authPassed></QDocRoot>');
    }
    if (u.pathname === '/cgi-bin/authLogout.cgi') {
      state.logouts += 1;
      state.logoutCalls.push(Object.fromEntries(u.searchParams));
      res.writeHead(200, { 'content-type': 'text/xml' });
      return res.end('<QDocRoot><authPassed><![CDATA[1]]></authPassed></QDocRoot>');
    }
    if (u.pathname !== '/cgi-bin/filemanager/utilRequest.cgi') { res.writeHead(404); return res.end('not found'); }
    if (u.searchParams.get('sid') !== SID) return json(200, { success: false, status: 0 });
    const func = u.searchParams.get('func');
    const params = { ...Object.fromEntries(u.searchParams), multi: {} };
    for (const key of ['file_name', 'source_file']) params.multi[key] = u.searchParams.getAll(key);
    state.calls.push({ func, method: req.method, params });
    if (func === 'get_tree') return json(200, [{ id: '/media', text: 'media', real_total: 17, recycle_bin: 'enable' }, { id: '/docs', text: 'docs', real_total: 1 }]);
    if (func === 'get_list') {
      if (u.searchParams.get('path') === '/media') return json(200, { total: 2, datas: [{ filename: 'media_archive', isfolder: 1, filesize: '4096', owner: 'demo', mt: '2026/01/15 12:00:00', epochmt: 1768478400 }, { filename: 'note.txt', isfolder: 0, filesize: '123', owner: 'demo', mt: '2026/01/16 10:00:00', epochmt: 1768567200 }] });
      return json(200, { version: '5.5.7.5282', status: 5, success: 'true' });
    }
    if (func === 'search_ext') return json(200, { status: 1, success: 'true', total: 2, datas: [
      { filename: '/media/media_archive', isfolder: 1, filesize: '4096', owner: 'demo', mt: '2026/01/15 12:00:00', epochmt: 1768478400 },
      { filename: 'episode1.mkv', filepath: '/media/anime/frieren', isfolder: 0, filesize: '2048', owner: 'demo', mt: '2026/01/16 12:00:00', epochmt: 1768564800 },
    ] });
    if (func === 'stat') {
      const name = u.searchParams.get('file_name');
      return json(200, { total: 1, datas: [{ filename: name, isfolder: name === 'media_archive' ? 1 : 0, exist: name === 'media_archive' || name === 'note.txt' ? 1 : 0, filesize: name === 'note.txt' ? '123' : '4096', epochmt: 1768478400 }] });
    }
    if (func === 'createdir' || func === 'rename' || func === 'delete') return json(200, { version: '5.5.7.5282', status: 1, success: 'true' });
    if (func === 'copy' || func === 'move') return json(200, { status: 1, pid: func === 'copy' ? 20078 : 20398 });
    if (func === 'get_background_status') return json(200, { status: 1, progress: 100 });
    if (func === 'get_file_size') return json(200, { status: 1, total_size: 987654321, total_file: 12, total_folder: 3 });
    return json(200, { status: 99, success: 'false' });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}`, state };
}

test('QNAP path normalization maps raw qBittorrent volume paths and rejects traversal', () => {
  assert.equal(normalizeQnapPath('/share/CACHEDEV1_DATA/media/Reports'), '/media/Reports');
  assert.equal(normalizeQnapPath('share/CACHEDEV1_DATA/docs'), '/docs');
  assert.equal(normalizeQnapPath('/media/'), '/media');
  assert.equal(normalizeQnapPath('\\media\\a.txt'), '/media/a.txt');
  assert.equal(normalizeQnapPath('/'), '/');
  assert.throws(() => normalizeQnapPath('/media/../secret'), /不能包含/);
  assert.throws(() => normalizeQnapPath(''), /缺少路径/);
  assert.deepEqual(normalizeQnapPaths(['/media/a', '/media/a/', '/share/CACHEDEV1_DATA/media/b']), ['/media/a', '/media/b']);
  assert.throws(() => normalizeQnapPaths(['/']), /根目录/);
});

test('QNAP File Station client logs in, lists shares/directories, searches, stats, and logs out', async () => {
  const { server, url, state } = await startMock();
  try {
    const client = new QnapFileStationClient({ baseUrl: url, username: 'demo', password: PASSWORD, timeoutMs: 4000 });
    const info = await client.test();
    assert.equal(info.name, 'QNAP File Station');
    assert.equal(info.shareCount, 2);
    assert.deepEqual(info.shares, ['media', 'docs']);
    assert.equal(state.logins, 1);
    assert.equal(state.logouts, 1);
    assert.equal(state.logoutCalls[0].logout, '1', 'QTS logout must include logout=1 to invalidate the SID');
    assert.ok(state.connectionHeaders.length >= 3, 'login, API request, and logout were sent');
    assert.ok(state.connectionHeaders.every((value) => value === 'close'), 'every QNAP request asks the server to close the TCP connection');
    assert.ok(!JSON.stringify(info).includes(PASSWORD) && !JSON.stringify(info).includes(SID));

    const root = await client.list({ path: '/' });
    assert.deepEqual(root.items.map((item) => item.path), ['/docs', '/media']);
    assert.equal(root.items[1].itemCount, 17);

    const listing = await client.list({ path: '/media', limit: 10 });
    assert.equal(listing.total, 2);
    assert.deepEqual(listing.items.map((item) => [item.name, item.isFolder, item.path]), [['media_archive', true, '/media/media_archive'], ['note.txt', false, '/media/note.txt']]);
    assert.equal(listing.items[1].size, 123);
    assert.equal(listing.items[0].modified, '2026/01/15 12:00:00');

    const search = await client.search({ path: '/media', keyword: 'media', limit: 5 });
    assert.equal(search.total, 2);
    assert.deepEqual(search.items[0].path, '/media/media_archive');
    assert.equal(search.items[0].isFolder, true);
    assert.equal(search.items[1].path, '/media/anime/frieren/episode1.mkv');
    assert.equal(search.items[1].name, 'episode1.mkv');
    assert.equal(state.calls.find((c) => c.func === 'search_ext').params.keyword, 'media');

    assert.equal((await client.stat({ path: '/media/note.txt' })).name, 'note.txt');
    assert.equal(await client.stat({ path: '/media/missing.txt' }), null);
    const task = await client.taskStatus({ pid: '20078' });
    assert.deepEqual(task, { pid: '20078', status: 1, progress: 100, done: true });
    const usage = await client.diskUsage({ path: '/media/media_archive' });
    assert.deepEqual(usage, { path: '/media/media_archive', totalSize: 987654321, fileCount: 12, folderCount: 3 });
    const rootUsage = await client.diskUsage({ path: '/' });
    assert.equal(rootUsage.count, 2);
    assert.equal(state.logins, 9);
    assert.equal(state.logouts, 9);

    const bad = new QnapFileStationClient({ baseUrl: url, username: 'demo', password: 'wrong-secret-password', timeoutMs: 4000 });
    await assert.rejects(() => bad.test(), (error) => {
      assert.match(error.message, /QNAP 登录失败/);
      assert.ok(!error.message.includes('wrong-secret-password') && !error.message.includes(SID));
      return true;
    });

    await assert.rejects(() => client.list({ path: '/unknown' }), (error) => {
      assert.equal(error.code, 'QNAP_PATH_ERROR');
      assert.match(error.message, /\/unknown/);
      return true;
    });
  } finally {
    server.close();
  }
});

test('QNAP File Station client performs mkdir, rename, copy/move with task ids, and grouped delete', async () => {
  const { server, url, state } = await startMock();
  try {
    const client = new QnapFileStationClient({ baseUrl: url, username: 'demo', password: PASSWORD, timeoutMs: 4000 });
    assert.deepEqual(await client.mkdir({ path: '/share/CACHEDEV1_DATA/media/Reports' }), { action: 'mkdir', path: '/media/Reports' });
    let call = state.calls.at(-1);
    assert.equal(call.func, 'createdir');
    assert.equal(call.params.dest_path, '/media');
    assert.equal(call.params.dest_folder, 'Reports');

    assert.deepEqual(await client.rename({ path: '/media/old.txt', newName: 'new.txt' }), { action: 'rename', path: '/media/new.txt', from: '/media/old.txt' });
    call = state.calls.at(-1);
    assert.equal(call.func, 'rename');
    assert.equal(call.method, 'POST');
    assert.equal(call.params.path, '/media');
    assert.equal(call.params.source_name, 'old.txt');
    assert.equal(call.params.dest_name, 'new.txt');
    await assert.rejects(() => client.rename({ path: '/media/a', newName: '../b' }), /新名称不能包含/);

    const copied = await client.copy({ paths: ['/media/a.txt', '/media/目录/b.txt'], destination: '/docs' });
    assert.equal(copied.action, 'copy');
    assert.deepEqual(copied.taskIds, ['20078', '20078']);
    const copyCalls = state.calls.filter((c) => c.func === 'copy');
    assert.equal(copyCalls.length, 2);
    assert.deepEqual(copyCalls[0].params.multi.source_file, ['a.txt']);
    assert.equal(copyCalls[0].params.source_path, '/media');
    assert.deepEqual(copyCalls[1].params.multi.source_file, ['b.txt']);
    assert.equal(copyCalls[1].params.source_path, '/media/目录');
    assert.equal(copyCalls[0].params.dest_path, '/docs');

    const moved = await client.move({ paths: ['/media/a.txt', '/media/b.txt'], destination: '/docs' });
    assert.equal(moved.action, 'move');
    assert.deepEqual(moved.taskIds, ['20398']);
    call = state.calls.at(-1);
    assert.equal(call.func, 'move');
    assert.equal(call.params.source_total, '2');
    assert.deepEqual(call.params.multi.source_file, ['a.txt', 'b.txt']);

    const removed = await client.remove({ paths: ['/media/folder', '/media/folder/child', '/media/file.txt'] });
    assert.deepEqual(removed, { action: 'delete', paths: ['/media/folder', '/media/file.txt'] });
    call = state.calls.at(-1);
    assert.equal(call.func, 'delete');
    assert.equal(call.params.path, '/media');
    assert.equal(call.params.file_total, '2');
    assert.deepEqual(call.params.multi.file_name, ['folder', 'file.txt']);
    assert.equal(state.logins, 5);
    assert.equal(state.logouts, 5);
  } finally {
    server.close();
  }
});
