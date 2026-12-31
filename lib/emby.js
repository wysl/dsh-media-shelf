/** Emby REST API client. All requests authenticate with the api_key query parameter. */
import { ShelfError, httpRequest, sanitizeServerMessage } from './http.js';

function encodeId(value, name) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ShelfError(`缺少参数 ${name}`, 'INVALID_ARGUMENT', 400);
  }
  return encodeURIComponent(value.trim());
}

function assignDefined(target, key, value) {
  if (value !== undefined && value !== null && value !== '') target[key] = value;
}

function clip(value, max) {
  return typeof value === 'string' && value.length > max ? value.slice(0, max) + '…' : value;
}

function summarizeItem(it) {
  if (!it || typeof it !== 'object') return null;
  const out = {};
  assignDefined(out, 'id', it.Id);
  assignDefined(out, 'name', it.Name);
  assignDefined(out, 'type', it.Type);
  assignDefined(out, 'year', it.ProductionYear);
  assignDefined(out, 'genres', Array.isArray(it.Genres) && it.Genres.length ? it.Genres : undefined);
  assignDefined(out, 'communityRating', it.CommunityRating);
  assignDefined(out, 'overview', clip(it.Overview, 320));
  return out;
}

function detailItem(it) {
  const out = summarizeItem(it) || {};
  assignDefined(out, 'originalTitle', it.OriginalTitle);
  assignDefined(out, 'overview', clip(it.Overview, 1600));
  assignDefined(out, 'criticRating', it.CriticRating);
  assignDefined(out, 'officialRating', it.OfficialRating);
  assignDefined(out, 'runTimeTicks', it.RunTimeTicks);
  assignDefined(out, 'seriesName', it.SeriesName);
  assignDefined(out, 'seasonName', it.SeasonName);
  assignDefined(out, 'seriesId', it.SeriesId);
  assignDefined(out, 'seasonId', it.SeasonId);
  assignDefined(out, 'indexNumber', it.IndexNumber);
  assignDefined(out, 'parentIndexNumber', it.ParentIndexNumber);
  assignDefined(out, 'premiereDate', it.PremiereDate);
  assignDefined(out, 'productionYear', it.ProductionYear);
  assignDefined(out, 'path', it.Path);
  assignDefined(out, 'container', it.Container);
  assignDefined(out, 'providerIds', it.ProviderIds);
  assignDefined(out, 'taglines', Array.isArray(it.Taglines) && it.Taglines.length ? it.Taglines : undefined);
  return out;
}

function summarizeSession(s) {
  if (!s || typeof s !== 'object') return null;
  const out = {};
  assignDefined(out, 'sessionId', s.Id);
  assignDefined(out, 'userName', s.UserName);
  assignDefined(out, 'deviceName', s.DeviceName);
  assignDefined(out, 'client', s.Client);
  assignDefined(out, 'applicationVersion', s.ApplicationVersion);
  assignDefined(out, 'lastActivityDate', s.LastActivityDate);
  assignDefined(out, 'supportsRemoteControl', s.SupportsRemoteControl);
  out.nowPlaying = s.NowPlayingItem ? detailItem(s.NowPlayingItem) : null;
  if (s.PlayState) {
    out.playState = {
      positionTicks: s.PlayState.PositionTicks ?? null,
      isPaused: s.PlayState.IsPaused === true,
      playMethod: s.PlayState.PlayMethod ?? null,
    };
  } else {
    out.playState = null;
  }
  return out;
}

const PLAYBACK_PATHS = {
  pause: 'Pause',
  unpause: 'Unpause',
  stop: 'Stop',
  next: 'NextTrack',
  previous: 'PreviousTrack',
  seek: 'Seek',
};

export class EmbyClient {
  constructor({ baseUrl, apiKey, timeoutMs = 15000 }) {
    this.baseUrl = baseUrl;
    this.apiKey = apiKey;
    this.timeoutMs = timeoutMs;
  }

