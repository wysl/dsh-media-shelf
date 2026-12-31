import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { Readable } from 'node:stream';
import { apply } from '../index.js';

const PKG_VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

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

async function callApi(handler, { method = 'GET', url, body, peer = { principal: { kind: 'owner' } } } = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  req.method = method;
  req.url = url;
  const res = {
    statusCode: 0,
    writableEnded: false,
    setHeader() {},
    end(data) {
      this.writableEnded = true;
      this.body = data ? JSON.parse(String(data)) : null;
    },
  };
  await handler(req, res, peer);
  return { status: res.statusCode, body: res.body };
}

const API = '/plugins/dsh-media-shelf/api';
const META = [
  { id: 'tracker-b', title: 'Tracker B', description: 'General MOVIES and TV series', language: 'en-US', type: 'public', categories: ['movies', 'tv'] },
  { id: 'tracker-a', title: 'Tracker A', description: 'Anime tracker', language: 'zh-CN', type: 'private', categories: ['anime'] },
  { id: 'stale', title: 'Stale', description: '', categories: [] },
];

test('Jackett test metadata is saved, returned in status, and summarized by the indexers tool', async () => {
  const configRef = {
    current: {
      jackettUrl: 'http://jackett.example:9117',
      jackettIndexers: ['old-a', 'keep-b'],
      jackettSelectedIndexers: ['old-a'],
      embyUrl: 'http://emby.example:8096',
    },
  };
  const secretsRef = { current: { 'dsh-media-shelf/jackett': 'mock-key', 'dsh-media-shelf/emby': 'mock-emby-key' } };
  const host = createHost(configRef, secretsRef);

  // Old config without metadata: status still works and groups are empty.
  const before = await callApi(host.handler, { url: `${API}/status` });
  assert.equal(before.status, 200);
  assert.deepEqual(before.body.jackett.indexerMeta, []);
  assert.deepEqual(before.body.jackett.indexerGroups, []);

  // Save the metadata produced by the test response (stale IDs are dropped).
  const saved = await callApi(host.handler, {
    method: 'POST',
    url: `${API}/jackett/save`,
    body: {
      url: 'http://jackett.example:9117/',
      selectedIndexers: ['tracker-a', 'tracker-b'],
      indexers: ['tracker-b', 'tracker-a'],
      indexerMeta: META,
    },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.version, PKG_VERSION);
  assert.equal(saved.body.jackett.url, 'http://jackett.example:9117');
  assert.equal(saved.body.jackett.hasKey, true);
  assert.deepEqual(saved.body.jackett.selectedIndexers, ['tracker-a', 'tracker-b']);
  assert.deepEqual(saved.body.jackett.indexerMeta.map((entry) => entry.id), ['tracker-b', 'tracker-a']);
  assert.deepEqual(saved.body.jackett.indexerGroups.map((group) => [group.id, group.indexers]), [
    ['anime', ['tracker-a']],
    ['movies', ['tracker-b']],
    ['tv', ['tracker-b']],
  ]);
  assert.deepEqual(configRef.current.jackettIndexerMeta.map((entry) => entry.id), ['tracker-b', 'tracker-a']);
  assert.equal(configRef.current.jackettIndexerMeta[0].description, 'General MOVIES and TV series');
  assert.equal(configRef.current.jackettSelectedIndexers.join(','), 'tracker-a,tracker-b');
  assert.equal(configRef.current.embyUrl, 'http://emby.example:8096');
  assert.ok(!JSON.stringify(saved.body).includes('mock-key'), 'the API key is never returned');

  // A freshly composed instance (simulating DSH reload after save) exposes the persisted groups.
  const reloaded = createHost(configRef, secretsRef);
  const status = await callApi(reloaded.handler, { url: `${API}/status` });
  assert.equal(status.status, 200);
  assert.deepEqual(status.body.jackett.indexerMeta.map((entry) => entry.id), ['tracker-b', 'tracker-a']);
  assert.deepEqual(status.body.jackett.indexerGroups.map((group) => group.id), ['anime', 'movies', 'tv']);
  assert.deepEqual(status.body.jackett.selectedIndexers, ['tracker-a', 'tracker-b']);

  const listed = await reloaded.tools.jackett.execute({ action: 'indexers' }, {});
  assert.equal(listed.ok, true);
  assert.deepEqual(listed.data.availableIndexers, ['tracker-b', 'tracker-a']);
  assert.deepEqual(listed.data.indexers.map((entry) => entry.id), ['tracker-b', 'tracker-a']);
  assert.equal(listed.data.indexers[0].description, 'General MOVIES and TV series');
  assert.deepEqual(listed.data.groups.map((group) => [group.id, group.indexers]), [
    ['anime', ['tracker-a']],
    ['movies', ['tracker-b']],
    ['tv', ['tracker-b']],
  ]);

  // An older client that saves without indexerMeta keeps existing metadata, filtered to available IDs.
  const legacySaved = await callApi(reloaded.handler, {
    method: 'POST',
    url: `${API}/jackett/save`,
    body: { url: 'http://jackett.example:9117', selectedIndexers: ['tracker-a'], indexers: ['tracker-a'] },
  });
  assert.equal(legacySaved.status, 200);
  assert.deepEqual(legacySaved.body.jackett.indexerMeta.map((entry) => entry.id), ['tracker-a']);
  assert.deepEqual(legacySaved.body.jackett.indexerGroups.map((group) => [group.id, group.indexers]), [['anime', ['tracker-a']]]);
  assert.equal(legacySaved.body.jackett.hasKey, true);
});

test('Jackett API keeps the owner-only guard', async () => {
  const configRef = { current: {} };
  const secretsRef = { current: {} };
  const host = createHost(configRef, secretsRef);
  const denied = await callApi(host.handler, { url: `${API}/status`, peer: { principal: { kind: 'guest' } } });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.ok, false);
});

