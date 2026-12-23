# dsh-media-shelf · 影音架

把 **索引器**、**下载器**、**媒体服务器** 与 **文件管理** 接入 DeepSeek Harness 的插件：当前内置 Jackett、qBittorrent、Emby 与 QNAP File Station，在插件详情页提供可视化配置，并给会话中的 Agent 提供 `jackett`、`qbittorrent`、`emby`、`qnap_files` 四个工具。

## 功能

- **可视化配置**：侧边栏 **插件 → 影音架**，配置嵌入在插件详情页中（`plugins.bundle.config`），**不会出现在设置列表里**。卡片按功能类型命名并排序：**索引器（当前 Jackett）→ 下载器（当前 qBittorrent）→ 媒体服务器（当前 Emby）→ 文件管理（当前 QNAP File Station）**，方便以后在同一类型下增加其他软件选项。四个接入卡片默认全部折叠，只显示图标、类型名称、当前软件说明与状态，点击卡片标题区域后才展开可配置项，再次点击收起。
  - Emby：服务器地址、API Key；保存、测试连接（显示服务器名与版本）。
  - Jackett：服务器地址、API Key、默认索引器；点击测试后只通过 API Key 调用 Torznab `t=indexers&configured=true`，校验密钥并读取 Jackett 已配置的索引器（标题、**Description**、语言、公开/私有类型与 Torznab 分类能力，不需要 Cookie）。测试完成后在「默认索引器」中以**分类筛选 + 索引器卡片**显示：顶部分类标签带数量（全部、动漫、电影、剧集 / 电视、音乐、书籍 / 漫画、游戏、软件 / 应用、成人，未命中任何规则时归入「其他」），点击标签只查看该分类的索引器；每个索引器只显示一张卡片，卡片直接展示标题、ID、语言、公开/私有、Description 与它所属的全部分类标签，因此**同一个索引器会随着分类筛选出现在多个分类视图中**（例如综合 tracker 同时属于电影、剧集、音乐等分类）。点击卡片即可多选，选中状态在所有分类间同步；已选索引器在顶部以可移除的标签汇总显示，`all` 与具体索引器互斥。分类以 Torznab caps 的顶层分类为主，子分类/自定义分类名称与 Description 关键词为补充。保存后作为 Agent 的默认搜索范围；测试得到的索引器元数据随配置保存在 `jackettIndexerMeta`，重新打开页面仍按分类显示；旧配置没有元数据时重新点击一次测试并保存即可。Agent 按内容分类搜索（`jackett search` 的 `group` 参数）时，会先从当前默认选择中筛出属于该分类的索引器，再逐个搜索合并；旧配置未保存元数据时会自动向 Jackett 读取一次分类信息（不写入配置）。
  - qBittorrent：Web UI 地址、用户名、密码；保存、测试连接，并在测试成功或保存后显示服务器版本、Web API 版本和**默认存储目录**。密码由 Host 端保管，界面只显示是否已保存。
  - QNAP File Station：QTS 管理地址、用户名、密码；保存、测试连接（登录后读取共享文件夹数量并注销会话）。通过 File Station HTTP API 管理 NAS 文件，不需要在本机安装 QNAP App。
  - 表单只展示是否已保存密钥/密码，绝不回显；输入框中可切换显示/隐藏，可清除已保存的凭据。
- **安全的持久化**：
  - 非敏感配置（地址、索引器、索引器元数据与分类缓存 `jackettIndexerMeta`、qBittorrent/QNAP 用户名、版本与默认存储目录缓存）保存在本插件自己的配置条目中，通过 DSH `configEditor` 服务校验并写入 profile，不会改写其他插件配置。
  - API Key 与 qBittorrent/QNAP 密码保存在 DSH `credentials` 记录中（`dsh-media-shelf/emby`、`dsh-media-shelf/jackett`、`dsh-media-shelf/qbittorrent`、`dsh-media-shelf/qnap`），不写入配置文件或日志。
- **Agent 工具**：安装并启用后自动注册。Host 端直接读取已保存的凭据；工具参数与返回值都不包含密钥、密码或会话 Cookie。

## 前置工具

以下软件是**前置工具**，需要你自行安装、运行并做好配置；本插件只通过它们的 API 连接，不包含也不替代这些软件。DSH 所在主机必须能访问对应地址；四个接入相互独立，可只配置需要的类型。

