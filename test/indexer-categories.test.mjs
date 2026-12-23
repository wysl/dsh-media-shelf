import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INDEXER_CATEGORY_DEFINITIONS,
  classifyIndexer,
  normalizeIndexerMetadata,
  buildIndexerGroups,
} from '../lib/indexer-categories.js';

const cap = (id, name, subcats = []) => ({ id, name, subcats });

test('classifyIndexer uses standard Torznab top-level categories as multi-label signals', () => {
  assert.deepEqual(classifyIndexer({
    title: 'Lib',
    description: '',
    categories: [cap('7000', 'Books')],
  }), ['books']);

  assert.deepEqual(classifyIndexer({
    title: 'General',
    description: 'MOVIES / TV / GENERAL',
    categories: [
      cap('1000', 'Console'),
      cap('2000', 'Movies', ['Movies/HD']),
      cap('3000', 'Audio'),
      cap('4000', 'PC', ['PC/Games']),
      cap('5000', 'TV', ['TV/Other']),
      cap('7000', 'Books'),
    ],
  }), ['movies', 'tv', 'music', 'books', 'games']);
});

test('classifyIndexer does not turn TV/Anime into a general TV category', () => {
  assert.deepEqual(classifyIndexer({
    title: 'Anime Tracker',
    description: 'Eastern media',
    categories: [cap('5000', 'TV', ['TV/Anime'])],
  }), ['anime']);

  assert.deepEqual(classifyIndexer({
    title: 'Private HD Tracker',
    description: 'CHINESE Private Tracker for HD MOVIES / TV / GENERAL',
    categories: [
      cap('2000', 'Movies'),
      cap('5000', 'TV', ['TV/Other', 'TV/Sport', 'TV/Anime', 'TV/Documentary']),
    ],
  }), ['anime', 'movies', 'tv']);
});

test('classifyIndexer reads description and custom category names', () => {
  assert.deepEqual(classifyIndexer({
    title: 'Nyaa-like',
    description: 'Public tracker for anime, manga, literature and music',
    categories: [],
  }), ['anime', 'music', 'books']);

  assert.deepEqual(classifyIndexer({
    title: 'E-Hentai',
    description: 'Public site for Hentai doujinshi, manga',
    categories: [cap('5000', 'TV', ['TV/Anime']), cap('100001', 'Anime')],
  }), ['anime', 'books', 'adult']);

  assert.deepEqual(classifyIndexer({
    title: 'Bangumi-like',
    description: 'Public torrent site for ANIME',
    categories: [
      cap('1000', 'Console'),
      cap('2000', 'Movies'),
      cap('5000', 'TV', ['TV/Anime']),
      cap('121599', 'Anime'),
      cap('122298', 'Dorama'),
    ],
  }), ['anime', 'movies', 'tv', 'games']);

  assert.deepEqual(classifyIndexer({
    title: 'General clone',
    description: 'KickAssTorrent clone for MOVIES / TV / GENERAL',
    categories: [
      cap('4000', 'PC'),
      cap('100001', 'Anime'),
      cap('100002', 'Apps'),
      cap('100003', 'Games'),
      cap('100004', 'Books'),
      cap('100005', 'Adult'),
      cap('100006', 'Music'),
      cap('100007', 'TV'),
    ],
  }), ['anime', 'movies', 'tv', 'music', 'books', 'games', 'software', 'adult']);
});

test('classifyIndexer falls back to other only when no category matches', () => {
  assert.deepEqual(classifyIndexer({ title: 'Mystery', description: 'Something else', categories: [] }), ['other']);
  assert.deepEqual(classifyIndexer({ title: '', description: '', categories: [] }), ['other']);
  assert.deepEqual(classifyIndexer(), ['other']);
  const ids = INDEXER_CATEGORY_DEFINITIONS.map((definition) => definition.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes('other'));
});

test('normalizeIndexerMetadata sanitizes fields and preserves category order', () => {
  const long = 'x'.repeat(700);
  const out = normalizeIndexerMetadata([
    { id: ' ../bad', title: 'Bad' },
    {
      id: 'good',
      title: '  Good   Tracker ',
      description: ` line1\n line2 ${long}`,
      language: 'en-US',
      type: 'public',
      categories: ['books', 'bogus', 'anime', 'books'],
    },
    { id: 'good', title: 'Duplicate' },
    { id: 'all', title: 'Reserved' },
    { id: 'fallback', title: 'Mystery', description: 'No keywords', categories: ['bogus'] },
    { id: 'fromtext', title: 'Manga Reader', description: 'Comics and novels', categories: [] },
    null,
  ]);
  assert.deepEqual(out.map((entry) => entry.id), ['good', 'fallback', 'fromtext']);
  assert.equal(out[0].title, 'Good Tracker');
  assert.equal(out[0].description.length, 500);
  assert.ok(out[0].description.startsWith('line1 line2'));
  assert.deepEqual(out[0].categories, ['anime', 'books']);
  assert.deepEqual(out[1].categories, ['other']);
  assert.deepEqual(out[2].categories, ['books']);
  assert.deepEqual(normalizeIndexerMetadata('nope'), []);
  assert.deepEqual(normalizeIndexerMetadata(null), []);
});

test('buildIndexerGroups repeats an indexer in every matching category and omits empty groups', () => {
  const meta = normalizeIndexerMetadata([
    {
      id: 'zeta',
      title: 'Zeta',
      description: 'Anime, manga and games',
      language: 'en-US',
      type: 'public',
      categories: ['games', 'anime', 'books'],
    },
    { id: 'alpha', title: 'Alpha', description: '', language: '', type: '', categories: ['anime'] },
  ]);
  assert.deepEqual(meta[0].categories, ['anime', 'books', 'games']);
  assert.deepEqual(buildIndexerGroups(meta).map((group) => [group.id, group.label, group.indexers, group.count]), [
    ['anime', '动漫', ['alpha', 'zeta'], 2],
    ['books', '书籍 / 漫画', ['zeta'], 1],
    ['games', '游戏', ['zeta'], 1],
  ]);
  assert.deepEqual(buildIndexerGroups([]), []);
});
