/** MDCx headless FastAPI server client (HTTP API + WebSocket events). */
import { ShelfError, httpRequest, sanitizeServerMessage } from './http.js';

const MDCX_PREFIX = '/api/v1';
const WS_TYPES = new Set(['ping', 'pong', 'connect', 'disconnect', 'notification', 'error', 'progress', 'status', 'custom', 'qt_signal']);

const SUMMARY_FIELDS = Object.freeze({
  media_path: 'string',
  success_output_folder: 'string',
  failed_output_folder: 'string',
  extrafanart_folder: 'string',
  softlink_path: 'string',
  thread_number: 'number',
  main_mode: 'number',
  read_mode: 'number',
  update_mode: 'number',
  soft_link: 'boolean',
  auto_link: 'boolean',
  use_proxy: 'boolean',
  show_poster: 'boolean',
  emby_on: 'boolean',
  success_file_move: 'boolean',
  failed_file_move: 'boolean',
  success_file_rename: 'boolean',
  del_empty_folder: 'boolean',
  folder_name: 'string',
  naming_file: 'string',
  naming_media: 'string',
  mark_fixed: 'string',
  server_type: 'string',
});

/**
 * The only Config fields update_config may change. Every other field,
 * including any credential-looking field, is left exactly as returned by GET.
 */
export const MDCX_UPDATABLE_CONFIG = Object.freeze({
  thread_number: Object.freeze({ type: 'integer', min: 1, max: 100 }),
  main_mode: Object.freeze({ type: 'integer', min: 0, max: 10 }),
  read_mode: Object.freeze({ type: 'integer', min: 0, max: 10 }),
  update_mode: Object.freeze({ type: 'integer', min: 0, max: 10 }),
  soft_link: Object.freeze({ type: 'boolean' }),
  auto_link: Object.freeze({ type: 'boolean' }),
  show_poster: Object.freeze({ type: 'boolean' }),
  success_file_move: Object.freeze({ type: 'boolean' }),
  failed_file_move: Object.freeze({ type: 'boolean' }),
  success_file_rename: Object.freeze({ type: 'boolean' }),
  del_empty_folder: Object.freeze({ type: 'boolean' }),
  folder_name: Object.freeze({ type: 'string', max: 200 }),
  naming_file: Object.freeze({ type: 'string', max: 200 }),
  naming_media: Object.freeze({ type: 'string', max: 200 }),
  mark_fixed: Object.freeze({ type: 'string', max: 64 }),
});

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clip(value, max) {
  return typeof value === 'string' && value.length > max ? value.slice(0, max) + '…' : value;
}

/** Only expose the whitelisted, non-sensitive scalar fields. */
export function summarizeMdcxConfig(raw) {
  if (!isPlainObject(raw)) return {};
  const out = {};
  for (const [key, type] of Object.entries(SUMMARY_FIELDS)) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue;
    const value = raw[key];
    if (type === 'string' && typeof value === 'string') out[key] = clip(value, 240);
    else if (type === 'number' && typeof value === 'number' && Number.isFinite(value)) out[key] = value;
    else if (type === 'boolean' && typeof value === 'boolean') out[key] = value;
  }
  return out;
}

/**
 * Client-side browse policy: only absolute paths inside /media are allowed.
 * The server enforces its own SAFE_DIRS as a second line of defence.
 */
export function normalizeMdcxMediaPath(raw) {
  if (raw === undefined || raw === null || raw === '') return '/media';
  if (typeof raw !== 'string') throw new ShelfError('path 必须是字符串', 'MDCX_PATH_FORBIDDEN', 403);
  const input = raw.trim();
  if (!input || input.length > 2048 || /[\0\\]/.test(input) || input.startsWith('~')) {
    throw new ShelfError('仅允许访问 /media 目录下的绝对路径', 'MDCX_PATH_FORBIDDEN', 403);
  }
  let decoded = input;
  try { decoded = decodeURIComponent(input); } catch { /* literal percent signs are fine */ }
  for (const candidate of [input, decoded]) {
    if (!candidate.startsWith('/')) throw new ShelfError('仅允许访问 /media 目录下的绝对路径', 'MDCX_PATH_FORBIDDEN', 403);
    const segments = candidate.split('/');
    if (segments.some((segment) => segment === '..' || segment === '.')) {
      throw new ShelfError('路径不允许包含 . 或 .. 等穿越片段', 'MDCX_PATH_FORBIDDEN', 403);
    }
  }
  const normalized = '/' + input.split('/').filter((segment) => segment !== '').join('/');
  if (normalized !== '/media' && !normalized.startsWith('/media/')) {
    throw new ShelfError('仅允许访问 /media 目录下的路径；配置目录与系统目录不开放', 'MDCX_PATH_FORBIDDEN', 403);
  }
  return normalized;
}

