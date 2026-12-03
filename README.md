# tophot · 潮汐

潮汐是一个自托管的新闻聚合站，收录 AI 模型、实时大数据、音乐和时事资讯。项目基于 [AIHOT](https://github.com/KKKKhazix/AIHOT)，仓库里有网站和后台源码、信源清单、提示词、数据库迁移和 Docker 配置。

## 它是怎么工作的

潮汐先排除重复条目，再用模型筛选、评分和写摘要。不同信源报道同一件事时，站内把它们归到同一个事件。自动分析和去重只处理最近 24 小时的内容，首页可以看到还有多少条待处理。

## 功能

| 功能 | 说明 |
|---|---|
| 信源 | 支持 RSS、网页列表、JSON 接口、X 账号、微信公众号和脚本推送。可给一手、媒体和个人信源分级，抓取频率会随更新情况调整。 |
| 精选 | 通过预筛的文章按同一套标准独立打两次分，再按信源级别决定是否入选。重复报道不进精选。提示词和门槛可以修改，也可以用自己的标注样本在 SelectBench 里校准。 |
| 摘要与翻译 | 生成中文标题、先讲结论的摘要和推荐理由，支持外文全文翻译。分类、标签和新闻事实单独提取；标题会检查是否提到了原文没有的公司。 |
| 事件与热点 | 事件页汇集各家报道和后续进展，时间线可按新旧排序，人工调整的归属不会被覆盖。热点按独立来源数排名，计入 X 上的讨论，并标出新上榜和近 6 小时升温的事件。 |
| 日报、周报、月报 | 每天 08:00 按规则编排日报，同一事件只写一条，有新进展才跟进。周一发周报，每月 1 日发月报，从日报汇编，模型只写总述和导读。 |
| 主题与搜索 | 可按公司、方向或内容形态配置主题。支持标题、摘要和全文搜索。 |
| 订阅与接入 | 提供精选、全部、全文和各期报告的 RSS，也支持公开 API、MCP、Agent Markdown 和 `llms.txt`。 |
| 后台 | 管理和试抓信源，诊断内容、评测精选，单独选择各步骤的模型，设置付费请求上限，查看运行记录和告警。 |

## 跑起来

从 GitHub 的 Code 菜单复制克隆地址，填入 `REPO_URL`。运行站点需要 Docker 和 Compose；用脚本生成配置需要 Node.js 24.11 或更新版本。

```bash
# 将 REPO_URL 设置为仓库的克隆地址
git clone "$REPO_URL" tophot
cd tophot
node scripts/init-env.ts
docker compose up -d --build
```

打开 <http://localhost:3000> 查看首页。后台在 `/admin`，密码在本机 `.env`。首次启动会建库并导入信源，采集和模型调用默认关闭。

需要自动更新新闻时，可以用自己部署的本地模型，也可以购买云端 API。两种方式都用 OpenAI 兼容的聊天接口，按[模型配置](docs/deploy.md#启用采集与模型)填好 `.env` 再开启采集和调用。没有 Node.js，或需要配置域名、HTTPS 和 RSSHub，见[部署文档](docs/deploy.md)。

## 把它改成你的行业

打开 `/agent` 可复制 MCP、RSS 或 API 的接入方式，页面默认显示 MCP。只会读网页的 Agent 可以从 `/api/v1/agent` 找到精选、搜索、热点、事件和各期报告的 Markdown 地址。

结构化数据在 `/api/v1/`，接口说明在 `/openapi-v1.json`。周报和月报分别在 `/api/v1/weeklies`、`/api/v1/monthlies`，追加 `/latest` 或指定一期的 ISO 周、月份即可读取。各出口使用本站的站名、链接和分类，遵守相同的撤回和全文展示规则。

可以把仓库交给代码助手，再告诉它你要看什么：

```text
请读 AGENTS.md 和 docs/customize.md，把这个站改成「法律」行业的热点站。
我关心的是：……（你想盯哪些信源，你觉得什么消息重要、什么不重要，越具体越好）。
```

换行业通常只需改 [`site/`](site/) 和 [`industry/`](industry/) 下的配置：

| 文件 | 改什么 |
|---|---|
| `site/site.ts` | 站名、行业词、首页文案、关于页 |
| `industry/taxonomy.ts`、`industry/topics.json` | 分类、标签、主题 |
| `industry/sources.json` | 首次启动时导入的信源 |
| `industry/prompts/` | 精选标准和写作要求 |
| `industry/selection.ts` | 入选门槛 |
| `site/models.ts` | 每一步默认用哪个模型（不改也行：都用 `.env` 里配的那一个） |
| `site/brand/`、`site/pages/`、`site/public/` | 图标与 Logo，使用规则和隐私说明，`robots.txt` 这类原样发布的文件 |

调整评分标准（`industry/prompts/selection-score.md`）前，先用 `scripts/eval-selection.ts` 跑一遍自己标注的样本。看哪些报道被漏选、哪些被误选，再决定改评分标准还是改门槛。做法见[精选与校准](docs/selection.md)。

## 文档

| 文档 | 内容 |
|---|---|
| [把它改成你的行业](docs/customize.md) | 站名、分类、主题、信源、提示词、门槛、模型、品牌，一步一步来 |
| [信源](docs/sources.md) | 六种信源怎么配，分级和全文，外部推送接口 |
| [精选与校准](docs/selection.md) | 一条资料怎么变成精选、怎么编进日报周报月报，怎么用自己的样本校准 |
| [事件归组与关系评测](docs/grouping.md) | 事件关系怎么判断，怎么用自己的 pairwise gold set 评测 |
| [部署](docs/deploy.md) | Docker、域名和 HTTPS、中国大陆、更新、备份、花多少钱 |
| [架构](docs/architecture.md) | 三个进程、几条不变的规则、目录、对外出口 |

技术栈：Node.js 24 · TypeScript · React Router（服务端渲染）· Fastify · PostgreSQL · pg-boss · Tailwind CSS · Docker Compose。

## 风险声明

模型可能漏掉重要新闻、写错数字，或把两件事归到一起。引用摘要、翻译或评分之前，请核对原文；不要仅凭站内内容作投资等重要决策。

使用云端 API 时，后台调用可能产生费用，待处理的文章内容也可能发给服务商。开站前请核对计费规则、数据处理条款和信源授权。具体做法见[部署风险](docs/deploy.md#风险声明)。

## 交流与贡献

潮汐的问题请反馈到本仓库。修改代码可参考 [贡献说明](CONTRIBUTING.md)，安全问题按 [安全说明](SECURITY.md) 私下报告。

## 许可

代码采用 [MIT 许可证](LICENSE)。上游署名和字体许可见 [NOTICE](NOTICE)。采集到的文章和图片不随代码授权。