| 类型 | 当前内置对接的软件 | 使用前准备 |
| --- | --- | --- |
| 索引器 | **Jackett** | 安装并运行 Jackett，在 Jackett Web UI 中取得 **API Key** 并配置至少一个索引器；DSH 主机能访问 Jackett 根地址。插件只调用 Torznab 接口，不使用管理 Cookie。 |
| 下载器 | **qBittorrent** | 安装并运行 qBittorrent，在设置中启用 **Web UI**，准备可登录的 **用户名和密码**；DSH 主机能访问 Web UI 根地址。当前客户端针对 qBittorrent 4.4.x / Web API 2.8.x 验证（使用用户名/密码登录换取临时 SID，不用 API Key）。 |
| 媒体服务器 | **Emby** | 安装并运行 Emby Server，准备服务器 **根地址** 和 **API Key**；DSH 主机能访问该地址。 |
| 文件管理 | **QNAP File Station** | NAS 上运行 QTS 并启用 File Station（通常为 QTS 自带应用，无需在本地电脑安装 App）；准备 QTS **管理地址/端口**（例如 `http://192.168.1.10:5000`；HTTPS 需要有效证书）、有共享文件夹权限的 **用户名和密码**。DSH 主机能访问该地址；启用强制两步验证的账号可能无法仅凭密码登录。 |

插件本身不需要额外安装 SDK 或依赖；Agent 工具需先在插件详情页完成对应配置并保存后才会在会话中可用（`jackett` 用于索引器搜索、`qbittorrent` 用于下载管理、`emby` 用于媒体服务器控制）。

## 安装

在 DSH 的 **插件（Plugins）→ 添加插件** 中选择本目录即可（本地目录链接安装）。本包需要 DSH `0.3.0-rc.4` 及以上、低于 `0.4.0`。

开发者也可用 CLI：

```sh
dsh plugin --profile desktop add link:./dsh-media-shelf
```

## 配置

1. 打开 DSH 侧边栏的 **插件**，点击 **影音架** 进入插件详情页，配置项直接显示在详情页中（设置列表中没有「影音架」入口）。
2. 在 **Emby 媒体服务器** 填服务器根地址（例如 `http://192.168.1.10:8096`，不带 `/emby`）与 API Key，可先 **测试连接** 再 **保存**。
3. 在 **Jackett 索引器** 填服务器根地址（例如 `http://192.168.1.10:9117`，不带 `/api`）与 API Key，点击 **测试连接（验证 API Key）**：插件通过 Torznab `t=indexers&configured=true` 校验密钥并读取 Jackett 已配置的索引器（含 Description、语言、类型与 caps 分类能力）。测试完成后，「默认索引器」上方显示带数量的分类标签（全部 / 动漫 / 电影 / 剧集 / 音乐 / 书籍 / 游戏 / 软件 / 成人等），点击标签筛选该类别的索引器卡片；卡片内直接显示简介、语言、公开/私有与所属分类标签，同一个索引器会在它所属的每个分类视图中出现。点击卡片即可多选/取消，选中状态跨分类同步，已选索引器显示在顶部汇总标签中（可单独移除）；全部取消时回到 `all`。选择完成后 **保存**：默认选择保存在 `jackettSelectedIndexers`，索引器元数据与分类保存在 `jackettIndexerMeta`，下次打开页面无需重新测试即可按分类显示。旧配置没有元数据时，重新测试并保存一次即可。不再有「可用索引器」输入框，也不会请求需要 Cookie 的 Jackett 管理接口。
4. 在 **qBittorrent 下载器** 填 Web UI 根地址（例如 `http://192.168.1.10:8080`，不带 `/api`）、用户名和密码。点击 **测试连接**：通过 Web API `POST /api/v2/auth/login` 登录换取临时 `SID` 会话，读取 `/api/v2/app/version`、`/api/v2/app/webapiVersion`、`/api/v2/app/defaultSavePath` 与 `/api/v2/transfer/info`，随后注销会话；成功后卡片会显示 qBittorrent 版本与「默认存储目录」。点击 **保存** 后，下次打开插件详情页仍会显示已缓存的版本与目录。
5. 在 **文件管理** 填 QTS 管理地址（例如 `http://192.168.1.10:5000`）、QTS 用户名和密码。点击 **测试连接**：通过 `/cgi-bin/authLogin.cgi` 登录取得临时 `SID`，调用 File Station API 的 `get_tree` 读取共享文件夹数量，随后注销；成功后提示共享文件夹数量。路径使用 File Station 的共享文件夹路径（如 `/media/Reports`）；若传入 qBittorrent 返回的原始路径（如 `/share/CACHEDEV1_DATA/media/Reports`）会自动映射为 `/media/Reports`。
6. 打开任意会话即可让 Agent 使用 `emby`、`jackett`、`qbittorrent`、`qnap_files` 工具。

