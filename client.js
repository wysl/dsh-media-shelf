/* dsh-media-shelf 0.2.0 — Client half (no build step, no external runtime imports). */
window.__ModuleLoader__.load({
  id: '@wysl/dsh-media-shelf',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef } = React;

    const NS = 'settings.mediaShelf';
    const API_BASE = 'plugins/dsh-media-shelf/api';

    function normalizeSelection(value) {
      let list = value;
      if (typeof value === 'string') list = value.split(/[\s,，]+/);
      if (!Array.isArray(list)) list = [];
      let all = false;
      const out = [];
      for (const item of list) {
        if (typeof item !== 'string') continue;
        const id = item.trim();
        if (!id) continue;
        if (id === 'all') { all = true; continue; }
        if (!out.includes(id)) out.push(id);
      }
      if (all || out.length === 0) return ['all'];
      return out;
    }

    const DICT = {
      zh: {
        nav: '影音架',
        summary: '索引器、下载器、媒体服务器、文件管理与 MDCx 刮削接入配置',
        loading: '正在读取配置…',
        loadFailed: '读取配置失败',
        retry: '重试',
        show: '显示',
        hide: '隐藏',
        clearSavedKey: '清除已保存的密钥',
        save: '保存',
        saving: '保存中…',
        saved: '已保存',
        embyTitle: '媒体服务器',
        embyDesc: '前置工具：Emby 或 Jellyfin（需服务器地址与 API Key）· 搜索媒体库、最近入库、继续观看、推送播放与远程控制、刷新媒体库。',
        embyTypeLabel: '服务类型',
        embyTypeEmby: 'Emby',
        embyTypeJellyfin: 'Jellyfin',
        embyConfigured: '已配置',
        embyUnconfigured: '未配置',
        embyUrlLabel: '服务器地址',
        embyUrlPlaceholder: 'http://192.168.1.10:8096',
        embyUrlHelp: 'Emby / Jellyfin 根地址，不要带 /emby 路径后缀。',
        embyKeyLabel: 'API Key',
        embyKeyPlaceholder: '粘贴 Emby / Jellyfin API Key',
        embyKeySavedPlaceholder: '已保存密钥；留空则保持不变',
        embyTest: '测试连接',
        embyTesting: '正在测试…',
        embySaved: '已保存媒体服务器配置。',
        embyTestSuccess: '连接成功：',
        jackettTitle: '索引器',
        jackettDesc: '前置工具：Jackett（需 API Key 并已配置索引器）· 通过 Torznab 搜索多个 tracker 索引器，返回标题、大小、做种数与来源。',
        jackettConfigured: '已配置',
        jackettUnconfigured: '未配置',
        jackettUrlLabel: '服务器地址',
        jackettUrlPlaceholder: 'http://192.168.1.10:9117',
        jackettUrlHelp: 'Jackett 根地址，不要带 /api 路径后缀。',
        jackettKeyLabel: 'API Key',
        jackettKeyPlaceholder: '粘贴 Jackett API Key',
        jackettKeySavedPlaceholder: '已保存密钥；留空则保持不变',
        jackettIndexerLabel: '默认索引器',
        jackettAll: '全部索引器（all）',
        jackettAllCategories: '全部',
        jackettUngrouped: '未分类',
        jackettAllScope: '搜索时合并全部索引器',
        jackettSelectedCount: '已选 {count} / {total}',
        jackettSelectedLabel: '已选 {count} 个：',
        jackettRemoveSelected: '点击取消选择',
        jackettTypePublic: '公开',
        jackettTypePrivate: '私有',
        jackettIndexersHint: '按 Description 与 Torznab 分类能力自动归类。点击上方分类可筛选，同一索引器会出现在它所属的每个分类中；点击卡片即可多选，选中状态在所有分类间同步，取消全部具体索引器后回到「全部索引器（all）」。Agent 按内容分类搜索时，会只从当前默认选择里筛选对应分类的索引器，保存后生效。',
        indexerCat_anime: '动漫',
        indexerCat_movies: '电影',
        indexerCat_tv: '剧集 / 电视',
        indexerCat_music: '音乐',
        indexerCat_books: '书籍 / 漫画',
        indexerCat_games: '游戏',
        indexerCat_software: '软件 / 应用',
        indexerCat_adult: '成人',
        indexerCat_other: '其他',
        jackettTest: '测试连接（验证 API Key）',
        jackettTesting: '正在验证 API Key…',
        jackettSaved: '已保存 Jackett 配置。',
        jackettTestSuccess: 'API Key 验证通过：已获取 {count} 个已配置索引器，已按内容分类汇总。',
        jackettTestEmpty: 'API Key 验证通过，但 Jackett 返回了 0 个已配置索引器。',
        qbTitle: '下载器',
        qbDesc: '前置工具：qBittorrent（需开启 Web UI，使用用户名与密码登录）· 查看下载任务、传输状态与默认存储目录，并管理下载。',
        qbConfigured: '已配置',
        qbUnconfigured: '未配置',
        qbUrlLabel: 'Web UI 地址',
        qbUrlPlaceholder: 'http://192.168.1.10:8080',
        qbUrlHelp: 'qBittorrent Web UI 根地址，不要带 /api 路径后缀。',
        qbUsernameLabel: '用户名',
        qbUsernamePlaceholder: 'Web UI 用户名',
        qbPasswordLabel: '密码',
        qbPasswordPlaceholder: '粘贴 qBittorrent 密码',
        qbPasswordSavedPlaceholder: '已保存密码；留空则保持不变',
        qbClearPassword: '清除已保存的密码',
        qbTest: '测试连接',
        qbTesting: '正在连接…',
        qbSaved: '已保存 qBittorrent 配置。',
        qbTestSuccess: '连接成功：',
        qbPathLabel: '默认存储目录',
        qbPathUnavailable: '点击「测试连接」后读取',
        qnapTitle: '文件管理',
        qnapDesc: '前置工具：QNAP File Station（需 QTS 管理地址、用户名与密码）· 列出/搜索文件、新建目录、重命名、移动、复制与删除。',
        qnapConfigured: '已配置',
        qnapUnconfigured: '未配置',
        qnapUrlLabel: 'QTS 管理地址',
        qnapUrlPlaceholder: 'http://192.168.1.10:5000',
        qnapUrlHelp: 'QNAP QTS 管理页面根地址，File Station API 与 QTS 同端口；使用 HTTPS 时需要有效证书。',
        qnapUsernameLabel: '用户名',
        qnapUsernamePlaceholder: 'QTS 用户名',
        qnapPasswordLabel: '密码',
        qnapPasswordPlaceholder: '粘贴 QTS 密码',
        qnapPasswordSavedPlaceholder: '已保存密码；留空则保持不变',
        qnapClearPassword: '清除已保存的密码',
        qnapTest: '测试连接',
        qnapTesting: '正在连接…',
        qnapSaved: '已保存文件管理配置。',
        qnapTestSuccess: '连接成功：发现 {count} 个共享文件夹。',
        mdcxTitle: 'MDCx 刮削',
        mdcxDesc: '前置工具：MDCx 无头服务端（FastAPI）· 浏览 /media、查看脱敏配置与站点地址、触发全量或单文件刮削、订阅 WebSocket 日志与进度。',
        mdcxConfigured: '已配置',
        mdcxUnconfigured: '未配置',
        mdcxUrlLabel: '服务端地址',
        mdcxUrlPlaceholder: 'http://192.168.1.10:30892',
        mdcxUrlHelp: 'MDCx 无头 FastAPI 服务端根地址（不要带 /api/v1 或 /docs 路径后缀）；API Key 只通过请求头发送。',
        mdcxKeyLabel: 'API Key',
        mdcxKeyPlaceholder: '粘贴 MDCx API Key',
        mdcxKeySavedPlaceholder: '已保存 API Key；留空则保持不变',
        mdcxTest: '测试连接',
        mdcxTesting: '正在测试…',
        mdcxSaved: '已保存 MDCx 配置。',
        mdcxTestSuccess: '连接成功：MDCx API 可用（当前 WebSocket 连接数：{count}）。',
        prereqTitle: '前置条件',
        prereqBadge: '使用前请先准备',
        prereqHint: '以下软件均需自行安装、完成配置并保持运行，且 DSH 主机必须能访问对应地址；插件仅通过 API / WebSocket 调用，不包含这些服务端。',
        prereqJackettName: 'Jackett',
        prereqJackettRole: '索引器',
        prereqJackettText: '运行 Jackett，提供根地址与 API Key，并至少配置一个索引器。',
        prereqQbName: 'qBittorrent',
        prereqQbRole: '下载器',
        prereqQbText: '开启 Web UI，提供根地址、用户名与密码。',
        prereqEmbyName: 'Emby',
        prereqEmbyRole: '媒体服务器',
        prereqEmbyText: '提供根地址与 API Key。',
        prereqQnapName: 'QNAP File Station',
        prereqQnapRole: '文件管理',
        prereqQnapText: '启用 File Station 应用，提供 QTS 管理地址、用户名与密码。',
        prereqMdcxName: 'MDCx',
        prereqMdcxRole: '无头刮削服务端',
        prereqMdcxImageLead: '自部署无头 FastAPI 镜像容器（非旧版 GUI/noVNC）：',
        prereqMdcxImage: 'wysl12/mdcx-server:220250909-r3',
        prereqMdcxPort: '容器端口 8000（例如映射到宿主机 30892:8000）。',
        prereqMdcxRest: '提供根地址与 API Key，并已在 MDCx 内配置媒体目录、下载器、数据源与输出/整理规则；/media 需在允许访问的目录内。',
        backupTitle: '配置备份与恢复',
        backupHint: '导出全部连接配置与凭据；填写口令时使用 AES-256-GCM 加密导出，留空则为明文 JSON（请妥善保管）。导入加密备份时请先在下方填写对应口令。',
        backupPassphrasePlaceholder: '可选：加密 / 解密口令（至少 4 位，留空则导出明文）',
        backupExport: '导出配置',
        backupExporting: '正在导出…',
        backupImport: '导入配置',
        backupImporting: '正在导入…',
        backupExportSuccess: '已导出全部配置与凭据，请妥善保管备份文件。',
        backupExportEncryptedSuccess: '已使用口令加密导出全部配置与凭据（AES-256-GCM）。',
        backupExportFailed: '导出失败：后台返回的数据不完整。',
        backupReadFailed: '无法读取备份文件，请选择有效的 JSON 文件。',
        backupTooLarge: '备份文件过大（上限 512 KB）。',
        backupInvalidJson: '无法读取备份文件：不是有效的 JSON。',
        backupImportConfirm: '导入将覆盖当前全部配置与凭据，且不可撤销。确定继续吗？',
        backupImportCancelled: '已取消导入。',
        backupImportSuccess: '导入成功：全部配置与凭据已恢复。',
        backupImportFailed: '导入失败：后台返回的数据不完整。',
        healthTestAll: '全部测试',
        healthTesting: '正在检测…',
        healthSummary: '已配置 {configured} 项：正常 {healthy}，异常 {failed}',
        healthNoneConfigured: '暂无已配置的服务，请先展开下方卡片完成配置。',
        healthUnconfigured: '未配置',
      },
      en: {
        nav: 'Media shelf',
        summary: 'Indexer, downloader, media server, file manager and MDCx scraping settings',
        loading: 'Loading configuration…',
        loadFailed: 'Could not load configuration',
        retry: 'Retry',
        show: 'Show',
        hide: 'Hide',
        clearSavedKey: 'Clear the saved key',
        save: 'Save',
        saving: 'Saving…',
        saved: 'Saved',
        embyTitle: 'Media server',
        embyDesc: 'Prerequisite: Emby or Jellyfin (server URL and API key required) · Search the library, browse latest/resume, push playback & remote control, and refresh.',
        embyTypeLabel: 'Server type',
        embyTypeEmby: 'Emby',
        embyTypeJellyfin: 'Jellyfin',
        embyConfigured: 'Configured',
        embyUnconfigured: 'Not configured',
        embyUrlLabel: 'Server URL',
        embyUrlPlaceholder: 'http://192.168.1.10:8096',
        embyUrlHelp: 'Emby or Jellyfin root URL, without the /emby path suffix.',
        embyKeyLabel: 'API key',
        embyKeyPlaceholder: 'Paste the Emby / Jellyfin API key',
        embyKeySavedPlaceholder: 'Key saved; leave blank to keep it',
        embyTest: 'Test connection',
        embyTesting: 'Testing…',
        embySaved: 'Media server configuration saved.',
        embyTestSuccess: 'Connected: ',
        jackettTitle: 'Indexer',
        jackettDesc: 'Prerequisite: Jackett (API key and configured indexers required) · Search tracker indexers through Torznab and get titles, sizes, seeders, and sources.',
        jackettConfigured: 'Configured',
        jackettUnconfigured: 'Not configured',
        jackettUrlLabel: 'Server URL',
        jackettUrlPlaceholder: 'http://192.168.1.10:9117',
        jackettUrlHelp: 'Jackett root URL, without the /api path suffix.',
        jackettKeyLabel: 'API key',
        jackettKeyPlaceholder: 'Paste the Jackett API key',
        jackettKeySavedPlaceholder: 'Key saved; leave blank to keep it',
        jackettIndexerLabel: 'Default indexer',
        jackettAll: 'All indexers (all)',
        jackettAllCategories: 'All',
        jackettUngrouped: 'Ungrouped',
        jackettAllScope: 'Search across all configured indexers',
        jackettSelectedCount: '{count} of {total} selected',
        jackettSelectedLabel: 'Selected ({count}):',
        jackettRemoveSelected: 'Click to deselect',
        jackettTypePublic: 'Public',
        jackettTypePrivate: 'Private',
        jackettIndexersHint: 'Grouped automatically by Description and Torznab capabilities. Use the category tabs above to filter; an indexer appears under every category it belongs to. Click a card to select it — selection stays in sync across categories. Deselecting every concrete indexer returns to “All indexers (all)”. When an agent searches by content category, it only searches the matching indexers within your saved default selection.',
        indexerCat_anime: 'Anime',
        indexerCat_movies: 'Movies',
        indexerCat_tv: 'TV / Series',
        indexerCat_music: 'Music',
        indexerCat_books: 'Books / Comics',
        indexerCat_games: 'Games',
        indexerCat_software: 'Software / Apps',
        indexerCat_adult: 'Adult',
        indexerCat_other: 'Other',
        jackettTest: 'Test connection (validate API key)',
        jackettTesting: 'Validating API key…',
        jackettSaved: 'Jackett configuration saved.',
        jackettTestSuccess: 'API key accepted: loaded {count} configured indexers and grouped them by content.',
        jackettTestEmpty: 'API key accepted, but Jackett returned 0 configured indexers.',
        qbTitle: 'Downloader',
        qbDesc: 'Prerequisite: qBittorrent (Web UI enabled; username and password login) · Inspect download tasks, transfer status and the default save path, and manage downloads.',
        qbConfigured: 'Configured',
        qbUnconfigured: 'Not configured',
        qbUrlLabel: 'Web UI URL',
        qbUrlPlaceholder: 'http://192.168.1.10:8080',
        qbUrlHelp: 'qBittorrent Web UI root URL, without the /api path suffix.',
        qbUsernameLabel: 'Username',
        qbUsernamePlaceholder: 'Web UI username',
        qbPasswordLabel: 'Password',
        qbPasswordPlaceholder: 'Paste the qBittorrent password',
        qbPasswordSavedPlaceholder: 'Password saved; leave blank to keep it',
        qbClearPassword: 'Clear the saved password',
        qbTest: 'Test connection',
        qbTesting: 'Connecting…',
        qbSaved: 'qBittorrent configuration saved.',
        qbTestSuccess: 'Connected: ',
        qbPathLabel: 'Default save path',
        qbPathUnavailable: 'Click “Test connection” to read it',
        qnapTitle: 'File manager',
        qnapDesc: 'Prerequisite: QNAP File Station (QTS address, username and password required) · List/search files, create folders, rename, move, copy and delete.',
        qnapConfigured: 'Configured',
        qnapUnconfigured: 'Not configured',
        qnapUrlLabel: 'QTS address',
        qnapUrlPlaceholder: 'http://192.168.1.10:5000',
        qnapUrlHelp: 'QNAP QTS root URL. File Station API uses the same QTS port; HTTPS requires a trusted certificate.',
        qnapUsernameLabel: 'Username',
        qnapUsernamePlaceholder: 'QTS username',
        qnapPasswordLabel: 'Password',
        qnapPasswordPlaceholder: 'Paste the QTS password',
        qnapPasswordSavedPlaceholder: 'Password saved; leave blank to keep it',
        qnapClearPassword: 'Clear the saved password',
        qnapTest: 'Test connection',
        qnapTesting: 'Connecting…',
        qnapSaved: 'File manager configuration saved.',
        qnapTestSuccess: 'Connected: found {count} shared folders.',
        mdcxTitle: 'MDCx scraping',
        mdcxDesc: 'Prerequisite: MDCx headless server (FastAPI) · Browse /media, view redacted config and site URLs, trigger full or single-file scraping, and watch WebSocket logs/progress.',
        mdcxConfigured: 'Configured',
        mdcxUnconfigured: 'Not configured',
        mdcxUrlLabel: 'Server URL',
        mdcxUrlPlaceholder: 'http://192.168.1.10:30892',
        mdcxUrlHelp: 'Root URL of the MDCx headless FastAPI server (without /api/v1 or /docs suffix). The API key is sent only in request headers.',
        mdcxKeyLabel: 'API Key',
        mdcxKeyPlaceholder: 'Paste the MDCx API key',
        mdcxKeySavedPlaceholder: 'API key saved; leave blank to keep it',
        mdcxTest: 'Test connection',
        mdcxTesting: 'Testing…',
        mdcxSaved: 'MDCx configuration saved.',
        mdcxTestSuccess: 'Connected: MDCx API is reachable (active WebSocket connections: {count}).',
        prereqTitle: 'Prerequisites',
        prereqBadge: 'Prepare before use',
        prereqHint: 'Each service must be installed, configured and kept running separately, and reachable from the DSH host. The plugin only calls them through APIs / WebSocket and does not include any server.',
        prereqJackettName: 'Jackett',
        prereqJackettRole: 'Indexer',
        prereqJackettText: 'Run Jackett, provide its root URL and API key, and configure at least one indexer.',
        prereqQbName: 'qBittorrent',
        prereqQbRole: 'Downloader',
        prereqQbText: 'Enable the Web UI and provide its root URL, username and password.',
        prereqEmbyName: 'Emby',
        prereqEmbyRole: 'Media server',
        prereqEmbyText: 'Provide its root URL and API key.',
        prereqQnapName: 'QNAP File Station',
        prereqQnapRole: 'File manager',
        prereqQnapText: 'Enable the File Station app and provide the QTS management URL, username and password.',
        prereqMdcxName: 'MDCx',
        prereqMdcxRole: 'Headless scraping server',
        prereqMdcxImageLead: 'Self-host this headless FastAPI container image (not the legacy GUI/noVNC):',
        prereqMdcxImage: 'wysl12/mdcx-server:220250909-r3',
        prereqMdcxPort: 'Container port 8000 (for example mapped as host 30892:8000).',
        prereqMdcxRest: 'Provide its root URL and API key, and configure the media directory, downloader, data sources and output/organization rules inside MDCx; /media must be inside its allowed directories.',
        backupTitle: 'Configuration backup and restore',
        backupHint: 'Export all connection settings and credentials. Enter an optional passphrase to encrypt with AES-256-GCM, or leave blank for plaintext JSON. Enter the passphrase before importing an encrypted backup.',
        backupPassphrasePlaceholder: 'Optional passphrase (4+ chars; leave blank for plaintext)',
        backupExport: 'Export configuration',
        backupExporting: 'Exporting…',
        backupImport: 'Import configuration',
        backupImporting: 'Importing…',
        backupExportSuccess: 'All settings and credentials were exported. Keep the backup file safe.',
        backupExportEncryptedSuccess: 'All settings and credentials were exported with AES-256-GCM encryption.',
        backupExportFailed: 'Export failed: the backend returned incomplete data.',
        backupReadFailed: 'Could not read the backup file. Choose a valid JSON file.',
        backupTooLarge: 'The backup file is too large (512 KB maximum).',
        backupInvalidJson: 'Could not read the backup file: invalid JSON.',
        backupImportConfirm: 'Importing replaces all current settings and credentials and cannot be undone. Continue?',
        backupImportCancelled: 'Import cancelled.',
        backupImportSuccess: 'Import complete: all settings and credentials were restored.',
        backupImportFailed: 'Import failed: the backend returned incomplete data.',
        healthTestAll: 'Test all',
        healthTesting: 'Checking…',
        healthSummary: '{configured} configured: {healthy} healthy, {failed} failed',
        healthNoneConfigured: 'No services are configured yet. Expand a card below to configure one.',
        healthUnconfigured: 'Not configured',
      },
    };

    const CSS = [
      '.dms-root{box-sizing:border-box;width:100%;max-width:860px;margin:0 auto;padding:4px 0 28px;display:flex;flex-direction:column;gap:16px;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:13px;line-height:1.5;text-align:left}',
      // Center the preview image in the native plugin detail document. DSH wraps
      // markdown images in an inline-block <button> inside a <p>, so centering the
      // <img> alone is not enough: center the paragraph holding our image too.
      // The bundle query parameter is URL-encoded after the scope rename
      // (%40wysl%2Fdsh-media-shelf), so match on the stable name + preview path.
      'img[src*="dsh-media-shelf" i][src*="path=preview.svg" i]{display:block;margin-left:auto;margin-right:auto}',
      'p:has(> button > img[src*="dsh-media-shelf" i][src*="path=preview.svg" i]){text-align:center}',
      'p:has(> button > img[src*="dsh-media-shelf" i][src*="path=preview.svg" i])>button{display:block;margin-left:auto;margin-right:auto}',
      '.dms-root *{box-sizing:border-box}',
      '.dms-version{flex:none;align-self:flex-start;margin-top:2px;padding:2px 8px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:1.6}',
      '.dms-card{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:14px;padding:18px 20px 20px}',
      '.dms-cardHead{display:flex;align-items:flex-start;gap:12px}',
      '.dms-cardToggle{width:100%;padding:0;border:0;border-radius:10px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;outline:none;user-select:none}',
      '.dms-cardToggle:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:4px}',
      '.dms-cardToggle:hover .dms-cardChevron{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
      '.dms-cardChevron{flex:none;display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;margin-top:5px;border-radius:7px;color:var(--dsw-alias-label-secondary);transition:transform .16s ease,color .15s ease,background .15s ease}',
      '.dms-card--open .dms-cardChevron{transform:rotate(180deg)}',
      '.dms-cardPanel{margin-top:16px}',
      '.dms-serviceIcon{width:38px;height:38px;border-radius:10px;display:flex;align-items:center;justify-content:center;flex:none}',
      '.dms-serviceIcon--emby{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 14%,transparent)}',
      '.dms-serviceIcon--jackett{color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 16%,transparent)}',
      '.dms-serviceIcon--qbittorrent{color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent)}',
      '.dms-serviceIcon--qnap{color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--dsw-alias-label-primary) 9%,transparent)}',
      '.dms-serviceIcon--mdcx{color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 15%,transparent)}',
      '.dms-cardHeadText{flex:1;min-width:0}',
      '.dms-cardTitleRow{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.dms-cardTitle{margin:0;font-size:15px;font-weight:600;line-height:1.45}',
      '.dms-cardDesc{margin:3px 0 0;color:var(--dsw-alias-label-secondary);font-size:12.5px;line-height:1.55}',
      '.dms-status{margin-left:auto;display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:2px 10px;font-size:12px;font-weight:500;white-space:nowrap;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2)}',
      '.dms-status--on{color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 11%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 30%,transparent)}',
      '.dms-status--on .dms-dot{background:var(--dsw-alias-state-success-primary)}',
      '.dms-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-idle-primary);flex:none}',
      '.dms-fields{display:flex;flex-direction:column;gap:13px}',
      '.dms-field{display:flex;flex-direction:column;gap:5px}',
      '.dms-label{font-size:12.5px;font-weight:500;color:var(--dsw-alias-label-primary);display:block}',
      '.dms-inputWrap{position:relative;display:flex;align-items:center}',
      '.dms-input,.dms-select{width:100%;height:36px;padding:0 11px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:1.4;outline:none;transition:border-color .15s ease,box-shadow .15s ease}',
      '.dms-input::placeholder{color:var(--dsw-alias-label-secondary);opacity:.78}',
      '.dms-input:hover:not(:disabled),.dms-select:hover:not(:disabled){border-color:var(--dsw-alias-border-l1)}',
      '.dms-input:focus,.dms-select:focus{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,transparent)}',
      '.dms-input:disabled,.dms-select:disabled{opacity:.6;cursor:not-allowed}',
      '.dms-input--secret{padding-right:82px}',
      '.dms-eye{position:absolute;right:4px;top:50%;transform:translateY(-50%);height:28px;padding:0 7px;display:inline-flex;align-items:center;gap:4px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer}',
      '.dms-eye:hover:not(:disabled){color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}',
      '.dms-eye:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dms-eye:disabled{opacity:.5;cursor:not-allowed}',
      '.dms-help{font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.5}',
      '.dms-pathBox{display:flex;align-items:flex-start;gap:10px;padding:9px 11px;border-radius:9px;border:1px dashed var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);font-size:12.5px;line-height:1.55}',
      '.dms-pathLabel{color:var(--dsw-alias-label-secondary);white-space:nowrap;flex:none}',
      '.dms-pathValue{font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;text-align:left;font-size:12.5px;line-height:1.55}',
      '.dms-pathHint{color:var(--dsw-alias-label-secondary)}',
      '.dms-indexerBox{display:flex;flex-wrap:wrap;gap:7px;padding:11px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);min-height:48px}',
      '.dms-scopeRow{display:flex;align-items:center;flex-wrap:wrap;gap:7px;margin-bottom:8px}',
      '.dms-scopeBtn{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 11px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;font-weight:500;line-height:1;cursor:pointer;transition:background .15s ease,border-color .15s ease,opacity .15s ease}',
      '.dms-scopeBtn:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-label-primary) 8%,var(--dsw-alias-bg-layer-2))}',
      '.dms-scopeBtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.dms-scopeBtn:disabled{opacity:.55;cursor:not-allowed}',
      '.dms-scopeBtn--on{font-weight:600;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 45%,transparent)}',
      '.dms-scopeInfo{margin-left:auto;font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.45}',
      '.dms-selectedRow{display:flex;align-items:center;flex-wrap:wrap;gap:5px;margin:0 0 9px}',
      '.dms-selectedLabel{font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.45}',
      '.dms-selectedChip{display:inline-flex;align-items:center;gap:4px;height:23px;padding:0 6px 0 8px;border-radius:999px;border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 32%,transparent);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 11%,transparent);color:var(--dsw-alias-label-primary);font:inherit;font-size:11.5px;font-weight:500;line-height:1;cursor:pointer}',
      '.dms-selectedChip:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,transparent)}',
      '.dms-selectedChip:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.dms-selectedChip:disabled{opacity:.55;cursor:not-allowed}',
      '.dms-selectedX{font-size:13px;line-height:1;opacity:.72}',
      '.dms-catTabs{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}',
      '.dms-catTab{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 10px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;transition:background .15s ease,border-color .15s ease,color .15s ease}',
      '.dms-catTab:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-label-primary) 7%,transparent);color:var(--dsw-alias-label-primary)}',
      '.dms-catTab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.dms-catTab:disabled{opacity:.55;cursor:not-allowed}',
      '.dms-catTab--on{color:var(--dsw-alias-label-primary);font-weight:600;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 45%,transparent)}',
      '.dms-catTab--on:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,transparent);color:var(--dsw-alias-label-primary)}',
      '.dms-catTabCount{font-size:10.5px;font-weight:500;opacity:.72}',
      '.dms-indexerCards{display:flex;flex-direction:column;gap:6px}',
      '.dms-indexerCard{display:flex;align-items:flex-start;gap:9px;width:100%;padding:10px 11px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer;transition:background .15s ease,border-color .15s ease}',
      '.dms-indexerCard:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-label-primary) 4%,var(--dsw-alias-bg-base));border-color:var(--dsw-alias-border-l1)}',
      '.dms-indexerCard:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.dms-indexerCard:disabled{opacity:.55;cursor:not-allowed}',
      '.dms-indexerCard--on{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 7%,var(--dsw-alias-bg-base));border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 42%,transparent)}',
      '.dms-indexerCard--on:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,var(--dsw-alias-bg-base))}',
      '.dms-cardCheck{flex:none;display:inline-flex;align-items:center;justify-content:center;width:17px;height:17px;margin-top:1px;border-radius:5px;border:1.5px solid var(--dsw-alias-border-l1);background:transparent;color:transparent;transition:background .15s ease,border-color .15s ease}',
      '.dms-indexerCard--on .dms-cardCheck{color:var(--dsw-alias-bg-base);background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}',
      '.dms-cardBody{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}',
      '.dms-cardTop{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0}',
      '.dms-cardName{font-size:13px;font-weight:600;line-height:1.4;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}',
      '.dms-cardId{font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
      '.dms-metaBadge{display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:5px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:10.5px;font-weight:500;line-height:1;white-space:nowrap}',
      '.dms-cardDesc{font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary);text-align:left;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}',
      '.dms-cardTags{display:flex;flex-wrap:wrap;gap:4px;margin-top:1px}',
      '.dms-cardTag{display:inline-flex;align-items:center;height:19px;padding:0 6px;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent);color:var(--dsw-alias-label-secondary);font-size:10.5px;line-height:1;white-space:nowrap}',
      '.dms-chip{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 10px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;transition:background .15s ease,border-color .15s ease,opacity .15s ease}',
      '.dms-chip:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-label-primary) 8%,var(--dsw-alias-bg-layer-2))}',
      '.dms-chip:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.dms-chip:disabled{opacity:.55;cursor:not-allowed}',
      '.dms-chip--on{font-weight:600;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 15%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 45%,transparent)}',
      '.dms-chip--on:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-brand-primary) 19%,transparent)}',
      '.dms-optionRow{display:flex;align-items:center;flex-wrap:wrap;gap:10px;margin-top:-2px}',
      '.dms-check{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-secondary);cursor:pointer;user-select:none}',
      '.dms-check input{width:13px;height:13px;margin:0;accent-color:var(--dsw-alias-brand-primary)}',
      '.dms-check--disabled{opacity:.55;cursor:not-allowed}',
      '.dms-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:16px}',
      '.dms-btn{height:34px;padding:0 14px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;font-weight:500;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;transition:background .15s ease,border-color .15s ease,opacity .15s ease}',
      '.dms-btn:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-label-primary) 8%,var(--dsw-alias-bg-layer-2))}',
      '.dms-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.dms-btn:disabled{opacity:.55;cursor:not-allowed}',
      '.dms-btn--primary{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);border-color:var(--dsw-alias-brand-primary)}',
      '.dms-btn--primary:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-brand-primary) 86%,var(--dsw-alias-label-secondary));border-color:transparent}',
      '.dms-prereq{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:14px;padding:15px 18px 16px}',
      '.dms-prereqHead{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.dms-prereqIcon{flex:none;display:inline-flex;color:var(--dsw-alias-label-secondary)}',
      '.dms-prereqTitle{margin:0;font-size:14px;font-weight:600;line-height:1.45}',
      '.dms-prereqBadge{display:inline-flex;align-items:center;padding:1px 8px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);font-size:11px;line-height:1.6}',
      '.dms-prereqHint{margin:6px 0 0;font-size:12.5px;line-height:1.65;color:var(--dsw-alias-label-secondary)}',
      '.dms-prereqList{display:flex;flex-direction:column;gap:7px;margin-top:12px}',
      '.dms-prereqItem{display:grid;grid-template-columns:150px minmax(0,1fr);gap:12px;align-items:start;padding:8px 11px;border-radius:10px;background:var(--dsw-alias-bg-layer-2);font-size:12.5px;line-height:1.65}',
      '.dms-prereqName{display:flex;flex-direction:column;gap:1px;min-width:0;font-weight:600;line-height:1.45}',
      '.dms-prereqRole{font-size:11px;font-weight:400;color:var(--dsw-alias-label-secondary)}',
      '.dms-prereqText{min-width:0;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}',
      '.dms-code{font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;font-size:11.5px;padding:1px 5px;margin:0 2px;border-radius:5px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}',
      '.dms-prereqLine{display:block}',
      '.dms-backupBar{display:flex;flex-direction:column;gap:10px;padding:12px 14px;border-radius:12px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}',
      '.dms-backupRow{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}',
      '.dms-backupText{flex:1 1 260px;min-width:0}',
      '.dms-backupTitle{font-size:13px;font-weight:600;line-height:1.45}',
      '.dms-backupHint{margin-top:2px;font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-secondary)}',
      '.dms-backupActions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.dms-backupPassRow{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.dms-backupPassRow .dms-input{flex:1 1 240px;height:32px;font-size:12.5px}',
      '.dms-healthStrip{display:flex;flex-wrap:wrap;gap:6px;padding-top:4px;border-top:1px solid var(--dsw-alias-border-l2)}',
      '.dms-healthPill{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:999px;font-size:11.5px;line-height:1.4;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}',
      '.dms-healthPill--ok{color:var(--dsw-alias-label-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 11%,transparent)}',
      '.dms-healthPill--err{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 9%,transparent)}',
      '.dms-backupFeedback{margin-top:-6px}',
      '.dms-spinner{width:12px;height:12px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;display:inline-block;flex:none;animation:dms-spin .7s linear infinite}',
      '@keyframes dms-spin{to{transform:rotate(360deg)}}',
      '.dms-feedback{display:flex;align-items:flex-start;gap:7px;margin-top:12px;padding:8px 10px;border-radius:9px;font-size:12.5px;line-height:1.55;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}',
      '.dms-feedbackIcon{flex:none;display:inline-flex;margin-top:2px;color:var(--dsw-alias-label-secondary)}',
      '.dms-feedback--success{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 11%,transparent)}',
      '.dms-feedback--success .dms-feedbackIcon{color:var(--dsw-alias-state-success-primary)}',
      '.dms-feedback--error{color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 9%,transparent)}',
      '.dms-feedback--error .dms-feedbackIcon{color:var(--dsw-alias-state-error-primary)}',
      '.dms-loading{display:flex;align-items:center;justify-content:center;gap:9px;min-height:180px;color:var(--dsw-alias-label-secondary);font-size:13px}',
      '.dms-errorBox{display:flex;flex-direction:column;align-items:flex-start;gap:10px;padding:16px;border-radius:12px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 30%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);color:var(--dsw-alias-label-primary);font-size:13px}',
      '.dms-errorTitle{display:flex;align-items:center;gap:8px;font-weight:600;color:var(--dsw-alias-state-error-primary)}',
      '.dms-errorMsg{color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
      '@media (max-width:560px){.dms-card{padding:16px}.dms-version{display:none}.dms-status{margin-left:0}.dms-btn{flex:1 1 auto}}',
      '@media (max-width:560px){.dms-prereq{padding:13px 14px}.dms-prereqItem{grid-template-columns:1fr;gap:3px}}',
      '@media (prefers-reduced-motion:reduce){.dms-spinner{animation:none}.dms-btn,.dms-input,.dms-select,.dms-chip,.dms-cardChevron{transition:none}}',
    ].join('\n');

    function svg(props, children) {
      return h('svg', Object.assign({ xmlns: 'http://www.w3.org/2000/svg', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: false }, props), children);
    }

    function ShelfGlyph({ size = 26 }) {
      return h('svg', { xmlns: 'http://www.w3.org/2000/svg', width: size, height: size, viewBox: '0 0 36 36', 'aria-hidden': true, focusable: false },
        h('rect', { x: 6, y: 5.5, width: 24, height: 25, rx: 5.5, fill: 'currentColor', opacity: 0.12 }),
        h('rect', { x: 6, y: 5.5, width: 24, height: 25, rx: 5.5, fill: 'none', stroke: 'currentColor', strokeWidth: 1.9 }),
        h('path', { d: 'M9 17.6h18', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round' }),
        h('path', { d: 'M15.2 10.5l5.3 2.9-5.3 2.9z', fill: 'currentColor', stroke: 'none' }),
        h('rect', { x: 11, y: 20.8, width: 3.2, height: 6.2, rx: 1.1, fill: 'currentColor', opacity: 0.88 }),
        h('rect', { x: 16.4, y: 20.8, width: 3.2, height: 6.2, rx: 1.1, fill: 'currentColor', opacity: 0.55 }),
        h('rect', { x: 21.8, y: 20.8, width: 3.2, height: 6.2, rx: 1.1, fill: 'currentColor', opacity: 0.88 })
      );
    }

    function EmbyIcon({ size = 20 }) {
      return svg({ width: size, height: size, viewBox: '0 0 24 24' },
        h('rect', { x: 3, y: 4, width: 18, height: 13.5, rx: 2.5 }),
        h('path', { d: 'M10 8.1l4.6 2.65L10 13.4z', fill: 'currentColor', stroke: 'none' }),
        h('path', { d: 'M8 21h8' })
      );
    }

    function SearchIcon({ size = 20 }) {
      return svg({ width: size, height: size, viewBox: '0 0 24 24' },
        h('circle', { cx: 10.8, cy: 10.8, r: 6.3 }),
        h('path', { d: 'M15.6 15.6L20.5 20.5' }),
        h('path', { d: 'M8.1 10.8h5.4M10.8 8.1v5.4' })
      );
    }

    function QbittorrentIcon({ size = 20 }) {
      return svg({ width: size, height: size, viewBox: '0 0 24 24' },
        h('path', { d: 'M12 3.5v11.2' }),
        h('path', { d: 'M7.6 10.6L12 15l4.4-4.4' }),
        h('path', { d: 'M4 19.5h16' })
      );
    }

    function FolderIcon({ size = 20 }) {
      return svg({ width: size, height: size, viewBox: '0 0 24 24' },
        h('path', { d: 'M3.5 7.2a2 2 0 012-2h4l1.8 2h7.2a2 2 0 012 2v8.6a2 2 0 01-2 2h-13a2 2 0 01-2-2z' }),
        h('path', { d: 'M8 12h8M8 15.3h5.5' })
      );
    }

    function MdcxIcon({ size = 20 }) {
      return svg({ width: size, height: size, viewBox: '0 0 24 24' },
        h('rect', { x: 3.2, y: 5, width: 17.6, height: 14, rx: 2.2 }),
        h('path', { d: 'M3.5 9h17M7.6 5l2 4M12 5l2 4M16.4 5l2 4' }),
        h('path', { d: 'M10.4 11.4l4.1 2.5-4.1 2.5z', fill: 'currentColor', stroke: 'none' })
      );
    }

    function ChevronDownIcon({ size = 18 }) {
      return svg({ width: size, height: size, viewBox: '0 0 24 24', strokeWidth: 2 },
        h('path', { d: 'M6 9.2l6 6 6-6' })
      );
    }

    function CheckCircleIcon({ size = 15 }) {
      return svg({ width: size, height: size, viewBox: '0 0 24 24', strokeWidth: 2 },
        h('circle', { cx: 12, cy: 12, r: 9 }),
        h('path', { d: 'M8 12.2l2.7 2.7 5.3-5.6' })
      );
    }

    function CheckIcon({ size = 12 }) {
      return svg({ width: size, height: size, viewBox: '0 0 24 24', strokeWidth: 3 },
        h('path', { d: 'M5 12.5l4.3 4.3L19 7' })
      );
    }

    function AlertIcon({ size = 15 }) {
      return svg({ width: size, height: size, viewBox: '0 0 24 24', strokeWidth: 2 },
        h('circle', { cx: 12, cy: 12, r: 9 }),
        h('path', { d: 'M12 7.6v5.3' }),
        h('circle', { cx: 12, cy: 16.4, r: 0.8, fill: 'currentColor', stroke: 'none' })
      );
    }

    function InfoIcon({ size = 15 }) {
      return svg({ width: size, height: size, viewBox: '0 0 24 24', strokeWidth: 2 },
        h('circle', { cx: 12, cy: 12, r: 9 }),
        h('path', { d: 'M12 11v5.2' }),
        h('circle', { cx: 12, cy: 7.8, r: 0.8, fill: 'currentColor', stroke: 'none' })
      );
    }

    function ExportIcon({ size = 15 }) {
      return svg({ width: size, height: size, viewBox: '0 0 24 24' },
        h('path', { d: 'M12 15V3m0 0L8 7m4-4 4 4M5 21h14' })
      );
    }

    function ImportIcon({ size = 15 }) {
      return svg({ width: size, height: size, viewBox: '0 0 24 24' },
        h('path', { d: 'M12 3v12m0 0-4-4m4 4 4-4M5 21h14' })
      );
    }

    function EyeIcon({ size = 15 }) {
      return svg({ width: size, height: size, viewBox: '0 0 24 24' },
        h('path', { d: 'M2.5 12s3.4-6 9.5-6 9.5 6 9.5 6-3.4 6-9.5 6-9.5-6-9.5-6z' }),
        h('circle', { cx: 12, cy: 12, r: 2.6 })
      );
    }

    function EyeOffIcon({ size = 15 }) {
      return svg({ width: size, height: size, viewBox: '0 0 24 24' },
        h('path', { d: 'M3.5 3.5l17 17' }),
        h('path', { d: 'M10.4 6.2A10.4 10.4 0 0112 6c6.1 0 9.5 6 9.5 6a16.2 16.2 0 01-3.3 4M6.2 7.9A16.7 16.7 0 002.5 12s3.4 6 9.5 6c1.1 0 2.1-.2 3-.5' }),
        h('path', { d: 'M9.9 9.9a3 3 0 004.2 4.2' })
      );
    }

    function Spinner() {
      return h('span', { className: 'dms-spinner', 'aria-hidden': true });
    }

    async function apiRequest(path, options = {}) {
      const base = typeof document !== 'undefined' && document.baseURI ? document.baseURI : 'http://127.0.0.1/';
      const root = base.endsWith('/') ? base : base + '/';
      const url = new URL(API_BASE + path, root).toString();
      const headers = { accept: 'application/json' };
      if (options.body !== undefined) headers['content-type'] = 'application/json';
      let response;
      try {
        response = await fetch(url, {
          method: options.method || 'GET',
          credentials: 'same-origin',
          headers,
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
        });
      } catch (error) {
        throw new Error('无法连接 DSH 后台服务，请确认 DSH 正在运行。');
      }
      let data = null;
      const text = await response.text();
      try { data = text ? JSON.parse(text) : null; } catch { data = null; }
      if (!response.ok || (data && data.ok === false)) {
        throw new Error((data && data.error) || `请求失败（HTTP ${response.status}）`);
      }
      if (!data) throw new Error('DSH 后台返回了空响应');
      return data;
    }

    function Feedback({ feedback }) {
      if (!feedback) return null;
      const kind = feedback.kind === 'error' ? 'error' : feedback.kind === 'success' ? 'success' : 'info';
      const icon = kind === 'error' ? h(AlertIcon, { size: 15 }) : kind === 'success' ? h(CheckCircleIcon, { size: 15 }) : h(InfoIcon, { size: 15 });
      return h('div', { className: `dms-feedback dms-feedback--${kind}`, role: kind === 'error' ? 'alert' : 'status' },
        h('span', { className: 'dms-feedbackIcon' }, icon),
        h('span', null, feedback.text)
      );
    }

    function SecretField({ id, label, value, onChange, placeholder, disabled, t }) {
      const [visible, setVisible] = useState(false);
      const toggleLabel = visible ? t('hide') : t('show');
      return h('div', { className: 'dms-field' },
        h('label', { className: 'dms-label', htmlFor: id }, label),
        h('div', { className: 'dms-inputWrap' },
          h('input', {
            id,
            className: 'dms-input dms-input--secret',
            type: visible ? 'text' : 'password',
            value,
            onChange: (event) => onChange(event.target.value),
            placeholder,
            disabled,
            autoComplete: 'off',
            spellCheck: false,
            autoCapitalize: 'off',
            autoCorrect: 'off',
          }),
          h('button', {
            type: 'button',
            className: 'dms-eye',
            onClick: () => setVisible((current) => !current),
            disabled,
            'aria-label': toggleLabel,
            'aria-pressed': visible,
            title: toggleLabel,
          }, visible ? h(EyeOffIcon, { size: 15 }) : h(EyeIcon, { size: 15 }), h('span', null, toggleLabel))
        )
      );
    }

    function StatusBadge({ on, onLabel, offLabel }) {
      return h('span', { className: `dms-status${on ? ' dms-status--on' : ''}` },
        h('span', { className: 'dms-dot' }),
        on ? onLabel : offLabel
      );
    }

    function ClearKeyOption({ hasKey, clearKey, setClearKey, keyDraft, disabled, t, label, preserveWhitespace = false }) {
      if (!hasKey) return null;
      const hasDraft = preserveWhitespace ? keyDraft !== '' : keyDraft.trim() !== '';
      const blocked = disabled || hasDraft;
      return h('div', { className: 'dms-optionRow' },
        h('label', { className: `dms-check${blocked ? ' dms-check--disabled' : ''}` },
          h('input', {
            type: 'checkbox',
            checked: clearKey && !blocked,
            onChange: (event) => setClearKey(event.target.checked),
            disabled: blocked,
          }),
          label || t('clearSavedKey')
        )
      );
    }

    function ServiceCard({ id, iconClass, icon, title, desc, badge, children }) {
      const [open, setOpen] = useState(false);
      const panelId = id + '-panel';
      const toggle = () => setOpen((current) => !current);
      return h('section', { className: `dms-card${open ? ' dms-card--open' : ''}`, 'aria-labelledby': id + '-title' },
        h('div', {
          className: 'dms-cardHead dms-cardToggle',
          role: 'button',
          tabIndex: 0,
          'aria-expanded': open,
          'aria-controls': panelId,
          onClick: toggle,
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              toggle();
            }
          },
        },
          h('div', { className: `dms-serviceIcon ${iconClass}` }, icon),
          h('div', { className: 'dms-cardHeadText' },
            h('div', { className: 'dms-cardTitleRow' },
              h('h2', { id: id + '-title', className: 'dms-cardTitle' }, title),
              badge
            ),
            h('p', { className: 'dms-cardDesc' }, desc)
          ),
          h('span', { className: 'dms-cardChevron', 'aria-hidden': true }, h(ChevronDownIcon, { size: 18 }))
        ),
        open ? h('div', { id: panelId, className: 'dms-cardPanel' }, children) : null
      );
    }

    function EmbyCard({ status, t, onStatus }) {
      const emby = status.emby || {};
      const [url, setUrl] = useState(emby.url || '');
      const [serverType, setServerType] = useState(emby.serverType === 'jellyfin' ? 'jellyfin' : 'emby');
      const [apiKey, setApiKey] = useState('');
      const [clearKey, setClearKey] = useState(false);
      const [pending, setPending] = useState(null);
      const [feedback, setFeedback] = useState(null);
      const disabled = pending !== null;

      async function handleTest() {
        if (disabled) return;
        setPending('test');
        setFeedback(null);
        try {
          const result = await apiRequest('/emby/test', { method: 'POST', body: { url, serverType, apiKey } });
          const info = result.info || {};
          let text = t('embyTestSuccess') + (info.name || (serverType === 'jellyfin' ? 'Jellyfin' : 'Emby'));
          if (info.version) text += ' · v' + info.version;
          setFeedback({ kind: 'success', text });
        } catch (error) {
          setFeedback({ kind: 'error', text: error.message });
        } finally {
          setPending(null);
        }
      }

      async function handleSave() {
        if (disabled) return;
        setPending('save');
        setFeedback(null);
        try {
          const next = await apiRequest('/emby/save', { method: 'POST', body: { url, serverType, apiKey, clearKey } });
          onStatus(next);
          setUrl(next.emby?.url || '');
          setServerType(next.emby?.serverType === 'jellyfin' ? 'jellyfin' : 'emby');
          setApiKey('');
          setClearKey(false);
          setFeedback({ kind: 'success', text: t('embySaved') });
        } catch (error) {
          setFeedback({ kind: 'error', text: error.message });
        } finally {
          setPending(null);
        }
      }

      return h(ServiceCard, {
        id: 'dms-emby',
        iconClass: 'dms-serviceIcon--emby',
        icon: h(EmbyIcon, { size: 20 }),
        title: t('embyTitle'),
        desc: t('embyDesc'),
        badge: h(StatusBadge, { on: emby.configured === true, onLabel: t('embyConfigured'), offLabel: t('embyUnconfigured') }),
      },
        h(React.Fragment, null,
        h('div', { className: 'dms-fields' },
          h('div', { className: 'dms-field' },
            h('label', { className: 'dms-label', htmlFor: 'dms-emby-type' }, t('embyTypeLabel')),
            h('select', {
              id: 'dms-emby-type',
              className: 'dms-select',
              value: serverType,
              onChange: (event) => setServerType(event.target.value === 'jellyfin' ? 'jellyfin' : 'emby'),
              disabled,
            },
              h('option', { value: 'emby' }, t('embyTypeEmby')),
              h('option', { value: 'jellyfin' }, t('embyTypeJellyfin'))
            )
          ),
          h('div', { className: 'dms-field' },
            h('label', { className: 'dms-label', htmlFor: 'dms-emby-url' }, t('embyUrlLabel')),
            h('input', {
              id: 'dms-emby-url',
              className: 'dms-input',
              type: 'url',
              value: url,
              onChange: (event) => setUrl(event.target.value),
              placeholder: t('embyUrlPlaceholder'),
              disabled,
              spellCheck: false,
              autoCapitalize: 'off',
              autoCorrect: 'off',
              inputMode: 'url',
            }),
            h('div', { className: 'dms-help' }, t('embyUrlHelp'))
          ),
          h(SecretField, {
            id: 'dms-emby-key',
            label: t('embyKeyLabel'),
            value: apiKey,
            onChange: (value) => { setApiKey(value); if (value.trim() !== '') setClearKey(false); },
            placeholder: emby.hasKey ? t('embyKeySavedPlaceholder') : t('embyKeyPlaceholder'),
            disabled,
            t,
          }),
          h(ClearKeyOption, { hasKey: emby.hasKey === true, clearKey, setClearKey, keyDraft: apiKey, disabled, t })
        ),
        h('div', { className: 'dms-actions' },
          h('button', { type: 'button', className: 'dms-btn dms-btn--primary', onClick: handleSave, disabled },
            pending === 'save' ? h(Spinner) : null,
            pending === 'save' ? t('saving') : t('save')
          ),
          h('button', { type: 'button', className: 'dms-btn', onClick: handleTest, disabled },
            pending === 'test' ? h(Spinner) : null,
            pending === 'test' ? t('embyTesting') : t('embyTest')
          )
        ),
        h(Feedback, { feedback })
        )
      );
    }

    function JackettCard({ status, t, onStatus }) {
      const jackett = status.jackett || {};
      const [url, setUrl] = useState(jackett.url || '');
      const [apiKey, setApiKey] = useState('');
      const [clearKey, setClearKey] = useState(false);
      const [selectedIndexers, setSelectedIndexers] = useState(() =>
        normalizeSelection(jackett.selectedIndexers ?? (jackett.indexer ? [jackett.indexer] : ['all']))
      );
      const [availableIndexers, setAvailableIndexers] = useState(
        Array.isArray(jackett.indexers) ? jackett.indexers.filter((id) => typeof id === 'string' && id.trim() !== '' && id !== 'all') : []
      );
      const [indexerMeta, setIndexerMeta] = useState(() =>
        Array.isArray(jackett.indexerMeta) ? jackett.indexerMeta.filter((item) => item && typeof item.id === 'string') : []
      );
      const [indexerGroups, setIndexerGroups] = useState(() =>
        Array.isArray(jackett.indexerGroups) ? jackett.indexerGroups : []
      );
      const [activeCategory, setActiveCategory] = useState('all');
      const [pending, setPending] = useState(null);
      const [feedback, setFeedback] = useState(null);
      const disabled = pending !== null;
      const indexerOptions = [];
      for (const id of [...availableIndexers, ...selectedIndexers]) {
        if (id && id !== 'all' && !indexerOptions.includes(id)) indexerOptions.push(id);
      }
      const metaById = new Map();
      for (const item of indexerMeta) {
        if (item && typeof item.id === 'string' && !metaById.has(item.id)) metaById.set(item.id, item);
      }
      function categoryLabel(id, fallback) {
        const key = `indexerCat_${id}`;
        const translated = t(key);
        return translated && translated !== key ? translated : (fallback || id);
      }
      const optionSet = new Set(indexerOptions);
      const groupedIds = new Set();
      const visibleGroups = [];
      for (const group of indexerGroups) {
        if (!group || typeof group.id !== 'string' || !Array.isArray(group.indexers)) continue;
        const ids = [];
        for (const id of group.indexers) {
          if (typeof id === 'string' && optionSet.has(id) && !ids.includes(id)) ids.push(id);
        }
        if (ids.length === 0) continue;
        for (const id of ids) groupedIds.add(id);
        visibleGroups.push({ id: group.id, label: categoryLabel(group.id, group.label), ids });
      }
      const ungroupedIds = indexerOptions.filter((id) => !groupedIds.has(id));
      const filterTabs = visibleGroups.length > 0
        ? [
            { id: 'all', label: t('jackettAllCategories'), ids: indexerOptions },
            ...visibleGroups,
            ...(ungroupedIds.length > 0 ? [{ id: '__ungrouped', label: t('jackettUngrouped'), ids: ungroupedIds }] : []),
          ]
        : [];
      const currentTab = filterTabs.find((tab) => tab.id === activeCategory) || filterTabs[0] || null;
      const visibleIds = currentTab ? currentTab.ids : indexerOptions;
      const concreteSelected = selectedIndexers.filter((id) => id !== 'all');
      const allSelected = selectedIndexers.includes('all');

      function chooseAllIndexers() {
        if (disabled) return;
        setSelectedIndexers(['all']);
      }

      function toggleIndexer(id) {
        if (disabled) return;
        setSelectedIndexers((current) => {
          if (current.includes('all')) return [id];
          if (current.includes(id)) {
            const rest = current.filter((item) => item !== id);
            return rest.length > 0 ? rest : ['all'];
          }
          return [...current, id];
        });
      }

      function renderIndexerChip(id, key) {
        const checked = !allSelected && selectedIndexers.includes(id);
        const meta = metaById.get(id);
        const details = meta
          ? [meta.title && meta.title !== id ? meta.title : '', meta.description].filter(Boolean).join(' — ')
          : '';
        return h('button', {
          key,
          type: 'button',
          role: 'checkbox',
          'aria-checked': checked,
          'aria-label': details ? `${id} — ${details}` : id,
          title: details || id,
          className: `dms-chip${checked ? ' dms-chip--on' : ''}`,
          onClick: () => toggleIndexer(id),
          disabled,
        }, checked ? h(CheckIcon, { size: 12 }) : null, h('span', null, id));
      }

      function renderIndexerCard(id) {
        const checked = !allSelected && selectedIndexers.includes(id);
        const meta = metaById.get(id) || {};
        const hasTitle = typeof meta.title === 'string' && meta.title !== '' && meta.title !== id;
        const name = hasTitle ? meta.title : id;
        const typeText = meta.type === 'public'
          ? t('jackettTypePublic')
          : meta.type === 'private'
            ? t('jackettTypePrivate')
            : meta.type;
        const categories = Array.isArray(meta.categories) ? meta.categories : [];
        return h('button', {
          key: id,
          type: 'button',
          role: 'checkbox',
          'aria-checked': checked,
          className: `dms-indexerCard${checked ? ' dms-indexerCard--on' : ''}`,
          onClick: () => toggleIndexer(id),
          disabled,
          title: meta.description || name,
        },
          h('span', { className: 'dms-cardCheck', 'aria-hidden': true }, checked ? h(CheckIcon, { size: 11 }) : null),
          h('span', { className: 'dms-cardBody' },
            h('span', { className: 'dms-cardTop' },
              h('span', { className: 'dms-cardName' }, name),
              hasTitle ? h('span', { className: 'dms-cardId' }, id) : null,
              meta.language ? h('span', { className: 'dms-metaBadge' }, meta.language) : null,
              typeText ? h('span', { className: 'dms-metaBadge' }, typeText) : null
            ),
            meta.description ? h('span', { className: 'dms-cardDesc' }, meta.description) : null,
            categories.length > 0
              ? h('span', { className: 'dms-cardTags' }, categories.map((catId) => h('span', { key: catId, className: 'dms-cardTag' }, categoryLabel(catId, catId))))
              : null
          )
        );
      }

      async function handleTest() {
        if (disabled) return;
        setPending('test');
        setFeedback(null);
        try {
          const result = await apiRequest('/jackett/test', { method: 'POST', body: { url, apiKey } });
          const list = Array.isArray(result.info?.indexers) ? result.info.indexers : [];
          const ids = [];
          const meta = [];
          for (const item of list) {
            const id = typeof item === 'string' ? item : item && typeof item.id === 'string' ? item.id : '';
            if (id && id !== 'all' && !ids.includes(id)) ids.push(id);
            if (item && typeof item === 'object' && typeof item.id === 'string' && item.id !== 'all') meta.push(item);
          }
          setAvailableIndexers(ids);
          setIndexerMeta(meta);
          setIndexerGroups(Array.isArray(result.info?.groups) ? result.info.groups : []);
          setActiveCategory('all');
          setSelectedIndexers((current) => {
            if (current.includes('all')) return current;
            const kept = current.filter((id) => ids.includes(id));
            return kept.length > 0 ? kept : ['all'];
          });
          setFeedback(ids.length > 0
            ? { kind: 'success', text: t('jackettTestSuccess').replace('{count}', String(ids.length)) }
            : { kind: 'info', text: t('jackettTestEmpty') });
        } catch (error) {
          setFeedback({ kind: 'error', text: error.message });
        } finally {
          setPending(null);
        }
      }

      async function handleSave() {
        if (disabled) return;
        setPending('save');
        setFeedback(null);
        try {
          const next = await apiRequest('/jackett/save', {
            method: 'POST',
            body: { url, apiKey, clearKey, selectedIndexers, indexers: availableIndexers, indexerMeta },
          });
          const saved = next.jackett || {};
          onStatus(next);
          setUrl(saved.url || '');
          setAvailableIndexers(Array.isArray(saved.indexers) ? saved.indexers.filter((id) => id !== 'all') : []);
          setIndexerMeta(Array.isArray(saved.indexerMeta) ? saved.indexerMeta : []);
          setIndexerGroups(Array.isArray(saved.indexerGroups) ? saved.indexerGroups : []);
          setSelectedIndexers(normalizeSelection(saved.selectedIndexers ?? (saved.indexer ? [saved.indexer] : ['all'])));
          setApiKey('');
          setClearKey(false);
          setFeedback({ kind: 'success', text: t('jackettSaved') });
        } catch (error) {
          setFeedback({ kind: 'error', text: error.message });
        } finally {
          setPending(null);
        }
      }

      return h(ServiceCard, {
        id: 'dms-jackett',
        iconClass: 'dms-serviceIcon--jackett',
        icon: h(SearchIcon, { size: 20 }),
        title: t('jackettTitle'),
        desc: t('jackettDesc'),
        badge: h(StatusBadge, { on: jackett.configured === true, onLabel: t('jackettConfigured'), offLabel: t('jackettUnconfigured') }),
      },
        h(React.Fragment, null,
        h('div', { className: 'dms-fields' },
          h('div', { className: 'dms-field' },
            h('label', { className: 'dms-label', htmlFor: 'dms-jackett-url' }, t('jackettUrlLabel')),
            h('input', {
              id: 'dms-jackett-url',
              className: 'dms-input',
              type: 'url',
              value: url,
              onChange: (event) => setUrl(event.target.value),
              placeholder: t('jackettUrlPlaceholder'),
              disabled,
              spellCheck: false,
              autoCapitalize: 'off',
              autoCorrect: 'off',
              inputMode: 'url',
            }),
            h('div', { className: 'dms-help' }, t('jackettUrlHelp'))
          ),
          h(SecretField, {
            id: 'dms-jackett-key',
            label: t('jackettKeyLabel'),
            value: apiKey,
            onChange: (value) => { setApiKey(value); if (value.trim() !== '') setClearKey(false); },
            placeholder: jackett.hasKey ? t('jackettKeySavedPlaceholder') : t('jackettKeyPlaceholder'),
            disabled,
            t,
          }),
          h(ClearKeyOption, { hasKey: jackett.hasKey === true, clearKey, setClearKey, keyDraft: apiKey, disabled, t }),
          h('div', { className: 'dms-field' },
            h('div', { className: 'dms-label', id: 'dms-jackett-indexer-label' }, t('jackettIndexerLabel')),
            visibleGroups.length > 0
              ? h(React.Fragment, null,
                  h('div', { className: 'dms-scopeRow' },
                    h('button', {
                      type: 'button',
                      role: 'checkbox',
                      'aria-checked': allSelected,
                      className: `dms-scopeBtn${allSelected ? ' dms-scopeBtn--on' : ''}`,
                      onClick: chooseAllIndexers,
                      disabled,
                    }, allSelected ? h(CheckIcon, { size: 12 }) : null, h('span', null, t('jackettAll'))),
                    h('span', { className: 'dms-scopeInfo' },
                      allSelected
                        ? t('jackettAllScope')
                        : t('jackettSelectedCount').replace('{count}', String(concreteSelected.length)).replace('{total}', String(indexerOptions.length))
                    )
                  ),
                  !allSelected ? h('div', { className: 'dms-selectedRow' },
                    h('span', { className: 'dms-selectedLabel' }, t('jackettSelectedLabel').replace('{count}', String(concreteSelected.length))),
                    concreteSelected.map((id) => h('button', {
                      key: id,
                      type: 'button',
                      className: 'dms-selectedChip',
                      onClick: () => toggleIndexer(id),
                      disabled,
                      title: t('jackettRemoveSelected'),
                      'aria-label': `${id} — ${t('jackettRemoveSelected')}`,
                    }, h('span', null, id), h('span', { className: 'dms-selectedX', 'aria-hidden': true }, '×')))
                  ) : null,
                  h('div', { className: 'dms-catTabs', role: 'group', 'aria-label': t('jackettAllCategories') },
                    filterTabs.map((tab, tabIndex) => {
                      const on = Boolean(currentTab && currentTab.id === tab.id);
                      return h('button', {
                        key: `${tab.id}:${tabIndex}`,
                        type: 'button',
                        className: `dms-catTab${on ? ' dms-catTab--on' : ''}`,
                        'aria-pressed': on,
                        onClick: () => setActiveCategory(tab.id),
                        disabled,
                      },
                        h('span', null, tab.label),
                        h('span', { className: 'dms-catTabCount' }, String(tab.ids.length))
                      );
                    })
                  ),
                  h('div', {
                    className: 'dms-indexerCards',
                    id: 'dms-jackett-indexers',
                    role: 'group',
                    'aria-labelledby': 'dms-jackett-indexer-label',
                  }, visibleIds.map((id) => renderIndexerCard(id)))
                )
              : h('div', {
                  className: 'dms-indexerBox',
                  id: 'dms-jackett-indexers',
                  role: 'group',
                  'aria-labelledby': 'dms-jackett-indexer-label',
                },
                  h('button', {
                    type: 'button',
                    role: 'checkbox',
                    'aria-checked': allSelected,
                    className: `dms-chip dms-chip--all${allSelected ? ' dms-chip--on' : ''}`,
                    onClick: chooseAllIndexers,
                    disabled,
                  }, allSelected ? h(CheckIcon, { size: 12 }) : null, h('span', null, t('jackettAll'))),
                  indexerOptions.map((id) => renderIndexerChip(id, `extra:${id}`))
                ),
            h('div', { className: 'dms-help' }, t('jackettIndexersHint'))
          )
        ),
        h('div', { className: 'dms-actions' },
          h('button', { type: 'button', className: 'dms-btn dms-btn--primary', onClick: handleSave, disabled },
            pending === 'save' ? h(Spinner) : null,
            pending === 'save' ? t('saving') : t('save')
          ),
          h('button', { type: 'button', className: 'dms-btn', onClick: handleTest, disabled },
            pending === 'test' ? h(Spinner) : null,
            pending === 'test' ? t('jackettTesting') : t('jackettTest')
          )
        ),
        h(Feedback, { feedback })
        )
      );
    }

    function QbittorrentCard({ status, t, onStatus }) {
      const qb = status.qbittorrent || {};
      const [url, setUrl] = useState(qb.url || '');
      const [username, setUsername] = useState(qb.username || '');
      const [password, setPassword] = useState('');
      const [clearPassword, setClearPassword] = useState(false);
      const [info, setInfo] = useState(() => ({
        version: qb.version || '',
        webapiVersion: qb.webapiVersion || '',
        defaultSavePath: qb.defaultSavePath || '',
      }));
      const [pending, setPending] = useState(null);
      const [feedback, setFeedback] = useState(null);
      const disabled = pending !== null;

      function resetInfo() {
        setInfo({ version: '', webapiVersion: '', defaultSavePath: '' });
      }

      async function handleTest() {
        if (disabled) return;
        setPending('test');
        setFeedback(null);
        try {
          const result = await apiRequest('/qbittorrent/test', { method: 'POST', body: { url, username, password } });
          const got = result.info || {};
          setInfo({
            version: got.version || '',
            webapiVersion: got.webapiVersion || '',
            defaultSavePath: got.defaultSavePath || '',
          });
          let version = got.version || '';
          if (version && !/^v/i.test(version)) version = 'v' + version;
          let text = t('qbTestSuccess') + 'qBittorrent' + (version ? ' ' + version : '');
          if (got.webapiVersion) text += ' · Web API ' + got.webapiVersion;
          setFeedback({ kind: 'success', text });
        } catch (error) {
          setFeedback({ kind: 'error', text: error.message });
        } finally {
          setPending(null);
        }
      }

      async function handleSave() {
        if (disabled) return;
        setPending('save');
        setFeedback(null);
        try {
          const serverInfo = clearPassword ? {} : info;
          const next = await apiRequest('/qbittorrent/save', {
            method: 'POST',
            body: { url, username, password, clearPassword, serverInfo },
          });
          onStatus(next);
          const saved = next.qbittorrent || {};
          setUrl(saved.url || '');
          setUsername(saved.username || '');
          setPassword('');
          setClearPassword(false);
          setInfo({
            version: saved.version || '',
            webapiVersion: saved.webapiVersion || '',
            defaultSavePath: saved.defaultSavePath || '',
          });
          setFeedback({ kind: 'success', text: t('qbSaved') });
        } catch (error) {
          setFeedback({ kind: 'error', text: error.message });
        } finally {
          setPending(null);
        }
      }

      return h(ServiceCard, {
        id: 'dms-qb',
        iconClass: 'dms-serviceIcon--qbittorrent',
        icon: h(QbittorrentIcon, { size: 20 }),
        title: t('qbTitle'),
        desc: t('qbDesc'),
        badge: h(StatusBadge, { on: qb.configured === true, onLabel: t('qbConfigured'), offLabel: t('qbUnconfigured') }),
      },
        h(React.Fragment, null,
        h('div', { className: 'dms-fields' },
          h('div', { className: 'dms-field' },
            h('label', { className: 'dms-label', htmlFor: 'dms-qb-url' }, t('qbUrlLabel')),
            h('input', {
              id: 'dms-qb-url',
              className: 'dms-input',
              type: 'url',
              value: url,
              onChange: (event) => { setUrl(event.target.value); resetInfo(); },
              placeholder: t('qbUrlPlaceholder'),
              disabled,
              spellCheck: false,
              autoCapitalize: 'off',
              autoCorrect: 'off',
              inputMode: 'url',
            }),
            h('div', { className: 'dms-help' }, t('qbUrlHelp'))
          ),
          h('div', { className: 'dms-field' },
            h('label', { className: 'dms-label', htmlFor: 'dms-qb-username' }, t('qbUsernameLabel')),
            h('input', {
              id: 'dms-qb-username',
              className: 'dms-input',
              type: 'text',
              value: username,
              onChange: (event) => { setUsername(event.target.value); resetInfo(); },
              placeholder: t('qbUsernamePlaceholder'),
              disabled,
              autoComplete: 'off',
              spellCheck: false,
              autoCapitalize: 'off',
              autoCorrect: 'off',
            })
          ),
          h(SecretField, {
            id: 'dms-qb-password',
            label: t('qbPasswordLabel'),
            value: password,
            onChange: (value) => { setPassword(value); if (value !== '') setClearPassword(false); resetInfo(); },
            placeholder: qb.hasPassword ? t('qbPasswordSavedPlaceholder') : t('qbPasswordPlaceholder'),
            disabled,
            t,
          }),
          h(ClearKeyOption, {
            hasKey: qb.hasPassword === true,
            clearKey: clearPassword,
            setClearKey: setClearPassword,
            keyDraft: password,
            disabled,
            t,
            label: t('qbClearPassword'),
            preserveWhitespace: true,
          }),
          h('div', { className: 'dms-pathBox' },
            h('span', { className: 'dms-pathLabel' }, t('qbPathLabel')),
            info.defaultSavePath
              ? h('code', { className: 'dms-pathValue' }, info.defaultSavePath)
              : h('span', { className: 'dms-pathHint' }, t('qbPathUnavailable'))
          )
        ),
        h('div', { className: 'dms-actions' },
          h('button', { type: 'button', className: 'dms-btn dms-btn--primary', onClick: handleSave, disabled },
            pending === 'save' ? h(Spinner) : null,
            pending === 'save' ? t('saving') : t('save')
          ),
          h('button', { type: 'button', className: 'dms-btn', onClick: handleTest, disabled },
            pending === 'test' ? h(Spinner) : null,
            pending === 'test' ? t('qbTesting') : t('qbTest')
          )
        ),
        h(Feedback, { feedback })
        )
      );
    }

    function QnapFilesCard({ status, t, onStatus }) {
      const qnap = status.qnap || {};
      const [url, setUrl] = useState(qnap.url || '');
      const [username, setUsername] = useState(qnap.username || '');
      const [password, setPassword] = useState('');
      const [clearPassword, setClearPassword] = useState(false);
      const [pending, setPending] = useState(null);
      const [feedback, setFeedback] = useState(null);
      const disabled = pending !== null;

      async function handleTest() {
        if (disabled) return;
        setPending('test');
        setFeedback(null);
        try {
          const result = await apiRequest('/qnap/test', { method: 'POST', body: { url, username, password } });
          const count = Number(result.info?.shareCount) || 0;
          setFeedback({ kind: 'success', text: t('qnapTestSuccess').replace('{count}', String(count)) });
        } catch (error) {
          setFeedback({ kind: 'error', text: error.message });
        } finally {
          setPending(null);
        }
      }

      async function handleSave() {
        if (disabled) return;
        setPending('save');
        setFeedback(null);
        try {
          const next = await apiRequest('/qnap/save', {
            method: 'POST',
            body: { url, username, password, clearPassword },
          });
          onStatus(next);
          const saved = next.qnap || {};
          setUrl(saved.url || '');
          setUsername(saved.username || '');
          setPassword('');
          setClearPassword(false);
          setFeedback({ kind: 'success', text: t('qnapSaved') });
        } catch (error) {
          setFeedback({ kind: 'error', text: error.message });
        } finally {
          setPending(null);
        }
      }

      return h(ServiceCard, {
        id: 'dms-qnap',
        iconClass: 'dms-serviceIcon--qnap',
        icon: h(FolderIcon, { size: 20 }),
        title: t('qnapTitle'),
        desc: t('qnapDesc'),
        badge: h(StatusBadge, { on: qnap.configured === true, onLabel: t('qnapConfigured'), offLabel: t('qnapUnconfigured') }),
      },
        h(React.Fragment, null,
          h('div', { className: 'dms-fields' },
            h('div', { className: 'dms-field' },
              h('label', { className: 'dms-label', htmlFor: 'dms-qnap-url' }, t('qnapUrlLabel')),
              h('input', {
                id: 'dms-qnap-url',
                className: 'dms-input',
                type: 'url',
                value: url,
                onChange: (event) => setUrl(event.target.value),
                placeholder: t('qnapUrlPlaceholder'),
                disabled,
                spellCheck: false,
                autoCapitalize: 'off',
                autoCorrect: 'off',
                inputMode: 'url',
              }),
              h('div', { className: 'dms-help' }, t('qnapUrlHelp'))
            ),
            h('div', { className: 'dms-field' },
              h('label', { className: 'dms-label', htmlFor: 'dms-qnap-username' }, t('qnapUsernameLabel')),
              h('input', {
                id: 'dms-qnap-username',
                className: 'dms-input',
                type: 'text',
                value: username,
                onChange: (event) => setUsername(event.target.value),
                placeholder: t('qnapUsernamePlaceholder'),
                disabled,
                autoComplete: 'off',
                spellCheck: false,
                autoCapitalize: 'off',
                autoCorrect: 'off',
              })
            ),
            h(SecretField, {
              id: 'dms-qnap-password',
              label: t('qnapPasswordLabel'),
              value: password,
              onChange: (value) => { setPassword(value); if (value !== '') setClearPassword(false); },
              placeholder: qnap.hasPassword ? t('qnapPasswordSavedPlaceholder') : t('qnapPasswordPlaceholder'),
              disabled,
              t,
            }),
            h(ClearKeyOption, {
              hasKey: qnap.hasPassword === true,
              clearKey: clearPassword,
              setClearKey: setClearPassword,
              keyDraft: password,
              disabled,
              t,
              label: t('qnapClearPassword'),
              preserveWhitespace: true,
            })
          ),
          h('div', { className: 'dms-actions' },
            h('button', { type: 'button', className: 'dms-btn dms-btn--primary', onClick: handleSave, disabled },
              pending === 'save' ? h(Spinner) : null,
              pending === 'save' ? t('saving') : t('save')
            ),
            h('button', { type: 'button', className: 'dms-btn', onClick: handleTest, disabled },
              pending === 'test' ? h(Spinner) : null,
              pending === 'test' ? t('qnapTesting') : t('qnapTest')
            )
          ),
          h(Feedback, { feedback })
        )
      );
    }

    function MdcxCard({ status, t, onStatus }) {
      const mdcx = status.mdcx || {};
      const [url, setUrl] = useState(mdcx.url || '');
      const [apiKey, setApiKey] = useState('');
      const [clearKey, setClearKey] = useState(false);
      const [pending, setPending] = useState(null);
      const [feedback, setFeedback] = useState(null);
      const disabled = pending !== null;

      async function handleTest() {
        if (disabled) return;
        setPending('test');
        setFeedback(null);
        try {
          const result = await apiRequest('/mdcx/test', { method: 'POST', body: { url, apiKey } });
          const count = Number(result.info?.activeConnections) || 0;
          setFeedback({ kind: 'success', text: t('mdcxTestSuccess').replace('{count}', String(count)) });
        } catch (error) {
          setFeedback({ kind: 'error', text: error.message });
        } finally {
          setPending(null);
        }
      }

      async function handleSave() {
        if (disabled) return;
        setPending('save');
        setFeedback(null);
        try {
          const next = await apiRequest('/mdcx/save', { method: 'POST', body: { url, apiKey, clearKey } });
          onStatus(next);
          setUrl(next.mdcx?.url || '');
          setApiKey('');
          setClearKey(false);
          setFeedback({ kind: 'success', text: t('mdcxSaved') });
        } catch (error) {
          setFeedback({ kind: 'error', text: error.message });
        } finally {
          setPending(null);
        }
      }

      return h(ServiceCard, {
        id: 'dms-mdcx',
        iconClass: 'dms-serviceIcon--mdcx',
        icon: h(MdcxIcon, { size: 20 }),
        title: t('mdcxTitle'),
        desc: t('mdcxDesc'),
        badge: h(StatusBadge, { on: mdcx.configured === true, onLabel: t('mdcxConfigured'), offLabel: t('mdcxUnconfigured') }),
      },
        h(React.Fragment, null,
          h('div', { className: 'dms-fields' },
            h('div', { className: 'dms-field' },
              h('label', { className: 'dms-label', htmlFor: 'dms-mdcx-url' }, t('mdcxUrlLabel')),
              h('input', {
                id: 'dms-mdcx-url',
                className: 'dms-input',
                type: 'url',
                value: url,
                onChange: (event) => setUrl(event.target.value),
                placeholder: t('mdcxUrlPlaceholder'),
                disabled,
                spellCheck: false,
                autoCapitalize: 'off',
                autoCorrect: 'off',
                inputMode: 'url',
              }),
              h('div', { className: 'dms-help' }, t('mdcxUrlHelp'))
            ),
            h(SecretField, {
              id: 'dms-mdcx-key',
              label: t('mdcxKeyLabel'),
              value: apiKey,
              onChange: (value) => { setApiKey(value); if (value.trim() !== '') setClearKey(false); },
              placeholder: mdcx.hasKey ? t('mdcxKeySavedPlaceholder') : t('mdcxKeyPlaceholder'),
              disabled,
              t,
            }),
            h(ClearKeyOption, { hasKey: mdcx.hasKey === true, clearKey, setClearKey, keyDraft: apiKey, disabled, t })
          ),
          h('div', { className: 'dms-actions' },
            h('button', { type: 'button', className: 'dms-btn dms-btn--primary', onClick: handleSave, disabled },
              pending === 'save' ? h(Spinner) : null,
              pending === 'save' ? t('saving') : t('save')
            ),
            h('button', { type: 'button', className: 'dms-btn', onClick: handleTest, disabled },
              pending === 'test' ? h(Spinner) : null,
              pending === 'test' ? t('mdcxTesting') : t('mdcxTest')
            )
          ),
          h(Feedback, { feedback })
        )
      );
    }

    function PrerequisitesCard({ t }) {
      const items = [
        { key: 'Jackett', name: t('prereqJackettName'), role: t('prereqJackettRole'), text: t('prereqJackettText') },
        { key: 'qBittorrent', name: t('prereqQbName'), role: t('prereqQbRole'), text: t('prereqQbText') },
        { key: 'Emby', name: t('prereqEmbyName'), role: t('prereqEmbyRole'), text: t('prereqEmbyText') },
        { key: 'QNAP', name: t('prereqQnapName'), role: t('prereqQnapRole'), text: t('prereqQnapText') },
      ];
      return h('section', { className: 'dms-prereq', 'aria-labelledby': 'dms-prereq-title' },
        h('div', { className: 'dms-prereqHead' },
          h('span', { className: 'dms-prereqIcon' }, h(InfoIcon, { size: 15 })),
          h('h3', { id: 'dms-prereq-title', className: 'dms-prereqTitle' }, t('prereqTitle')),
          h('span', { className: 'dms-prereqBadge' }, t('prereqBadge'))
        ),
        h('p', { className: 'dms-prereqHint' }, t('prereqHint')),
        h('div', { className: 'dms-prereqList' },
          items.map((item) => h('div', { className: 'dms-prereqItem', key: item.key },
            h('div', { className: 'dms-prereqName' },
              h('span', null, item.name),
              h('span', { className: 'dms-prereqRole' }, item.role)
            ),
            h('div', { className: 'dms-prereqText' }, item.text)
          )),
          h('div', { className: 'dms-prereqItem', key: 'MDCx' },
            h('div', { className: 'dms-prereqName' },
              h('span', null, t('prereqMdcxName')),
              h('span', { className: 'dms-prereqRole' }, t('prereqMdcxRole'))
            ),
            h('div', { className: 'dms-prereqText' },
              h('span', { className: 'dms-prereqLine' }, t('prereqMdcxImageLead')),
              h('span', { className: 'dms-prereqLine' }, h('code', { className: 'dms-code' }, t('prereqMdcxImage'))),
              h('span', { className: 'dms-prereqLine' }, t('prereqMdcxPort')),
              h('span', { className: 'dms-prereqLine' }, t('prereqMdcxRest'))
            )
          )
        )
      );
    }

    function SettingsPage({ t }) {
      const [status, setStatus] = useState(null);
      const [loading, setLoading] = useState(true);
      const [loadError, setLoadError] = useState(null);
      const [backupBusy, setBackupBusy] = useState(null);
      const [backupPassphrase, setBackupPassphrase] = useState('');
      const [backupFeedback, setBackupFeedback] = useState(null);
      const [healthBusy, setHealthBusy] = useState(false);
      const [healthReport, setHealthReport] = useState(null);
      const [formRevision, setFormRevision] = useState(0);
      const fileInputRef = useRef(null);

      async function load() {
        setLoading(true);
        setLoadError(null);
        try {
          const data = await apiRequest('/status');
          setStatus(data);
        } catch (error) {
          setLoadError(error.message);
        } finally {
          setLoading(false);
        }
      }

      useEffect(() => { load(); }, []);

      function backupFileName(encrypted) {
        const now = new Date();
        const pad = (value) => String(value).padStart(2, '0');
        const suffix = encrypted ? '.enc.json' : '.json';
        return `dsh-media-shelf-backup-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}${suffix}`;
      }

      async function handleTestAll() {
        if (healthBusy) return;
        setHealthBusy(true);
        setBackupFeedback(null);
        try {
          const report = await apiRequest('/health/test-all', { method: 'POST', body: {} });
          setHealthReport(report);
          const s = report.summary || {};
          if (!s.configured) {
            setBackupFeedback({ kind: 'info', text: t('healthNoneConfigured') });
          } else {
            const text = t('healthSummary')
              .replace('{configured}', String(s.configured))
              .replace('{healthy}', String(s.healthy))
              .replace('{failed}', String(s.failed));
            setBackupFeedback({ kind: s.failed > 0 ? 'error' : 'success', text });
          }
        } catch (error) {
          setBackupFeedback({ kind: 'error', text: error?.message || '健康检查失败' });
        } finally {
          setHealthBusy(false);
        }
      }

      async function handleExport() {
        if (backupBusy) return;
        setBackupBusy('export');
        setBackupFeedback(null);
        try {
          const body = backupPassphrase.length > 0 ? { passphrase: backupPassphrase } : {};
          const data = await apiRequest('/config/export', { method: 'POST', body });
          if (!data || !data.backup || typeof data.backup !== 'object') throw new Error(t('backupExportFailed'));
          const blob = new Blob([JSON.stringify(data.backup, null, 2)], { type: 'application/json;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = backupFileName(data.encrypted === true);
          link.style.display = 'none';
          document.body.appendChild(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          setBackupFeedback({ kind: 'success', text: data.encrypted === true ? t('backupExportEncryptedSuccess') : t('backupExportSuccess') });
        } catch (error) {
          setBackupFeedback({ kind: 'error', text: error?.message || t('backupExportFailed') });
        } finally {
          setBackupBusy(null);
        }
      }

      async function handleImportFile(event) {
        const input = event.target;
        const file = input.files && input.files[0];
        if (!file) return;
        setBackupFeedback(null);
        try {
          if (file.size > 512 * 1024) {
            setBackupFeedback({ kind: 'error', text: t('backupTooLarge') });
            return;
          }
          let parsed;
          try {
            parsed = JSON.parse(await file.text());
          } catch {
            setBackupFeedback({ kind: 'error', text: t('backupInvalidJson') });
            return;
          }
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            setBackupFeedback({ kind: 'error', text: t('backupInvalidJson') });
            return;
          }
          if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm(t('backupImportConfirm'))) {
            setBackupFeedback({ kind: 'info', text: t('backupImportCancelled') });
            return;
          }
          setBackupBusy('import');
          const payload = { backup: parsed };
          if (backupPassphrase.length > 0) payload.passphrase = backupPassphrase;
          const data = await apiRequest('/config/import', { method: 'POST', body: payload });
          if (!data || !data.status) throw new Error(t('backupImportFailed'));
          setStatus(data.status);
          setFormRevision((value) => value + 1);
          setBackupFeedback({ kind: 'success', text: t('backupImportSuccess') });
        } catch (error) {
          setBackupFeedback({ kind: 'error', text: error?.message || t('backupReadFailed') });
        } finally {
          setBackupBusy(null);
          if (input) input.value = '';
        }
      }

      return h(React.Fragment, null,
        h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
        h('div', { className: 'dms-root' },
          loading
            ? h('div', { className: 'dms-loading', role: 'status' }, h(Spinner), t('loading'))
            : loadError
              ? h('div', { className: 'dms-errorBox', role: 'alert' },
                  h('div', { className: 'dms-errorTitle' }, h(AlertIcon, { size: 16 }), t('loadFailed')),
                  h('div', { className: 'dms-errorMsg' }, loadError),
                  h('button', { type: 'button', className: 'dms-btn', onClick: load }, t('retry'))
                )
              : h(React.Fragment, null,
                  h(PrerequisitesCard, { t }),
                  h('div', { className: 'dms-backupBar' },
                    h('div', { className: 'dms-backupRow' },
                      h('div', { className: 'dms-backupText' },
                        h('div', { className: 'dms-backupTitle' }, t('backupTitle')),
                        h('div', { className: 'dms-backupHint' }, t('backupHint'))
                      ),
                      h('div', { className: 'dms-backupActions' },
                        h('button', {
                          type: 'button',
                          className: 'dms-btn',
                          onClick: handleTestAll,
                          disabled: healthBusy || backupBusy !== null,
                        },
                          healthBusy ? h(Spinner) : h(CheckCircleIcon, { size: 15 }),
                          healthBusy ? t('healthTesting') : t('healthTestAll')
                        ),
                        h('button', {
                          type: 'button',
                          className: 'dms-btn',
                          onClick: handleExport,
                          disabled: backupBusy !== null,
                        },
                          backupBusy === 'export' ? h(Spinner) : h(ExportIcon, { size: 15 }),
                          backupBusy === 'export' ? t('backupExporting') : t('backupExport')
                        ),
                        h('button', {
                          type: 'button',
                          className: 'dms-btn',
                          onClick: () => { if (fileInputRef.current) fileInputRef.current.click(); },
                          disabled: backupBusy !== null,
                        },
                          backupBusy === 'import' ? h(Spinner) : h(ImportIcon, { size: 15 }),
                          backupBusy === 'import' ? t('backupImporting') : t('backupImport')
                        ),
                        h('input', {
                          ref: fileInputRef,
                          type: 'file',
                          accept: '.json,application/json',
                          style: { display: 'none' },
                          tabIndex: -1,
                          'aria-hidden': true,
                          onChange: handleImportFile,
                        })
                      )
                    ),
                    h('div', { className: 'dms-backupPassRow' },
                      h('input', {
                        type: 'password',
                        className: 'dms-input',
                        value: backupPassphrase,
                        onChange: (event) => setBackupPassphrase(event.target.value),
                        placeholder: t('backupPassphrasePlaceholder'),
                        disabled: backupBusy !== null,
                        autoComplete: 'off',
                        spellCheck: false,
                      })
                    ),
                    healthReport && healthReport.results
                      ? h('div', { className: 'dms-healthStrip' },
                          Object.entries(healthReport.results).map(([key, item]) => {
                            const cls = !item.configured
                              ? 'dms-healthPill'
                              : item.ok
                                ? 'dms-healthPill dms-healthPill--ok'
                                : 'dms-healthPill dms-healthPill--err';
                            const detail = !item.configured
                              ? t('healthUnconfigured')
                              : item.ok
                                ? `${item.latencyMs}ms · ${item.summary}`
                                : `${item.latencyMs}ms · ${item.error}`;
                            return h('span', { key, className: cls, title: detail },
                              h('strong', null, item.label),
                              h('span', null, detail)
                            );
                          })
                        )
                      : null
                  ),
                  backupFeedback ? h('div', { className: 'dms-backupFeedback' }, h(Feedback, { feedback: backupFeedback })) : null,
                  h(JackettCard, { key: `jackett:${formRevision}`, status, t, onStatus: setStatus }),
                  h(QbittorrentCard, { key: `qbittorrent:${formRevision}`, status, t, onStatus: setStatus }),
                  h(EmbyCard, { key: `emby:${formRevision}`, status, t, onStatus: setStatus }),
                  h(QnapFilesCard, { key: `qnap:${formRevision}`, status, t, onStatus: setStatus }),
                  h(MdcxCard, { key: `mdcx:${formRevision}`, status, t, onStatus: setStatus })
                )
        )
      );
    }

    return {
      name: '@wysl/dsh-media-shelf',
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICT), 'dsh-media-shelf: locale');
        const t = ctx.locale.bind(NS);

        // Configuration lives on the bundle's own plugin detail page, not in Settings.
        ctx.slots.inject('plugins.bundle.config', () => {
          const disposer = ctx.slots.register({
            name: 'plugins.bundle.config',
            key: '@wysl/dsh-media-shelf',
            locale: NS,
          }, (props) => props.view === 'summary'
            ? t('summary')
            : h(SettingsPage, Object.assign({}, props, { t })));
          return disposer;
        });
      },
    };
  },
});
