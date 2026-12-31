/**
 * Minimal qBittorrent Web API v2 client (zero external dependencies).
 * Authentication is username + password → SID session cookie. The cookie is
 * kept only on this client instance for the duration of one operation; every
 * public method logs out afterwards. Passwords and SID values never appear in
 * returned data or error messages.
 */
import { ShelfError, httpRequest, sanitizeServerMessage } from './http.js';

const TORRENT_HASH = /^[a-fA-F0-9]{40,64}$/;

function normalizeHashList(input) {
  const raw = Array.isArray(input) ? input : String(input ?? '').split(/[\s,，|]+/);
  const out = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const hash = item.trim();
    if (!hash) continue;
    if (hash.toLowerCase() === 'all') return ['all'];
    if (!TORRENT_HASH.test(hash)) throw new ShelfError(`种子哈希无效：${hash.slice(0, 20)}`, 'INVALID_HASH', 400);
    if (!out.includes(hash.toLowerCase())) out.push(hash.toLowerCase());
  }
  if (out.length === 0) throw new ShelfError('缺少参数 hashes（种子哈希或 all）', 'INVALID_ARGUMENT', 400);
  if (out.length > 200) throw new ShelfError('一次最多操作 200 个种子', 'INVALID_ARGUMENT', 400);
  return out;
}

function normalizeUrls(input) {
  const raw = Array.isArray(input) ? input : String(input ?? '').split(/\r?\n+/);
  const out = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    for (const piece of item.split(/\s+/)) {
      const url = piece.trim();
      if (!url) continue;
      if (!/^(magnet:|https?:\/\/)/i.test(url)) {
        throw new ShelfError('urls 只支持 magnet: 磁力链接或 http(s) 种子地址', 'INVALID_ARGUMENT', 400);
      }
      if (url.length > 8192) throw new ShelfError('种子地址过长', 'INVALID_ARGUMENT', 400);
      if (!out.includes(url)) out.push(url);
    }
  }
  if (out.length === 0) throw new ShelfError('缺少参数 urls（至少一个磁力链接或种子地址）', 'INVALID_ARGUMENT', 400);
  if (out.length > 50) throw new ShelfError('一次最多添加 50 个种子地址', 'INVALID_ARGUMENT', 400);
  return out;
}

export class QbittorrentClient {
  constructor({ baseUrl, username, password, timeoutMs = 15000 }) {
    this.baseUrl = String(baseUrl || '').replace(/\/+$/, '');
    this.username = String(username || '');
    this.password = String(password || '');
    this.timeoutMs = timeoutMs;
    this._sid = '';
  }