export class MdcxClient {
  constructor({ baseUrl, apiKey, timeoutMs = 20000, WebSocketImpl = undefined }) {
    this.baseUrl = String(baseUrl || '').replace(/\/+$/, '');
    this.apiKey = String(apiKey || '');
    this.timeoutMs = timeoutMs;
    this.WebSocketImpl = WebSocketImpl;
  }

  _url(path, params = {}) {
    const url = new URL(this.baseUrl + MDCX_PREFIX + path);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }
    return url;
  }

  _wsUrl() {
    const url = new URL(this.baseUrl);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.pathname = url.pathname.replace(/\/+$/, '') + MDCX_PREFIX + '/ws/';
    url.search = '';
    url.hash = '';
    return url.toString();
  }

  _redactText(value, max = 180) {
    let text = String(value ?? '');
    const secrets = [];
    if (this.apiKey) {
      secrets.push(this.apiKey);
      try { secrets.push(encodeURIComponent(this.apiKey)); } catch { /* ignore */ }
      try { secrets.push(Buffer.from(this.apiKey, 'utf8').toString('base64url')); } catch { /* ignore */ }
    }
    for (const secret of secrets) {
      if (secret && secret.length >= 4) text = text.split(secret).join('***');
    }
    text = text.replace(/([a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/gi, '$1***:***@');
    text = text.replace(/((?:api[_-]?key|token|cookie|password|secret|authorization)\s*[:=]\s*)([^\s,;]+)/gi, '$1***');
    return sanitizeServerMessage(text, []).slice(0, max);
  }

  _detailFromText(text) {
    const raw = String(text ?? '');
    if (!raw) return '';
    try {
      const parsed = JSON.parse(raw);
      const detail = parsed?.detail ?? parsed?.message ?? parsed?.error ?? '';
      if (typeof detail === 'string') return this._redactText(detail);
      if (Array.isArray(detail)) {
        const parts = detail.slice(0, 4).map((entry) => {
          if (typeof entry === 'string') return entry;
          if (entry && typeof entry === 'object' && typeof entry.msg === 'string') return entry.msg;
          return '';
        }).filter(Boolean);
        return this._redactText(parts.join('; '));
      }
      if (detail && typeof detail === 'object') return this._redactText(JSON.stringify(detail));
    } catch { /* fall through to plain text */ }
    return this._redactText(raw);
  }

  async _request(method, path, { params = {}, body, timeoutMs = this.timeoutMs, signal } = {}) {
    const headers = { accept: 'application/json', 'X-API-KEY': this.apiKey };
    const options = { method, headers, timeoutMs, signal };
    if (method !== 'GET' && method !== 'HEAD') headers['content-type'] = 'application/json';
    if (body !== undefined) {
      options.body = JSON.stringify(body);
    }
    let response;
    try {
      response = await httpRequest(this._url(path, params), options);
    } catch (error) {
      if (error instanceof ShelfError && error.code === 'TIMEOUT') {
        throw new ShelfError('MDCx 请求超时；写操作或刮削任务可能已经执行，请先检查 MDCx 状态，插件不会自动重试。', 'MDCX_TIMEOUT', 504);
      }
      throw error;
    }
    if (!response.ok) {
      let text = '';
      try { text = await response.text(); } catch { /* ignore */ }
      const detail = this._detailFromText(text);
      const suffix = detail ? `：${detail}` : '';
      if (response.status === 401) {
        throw new ShelfError('MDCx 鉴权失败（HTTP 401），请检查 API Key 是否正确', 'MDCX_UNAUTHORIZED', 502);
      }
      if (response.status === 403) {
        throw new ShelfError(`MDCx 拒绝访问（HTTP 403）：路径不在允许范围内${suffix}`, 'MDCX_FORBIDDEN', 403);
      }
      if (response.status === 404) {
        throw new ShelfError('MDCx 资源不存在（HTTP 404）', 'MDCX_NOT_FOUND', 404);
      }
      if (response.status === 400 || response.status === 422) {
        throw new ShelfError(`MDCx 请求参数错误（HTTP ${response.status}）${suffix}`, 'MDCX_BAD_REQUEST', 400);
      }
      if (response.status >= 500) {
        throw new ShelfError(`MDCx 服务端错误（HTTP ${response.status}）${suffix}`, 'MDCX_SERVER_ERROR', 502);
      }
      throw new ShelfError(`MDCx 返回错误（HTTP ${response.status}）${suffix}`, 'MDCX_HTTP_ERROR', 502);
    }
    return response;
  }

  async _json(method, path, opts) {
    const response = await this._request(method, path, opts);
    const text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      throw new ShelfError('MDCx 返回的内容无法解析为 JSON，请检查服务器地址是否指向 MDCx 服务端', 'MDCX_BAD_RESPONSE', 502);
    }
  }

  async test(signal) {
    const raw = await this._json('GET', '/ws/connections', { signal });
    const count = Number(raw?.active_connections);
    return { activeConnections: Number.isFinite(count) ? count : 0 };
  }

  async getConfigSummary(signal) {
    const raw = await this._json('GET', '/config/', { signal });
    if (!isPlainObject(raw)) throw new ShelfError('MDCx 配置响应格式不匹配', 'MDCX_BAD_RESPONSE', 502);
    const summary = summarizeMdcxConfig(raw);
    return { summary, sourceFieldCount: Object.keys(raw).length };
  }

  async getSites(signal) {
    const raw = await this._json('GET', '/legacy/sites', { signal });
    if (raw === null || raw === undefined) return {};
    if (!isPlainObject(raw)) throw new ShelfError('MDCx 站点响应格式不匹配', 'MDCX_BAD_RESPONSE', 502);
    const out = {};
    for (const [site, value] of Object.entries(raw)) {
      if (typeof value !== 'string') continue;
      let display = value;
      try {
        const url = new URL(value);
        url.username = '';
        url.password = '';
        url.hash = '';
        if (url.search) url.search = '?***';
        display = url.toString();
      } catch {
        display = this._redactText(value);
      }
      out[clip(site, 80)] = clip(this._redactText(display), 500);
    }
    return out;
  }

  async listFiles({ path = '/media', signal } = {}) {
    const safePath = normalizeMdcxMediaPath(path);
    const raw = await this._json('GET', '/files/list', { params: { path: safePath }, signal });
    if (!isPlainObject(raw) || !Array.isArray(raw.items)) {
      throw new ShelfError('MDCx 目录响应格式不匹配', 'MDCX_BAD_RESPONSE', 502);
    }
    const items = [];
    for (const entry of raw.items.slice(0, 1000)) {
      if (!entry || typeof entry !== 'object') continue;
      const type = entry.type === 'directory' ? 'directory' : 'file';
      const size = typeof entry.size === 'number' && Number.isFinite(entry.size) ? entry.size : null;
      items.push({
        name: clip(typeof entry.name === 'string' ? entry.name : '', 255),
        path: clip(typeof entry.path === 'string' ? entry.path : '', 2048),
        type,
        size: type === 'directory' ? null : size,
        lastModified: typeof entry.last_modified === 'string' ? clip(entry.last_modified, 64) : null,
      });
    }
    const rawTotal = Number(raw.total);
    const total = Number.isFinite(rawTotal) && rawTotal >= 0 ? rawTotal : items.length;
    return { path: safePath, items, total, truncated: total > items.length };
  }

  async startScrape({ confirm = false, signal } = {}) {
    if (confirm !== true) {
      throw new ShelfError('全量刮削会真实写入、重命名并移动 /media 下的媒体文件，必须显式传入 confirm=true 确认后才执行。', 'CONFIRM_REQUIRED', 400);
    }
    const raw = await this._json('POST', '/legacy/scrape', { signal });
    return {
      submitted: true,
      message: raw && typeof raw.message === 'string' ? clip(this._redactText(raw.message), 200) : 'Scraping started.',
      note: '任务已提交，不代表已刮削完成。MDCx 不提供 REST 任务状态/进度查询；请查看 MDCx Web UI、日志或通过 watch_events 观察。',
    };
  }

  async scrapeSingle({ path, url, confirm = false, signal } = {}) {
    if (confirm !== true) {
      throw new ShelfError('单文件刮削会真实写入并可能移动/重命名媒体文件，必须显式传入 confirm=true 确认后才执行。', 'CONFIRM_REQUIRED', 400);
    }
    const safePath = normalizeMdcxMediaPath(path);
    if (typeof url !== 'string' || !url.trim()) throw new ShelfError('scrape_single 需要提供受支持站点的详情页 URL', 'INVALID_ARGUMENT', 400);
    const sourceUrl = url.trim();
    if (sourceUrl.length > 2048) throw new ShelfError('URL 长度超出上限', 'INVALID_ARGUMENT', 400);
    let parsed;
    try { parsed = new URL(sourceUrl); } catch { throw new ShelfError('url 不是有效的 HTTP(S) 地址', 'INVALID_ARGUMENT', 400); }
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
      throw new ShelfError('url 只支持 http:// 或 https:// 地址', 'INVALID_ARGUMENT', 400);
    }
    const raw = await this._json('POST', '/legacy/scrape/single', { body: { path: safePath, url: sourceUrl }, signal });
    return {
      submitted: true,
      path: safePath,
      message: raw && typeof raw.message === 'string' ? clip(this._redactText(raw.message), 200) : 'Single file scraping started.',
      note: '任务已提交，不代表已刮削完成。请查看 MDCx Web UI、日志或通过 watch_events 观察。',
    };
  }

  _validateChanges(changes) {
    if (!isPlainObject(changes)) throw new ShelfError('changes 必须是非空对象，只包含允许更新的白名单字段', 'INVALID_ARGUMENT', 400);
    const keys = Object.keys(changes);
    if (keys.length === 0) throw new ShelfError(`changes 不能为空；允许更新：${Object.keys(MDCX_UPDATABLE_CONFIG).join('、')}`, 'INVALID_ARGUMENT', 400);
    const accepted = {};
    for (const key of keys) {
      const rule = MDCX_UPDATABLE_CONFIG[key];
      if (!rule) throw new ShelfError(`字段 ${key.slice(0, 60)} 不在允许更新的白名单内；允许更新：${Object.keys(MDCX_UPDATABLE_CONFIG).join('、')}`, 'INVALID_ARGUMENT', 400);
      const value = changes[key];
      if (rule.type === 'boolean') {
        if (typeof value !== 'boolean') throw new ShelfError(`字段 ${key} 必须是布尔值`, 'INVALID_ARGUMENT', 400);
      } else if (rule.type === 'integer') {
        if (typeof value !== 'number' || !Number.isInteger(value) || value < rule.min || value > rule.max) {
          throw new ShelfError(`字段 ${key} 必须是 ${rule.min}–${rule.max} 之间的整数`, 'INVALID_ARGUMENT', 400);
        }
      } else if (rule.type === 'string') {
        if (typeof value !== 'string' || !value.trim() || value.length > rule.max || /[\0\r\n]/.test(value)) {
          throw new ShelfError(`字段 ${key} 必须是非空字符串（不超过 ${rule.max} 个字符）`, 'INVALID_ARGUMENT', 400);
        }
      }
      accepted[key] = value;
    }
    return accepted;
  }

  async updateConfig(changes, { confirm = false, signal } = {}) {
    if (confirm !== true) {
      throw new ShelfError('更新 MDCx 配置会整体写入服务端配置文件，必须显式传入 confirm=true 确认后才执行。', 'CONFIRM_REQUIRED', 400);
    }
    const accepted = this._validateChanges(changes);
    // MDCx has no patch endpoint: GET the complete config, change only the
    // whitelisted keys, then PUT the complete object back. Never return or log it.
    const raw = await this._json('GET', '/config/', { signal });
    if (!isPlainObject(raw)) throw new ShelfError('MDCx 配置响应格式不匹配', 'MDCX_BAD_RESPONSE', 502);
    const next = { ...raw, ...accepted };
    await this._request('PUT', '/config/', { body: next, timeoutMs: Math.max(this.timeoutMs, 30000), signal });
    return {
      updated: Object.keys(accepted),
      summary: summarizeMdcxConfig(next),
      note: '已读取完整配置并仅修改白名单字段后整体提交；未返回或记录其他配置内容。',
    };
  }

  _wsDataSummary(type, data) {
    const d = isPlainObject(data) ? data : {};
    const str = (value, max) => typeof value === 'string' ? this._redactText(value, max) : null;
    const num = (value) => typeof value === 'number' && Number.isFinite(value) ? value : null;
    if (type === 'progress') {
      return { progress: num(d.progress), total: num(d.total), percentage: num(d.percentage), description: str(d.description, 240) };
    }
    if (type === 'notification') {
      return { title: str(d.title, 120), content: str(d.content, 400), level: str(d.level, 32) };
    }
    if (type === 'error') {
      return { errorCode: str(d.error_code, 80), errorMessage: str(d.error_message, 400) };
    }
    if (type === 'ping' || type === 'pong' || type === 'connect' || type === 'disconnect') {
      return {};
    }
    let text = '';
    try { text = JSON.stringify(d); } catch { text = ''; }
    return { text: this._redactText(text, 400) };
  }

  async watchEvents({ durationSec = 30, maxEvents = 100, signal } = {}) {
    const WebSocketImpl = this.WebSocketImpl || globalThis.WebSocket;
    if (typeof WebSocketImpl !== 'function') {
      throw new ShelfError('当前运行环境不支持 WebSocket（需要 Node.js 22+）', 'MDCX_WS_UNAVAILABLE', 501);
    }
    const duration = Number.isFinite(Number(durationSec)) ? Math.min(120, Math.max(1, Math.round(Number(durationSec)))) : 30;
    const max = Number.isFinite(Number(maxEvents)) ? Math.min(500, Math.max(1, Math.round(Number(maxEvents)))) : 100;
    const token = Buffer.from(this.apiKey, 'utf8').toString('base64url');
    const protocols = ['v1.mdcx', `base64.ws.key.${token}`];
    return await new Promise((resolve, reject) => {
      let ws;
      let settled = false;
      let sawConnect = false;
      let timer;
      let abortHandler;
      const events = [];
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        if (signal && abortHandler) signal.removeEventListener('abort', abortHandler);
        if (ws) {
          try {
            ws.onopen = null;
            ws.onmessage = null;
            ws.onerror = null;
            ws.onclose = null;
            if (typeof ws.close === 'function') ws.close(1000);
          } catch { /* ignore close errors */ }
        }
      };
      const finish = (value, error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve(value);
      };
      const result = (closedBy) => {
        const out = { connected: sawConnect, events, count: events.length, closedBy, timedOut: closedBy === 'timeout' };
        if (closedBy === 'timeout' && events.length === 0) out.note = '在等待时间内未收到事件（没有刮削任务或日志推送时属正常）。';
        if (closedBy === 'error' || closedBy === 'closed') out.note = 'WebSocket 连接提前结束，结果可能不完整。';
        return out;
      };
      try {
        ws = new WebSocketImpl(this._wsUrl(), protocols);
      } catch {
        finish(null, new ShelfError('MDCx WebSocket 连接失败：请检查服务地址与网络', 'MDCX_WS_ERROR', 502));
        return;
      }
      if (signal) {
        if (signal.aborted) {
          finish(null, new ShelfError('操作已取消', 'ABORTED', 499));
          return;
        }
        abortHandler = () => finish(null, new ShelfError('操作已取消', 'ABORTED', 499));
        signal.addEventListener('abort', abortHandler, { once: true });
      }
      timer = setTimeout(() => finish(result('timeout')), duration * 1000);
      ws.onopen = () => {};
      ws.onmessage = (event) => {
        let message;
        try { message = JSON.parse(typeof event?.data === 'string' ? event.data : String(event?.data)); } catch { return; }
        if (!isPlainObject(message)) return;
        const type = typeof message.type === 'string' ? message.type : '';
        if (!WS_TYPES.has(type)) return;
        if (type === 'connect') sawConnect = true;
        const entry = {
          type,
          timestamp: typeof message.timestamp === 'string' ? clip(message.timestamp, 64) : null,
          messageId: typeof message.message_id === 'string' ? clip(message.message_id, 64) : null,
          data: this._wsDataSummary(type, message.data),
        };
        events.push(entry);
        if (events.length >= max) finish(result('max_events'));
      };
      ws.onerror = () => {
        if (events.length === 0 && !sawConnect) {
          finish(null, new ShelfError('MDCx WebSocket 连接失败：请检查服务地址、API Key 与网络', 'MDCX_WS_ERROR', 502));
        } else {
          finish(result('error'));
        }
      };
      ws.onclose = () => {
        if (settled) return;
        if (events.length === 0 && !sawConnect) {
          finish(null, new ShelfError('MDCx WebSocket 连接已关闭（可能是鉴权失败或服务不可用）', 'MDCX_WS_ERROR', 502));
        } else {
          finish(result('closed'));
        }
      };
    });
  }
}
