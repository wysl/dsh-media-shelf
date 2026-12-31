/**
 * QNAP QTS File Station API client (zero external dependencies).
 *
 * Auth: POST /cgi-bin/authLogin.cgi with base64 password → XML authSid.
 * File operations: /cgi-bin/filemanager/utilRequest.cgi?func=...&sid=...
 * The SID lives only in this client instance and is cleared by logout().
 */
import { posix } from 'node:path';
import { ShelfError, httpRequest, sanitizeServerMessage } from './http.js';
import { parseXml, findFirst, textOf } from './xml.js';

const API_CGI = '/cgi-bin/filemanager/utilRequest.cgi';

function invalidPath(message) {
  return new ShelfError(message, 'INVALID_PATH', 400);
}

/**
 * Normalize a File Station path. File Station uses share-root paths such as
 * `/media/Reports`; raw qBittorrent paths like `/share/CACHEDEV1_DATA/media/Reports`
 * are mapped to `/media/Reports` for convenience.
 */
export function normalizeQnapPath(input) {
  if (typeof input !== 'string' || input.trim() === '') throw invalidPath('缺少路径参数 path');
  let p = input.trim().replace(/\\/g, '/').replace(/\/+/g, '/');
  if (!p.startsWith('/')) p = '/' + p;
  const volume = p.match(/^\/share\/[^/]+\/([^/]+)(\/.*)?$/);
  if (volume) p = '/' + volume[1] + (volume[2] || '');
  if (p.length > 1) p = p.replace(/\/+$/, '');
  if (p.includes('\0')) throw invalidPath('路径包含非法字符');
  const parts = p.split('/').filter(Boolean);
  if (parts.includes('..') || parts.includes('.')) throw invalidPath('路径不能包含 . 或 ..');
  if (p.length > 1024) throw invalidPath('路径过长');
  return p || '/';
}

export function normalizeQnapPaths(input) {
  let list = input;
  if (typeof input === 'string') list = input.split(/\r?\n+/);
  if (!Array.isArray(list)) throw invalidPath('缺少路径参数 paths');
  const out = [];
  for (const raw of list) {
    if (typeof raw !== 'string' || raw.trim() === '') continue;
    const p = normalizeQnapPath(raw);
    if (!out.includes(p)) out.push(p);
  }
  if (out.length === 0) throw invalidPath('缺少路径参数 paths');
  if (out.length > 100) throw invalidPath('一次最多操作 100 个路径');
  if (out.includes('/')) throw invalidPath('不能对根目录 / 执行该操作');
  return out;
}

function assertOperationOk(data, action) {
  if (data && typeof data === 'object') {
    const failed = data.success === false || data.success === 'false' || data.success === 0;
    const hasStatus = data.status !== undefined && data.status !== null && data.status !== '';
    if (!failed && (hasStatus ? Number(data.status) === 1 : (data.success === true || data.success === 'true' || data.pid !== undefined))) return data;
  }
  const status = data && typeof data === 'object' && data.status !== undefined ? data.status : '';
  const detail = data && typeof data === 'object'
    ? String(data.error_msg || data.error_message || data.message || data.msg || '').trim()
    : '';
  throw new ShelfError(`QNAP File Station ${action}失败${status !== '' ? `（status ${status}）` : ''}${detail ? `：${detail}` : ''}`, 'QNAP_OPERATION_FAILED', 502);
}

function toNumberOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeEntry(raw, basePath) {
  if (!raw || typeof raw !== 'object') return null;
  const rawName = typeof raw.filename === 'string' ? raw.filename : '';
  if (!rawName) return null;
  let parentDir = basePath;
  if (!rawName.startsWith('/') && typeof raw.filepath === 'string' && raw.filepath.trim() !== '') {
    try {
      parentDir = normalizeQnapPath(raw.filepath);
    } catch {
      parentDir = basePath;
    }
  }
  const full = rawName.startsWith('/') ? rawName : posix.join(parentDir, rawName);
  return {
    name: posix.basename(full),
    path: full,
    isFolder: Number(raw.isfolder) === 1,
    size: toNumberOrNull(raw.filesize),
    modified: typeof raw.mt === 'string' ? raw.mt : '',
    modifiedEpoch: toNumberOrNull(raw.epochmt),
    owner: typeof raw.owner === 'string' ? raw.owner : '',
    group: typeof raw.group === 'string' ? raw.group : '',
    privilege: typeof raw.privilege === 'string' ? raw.privilege : '',
  };
}

