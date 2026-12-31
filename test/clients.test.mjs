import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { EmbyClient } from '../lib/emby.js';
import { JackettClient, parseTorznab, formatSize, normalizeIndexerList, normalizeSelectedIndexers } from '../lib/jackett.js';
import { normalizeBaseUrl, httpRequest, ShelfError } from '../lib/http.js';

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
  });
}

test('normalizeBaseUrl', () => {
  assert.equal(normalizeBaseUrl(' 10.0.0.2:8096/ '), 'http://10.0.0.2:8096');
  assert.equal(normalizeBaseUrl('https://media.example.com/emby/?x=1#y'), 'https://media.example.com/emby');
  assert.throws(() => normalizeBaseUrl(''), /不能为空/);
  assert.throws(() => normalizeBaseUrl('ftp://host'), /http/);
});

test('Emby client covers search, detail, sessions, playback, refresh and library browsing', async () => {
  const seen = [];
  const { server, url } = await listen(async (req, res) => {
    const u = new URL(req.url, 'http://localhost');
    seen.push({ method: req.method, path: u.pathname, key: u.searchParams.get('api_key'), params: Object.fromEntries(u.searchParams) });
    if (u.searchParams.get('api_key') !== 'secret-key-123') {
      res.writeHead(401, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ Message: 'bad key ' + String(u.searchParams.get('api_key')) }));
    }
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(body === undefined ? '' : JSON.stringify(body)); };
    if (req.method === 'GET' && u.pathname === '/emby/System/Info') return send(200, { ServerName: 'MockEmby', Version: '4.8.0.1', Id: 'srv1' });
    if (req.method === 'GET' && u.pathname === '/emby/Items') return send(200, { Items: [{ Id: 'm1', Name: '测试电影', Type: 'Movie', ProductionYear: 2024, Overview: '简介', Genres: ['剧情'] }], TotalRecordCount: 1 });
    if (req.method === 'GET' && u.pathname === '/emby/Items/m1') return send(200, { Id: 'm1', Name: '测试电影', Type: 'Movie', ProductionYear: 2024, Overview: '详细', Genres: ['剧情'], RunTimeTicks: 72000000000, Path: '/media/m1.mkv', ProviderIds: { Imdb: 'tt1' } });
    if (req.method === 'GET' && u.pathname === '/emby/Sessions') return send(200, [{ Id: 'sess1', UserName: 'Leon', DeviceName: 'TV', Client: 'Emby', NowPlayingItem: { Id: 'm1', Name: '测试电影', Type: 'Movie' }, PlayState: { PositionTicks: 100, IsPaused: false, PlayMethod: 'DirectPlay' } }]);
    if (req.method === 'GET' && u.pathname === '/emby/Sessions/sess1') return send(200, { Id: 'sess1', UserName: 'Leon', NowPlayingItem: { Id: 'm1', Name: '测试电影' } });
    if (req.method === 'POST' && /^\/emby\/Sessions\/sess1\/Playing\/(Pause|Unpause|Stop|NextTrack|PreviousTrack|Seek)$/.test(u.pathname)) { send(204); return; }
    if (req.method === 'POST' && u.pathname === '/emby/Sessions/sess1/Playing') { send(204); return; }
    if (req.method === 'POST' && u.pathname === '/emby/Library/Refresh') { send(204); return; }
    if (req.method === 'POST' && u.pathname === '/emby/Items/m1/Refresh') { send(204); return; }
    if (req.method === 'GET' && u.pathname === '/emby/Users') return send(200, [{ Id: 'u1', Name: 'Leon', ServerId: 'srv1', Policy: { IsDisabled: false } }]);
    if (req.method === 'GET' && u.pathname === '/emby/Users/u1/Views') return send(200, { Items: [{ Id: 'v1', Name: '电影', Type: 'CollectionFolder', CollectionType: 'movies' }] });
    if (req.method === 'GET' && u.pathname === '/emby/Users/u1/Items') return send(200, { Items: [{ Id: 'm1', Name: '测试电影', Type: 'Movie' }], TotalRecordCount: 1 });
    if (req.method === 'GET' && u.pathname === '/emby/Users/u1/Items/Latest') return send(200, [{ Id: 'm2', Name: '最新电影', Type: 'Movie', ProductionYear: 2026 }]);
    if (req.method === 'GET' && u.pathname === '/emby/Users/u1/Items/Resume') return send(200, { Items: [{ Id: 'm1', Name: '测试电影', Type: 'Movie' }], TotalRecordCount: 1 });
    if (req.method === 'GET' && u.pathname === '/emby/Shows/s1/Seasons') return send(200, { Items: [{ Id: 'sea1', Name: '第 1 季', Type: 'Season', IndexNumber: 1, SeriesId: 's1' }] });
    if (req.method === 'GET' && u.pathname === '/emby/Shows/s1/Episodes') return send(200, { Items: [{ Id: 'e1', Name: '第 1 集', Type: 'Episode', IndexNumber: 1, SeasonId: 'sea1', SeriesId: 's1' }] });
    send(404, { Message: 'not found' });
  });
  try {
    const client = new EmbyClient({ baseUrl: url, apiKey: 'secret-key-123', timeoutMs: 4000 });
    const info = await client.test();
    assert.deepEqual(info, { name: 'MockEmby', version: '4.8.0.1', id: 'srv1', serverType: 'emby' });
    const search = await client.search({ query: '测试', itemTypes: 'Movie,Series', limit: 10 });
    assert.equal(search.count, 1);
    assert.equal(search.items[0].name, '测试电影');
    assert.equal(search.total, 1);
    const item = await client.getItem('m1');
    assert.equal(item.runTimeTicks, 72000000000);
    const sessions = await client.getSessions();
    assert.equal(sessions.sessions.length, 1);
    assert.equal(sessions.sessions[0].nowPlaying.id, 'm1');
    assert.equal(sessions.sessions[0].playState.isPaused, false);
    const one = await client.getSessions('sess1');
    assert.equal(one.sessions[0].userName, 'Leon');
    for (const action of ['pause', 'unpause', 'stop', 'next', 'previous']) {
      const out = await client.playback({ action, sessionId: 'sess1' });
      assert.equal(out.httpStatus, 204);
    }
    const seek = await client.playback({ action: 'seek', sessionId: 'sess1', positionTicks: 123456 });
    assert.equal(seek.httpStatus, 204);
    const seekReq = seen.filter((s) => s.path.endsWith('/Seek')).pop();
    assert.equal(seekReq.params.PositionTicks, '123456');
    assert.deepEqual(await client.refresh({}), { action: 'refresh', scope: 'library' });
    const itemRefresh = await client.refresh({ itemId: 'm1', recursive: true });
    assert.equal(itemRefresh.scope, 'item');
    assert.equal(itemRefresh.replaceAllMetadata, false);
    assert.equal(itemRefresh.replaceAllImages, false);
    const refreshReq = seen.find((s) => s.path === '/emby/Items/m1/Refresh');
    assert.equal(refreshReq.params.MetadataRefreshMode, 'FullRefresh');
    assert.equal(refreshReq.params.ReplaceAllMetadata, 'false');
    assert.equal(refreshReq.params.ReplaceAllImages, 'false');
    const forceRefresh = await client.refresh({ itemId: 'm1', replaceAllMetadata: true, replaceAllImages: true });
    assert.equal(forceRefresh.replaceAllMetadata, true);
    assert.equal(forceRefresh.replaceAllImages, true);
    const forceReq = seen.filter((s) => s.path === '/emby/Items/m1/Refresh').pop();
    assert.equal(forceReq.params.ReplaceAllMetadata, 'true');
    assert.equal(forceReq.params.ReplaceAllImages, 'true');
    const users = await client.getUsers();
    assert.equal(users.users[0].name, 'Leon');
    const views = await client.getViews('u1');
    assert.equal(views.views[0].collectionType, 'movies');
    const items = await client.getItems({ userId: 'u1', parentId: 'v1' });
    assert.equal(items.items[0].id, 'm1');
    const play = await client.play({ sessionId: 'sess1', itemIds: ['m1', 'm2'], playCommand: 'PlayNow', startPositionTicks: 50000000 });
    assert.equal(play.httpStatus, 204);
    const playReq = seen.find((s) => s.path === '/emby/Sessions/sess1/Playing');
    assert.equal(playReq.params.ItemIds, 'm1,m2');
    assert.equal(playReq.params.PlayCommand, 'PlayNow');
    assert.equal(playReq.params.StartPositionTicks, '50000000');
    const latest = await client.getLatest({ userId: 'u1', limit: 5 });
    assert.equal(latest.count, 1);
    assert.equal(latest.items[0].name, '最新电影');
    const resume = await client.getResume({ userId: 'u1', limit: 5 });
    assert.equal(resume.count, 1);
    assert.equal(resume.items[0].id, 'm1');
    const seasons = await client.getSeasons({ seriesId: 's1', userId: 'u1' });
    assert.equal(seasons.items[0].indexNumber, 1);
    const episodes = await client.getEpisodes({ seriesId: 's1', seasonId: 'sea1', userId: 'u1' });
    assert.equal(episodes.items[0].indexNumber, 1);
    assert.ok(seen.every((s) => s.key === 'secret-key-123'));

    // Error mapping must not echo the API key.
    const bad = new EmbyClient({ baseUrl: url, apiKey: 'wrong-key', timeoutMs: 4000 });
    await assert.rejects(() => bad.test(), (error) => {
      assert.ok(error instanceof ShelfError);
      assert.match(error.message, /HTTP 401/);
      assert.ok(!error.message.includes('wrong-key'));
      assert.ok(error.message.includes('***'));
      return true;
    });
  } finally {
    server.close();
  }
});