## Agent 工具

### `emby`

所有操作由 `action` 选择：

| action | 说明 | 主要参数 |
| --- | --- | --- |
| `search` | 按关键词搜索媒体库 | `query`，可选 `itemTypes`（默认 `Movie,Series`）、`limit`（默认 20，最大 100） |
| `item` | 读取项目详情 | `itemId` |
| `sessions` | 活跃会话与当前播放 | 可选 `sessionId`（传则只返回该会话） |
| `pause` / `unpause` / `stop` / `next` / `previous` | 播放控制 | `sessionId`（动态，先调用 `sessions` 获取） |
| `seek` | 跳转播放进度 | `sessionId`、`positionTicks`（100ns 单位，1 秒 = 10000000） |
| `refresh` | 刷新整个媒体库或指定项目 | 可选 `itemId`、`recursive`（默认 true）；指定项目时使用全量元数据/图片刷新 |
| `users` | 列出 Emby 用户 | — |
| `views` | 用户可见的媒体库视图 | `userId` |
| `items` | 视图/父级下的项目 | `userId`，可选 `parentId`、`itemTypes`、`recursive`、`limit`、`searchTerm` |
| `seasons` | 剧集的季列表 | `seriesId`，可选 `userId` |
| `episodes` | 剧集的集列表 | `seriesId`，可选 `seasonId`、`userId` |

### `jackett`

| action | 说明 | 主要参数 |
| --- | --- | --- |
| `search` | Torznab 搜索 | `query`；可选 `group`（内容分类路由：`anime`=动漫、`movies`=电影、`tv`=剧集/电视、`music`=音乐、`books`=书籍/漫画、`games`=游戏、`software`=软件/应用、`adult`=成人、`other`=其他；先按分类元数据从默认索引器或显式 `indexer` 中筛出属于该分类的索引器，再逐个搜索并合并；显式 `indexer` 与 `group` 取交集，`all` + `group` 在所有可用索引器中按分类筛选；不传 `group` 则直接搜索所选索引器；无匹配时返回明确错误）、`indexer`（单个 ID、逗号分隔的多个 ID 或 `all`；留空使用已保存的默认索引器选择，可多选）、`limit`（对每个索引器生效，默认 10，最大 100）、`category`（Torznab 分类号过滤，如 `2000`、`5000`，可与 `group` 同时使用）、`type`（`search` / `tvsearch` / `movie` / `music` / `book`）。选择多个具体索引器时分别搜索并合并结果；部分索引器失败时仍返回其余结果并附带 `errors` |
| `test` | 校验已保存的 Jackett API Key 并返回 Jackett 已配置的索引器列表：每项含 `id`、`title`、`description`、`language`、`type`、`categories`（内容分类 ID），并返回按分类汇总的 `groups`（Torznab `t=indexers&configured=true`，无需 Cookie） | — |
| `indexers` | 列出已保存的索引器元数据 `indexers`（标题、Description、语言、类型、`categories`）与分类汇总 `groups`，以及默认选择 `selectedIndexers` 与已保存的可用索引器（不访问网络；同一索引器可出现在多个分类中） | — |
| `config` | 查看当前非敏感配置状态 | — |

搜索结果包含标题、大小、做种数、来源、是否免费、发布日期、详情链接、磁力链接（如有）等。Jackett 的代理下载链接通常带有 API Key，因此插件不把该下载链接返回给模型，只返回详情链接或磁力链接。