function normalizeShare(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) return null;
  const out = {
    name: typeof raw.text === 'string' && raw.text.trim() ? raw.text.trim() : id.replace(/^\/+/, ''),
    path: normalizeQnapPath(id),
    isFolder: true,
    itemCount: toNumberOrNull(raw.real_total ?? raw.total),
    recycleBin: raw.recycle_bin === 'enable' || raw.recycle_bin === true,
  };
  const freeSize = toNumberOrNull(raw.free_size ?? raw.freesize);
  const totalSize = toNumberOrNull(raw.total_size ?? raw.totalsize);
  if (freeSize !== null) out.freeSize = freeSize;
  if (totalSize !== null) out.totalSize = totalSize;
  return out;
}

function groupByParent(paths) {
  const groups = new Map();
  for (const p of paths) {
    const parent = posix.dirname(p);
    const name = posix.basename(p);
    if (!groups.has(parent)) groups.set(parent, []);
    const names = groups.get(parent);
    if (!names.includes(name)) names.push(name);
  }
  return groups;
}

export class QnapFileStationClient {
  constructor({ baseUrl, username, password, timeoutMs = 20000 }) {
    this.baseUrl = String(baseUrl || '').replace(/\/+$/, '');
    this.username = String(username || '');
    this.password = String(password || '');
    this.timeoutMs = timeoutMs;
    this._sid = '';
  }

