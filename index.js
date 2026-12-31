/**
 * dsh-media-shelf — Host half.
 * Connects Jackett, qBittorrent, Emby, QNAP File Station and MDCx to DSH: visual configuration API + agent tools.
 */
import { readFileSync } from 'node:fs';
import { ShelfError, normalizeBaseUrl } from './lib/http.js';
import { EmbyClient, normalizeMediaServerType } from './lib/emby.js';
import {
  JackettClient,
  normalizeIndexerList,
  normalizeSelectedIndexers,
  isValidIndexerId,
} from './lib/jackett.js';
import {
  INDEXER_CATEGORY_DEFINITIONS,
  normalizeIndexerMetadata,
  buildIndexerGroups,
} from './lib/indexer-categories.js';
import { QbittorrentClient } from './lib/qbittorrent.js';
import { QnapFileStationClient } from './lib/qnap.js';
import { MdcxClient, MDCX_UPDATABLE_CONFIG } from './lib/mdcx.js';
import {
  BACKUP_FORMAT,
  BACKUP_SCHEMA_VERSION,
  BACKUP_SECRET_KEYS,
  validateBackup,
  isEncryptedBackup,
  encryptBackup,
  decryptBackup,
} from './lib/backup.js';

export const name = '@wysl/dsh-media-shelf';

const VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
const API_PREFIX = '/plugins/dsh-media-shelf/api';
const SECRET_SCOPE = 'dsh-media-shelf';
const EMBY_TIMEOUT_MS = 15000;
const JACKETT_TIMEOUT_MS = 20000;
const QBIT_TIMEOUT_MS = 15000;
const QNAP_TIMEOUT_MS = 20000;
const MDCX_TIMEOUT_MS = 20000;
const INDEXER_CATEGORY_IDS = INDEXER_CATEGORY_DEFINITIONS.map((definition) => definition.id);
const INDEXER_CATEGORY_ALIASES = new Map([
  ['动漫', 'anime'], ['动画', 'anime'],
  ['电影', 'movies'], ['影视', 'movies'],
  ['剧集', 'tv'], ['电视剧', 'tv'], ['电视', 'tv'],
  ['音乐', 'music'],
  ['书籍', 'books'], ['漫画', 'books'], ['书籍/漫画', 'books'], ['书籍 / 漫画', 'books'],
  ['游戏', 'games'],
  ['软件', 'software'], ['应用', 'software'], ['软件/应用', 'software'], ['软件 / 应用', 'software'],
  ['成人', 'adult'],
  ['其他', 'other'],
]);

/** Parse the optional `group` search argument into a category definition. */
function parseIndexerCategory(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new ShelfError('group 必须是内容分类字符串', 'INVALID_ARGUMENT', 400);
  const raw = value.trim();
  if (!raw) return null;
  const normalized = raw.toLowerCase();
  let definition = INDEXER_CATEGORY_DEFINITIONS.find((item) => item.id === normalized);
  if (!definition) {
    const alias = INDEXER_CATEGORY_ALIASES.get(raw);
    if (alias) definition = INDEXER_CATEGORY_DEFINITIONS.find((item) => item.id === alias);
  }
  if (!definition) {
    throw new ShelfError(`group 无效：${raw.slice(0, 40)}。可用值：${INDEXER_CATEGORY_IDS.join('、')}`, 'INVALID_ARGUMENT', 400);
  }
  return definition;
}

function unwrap(value) {
  if (value !== null && typeof value === 'object' && typeof value.get === 'function') {
    try { return value.get(); } catch { return undefined; }
  }
  return value;
}

function readString(config, key, fallback = '') {
  const value = unwrap(config?.[key]);
  if (value === undefined || value === null) return fallback;
  const text = String(value).trim();
  return text === '' ? fallback : text;
}

function readStringArray(config, key) {
  const value = unwrap(config?.[key]);
  if (!Array.isArray(value)) return [];
  return value.filter((item) => typeof item === 'string' && item.trim() !== '').map((item) => item.trim());
}

/** Default indexer selection: new multi-select field, with legacy single-value fallback. */
function readSelectedIndexers(config) {
  const stored = readStringArray(config, 'jackettSelectedIndexers');
  const source = stored.length > 0 ? stored : [readString(config, 'jackettIndexer', 'all')];
  const out = [];
  let all = false;
  for (const item of source) {
    if (item === 'all') { all = true; continue; }
    if (isValidIndexerId(item) && !out.includes(item)) out.push(item);
  }
  if (all || out.length === 0) return ['all'];
  return out;
}

/** Persisted indexer metadata (title, Description, Torznab facts, categories). */
function readIndexerMetadata(config) {
  const value = unwrap(config?.jackettIndexerMeta);
  return normalizeIndexerMetadata(Array.isArray(value) ? value : []);
}

/** Saved metadata restricted to the currently saved available indexers. */
function readSavedIndexerMetadata(config) {
  const available = readStringArray(config, 'jackettIndexers');
  return readIndexerMetadata(config).filter((entry) => available.includes(entry.id));
}

/** Keep only display-safe strings returned by qBittorrent for caching in config. */
function sanitizeQbInfo(value) {
  const out = {};
  if (!value || typeof value !== 'object') return out;
  for (const [key, max] of [['version', 80], ['webapiVersion', 80], ['defaultSavePath', 512]]) {
    if (typeof value[key] === 'string' && value[key].trim() !== '') out[key] = value[key].trim().slice(0, max);
  }
  return out;
}

function requireString(value, field) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ShelfError(`缺少参数 ${field}`, 'INVALID_ARGUMENT', 400);
  }
  return value.trim();
}

function optionalString(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function clampInt(value, fallback, min, max) {
  if (value === undefined || value === null || value === '') return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) throw new ShelfError('limit 必须是数字', 'INVALID_ARGUMENT', 400);
  return Math.min(max, Math.max(min, Math.round(number)));
}

function sendJson(res, status, payload) {
  if (res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('content-length', Buffer.byteLength(body));
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    // The Jackett save body can include metadata (title/Description/categories) for up to 200 indexers.
    if (size > 512 * 1024) throw new ShelfError('请求体过大', 'BODY_TOO_LARGE', 413);
    chunks.push(chunk);
  }
  if (size === 0) return {};
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ShelfError('请求格式无效', 'BAD_JSON', 400);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ShelfError('请求格式无效', 'BAD_JSON', 400);
  }
  return parsed;
}

const TOOL_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    ok: { type: 'boolean' },
    error: { type: 'string' },
    data: { type: 'object', additionalProperties: true },
  },
  required: ['ok'],
  additionalProperties: true,
};

