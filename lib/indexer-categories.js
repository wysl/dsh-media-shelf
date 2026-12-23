/**
 * Indexer content classification for Jackett's Torznab `t=indexers` response.
 *
 * Jackett only tells us what an indexer *can* search: its Torznab category
 * caps plus free-form title/description text. There is no universal
 * "genre" field, so classification uses standard Torznab top-level category
 * IDs as the primary signal, with sub-category/custom-category names and
 * description keywords as supporting evidence (important for trackers that
 * put everything under 8000 Other or a custom category).
 *
 * Classification is multi-label: a general tracker can belong to several
 * content groups, and the same indexer ID may appear in more than one group.
 */

export const INDEXER_CATEGORY_DEFINITIONS = Object.freeze([
  Object.freeze({ id: 'anime', label: '动漫' }),
  Object.freeze({ id: 'movies', label: '电影' }),
  Object.freeze({ id: 'tv', label: '剧集 / 电视' }),
  Object.freeze({ id: 'music', label: '音乐' }),
  Object.freeze({ id: 'books', label: '书籍 / 漫画' }),
  Object.freeze({ id: 'games', label: '游戏' }),
  Object.freeze({ id: 'software', label: '软件 / 应用' }),
  Object.freeze({ id: 'adult', label: '成人' }),
  Object.freeze({ id: 'other', label: '其他' }),
]);

const CATEGORY_IDS = INDEXER_CATEGORY_DEFINITIONS.map((definition) => definition.id);
const KNOWN_CATEGORY_IDS = new Set(CATEGORY_IDS);
const INDEXER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_INDEXERS = 200;

// Standard Newznab/Torznab top-level categories exposed by Jackett.
const TOP_MOVIES = '2000';
const TOP_MUSIC = '3000';
const TOP_TV = '5000';
const TOP_BOOKS = '7000';
const TOP_GAMES = '1000'; // Console
const TOP_ADULT = '6000';

const RE_ANIME = /anime|动漫|動漫|动画|動畫/i;
const RE_MOVIES = /\bmovies?\b|\bfilms?\b|电影|電影|映画|映畫/i;
// Deliberately does NOT scan raw sub-category names for "TV": a "TV/Anime"
// sub-category means anime, not general television.
const RE_TV = /\btv\b|\btelevision\b|\bdrama\b|\bdorama\b|电视剧|電視劇|连续剧|連續劇|日剧|日劇|美剧|美劇|韩剧|韓劇|综艺|綜藝/i;
const RE_MUSIC = /music|\baudio\b(?!\s*books?\b)|lossless|\bmp3\b|\bflac\b|音乐|音樂|专辑|專輯/i;
const RE_BOOKS = /book|comic|manga|literature|ebook|novel|magazine|doujinshi|书籍|書籍|漫画|漫畫|小说|小說|杂志|雜誌/i;
const RE_GAMES = /game|gaming|console|\bxbox\b|\bplaystation\b|\bps[345]\b|\bnds\b|\bwii\b|\bswitch\b|游戏|遊戲|主机|主機|掌机|掌機/i;
const RE_SOFTWARE = /software|application|\bapps?\b|program|coding|\bcode\b|\b0day\b|\biso\b|\bmac\b|\bmacos\b|\bwindows\b|\blinux\b|\bandroid\b|软件|軟體|应用|應用|程式|编程|編程/i;
const RE_ADULT = /xxx|\b3x\b|\badult\b|hentai|\bjav\b|porn|\bnsfw\b|erotic|doujinshi|\br-?18\b|成人|情色|色情|里番|裏番|无码|無碼|有码|有碼|9kg-av|9kg-h/i;

function cleanText(value, max) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function normalizeCaps(categories) {
  const topIds = new Set();
  const subNames = [];
  const customNames = [];
  if (!Array.isArray(categories)) return { topIds, subNames, customNames };
  for (const raw of categories) {
    if (!raw || typeof raw !== 'object') continue;
    const id = cleanText(raw.id, 32);
    const name = cleanText(raw.name, 100);
    const isTop = [TOP_GAMES, TOP_MOVIES, TOP_MUSIC, '4000', TOP_TV, TOP_ADULT, TOP_BOOKS, '8000'].includes(id);
    if (isTop) topIds.add(id);
    // Custom categories (for example 100001 "Anime") and unrecognised
    // top-level categories carry site-specific meaning in their name.
    else if (name) customNames.push(name);
    if (Array.isArray(raw.subcats)) {
      for (const sub of raw.subcats) {
        const subName = cleanText(sub, 120);
        if (subName) subNames.push(subName);
      }
    }
  }
  return { topIds, subNames, customNames };
}

