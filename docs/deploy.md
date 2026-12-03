# 部署

## 用 Docker（推荐）

需要 Docker 和 Compose。建议在至少有 2 核、4 GB 内存的机器上构建镜像。从 GitHub 的 Code 菜单复制克隆地址，填入 `REPO_URL`。

```bash
# 将 REPO_URL 设置为仓库的克隆地址
git clone "$REPO_URL" tophot
cd tophot
node scripts/init-env.ts
```

`init-env.ts` 会生成 `.env` 并填入随机密码和签名密钥，需用 Node.js 24.11 或更新版本运行。机器上没有 Node.js，可以在容器里运行同一个脚本：

```bash
docker run --rm --user "$(id -u):$(id -g)" \
  --mount "type=bind,source=$PWD,target=/app" -w /app \
  node:24-trixie-slim node scripts/init-env.ts
```

如果想手工配，在尚无 `.env` 时运行 `cp .env.example .env && chmod 600 .env`。用 `openssl rand -hex 32` 分别生成 `ADMIN_PASSWORD`、`SESSION_SECRET`、`IMG_PROXY_SIGN_SECRET` 和 `POSTGRES_PASSWORD`。数据库密码用十六进制字符，写进 Compose 的数据库 URL 时无需再转义。

第一次先确认站点能启动。保留 `COLLECT_ENABLED=false` 和 `MODEL_CALLS_ENABLED=false`，此时不用填模型密钥。

```bash
docker compose config -q
docker compose up -d --build
docker compose ps -a
curl -fsS http://127.0.0.1:3000/api/health
```

站点默认只在宿主机的 `127.0.0.1:3000` 开放。访问 <http://localhost:3000>，用 `.env` 中的 `ADMIN_PASSWORD` 登录 `/admin`。

默认会启动五个容器：`db` 运行 PostgreSQL 17，`setup` 迁移数据库并导入信源，成功后以状态码 0 退出。`api`、`worker` 和 `web` 持续运行。`worker` 负责采集、模型处理和定时任务，`web` 通过 HTTP 读取 API。后端凭据和数据卷不交给 `web`。新部署使用 `tophot` 项目和独立的数据卷；更新已有实例前，先核对项目名和数据卷。

### 启用采集与模型

用自己部署的本地模型，或购买云端 API。两种方式都需要支持 OpenAI 兼容的聊天接口。在本机 `.env` 填写：

- `LLM_BASE_URL`：模型 API 的基础地址，包含服务要求的版本路径（如 `/v1`）。程序会自行追加 `/chat/completions`。
- `LLM_MODEL`：服务端提供的模型 ID。
- `LLM_API_KEY`：你给本地服务设置的密钥，或云服务商签发的 API Key。程序要求这一项非空。若本地服务不校验凭据且只在受控网络中使用，可以填非空占位值；占位值不会给服务加上鉴权。

购买云端 API 时，填写服务商给出的 HTTPS 接口地址。本地模型和站点直接跑在同一台机器上时，可以用 `127.0.0.1`。用 Docker 部署站点时，容器里的 `127.0.0.1` 指向容器自己，`api` 和 `worker` 要填能访问模型服务的地址。

- 模型跑在 Docker Desktop 的宿主机上时，用 `host.docker.internal`。
- Linux Docker Engine 上，模型若与站点在同一容器网络内，用模型服务的容器地址。模型若在宿主机上，可给 `api` 和 `worker` 添加 `host.docker.internal:host-gateway` 的 `extra_hosts` 映射。确认服务对容器可达，只向需要访问的机器开放。

若服务不接受模板里的额外参数，将 `LLM_EXTRA_JSON` 留空。不支持 JSON 模式时设 `LLM_JSON_MODE=false`，模型仍需按提示输出可解析的 JSON。