test('parseTorznab reads RSS items and strips proxied download links', async () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:torznab="http://torznab.com/schemas/2015/feed">
    <channel>
      <title>Jackett</title>
      <item>
        <title><![CDATA[示例 & 影片 1080p]]></title>
        <guid>https://tracker.example/details/1</guid>
        <comments>https://tracker.example/details/1</comments>
        <link>http://127.0.0.1:9117/dl/indexer/abc/?jackett_apikey=SECRET&amp;path=1</link>
        <pubDate>Mon, 22 Dec 2026 10:00:00 +0800</pubDate>
        <size>7516192768</size>
        <enclosure url="http://127.0.0.1:9117/dl/indexer/abc/?jackett_apikey=SECRET&amp;path=1" length="7516192768" type="application/x-bittorrent"/>
        <jackettindexer>ExampleTracker</jackettindexer>
        <torznab:attr name="seeders" value="42"/>
        <torznab:attr name="peers" value="55"/>
        <torznab:attr name="downloadvolumefactor" value="0"/>
        <torznab:attr name="coverurl" value="https://img.example/a.jpg?x=1&amp;file=foo&amp;map=bar"/>
        <torznab:attr name="magneturl" value="magnet:?xt=urn:btih:ABCDEF"/>
      </item>
      <item>
        <title>Proxied Link Only</title>
        <guid>http://127.0.0.1:9117/dl/indexer/xyz/?jackett_apikey=SECRET&amp;path=2</guid>
        <link>http://127.0.0.1:9117/dl/indexer/xyz/?jackett_apikey=SECRET&amp;path=2</link>
        <jackettindexer>ExampleTracker</jackettindexer>
      </item>
    </channel>
  </rss>`;
  const items = parseTorznab(xml, 'all', ['SECRET']);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, '示例 & 影片 1080p');
  assert.equal(items[0].seeders, 42);
  assert.equal(items[0].peers, 55);
  assert.equal(items[0].sizeBytes, 7516192768);
  assert.equal(items[0].sizeText, '7.00 GB');
  assert.equal(items[0].freeleech, true);
  assert.equal(items[0].source, 'ExampleTracker');
  assert.equal(items[0].coverUrl, 'https://img.example/a.jpg?x=1');
  assert.equal(items[0].magnetUri, 'magnet:?xt=urn:btih:ABCDEF');
  assert.equal(items[0].detailsUrl, 'https://tracker.example/details/1');
  assert.equal(items[1].detailsUrl, undefined, 'proxied /dl/ or jackett_apikey links must never be returned as detailsUrl');
  assert.ok(!('downloadUrl' in items[0]));
  assert.ok(!JSON.stringify(items).includes('SECRET'));
});

test('parseTorznab reports API errors without secrets', () => {
  assert.throws(
    () => parseTorznab('<error code="100" description="Invalid API key my-secret-key-999"/>', 'all', ['my-secret-key-999']),
    (error) => {
      assert.match(error.message, /Jackett 返回错误（100）/);
      assert.ok(!error.message.includes('my-secret-key-999'));
      assert.ok(error.message.includes('***'));
      return true;
    }
  );
  assert.throws(() => parseTorznab('<html><body>not xml</body></html>'), /不是 Torznab/);
});

test('httpRequest follows same-origin redirects and rejects cross-origin redirects', async () => {
  const { server, url } = await listen((req, res) => {
    if (req.url === '/same') {
      res.writeHead(302, { location: '/target' });
      return res.end();
    }
    if (req.url === '/target') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      return res.end('reached');
    }
    if (req.url === '/cross') {
      res.writeHead(302, { location: 'https://evil.example/steal' });
      return res.end();
    }
    res.writeHead(404);
    res.end();
  });
  try {
    const ok = await httpRequest(`${url}/same`, { timeoutMs: 4000 });
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), 'reached');
    await assert.rejects(
      () => httpRequest(`${url}/cross`, { timeoutMs: 4000 }),
      (error) => error instanceof ShelfError && error.code === 'CROSS_ORIGIN_REDIRECT'
    );
  } finally {
    server.close();
  }
});

test('JackettClient.searchMany bounds concurrency and preserves order', async () => {
  let inFlight = 0;
  let peak = 0;
  const { server, url } = await listen((req, res) => {
    const u = new URL(req.url, 'http://localhost');
    const indexer = u.pathname.split('/')[4];
    inFlight += 1;
    if (inFlight > peak) peak = inFlight;
    setTimeout(() => {
      inFlight -= 1;
      res.writeHead(200, { 'content-type': 'application/rss+xml' });
      res.end(`<?xml version="1.0"?><rss><channel><item><title>Hit ${indexer}</title><jackettindexer>${indexer}</jackettindexer></item></channel></rss>`);
    }, 25);
  });
  try {
    const client = new JackettClient({ baseUrl: url, apiKey: 'jk-key', timeoutMs: 4000 });
    const indexers = ['idx-1', 'idx-2', 'idx-3', 'idx-4', 'idx-5', 'idx-6', 'idx-7', 'idx-8'];
    const result = await client.searchMany({ query: 'test', indexers, concurrency: 3 });
    assert.ok(peak <= 3, `expected peak concurrency <= 3, got ${peak}`);
    assert.deepEqual(result.items.map((item) => item.title), indexers.map((id) => `Hit ${id}`));
  } finally {
    server.close();
  }
});

test('EmbyClient jellyfin mode uses root paths and X-Emby-Token header without api_key query', async () => {
  const seen = [];
  const { server, url } = await listen((req, res) => {
    const u = new URL(req.url, 'http://localhost');
    seen.push({ path: u.pathname, queryKey: u.searchParams.get('api_key'), headerToken: req.headers['x-emby-token'] });
    if (req.headers['x-emby-token'] !== 'jf-secret-token') {
      res.writeHead(401, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ message: 'Unauthorized' }));
    }
    if (u.pathname === '/System/Info') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ServerName: 'MyJellyfin', Version: '10.10.0', Id: 'jf1' }));
    }
    res.writeHead(404);
    res.end();
  });
  try {
    const client = new EmbyClient({ baseUrl: url, apiKey: 'jf-secret-token', serverType: 'jellyfin', timeoutMs: 4000 });
    const info = await client.test();
    assert.deepEqual(info, { name: 'MyJellyfin', version: '10.10.0', id: 'jf1', serverType: 'jellyfin' });
    assert.equal(seen[0].path, '/System/Info');
    assert.equal(seen[0].queryKey, null);
    assert.equal(seen[0].headerToken, 'jf-secret-token');
  } finally {
    server.close();
  }
});

test('JackettClient supports sort (seeders/size/date) and freeleechOnly filtering', async () => {
  const rss = `<?xml version="1.0"?><rss xmlns:torznab="http://torznab.com/schemas/2015/feed"><channel>
    <item><title>Small Old</title><size>1000</size><pubDate>Mon, 01 Jan 2024 00:00:00 +0000</pubDate><torznab:attr name="seeders" value="5"/><torznab:attr name="downloadvolumefactor" value="1"/></item>
    <item><title>Free Popular</title><size>5000</size><pubDate>Wed, 01 Jan 2025 00:00:00 +0000</pubDate><torznab:attr name="seeders" value="99"/><torznab:attr name="downloadvolumefactor" value="0"/></item>
    <item><title>Huge Newest</title><size>9000</size><pubDate>Thu, 01 Jan 2026 00:00:00 +0000</pubDate><torznab:attr name="seeders" value="20"/><torznab:attr name="downloadvolumefactor" value="1"/></item>
  </channel></rss>`;
  const { server, url } = await listen((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/rss+xml' });
    res.end(rss);
  });
  try {
    const client = new JackettClient({ baseUrl: url, apiKey: 'jk-key', timeoutMs: 4000 });
    const bySeeders = await client.search({ query: 'x', sort: 'seeders' });
    assert.deepEqual(bySeeders.items.map((i) => i.title), ['Free Popular', 'Huge Newest', 'Small Old']);
    const bySize = await client.search({ query: 'x', sort: 'size' });
    assert.deepEqual(bySize.items.map((i) => i.title), ['Huge Newest', 'Free Popular', 'Small Old']);
    const byDate = await client.search({ query: 'x', sort: 'date' });
    assert.deepEqual(byDate.items.map((i) => i.title), ['Huge Newest', 'Free Popular', 'Small Old']);
    const freeOnly = await client.search({ query: 'x', freeleechOnly: true });
    assert.deepEqual(freeOnly.items.map((i) => i.title), ['Free Popular']);
  } finally {
    server.close();
  }
});

test('formatSize and normalizeIndexerList', () => {
  assert.equal(formatSize(0), '0 B');
  assert.equal(formatSize(1048576), '1 MB');
  assert.equal(formatSize(1073741824), '1.00 GB');
  assert.deepEqual(normalizeIndexerList('a, b\nc，a'), ['a', 'b', 'c']);
  assert.throws(() => normalizeIndexerList(['../bad']), /索引器 ID 无效/);
});

test('normalizeSelectedIndexers keeps all exclusive and allows multiple concrete IDs', () => {
  assert.deepEqual(normalizeSelectedIndexers([]), ['all']);
  assert.deepEqual(normalizeSelectedIndexers('all'), ['all']);
  assert.deepEqual(normalizeSelectedIndexers(['all', 'acgrip']), ['all']);
  assert.deepEqual(normalizeSelectedIndexers('acgrip, nyaasi，acgrip'), ['acgrip', 'nyaasi']);
  assert.deepEqual(normalizeSelectedIndexers(['pttime', 'dmhy']), ['pttime', 'dmhy']);
  assert.throws(() => normalizeSelectedIndexers(['../bad']), /索引器 ID 无效/);
});

test('JackettClient validates the API key through Torznab only and searches a single indexer', async () => {
  const seen = [];
  const rss = `<?xml version="1.0"?><rss><channel>
    <item><title>Result One</title><guid>https://t.example/1</guid><link>https://t.example/1</link><size>1048576</size>
      <enclosure url="http://127.0.0.1:9117/dl/x?jackett_apikey=jk-secret-key&amp;path=1" length="1048576" type="application/x-bittorrent"/>
      <jackettindexer>TrackerA</jackettindexer>
      <torznab:attr name="seeders" value="7"/><torznab:attr name="downloadvolumefactor" value="1"/>
    </item></channel></rss>`;
  const { server, url } = await listen((req, res) => {
    const u = new URL(req.url, 'http://localhost');
    seen.push({ method: req.method, host: req.headers.host, path: u.pathname, params: Object.fromEntries(u.searchParams) });
    if (u.searchParams.get('apikey') !== 'jk-secret-key') {
      if (u.searchParams.get('t') === 'indexers') {
        res.writeHead(200, { 'content-type': 'application/rss+xml' });
        return res.end('<error code="100" description="Invalid API key ' + String(u.searchParams.get('apikey')) + '"/>');
      }
      res.writeHead(401, { 'content-type': 'text/plain' }); return res.end('Invalid API key ' + String(u.searchParams.get('apikey')));
    }
    if (u.pathname === '/api/v2.0/indexers/all/results/torznab/api' && u.searchParams.get('t') === 'indexers') {
      res.writeHead(200, { 'content-type': 'application/xml' });
      return res.end('<?xml version="1.0"?><indexers>'
        + '<indexer id="tracker-b" configured="true"><title>Tracker B</title><description>General tracker for MOVIES and TV series</description><language>en-US</language><type>public</type><caps><searching><search available="yes" supportedParams="q"/></searching><categories><category id="2000" name="Movies"><subcat id="2040" name="Movies/HD"/></category><category id="5000" name="TV"><subcat id="5040" name="TV/HD"/></category></categories></caps></indexer>'
        + '<indexer id="tracker-a" configured="true"><title>Tracker A</title><description>Anime tracker</description><language>zh-CN</language><type>private</type><caps/></indexer>'
        + '<indexer id="not-configured" configured="false"><title>Hidden</title><description>Should not be returned</description></indexer>'
        + '</indexers>');
    }
    if (u.pathname === '/api/v2.0/indexers/tracker-a/results/torznab/api' || u.pathname === '/api/v2.0/indexers/tracker-b/results/torznab/api' || u.pathname === '/api/v2.0/indexers/all/results/torznab/api') {
      res.writeHead(200, { 'content-type': 'application/rss+xml' });
      return res.end(u.pathname.includes('/tracker-b/') ? rss.replace('Result One', 'Result Two').replace('https://t.example/1', 'https://t.example/2') : rss);
    }
    if (u.pathname === '/api/v2.0/indexers/missing/results/torznab/api') {
      res.writeHead(200, { 'content-type': 'application/rss+xml' });
      return res.end('<error code="100" description="Invalid API key"/>');
    }
    res.writeHead(404); res.end('not found');
  });
  try {
    const client = new JackettClient({ baseUrl: url, apiKey: 'jk-secret-key', timeoutMs: 4000 });
    const checked = await client.test();
    assert.equal(checked.apiKeyValid, true);
    assert.equal(checked.endpoint, 'torznab');
    assert.deepEqual(checked.indexers, [
      { id: 'tracker-a', title: 'Tracker A', description: 'Anime tracker', language: 'zh-CN', type: 'private', categories: ['anime'] },
      { id: 'tracker-b', title: 'Tracker B', description: 'General tracker for MOVIES and TV series', language: 'en-US', type: 'public', categories: ['movies', 'tv'] },
    ]);
    assert.deepEqual(checked.groups.map((group) => [group.id, group.label, group.indexers, group.count]), [
      ['anime', '动漫', ['tracker-a'], 1],
      ['movies', '电影', ['tracker-b'], 1],
      ['tv', '剧集 / 电视', ['tracker-b'], 1],
    ]);
    assert.equal(checked.count, 2);
    const indexersReq = seen.find((s) => s.params.t === 'indexers');
    assert.equal(indexersReq.path, '/api/v2.0/indexers/all/results/torznab/api');
    assert.equal(indexersReq.params.configured, 'true');
    assert.equal(indexersReq.params.apikey, 'jk-secret-key');
    assert.ok(seen.every((s) => s.path !== '/api/v2.0/indexers'), 'never calls the cookie-authenticated dashboard indexers endpoint');
    const result = await client.search({ query: 'hello world', indexer: 'tracker-a', limit: 5, category: '2000', type: 'movie' });
    assert.equal(result.count, 1);
    assert.equal(result.items[0].title, 'Result One');
    const req = seen.find((s) => s.path.includes('/tracker-a/results/torznab/api'));
    assert.equal(req.params.q, 'hello world');
    assert.equal(req.params.t, 'movie');
    assert.equal(req.params.limit, '5');
    assert.equal(req.params.cat, '2000');
    const all = await client.search({ query: 'x', indexer: 'all', limit: 1 });
    assert.equal(all.indexer, 'all');
    const multi = await client.searchMany({ query: 'multi', indexers: ['tracker-a', 'tracker-b'], limit: 2 });
    assert.equal(multi.count, 2);
    assert.deepEqual(multi.indexers, ['tracker-a', 'tracker-b']);
    assert.deepEqual(multi.items.map((item) => item.title), ['Result One', 'Result Two']);
    assert.deepEqual(multi.items.map((item) => item.index), [1, 2]);
    assert.deepEqual(multi.perIndexer.map((entry) => [entry.indexer, entry.count]), [['tracker-a', 1], ['tracker-b', 1]]);
    const partial = await client.searchMany({ query: 'partial', indexers: ['tracker-a', 'missing'] });
    assert.equal(partial.count, 1);
    assert.equal(partial.errors.length, 1);
    assert.equal(partial.errors[0].indexer, 'missing');
    const modeAll = await client.searchMany({ query: 'every', indexers: ['all', 'tracker-a'] });
    assert.equal(modeAll.indexer, 'all');
    await assert.rejects(() => client.search({ query: 'x', indexer: 'missing' }), /Jackett 返回错误/);
    const bad = new JackettClient({ baseUrl: url, apiKey: 'wrong', timeoutMs: 4000 });
    await assert.rejects(() => bad.test(), (error) => {
      assert.match(error.message, /Jackett 拒绝了 API Key/);
      assert.ok(error.message.includes('***') && !error.message.includes('wrong'));
      return true;
    });
  } finally {
    server.close();
  }
});