按分类搜索示例：用户说“帮我搜索动漫 Frieren”时，Agent 调用 `jackett` 的 `search`，参数 `query=Frieren`、`group=anime`。若默认索引器已选 `acgrip`、`animetosho`，插件只会在这两个的具体索引器请求中搜索（它们在保存的分类中都属于动漫），不会请求未选中的索引器，也不会发一个未过滤的 `all` 请求；返回结果附带 `group: "anime"` 与 `groupLabel: "动漫"`。分类路由优先读取已保存的测试元数据；旧配置没有元数据时会先自动调用一次 Torznab `t=indexers&configured=true` 在内存中分类（不保存），之后仍建议在详情页测试并保存以持久化。`group` 选索引器，Torznab `category` 是该索引器内部的结果分类过滤，两者互不替代。

### `qbittorrent`

| action | 说明 | 主要参数 |
| --- | --- | --- |
| `status` | 读取 qBittorrent 版本、Web API 版本、连接状态、传输速度与默认存储目录 | — |
| `list` | 列出种子任务（按进度、速度、状态、hash、保存目录等摘要返回） | 可选 `filter`（如 `downloading`、`seeding`、`paused`、`completed`、`active`、`errored`）、`category`、`hashes`、`limit`（默认 50，最大 200） |
| `add` | 添加磁力链接或种子 URL 下载任务 | `urls`（一个或多个 `magnet:` / `http(s)` 地址，换行分隔），可选 `savePath`、`category`、`paused`（默认 false） |
| `pause` / `resume` | 暂停或继续种子 | `hashes`（多个可用逗号或 `|` 分隔，`all` 表示全部） |
| `delete` | 删除种子任务 | `hashes`；可选 `deleteFiles`（默认 false；为 true 时同时删除已下载文件，请谨慎） |

每次工具调用都会单独登录 qBittorrent，完成操作后立即注销；密码和 `SID` 会话只存在于 Host 端该次调用的内存中，不出现在参数、返回值或日志里。`list` 的 `hashes` 过滤在插件端按哈希精确匹配，传入 `all` 等同于不按哈希过滤。

### `qnap_files`

通过 QNAP File Station API 管理 NAS 文件，不需要在本地电脑安装 QNAP 客户端或 App。

| action | 说明 | 主要参数 |
| --- | --- | --- |
| `shares` | 列出当前账号可访问的共享文件夹 | — |
| `list` | 列出目录内容 | `path`（默认 `/`，根路径返回共享文件夹列表）；可选 `start`、`limit`（默认 100，最大 500）、`sort`、`dir`（`ASC`/`DESC`） |
| `search` | 在指定目录下递归搜索文件与文件夹 | `path`、`keyword`；可选 `start`、`limit` |
| `stat` | 查看路径是否存在及元数据 | `path` |
| `mkdir` | 新建文件夹 | `path`（新文件夹完整路径，如 `/media/Reports`） |
| `rename` | 重命名文件或文件夹 | `path`、`newName`（仅名称，不含路径分隔符） |
| `move` / `copy` | 移动或复制一个或多个文件/文件夹到目标目录 | `paths`（完整路径列表）、`destination`（目标目录，必须已存在） |
| `delete` | 删除一个或多个文件/文件夹 | `paths`（删除文件夹会同时删除其中内容；QNAP 可能移入回收站，请先确认） |

路径示例：`/media`、`/media/Reports`、`/docs/file.pdf`。如果传入 qBittorrent 返回的原始存储路径（如 `/share/CACHEDEV1_DATA/media/Reports`），客户端会映射为 File Station 路径 `/media/Reports`。每次调用都会单独登录 QTS，结束后注销；密码和 `SID` 只存在于 Host 端该次调用的内存中，不出现在参数、返回值或日志里。复制/移动由 QNAP 异步执行时可能返回 `taskIds`。

为避免 QNAP File Station 的会话/TCP 连接堆积问题，客户端不建立长连接、不做后台轮询或并发爆发：每个 QNAP HTTP 请求都带 `Connection: close`，所有响应体（包括注销响应）都会被完整读取或释放，并在 `finally` 中注销本次 `SID`。单次工具调用通常是 1 次登录 + 1~N 次顺序 API 请求 + 1 次注销。

## 实现说明

