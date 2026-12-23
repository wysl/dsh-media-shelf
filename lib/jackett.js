/** Jackett Torznab client and result normalizer. */
import { ShelfError, httpRequest, sanitizeServerMessage } from './http.js';
import { parseXml, findFirst, findAll, childOf, childrenOf, textOf } from './xml.js';
import { classifyIndexer, buildIndexerGroups } from './indexer-categories.js';

const INDEXER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SEARCH_TYPES = new Set(['search', 'tvsearch', 'movie', 'music', 'book']);

export function isValidIndexerId(value) {
  return typeof value === 'string' && INDEXER_ID.test(value.trim());
}

export function normalizeIndexerList(input) {
  let list = input;
  if (typeof input === 'string') list = input.split(/[\s,，]+/);
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const value = item.trim();
    if (!value) continue;
    if (value.length > 80 || !INDEXER_ID.test(value)) {
      throw new ShelfError(`索引器 ID 无效：${value.slice(0, 40)}`, 'INVALID_INDEXER', 400);
    }
    if (!out.includes(value)) out.push(value);
  }
  return out.slice(0, 200);
}

/**
 * Normalize a saved/requested default-indexer selection.
 * `all` is exclusive; any number of concrete indexer IDs may be combined.
 */
export function normalizeSelectedIndexers(input) {
  let list = input;
  if (typeof input === 'string') list = input.split(/[\s,，]+/);
  if (list === undefined || list === null) list = [];
  if (!Array.isArray(list)) throw new ShelfError('索引器选择格式无效', 'INVALID_INDEXER', 400);
  const out = [];
  let all = false;
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (!id) continue;
    if (id === 'all') { all = true; continue; }
    if (id.length > 80 || !INDEXER_ID.test(id)) {
      throw new ShelfError(`索引器 ID 无效：${id.slice(0, 40)}`, 'INVALID_INDEXER', 400);
    }
    if (!out.includes(id)) out.push(id);
  }
  if (all || out.length === 0) return ['all'];
  return out;
}

export function formatSize(bytes) {
  const size = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (size >= 1073741824) return (size / 1073741824).toFixed(2) + ' GB';
  if (size >= 1048576) return (size / 1048576).toFixed(0) + ' MB';
  return size + ' B';
}

function torznabAttr(item, name) {
  const attrs = childrenOf(item, 'attr');
  for (const attr of attrs) {
    if (attr.attrs?.name === name) return attr.attrs.value;
  }
  return undefined;
}

function cleanCoverUrl(url) {
  if (!url) return undefined;
  return String(url).split('&file=')[0].split('&map=')[0];
}