  _url(path, params = {}) {
    const url = new URL(this.baseUrl + path);
    url.searchParams.set('api_key', this.apiKey);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
    }
    return url;
  }

  async _request(method, path, { params = {}, signal } = {}) {
    const response = await httpRequest(this._url(path, params), {
      method,
      headers: { accept: 'application/json' },
      timeoutMs: this.timeoutMs,
      signal,
    });
    if (!response.ok) {
      let text = '';
      try { text = await response.text(); } catch { /* ignore */ }
      let serverMessage = '';
      try {
        const parsed = JSON.parse(text);
        serverMessage = sanitizeServerMessage(parsed?.Message || parsed?.message || parsed?.error || '', [this.apiKey]);
      } catch {
        serverMessage = sanitizeServerMessage(text, [this.apiKey]);
      }
      const suffix = serverMessage ? `：${serverMessage}` : '';
      if (response.status === 401 || response.status === 403) {
        throw new ShelfError(`Emby 拒绝访问（HTTP ${response.status}），请检查 API Key 是否正确${suffix}`, 'EMBY_UNAUTHORIZED', 502);
      }
      if (response.status === 404) {
        throw new ShelfError('Emby 接口或项目不存在（HTTP 404）', 'EMBY_NOT_FOUND', 404);
      }
      throw new ShelfError(`Emby 返回错误（HTTP ${response.status}）${suffix}`, 'EMBY_HTTP_ERROR', 502);
    }
    return response;
  }

  async _json(method, path, opts) {
    const response = await this._request(method, path, opts);
    if (response.status === 204) return null;
    const text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      throw new ShelfError('Emby 返回的内容无法解析为 JSON，请检查服务器地址是否指向 Emby', 'EMBY_BAD_RESPONSE', 502);
    }
  }

  async test(signal) {
    const info = await this._json('GET', '/emby/System/Info', { signal });
    return {
      name: info?.ServerName || info?.Name || 'Emby',
      version: info?.Version || '',
      id: info?.Id || '',
    };
  }

  async search({ query, itemTypes = 'Movie,Series', limit = 20 }, signal) {
    const data = await this._json('GET', '/emby/Items', {
      params: {
        searchTerm: query,
        IncludeItemTypes: itemTypes,
        Recursive: 'true',
        Limit: limit,
        Fields: 'ProductionYear,Overview,CommunityRating,Genres',
      },
      signal,
    });
    const rawItems = Array.isArray(data?.Items) ? data.Items : [];
    return {
      items: rawItems.map(summarizeItem).filter(Boolean),
      count: rawItems.length,
      total: typeof data?.TotalRecordCount === 'number' ? data.TotalRecordCount : rawItems.length,
    };
  }

  async getItem(itemId, signal) {
    const data = await this._json('GET', `/emby/Items/${encodeId(itemId, 'itemId')}`, { signal });
    if (!data || typeof data !== 'object') throw new ShelfError('Emby 未返回该项目', 'EMBY_NOT_FOUND', 404);
    return detailItem(data);
  }

  async getSessions(sessionId, signal) {
    if (sessionId !== undefined && sessionId !== null && String(sessionId).trim() !== '') {
      const one = await this._json('GET', `/emby/Sessions/${encodeId(String(sessionId), 'sessionId')}`, { signal });
      return { sessions: [summarizeSession(one)].filter(Boolean) };
    }
    const data = await this._json('GET', '/emby/Sessions', { signal });
    const raw = Array.isArray(data) ? data : [];
    return { sessions: raw.map(summarizeSession).filter(Boolean) };
  }

  async playback({ action, sessionId, positionTicks }, signal) {
    const suffix = PLAYBACK_PATHS[action];
    if (!suffix) throw new ShelfError(`未知的播放控制动作：${String(action)}`, 'INVALID_ARGUMENT', 400);
    const id = encodeId(sessionId, 'sessionId');
    const params = {};
    if (action === 'seek') {
      if (!Number.isFinite(positionTicks) || positionTicks < 0) {
        throw new ShelfError('seek 需要非负整数 positionTicks（1 秒 = 10000000 ticks）', 'INVALID_ARGUMENT', 400);
      }
      params.PositionTicks = Math.round(positionTicks);
    }
    const response = await this._request('POST', `/emby/Sessions/${id}/Playing/${suffix}`, { params, signal });
    return { action, sessionId: String(sessionId), httpStatus: response.status };
  }

  async refresh({ itemId, recursive = true, replaceAllMetadata = false, replaceAllImages = false } = {}, signal) {
    if (itemId !== undefined && itemId !== null && String(itemId).trim() !== '') {
      const id = encodeId(String(itemId), 'itemId');
      await this._request('POST', `/emby/Items/${id}/Refresh`, {
        params: {
          Recursive: recursive ? 'true' : 'false',
          MetadataRefreshMode: 'FullRefresh',
          ImageRefreshMode: 'FullRefresh',
          ReplaceAllMetadata: replaceAllMetadata === true ? 'true' : 'false',
          ReplaceAllImages: replaceAllImages === true ? 'true' : 'false',
        },
        signal,
      });
      return {
        action: 'refresh',
        scope: 'item',
        itemId: String(itemId),
        replaceAllMetadata: replaceAllMetadata === true,
        replaceAllImages: replaceAllImages === true,
      };
    }
    await this._request('POST', '/emby/Library/Refresh', { signal });
    return { action: 'refresh', scope: 'library' };
  }

  async getUsers(signal) {
    const data = await this._json('GET', '/emby/Users', { signal });
    const raw = Array.isArray(data) ? data : [];
    return {
      users: raw.map((u) => {
        const out = {};
        assignDefined(out, 'id', u.Id);
        assignDefined(out, 'name', u.Name);
        assignDefined(out, 'serverId', u.ServerId);
        assignDefined(out, 'disabled', u.Policy?.IsDisabled);
        return out;
      }),
    };
  }

  async getViews(userId, signal) {
    const id = encodeId(userId, 'userId');
    const data = await this._json('GET', `/emby/Users/${id}/Views`, { signal });
    const raw = Array.isArray(data?.Items) ? data.Items : [];
    return {
      views: raw.map((v) => {
        const out = {};
        assignDefined(out, 'id', v.Id);
        assignDefined(out, 'name', v.Name);
        assignDefined(out, 'type', v.Type);
        assignDefined(out, 'collectionType', v.CollectionType);
        return out;
      }),
    };
  }

  async getItems({ userId, parentId, itemTypes = 'Movie', recursive = true, limit = 50, searchTerm } = {}, signal) {
    const id = encodeId(userId, 'userId');
    const data = await this._json('GET', `/emby/Users/${id}/Items`, {
      params: {
        ParentId: parentId,
        IncludeItemTypes: itemTypes,
        Recursive: recursive ? 'true' : 'false',
        Limit: limit,
        SearchTerm: searchTerm,
        Fields: 'ProductionYear,Overview,CommunityRating,Genres',
      },
      signal,
    });
    const raw = Array.isArray(data?.Items) ? data.Items : [];
    return {
      items: raw.map(summarizeItem).filter(Boolean),
      count: raw.length,
      total: typeof data?.TotalRecordCount === 'number' ? data.TotalRecordCount : raw.length,
    };
  }

  async getSeasons({ seriesId, userId } = {}, signal) {
    const id = encodeId(seriesId, 'seriesId');
    const data = await this._json('GET', `/emby/Shows/${id}/Seasons`, { params: { UserId: userId }, signal });
    const raw = Array.isArray(data?.Items) ? data.Items : [];
    return { items: raw.map((s) => {
      const out = detailItem(s);
      assignDefined(out, 'indexNumber', s.IndexNumber);
      assignDefined(out, 'seriesId', s.SeriesId || seriesId);
      return out;
    }) };
  }

  async getEpisodes({ seriesId, seasonId, userId } = {}, signal) {
    const id = encodeId(seriesId, 'seriesId');
    const data = await this._json('GET', `/emby/Shows/${id}/Episodes`, { params: { SeasonId: seasonId, UserId: userId }, signal });
    const raw = Array.isArray(data?.Items) ? data.Items : [];
    return { items: raw.map((e) => {
      const out = detailItem(e);
      assignDefined(out, 'seriesId', e.SeriesId || seriesId);
      assignDefined(out, 'seasonId', e.SeasonId || seasonId);
      return out;
    }) };
  }
}