/**
 * Classify one indexer from its Torznab caps and/or title+description.
 * @param {{title?: string, description?: string, categories?: Array<{id?: string, name?: string, subcats?: string[]}>}} facts
 * @returns {string[]} category ids in display order; `other` when nothing matches
 */
export function classifyIndexer(facts = {}) {
  const title = cleanText(facts?.title, 200);
  const description = cleanText(facts?.description, 500);
  const { topIds, subNames, customNames } = normalizeCaps(facts?.categories);
  const textEvidence = `${title} ${description}`;
  const subEvidence = subNames.join(' ');
  const customEvidence = customNames.join(' ');
  const nameEvidence = `${subEvidence} ${customEvidence}`;
  const found = new Set();

  if (RE_ANIME.test(nameEvidence) || RE_ANIME.test(textEvidence)) found.add('anime');
  if (topIds.has(TOP_MOVIES) || RE_MOVIES.test(nameEvidence) || RE_MOVIES.test(textEvidence)) found.add('movies');

  // Television is claimed by explicit TV/drama evidence or by a real
  // non-anime TV sub-category; "TV/Anime" alone stays anime-only.
  const hasGeneralTvSubcat = subNames.some((name) => /^tv\//i.test(name) && !/^tv\/anime$/i.test(name));
  if ((topIds.has(TOP_TV) && hasGeneralTvSubcat) || RE_TV.test(textEvidence) || RE_TV.test(customEvidence)) found.add('tv');

  if (topIds.has(TOP_MUSIC) || RE_MUSIC.test(nameEvidence) || RE_MUSIC.test(textEvidence)) found.add('music');
  if (topIds.has(TOP_BOOKS) || RE_BOOKS.test(nameEvidence) || RE_BOOKS.test(textEvidence)) found.add('books');
  if (topIds.has(TOP_GAMES) || RE_GAMES.test(nameEvidence) || RE_GAMES.test(textEvidence)) found.add('games');

  const hasSoftwarePcSubcat = subNames.some((name) => /^pc\//i.test(name) && !/^pc\/games?$/i.test(name));
  if (hasSoftwarePcSubcat || RE_SOFTWARE.test(nameEvidence) || RE_SOFTWARE.test(textEvidence)) found.add('software');

  if (topIds.has(TOP_ADULT) || RE_ADULT.test(nameEvidence) || RE_ADULT.test(textEvidence)) found.add('adult');

  const ordered = CATEGORY_IDS.filter((id) => found.has(id));
  return ordered.length > 0 ? ordered : ['other'];
}

/** Clean metadata received from a test response before sending or saving it. */
export function normalizeIndexerMetadata(input) {
  if (!Array.isArray(input)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of input) {
    if (out.length >= MAX_INDEXERS) break;
    if (!raw || typeof raw !== 'object') continue;
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    if (!id || id.length > 80 || id === 'all' || !INDEXER_ID.test(id) || seen.has(id)) continue;
    seen.add(id);
    const title = cleanText(raw.title, 200) || id;
    const description = cleanText(raw.description, 500);
    const language = cleanText(raw.language, 32);
    const type = cleanText(raw.type, 32);
    let categories = [];
    if (Array.isArray(raw.categories)) {
      const given = new Set(raw.categories.filter((value) => typeof value === 'string' && KNOWN_CATEGORY_IDS.has(value)));
      if (given.size > 1) given.delete('other');
      categories = CATEGORY_IDS.filter((value) => given.has(value));
    }
    if (categories.length === 0) categories = classifyIndexer({ title, description, categories: [] });
    out.push({ id, title, description, language, type, categories });
  }
  return out;
}

/**
 * Build non-empty category groups. The same indexer ID intentionally appears
 * in every group it belongs to.
 * @param {Array<{id?: string, categories?: string[]}>} indexers
 * @returns {Array<{id: string, label: string, indexers: string[], count: number}>}
 */
export function buildIndexerGroups(indexers) {
  const list = Array.isArray(indexers) ? indexers : [];
  const entries = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!id) continue;
    const categories = new Set(Array.isArray(item.categories) ? item.categories.filter((value) => KNOWN_CATEGORY_IDS.has(value)) : []);
    entries.push({ id, categories });
  }
  const groups = [];
  for (const definition of INDEXER_CATEGORY_DEFINITIONS) {
    const ids = [];
    for (const entry of entries) {
      if (entry.categories.has(definition.id) && !ids.includes(entry.id)) ids.push(entry.id);
    }
    if (ids.length === 0) continue;
    ids.sort((a, b) => a.localeCompare(b));
    groups.push({ id: definition.id, label: definition.label, indexers: ids, count: ids.length });
  }
  return groups;
}
