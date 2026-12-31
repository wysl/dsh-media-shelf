# dsh-media-shelf · 影音架

[![License: MITNC-1.0](https://img.shields.io/badge/license-MITNC--1.0-blue.svg)](LICENSE) [![npm](https://img.shields.io/npm/v/@wysl/dsh-media-shelf.svg)](https://www.npmjs.com/package/@wysl/dsh-media-shelf)

把已有的 **Jackett**（索引器）、**qBittorrent**（下载器）、**Emby / Jellyfin**（媒体服务器）、**QNAP File Station**（文件管理）与 **MDCx**（无头刮削服务端）接入 DeepSeek Harness：在插件详情页可视化配置，并向 Agent 提供 `jackett`、`qbittorrent`、`emby`、`qnap_files`、`mdcx`、`media_shelf_health` 六个工具。

![影音架预览：媒体屏幕、书架与索引器搜索结果面板](docs/preview.svg)

## 功能

- **可视化配置**：在「插件 → 影音架」详情页内配置，不占用设置入口。五张卡片（索引器 / 下载器 / 媒体服务器 / 文件管理 / MDCx 刮削）默认折叠；密钥只显示是否已保存，不回显。
- **Jackett 分类汇总**：测试连接只调用 Torznab `t=indexers&configured=true`，读取每个索引器的标题、Description、语言、公开/私有与分类能力，并按内容汇总为分类标签：全部、动漫、电影、剧集 / 电视、音乐、书籍 / 漫画、游戏、软件 / 应用、成人、其他。同一索引器可出现在多个分类；点击卡片多选/取消，选中状态跨分类同步，已选项在顶部汇总，Description 直接显示在卡片中。
- **按分类搜索与排序**：Agent 可按 `group` 从默认索引器（或显式 `indexer`）中筛选对应分类后搜索，支持 `sort`（`seeders` / `size` / `date`）与 `freeleechOnly` 过滤；不传 `group` 则直接搜索所选索引器。
- **其余连接**：qBittorrent 支持查看状态、任务与文件列表、分类/路径管理、校验/重连与下载管理（兼容 v5.0+ `/stop` `/start`，删除磁盘文件需 `confirm=true`）；Emby / Jellyfin 支持媒体库搜索、最近入库、继续观看、推送播放与远程控制、安全刷新；QNAP File Station 支持目录浏览、搜索、空间占用、后台任务进度、新建、重命名、移动、复制与带 `confirm=true` 保护的删除。
- **MDCx 无头刮削**：通过 FastAPI HTTP API 与 WebSocket 接入 MDCx 服务端，不依赖浏览器/VNC。Agent 可查看脱敏后的配置白名单摘要、浏览 `/media` 目录（仅开放 `/media` 及其子目录）、查看自定义站点地址、触发全量/单文件刮削（必须 `confirm=true`，仅表示任务已提交，不自动重试）以及订阅一段时间的 WebSocket 日志/进度事件。`update_config` 仅允许修改白名单字段，内部 GET 完整配置后整体 PUT，不对敏感字段做部分写入；API Key 与所有敏感配置不会出现在工具返回值、日志或界面中。
- **一键体检与加密备份**：插件详情页顶部提供「全部测试」按钮（及 Agent 工具 `media_shelf_health`）并行检测全部已配置服务的连通性与延迟；「导出配置 / 导入配置」支持可选口令加密（`AES-256-GCM` + `scrypt`，零外部依赖）或明文 JSON，导入前严格校验全部字段与格式版本（`schemaVersion=3`），任何字段缺失、口令错误或格式不匹配都会拒绝整份备份，不修改现有配置。
- **持久化与安全**：非敏感配置保存在插件自己的配置条目；API Key 与密码保存在 DSH 本机凭据库（`dsh-media-shelf/<service>`），不写入配置文件、界面或工具返回值。

## 前置工具

| 类型 | 软件 | 准备 |
| --- | --- | --- |
| 索引器 | Jackett | 运行 Jackett，准备根地址与 API Key，并已配置至少一个索引器 |
| 下载器 | qBittorrent | 启用 Web UI，准备根地址、用户名与密码 |
| 媒体服务器 | Emby | 准备服务器根地址与 API Key |
| 文件管理 | QNAP File Station | 启用 File Station，准备 QTS 地址、用户名与密码 |
| 刮削服务 | MDCx | 自部署无头 **FastAPI** 镜像容器 `wysl12/mdcx-server:220250909-r3`（容器端口 `8000`，不是旧版 GUI/noVNC），准备服务根地址与 API Key；已在 MDCx 内配置媒体目录、下载器、数据源与输出/整理规则，且 `/media` 在允许访问的目录内 |

插件零外部依赖；以上软件均需自行安装、完成配置并保持运行，DSH 主机必须能访问对应地址。插件只通过 HTTP API / WebSocket 调用这些服务，不包含它们本身。

MDCx 镜像由用户自行部署（Docker / Kubernetes 均可，例如把容器端口 `8000` 映射为宿主机的 `30892`），插件不负责拉起容器、也不包含镜像本身。部署后在 MDCx 内完成媒体目录、下载器、数据源与输出/整理规则配置，并在 DSH 影音架详情页的「MDCx 刮削」卡片中填写对外可访问的根地址与 API Key（不要带 `/api/v1` 后缀）。

## 安装与配置

支持 DSH `>=0.3.0-rc.4 <0.4.0-0 || >=0.4.0-alpha.1 <0.5.0-0`（0.4 线从 `0.4.0-alpha.1` 起）。当前已在 0.3.0-rc.4 上验证；0.4.0-alpha.1 已用仅放宽引擎范围的 0.1.3 代码副本通过隔离环境的启动、Host API 与前端 bundle 加载冒烟测试，未做生产配置下的完整界面交互与写操作测试。

在 DSH「插件 → 添加插件」中选择本目录（本地目录链接），或使用 CLI：

```sh
dsh plugin --profile desktop add link:./dsh-media-shelf
```

1. 打开 DSH 侧边栏「插件」→「影音架」。
2. 展开对应卡片填写地址与凭据，建议先 **测试连接**，成功后 **保存**。
3. Jackett 测试并保存后，索引器会按分类显示在「默认索引器」下；多选具体索引器并保存，即作为 Agent 的默认搜索范围。`all` 与具体索引器互斥。旧配置首次使用分类功能时重新测试并保存一次即可。
4. MDCx 卡片填写无头 FastAPI 服务端根地址（例如 `http://192.168.10.120:30892`）与 API Key；点击「测试连接」成功后保存即可。测试会调用只读的 `/api/v1/ws/connections`，不会触发刮削或修改配置。部署镜像见上方「前置工具」。
5. 打开任意会话即可使用 `jackett`、`qbittorrent`、`emby`、`qnap_files`、`mdcx`。

也可以从 GitHub Releases 下载 `dsh-media-shelf-<version>.zip`，解压后按上述方式链接该目录。

## Agent 工具

| 工具 | 常用 action |
| --- | --- |
| `jackett` | `search`（`query`，可选 `group` / `indexer` / `limit` / `category` / `type` / `sort` / `freeleechOnly`）、`test`、`indexers`、`config` |
| `qbittorrent` | `status`、`list`、`files`、`categories`、`add`、`pause`、`resume`、`set_category`、`set_location`、`recheck`、`reannounce`、`delete`（`deleteFiles=true` 需 `confirm=true`） |
| `emby` | `search`、`item`、`sessions`、`play`、`pause` / `unpause` / `stop` / `next` / `previous` / `seek`、`refresh`、`users`、`views`、`items`、`latest`、`resume`、`seasons`、`episodes`（支持 Emby 与 Jellyfin） |
| `qnap_files` | `shares`、`list`、`search`、`stat`、`mkdir`、`rename`、`move`、`copy`、`task_status`、`disk_usage`、`delete`（需 `confirm=true`） |
| `mdcx` | `config`（脱敏白名单摘要）、`list`（`/media` 单层目录）、`sites`、`scrape`、`scrape_single`、`update_config`、`watch_events` |
| `media_shelf_health` | 并行检测全部已配置服务的连通性与响应延迟 |

**Jackett 分类搜索**：`group` 可选 `anime`、`movies`、`tv`、`music`、`books`、`games`、`software`、`adult`、`other`。例如“帮我搜索动漫 Frieren”会调用 `search { query: "Frieren", group: "anime" }`：插件读取保存的分类元数据，在默认选择（或显式 `indexer`）中取属于动漫的索引器，再逐个搜索并合并。显式 `indexer` 与 `group` 取交集，`all + group` 会在所有可用索引器中按分类筛选；不传 `group` 则直接搜索默认选择中的所有具体索引器。未保存分类元数据的旧配置会自动读取一次 Jackett 索引器信息；无匹配时返回明确错误。Torznab `category` 参数仍用于索引器内的结果过滤。

## 开发与测试

- Host 入口 [index.js](index.js)；Client 入口 [client.js](client.js)（无需构建，React 由 DSH 提供）。
- 客户端：[lib/emby.js](lib/emby.js)、[lib/jackett.js](lib/jackett.js)、[lib/indexer-categories.js](lib/indexer-categories.js)、[lib/qbittorrent.js](lib/qbittorrent.js)、[lib/qnap.js](lib/qnap.js)、[lib/mdcx.js](lib/mdcx.js)、[lib/xml.js](lib/xml.js)；备份校验：[lib/backup.js](lib/backup.js)。
- 运行测试：`node --test test/*.test.mjs`（零外部依赖，全部使用本地 mock 服务）。
- CI 在 `main` 的 push / PR 上运行测试；推送 `v*` 标签会触发 Release 工作流，自动测试、打包 zip 并创建 GitHub Release；Publish 工作流通过 npm Trusted Publishing（OIDC）将同版本直接发布到 npm，自动附带 provenance，不使用任何长效 npm token。
- 插件详情页说明位于 [docs/DETAIL.md](docs/DETAIL.md)。

## 致谢与许可证

本项目以 [MIT + NO CLAUDE License (MITNC-1.0)](https://github.com/the-shop/mitnc)（`LicenseRef-MITNC-1.0`）发布，完整许可见 [LICENSE](LICENSE)。

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
