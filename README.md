# tophot · 潮汐

聚合 AI 模型、实时大数据、音乐和时事资讯的自托管热点站。基于 [AIHOT](https://github.com/KKKKhazix/AIHOT) 框架定制，仓库包含网站、后台、采集和分析任务、信源与提示词、数据库迁移及 Docker 配置。

## 它是怎么工作的

信源内容经过判重、预筛、两轮评分和摘要后，按事件归组。热点按独立来源计数，日报从入选内容编排，周报和月报从日报汇编。自动处理优先覆盖最近 24 小时，首页显示处理进度。提示词和评分门槛可独立调整。

## 你会得到什么

| | |
|---|---|
| **六种信源** | RSS、网页列表、JSON 接口、X 账号、微信公众号，以及你自己脚本推送进来的内容。信源分级（官方一手 / 媒体个人），抓取频率按产出自动调整 |
| **精选** | 预筛，同一份评分标准独立打两次分，再按信源分级的门槛决定入选；同一条新闻只占一条，换个说法的重复不进。提示词和门槛全部公开，全部可以改；用你自己标注的样本在 SelectBench 里校准 |
| **写作** | 中文标题、答案先行的摘要、推荐理由，外文全文翻译；分类、标签和新闻事实单独抽取；防止模型把原文没提到的公司写进标题 |
| **聚簇** | 不同来源报道的同一件事聚成一个事件，后续进展挂在同一个事件下，事件页有综述；进展和报道时间线可一起切换“最新在前”或“最早在前”；人工改过的归属不会被覆盖 |
| **热点** | 按事件算热度：独立来源越多越靠前，X 上的讨论也算进来；和 6 小时前比，涨得快的标上升，新出现的标“新” |
| **日报、周报、月报** | 每天 08:00 出日报，按规则编出当天要闻：一件事一条，报过的事只在有新进展时跟进，不调模型。每周一出周报、每月 1 日出月报，从日报里汇编，模型只写总述和栏目导读 |
| **主题与搜索** | 公司、方向、内容形态三类主题页；标题摘要搜索和全文相关搜索 |
| **给 Agent 用** | RSS（精选、全部、全文、日报、周报、月报）、公开 API、MCP、Agent Markdown、`llms.txt`，同一份内容给人看也给 Agent 用 |
| **后台** | 信源管理与试抓、内容诊断、精选评测、每一步单独换模型、付费服务的预算熔断、运行记录与告警 |

## 跑起来

在 GitHub 仓库的 **Code** 菜单复制克隆地址。需要 Docker 与 Compose，初始化配置的命令使用 Node.js 24.11 或更新版本。

```bash
# 将 REPO_URL 设置为仓库的克隆地址
git clone "$REPO_URL" tophot
cd tophot
node scripts/init-env.ts
docker compose up -d --build
```

首页在 <http://localhost:3000>，后台在 `/admin`，管理员密码在本地 `.env`。初次启动会建库和导入信源。配置自己的模型地址、模型 ID 和密钥后，可打开采集和模型开关。仅有 Docker 的初始化方式，以及 WorkBuddy、HTTPS、Cloudflare Tunnel 和 RSSHub 的部署示例见 [部署文档](docs/deploy.md)。

## 把它改成你的行业

部署后打开 `/agent`，可以复制 MCP、RSS 或 API 的接入方式（默认打开 MCP）。只支持网页读取的 Agent 可用页面下方“Agent 使用说明”链接，从 `/api/v1/agent` 开始，那里列出精选、搜索、热点、事件、日报、周报和月报的 Markdown 地址。结构化数据用 `/api/v1/`，周报与月报在 `/api/v1/weeklies`、`/api/v1/monthlies`，追加 `/latest` 或一期的 ISO 周、月份即可读取；接口契约在 `/openapi-v1.json`。这些出口共同遵循文章撤回与全文许可，站名、链接和分类取自你的行业配置。

最省事的办法：打开你的 Agent（Claude Code、Codex 都可以），把这个仓库交给它，然后说：

```text
请读 AGENTS.md 和 docs/customize.md，把这个站改成「法律」行业的热点站。
我关心的是：……（你想盯哪些信源，你觉得什么消息重要、什么不重要，越具体越好）。
```

要改的东西几乎都在 [`site/`](site/) 和 [`industry/`](industry/) 这两个文件夹里，代码基本不用动：

| 文件 | 改什么 |
|---|---|
| `site/site.ts` | 站名、行业词、首页文案、关于页 |
| `industry/taxonomy.ts`、`industry/topics.json` | 分类、标签、主题 |
| `industry/sources.json` | 首次启动时导入的信源 |
| `industry/prompts/` | 精选标准和写作要求。**你的行业 KnowHow，就写在这里** |
| `industry/selection.ts` | 入选门槛 |
| `site/models.ts` | 每一步默认用哪个模型（不改也行：都用 `.env` 里配的那一个） |
| `site/brand/`、`site/pages/`、`site/public/` | 图标与 Logo，使用规则和隐私说明，`robots.txt` 这类原样发布的文件 |

最值得花时间的是评分标准（`industry/prompts/selection-score.md`）和门槛：拿一两百条你自己标注过的资料，用 `scripts/eval-selection.ts` 跑一遍，看它选得准不准，再回去改。怎么做写在 [精选与校准](docs/selection.md) 里。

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

## 交流与贡献

潮汐的问题请反馈到本仓库。修改代码可参考 [贡献说明](CONTRIBUTING.md)，安全问题按 [安全说明](SECURITY.md) 私下报告。

## 许可

代码采用 [MIT 许可证](LICENSE)。上游署名和字体许可见 [NOTICE](NOTICE)。站点展示的资料版权归原发布者。