test('jackett search group routes only selected indexers that belong to the category', async () => {
  const seen = [];
  const indexersXml = '<?xml version="1.0"?><indexers>'
    + '<indexer id="acgrip" configured="true"><title>ACG.RIP</title><description>Anime tracker</description><language>zh-CN</language><type>public</type><caps><categories><category id="5000" name="TV"><subcat id="5070" name="TV/Anime"/></category></categories></caps></indexer>'
    + '<indexer id="bangumi-moe" configured="true"><title>Bangumi Moe</title><description>Public torrent site for ANIME</description><language>en-US</language><type>public</type><caps><categories><category id="2000" name="Movies"/><category id="5000" name="TV"><subcat id="5070" name="TV/Anime"/></category></categories></caps></indexer>'
    + '<indexer id="xxxclub" configured="true"><title>XXXClub</title><description>Public torrent site for 3X</description><language>en-US</language><type>public</type><caps><categories><category id="6000" name="XXX"/></categories></caps></indexer>'
    + '</indexers>';
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://localhost');
    seen.push({ path: u.pathname, params: Object.fromEntries(u.searchParams) });
    if (u.searchParams.get('t') === 'indexers') {
      res.writeHead(200, { 'content-type': 'application/xml' });
      return res.end(indexersXml);
    }
    const indexer = u.pathname.split('/')[4];
    res.writeHead(200, { 'content-type': 'application/rss+xml' });
    res.end(`<?xml version="1.0"?><rss><channel><item><title>Item ${indexer}</title><jackettindexer>${indexer}</jackettindexer></item></channel></rss>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const configRef = {
      current: {
        jackettUrl: url,
        jackettIndexers: ['acgrip', 'bangumi-moe', 'xxxclub'],
        jackettSelectedIndexers: ['acgrip', 'bangumi-moe', 'xxxclub'],
        jackettIndexerMeta: [
          { id: 'acgrip', title: 'ACG.RIP', description: 'Anime tracker', language: 'zh-CN', type: 'public', categories: ['anime'] },
          { id: 'bangumi-moe', title: 'Bangumi Moe', description: 'Anime and media', language: 'en-US', type: 'public', categories: ['anime', 'movies'] },
          { id: 'xxxclub', title: 'XXXClub', description: 'Adult', language: 'en-US', type: 'public', categories: ['adult'] },
        ],
      },
    };
    const secretsRef = { current: { 'dsh-media-shelf/jackett': 'mock-key' } };
    const host = createHost(configRef, secretsRef);
    const search = async (args) => host.tools.jackett.execute({ action: 'search', query: 'frieren', ...args }, {});

    // Saved concrete selection ∩ Anime = acgrip + bangumi-moe; xxxclub is never queried.
    const anime = await search({ group: 'anime', limit: 3, category: '5070', type: 'tvsearch' });
    assert.equal(anime.ok, true);
    assert.equal(anime.data.group, 'anime');
    assert.equal(anime.data.groupLabel, '动漫');
    assert.deepEqual(anime.data.indexers, ['acgrip', 'bangumi-moe']);
    assert.equal(anime.data.indexer, 'acgrip,bangumi-moe');
    assert.deepEqual(anime.data.items.map((item) => item.title), ['Item acgrip', 'Item bangumi-moe']);
    assert.deepEqual(anime.data.perIndexer.map((entry) => [entry.indexer, entry.count]), [['acgrip', 1], ['bangumi-moe', 1]]);
    assert.deepEqual(seen.map((entry) => entry.path.split('/')[4]), ['acgrip', 'bangumi-moe']);
    assert.ok(seen.every((entry) => entry.params.apikey === 'mock-key'));
    assert.ok(seen.every((entry) => entry.params.q === 'frieren' && entry.params.limit === '3' && entry.params.cat === '5070' && entry.params.t === 'tvsearch'));
    assert.ok(seen.every((entry) => !entry.path.includes('/indexers/all/')), 'a group search never sends the unfiltered all request');

    // Explicit indexer: all + group expands to saved indexers and keeps only the category match.
    seen.length = 0;
    const movies = await search({ group: 'movies', indexer: 'all', query: 'movie night' });
    assert.equal(movies.ok, true);
    assert.deepEqual(movies.data.indexers, ['bangumi-moe']);
    assert.deepEqual(seen.map((entry) => entry.path.split('/')[4]), ['bangumi-moe']);

    // Explicit concrete indexers are intersected with the group.
    seen.length = 0;
    const explicit = await search({ group: 'anime', indexer: 'xxxclub, acgrip' });
    assert.equal(explicit.ok, true);
    assert.deepEqual(explicit.data.indexers, ['acgrip']);
    assert.deepEqual(seen.map((entry) => entry.path.split('/')[4]), ['acgrip']);

    // Without group the existing behavior is unchanged: search each saved concrete indexer.
    seen.length = 0;
    const plain = await search({ query: 'plain', limit: 2 });
    assert.equal(plain.ok, true);
    assert.equal(plain.data.group, undefined);
    assert.deepEqual(plain.data.indexers, ['acgrip', 'bangumi-moe', 'xxxclub']);
    assert.deepEqual(seen.map((entry) => entry.path.split('/')[4]), ['acgrip', 'bangumi-moe', 'xxxclub']);

    // No matching selected indexer: clear error and no search request is sent.
    seen.length = 0;
    const none = await search({ group: 'anime', indexer: 'xxxclub' });
    assert.equal(none.ok, false);
    assert.match(none.error, /没有属于「动漫」分类的索引器/);
    assert.equal(seen.length, 0);

    // Unknown group is rejected before any search.
    const invalid = await search({ group: 'bogus' });
    assert.equal(invalid.ok, false);
    assert.match(invalid.error, /group 无效/);
    assert.equal(seen.length, 0);

    // Legacy config without saved metadata reads configured indexers once via
    // Torznab t=indexers, classifies in memory, then searches the category matches.
    seen.length = 0;
    const legacyHost = createHost({
      current: { jackettUrl: url, jackettIndexers: ['acgrip'], jackettSelectedIndexers: ['all'] },
    }, secretsRef);
    const legacyAnime = await legacyHost.tools.jackett.execute({ action: 'search', query: 'legacy anime', group: 'anime' }, {});
    assert.equal(legacyAnime.ok, true);
    assert.deepEqual(legacyAnime.data.indexers, ['acgrip', 'bangumi-moe']);
    assert.equal(seen[0].params.t, 'indexers');
    assert.equal(seen[0].params.configured, 'true');
    assert.deepEqual(seen.slice(1).map((entry) => entry.path.split('/')[4]), ['acgrip', 'bangumi-moe']);
    assert.ok(seen.slice(1).every((entry) => entry.params.q === 'legacy anime'));

    seen.length = 0;
    const legacyNone = await legacyHost.tools.jackett.execute({ action: 'search', query: 'x', group: 'software' }, {});
    assert.equal(legacyNone.ok, false);
    assert.match(legacyNone.error, /没有属于「软件 \/ 应用」分类的索引器/);
    assert.deepEqual(seen.map((entry) => entry.params.t), ['indexers']);

    // The tool schema exposes group as a closed enum of plugin categories.
    const groupSchema = host.tools.jackett.parameters.properties.group;
    assert.deepEqual(groupSchema.enum, ['anime', 'movies', 'tv', 'music', 'books', 'games', 'software', 'adult', 'other']);
    assert.ok(host.tools.jackett.description.includes('group=anime'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
