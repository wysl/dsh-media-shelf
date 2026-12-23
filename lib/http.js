/** Shared HTTP helpers for the media-shelf Host half. */

export class ShelfError extends Error {
  constructor(message, code = 'ERROR', status = 502) {
    super(message);
    this.name = 'ShelfError';
    this.code = code;
    this.status = status;
  }
}

/** Validate and normalize a user supplied server base URL. */
export function normalizeBaseUrl(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new ShelfError('服务器地址不能为空', 'INVALID_URL', 400);
  }
  let text = raw.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = 'http://' + text;
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new ShelfError('服务器地址格式无效，请填写完整地址，例如 http://192.168.1.10:8096', 'INVALID_URL', 400);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ShelfError('服务器地址只支持 http:// 或 https://', 'INVALID_URL', 400);
  }
  if (!url.hostname) {
    throw new ShelfError('服务器地址缺少主机名', 'INVALID_URL', 400);
  }
  url.hash = '';
  url.search = '';
  const pathname = url.pathname.replace(/\/+$/, '');
  return url.origin + pathname;
}

/** fetch with an owned timeout and optional caller abort signal. Never logs URLs. */
export async function httpRequest(url, options = {}) {
  const { method = 'GET', headers = {}, body, timeoutMs = 15000, signal } = options;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    return await fetch(url, { method, headers, body, signal: controller.signal, redirect: 'follow' });
  } catch (error) {
    if (timedOut) {
      throw new ShelfError(`请求超时（${Math.max(1, Math.round(timeoutMs / 1000))} 秒内没有响应）`, 'TIMEOUT', 504);
    }
    if (signal?.aborted) throw new ShelfError('操作已取消', 'ABORTED', 499);
    const cause = error?.cause;
    const detail = cause?.code ? `（${cause.code}）` : '';
    throw new ShelfError(`无法连接服务器${detail}，请检查地址、端口和网络`, 'NETWORK', 502);
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

/** Remove secrets and bound a server supplied error message before showing it. */
export function sanitizeServerMessage(text, secrets = []) {
  let out = String(text ?? '');
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 4) {
      out = out.split(secret).join('***');
      const encoded = encodeURIComponent(secret);
      if (encoded !== secret) out = out.split(encoded).join('***');
    }
  }
  out = out.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return out.length > 180 ? out.slice(0, 180) + '…' : out;
}