确认[费用和数据风险](#风险声明)后，把 `COLLECT_ENABLED` 和 `MODEL_CALLS_ENABLED` 都设为 `true`，运行 `docker compose up -d` 加载新配置。

先跑一个 `worker`，保留 `LLM_CONCURRENCY=1` 和 `LLM_MIN_INTERVAL_MS=5000`。看后台的用量和错误，再决定是否调快。每个 `worker` 按接口地址单独限流。同一接口返回 429 或 5xx 后至少暂停 60 秒；如果 `Retry-After` 或 `retry_after` 要求等更久，就按更长的时间等。

### 可选服务

- Cloudflare Tunnel：在 Cloudflare 中创建远程管理隧道，将域名的源站设为 `http://web:3000`。本机 `.env` 填 `CLOUDFLARE_TUNNEL_TOKEN`、公开的 `SITE_URL=https://example.com` 和 `TRUST_PROXY=true`，执行 `docker compose --profile tunnel up -d --build`。
- RSSHub：用 `openssl rand -hex 32` 生成 `INGEST_TOKEN`，填入 `.env`。执行 `docker compose --profile rsshub up -d --build`，再在宿主机运行 `python3 scripts/rsshub-push.py --loop 180`。脚本只从已配置的 RSSHub 路由读取内容并推送给站点。要改站点或 RSSHub 的访问地址，分别设置 `TIDE_SITE`、`RSSHUB_BASE`。RSSHub 使用单独的出网服务时，填 `RSSHUB_PROXY_URI`。

将 `SITE_URL` 设为读者实际访问的地址，RSS、分享链接、站点地图与 MCP 都使用它。

### 在中国大陆的服务器上

- 构建时 npm 走国内镜像：`docker compose build --build-arg NPM_REGISTRY=https://registry.npmmirror.com`，然后 `docker compose up -d`。
- 拉取 Docker 镜像慢，先给 Docker 配置镜像加速。
- 服务器不能直连海外信源时，可把出网服务的地址填入 `EGRESS_PROXY_URL`。它只用于抓取信源和图片，不影响模型请求。
- 对外提供网站服务需要先完成 ICP 备案，备案号填在 `site/site.ts` 的 `icp`。

### 队列与数据保留

自动分析和去重只处理最近 24 小时的内容。没有原文日期时，以首次收录时间为准。任务开始时、拿到模型调用名额后，都会检查是否已过期。过期的去重任务结束确认，已公开的条目仍可在“全部动态”查看，不再加入精选或触发去重告警。已有精选和人工归属照常保留，管理员仍可主动重评或重归组。

归组和摘要队列各自串行。分析任务的执行期限为 20 分钟，启动时会同步旧队列的设置。监控从已有调用记录判断模型状态，不额外发请求。

分析队列每 5 分钟刷新等待任务的优先级，先处理最近 6 小时的内容，再处理 6 到 24 小时的内容。人工重评和正在运行的任务不动，也不会改动重试时间和次数。

信源的固定抓取周期写在 `config._aihot.pinnedInterval`。修改源码清单不会覆盖数据库里的来源。`node scripts/sync-source-policies.ts` 默认只预览，加 `--apply` 才同步，`--add=id1,id2` 用于补建指定来源。已有停用状态、其他配置和手工固定周期保留，脚本会列出冲突。

每小时分批清理数据。已拒绝、跳过或放弃处理的内容保留 30 天，普通已完成的内容保留 90 天；精选、报告引用、最新事件摘要和人工修改会保留。系统保留已清理文章的去重标识，避免再次入库。模型回执保留计费与审计元数据，完成响应和已结束尝试超过 90 天后分别归档、清理；`pending`、`received`、`unknown` 和自动放行记录不动。升级前可按下文的“更新”一节预览清理范围。

### 配域名和 HTTPS

先把域名解析到服务器，然后在 `.env` 里设置：

```bash
SITE_URL=https://example.com
SITE_DOMAIN=example.com
PORT=127.0.0.1:3000        # 3000 端口只给本机的 Caddy 用，不直接对外
TRUST_PROXY=true           # 访客地址从 Caddy 转来的请求头里读
```

再用带 HTTPS 的方式启动，Caddy 会自动申请和续期证书：

```bash
docker compose --profile https up -d --build
```

已有 Nginx 时，可以用它作为 HTTPS 入口，把请求转发给 `http://127.0.0.1:3000`，不必再启动 Caddy。转发时加上 `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`，并在 `.env` 中设 `TRUST_PROXY=true`。`SITE_URL` 填读者实际访问的地址，RSS、分享图和 MCP 会用到它。

MCP 默认接受 `SITE_URL` 的主机以及 `localhost`、`127.0.0.1`、`[::1]`。额外主机用 `MCP_ALLOWED_HOSTS` 配置，以逗号分隔，例如 `extra.example:8443,[2001:db8::1]`。主机名不区分大小写，IPv6 必须加方括号；可带 0–65535 的十进制端口，匹配时忽略端口。包含路径、用户信息或非法端口的配置不会生效。`127.1` 等别名需要明确列入；此配置只影响 Host 校验，不扩大浏览器 Origin 许可。

### 更新

2026-10-22：新增数据保留模块及迁移 `0058_data_retention_identities.sql`。迁移只创建去重身份表，不删除已有数据。API 和 Worker 必须同时更新，以便所有采集入口检查已清理身份；网页无需重建。每小时第 15 分钟分批清理旧资料，每批最多 500 篇，每次最多 20 批，跨批处理时间上限约 2 分钟；未处理完的候选下一小时继续，运行结果记录剩余数量。完成模型原始响应、已结束调用明细保留 90 天；按小时最多处理各 1,000 条。成功抓取日志与热度快照保留 30 天，失败抓取日志保留 90 天。删除旧文章也会删除其修订、分析、翻译、自动关系及相关派生数据，包含引用该文章的已被新版取代的事件摘要；最新摘要、精选及其历史、报告及其修订引用、人工修改和在途任务受保护。公开的普通历史文章超过 90 天后可能不可访问。

部署前备份，再运行 `node scripts/retain-data.ts` 预览；`--apply --limit=100` 仅执行受限的一批。PostgreSQL 通常会复用删除后空出的空间，文件大小不会马上缩小。精选档案、审计元数据和去重身份仍会增长。

2026-10-18：移除体育、娱乐分类及中国体育、NBA、国内影视娱乐主题，同步移除本地信源清单和收录规则。线上对应专用来源停用并隔离，相关历史内容撤下公开展示，原始资料、分析和审计记录保留。综合新闻来源继续使用，体育娱乐旧文单独撤回；不重评历史资料或调用模型探活。

先按下节备份数据库。构建完成后停止旧服务，再运行迁移和新版服务：

```bash
git pull
docker compose build
docker compose stop api worker web
docker compose run --rm setup && docker compose up -d
```

迁移成功后再启动服务；迁移失败时先查看错误，不要继续启动。使用 HTTPS 配置的站点继续保留 `--profile https`。旧的 API 和 worker 要在迁移前停下：迁移可能删表删列，旧代码还在跑会出错；正常关闭 worker 会等进行中的付费调用收尾（最长三分多钟）。非 Docker 部署也按“备份、构建、停止 API/worker/web、迁移（`scripts/migrate.ts`）、种子数据（`scripts/seed.ts`）、启动”的顺序更新。

新迁移遇到长期占锁会报出文件名和等待超时，先处理占锁事务，再重跑 setup，不要跳过迁移或改写迁移账本。并发索引创建中断可能留下无效索引：核实报错中的对象后，用 `DROP INDEX CONCURRENTLY <索引名>` 清理该失败索引再重跑；有效但定义不同的同名索引须先核对差异。这些保护不改变上述 Docker 更新顺序，跨旧版本升级仍可能执行历史上的破坏性迁移。

分享图预热现在直接复用后端渲染器，不再请求固定的本机端口。Docker Compose 已移除没有代码读取的 `LOCAL_ROUTER_URL`；自行维护的 Compose 文件也可以删去该项。分享图地址、格式和缓存约定保持不变。

#### 公开出口的更正、撤回与缓存（2026 年 10 月 4 日）

公开接口版本仍是 4.0.0，不需要增加环境变量或修改站点配置。迁移 `0056`、`0057` 创建并收集公开列表的查询统计，不删除数据，也不重写已有内容。

- **往期报告仍需重新验证**：日期、周和月份确定的是哪一期，不代表内容永久不变。报告保留出刊时写下的标题和摘要，来源名和引用时间跟随当前公开资料；已撤回的引用及依赖它的导读、封面不再分发。保留报告副本的客户端在 `Cache-Control` 到期后带 `If-None-Match` 重新请求。
- **站点入口或 CDN 开了缓存时，检查缓存规则**：公开网页、导航数据、API、RSS、条目 Markdown、报告分享图和站点地图都按应用返回的缓存期限处理。不要延长缓存期限、到期后继续返回旧内容，或在发送旧响应时重新计时。避免入口和 CDN 同时缓存动态内容。更新时清理上述路径的缓存，也别漏掉 `/api/v1/agent` 和 `/openapi-v1.json`；这两份说明的缓存五分钟到期，也需要重新验证。应用不会替站点清理这些缓存。
- **站点地图重建失败时不再无限沿用旧文件**：进程、磁盘副本和 HTTP 响应共用原来的五分钟期限，过期且无法重建时返回 `503` 和 `Retry-After`。MCP 继续使用 `no-store`；API 和 Agent 内容到期后重新验证。

#### 社区修复与新资料的时间规则（2026 年 10 月 4 日）

公开接口版本仍是 4.0.0。迁移 `0055` 并发建立索引，避免阻塞正常读写。

- **首次导入之后不再收信源的存档**：以前新信源首次导入后，第二次抓取会把订阅里剩下的旧条目全部当历史内容收进来，逐条付费分析（示范源一次就有上千条）。现在之后的抓取只收发布时间在信源加入前 48 小时以内或之后的条目；没有日期的照收，X 账号不受影响，见 [信源](sources.md) 的“旧文不刷屏”。升级前已经收进来的旧条目按原文时间归档，不进“今天”和日报，分析也早已跑完，不用处理。
- **没有可信发布时间的新资料先不公开**：先不进公开列表、精选、报告、热点和推送，从原信源或原文页读到日期后再判断新旧。日期未知时，文章页、结构化数据和 Agent Markdown 标“收录时间”，RSS 不写 `pubDate`；OpenAPI 注明事件时间线和日报快讯的 `publishedAt` 这时是收录时间。
- **推理模型的额度改成明确配置**：默认模型设 `LLM_REASONING_TOKENS`，具名模型在 `site/models.ts` 写 `reasoningTokens`。原来只有名字以 `-think` 结尾的具名模型会多给 4000，这个做法去掉了；自己加过这类模型的，补上 `reasoningTokens: 4000` 才保持原来的额度。推理模型把额度用光时，报错会写明 `finish_reason=length` 和该改哪一项。
- **`site.ts` 多了几项**，自己改过的站合并时对照新文件补上：
  - `EDITION_TIMES`、`EDITION_WHEN`：日报、周报、月报的出刊时间，原来写死在代码里；排程、日报的时间窗口、缺期告警和提到时间的文案都读它。`public/` 里的文件用占位 `{{dailyTime}}`、`{{weeklyTime}}`、`{{monthlyTime}}`。
  - `ITEM_COPY`：推荐理由叫什么，网页和分享图上显示不显示评分。
  - `REPORTS.descriptions`、`entry`、`metricUnits`、`shareUnit`：报告页面的描述和版面上的说法。
  - `ABOUT`、`CARDS` 里提到出刊时间和推荐理由的文案改成引用上面几项。
  - `DEPLOYMENT.directImageHosts` 改名为 `directFetchHosts`，采集和图片共用这份直连名单。
- **公开接口按类别筛选按 `PUBLIC_CATEGORIES` 走**：API、RSS 和 MCP 的 `category` 取所有在公开接口里算作这一类的类别。不合并分类的站（默认就是），按 `tip` 查不再带出观点；没有 `tip` 类别的行业也能通过类型检查。
- **JSON 接口里不带时区的时间**（如 `2026-09-30 17:43:58`）按信源的 `publishedAtUtcOffset` 读，默认 `+08:00`。以前按服务器时区读，Docker 里是 UTC，所以已有这类信源的新条目时间会提前 8 小时，变成正确值。
- **文章页日期使用同一来源时区**：详情页补日期与正文提取先用 `detail.publishedAtUtcOffset`，未设则继承信源的 `publishedAtUtcOffset`，再默认 `+08:00`。此修复作用于后续采集和补日期，不批量重写已有发布时间。
- **RSS**：声明了 `summaryIsBody` 的信源，摘要不论长短都当正文（Atom 的 `summary` 也算）；没有网页的播客单集，原文链接改为音频或视频文件，不再去抓网页。
- **迁移避免阻塞读写**：新迁移每个文件只放一条允许在线执行的语句，不整表回填或重写，建索引用 `CREATE INDEX CONCURRENTLY IF NOT EXISTS`；CI 用 `scripts/check-migrations.ts` 检查。统计维护只针对明确表和列，规则见 [架构](architecture.md#数据库迁移)。
- **修复**：信源请求成功却漏掉日期、标题或正文时会补全并记进信源健康；YouTube 视频页不再被当成图片；MCP 请求有大小上限，错误日志去掉凭据；桌面侧栏放大后显示细滚动条；测试按每一步实际的提示词认请求、从 `industry/selection.ts` 读门槛，换行业改写提示词和门槛后不再误报，架构测试在 Windows 上也能判对。

#### 站点文件搬进 `site/`（2026 年 10 月）

公开接口没有变化，版本仍是 4.0.0。

- **站点自己的文件从 `industry/` 搬到了 `site/`**：`site.ts`、`models.ts`、`brand/`、`pages/`、`public/`、`changelog.json`。`industry/` 只留行业知识：`taxonomy.ts`、`topics.json`、`sources.json`、`prompts/`、`selection.ts`。自己改过这些文件的，合并时把改动挪到 `site/` 下的同名文件。
- **`site.ts` 多了几项**，都可以不填：`SITE.github`、`SITE.llmsIntro`、`SITE.rootIcons`，`POLICY.terms.license`、`POLICY.terms.headers`，`ABOUT.termsAnchor`（二维码卡片可以写 `alias`），以及 `ACCESS`、`ADMIN`、`DEPLOYMENT`、`FEED_COPY`、`PUBLIC_CATEGORIES`，说明见 [把它改成你的行业](customize.md)。
- **`DEPLOYMENT.requiredSecrets`** 是生产 API 启动时额外检查的凭据清单，默认空；基本会话、图片签名和管理员登录校验仍然生效。只有你的部署要求某个可选集成必须配置时才填写。
- **只属于你这个站的功能可以做成模块**：放进 `modules/<名字>/`，在 `site/modules/` 的清单里启用，见 [架构](architecture.md) 的“模块”。框架本身不带模块。
- **Agent 接入页默认打开 MCP**，页面列出 MCP、RSS 和 API 三种接入方式。Agent Markdown 接口仍在 `/api/v1/agent`，可从页面下方“Agent 使用说明”进入。
- **从原站取图的流量可以设上限**：`IMGPROXY_UPSTREAM_MB_PER_MINUTE`、`IMGPROXY_UPSTREAM_GB_PER_DAY`（或 `site.ts` 的 `DEPLOYMENT.imageUpstreamBudget`），默认不限。
- **修复**：同样的数据每次给出同样的字节（排序遇到并列时补上唯一的次序，API 和 RSS 的 ETag 不再无故变化）；网页转给 api 的请求不再带上逐跳头，`Connection: close` 不再让下一个 POST 失败；`llms.txt` 的接入方式按实际数，不再写成四种。

#### 升级到公开接口 4.0.0

- **模型榜、Codex 重置监控和主题页的大事记不再是框架的一部分**，只留在 AIHOT 上。页面（`/leaderboard`、`/codex-reset`）、接口（`/api/v1/codex-resets`、`/api/v1/codex-resets/recent`、`/api/v1/agent/codex-resets`）和 MCP 工具 `<前缀>_get_codex_resets` 都去掉了，MCP 和 `/openapi-v1.json` 的版本号升到 4.0.0。迁移 `0053` 删掉它们的表（`lb_*`、`monitor_*`、`fx_rates`）和设置，定时任务及其执行队列在 worker 启动时自动撤掉，后台运行记录继续保留；要留这些数据的，升级前先备份。公司主题页的标志改成公司名的首字母。
- **行业包有几处变化**，自己改过 `industry/` 的站，合并时对照新文件补上：
  - `site.ts` 多了 `topicsTitle`、`feedbackExample`、`keywords`、`since`、`interfaceVersion`、`POLICY`（使用规则和隐私说明两页的名字与简介、X 帖子算不算全文）、`ABOUT.description`、`ABOUT.sourcesFallback`、`AGENT`、`REPORTS`、`ALERTS`、`SOURCE_DEFAULTS`、`COMMUNITY_FEEDS`、`CARDS`；作者块的两张二维码卡片加了 `kind`，`ABOUT.copyright` 改成反馈页链接前后的两段。
  - 新增 `models.ts`：具名的模型和每一步默认用哪个，原来写在代码里。
  - 网页左上角的标志从 `apps/web/app/components/Logo.tsx` 搬到 `industry/brand/Logo.tsx`。
  - 新增 `public/`：`robots.txt`、`manifest.webmanifest` 原来在代码里生成，OpenAPI 说明原来在 `reference/`，现在都是这里的文件。原来填了 `contactEmail` 就会生成的 `/.well-known/security.txt`，现在要自己放一份 `public/.well-known/security.txt`。
  - 删掉了 `features.ts`、`chronicle.ts` 和 `chronicles/`；`topics.json` 里的 `orgNames`、`leaderboardProvider`、`chronicleTerms` 不再使用，可以删掉。
  - `taxonomy.ts` 的类别可以写 `feedLabel`（分类 RSS 标题里的名字，示例站用“AI 模型”这样的说法）和 `publicAs`；`ENTITIES` 加了几家公司。
- **推送接口的限流可以设置**：`INGEST_RATE_LIMIT` 决定每个客户端每分钟能请求 `/api/ingest/items` 多少次。Docker Compose 默认是 10 次，非 Docker 部署默认不限。站点入口没有限流时，请在 `.env` 里设上。
- **不再使用的环境变量**：`ARTIFICIAL_ANALYSIS_API_KEY`、`MONITOR_MODEL`，可以从 `.env` 删掉。

#### 升级到公开接口 3.0.0

- **安全阀默认关**：`COLLECT_ENABLED`、`MODEL_CALLS_ENABLED` 只有写成 `true` 才打开，没写就是关。用 `scripts/init-env.ts` 生成的 `.env` 已经有这两行；自己写的 `.env` 没有的话要补上，否则升级后不再采集、不再调用模型。
- **周报月报接口换了形状**：`/api/v1/weeklies`、`/api/v1/monthlies` 的列表和每一期都带 `periodStart`、`periodEnd`，正文改成 `sections[]`（每栏 `label`、`summary`、`items`），不再有 `title`、`themes`，列表的 `limit` 最多 60。读这两个接口的程序要跟着改；MCP 和 `/openapi-v1.json` 的版本号随之升到 3.0.0。
- **精选的机器出口每条新闻一条**：API 的 `mode=selected`、同步接口和精选 RSS 里，同一条新闻只留代表报道，其他报道以 `remove` 出现在同步的变更里（`mode=all` 里还在）。升级前已经入选的旧报道不会被重新整理，等这条新闻再有报道发布时才归并。
- **精选要等去重确认**：分数够了的资料，要等归组确认它不是精选里已有新闻的重复、带来了新信息，才进精选；确认之前只在“全部动态”。归组用的模型回答不合格式时会停在那里，后台“运行”页能看到。
- **一手只看分级**：`T1` 就是一手，`first_party` 不再单独设置；以前单独标成一手的 `T1_5`、`T2` 信源不再算一手，要算就改成 `T1`。
- **行业包多了几项**：`taxonomy.ts` 新增 `RELEASE`、`PLAIN_TERMS`，评论类的类别标 `commentary: true`，`ENTITIES` 可以写 `otherNames`，`CATEGORY_BY_ITEM_TYPE` 不再使用。已经换成别的行业的站，合并时对照 [把它改成你的行业](customize.md) 补上。
- **主题只读 `industry/topics.json`**：迁移会删掉数据库里的 `topics` 表。只改过数据库、没改文件的主题，升级前先写进文件。公司主题只看 `entityId`，`related` 不再使用。
- **日报不再调用模型**：日报按规则编排，周报月报从日报汇编，模型只写总述和栏目导读；已经出过的各期不重写。
- **提示词有改动**：`industry/prompts/` 里的 `structure.md`、`group-*.md`、`story-digest.md`、`report-period.md` 换成了新的写法，`report-daily-lead.md` 删掉了，新加了 `report-period-sections.md`。改过这些提示词的，对照着把自己的改动搬过去。
- **删掉的脚本**：`scripts/delete-sources.ts`、`scripts/regroup-events.ts`、`scripts/enqueue-analysis.ts`。不要的信源在后台暂停；单篇的重新评估、重新归组在后台内容页。
- **3.x 的 `/agent` 默认打开 Agent Markdown**，MCP 的接入说明在 `/agent?tab=mcp`；当前接入页见上方“站点文件搬进 `site/`”。
- **飞书内容群只推 `T1`、`T1_5` 信源的精选。**

### 管理员会话与配置变更

会话绑定迁移排在 `0041`。此前已试用会话绑定迁移的数据库可直接升级，已有列和绑定会被保留，无需手动修改迁移记录。

会话绑定登录方式、登录时的管理员凭据或飞书身份。升级到会话绑定版本后，未绑定的旧会话需要重新登录。修改管理员密码、飞书管理员名单或会话密钥后，应重启所有 API 进程，使它们加载相同的新配置；只编辑配置文件不代表正在运行的进程已生效，混用旧代码或旧配置的进程不能提供统一撤权。

有效配置改变后，密码会话不再接受旧密码的授权，飞书会话按登录时实际取得的 union ID 或邮箱检查当前名单（两者任一仍获授权即可）。停用飞书登录应用或更换应用 ID 会使飞书会话失效；只轮换同一应用的 secret 不会使仍获授权的飞书会话退出。轮换或移除 SESSION_SECRET 会使两种会话都失效。

鉴权时确认失效的会话会被删除，恢复旧配置也不会让它复活。系统不记录全局凭据变更历史：某次配置变化若从未被进程加载，或在恢复前从未被会话检查观察到，不能据此追溯撤销会话。

### 备份

在 `.env` 里配置 `DB_BACKUP_STORE_*`（任何 S3 兼容的对象存储），每天 04:10 自动备份到那里。一次完整备份包含同一时间戳的数据库 `.dump` 和文件 `aihot-files-*.tar.gz`：文件包保留 `uploads/` 以及仍存本地的 `feedback-screenshots/`，不包含图片缓存或本地备份目录。已经转发到飞书的图片只保留数据库中的外部引用，文件包不保存飞书上的图片。

恢复时同时取回这一对文件：使用与数据库版本兼容的 `pg_restore` 将 `.dump` 恢复到空数据库，再把文件包解压到数据目录根目录（Docker 中为 `/data`，非 Docker 使用 `AIHOT_DATA_DIR`，默认 `.data`），保留包内的子目录结构，并确保运行进程可读取这些文件。只恢复数据库不能找回仍由 `local:` 引用的反馈截图；旧备份中没有包含的文件也无法凭数据库引用恢复。

下面的手动导出只包含数据库，不包含上述附件目录：

```bash
docker compose exec -T db pg_dump -U aihot aihot | gzip > myhot-$(date +%F).sql.gz
```

数据都在三个 Docker 卷里：`db`（数据库）、`data`（上传的图片、图片缓存、本地备份）、`caddy`（证书）。`docker compose down` 不会删除它们；`docker compose down -v` 会。

### 看日志

```bash
docker compose logs -f --tail 100 api worker web
```

后台的“运行”页能看到每个定时任务最近的结果，“信源”页能看到每个信源的抓取状况。

## 花多少钱

每篇进入分析的文章先预筛一次，通过后还要评分两次、提取结构、写标题和摘要。有相近报道时会调用模型判断事件关系；事件综述、周报月报的导读和精选全文翻译也可能用到模型。日报按规则编排，不调用模型。

用量取决于信源更新得多快、有多少文章通过预筛。先开少量信源，在后台“模型与评测”看各步的请求次数和输入、输出 token 数，再按服务商的价格估算费用。本地模型也会占用算力。X、公众号和 Jina 等付费采集服务默认不启用，使用时另计费用。

后台“设置 → 付费请求上限”可以按服务限制每分钟、每小时、每天的请求次数，填 0 会停用该服务。这些是请求次数上限，不能代替账单限额。服务商支持费用上限或用量告警时，也在服务商后台设好。

## 风险声明

站内摘要、翻译和事件归组可能出错。读者引用前应核对原文，部署者也应抽查自动发布的内容，发现错误及时更正或撤回。站内内容不应成为投资等重要决策的唯一依据。

使用云端 API 时，模型请求可能包含文章正文和摘要。接入前确认服务商会不会留存请求、如何使用这些数据。未经授权，不要把私密材料或个人信息发给第三方。密码和 API Key 只留在部署环境，不提交 `.env`，也不要把数据库或未鉴权的模型端口暴露到公网。

能公开阅读的文章也可能限制抓取和再分发。开站前核对信源条款；默认展示摘要和原文链接，得到许可再开启全文展示或分发。软件按 [MIT 许可证](../LICENSE) 原样提供，采集、发布和运行费用由部署者负责。升级或调整清理策略前，先备份并确认可以恢复。

## 不用 Docker

需要 Node.js 24.11 以上和 PostgreSQL 16 或 17，系统用 Linux 或 macOS；Windows 上请在 WSL2 里运行，或者用上面的 Docker 方式。

```bash
npm ci
node scripts/init-env.ts
createdb myhot
```

在 `.env` 里加上：

```bash
DATABASE_URL=postgres://你的用户名@127.0.0.1:5432/myhot
API_BASE_URL=http://127.0.0.1:3001
```

然后：

```bash
node --env-file=.env scripts/migrate.ts
node --env-file=.env scripts/seed.ts
npm run build -w @aihot/web

node --env-file=.env apps/api/src/main.ts          # 接口，3001 端口
node --env-file=.env apps/worker/src/main.ts       # 后台任务
cd apps/web && NODE_ENV=production node --env-file=../../.env server.ts   # 网页，3000 端口
```

三个进程要一直运行，生产环境用 systemd 或 pm2 守护。停止 worker 时至少给它 210 秒（systemd 的 `TimeoutStopSec`、pm2 的 `kill_timeout`），让进行中的付费调用收尾；被提前杀掉的调用结果不明，要等至少半小时自动放行后才会重试。

开发时用带热更新的方式：`npm run dev:api`、`npm run dev:worker`、`npm run dev:web`。开发时想免登录进后台，在 `.env` 里设 `DEV_AUTH_ROLE=admin`（生产环境会拒绝启动）。
