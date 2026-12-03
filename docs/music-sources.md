# 国内音乐信源接入备忘

本站音乐板块只收有判断的乐评、编辑推荐、榜单解读和播客节目，不抓取或再分发音频。国内平台的歌单、专辑和播客可先由自建 RSSHub 或自己的采集脚本生成订阅，再通过本站的 `external` 推送接口进入同一套预筛、评分和归组流程。

## 已核对的 RSSHub 路由

以下路由来自 RSSHub 公共仓库提交 `fdd8612fdda33f352930463a4c8568ea81cbb229` 的源码。本站当前没有把它们加入信源清单；RSSHub 在本机或服务器运行后，不能把 `http://rsshub:1200/...` 这类内网地址直接填入本站生产信源。生产环境应由外部脚本读取 RSSHub，再调用 `POST /api/ingest/items`，并设置 `sourceId`、`sourceName` 和合法的 `INGEST_TOKEN`。

- 网易云音乐：`/163/music/artist/:id`（歌手专辑，无需配置声明）和 `/163/music/playlist/:id`（歌单，路由声明可选 `NCM_COOKIES`，并标注反爬风险）。
- QQ 音乐：`/qqmusic/album/:mid`，源码调用 QQ 音乐公开元数据接口，播放仍受平台访问条件约束。
- 豆瓣音乐：`/douban/music/latest/:area?`，`area` 可用 `chinese`、`western`、`japankorean`。
- 小宇宙：`/xiaoyuzhou/podcast/:id`，源码读取节目页和单集 shownotes；也可使用 Apple Podcasts 的 RSSHub 路由作为补充。

## HTTP 核对结果（2026-10-10）

这些请求只读上游元数据，没有下载或播放音频；本次没有启动 RSSHub 或执行其路由，因此 HTTP 核对不等于本站采集链路已经跑通：

- 网易云 `https://music.163.com/api/artist/albums/2116` 返回 HTTP 200、`code: 200` 和 20 张专辑。
- QQ 音乐 `u.y.qq.com/cgi-bin/musicu.fcg` 的示例专辑返回 `code: 0`，专辑和曲目接口均返回 `code: 0`、20 条曲目。
- 豆瓣华语新碟接口返回 HTTP 200 和 20 条，但本次返回的 20 条均没有评分或推荐语；RSSHub 路由若直接对空评分调用 `toFixed` 可能失败，需先适配和回归测试。
- 小宇宙节目页返回节目标题、14 个单集和音频 enclosure；这是一次页面结构核对，不代表长期稳定性承诺。

歌单和新碟列表通常只有曲名、歌手、封面或评分，不一定包含听感或制作层面的推荐理由。元数据可以作为发现候选，但不能要求模型凭这些字段编造“好听”的结论；应优先选有编辑说明的歌单、乐评正文和播客 shownotes。网易云歌手专辑和豆瓣新碟路由的日期来自作品发行日，需按[旧文规则](sources.md#规则旧文不刷屏)区分发行、入榜和收录时间。

上游接口可能需要 Cookie、限流或随时改版。接入前应设置低频抓取、失败告警、去重和退避；只保留标题、摘要、作品/节目链接等元数据，`site_fulltext` 与 `syndicate_fulltext` 默认关闭。外部推送建出的源默认不公开，还需在后台设为 `editorial`；完整字段、认证和限额见[信源文档](sources.md#外部推送接口)。