async function runTool(fn) {
  try {
    return { ok: true, data: await fn() };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

function renderJsonResult(label, value) {
  if (!value || value.ok !== true) {
    return [{ type: 'text', text: `${label} 操作失败：${value?.error || '未知错误'}` }];
  }
  return [{ type: 'text', text: JSON.stringify(value.data, null, 2) }];
}

function formatRate(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '未知';
  if (value < 1024) return `${value} B/s`;
  const units = ['KB/s', 'MB/s', 'GB/s', 'TB/s'];
  let number = value / 1024;
  let unit = 0;
  while (number >= 1024 && unit < units.length - 1) { number /= 1024; unit += 1; }
  return `${number.toFixed(number >= 100 ? 0 : 1)} ${units[unit]}`;
}

export function apply(ctx, config) {
  const logger = ctx.logger;

  // ------------------------------------------------------------------
  // Credentials: API keys live in DSH's credential store, never in config.
  // ------------------------------------------------------------------
  const secretKey = (service) => `${SECRET_SCOPE}/${service}`;

  async function getSecret(service, { preserveWhitespace = false } = {}) {
    const credentials = ctx.get?.('credentials');
    if (!credentials || typeof credentials.readRecord !== 'function') return '';
    try {
      const record = await credentials.readRecord(secretKey(service));
      if (record && record.kind === 'api-key' && typeof record.key === 'string') return preserveWhitespace ? record.key : record.key.trim();
      return '';
    } catch (error) {
      logger?.warn?.(`[dsh-media-shelf] 读取 ${service} 凭据失败: ${error?.message || error}`);
      return '';
    }
  }

  async function setSecret(service, value) {
    const credentials = ctx.get?.('credentials');
    if (!credentials || typeof credentials.modifyRecord !== 'function') {
      throw new ShelfError('凭据服务不可用，无法保存凭据', 'CREDENTIALS_UNAVAILABLE', 503);
    }
    await credentials.modifyRecord(secretKey(service), async () => ({ kind: 'api-key', key: value }));
  }

  async function clearSecret(service) {
    const credentials = ctx.get?.('credentials');
    if (!credentials || typeof credentials.deleteRecord !== 'function') {
      throw new ShelfError('凭据服务不可用，无法清除凭据', 'CREDENTIALS_UNAVAILABLE', 503);
    }
    await credentials.deleteRecord(secretKey(service));
  }

  /** Read a credential for backup/rollback, failing loudly instead of silently exporting "". */
  async function readSecretRecord(service) {
    const credentials = ctx.get?.('credentials');
    if (!credentials || typeof credentials.readRecord !== 'function') {
      throw new ShelfError('凭据服务不可用，无法读取完整配置', 'CREDENTIALS_UNAVAILABLE', 503);
    }
    let record;
    try {
      record = await credentials.readRecord(secretKey(service));
    } catch {
      throw new ShelfError(`读取 ${service} 凭据失败，未导出或导入任何配置`, 'CREDENTIALS_READ_FAILED', 503);
    }
    if (!record || record.kind !== 'api-key' || typeof record.key !== 'string') return '';
    return record.key;
  }

  // ------------------------------------------------------------------
  // Persistence: non-secret fields live in this plugin's own config row,
  // written through DSH's config editor (which validates and recomposes).
  // ------------------------------------------------------------------
  async function saveSettings(patch) {
    const editor = ctx.get?.('configEditor');
    const entry = ctx.fiber?.entry;
    if (!editor || typeof editor.edit !== 'function' || entry === undefined) {
      throw new ShelfError('配置服务不可用，无法保存配置', 'SETTINGS_UNAVAILABLE', 503);
    }
    if (Object.keys(patch).length === 0) return;
    try {
      await editor.edit(entry, (current) => ({ ...current, ...patch }));
    } catch (error) {
      throw new ShelfError(`保存配置失败：${error?.message || error}`, 'SETTINGS_SAVE_FAILED', 500);
    }
  }

  /**
   * Atomically update one service's secret (optional) and non-secret settings.
   * If saving settings fails, roll back any credential write/deletion.
   */
  async function saveServiceConfig({ service, newSecret = '', clearSecretFlag = false, settingsPatch, preserveWhitespace = false }) {
    const willWrite = newSecret !== '';
    const willClear = !willWrite && clearSecretFlag === true;
    const secretChanged = willWrite || willClear;
    let previousSecret = '';
    if (secretChanged) {
      previousSecret = await readSecretRecord(service);
      if (willWrite) await setSecret(service, newSecret);
      else await clearSecret(service);
    }
    try {
      await saveSettings(settingsPatch);
    } catch (error) {
      if (secretChanged) {
        try {
          if (previousSecret === '') await clearSecret(service);
          else await setSecret(service, previousSecret);
        } catch {
          // Best-effort rollback; surface the original settings save error.
        }
      }
      throw error;
    }
    const current = await buildStatus();
    const hasSecret = willWrite || (!willClear && (await getSecret(service, { preserveWhitespace })) !== '');
    return { current, hasSecret };
  }

  function statusFrom(sourceConfig, hasSecret) {
    const embyUrl = readString(sourceConfig, 'embyUrl');
    const rawServerType = readString(sourceConfig, 'embyServerType', 'emby');
    const embyServerType = rawServerType === 'jellyfin' ? 'jellyfin' : 'emby';
    const jackettUrl = readString(sourceConfig, 'jackettUrl');
    const jackettIndexers = readStringArray(sourceConfig, 'jackettIndexers');
    const jackettIndexerMeta = readIndexerMetadata(sourceConfig).filter((entry) => jackettIndexers.includes(entry.id));
    const qbUrl = readString(sourceConfig, 'qbUrl');
    const qbUsername = readString(sourceConfig, 'qbUsername');
    const qnapUrl = readString(sourceConfig, 'qnapUrl');
    const qnapUsername = readString(sourceConfig, 'qnapUsername');
    return {
      ok: true,
      version: VERSION,
      emby: {
        url: embyUrl,
        serverType: embyServerType,
        hasKey: hasSecret.emby === true,
        configured: embyUrl !== '' && hasSecret.emby === true,
      },
      jackett: {
        url: jackettUrl,
        hasKey: hasSecret.jackett === true,
        configured: jackettUrl !== '' && hasSecret.jackett === true,
        indexers: jackettIndexers,
        indexerMeta: jackettIndexerMeta,
        indexerGroups: buildIndexerGroups(jackettIndexerMeta),
        selectedIndexers: readSelectedIndexers(sourceConfig),
      },
      qbittorrent: {
        url: qbUrl,
        username: qbUsername,
        hasPassword: hasSecret.qbittorrent === true,
        configured: qbUrl !== '' && qbUsername !== '' && hasSecret.qbittorrent === true,
        version: readString(sourceConfig, 'qbVersion'),
        webapiVersion: readString(sourceConfig, 'qbWebapiVersion'),
        defaultSavePath: readString(sourceConfig, 'qbDefaultSavePath'),
      },
      qnap: {
        url: qnapUrl,
        username: qnapUsername,
        hasPassword: hasSecret.qnap === true,
        configured: qnapUrl !== '' && qnapUsername !== '' && hasSecret.qnap === true,
      },
      mdcx: {
        url: readString(sourceConfig, 'mdcxUrl'),
        hasKey: hasSecret.mdcx === true,
        configured: readString(sourceConfig, 'mdcxUrl') !== '' && hasSecret.mdcx === true,
      },
    };
  }

  async function buildStatus() {
    const embyKey = await getSecret('emby');
    const jackettKey = await getSecret('jackett');
    const qbPassword = await getSecret('qbittorrent', { preserveWhitespace: true });
    const qnapPassword = await getSecret('qnap', { preserveWhitespace: true });
    const mdcxKey = await getSecret('mdcx');
    return statusFrom(config, {
      emby: embyKey !== '',
      jackett: jackettKey !== '',
      qbittorrent: qbPassword !== '',
      qnap: qnapPassword !== '',
      mdcx: mdcxKey !== '',
    });
  }

  async function buildBackup() {
    const exportUrl = (key) => {
      const value = readString(config, key);
      return value === '' ? '' : normalizeBaseUrl(value);
    };
    const indexers = normalizeIndexerList(readStringArray(config, 'jackettIndexers')).filter((id) => id !== 'all');
    const selectedIndexers = readSelectedIndexers(config);
    for (const id of selectedIndexers) {
      if (id !== 'all' && !indexers.includes(id)) indexers.push(id);
    }
    const indexerMeta = readSavedIndexerMetadata(config).filter((entry) => indexers.includes(entry.id));
    const rawSecrets = {};
    for (const service of BACKUP_SECRET_KEYS) rawSecrets[service] = await readSecretRecord(service);
    return {
      format: BACKUP_FORMAT,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      pluginVersion: VERSION,
      exportedAt: new Date().toISOString(),
      config: {
        embyUrl: exportUrl('embyUrl'),
        embyServerType: readString(config, 'embyServerType', 'emby') === 'jellyfin' ? 'jellyfin' : 'emby',
        jackettUrl: exportUrl('jackettUrl'),
        jackettIndexers: indexers,
        jackettSelectedIndexers: selectedIndexers,
        jackettIndexerMeta: indexerMeta,
        qbUrl: exportUrl('qbUrl'),
        qbUsername: readString(config, 'qbUsername'),
        qbVersion: readString(config, 'qbVersion'),
        qbWebapiVersion: readString(config, 'qbWebapiVersion'),
        qbDefaultSavePath: readString(config, 'qbDefaultSavePath'),
        qnapUrl: exportUrl('qnapUrl'),
        qnapUsername: readString(config, 'qnapUsername'),
        mdcxUrl: exportUrl('mdcxUrl'),
      },
      secrets: {
        emby: (rawSecrets.emby || '').trim(),
        jackett: (rawSecrets.jackett || '').trim(),
        qbittorrent: rawSecrets.qbittorrent || '',
        qnap: rawSecrets.qnap || '',
        mdcx: (rawSecrets.mdcx || '').trim(),
      },
    };
  }

  // ------------------------------------------------------------------
  // Clients resolved from the saved configuration.
  // ------------------------------------------------------------------
  async function embyFromConfig() {
    const rawUrl = readString(config, 'embyUrl');
    if (!rawUrl) {
      throw new ShelfError('Emby / Jellyfin 尚未配置：请打开 DSH 的 插件 → 影音架 详情页，在媒体服务器中填写服务器地址并保存。', 'EMBY_NOT_CONFIGURED', 400);
    }
    const baseUrl = normalizeBaseUrl(rawUrl);
    const serverType = readString(config, 'embyServerType', 'emby') === 'jellyfin' ? 'jellyfin' : 'emby';
    const apiKey = await getSecret('emby');
    if (!apiKey) {
      throw new ShelfError('Emby / Jellyfin 尚未配置 API Key：请打开 DSH 的 插件 → 影音架 详情页，在媒体服务器中填写并保存。', 'EMBY_NOT_CONFIGURED', 400);
    }
    return new EmbyClient({ baseUrl, apiKey, serverType, timeoutMs: EMBY_TIMEOUT_MS });
  }

  async function jackettFromConfig() {
    const rawUrl = readString(config, 'jackettUrl');
    if (!rawUrl) {
      throw new ShelfError('Jackett 尚未配置：请打开 DSH 的 插件 → 影音架 详情页，在 Jackett 中填写服务器地址并保存。', 'JACKETT_NOT_CONFIGURED', 400);
    }
    const baseUrl = normalizeBaseUrl(rawUrl);
    const apiKey = await getSecret('jackett');
    if (!apiKey) {
      throw new ShelfError('Jackett 尚未配置 API Key：请打开 DSH 的 插件 → 影音架 详情页，在 Jackett 中填写并保存。', 'JACKETT_NOT_CONFIGURED', 400);
    }
    return new JackettClient({ baseUrl, apiKey, timeoutMs: JACKETT_TIMEOUT_MS });
  }

  async function qbittorrentFromConfig() {
    const rawUrl = readString(config, 'qbUrl');
    if (!rawUrl) {
      throw new ShelfError('qBittorrent 尚未配置：请打开 DSH 的 插件 → 影音架 详情页，在 qBittorrent 中填写 Web UI 地址并保存。', 'QB_NOT_CONFIGURED', 400);
    }
    const baseUrl = normalizeBaseUrl(rawUrl);
    const username = readString(config, 'qbUsername');
    if (!username) {
      throw new ShelfError('qBittorrent 尚未配置用户名：请打开 DSH 的 插件 → 影音架 详情页，在 qBittorrent 中填写并保存。', 'QB_NOT_CONFIGURED', 400);
    }
    const password = await getSecret('qbittorrent', { preserveWhitespace: true });
    if (!password) {
      throw new ShelfError('qBittorrent 尚未配置密码：请打开 DSH 的 插件 → 影音架 详情页，在 qBittorrent 中填写并保存。', 'QB_NOT_CONFIGURED', 400);
    }
    return new QbittorrentClient({ baseUrl, username, password, timeoutMs: QBIT_TIMEOUT_MS });
  }

  async function qnapFromConfig() {
    const rawUrl = readString(config, 'qnapUrl');
    if (!rawUrl) {
      throw new ShelfError('QNAP File Station 尚未配置：请打开 DSH 的 插件 → 影音架 详情页，在文件管理中填写 QTS 地址并保存。', 'QNAP_NOT_CONFIGURED', 400);
    }
    const baseUrl = normalizeBaseUrl(rawUrl);
    const username = readString(config, 'qnapUsername');
    if (!username) {
      throw new ShelfError('QNAP File Station 尚未配置用户名：请打开 DSH 的 插件 → 影音架 详情页，在文件管理中填写并保存。', 'QNAP_NOT_CONFIGURED', 400);
    }
    const password = await getSecret('qnap', { preserveWhitespace: true });
    if (!password) {
      throw new ShelfError('QNAP File Station 尚未配置密码：请打开 DSH 的 插件 → 影音架 详情页，在文件管理中填写并保存。', 'QNAP_NOT_CONFIGURED', 400);
    }
    return new QnapFileStationClient({ baseUrl, username, password, timeoutMs: QNAP_TIMEOUT_MS });
  }

  async function mdcxFromConfig() {
    const rawUrl = readString(config, 'mdcxUrl');
    if (!rawUrl) {
      throw new ShelfError('MDCx 尚未配置：请打开 DSH 的 插件 → 影音架 详情页，在 MDCx 中填写服务地址并保存。', 'MDCX_NOT_CONFIGURED', 400);
    }
    const baseUrl = normalizeBaseUrl(rawUrl);
    const apiKey = await getSecret('mdcx');
    if (!apiKey) {
      throw new ShelfError('MDCx 尚未配置 API Key：请打开 DSH 的 插件 → 影音架 详情页，在 MDCx 中填写并保存。', 'MDCX_NOT_CONFIGURED', 400);
    }
    return new MdcxClient({ baseUrl, apiKey, timeoutMs: MDCX_TIMEOUT_MS });
  }

  async function testAllServices(signal) {
    const status = await buildStatus();
    const specs = [
      {
        key: 'jackett',
        label: 'Jackett',
        configured: status.jackett.configured,
        run: async () => {
          const client = await jackettFromConfig();
          const info = await client.test(signal);
          return `${info.count} 个索引器`;
        },
      },
      {
        key: 'qbittorrent',
        label: 'qBittorrent',
        configured: status.qbittorrent.configured,
        run: async () => {
          const client = await qbittorrentFromConfig();
          const info = await client.test(signal);
          return `${info.version || 'qBittorrent'} (${info.connectionStatus || 'ok'})`;
        },
      },
      {
        key: 'emby',
        label: status.emby.serverType === 'jellyfin' ? 'Jellyfin' : 'Emby',
        configured: status.emby.configured,
        run: async () => {
          const client = await embyFromConfig();
          const info = await client.test(signal);
          return `${info.name}${info.version ? ` v${info.version}` : ''}`;
        },
      },
      {
        key: 'qnap',
        label: 'QNAP File Station',
        configured: status.qnap.configured,
        run: async () => {
          const client = await qnapFromConfig();
          const info = await client.test(signal);
          return `${info.shareCount} 个共享目录`;
        },
      },
      {
        key: 'mdcx',
        label: 'MDCx',
        configured: status.mdcx.configured,
        run: async () => {
          const client = await mdcxFromConfig();
          const info = await client.test(signal);
          return `WS 连接数 ${info.activeConnections}`;
        },
      },
    ];
    const entries = await Promise.all(specs.map(async (spec) => {
      if (!spec.configured) {
        return [spec.key, { label: spec.label, configured: false, ok: false, latencyMs: null, summary: '未配置' }];
      }
      const started = Date.now();
      try {
        const summary = await spec.run();
        return [spec.key, { label: spec.label, configured: true, ok: true, latencyMs: Math.max(0, Date.now() - started), summary }];
      } catch (error) {
        return [spec.key, {
          label: spec.label,
          configured: true,
          ok: false,
          latencyMs: Math.max(0, Date.now() - started),
          error: error instanceof Error ? error.message : String(error),
        }];
      }
    }));
    const results = Object.fromEntries(entries);
    const configured = entries.filter(([, value]) => value.configured).length;
    const healthy = entries.filter(([, value]) => value.configured && value.ok).length;
    const failed = configured - healthy;
    return {
      ok: true,
      checkedAt: new Date().toISOString(),
      summary: { total: specs.length, configured, healthy, failed },
      results,
    };
  }

  // ------------------------------------------------------------------
  // HTTP API used by the visual configuration page in the plugin detail view.
  // ------------------------------------------------------------------
  async function handleApi(req, res) {
    const method = req.method || 'GET';
    const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    const sub = pathname.startsWith(API_PREFIX + '/') ? pathname.slice(API_PREFIX.length + 1) : '';

    if (sub === 'status' && method === 'GET') {
      return sendJson(res, 200, await buildStatus());
    }

    if (sub === 'emby/test' && method === 'POST') {
      const body = await readJsonBody(req);
      const rawUrl = typeof body.url === 'string' && body.url.trim() !== '' ? body.url : readString(config, 'embyUrl');
      if (!rawUrl) throw new ShelfError('请填写媒体服务器地址', 'INVALID_URL', 400);
      const baseUrl = normalizeBaseUrl(rawUrl);
      const serverType = normalizeMediaServerType(
        typeof body.serverType === 'string' && body.serverType.trim() !== '' ? body.serverType : readString(config, 'embyServerType', 'emby')
      );
      const apiKey = typeof body.apiKey === 'string' && body.apiKey.trim() !== '' ? body.apiKey.trim() : await getSecret('emby');
      if (!apiKey) throw new ShelfError('请填写媒体服务器 API Key', 'EMBY_NO_KEY', 400);
      const client = new EmbyClient({ baseUrl, apiKey, serverType, timeoutMs: EMBY_TIMEOUT_MS });
      const info = await client.test(req.signal);
      return sendJson(res, 200, { ok: true, info });
    }

    if (sub === 'emby/save' && method === 'POST') {
      const body = await readJsonBody(req);
      const url = normalizeBaseUrl(body.url);
      const serverType = normalizeMediaServerType(
        typeof body.serverType === 'string' && body.serverType.trim() !== '' ? body.serverType : readString(config, 'embyServerType', 'emby')
      );
      const newKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
      // Saving recomposes the plugin; answer from the just-saved values so the
      // caller does not observe the retired instance's stale config snapshot.
      const { current, hasSecret: hasKey } = await saveServiceConfig({
        service: 'emby',
        newSecret: newKey,
        clearSecretFlag: body.clearKey === true,
        settingsPatch: { embyUrl: url, embyServerType: serverType },
      });
      return sendJson(res, 200, {
        ok: true,
        version: VERSION,
        emby: { url, serverType, hasKey, configured: url !== '' && hasKey },
        jackett: current.jackett,
        qbittorrent: current.qbittorrent,
        qnap: current.qnap,
        mdcx: current.mdcx,
      });
    }

    if (sub === 'jackett/test' && method === 'POST') {
      const body = await readJsonBody(req);
      const rawUrl = typeof body.url === 'string' && body.url.trim() !== '' ? body.url : readString(config, 'jackettUrl');
      if (!rawUrl) throw new ShelfError('请填写 Jackett 服务器地址', 'INVALID_URL', 400);
      const baseUrl = normalizeBaseUrl(rawUrl);
      const apiKey = typeof body.apiKey === 'string' && body.apiKey.trim() !== '' ? body.apiKey.trim() : await getSecret('jackett');
      if (!apiKey) throw new ShelfError('请填写 Jackett API Key', 'JACKETT_NO_KEY', 400);
      const client = new JackettClient({ baseUrl, apiKey, timeoutMs: JACKETT_TIMEOUT_MS });
      // Only the API-key authenticated Torznab endpoint is used here.
      const info = await client.test(req.signal);
      return sendJson(res, 200, { ok: true, info });
    }

    if (sub === 'jackett/save' && method === 'POST') {
      const body = await readJsonBody(req);
      const url = normalizeBaseUrl(body.url);
      const indexers = normalizeIndexerList(body.indexers);
      // Accept the multi-select array; the legacy `indexer` string is still
      // tolerated so older clients keep saving a working default.
      const rawSelected = Array.isArray(body.selectedIndexers)
        ? body.selectedIndexers
        : typeof body.selectedIndexers === 'string'
          ? body.selectedIndexers
          : typeof body.indexer === 'string'
            ? body.indexer
            : ['all'];
      const selectedIndexers = normalizeSelectedIndexers(rawSelected);
      for (const id of selectedIndexers) {
        if (id !== 'all' && !indexers.includes(id)) indexers.push(id);
      }
      // Metadata is optional for older clients; when omitted keep what was
      // saved before. Only metadata for indexers still available is stored.
      const incomingMeta = Array.isArray(body.indexerMeta)
        ? normalizeIndexerMetadata(body.indexerMeta)
        : readSavedIndexerMetadata(config);
      const indexerMeta = incomingMeta.filter((entry) => indexers.includes(entry.id));
      const newKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
      const { current, hasSecret: hasKey } = await saveServiceConfig({
        service: 'jackett',
        newSecret: newKey,
        clearSecretFlag: body.clearKey === true,
        settingsPatch: {
          jackettUrl: url,
          jackettIndexers: indexers,
          jackettSelectedIndexers: selectedIndexers,
          jackettIndexerMeta: indexerMeta,
        },
      });
      return sendJson(res, 200, {
        ok: true,
        version: VERSION,
        emby: current.emby,
        jackett: {
          url,
          hasKey,
          configured: url !== '' && hasKey,
          indexers,
          indexerMeta,
          indexerGroups: buildIndexerGroups(indexerMeta),
          selectedIndexers,
        },
        qbittorrent: current.qbittorrent,
        qnap: current.qnap,
        mdcx: current.mdcx,
      });
    }

    if (sub === 'qbittorrent/test' && method === 'POST') {
      const body = await readJsonBody(req);
      const rawUrl = typeof body.url === 'string' && body.url.trim() !== '' ? body.url : readString(config, 'qbUrl');
      if (!rawUrl) throw new ShelfError('请填写 qBittorrent Web UI 地址', 'INVALID_URL', 400);
      const baseUrl = normalizeBaseUrl(rawUrl);
      const username = typeof body.username === 'string' && body.username.trim() !== '' ? body.username.trim() : readString(config, 'qbUsername');
      if (!username) throw new ShelfError('请填写 qBittorrent 用户名', 'QB_NO_USERNAME', 400);
      const password = typeof body.password === 'string' && body.password !== '' ? body.password : await getSecret('qbittorrent', { preserveWhitespace: true });
      if (!password) throw new ShelfError('请填写 qBittorrent 密码', 'QB_NO_PASSWORD', 400);
      const client = new QbittorrentClient({ baseUrl, username, password, timeoutMs: QBIT_TIMEOUT_MS });
      const info = await client.test(req.signal);
      return sendJson(res, 200, { ok: true, info });
    }

    if (sub === 'qbittorrent/save' && method === 'POST') {
      const body = await readJsonBody(req);
      const url = normalizeBaseUrl(body.url);
      const username = typeof body.username === 'string' ? body.username.trim() : '';
      if (!username) throw new ShelfError('请填写 qBittorrent 用户名', 'QB_NO_USERNAME', 400);
      const newPassword = typeof body.password === 'string' ? body.password : '';
      const info = sanitizeQbInfo(body.serverInfo);
      const { current, hasSecret: hasPassword } = await saveServiceConfig({
        service: 'qbittorrent',
        newSecret: newPassword,
        clearSecretFlag: body.clearPassword === true,
        preserveWhitespace: true,
        settingsPatch: {
          qbUrl: url,
          qbUsername: username,
          qbVersion: info.version || '',
          qbWebapiVersion: info.webapiVersion || '',
          qbDefaultSavePath: info.defaultSavePath || '',
        },
      });
      return sendJson(res, 200, {
        ok: true,
        version: VERSION,
        emby: current.emby,
        jackett: current.jackett,
        qbittorrent: {
          url,
          username,
          hasPassword,
          configured: url !== '' && username !== '' && hasPassword,
          version: info.version || '',
          webapiVersion: info.webapiVersion || '',
          defaultSavePath: info.defaultSavePath || '',
        },
        qnap: current.qnap,
        mdcx: current.mdcx,
      });
    }

    if (sub === 'qnap/test' && method === 'POST') {
      const body = await readJsonBody(req);
      const rawUrl = typeof body.url === 'string' && body.url.trim() !== '' ? body.url : readString(config, 'qnapUrl');
      if (!rawUrl) throw new ShelfError('请填写 QTS 管理地址', 'INVALID_URL', 400);
      const baseUrl = normalizeBaseUrl(rawUrl);
      const username = typeof body.username === 'string' && body.username.trim() !== '' ? body.username.trim() : readString(config, 'qnapUsername');
      if (!username) throw new ShelfError('请填写 QNAP 用户名', 'QNAP_NO_USERNAME', 400);
      const password = typeof body.password === 'string' && body.password !== '' ? body.password : await getSecret('qnap', { preserveWhitespace: true });
      if (!password) throw new ShelfError('请填写 QNAP 密码', 'QNAP_NO_PASSWORD', 400);
      const client = new QnapFileStationClient({ baseUrl, username, password, timeoutMs: QNAP_TIMEOUT_MS });
      const info = await client.test(req.signal);
      return sendJson(res, 200, { ok: true, info });
    }

    if (sub === 'qnap/save' && method === 'POST') {
      const body = await readJsonBody(req);
      const url = normalizeBaseUrl(body.url);
      const username = typeof body.username === 'string' ? body.username.trim() : '';
      if (!username) throw new ShelfError('请填写 QNAP 用户名', 'QNAP_NO_USERNAME', 400);
      const newPassword = typeof body.password === 'string' ? body.password : '';
      const { current, hasSecret: hasPassword } = await saveServiceConfig({
        service: 'qnap',
        newSecret: newPassword,
        clearSecretFlag: body.clearPassword === true,
        preserveWhitespace: true,
        settingsPatch: { qnapUrl: url, qnapUsername: username },
      });
      return sendJson(res, 200, {
        ok: true,
        version: VERSION,
        emby: current.emby,
        jackett: current.jackett,
        qbittorrent: current.qbittorrent,
        qnap: { url, username, hasPassword, configured: url !== '' && username !== '' && hasPassword },
        mdcx: current.mdcx,
      });
    }

    if (sub === 'config/export' && method === 'POST') {
      const body = await readJsonBody(req);
      const backup = await buildBackup();
      const passphrase = typeof body.passphrase === 'string' ? body.passphrase : '';
      if (passphrase.length > 0) {
        return sendJson(res, 200, { ok: true, encrypted: true, backup: encryptBackup(backup, passphrase) });
      }
      return sendJson(res, 200, { ok: true, encrypted: false, backup });
    }

    if (sub === 'health/test-all' && method === 'POST') {
      return sendJson(res, 200, await testAllServices(req.signal));
    }

    if (sub === 'mdcx/test' && method === 'POST') {
      const body = await readJsonBody(req);
      const rawUrl = typeof body.url === 'string' && body.url.trim() !== '' ? body.url : readString(config, 'mdcxUrl');
      if (!rawUrl) throw new ShelfError('请填写 MDCx 服务端地址', 'INVALID_URL', 400);
      const baseUrl = normalizeBaseUrl(rawUrl);
      const apiKey = typeof body.apiKey === 'string' && body.apiKey.trim() !== '' ? body.apiKey.trim() : await getSecret('mdcx');
      if (!apiKey) throw new ShelfError('请填写 MDCx API Key', 'MDCX_NO_KEY', 400);
      const client = new MdcxClient({ baseUrl, apiKey, timeoutMs: MDCX_TIMEOUT_MS });
      const info = await client.test(req.signal);
      return sendJson(res, 200, { ok: true, info });
    }

    if (sub === 'mdcx/save' && method === 'POST') {
      const body = await readJsonBody(req);
      const url = normalizeBaseUrl(body.url);
      const newKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
      const { current, hasSecret: hasKey } = await saveServiceConfig({
        service: 'mdcx',
        newSecret: newKey,
        clearSecretFlag: body.clearKey === true,
        settingsPatch: { mdcxUrl: url },
      });
      return sendJson(res, 200, {
        ok: true,
        version: VERSION,
        emby: current.emby,
        jackett: current.jackett,
        qbittorrent: current.qbittorrent,
        qnap: current.qnap,
        mdcx: { url, hasKey, configured: url !== '' && hasKey },
      });
    }

    if (sub === 'config/import' && method === 'POST') {
      const body = await readJsonBody(req);
      const rawBackup = isEncryptedBackup(body.backup)
        ? decryptBackup(body.backup, body.passphrase)
        : body.backup;
      // Validate the entire backup before touching credentials or config.
      const validated = validateBackup(rawBackup);
      const editor = ctx.get?.('configEditor');
      const entry = ctx.fiber?.entry;
      if (!editor || typeof editor.edit !== 'function' || entry === undefined) {
        throw new ShelfError('配置服务不可用，无法导入配置', 'SETTINGS_UNAVAILABLE', 503);
      }
      const credentials = ctx.get?.('credentials');
      if (!credentials || typeof credentials.modifyRecord !== 'function' || typeof credentials.deleteRecord !== 'function') {
        throw new ShelfError('凭据服务不可用，无法导入配置', 'CREDENTIALS_UNAVAILABLE', 503);
      }

      // Snapshot for rollback if a later write fails. Nothing has been changed yet.
      const previousSecrets = {};
      for (const service of BACKUP_SECRET_KEYS) previousSecrets[service] = await readSecretRecord(service);

      const written = [];
      try {
        for (const service of BACKUP_SECRET_KEYS) {
          const nextValue = validated.secrets[service];
          if (nextValue === '') await credentials.deleteRecord(secretKey(service));
          else await credentials.modifyRecord(secretKey(service), async () => ({ kind: 'api-key', key: nextValue }));
          written.push(service);
        }
        await editor.edit(entry, (current) => ({ ...current, ...validated.config }));
      } catch {
        for (const service of written.reverse()) {
          try {
            const previous = previousSecrets[service];
            if (previous === '') await credentials.deleteRecord(secretKey(service));
            else await credentials.modifyRecord(secretKey(service), async () => ({ kind: 'api-key', key: previous }));
          } catch {
            // Best-effort rollback; the original failure is reported below.
          }
        }
        throw new ShelfError('导入失败：写入配置时出错，已尝试恢复原有凭据', 'IMPORT_FAILED', 500);
      }

      const mergedConfig = { ...(unwrap(config) || {}), ...validated.config };
      const status = statusFrom(mergedConfig, {
        emby: validated.secrets.emby !== '',
        jackett: validated.secrets.jackett !== '',
        qbittorrent: validated.secrets.qbittorrent !== '',
        qnap: validated.secrets.qnap !== '',
        mdcx: validated.secrets.mdcx !== '',
      });
      return sendJson(res, 200, { ok: true, imported: true, status });
    }

    throw new ShelfError('接口不存在', 'NOT_FOUND', 404);
  }

  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'prefix',
      path: API_PREFIX,
      handler: async (req, res, peer) => {
        try {
          if (!peer || peer.principal?.kind !== 'owner') {
            return sendJson(res, 403, { ok: false, error: '需要已登录的 DSH 所有者会话' });
          }
          if (req.method === 'GET' || req.method === 'POST') await handleApi(req, res);
          else return sendJson(res, 405, { ok: false, error: '不支持该请求方法' });
        } catch (error) {
          if (res.writableEnded) return;
          if (error instanceof ShelfError) {
            return sendJson(res, error.status || 500, { ok: false, error: error.message, code: error.code });
          }
          const message = error instanceof Error ? error.message : String(error);
          logger?.warn?.(`[dsh-media-shelf] API 错误: ${message}`);
          return sendJson(res, 500, { ok: false, error: `内部错误：${message.slice(0, 200)}` });
        }
      },
    }), 'dsh-media-shelf: API routes');
  });

  // ------------------------------------------------------------------
  // Agent tools: one consolidated `emby` tool and one `jackett` tool.
  // ------------------------------------------------------------------
  const embyTool = {
    name: 'emby',
    description: [
      '操作已配置的 Emby / Jellyfin 媒体服务器（配置入口：DSH 侧边栏 插件 → 影音架 → 插件详情页 → 媒体服务器）。',
      '通过 action 选择操作：',
      'search=按关键词搜索媒体库（需要 query，可选 itemTypes/limit）；',
      'item=读取项目详情（需要 itemId）；',
      'sessions=查看活跃会话与当前播放（可选 sessionId，传则只返回该会话）；',
      'play=向指定会话推送播放媒体（需要 sessionId 与 itemId/itemIds；可选 playCommand 默认 PlayNow，可选 PlayNext/PlayLast，可选 startPositionTicks）；',
      'pause/unpause/stop/next/previous/seek=远程控制播放（需要 sessionId；seek 另需 positionTicks，单位 100ns，1 秒=10000000）；',
      'refresh=刷新整个媒体库或指定项目（可选 itemId、recursive 默认 true；单项目刷新可选 replaceAllMetadata/replaceAllImages，默认 false 避免覆盖已有 NFO 与海报）；',
      'users=列出用户；',
      'views=列出用户媒体库视图（需要 userId）；',
      'items=列出用户某视图下的项目（需要 userId，可选 parentId、itemTypes、recursive、limit、searchTerm）；',
      'latest=列出用户最近入库的项目（需要 userId，可选 parentId、itemTypes、limit）；',
      'resume=列出用户的继续观看列表（需要 userId，可选 parentId、itemTypes、limit）；',
      'seasons=列出剧集的季（需要 seriesId，可选 userId）；',
      'episodes=列出剧集的集（需要 seriesId，可选 seasonId、userId）。',
      'API Key 由插件在 Host 端读取，不会出现在参数或返回值中。',
    ].join(''),
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['search', 'item', 'sessions', 'play', 'pause', 'unpause', 'stop', 'next', 'previous', 'seek', 'refresh', 'users', 'views', 'items', 'latest', 'resume', 'seasons', 'episodes'],
          description: '要执行的 Emby / Jellyfin 操作。',
        },
        query: { type: 'string', description: 'search 的搜索关键词。' },
        itemId: { type: 'string', description: 'item 必填；play 可传单个项目 ID；refresh 可选，用于刷新单个项目。' },
        itemIds: { type: 'array', items: { type: 'string' }, description: 'play 可选：要依次推送播放的多个项目 ID 列表。' },
        playCommand: { type: 'string', enum: ['PlayNow', 'PlayNext', 'PlayLast'], description: 'play 的播放指令，默认 PlayNow。' },
        startPositionTicks: { type: 'integer', description: 'play 可选的起始播放位置，单位 100 纳秒（1 秒 = 10000000 ticks）。' },
        sessionId: { type: 'string', description: 'sessions 可选；play 及 playback 控制（pause/unpause/stop/next/previous/seek）必填。注意 SessionId 是动态的，先调用 sessions 获取。' },
        positionTicks: { type: 'integer', description: 'seek 目标位置，单位 100 纳秒（1 秒 = 10000000 ticks）。' },
        itemTypes: { type: 'string', description: '媒体类型过滤，search 默认 Movie,Series；items 默认 Movie；latest/resume 可选。可传逗号分隔值，如 Movie,Series,Episode。' },
        limit: { type: 'integer', description: '返回数量上限（search/latest/resume 默认 20、最大 100；items 默认 50、最大 200）。' },
        recursive: { type: 'boolean', description: '是否递归（refresh/items 使用，默认 true）。' },
        replaceAllMetadata: { type: 'boolean', description: 'refresh 指定 itemId 时是否覆盖全部已有元数据，默认 false。' },
        replaceAllImages: { type: 'boolean', description: 'refresh 指定 itemId 时是否覆盖全部已有图片/海报，默认 false。' },
        userId: { type: 'string', description: 'views/items/latest/resume 必填；seasons/episodes 可选。可通过 users 操作获取。' },
        parentId: { type: 'string', description: 'items/latest/resume 的父级视图/文件夹 ID（通常来自 views）。' },
        searchTerm: { type: 'string', description: 'items 的可选搜索关键词。' },
        seriesId: { type: 'string', description: 'seasons/episodes 必填，剧集（Series）的项目 ID。' },
        seasonId: { type: 'string', description: 'episodes 可选，限定某一季。' },
      },
      required: ['action'],
    },
    output: {
      schema: TOOL_OUTPUT_SCHEMA,
      render: (_args, value) => renderJsonResult('Emby', value),
    },
    async execute(args, exec) {
      return runTool(async () => {
        const action = args?.action;
        const signal = exec?.signal;
        if (action === 'search') {
          const client = await embyFromConfig();
          return client.search({
            query: requireString(args.query, 'query'),
            itemTypes: optionalString(args.itemTypes) || 'Movie,Series',
            limit: clampInt(args.limit, 20, 1, 100),
          }, signal);
        }
        if (action === 'item') {
          const client = await embyFromConfig();
          return { item: await client.getItem(requireString(args.itemId, 'itemId'), signal) };
        }
        if (action === 'sessions') {
          const client = await embyFromConfig();
          return client.getSessions(optionalString(args.sessionId), signal);
        }
        if (action === 'play') {
          const client = await embyFromConfig();
          return client.play({
            sessionId: requireString(args.sessionId, 'sessionId'),
            itemIds: Array.isArray(args.itemIds) && args.itemIds.length > 0 ? args.itemIds : args.itemId,
            playCommand: optionalString(args.playCommand) || 'PlayNow',
            startPositionTicks: args.startPositionTicks,
          }, signal);
        }
        if (action === 'pause' || action === 'unpause' || action === 'stop' || action === 'next' || action === 'previous' || action === 'seek') {
          const client = await embyFromConfig();
          const sessionId = requireString(args.sessionId, 'sessionId');
          let positionTicks;
          if (action === 'seek') {
            if (typeof args.positionTicks !== 'number' || !Number.isFinite(args.positionTicks) || args.positionTicks < 0) {
              throw new ShelfError('seek 需要非负整数 positionTicks（1 秒 = 10000000 ticks）', 'INVALID_ARGUMENT', 400);
            }
            positionTicks = Math.round(args.positionTicks);
          }
          return client.playback({ action, sessionId, positionTicks }, signal);
        }
        if (action === 'refresh') {
          const client = await embyFromConfig();
          return client.refresh({
            itemId: optionalString(args.itemId),
            recursive: args.recursive !== false,
            replaceAllMetadata: args.replaceAllMetadata === true,
            replaceAllImages: args.replaceAllImages === true,
          }, signal);
        }
        if (action === 'users') {
          const client = await embyFromConfig();
          return client.getUsers(signal);
        }
        if (action === 'views') {
          const client = await embyFromConfig();
          return client.getViews(requireString(args.userId, 'userId'), signal);
        }
        if (action === 'items') {
          const client = await embyFromConfig();
          return client.getItems({
            userId: requireString(args.userId, 'userId'),
            parentId: optionalString(args.parentId),
            itemTypes: optionalString(args.itemTypes) || 'Movie',
            recursive: args.recursive !== false,
            limit: clampInt(args.limit, 50, 1, 200),
            searchTerm: optionalString(args.searchTerm),
          }, signal);
        }
        if (action === 'latest') {
          const client = await embyFromConfig();
          return client.getLatest({
            userId: requireString(args.userId, 'userId'),
            parentId: optionalString(args.parentId),
            itemTypes: optionalString(args.itemTypes),
            limit: clampInt(args.limit, 20, 1, 100),
          }, signal);
        }
        if (action === 'resume') {
          const client = await embyFromConfig();
          return client.getResume({
            userId: requireString(args.userId, 'userId'),
            parentId: optionalString(args.parentId),
            itemTypes: optionalString(args.itemTypes),
            limit: clampInt(args.limit, 20, 1, 100),
          }, signal);
        }
        if (action === 'seasons') {
          const client = await embyFromConfig();
          return client.getSeasons({ seriesId: requireString(args.seriesId, 'seriesId'), userId: optionalString(args.userId) }, signal);
        }
        if (action === 'episodes') {
          const client = await embyFromConfig();
          return client.getEpisodes({
            seriesId: requireString(args.seriesId, 'seriesId'),
            seasonId: optionalString(args.seasonId),
            userId: optionalString(args.userId),
          }, signal);
        }
        throw new ShelfError(`未知的 action：${String(action)}。可用值：search、item、sessions、play、pause、unpause、stop、next、previous、seek、refresh、users、views、items、latest、resume、seasons、episodes。`, 'INVALID_ARGUMENT', 400);
      });
    },
  };

  const jackettTool = {
    name: 'jackett',
    description: [
      '使用已配置的 Jackett（配置入口：DSH 侧边栏 插件 → 影音架 → 插件详情页 → Jackett）搜索 Torznab 索引器。',
      '通过 action 选择操作：',
      'search=搜索种子（需要 query；可选 group 按内容分类路由：当用户按内容类型搜索（如“搜索动漫 …”“找电影 …”）时必须传 group（例如动漫传 group=anime），插件会先从保存的索引器分类元数据中筛选出属于该分类的索引器，再逐个搜索并合并结果。group 取值：anime=动漫、movies=电影、tv=剧集/电视、music=音乐、books=书籍/漫画、games=游戏、software=软件/应用、adult=成人、other=其他。可选 indexer 指定单个索引器 ID、逗号分隔的多个索引器 ID，或 all；与 group 同时使用时取交集，all + group 表示在有分类信息的索引器中按分类筛选。indexer 与 group 都留空时使用已保存的默认索引器选择；不传 group 时按原逻辑直接搜索所选索引器。默认索引器可多选，但 all 只能单独选择。limit 默认 10、最大 100，对每个索引器生效；category 为 Torznab 分类号过滤，可与 group 同时使用；type 为 search/tvsearch/movie/music/book，默认 search）。按 group 搜索优先使用已保存的分类元数据（连接测试并保存后生成）；旧配置尚未保存元数据时，会自动向 Jackett 读取一次已配置索引器并分类后再搜索（不写入配置）。无匹配索引器时会返回明确错误；选择多个具体索引器时分别搜索并合并结果，部分索引器失败不会隐藏其他结果。',
      'test=校验已保存的 Jackett API Key 并返回 Jackett 已配置的索引器列表，以及每个索引器的标题、Description、语言、公开/私有类型、内容分类 categories 与分类汇总 groups（Torznab t=indexers&configured=true，不需要 Cookie）；',
      'indexers=列出已保存的索引器元数据（标题、Description、语言、类型、内容分类）及分类汇总 groups（不访问网络；同一索引器可出现在多个分类中）；',
      'config=查看当前非敏感配置状态（地址、已选默认索引器、可用索引器、是否已保存密钥）。',
      '返回结果含标题、大小、做种、来源、是否免费、发布日期、详情链接、磁力链接等；由于 Jackett 返回的代理下载链接带有 API Key，插件不会把下载链接回传给模型，请使用详情页或磁力链接。',
      'API Key 由 Host 端读取，不会出现在参数或返回值中。',
    ].join(''),
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['search', 'test', 'indexers', 'config'], description: '要执行的 Jackett 操作。' },
        query: { type: 'string', description: 'search 的搜索关键词。' },
        group: {
          type: 'string',
          enum: INDEXER_CATEGORY_IDS,
          description: 'search 的内容分类路由：anime=动漫、movies=电影、tv=剧集/电视、music=音乐、books=书籍/漫画、games=游戏、software=软件/应用、adult=成人、other=其他。会先从已保存的默认索引器（或显式 indexer）中筛出属于该分类的索引器，再逐个搜索并合并；用户说“搜索动漫 …”时应传 group=anime。仅在 search 生效。',
        },
        indexer: { type: 'string', description: 'search 使用的索引器：单个 ID、逗号分隔的多个 ID，或 all；留空使用配置中已保存的默认索引器选择（可多选）。与 group 同时使用时只保留属于该分类的索引器。' },
        limit: { type: 'integer', description: 'search 对每个索引器返回的数量上限，1-100，默认 10。' },
        category: { type: 'string', description: 'search 的 Torznab 分类过滤，例如 2000（电影）、5000（剧集）。' },
        type: { type: 'string', enum: ['search', 'tvsearch', 'movie', 'music', 'book'], description: 'search 的 Torznab 搜索类型，默认 search。' },
        sort: { type: 'string', enum: ['default', 'seeders', 'size', 'date'], description: 'search 结果排序方式：default（原序）、seeders（按做种数降序）、size（按体积降序）、date（按发布时间降序）。' },
        freeleechOnly: { type: 'boolean', description: 'search 是否仅保留免费（freeleech）种子，默认 false。' },
      },
      required: ['action'],
    },
    output: {
      schema: TOOL_OUTPUT_SCHEMA,
      render: (args, value) => {
        if (!value || value.ok !== true) return [{ type: 'text', text: `Jackett 操作失败：${value?.error || '未知错误'}` }];
        if (args?.action === 'search') {
          const data = value.data || {};
          const groupSuffix = data.groupLabel ? ` · 分类 ${data.groupLabel}` : '';
          const lines = [`Jackett 搜索结果（索引器 ${data.indexer}${groupSuffix}）：共 ${data.count} 条`];
          for (const item of data.items || []) {
            lines.push(`${item.index}. ${item.title}`);
            const meta = [`大小 ${item.sizeText}`, `做种 ${item.seeders ?? '?'}`, `来源 ${item.source}`];
            if (item.freeleech) meta.push('免费');
            if (item.publishDate) meta.push(item.publishDate);
            lines.push(`   ${meta.join(' · ')}`);
            if (item.magnetUri) lines.push(`   磁力: ${item.magnetUri}`);
            if (item.detailsUrl) lines.push(`   详情: ${item.detailsUrl}`);
          }
          if (!(data.items || []).length) lines.push('没有找到结果。');
          if (Array.isArray(data.errors) && data.errors.length > 0) {
            lines.push(`部分索引器失败：${data.errors.map((entry) => `${entry.indexer}（${entry.error}）`).join('；')}`);
          }
          return [{ type: 'text', text: lines.join('\n') }];
        }
        return renderJsonResult('Jackett', value);
      },
    },
    async execute(args, exec) {
      return runTool(async () => {
        const action = args?.action;
        const signal = exec?.signal;
        if (action === 'search') {
          const client = await jackettFromConfig();
          const group = parseIndexerCategory(args.group);
          const query = requireString(args.query, 'query');
          const explicit = optionalString(args.indexer);
          let selected = explicit ? normalizeSelectedIndexers(explicit) : readSelectedIndexers(config);
          if (group) {
            let meta = readSavedIndexerMetadata(config);
            if (meta.length === 0) {
              // Older configs saved before classification existed: read the
              // indexer list once through the same API-key-only Torznab call
              // used by "Test connection", then classify in memory.
              const tested = await client.test(signal);
              meta = normalizeIndexerMetadata(Array.isArray(tested?.indexers) ? tested.indexers : []);
            }
            const metaById = new Map(meta.map((entry) => [entry.id, entry]));
            const candidates = selected.includes('all') ? meta.map((entry) => entry.id) : selected;
            const matched = candidates.filter((id) => {
              const entry = metaById.get(id);
              return entry && Array.isArray(entry.categories) && entry.categories.includes(group.id);
            });
            if (matched.length === 0) {
              if (meta.length === 0) {
                throw new ShelfError(
                  `无法按「${group.label}」筛选：尚未保存索引器分类元数据，且实时读取 Jackett 也没有返回已配置索引器。请先在插件详情页点击「测试连接」并保存。`,
                  'JACKETT_INDEXER_META_MISSING',
                  400
                );
              }
              const pool = selected.includes('all')
                ? '当前可用的索引器'
                : `当前选中的索引器（${selected.join('、')}）`;
              throw new ShelfError(
                `${pool}中没有属于「${group.label}」分类的索引器。请调整所选索引器；若刚更新过索引器或分类，请在插件详情页重新测试并保存。选择「全部索引器（all）」时会在所有可用索引器中按该分类筛选。`,
                'JACKETT_NO_INDEXER_FOR_GROUP',
                400
              );
            }
            selected = matched;
          }
          const result = await client.searchMany({
            query,
            indexers: selected,
            limit: clampInt(args.limit, 10, 1, 100),
            category: optionalString(args.category),
            type: optionalString(args.type) || 'search',
            sort: optionalString(args.sort) || 'default',
            freeleechOnly: args.freeleechOnly === true,
          }, signal);
          return group ? { ...result, group: group.id, groupLabel: group.label } : result;
        }
        if (action === 'test') {
          const client = await jackettFromConfig();
          return client.test(signal);
        }
        if (action === 'indexers') {
          const indexers = readSavedIndexerMetadata(config);
          return {
            selectedIndexers: readSelectedIndexers(config),
            availableIndexers: readStringArray(config, 'jackettIndexers'),
            indexers,
            groups: buildIndexerGroups(indexers),
          };
        }
        if (action === 'config') {
          const url = readString(config, 'jackettUrl');
          const key = await getSecret('jackett');
          return {
            configured: url !== '' && key !== '',
            url,
            hasKey: key !== '',
            selectedIndexers: readSelectedIndexers(config),
            availableIndexers: readStringArray(config, 'jackettIndexers'),
          };
        }
        throw new ShelfError(`未知的 action：${String(action)}。可用值：search、test、indexers、config。`, 'INVALID_ARGUMENT', 400);
      });
    },
  };

  const qbittorrentTool = {
    name: 'qbittorrent',
    description: [
      '管理已配置的 qBittorrent 下载器（配置入口：DSH 侧边栏 插件 → 影音架 → 插件详情页 → qBittorrent）。',
      '通过 action 选择操作：',
      'status=读取 qBittorrent 版本、Web API 版本、连接状态、传输速度与默认存储目录；',
      'list=查看种子任务列表（可选 filter 如 downloading/seeding/paused/completed/active/errored，category，hashes，limit 默认 50、最大 200）；',
      'files=查看单个种子包含的文件列表（需要 hash）；',
      'categories=列出 qBittorrent 已配置的分类及默认保存路径；',
      'add=通过磁力链接或 http(s) 种子地址添加下载任务（需要 urls，可多个用换行分隔；可选 savePath、category、paused 默认 false）；',
      'pause/resume/recheck/reannounce=暂停、继续、校验或重新汇报 tracker（需要 hashes；多个用逗号或 | 分隔，all 表示全部）；',
      'set_category=修改种子分类（需要 hashes，可选 category 留空则清除分类）；',
      'set_location=修改种子保存目录（需要 hashes 与 location）；',
      'delete=删除种子任务（需要 hashes；可选 deleteFiles 默认 false，当 deleteFiles=true 同时删除磁盘文件时必须显式传入 confirm=true）。',
      '用户名保存在插件配置，密码保存在本机 DSH 凭据库；界面、配置、参数和返回值都不会回显密码或登录会话。',
    ].join(''),
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['status', 'list', 'files', 'categories', 'add', 'pause', 'resume', 'set_category', 'set_location', 'recheck', 'reannounce', 'delete'], description: '要执行的 qBittorrent 操作。' },
        filter: { type: 'string', description: 'list 的状态过滤，例如 all、downloading、seeding、paused、completed、active、inactive、stalled、errored。' },
        category: { type: 'string', description: 'list 的分类过滤；add/set_category 时指定分类。' },
        hash: { type: 'string', description: 'files 必填：单个种子的哈希值。' },
        hashes: { type: 'string', description: 'list 可选；pause/resume/set_category/set_location/recheck/reannounce/delete 必填，多个用逗号或 | 分隔，all 表示全部。' },
        limit: { type: 'integer', description: 'list 返回数量上限，1-200，默认 50。' },
        urls: { type: 'string', description: 'add 必填：一个或多个 magnet: 磁力链接 / http(s) 种子地址，多个用换行分隔。' },
        savePath: { type: 'string', description: 'add 可选：保存到指定目录；留空使用 qBittorrent 默认存储目录。' },
        location: { type: 'string', description: 'set_location 必填：新的保存目录路径。' },
        paused: { type: 'boolean', description: 'add 可选：是否以暂停状态添加，默认 false。' },
        deleteFiles: { type: 'boolean', description: 'delete 可选：是否同时删除已下载的文件，默认 false；为 true 时必须同时传 confirm=true。' },
        confirm: { type: 'boolean', description: 'delete 且 deleteFiles=true 时必须显式传 true 确认删除磁盘文件。' },
      },
      required: ['action'],
    },
    output: {
      schema: TOOL_OUTPUT_SCHEMA,
      render: (args, value) => {
        if (!value || value.ok !== true) return [{ type: 'text', text: `qBittorrent 操作失败：${value?.error || '未知错误'}` }];
        const data = value.data || {};
        if (args?.action === 'status') {
          return [{ type: 'text', text: [
            `qBittorrent ${data.version || '?'}（Web API ${data.webapiVersion || '?'}）`,
            `连接状态：${data.connectionStatus || 'unknown'}`,
            `默认存储目录：${data.defaultSavePath || '未知'}`,
            `下载速度：${formatRate(data.dlInfoSpeed)} · 上传速度：${formatRate(data.upInfoSpeed)}`,
          ].join('\n') }];
        }
        if (args?.action === 'list') {
          const lines = [`qBittorrent 种子列表：共 ${data.total ?? 0} 个，显示 ${data.returned ?? 0} 个`];
          for (const [index, torrent] of (data.torrents || []).entries()) {
            lines.push(`${index + 1}. ${torrent.name}`);
            lines.push(`   状态 ${torrent.state} · 进度 ${torrent.progressPercent ?? '?'}% · 下载 ${formatRate(torrent.dlspeed)} · 上传 ${formatRate(torrent.upspeed)} · 保存到 ${torrent.savePath || '默认目录'}`);
            lines.push(`   hash: ${torrent.hash}${torrent.category ? ` · 分类 ${torrent.category}` : ''}${typeof torrent.eta === 'number' && torrent.eta > 0 ? ` · 剩余约 ${Math.round(torrent.eta / 60)} 分钟` : ''}`);
          }
          if (!(data.torrents || []).length) lines.push('没有匹配的种子任务。');
          return [{ type: 'text', text: lines.join('\n') }];
        }
        return renderJsonResult('qBittorrent', value);
      },
    },
    async execute(args, exec) {
      return runTool(async () => {
        const action = args?.action;
        const signal = exec?.signal;
        const client = await qbittorrentFromConfig();
        if (action === 'status') return client.status(signal);
        if (action === 'list') {
          const list = await client.listTorrents({
            filter: optionalString(args.filter),
            category: optionalString(args.category),
            hashes: optionalString(args.hashes),
          }, signal);
          const limit = clampInt(args.limit, 50, 1, 200);
          const torrents = list.slice(0, limit).map((torrent) => ({
            hash: torrent.hash,
            name: torrent.name,
            state: torrent.state,
            progressPercent: typeof torrent.progress === 'number' ? Math.round(torrent.progress * 1000) / 10 : null,
            size: torrent.size ?? null,
            downloaded: torrent.downloaded ?? null,
            dlspeed: torrent.dlspeed ?? 0,
            upspeed: torrent.upspeed ?? 0,
            eta: torrent.eta ?? null,
            ratio: torrent.ratio ?? null,
            category: torrent.category || '',
            savePath: torrent.save_path || torrent.savePath || '',
            seeders: torrent.num_seeds ?? torrent.num_complete ?? null,
            leechers: torrent.num_leechs ?? torrent.num_incomplete ?? null,
            addedOn: torrent.added_on ?? null,
            completionOn: torrent.completion_on ?? null,
          }));
          return { total: list.length, returned: torrents.length, torrents };
        }
        if (action === 'files') return client.getTorrentFiles({ hash: args.hash ?? args.hashes }, signal);
        if (action === 'categories') return client.getCategories(signal);
        if (action === 'add') {
          return client.addTorrents({
            urls: args.urls ?? args.url ?? args.magnet ?? args.links,
            savePath: optionalString(args.savePath ?? args.savepath),
            category: optionalString(args.category),
            paused: args.paused === true,
          }, signal);
        }
        if (action === 'pause') return client.pauseTorrents({ hashes: args.hashes }, signal);
        if (action === 'resume') return client.resumeTorrents({ hashes: args.hashes }, signal);
        if (action === 'set_category') return client.setCategory({ hashes: args.hashes, category: args.category }, signal);
        if (action === 'set_location') return client.setLocation({ hashes: args.hashes, location: args.location ?? args.savePath }, signal);
        if (action === 'recheck') return client.recheckTorrents({ hashes: args.hashes }, signal);
        if (action === 'reannounce') return client.reannounceTorrents({ hashes: args.hashes }, signal);
        if (action === 'delete') {
          if (args.deleteFiles === true && args.confirm !== true) {
            throw new ShelfError('删除种子并同时删除磁盘文件（deleteFiles=true）不可逆，必须显式传入 confirm=true 确认后才执行。', 'CONFIRM_REQUIRED', 400);
          }
          return client.deleteTorrents({ hashes: args.hashes, deleteFiles: args.deleteFiles === true }, signal);
        }
        throw new ShelfError(`未知的 action：${String(action)}。可用值：status、list、files、categories、add、pause、resume、set_category、set_location、recheck、reannounce、delete。`, 'INVALID_ARGUMENT', 400);
      });
    },
  };

  const qnapFilesTool = {
    name: 'qnap_files',
    description: [
      '管理 QNAP NAS 上的文件与文件夹（配置入口：DSH 侧边栏 插件 → 影音架 → 插件详情页 → 文件管理），使用 QTS 的 File Station API。',
      '通过 action 选择操作：',
      'shares=列出有权限访问的共享文件夹；',
      'list=列出目录内容（path 默认 /，可选 start、limit 默认 100 最大 500、sort、dir ASC/DESC）；',
      'search=在指定目录下递归搜索文件与文件夹（需要 path、keyword，可选 start、limit）；',
      'stat=查看单个路径的信息（path）；',
      'mkdir=新建文件夹（path 为新文件夹的完整路径，例如 /media/Reports）；',
      'rename=重命名（path 原路径，newName 新名称，只能是名称不能带路径分隔符）；',
      'move/copy=移动或复制一个或多个文件/文件夹到目标目录（paths 为路径列表，destination 为目标目录，返回 taskIds）；',
      'task_status=查询异步 move/copy 后台任务进度（需要 pid，来自 move/copy 返回的 taskIds）；',
      'disk_usage=查询目录或共享卷空间占用（path 默认 / 返回各共享目录信息；传具体路径返回总体积、文件数与子目录数）；',
      'delete=删除一个或多个文件/文件夹（paths，必须显式传入 confirm=true 确认；删除文件夹会同时删除其中内容，请谨慎调用）。',
      '路径使用 File Station 的共享文件夹路径（如 /media/Reports）；也兼容 qBittorrent 返回的原始存储路径（如 /share/CACHEDEV1_DATA/media/Reports 会自动映射为 /media/Reports）。',
      '用户名保存在插件配置，密码保存在本机 DSH 凭据库；每次调用单独登录并在结束后注销，不返回密码或 SID。',
    ].join(''),
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['shares', 'list', 'search', 'stat', 'mkdir', 'rename', 'move', 'copy', 'task_status', 'disk_usage', 'delete'], description: '要执行的 QNAP File Station 操作。' },
        path: { type: 'string', description: 'list/search/stat/mkdir/rename/disk_usage 使用的 File Station 路径，例如 /media 或 /media/Reports；list/disk_usage 省略时为 /。' },
        paths: { type: 'array', items: { type: 'string' }, description: 'move/copy/delete 要操作的文件或文件夹完整路径列表（多个路径必须都可访问）。' },
        keyword: { type: 'string', description: 'search 的搜索关键词（匹配文件或文件夹名称）。' },
        newName: { type: 'string', description: 'rename 的新名称，不能包含 / 或 \\。' },
        destination: { type: 'string', description: 'move/copy 的目标目录路径（目录必须已存在，如 /docs 或 /media/Reports）。' },
        pid: { type: 'string', description: 'task_status 必填：move/copy 返回的异步任务 ID。' },
        confirm: { type: 'boolean', description: 'delete 必填：必须显式传 true 确认删除操作。' },
        start: { type: 'integer', description: 'list/search 的起始偏移，默认 0。' },
        limit: { type: 'integer', description: 'list/search 返回数量上限，默认 100，最大 500。' },
        sort: { type: 'string', description: 'list 的排序字段，默认 filename。' },
        dir: { type: 'string', enum: ['ASC', 'DESC'], description: 'list 的排序方向，默认 ASC。' },
      },
      required: ['action'],
    },
    output: {
      schema: TOOL_OUTPUT_SCHEMA,
      render: (args, value) => {
        if (!value || value.ok !== true) return [{ type: 'text', text: `QNAP File Station 操作失败：${value?.error || '未知错误'}` }];
        const data = value.data || {};
        if (args?.action === 'shares') {
          const lines = [`QNAP 共享文件夹：共 ${data.count ?? 0} 个`];
          for (const share of data.shares || []) lines.push(`- ${share.name}（${share.path}）${share.itemCount !== null && share.itemCount !== undefined ? ` · ${share.itemCount} 项` : ''}`);
          return [{ type: 'text', text: lines.join('\n') }];
        }
        if (args?.action === 'list' || args?.action === 'search') {
          const isSearch = args.action === 'search';
          const lines = [isSearch
            ? `QNAP 搜索「${data.keyword}」于 ${data.path}：共 ${data.total ?? 0} 个匹配，显示 ${(data.items || []).length} 个`
            : `QNAP 目录 ${data.path}：共 ${data.total ?? 0} 项，显示 ${(data.items || []).length} 项`];
          for (const item of data.items || []) {
            lines.push(`${item.isFolder ? '[目录]' : '[文件]'} ${item.path}${item.isFolder ? '' : ` · ${item.size ?? '?'} 字节`}${item.modified ? ` · ${item.modified}` : ''}`);
          }
          if (!(data.items || []).length) lines.push('没有匹配项。');
          return [{ type: 'text', text: lines.join('\n') }];
        }
        return renderJsonResult('QNAP File Station', value);
      },
    },
    async execute(args, exec) {
      return runTool(async () => {
        const action = args?.action;
        const signal = exec?.signal;
        const client = await qnapFromConfig();
        if (action === 'shares') {
          const shares = await client.listShares(signal);
          return { count: shares.length, shares };
        }
        if (action === 'list') {
          return client.list({
            path: optionalString(args.path) || '/',
            start: Number.isFinite(Number(args.start)) ? Math.max(0, Math.floor(Number(args.start))) : 0,
            limit: clampInt(args.limit, 100, 1, 500),
            sort: optionalString(args.sort) || 'filename',
            dir: optionalString(args.dir) || 'ASC',
          }, signal);
        }
        if (action === 'search') {
          return client.search({
            path: optionalString(args.path) || '/',
            keyword: requireString(args.keyword, 'keyword'),
            start: Number.isFinite(Number(args.start)) ? Math.max(0, Math.floor(Number(args.start))) : 0,
            limit: clampInt(args.limit, 100, 1, 500),
          }, signal);
        }
        if (action === 'stat') {
          const path = requireString(args.path, 'path');
          const item = await client.stat({ path }, signal);
          return item ? { exists: true, ...item } : { exists: false, path };
        }
        if (action === 'mkdir') return client.mkdir({ path: requireString(args.path, 'path') }, signal);
        if (action === 'rename') return client.rename({ path: requireString(args.path, 'path'), newName: requireString(args.newName, 'newName') }, signal);
        if (action === 'move') return client.move({ paths: args.paths ?? args.path, destination: requireString(args.destination, 'destination') }, signal);
        if (action === 'copy') return client.copy({ paths: args.paths ?? args.path, destination: requireString(args.destination, 'destination') }, signal);
        if (action === 'task_status') return client.taskStatus({ pid: args.pid }, signal);
        if (action === 'disk_usage') return client.diskUsage({ path: optionalString(args.path) || '/' }, signal);
        if (action === 'delete') {
          if (args.confirm !== true) {
            throw new ShelfError('删除 NAS 文件或文件夹存在数据丢失风险，必须显式传入 confirm=true 确认后才执行。', 'CONFIRM_REQUIRED', 400);
          }
          return client.remove({ paths: args.paths ?? args.path }, signal);
        }
        throw new ShelfError(`未知的 action：${String(action)}。可用值：shares、list、search、stat、mkdir、rename、move、copy、task_status、disk_usage、delete。`, 'INVALID_ARGUMENT', 400);
      });
    },
  };

  const mdcxTool = {
    name: 'mdcx',
    description: [
      '操作 MDCx 无头刮削服务端（配置入口：DSH 侧边栏 插件 → 影音架 → 插件详情页 → MDCx），使用 /api/v1 HTTP API 与 WebSocket。',
      '通过 action 选择操作：',
      'config=查看当前配置的非敏感白名单摘要（绝不返回 API Key、Cookie、代理等敏感字段）；',
      'list=列出 /media 下指定目录的单层内容（path 默认 /media，仅允许 /media 及其子目录，最多 1000 项；total 大于 items 数量表示被截断）；',
      'sites=查看已配置的自定义站点地址；',
      'scrape=触发全量刮削（必须 confirm=true；会真实扫描/下载/重命名/移动媒体文件，异步任务成功只表示已提交，不表示完成，不自动重试）；',
      'scrape_single=单文件刮削（必须 path=/media 内的文件、url=受支持站点详情页、confirm=true；异步且会写盘，成功只表示已提交）；',
      'update_config=更新白名单配置（必须 confirm=true 与 changes 对象；内部先 GET 完整配置，仅合并白名单字段后 PUT 完整对象，绝不在返回值中暴露敏感字段）。允许字段：' + Object.keys(MDCX_UPDATABLE_CONFIG).join('、') + '；',
      'watch_events=订阅 WebSocket 日志/进度一段时间（durationSec 默认 30 秒、最大 120；maxEvents 默认 100、最大 500；只读，无事件时返回空数组；不泄露鉴权 token）。',
      'API Key 由插件在 Host 端读取，保存在 DSH 本机凭据库，不会出现在参数、日志或返回值中。',
    ].join(''),
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['config', 'list', 'sites', 'scrape', 'scrape_single', 'update_config', 'watch_events'], description: '要执行的 MDCx 操作。' },
        path: { type: 'string', description: 'list 要查看的目录（默认 /media）；scrape_single 要刮削的文件路径（必须位于 /media 内）。' },
        url: { type: 'string', description: 'scrape_single 必填：受支持数据源的详情页 URL。' },
        confirm: { type: 'boolean', description: 'scrape、scrape_single、update_config 必须显式传 true 确认；其余操作不需要。' },
        changes: { type: 'object', additionalProperties: true, description: 'update_config 必填：只包含允许更新字段的局部对象。' },
        durationSec: { type: 'integer', description: 'watch_events 监听时长（秒），默认 30，范围 1–120。' },
        maxEvents: { type: 'integer', description: 'watch_events 最多收集的事件数，默认 100，范围 1–500。' },
      },
      required: ['action'],
    },
    output: {
      schema: TOOL_OUTPUT_SCHEMA,
      render: (args, value) => {
        if (!value || value.ok !== true) return [{ type: 'text', text: `MDCx 操作失败：${value?.error || '未知错误'}` }];
        const data = value.data || {};
        if (args?.action === 'list') {
          const items = data.items || [];
          const lines = [`MDCx 目录 ${data.path}：共 ${data.total ?? 0} 项，显示 ${items.length} 项`];
          for (const item of items) {
            lines.push(`${item.type === 'directory' ? '[目录]' : '[文件]'} ${item.path}${item.type === 'directory' ? '' : ` · ${item.size ?? '?'} 字节`}${item.lastModified ? ` · ${item.lastModified}` : ''}`);
          }
          if (items.length === 0) lines.push('目录为空。');
          if (data.truncated) lines.push('注意：服务端最多返回 1000 项，目录内容已被截断。');
          return [{ type: 'text', text: lines.join('\n') }];
        }
        if (args?.action === 'sites') {
          const entries = Object.entries(data.sites || {});
          const lines = [`MDCx 自定义站点地址：共 ${entries.length} 个`];
          if (entries.length === 0) lines.push('未配置自定义站点地址。');
          for (const [site, url] of entries) lines.push(`- ${site}：${url}`);
          return [{ type: 'text', text: lines.join('\n') }];
        }
        if (args?.action === 'scrape' || args?.action === 'scrape_single') {
          return [{ type: 'text', text: `MDCx：${data.message || '任务已提交。'}\n${data.note || ''}`.trim() }];
        }
        if (args?.action === 'watch_events') {
          const lines = [`MDCx WebSocket 事件：收到 ${data.count ?? 0} 条（connected=${data.connected === true}，closedBy=${data.closedBy}）`];
          for (const event of data.events || []) {
            const detail = event.data?.description || event.data?.content || event.data?.errorMessage || event.data?.text || '';
            lines.push(`- ${event.type}${detail ? `：${detail}` : ''}`);
          }
          if ((data.events || []).length === 0 && data.note) lines.push(data.note);
          return [{ type: 'text', text: lines.join('\n') }];
        }
        return renderJsonResult('MDCx', value);
      },
    },
    async execute(args, exec) {
      return runTool(async () => {
        const action = args?.action;
        const signal = exec?.signal;
        if (!['config', 'list', 'sites', 'scrape', 'scrape_single', 'update_config', 'watch_events'].includes(action)) {
          throw new ShelfError(`未知的 action：${String(action)}。可用值：config、list、sites、scrape、scrape_single、update_config、watch_events。`, 'INVALID_ARGUMENT', 400);
        }
        const client = await mdcxFromConfig();
        if (action === 'config') return client.getConfigSummary(signal);
        if (action === 'list') return client.listFiles({ path: optionalString(args.path) || '/media', signal });
        if (action === 'sites') return { sites: await client.getSites(signal) };
        if (action === 'scrape') return client.startScrape({ confirm: args?.confirm === true, signal });
        if (action === 'scrape_single') {
          return client.scrapeSingle({ path: args?.path, url: args?.url, confirm: args?.confirm === true, signal });
        }
        if (action === 'update_config') return client.updateConfig(args?.changes, { confirm: args?.confirm === true, signal });
        if (action === 'watch_events') {
          return client.watchEvents({ durationSec: args?.durationSec, maxEvents: args?.maxEvents, signal });
        }
        throw new ShelfError('未知的 action', 'INVALID_ARGUMENT', 400);
      });
    },
  };

  const mediaShelfHealthTool = {
    name: 'media_shelf_health',
    description: '一次性检查影音架已配置的全部服务（Jackett、qBittorrent、Emby/Jellyfin、QNAP File Station、MDCx）的连通性与延迟，只读且不暴露任何凭据。',
    parameters: {
      type: 'object',
      properties: {},
    },
    output: {
      schema: TOOL_OUTPUT_SCHEMA,
      render: (_args, value) => {
        if (!value || value.ok !== true) return [{ type: 'text', text: `影音架健康检查失败：${value?.error || '未知错误'}` }];
        const data = value.data || {};
        const summary = data.summary || {};
        const lines = [`影音架健康检查：已配置 ${summary.configured ?? 0} / ${summary.total ?? 5}，正常 ${summary.healthy ?? 0}，异常 ${summary.failed ?? 0}`];
        for (const item of Object.values(data.results || {})) {
          if (!item.configured) lines.push(`- ${item.label}：未配置`);
          else if (item.ok) lines.push(`- ${item.label}：正常（${item.latencyMs}ms，${item.summary}）`);
          else lines.push(`- ${item.label}：异常（${item.latencyMs}ms，${item.error}）`);
        }
        return [{ type: 'text', text: lines.join('\n') }];
      },
    },
    async execute(_args, exec) {
      return runTool(() => testAllServices(exec?.signal));
    },
  };

  ctx.inject(['tools'], (toolsCtx) => {
    for (const tool of [embyTool, jackettTool, qbittorrentTool, qnapFilesTool, mdcxTool, mediaShelfHealthTool]) {
      try {
        toolsCtx.effect(() => toolsCtx.tools.register(tool), `dsh-media-shelf: tool ${tool.name}`);
      } catch (error) {
        logger?.warn?.(`[dsh-media-shelf] 注册工具 ${tool.name} 失败: ${error?.message || error}`);
      }
    }
  });
}