- Host 入口 `index.js`；Emby 客户端 `lib/emby.js`；Jackett 客户端与 Torznab 解析 `lib/jackett.js`、`lib/xml.js`（零依赖 XML 解析）；qBittorrent 客户端 `lib/qbittorrent.js`；QNAP File Station 客户端 `lib/qnap.js`；Client 入口 `client.js`（`window.__ModuleLoader__.load`，React 由 DSH 提供）。
- Emby 请求通过 `api_key` 查询参数认证；路径前缀为 `/emby/...`。
- Jackett 只使用 Torznab 接口 `/api/v2.0/indexers/<indexer>/results/torznab/api`（通过 `apikey` 查询参数认证）：搜索用 `t=search/tvsearch/...`，连接测试并读取已配置索引器用 `/api/v2.0/indexers/all/results/torznab/api?apikey=...&t=indexers&configured=true`。不调用 `/api/v2.0/indexers` 等需要 Cookie 的管理接口。
- Jackett 索引器分类在 `lib/indexer-categories.js` 中以纯函数实现（无外部依赖）：`classifyIndexer` 优先使用 Torznab caps 的标准顶层分类 ID（1000 Console、2000 Movies、3000 Audio、4000 PC、5000 TV、6000 XXX、7000 Books），再以子分类/自定义分类名称以及标题、Description 关键词补充；输出多标签分类，仅在没有任何命中时归入 `other`。`buildIndexerGroups` 生成非空分类汇总，同一个索引器 ID 会保留在它命中的每个分类中。分类结果来自 Jackett 返回的 caps 与 Description，只代表索引器声明的内容范围，不额外请求各 tracker 站点。
- `jackett` 工具的 `search.group` 在 Host 端解析：读取 `jackettIndexerMeta`（没有时先调用一次 `client.test()` 实时分类，不写入配置），把默认选择（或显式 `indexer`）与指定分类的索引器取交集，再逐个调用 `searchMany` 并合并结果；不传 `group` 时保持原有搜索逻辑。
- qBittorrent 使用官方 Web API v2：`auth/login` 表单登录换取 `SID` 会话 Cookie，再以 `Referer`/`Origin` + `Cookie` 调用 `app/*`、`transfer/info`、`torrents/info`、`torrents/add`、`torrents/pause|resume|delete`，调用结束执行 `auth/logout`。仅支持账号密码登录（已在 qBittorrent 4.4.x / Web API 2.8.x 上验证），不保存会话 Cookie。
- QNAP File Station 使用 QTS 的 File Station HTTP API：`POST /cgi-bin/authLogin.cgi`（`pwd` 为 base64 密码）取得 `authSid`；之后调用 `/cgi-bin/filemanager/utilRequest.cgi`，使用 `get_tree`（共享文件夹）、`get_list`（目录）、`search_ext`（递归搜索）、`stat`、`createdir`、`rename`、`copy`、`move`、`delete`，结束后调用 `/cgi-bin/authLogout.cgi?sid=...&logout=1`。注意必须带 `logout=1`；缺少它时 QTS 会返回 `authPassed=0` 且 SID 仍然有效。已在 QTS 5.x 上验证登录、目录列表/搜索与测试目录的创建/重命名/复制/移动/删除（测试目录已清理），不保存 SID。
- 设置 API 注册在 `/plugins/dsh-media-shelf/api/`，由 DSH `webServer` 默认的 `required` 认证保护，并且只接受 owner principal。
- 界面仅使用 `--dsw-alias-*` 主题变量，适配浅色/深色主题，无外部资源与构建步骤。

## 文件

```
dsh-media-shelf/
├── index.js              # Host：Config、设置 API、Agent 工具
├── client.js             # Client：插件详情页配置 UI
├── lib/
│   ├── http.js           # fetch 超时、错误、URL 规范化
│   ├── emby.js           # Emby REST 客户端
│   ├── jackett.js        # Jackett / Torznab 客户端
│   ├── indexer-categories.js # 索引器内容分类与汇总（纯函数）
│   ├── qbittorrent.js    # qBittorrent Web API v2 客户端
│   ├── qnap.js           # QNAP File Station HTTP API 客户端
│   └── xml.js            # 轻量 XML 解析
├── locale/{zh,en}.json   # 插件详情标题与描述
├── icon.svg              # 插件图标
├── cordis.patch.yml      # bundle patch
└── package.json
```