  _url(path, params = {}) {
    const url = new URL(this.baseUrl + path);
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null) continue;
      if (Array.isArray(value)) {
        for (const item of value) if (item !== undefined && item !== null) url.searchParams.append(key, String(item));
      } else {
        url.searchParams.set(key, String(value));
      }
    }
    return url.toString();
  }

  _scrub(text) {
    let out = String(text ?? '');
    for (const secret of [this.password, Buffer.from(this.password, 'utf8').toString('base64'), this._sid]) {
      if (secret && secret.length >= 4) out = out.split(secret).join('***');
    }
    return sanitizeServerMessage(out, []);
  }

  async login(signal) {
    if (this._sid) return;
    const response = await httpRequest(this._url('/cgi-bin/authLogin.cgi'), {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'text/xml, application/xml, */*',
        // QNAP File Station has a history of accumulating TCP/session
        // connections. Do not keep keep-alive sockets in the Host process.
        connection: 'close',
      },
      body: new URLSearchParams({
        user: this.username,
        pwd: Buffer.from(this.password, 'utf8').toString('base64'),
        dont_verify_2sv: '1',
      }).toString(),
      timeoutMs: this.timeoutMs,
      signal,
    });
    const text = await response.text();
    if (!response.ok) {
      throw new ShelfError(`QNAP 登录失败（HTTP ${response.status}）${text.trim() ? `：${this._scrub(text)}` : ''}`, 'QNAP_LOGIN_FAILED', 502);
    }
    let passed = '';
    let sid = '';
    try {
      const doc = parseXml(text);
      passed = textOf(findFirst(doc, 'authPassed'));
      sid = textOf(findFirst(doc, 'authSid'));
    } catch { /* handled below */ }
    if (passed !== '1' || !sid) {
      throw new ShelfError('QNAP 登录失败：请检查 QTS 地址、用户名、密码，以及账号是否启用了需要交互验证的两步验证', 'QNAP_LOGIN_FAILED', 502);
    }
    this._sid = sid;
  }

  async logout() {
    if (!this._sid) return;
    const sid = this._sid;
    this._sid = '';
    try {
      // QTS requires logout=1. Without it authLogout.cgi returns authPassed=0
      // and leaves the SID valid, which would accumulate server-side sessions.
      const response = await httpRequest(this._url('/cgi-bin/authLogout.cgi', { sid, logout: '1' }), {
        method: 'GET',
        headers: { connection: 'close' },
        timeoutMs: Math.min(this.timeoutMs, 5000),
      });
      // Fully consume the logout response so the socket is released; leaving
      // it unread would hold the connection open until garbage collection.
      await response.text();
    } catch { /* logout is best-effort */ }
  }

  async _request(cgiPath, params = {}, { method = 'GET', signal } = {}) {
    const url = this._url(cgiPath, params);
    const response = await httpRequest(url, {
      method,
      headers: { accept: 'application/json, text/plain, */*', connection: 'close' },
      timeoutMs: this.timeoutMs,
      signal,
    });
    const text = await response.text();
    if (!response.ok) {
      throw new ShelfError(`QNAP File Station 返回错误（HTTP ${response.status}）${text.trim() ? `：${this._scrub(text)}` : ''}`, 'QNAP_HTTP_ERROR', 502);
    }
    try {
      return text.trim() ? JSON.parse(text.replace(/^\uFEFF/, '')) : null;
    } catch {
      throw new ShelfError('QNAP File Station 返回了非 JSON 内容，请检查地址是否指向 QTS 管理页面', 'QNAP_BAD_RESPONSE', 502);
    }
  }

  async _api(func, params = {}, options = {}) {
    return this._request(API_CGI, { func, sid: this._sid, ...params }, options);
  }

  async _run(fn, signal) {
    try {
      await this.login(signal);
      return await fn();
    } finally {
      await this.logout();
    }
  }

  async listShares(signal) {
    return this._run(async () => {
      const data = await this._request(API_CGI, { func: 'get_tree', sid: this._sid, node: 'share_root', is_iso: '0' }, { signal });
      const rawList = Array.isArray(data) ? data : Array.isArray(data?.datas) ? data.datas : null;
      if (!rawList) throw new ShelfError('QNAP File Station 返回的共享文件夹列表格式不正确', 'QNAP_BAD_RESPONSE', 502);
      return rawList.map(normalizeShare).filter(Boolean);
    }, signal);
  }

  async test(signal) {
    return this._run(async () => {
      const raw = await this._request(API_CGI, { func: 'get_tree', sid: this._sid, node: 'share_root', is_iso: '0' }, { signal });
      const rawList = Array.isArray(raw) ? raw : Array.isArray(raw?.datas) ? raw.datas : null;
      if (!rawList) throw new ShelfError('QNAP File Station 未返回共享文件夹，请确认 File Station 已启用', 'QNAP_BAD_RESPONSE', 502);
      const shares = rawList.map(normalizeShare).filter(Boolean);
      return {
        name: 'QNAP File Station',
        shareCount: shares.length,
        shares: shares.map((share) => share.name),
      };
    }, signal);
  }

  async list({ path = '/', start = 0, limit = 100, sort = 'filename', dir = 'ASC' } = {}, signal) {
    const normalized = normalizeQnapPath(path);
    const offset = Math.max(0, Math.floor(Number(start) || 0));
    const size = Math.min(500, Math.max(1, Math.floor(Number(limit) || 100)));
    const sortBy = String(sort || 'filename').replace(/[^a-zA-Z0-9_]/g, '') || 'filename';
    const direction = String(dir || 'ASC').toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
    return this._run(async () => {
      if (normalized === '/') {
        const raw = await this._request(API_CGI, { func: 'get_tree', sid: this._sid, node: 'share_root', is_iso: '0' }, { signal });
        const rawList = Array.isArray(raw) ? raw : Array.isArray(raw?.datas) ? raw.datas : [];
        const shares = rawList.map(normalizeShare).filter(Boolean);
        const sorted = [...shares].sort((a, b) => a.name.localeCompare(b.name));
        if (direction === 'DESC') sorted.reverse();
        return { path: '/', total: sorted.length, start: offset, limit: size, items: sorted.slice(offset, offset + size) };
      }
      const data = await this._api('get_list', {
        path: normalized,
        list_mode: 'all',
        is_iso: '0',
        start: offset,
        limit: size,
        sort: sortBy,
        dir: direction,
      }, { signal });
      if (!data || !Array.isArray(data.datas)) {
        const status = data && typeof data === 'object' && data.status !== undefined ? data.status : '?';
        throw new ShelfError(`QNAP File Station 无法列出目录 ${normalized}（status ${status}），请确认路径存在且有权限`, 'QNAP_PATH_ERROR', 502);
      }
      const items = data.datas.map((raw) => normalizeEntry(raw, normalized)).filter(Boolean);
      const total = Number.isFinite(Number(data.total)) ? Number(data.total) : items.length;
      return { path: normalized, total, start: offset, limit: size, items };
    }, signal);
  }

  async search({ path = '/', keyword, start = 0, limit = 100 } = {}, signal) {
    if (typeof keyword !== 'string' || keyword.trim() === '') throw new ShelfError('缺少搜索关键词 keyword', 'INVALID_ARGUMENT', 400);
    const term = keyword.trim();
    if (term.length > 256) throw new ShelfError('搜索关键词过长', 'INVALID_ARGUMENT', 400);
    const normalized = normalizeQnapPath(path);
    const offset = Math.max(0, Math.floor(Number(start) || 0));
    const size = Math.min(500, Math.max(1, Math.floor(Number(limit) || 100)));
    return this._run(async () => {
      const data = await this._api('search_ext', {
        folders: normalized,
        folderCount: '1',
        keyword: term,
        searchType: '0',
        start: offset,
        limit: size,
        sort: 'filename',
        dir: 'ASC',
        v: '1',
      }, { signal });
      if (data && data.success === false) assertOperationOk(data, '搜索');
      const rawList = Array.isArray(data?.datas) ? data.datas : [];
      const items = rawList.map((raw) => normalizeEntry(raw, normalized)).filter(Boolean);
      return { path: normalized, keyword: term, total: Number.isFinite(Number(data?.total)) ? Number(data.total) : items.length, start: offset, limit: size, items };
    }, signal);
  }

  async stat({ path } = {}, signal) {
    const normalized = normalizeQnapPath(path);
    if (normalized === '/') return { name: '/', path: '/', isFolder: true, size: null };
    const parent = posix.dirname(normalized);
    const name = posix.basename(normalized);
    return this._run(async () => {
      const data = await this._api('stat', { path: parent, file_name: name }, { signal });
      const raw = Array.isArray(data?.datas) ? data.datas.find((item) => item && item.filename === name) : null;
      if (!raw || Number(raw.exist) === 0) return null;
      return normalizeEntry(raw, parent);
    }, signal);
  }

  async mkdir({ path } = {}, signal) {
    const target = normalizeQnapPath(path);
    if (target === '/') throw invalidPath('不能创建根目录');
    const parent = posix.dirname(target);
    const name = posix.basename(target);
    return this._run(async () => {
      const data = await this._api('createdir', { dest_path: parent, dest_folder: name }, { method: 'GET', signal });
      assertOperationOk(data, '创建文件夹');
      return { action: 'mkdir', path: target };
    }, signal);
  }

  async rename({ path, newName } = {}, signal) {
    const source = normalizeQnapPath(path);
    if (source === '/') throw invalidPath('不能重命名根目录');
    if (typeof newName !== 'string' || newName.trim() === '') throw invalidPath('缺少新名称 newName');
    const name = newName.trim();
    if (name.includes('/') || name.includes('\\') || name.includes('\0') || name === '.' || name === '..') throw invalidPath('新名称不能包含路径分隔符或 . / ..');
    const parent = posix.dirname(source);
    const oldName = posix.basename(source);
    if (oldName === name) throw invalidPath('新旧名称相同，无需重命名');
    return this._run(async () => {
      const data = await this._api('rename', { path: parent, source_name: oldName, dest_name: name }, { method: 'POST', signal });
      assertOperationOk(data, '重命名');
      return { action: 'rename', path: posix.join(parent, name), from: source };
    }, signal);
  }

  async _batch(action, func, pathsInput, destinationInput, signal) {
    let paths = normalizeQnapPaths(pathsInput);
    if (action === 'delete') {
      // Deleting a folder already deletes its contents; drop redundant child paths.
      paths = paths.filter((p) => !paths.some((other) => other !== p && p.startsWith(other + '/')));
    }
    const destination = destinationInput !== undefined && destinationInput !== null ? normalizeQnapPath(destinationInput) : '';
    const groups = groupByParent(paths);
    return this._run(async () => {
      const taskIds = [];
      for (const [parent, names] of groups) {
        let params;
        if (action === 'delete') {
          params = { path: parent, file_total: names.length, file_name: names };
        } else {
          if (!destination) throw invalidPath(`缺少目标目录参数 destination`);
          params = { source_path: parent, source_total: names.length, source_file: names, dest_path: destination };
        }
        const data = await this._api(func, params, { method: 'POST', signal });
        assertOperationOk(data, action === 'delete' ? '删除' : action === 'copy' ? '复制' : '移动');
        if (data && data.pid !== undefined && data.pid !== null && data.pid !== '') taskIds.push(String(data.pid));
      }
      return { action, paths, ...(action === 'delete' ? {} : { destination }), ...(taskIds.length > 0 ? { taskIds } : {}) };
    }, signal);
  }

  async move({ paths, destination } = {}, signal) {
    return this._batch('move', 'move', paths, destination, signal);
  }

  async copy({ paths, destination } = {}, signal) {
    return this._batch('copy', 'copy', paths, destination, signal);
  }

  async remove({ paths } = {}, signal) {
    return this._batch('delete', 'delete', paths, undefined, signal);
  }

  async taskStatus({ pid } = {}, signal) {
    const taskId = String(pid ?? '').trim();
    if (!taskId || !/^[A-Za-z0-9._-]{1,64}$/.test(taskId)) {
      throw new ShelfError('缺少有效的异步任务 ID（pid）', 'INVALID_ARGUMENT', 400);
    }
    return this._run(async () => {
      const data = await this._api('get_background_status', { pid: taskId }, { signal });
      if (!data || typeof data !== 'object') {
        throw new ShelfError('QNAP File Station 未返回任务状态', 'QNAP_BAD_RESPONSE', 502);
      }
      const progress = toNumberOrNull(data.progress ?? data.percent);
      const status = toNumberOrNull(data.status);
      const done = data.done === true || data.finished === true || progress === 100 || status === 1;
      const message = typeof data.error_msg === 'string' && data.error_msg.trim()
        ? data.error_msg.trim()
        : typeof data.message === 'string' && data.message.trim()
          ? data.message.trim()
          : '';
      return { pid: taskId, status, progress, done, ...(message ? { message } : {}) };
    }, signal);
  }

  async diskUsage({ path = '/' } = {}, signal) {
    const normalized = normalizeQnapPath(path);
    return this._run(async () => {
      if (normalized === '/') {
        const raw = await this._request(API_CGI, { func: 'get_tree', sid: this._sid, node: 'share_root', is_iso: '0' }, { signal });
        const rawList = Array.isArray(raw) ? raw : Array.isArray(raw?.datas) ? raw.datas : [];
        const shares = rawList.map(normalizeShare).filter(Boolean);
        return { path: '/', count: shares.length, shares };
      }
      const parent = posix.dirname(normalized);
      const name = posix.basename(normalized);
      const data = await this._api('get_file_size', { path: parent, file_name: name, total: '1' }, { signal });
      if (!data || typeof data !== 'object') {
        throw new ShelfError(`QNAP File Station 无法读取 ${normalized} 的空间占用`, 'QNAP_BAD_RESPONSE', 502);
      }
      if (data.success === false || data.success === 'false' || (data.status !== undefined && Number(data.status) !== 1)) {
        assertOperationOk(data, '查询空间占用');
      }
      return {
        path: normalized,
        totalSize: toNumberOrNull(data.total_size ?? data.size),
        fileCount: toNumberOrNull(data.total_file ?? data.file_count),
        folderCount: toNumberOrNull(data.total_folder ?? data.folder_count),
      };
    }, signal);
  }
}