function positiveInt(value, fallback) {
  const number = Number.parseInt(value ?? '', 10);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function cleanText(value, max) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Read the Torznab <caps><categories> block into plain objects. */
function parseCapabilityCategories(node) {
  const caps = childOf(node, 'caps');
  const categoriesNode = caps ? findFirst(caps, 'categories') : undefined;
  const out = [];
  for (const category of childrenOf(categoriesNode, 'category')) {
    const id = cleanText(category.attrs?.id, 32);
    const name = cleanText(category.attrs?.name, 100);
    if (!id && !name) continue;
    const subcats = [];
    for (const sub of childrenOf(category, 'subcat')) {
      const subName = cleanText(sub.attrs?.name, 120);
      if (subName && !subcats.includes(subName)) subcats.push(subName);
    }
    out.push({ id, name, subcats });
  }
  return out;
}

/** Extract normalized items from a Torznab RSS document. */
export function parseTorznab(xml, fallbackIndexer = 'all') {
  const doc = parseXml(xml);
  const errorNode = findFirst(doc, 'error');
  if (errorNode) {
    const description = errorNode.attrs?.description || errorNode.attrs?.message || textOf(errorNode) || '未知错误';
    const code = errorNode.attrs?.code ? `（${errorNode.attrs.code}）` : '';
    throw new ShelfError(`Jackett 返回错误${code}：${sanitizeServerMessage(description).slice(0, 160)}`, 'JACKETT_API_ERROR', 502);
  }
  const rss = findFirst(doc, 'rss');
  const channel = rss ? childOf(rss, 'channel') : findFirst(doc, 'channel');
  if (!rss && !channel) {
    throw new ShelfError('Jackett 返回的内容不是 Torznab 结果，请检查服务器地址和 API Key', 'JACKETT_BAD_RESPONSE', 502);
  }
  const rawItems = findAll(channel ?? rss, 'item');
  const items = rawItems.map((item, index) => {
    const title = textOf(childOf(item, 'title')) || '?';
    const enclosure = childOf(item, 'enclosure');
    const sizeBytes = positiveInt(textOf(childOf(item, 'size')) || enclosure?.attrs?.length, 0);
    const seedersRaw = torznabAttr(item, 'seeders');
    const peersRaw = torznabAttr(item, 'peers');
    const downloadFactorRaw = torznabAttr(item, 'downloadvolumefactor');
    const downloadFactor = downloadFactorRaw === undefined || downloadFactorRaw === '' ? 1 : Number(downloadFactorRaw);
    const magnetUri = torznabAttr(item, 'magneturl') || undefined;
    const infohash = torznabAttr(item, 'infohash') || undefined;
    const coverUrl = cleanCoverUrl(torznabAttr(item, 'coverurl'));
    let source = textOf(childOf(item, 'jackettindexer'));
    if (!source) source = fallbackIndexer;
    const detailsUrl = textOf(childOf(item, 'link')) || textOf(childOf(item, 'guid')) || undefined;
    const out = {
      index: index + 1,
      title,
      sizeBytes,
      sizeText: formatSize(sizeBytes),
      seeders: positiveInt(seedersRaw, null),
      peers: positiveInt(peersRaw, null),
      source: source.trim() || fallbackIndexer,
      freeleech: Number.isFinite(downloadFactor) && downloadFactor === 0,
      downloadFactor: Number.isFinite(downloadFactor) ? downloadFactor : 1,
      publishDate: textOf(childOf(item, 'pubDate')) || undefined,
      detailsUrl,
      magnetUri,
      infohash,
      coverUrl,
    };
    for (const key of Object.keys(out)) if (out[key] === undefined || out[key] === null) delete out[key];
    return out;
  });
  return items;
}

export class JackettClient {
  constructor({ baseUrl, apiKey, timeoutMs = 20000 }) {
    this.baseUrl = baseUrl;
    this.apiKey = apiKey;
    this.timeoutMs = timeoutMs;
  }

  _url(path, params = {}) {
    const url = new URL(this.baseUrl + path);
    url.searchParams.set('apikey', this.apiKey);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
    }
    return url;
  }

  async _readError(response) {
    let text = '';
    try { text = await response.text(); } catch { /* ignore */ }
    const cleaned = sanitizeServerMessage(text, [this.apiKey]);
    return cleaned ? `：${cleaned}` : '';
  }

  /**
   * Read configured indexers through the API-key-only Torznab `t=indexers`
   * endpoint (`configured=true`). This is the same credential-free-of-cookies
   * route as search; `/api/v2.0/indexers` is a dashboard endpoint and is never
   * called here.
   */
  async fetchConfiguredIndexers(signal) {
    const response = await httpRequest(this._url('/api/v2.0/indexers/all/results/torznab/api', { t: 'indexers', configured: 'true' }), {
      headers: { accept: 'application/xml, text/xml, */*' },
      timeoutMs: this.timeoutMs,
      signal,
    });
    if (!response.ok) {
      let text = '';
      try { text = await response.text(); } catch { /* ignore */ }
      let description = '';
      try {
        const doc = parseXml(text);
        const errorNode = findFirst(doc, 'error');
        if (errorNode) description = errorNode.attrs?.description || errorNode.attrs?.message || textOf(errorNode);
      } catch { /* not XML */ }
      if (!description) description = sanitizeServerMessage(text, [this.apiKey]);
      const suffix = description ? `：${description}` : '';
      if (response.status === 401 || response.status === 403 || /api\s*key/i.test(description)) {
        throw new ShelfError(`Jackett 拒绝了 API Key（HTTP ${response.status}）${suffix}`, 'JACKETT_UNAUTHORIZED', 502);
      }
      throw new ShelfError(`Jackett 返回错误（HTTP ${response.status}）${suffix}`, 'JACKETT_HTTP_ERROR', 502);
    }
    const xml = await response.text();
    let doc;
    try {
      doc = parseXml(xml);
    } catch {
      throw new ShelfError('Jackett 返回的内容无法解析，请检查服务器地址是否指向 Jackett', 'JACKETT_BAD_RESPONSE', 502);
    }
    const errorNode = findFirst(doc, 'error');
    if (errorNode) {
      const description = errorNode.attrs?.description || errorNode.attrs?.message || textOf(errorNode) || '未知错误';
      const code = errorNode.attrs?.code ? `（${errorNode.attrs.code}）` : '';
      throw new ShelfError(`Jackett 拒绝了 API Key${code}：${sanitizeServerMessage(description, [this.apiKey]).slice(0, 160)}`, 'JACKETT_UNAUTHORIZED', 502);
    }
    const root = findFirst(doc, 'indexers');
    if (!root) {
      throw new ShelfError('Jackett 返回的内容不是 Torznab 索引器列表，请检查服务器地址和 API Key', 'JACKETT_BAD_RESPONSE', 502);
    }
    const indexers = [];
    const seen = new Set();
    for (const node of childrenOf(root, 'indexer')) {
      const id = typeof node.attrs?.id === 'string' ? node.attrs.id.trim() : '';
      if (!id || node.attrs?.configured === 'false' || seen.has(id)) continue;
      seen.add(id);
      const title = cleanText(textOf(childOf(node, 'title')), 200) || id;
      const description = cleanText(textOf(childOf(node, 'description')), 500);
      const language = cleanText(textOf(childOf(node, 'language')), 32);
      const type = cleanText(textOf(childOf(node, 'type')), 32);
      const categories = classifyIndexer({
        title,
        description,
        categories: parseCapabilityCategories(node),
      });
      indexers.push({ id, title, description, language, type, categories });
    }
    indexers.sort((a, b) => a.id.localeCompare(b.id));
    return indexers;
  }

  /**
   * Validate the API key and return the configured indexers. Both come from
   * the Torznab `t=indexers` request using only the apikey query parameter.
   */
  async test(signal) {
    const indexers = await this.fetchConfiguredIndexers(signal);
    return {
      apiKeyValid: true,
      endpoint: 'torznab',
      indexer: 'all',
      indexers,
      groups: buildIndexerGroups(indexers),
      count: indexers.length,
    };
  }

  /** Torznab search on one indexer or all of them. */
  async search({ query, indexer = 'all', limit = 10, category, type = 'search' } = {}, signal) {
    if (typeof query !== 'string' || query.trim() === '') {
      throw new ShelfError('缺少搜索关键词 query', 'INVALID_ARGUMENT', 400);
    }
    const indexerId = typeof indexer === 'string' && indexer.trim() ? indexer.trim() : 'all';
    if (indexerId !== 'all' && !isValidIndexerId(indexerId)) {
      throw new ShelfError(`索引器 ID 无效：${indexerId.slice(0, 40)}`, 'INVALID_INDEXER', 400);
    }
    const searchType = typeof type === 'string' && type.trim() ? type.trim() : 'search';
    if (!SEARCH_TYPES.has(searchType)) {
      throw new ShelfError('type 只能是 search、tvsearch、movie、music 或 book', 'INVALID_ARGUMENT', 400);
    }
    let count = 10;
    if (limit !== undefined && limit !== null) {
      const parsed = Number(limit);
      if (!Number.isFinite(parsed)) throw new ShelfError('limit 必须是数字', 'INVALID_ARGUMENT', 400);
      count = Math.min(100, Math.max(1, Math.round(parsed)));
    }
    const path = `/api/v2.0/indexers/${encodeURIComponent(indexerId)}/results/torznab/api`;
    const url = this._url(path, {
      q: query.trim(),
      t: searchType,
      limit: count,
      cat: typeof category === 'string' && category.trim() ? category.trim() : undefined,
    });
    const response = await httpRequest(url, {
      headers: { accept: 'application/rss+xml, application/xml, text/xml, */*' },
      timeoutMs: this.timeoutMs,
      signal,
    });
    if (!response.ok) {
      const detail = await this._readError(response);
      if (response.status === 401 || response.status === 403) {
        throw new ShelfError(`Jackett 拒绝访问（HTTP ${response.status}），请检查 API Key${detail}`, 'JACKETT_UNAUTHORIZED', 502);
      }
      throw new ShelfError(`Jackett 返回错误（HTTP ${response.status}）${detail}`, 'JACKETT_HTTP_ERROR', 502);
    }
    const xml = await response.text();
    if (!xml.trim()) throw new ShelfError('Jackett 返回了空响应', 'JACKETT_BAD_RESPONSE', 502);
    const items = parseTorznab(xml, indexerId);
    return { query: query.trim(), indexer: indexerId, type: searchType, count: items.length, items };
  }

  /**
   * Search one or several selected indexers. `all` is a single aggregate
   * request; concrete selections are queried separately in parallel and
   * their results merged. One failing tracker does not hide the others.
   */
  async searchMany({ query, indexers = ['all'], limit = 10, category, type = 'search' } = {}, signal) {
    if (typeof query !== 'string' || query.trim() === '') {
      throw new ShelfError('缺少搜索关键词 query', 'INVALID_ARGUMENT', 400);
    }
    const selected = normalizeSelectedIndexers(indexers);
    if (selected.includes('all') || selected.length === 1) {
      const single = await this.search({ query, indexer: selected[0], limit, category, type }, signal);
      return {
        ...single,
        indexers: selected,
        perIndexer: [{ indexer: selected[0], count: single.count }],
      };
    }
    const settled = await Promise.all(selected.map(async (indexer) => {
      try {
        const result = await this.search({ query, indexer, limit, category, type }, signal);
        return { indexer, result };
      } catch (error) {
        return { indexer, error: error instanceof Error ? error.message : String(error) };
      }
    }));
    const items = [];
    const perIndexer = [];
    const errors = [];
    for (const entry of settled) {
      if (entry.error) {
        perIndexer.push({ indexer: entry.indexer, count: 0, error: entry.error });
        errors.push({ indexer: entry.indexer, error: entry.error });
        continue;
      }
      for (const item of entry.result.items) items.push({ ...item });
      perIndexer.push({ indexer: entry.indexer, count: entry.result.count });
    }
    if (items.length === 0 && errors.length === selected.length) {
      throw new ShelfError(
        `所选索引器搜索失败：${errors.map((e) => `${e.indexer}（${e.error}）`).join('；')}`,
        'JACKETT_SEARCH_FAILED', 502
      );
    }
    items.forEach((item, position) => { item.index = position + 1; });
    const out = {
      query: query.trim(),
      indexer: selected.join(','),
      indexers: selected,
      type,
      count: items.length,
      items,
      perIndexer,
    };
    if (errors.length > 0) out.errors = errors;
    return out;
  }
}