  _url(path, query) {
    const url = new URL(this.baseUrl + path);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
      }
    }
    return url.toString();
  }

  _headers(extra = {}) {
    return { referer: this.baseUrl + '/', origin: this.baseUrl, ...extra };
  }

  async login(signal) {
    if (this._sid) return;
    const response = await httpRequest(this._url('/api/v2/auth/login'), {
      method: 'POST',
      headers: this._headers({ 'content-type': 'application/x-www-form-urlencoded', accept: 'text/plain, */*' }),
      body: new URLSearchParams({ username: this.username, password: this.password }).toString(),
      timeoutMs: this.timeoutMs,
      signal,
    });
    const text = await response.text();
    if (!response.ok) {
      const detail = sanitizeServerMessage(text, [this.password]);
      throw new ShelfError(`qBittorrent 登录失败（HTTP ${response.status}）${detail ? `：${detail}` : ''}`, 'QB_LOGIN_FAILED', 502);
    }
    if (text.trim() !== 'Ok.') {
      throw new ShelfError('qBittorrent 登录失败，请检查用户名和密码（或 Web UI 地址）', 'QB_LOGIN_FAILED', 502);
    }
    const cookies = typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie') || ''];
    let sid = '';
    for (const cookie of cookies) {
      const match = String(cookie || '').match(/(?:^|[,;]\s*)SID=([^;]+)/);
      if (match) { sid = match[1]; break; }
    }
    if (!sid) throw new ShelfError('qBittorrent 登录成功但未返回 SID 登录态，请检查 Web UI 设置', 'QB_BAD_RESPONSE', 502);
    this._sid = sid;
  }

  async logout() {
    if (!this._sid) return;
    const sid = this._sid;
    this._sid = '';
    try {
      await httpRequest(this._url('/api/v2/auth/logout'), {
        method: 'POST',
        headers: this._headers({ cookie: `SID=${sid}` }),
        timeoutMs: Math.min(this.timeoutMs, 5000),
      });
    } catch { /* logout is best-effort */ }
  }

  async _request(path, { method = 'GET', form, query, expect = 'json', retry = true, signal } = {}) {
    await this.login(signal);
    const headers = this._headers({
      cookie: `SID=${this._sid}`,
      accept: expect === 'json' ? 'application/json' : 'text/plain, */*',
    });
    let body;
    if (form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(form).toString();
    }
    const response = await httpRequest(this._url(path, query), {
      method, headers, body, timeoutMs: this.timeoutMs, signal,
    });
    if ((response.status === 401 || response.status === 403) && retry) {
      // Session expired or rotated: log in once more and replay the request.
      this._sid = '';
      return this._request(path, { method, form, query, expect, retry: false, signal });
    }
    const text = await response.text();
    if (!response.ok) {
      const detail = sanitizeServerMessage(text, [this.password, this._sid]);
      throw new ShelfError(`qBittorrent 返回错误（HTTP ${response.status}）${detail ? `：${detail}` : ''}`, 'QB_HTTP_ERROR', 502);
    }
    if (expect === 'text') return text;
    try {
      return text ? JSON.parse(text) : null;
    } catch {
      throw new ShelfError('qBittorrent 返回了非 JSON 内容，请检查服务器地址是否指向 qBittorrent Web UI', 'QB_BAD_RESPONSE', 502);
    }
  }

  async _run(fn, signal) {
    try {
      await this.login(signal);
      return await fn();
    } finally {
      await this.logout();
    }
  }

  /** Login, read version/Web API/default save path/transfer status, logout. */
  async test(signal) {
    return this._run(async () => {
      const version = String(await this._request('/api/v2/app/version', { expect: 'text', signal })).trim();
      const webapiVersion = String(await this._request('/api/v2/app/webapiVersion', { expect: 'text', signal })).trim();
      let defaultSavePath = '';
      try {
        defaultSavePath = String(await this._request('/api/v2/app/defaultSavePath', { expect: 'text', signal })).trim();
      } catch (error) {
        if (!/HTTP 404/.test(error?.message || '')) throw error;
        const prefs = await this._request('/api/v2/app/preferences', { signal });
        defaultSavePath = typeof prefs?.save_path === 'string' ? prefs.save_path : '';
      }
      const transfer = await this._request('/api/v2/transfer/info', { signal });
      return {
        name: 'qBittorrent',
        version,
        webapiVersion,
        defaultSavePath,
        connectionStatus: typeof transfer?.connection_status === 'string' ? transfer.connection_status : 'unknown',
      };
    }, signal);
  }

  /** Read-only dashboard summary: versions, default path, transfer rates. */
  async status(signal) {
    return this._run(async () => {
      const version = String(await this._request('/api/v2/app/version', { expect: 'text', signal })).trim();
      const webapiVersion = String(await this._request('/api/v2/app/webapiVersion', { expect: 'text', signal })).trim();
      let defaultSavePath = '';
      try {
        defaultSavePath = String(await this._request('/api/v2/app/defaultSavePath', { expect: 'text', signal })).trim();
      } catch (error) {
        if (!/HTTP 404/.test(error?.message || '')) throw error;
        const prefs = await this._request('/api/v2/app/preferences', { signal });
        defaultSavePath = typeof prefs?.save_path === 'string' ? prefs.save_path : '';
      }
      const transfer = await this._request('/api/v2/transfer/info', { signal });
      return {
        version,
        webapiVersion,
        defaultSavePath,
        connectionStatus: transfer?.connection_status || 'unknown',
        dlInfoSpeed: transfer?.dl_info_speed ?? null,
        upInfoSpeed: transfer?.up_info_speed ?? null,
        dlInfoData: transfer?.dl_info_data ?? null,
        upInfoData: transfer?.up_info_data ?? null,
      };
    }, signal);
  }

  async listTorrents({ filter, category, hashes } = {}, signal) {
    return this._run(async () => {
      const query = {};
      if (typeof filter === 'string' && filter.trim()) query.filter = filter.trim();
      if (typeof category === 'string' && category.trim()) query.category = category.trim();
      let wanted = null;
      if (hashes !== undefined && hashes !== null && String(hashes).trim() !== '') wanted = normalizeHashList(hashes);
      const list = await this._request('/api/v2/torrents/info', { query, signal });
      if (!Array.isArray(list)) throw new ShelfError('qBittorrent 返回的种子列表格式不正确', 'QB_BAD_RESPONSE', 502);
      if (wanted && !wanted.includes('all')) {
        const set = new Set(wanted);
        return list.filter((torrent) => torrent && typeof torrent.hash === 'string' && set.has(torrent.hash.toLowerCase()));
      }
      return list;
    }, signal);
  }

  async addTorrents({ urls, savePath, category, paused = false } = {}, signal) {
    const list = normalizeUrls(urls);
    return this._run(async () => {
      const pausedFlag = paused ? 'true' : 'false';
      const form = { urls: list.join('\n'), paused: pausedFlag, stopped: pausedFlag };
      if (typeof savePath === 'string' && savePath.trim() !== '') form.savepath = savePath.trim();
      if (typeof category === 'string' && category.trim() !== '') form.category = category.trim();
      const text = String(await this._request('/api/v2/torrents/add', { method: 'POST', form, expect: 'text', signal })).trim();
      if (text && text !== 'Ok.') {
        const detail = sanitizeServerMessage(text, [this.password]).slice(0, 180);
        throw new ShelfError(`qBittorrent 添加种子失败${detail ? `：${detail}` : ''}`, 'QB_ADD_FAILED', 502);
      }
      return { added: list.length, paused: paused === true, savePath: typeof savePath === 'string' && savePath.trim() ? savePath.trim() : '', category: typeof category === 'string' && category.trim() ? category.trim() : '' };
    }, signal);
  }

  async pauseTorrents({ hashes } = {}, signal) {
    const list = normalizeHashList(hashes);
    return this._run(async () => {
      const form = { hashes: list.join('|') };
      try {
        await this._request('/api/v2/torrents/pause', { method: 'POST', form, expect: 'text', signal });
      } catch (error) {
        if (!/HTTP 404/.test(error?.message || '')) throw error;
        // qBittorrent v5.0+ (Web API 2.11+) renamed /pause to /stop.
        await this._request('/api/v2/torrents/stop', { method: 'POST', form, expect: 'text', signal });
      }
      return { action: 'pause', hashes: list };
    }, signal);
  }

  async resumeTorrents({ hashes } = {}, signal) {
    const list = normalizeHashList(hashes);
    return this._run(async () => {
      const form = { hashes: list.join('|') };
      try {
        await this._request('/api/v2/torrents/resume', { method: 'POST', form, expect: 'text', signal });
      } catch (error) {
        if (!/HTTP 404/.test(error?.message || '')) throw error;
        // qBittorrent v5.0+ (Web API 2.11+) renamed /resume to /start.
        await this._request('/api/v2/torrents/start', { method: 'POST', form, expect: 'text', signal });
      }
      return { action: 'resume', hashes: list };
    }, signal);
  }

  async deleteTorrents({ hashes, deleteFiles = false } = {}, signal) {
    const list = normalizeHashList(hashes);
    return this._run(async () => {
      await this._request('/api/v2/torrents/delete', {
        method: 'POST',
        form: { hashes: list.join('|'), deleteFiles: deleteFiles === true ? 'true' : 'false' },
        expect: 'text',
        signal,
      });
      return { action: 'delete', hashes: list, deleteFiles: deleteFiles === true };
    }, signal);
  }

  async getTorrentFiles({ hash } = {}, signal) {
    const list = normalizeHashList(hash);
    if (list.length !== 1 || list[0] === 'all') {
      throw new ShelfError('files 需要提供单个有效的种子哈希 hash', 'INVALID_HASH', 400);
    }
    return this._run(async () => {
      const data = await this._request('/api/v2/torrents/files', { query: { hash: list[0] }, signal });
      if (!Array.isArray(data)) throw new ShelfError('qBittorrent 返回的文件列表格式不正确', 'QB_BAD_RESPONSE', 502);
      const files = data.map((file, index) => ({
        index: typeof file?.index === 'number' ? file.index : index,
        name: typeof file?.name === 'string' ? file.name : '',
        size: typeof file?.size === 'number' ? file.size : null,
        progressPercent: typeof file?.progress === 'number' ? Math.round(file.progress * 1000) / 10 : null,
        priority: typeof file?.priority === 'number' ? file.priority : null,
      }));
      return { hash: list[0], count: files.length, files };
    }, signal);
  }

  async getCategories(signal) {
    return this._run(async () => {
      const data = await this._request('/api/v2/torrents/categories', { signal });
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new ShelfError('qBittorrent 返回的分类列表格式不正确', 'QB_BAD_RESPONSE', 502);
      }
      const categories = Object.entries(data).map(([name, info]) => ({
        name: typeof info?.name === 'string' && info.name ? info.name : name,
        savePath: typeof info?.savePath === 'string' ? info.savePath : '',
      }));
      categories.sort((a, b) => a.name.localeCompare(b.name));
      return { count: categories.length, categories };
    }, signal);
  }

  async setCategory({ hashes, category = '' } = {}, signal) {
    const list = normalizeHashList(hashes);
    const cat = typeof category === 'string' ? category.trim() : '';
    return this._run(async () => {
      await this._request('/api/v2/torrents/setCategory', {
        method: 'POST',
        form: { hashes: list.join('|'), category: cat },
        expect: 'text',
        signal,
      });
      return { action: 'set_category', hashes: list, category: cat };
    }, signal);
  }

  async setLocation({ hashes, location } = {}, signal) {
    const list = normalizeHashList(hashes);
    if (typeof location !== 'string' || location.trim() === '') {
      throw new ShelfError('set_location 缺少目标路径 location', 'INVALID_ARGUMENT', 400);
    }
    const target = location.trim();
    return this._run(async () => {
      await this._request('/api/v2/torrents/setLocation', {
        method: 'POST',
        form: { hashes: list.join('|'), location: target },
        expect: 'text',
        signal,
      });
      return { action: 'set_location', hashes: list, location: target };
    }, signal);
  }

  async recheckTorrents({ hashes } = {}, signal) {
    const list = normalizeHashList(hashes);
    return this._run(async () => {
      await this._request('/api/v2/torrents/recheck', {
        method: 'POST',
        form: { hashes: list.join('|') },
        expect: 'text',
        signal,
      });
      return { action: 'recheck', hashes: list };
    }, signal);
  }

  async reannounceTorrents({ hashes } = {}, signal) {
    const list = normalizeHashList(hashes);
    return this._run(async () => {
      await this._request('/api/v2/torrents/reannounce', {
        method: 'POST',
        form: { hashes: list.join('|') },
        expect: 'text',
        signal,
      });
      return { action: 'reannounce', hashes: list };
    }, signal);
  }
}

export { normalizeHashList, normalizeUrls };
