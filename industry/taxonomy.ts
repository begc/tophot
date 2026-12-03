// 潮汐的分类体系：各板块的类别、标签词表、公司（主体）名录，以及防止张冠李戴的身份词典。
// 模型按这里的词表打标签，主题页（topics.json）按标签归类，筛选栏按类别分组。
// 换行业时：类别的 key 会出现在网址里（/all?category=…），上线后就不要再改；标签和名录可以随时增减。

/**
 * 网页上的类别（筛选栏、卡片角标、RSS 分类订阅）。key 是网址和接口里的身份，上线后不要改。
 * section 是日报里的分节标题（几个类别可以共用一节，按这里的顺序排）；guide 告诉结构抽取模型这一类收什么、
 * 和相邻类别的边界在哪（总的归类原则写在 prompts/structure.md 里）。
 * commentary 标出评论类（教程、观点）：日报写过的事又有评论类的后续报道，只占一行快讯（报道它的信源够多时除外）。
 * 没归上类的资料在日报里放进第一个 key 为 industry 的类别所在的节（没有就放最后一节）。
 * feedLabel 是分类 RSS 标题里的名字（不写就用 label）。公开接口、RSS 和 MCP 里要把一类并进另一类发布，写在站点设置里（site/site.ts 的 PUBLIC_CATEGORIES）。
 */
export const CATEGORIES = [
  // ── 模型 ──
  { key: "ai-models", label: "模型", feedLabel: "AI 模型", section: "模型发布/更新", guide: "模型本身的发布、版本、权重开放、能力或价格变化，以及既有榜单上的模型成绩。公布一次跑分不是发布新基准，也不是教程。" },
  { key: "ai-products", label: "模型产品", feedLabel: "模型产品与工具", section: "模型产品与工具", guide: "可使用的模型产品、功能、应用、工具、API、平台，以及模型侧的推理框架、算子库、硬件适配组件。模型厂商发布的推理框架仍是产品，不能因为厂商名归成模型。" },
  { key: "paper", label: "论文", feedLabel: "论文", section: "论文研究", guide: "以新研究方法、实验设计与发现为核心的论文、技术报告、新基准或研究数据集——模型、数据系统、音频与音乐技术的研究都放这里。系统性红队实验属于研究；既有榜单成绩归模型，真实事故的新闻调查归行业。" },
  // ── 实时大数据 ──
  { key: "data-engine", label: "引擎", feedLabel: "数据引擎", section: "数据基础设施", guide: "流处理、消息队列、OLAP 与分析引擎、查询引擎、时序与向量数据库的内核、版本与性能变化：Flink、Kafka、Spark、ClickHouse、Doris、StarRocks、DuckDB、Trino 这类。厂商把引擎做成托管服务是产品，不是引擎发布。" },
  { key: "data-arch", label: "湖仓与架构", feedLabel: "湖仓与架构", section: "数据基础设施", guide: "把数据系统搭起来的部分：表格式与数据湖、湖仓一体、Catalog 与元数据、实时数仓与流批一体的架构选型、CDC 与数据同步、编排调度、数据质量与血缘、成本与容量治理，以及有真实规模与数据的生产复盘。引擎本身的内核与版本变化归引擎。" },
  // ── 音乐推荐 ──
  { key: "music-picks", label: "音乐推荐", feedLabel: "音乐推荐", section: "音乐", guide: "**值得一听的东西**：权威乐评与编辑推荐、年度与流派盘点、权威榜单（Pitchfork、Resident Advisor、The Line of Best Fit、Oricon、金曲奖这类，不是 QQ 音乐热歌榜）、有判断的歌单与电台节目、以及小众但制作精良的作品。判断标准是“口碑与制作水准”，不是流量：抖音/TikTok 热歌、流量神曲、重金属、实验音乐、纯商业单曲宣传都不收。港台内地欧美日韩以及其他地区的作品都要有。只讲发行信息与票务的稿子不收。" },
  // ── 时事与政治（国内 / 国外分开） ──
  { key: "cn-news", label: "国内时事", feedLabel: "国内时事", section: "时事", guide: "中国内地正在发生的新闻本身：突发事件、社会事件、灾害事故、经济与民生数据、司法与调查进展。政策制定与政治过程归国内政治。" },
  { key: "cn-politics", label: "国内政治", feedLabel: "国内政治", section: "时事", guide: "中国内地的政策与政治过程：立法与监管、政府决策与官方表态、政策文件与执行进展、人事变动。企业层面的监管处罚归行业。" },
  { key: "world-news", label: "国际时事", feedLabel: "国际时事", section: "时事", guide: "中国以外正在发生的新闻本身：突发事件、社会事件、国际局势、灾害事故、经济数据、司法与调查进展。外交与地缘博弈归国际政治。" },
  { key: "world-politics", label: "国际政治", feedLabel: "国际政治", section: "时事", guide: "中国以外的政治过程：选举与人事、立法与监管、外交与地缘、军事与安全、国际组织决策。" },
  // ── 招聘与面试 ──
  { key: "jobs", label: "招聘", feedLabel: "招聘", section: "招聘与面试", guide: "正在招人的岗位本身：公司与团队、职位与职责、技术栈、地点与远程、薪资范围与招聘流程。判断的是“这个岗位值不值得投”；招聘市场的整体冷热、裁员与薪资趋势归行业。" },
  { key: "interview", label: "面试", feedLabel: "面试", section: "招聘与面试", guide: "求职与面试的可复用经验：面经与流程复盘、面试题与解法、系统设计题、简历与谈薪、以及招聘方视角的筛选标准。重点是读者能拿去用的做法。" },
  // ── 各板块共用 ──
  { key: "industry", label: "行业", feedLabel: "行业动态", section: "行业动态", guide: "各板块共用的公司经营面：已发生的融资并购、人事、合作与竞争、诉讼、政策、真实安全事故及调查进展。新闻由当事人发帖、带有态度，也不因此变成观点。" },
  { key: "tip", label: "教程", section: "技巧与观点", guide: "读者可以照着使用的方法、配置、工具用法、工程实践复盘与技术讲解。重点是可复用的做法；单纯发布工具归引擎或产品，只有态度和预测而无做法归观点。", commentary: true },
  { key: "opinion", label: "观点", section: "技巧与观点", guide: "重点是作者的解释、判断、主张、预测、评论或访谈观点。讨论市场不自动归行业，作者是名人不自动归观点。", commentary: true },
] as const satisfies ReadonlyArray<{ key: string; label: string; feedLabel?: string; section: string; guide: string; commentary?: true }>;

/**
 * 这个行业最受关注的一类发布（这里是新模型）：日报报头的“N 个新模型”、改分类后修订已出的报告都按它数。
 * category 是类别，tag 是标签，两者都对上才算；unit 接在数字后面。
 * 没有这样一类的行业设成 null，报头就不显示这个数。
 */
export const RELEASE: { category: string; tag: string; unit: string } | null = { category: "ai-models", tag: "模型发布", unit: "个新模型" };

/** 周报月报的总述可以直接写、不必在报道里找到出处的行业通用词（小写）。站名会自动算进去。 */
export const PLAIN_TERMS: readonly string[] = ["ai", "api", "llm", "gpu", "sql", "olap", "etl", "cdc", "daw", "dj", "mv", "ceo", "ipo"];

/**
 * 内容理解一步给每篇资料判的“内容类型”（写在 prompts/content-understanding.md 里，改了类型要同步改那份提示词）。
 * 评分提示词（prompts/selection-score.md）按类型给五个维度不同的权重。
 */
export const ITEM_TYPES = ["model_release", "product_launch", "tool_or_prompt", "research_paper", "industry_event", "opinion_analysis", "tutorial_explainer"] as const;

// ── 标签词表 ────────────────────────────────────────────────────────────────────────────

/** 每篇资料的第一个标签必须是这些“分类标签”之一。 */
export const CATEGORY_TAGS = [
  "模型发布", "产品更新", "引擎发布", "推荐/乐评", "论文/研究", "开源/仓库", "教程/实践", "评测/基准", "现象/趋势", "大佬观点", "行业动态", "政策/监管", "安全/合规",
  "国内时事", "国内政治", "国际时事", "国际政治",
  "招聘信息", "面试/求职",
  "非本行业/通用", "其他",
] as const;

/** 可选的主题标签。 */
export const TOPIC_TAGS = [
  // 模型
  "Agent", "编码", "推理", "多模态", "语音", "视频", "图像生成", "RAG", "端侧", "数据/训练", "部署/工程", "开源生态", "具身智能", "MCP/工具调用",
  // 实时大数据
  "流处理", "消息队列", "OLAP", "湖仓", "表格式", "查询引擎", "时序数据库", "向量数据库", "CDC", "编排调度", "数据治理", "实时数仓",
  // 音乐推荐（只留与"找好歌"有关的；版权/演出/音频工具属音乐产业与音乐科技，本站不收）
  "乐评", "电子音乐", "AI 音乐",
  // 时事与政治
  "突发", "社会", "经济", "军事", "外交", "选举", "立法",
  // 招聘与面试
  "远程办公", "求职", "薪资", "技术面试", "系统设计", "简历",
] as const;

/** 可选的实体标签（公司、项目、平台）。必须与 ENTITIES 里对应条目的 displayTag 完全一致。 */
export const ENTITY_TAGS = [
  "OpenAI", "Anthropic", "Google", "Meta", "DeepSeek", "千问 Qwen", "月之暗面 Kimi", "智谱 GLM", "MiniMax", "字节跳动", "腾讯", "xAI", "Mistral", "Hugging Face", "NVIDIA",
  "Apache Flink", "Apache Kafka", "ClickHouse", "Databricks", "Snowflake", "Confluent", "PingCAP", "Doris", "StarRocks",
  "Suno",
] as const;

/** 模型常写的近义词，统一成词表里的写法。 */
export const TAG_SYNONYMS: Readonly<Record<string, string>> = {
  "教程/玩法": "教程/实践", "技巧/最佳实践": "教程/实践", "合作/生态": "行业动态", "融资/收购": "行业动态", "公司动态": "行业动态",
  合作: "行业动态", 生态: "行业动态", 融资: "行业动态", 收购: "行业动态", 投资: "行业动态", 并购: "行业动态",
  政策: "政策/监管", 监管: "政策/监管", 法规: "政策/监管",
  论文: "论文/研究", 研究: "论文/研究", paper: "论文/研究", papers: "论文/研究",
  "open-source": "开源/仓库", 开源: "开源/仓库", 仓库: "开源/仓库", repo: "开源/仓库",
  教程: "教程/实践", 玩法: "教程/实践", 指南: "教程/实践", 技巧: "教程/实践", 最佳实践: "教程/实践", 实践: "教程/实践",
  产品: "产品更新", 更新: "产品更新", 发布: "产品更新", 模型: "模型发布", 趋势: "现象/趋势", 现象: "现象/趋势", 观点: "大佬观点",
  视频生成: "视频", 行业: "行业动态", 动态: "行业动态",
  榜单: "评测/基准", 跑分: "评测/基准", benchmark: "评测/基准", benchmarks: "评测/基准",
  专辑: "推荐/乐评", 单曲: "推荐/乐评", 乐评: "乐评",
  流计算: "流处理", 实时计算: "流处理", 消息中间件: "消息队列", 数据湖: "湖仓", 湖仓一体: "湖仓", 数据仓库: "实时数仓",
  向量库: "向量数据库", 时序库: "时序数据库",
  音频: "AI 音乐", 音乐生成: "AI 音乐", ai音乐: "AI 音乐",
  招聘: "招聘信息", 岗位: "招聘信息", 内推: "招聘信息", 校招: "招聘信息", 实习: "招聘信息", 远程: "远程办公", 面经: "面试/求职", 面试: "面试/求职", 求职: "求职", 简历: "简历", 谈薪: "薪资", 薪资: "薪资",
};

// ── 公司与主体 ──────────────────────────────────────────────────────────────────────────

/**
 * 公司主题：id → 显示名、卡片上显示的标签（null 表示只用 entity:<id> 归类）、别名。
 * aliases 给结构抽取模型看；otherNames 是公司自己的其他称呼（官方账号名、子品牌），
 * 把事实的主体对到发布方时也认它们。
 */
export const ENTITIES: Record<string, { name: string; displayTag: string | null; aliases: string[]; otherNames?: string[] }> = {
  // ── 模型 ──
  openai: { name: "OpenAI", displayTag: "OpenAI", aliases: ["OpenAI", "ChatGPT", "GPT", "Sora", "Codex"], otherNames: ["OpenAI Developers"] },
  anthropic: { name: "Anthropic", displayTag: "Anthropic", aliases: ["Anthropic", "Claude"], otherNames: ["Claude Code"] },
  google: { name: "Google", displayTag: "Google", aliases: ["Google", "DeepMind", "Gemini", "谷歌"], otherNames: ["Google DeepMind", "Google Research", "Google AI", "Google Cloud"] },
  meta: { name: "Meta", displayTag: "Meta", aliases: ["Meta", "Llama"], otherNames: ["Meta AI", "AI at Meta"] },
  microsoft: { name: "Microsoft", displayTag: null, aliases: ["Microsoft", "微软", "Copilot"], otherNames: ["Microsoft Research", "Microsoft AI", "Azure"] },
  deepseek: { name: "DeepSeek", displayTag: "DeepSeek", aliases: ["DeepSeek", "深度求索"] },
  qwen: { name: "千问 Qwen", displayTag: "千问 Qwen", aliases: ["Qwen", "通义", "千问", "阿里"], otherNames: ["通义千问", "通义实验室", "Qwen Team", "Alibaba"] },
  kimi: { name: "Kimi / 月之暗面", displayTag: "月之暗面 Kimi", aliases: ["Kimi", "月之暗面", "Moonshot"], otherNames: ["Moonshot AI"] },
  zhipu: { name: "智谱 GLM", displayTag: "智谱 GLM", aliases: ["智谱", "GLM", "Z.ai"], otherNames: ["智谱AI", "Zhipu", "Zhipu AI"] },
  minimax: { name: "MiniMax", displayTag: "MiniMax", aliases: ["MiniMax", "海螺"], otherNames: ["稀宇科技"] },
  xai: { name: "xAI", displayTag: "xAI", aliases: ["xAI", "Grok"] },
  mistral: { name: "Mistral", displayTag: "Mistral", aliases: ["Mistral", "Mistral AI"] },
  "hugging-face": { name: "Hugging Face", displayTag: "Hugging Face", aliases: ["Hugging Face"], otherNames: ["HuggingFace"] },
  nvidia: { name: "NVIDIA", displayTag: "NVIDIA", aliases: ["NVIDIA", "英伟达"] },
  bytedance: { name: "字节跳动", displayTag: "字节跳动", aliases: ["字节跳动", "豆包", "Doubao", "火山引擎", "ByteDance", "TikTok", "抖音"], otherNames: ["Volcengine", "ByteHouse", "Seed", "扣子", "Coze", "汽水音乐"] },
  tencent: { name: "腾讯", displayTag: "腾讯", aliases: ["腾讯", "Tencent", "混元", "Hunyuan", "腾讯云"], otherNames: ["Tencent Cloud", "腾讯混元"] },
  baidu: { name: "百度", displayTag: null, aliases: ["百度", "Baidu", "文心", "Ernie"] },

  // ── 实时大数据 ──
  "apache-flink": { name: "Apache Flink", displayTag: "Apache Flink", aliases: ["Flink", "Apache Flink", "Flink CDC"], otherNames: ["Ververica"] },
  "apache-kafka": { name: "Apache Kafka", displayTag: "Apache Kafka", aliases: ["Kafka", "Apache Kafka"] },
  "apache-spark": { name: "Apache Spark", displayTag: null, aliases: ["Spark", "Apache Spark", "PySpark"] },
  "apache-iceberg": { name: "Apache Iceberg", displayTag: null, aliases: ["Iceberg", "Apache Iceberg"], otherNames: ["Apache Hudi", "Apache Paimon"] },
  confluent: { name: "Confluent", displayTag: "Confluent", aliases: ["Confluent"] },
  clickhouse: { name: "ClickHouse", displayTag: "ClickHouse", aliases: ["ClickHouse"] },
  databricks: { name: "Databricks", displayTag: "Databricks", aliases: ["Databricks", "Delta Lake"], otherNames: ["Unity Catalog"] },
  snowflake: { name: "Snowflake", displayTag: "Snowflake", aliases: ["Snowflake"] },
  pingcap: { name: "PingCAP / TiDB", displayTag: "PingCAP", aliases: ["PingCAP", "TiDB", "TiKV", "TiFlash"], otherNames: ["平凯星辰"] },
  doris: { name: "Apache Doris", displayTag: "Doris", aliases: ["Doris", "Apache Doris", "SelectDB"], otherNames: ["飞轮科技"] },
  starrocks: { name: "StarRocks", displayTag: "StarRocks", aliases: ["StarRocks", "镜舟科技"] },
  risingwave: { name: "RisingWave", displayTag: null, aliases: ["RisingWave"] },
  materialize: { name: "Materialize", displayTag: null, aliases: ["Materialize"] },
  redpanda: { name: "Redpanda", displayTag: null, aliases: ["Redpanda"] },
  duckdb: { name: "DuckDB", displayTag: null, aliases: ["DuckDB"] },
  trino: { name: "Trino", displayTag: null, aliases: ["Trino", "Presto"] },
  elastic: { name: "Elastic", displayTag: null, aliases: ["Elastic", "Elasticsearch", "OpenSearch"] },
  oceanbase: { name: "OceanBase", displayTag: null, aliases: ["OceanBase"] },
  tdengine: { name: "TDengine", displayTag: null, aliases: ["TDengine", "涛思数据"] },
  timescale: { name: "Timescale", displayTag: null, aliases: ["Timescale", "TimescaleDB"] },
  milvus: { name: "Milvus", displayTag: null, aliases: ["Milvus", "Zilliz"] },
  qdrant: { name: "Qdrant", displayTag: null, aliases: ["Qdrant"] },
  aliyun: { name: "阿里云", displayTag: null, aliases: ["阿里云", "Alibaba Cloud", "MaxCompute", "Hologres", "DataWorks", "AnalyticDB"] },
  huaweicloud: { name: "华为云", displayTag: null, aliases: ["华为云", "Huawei Cloud", "GaussDB", "openGauss", "昇腾"] },
  aws: { name: "AWS", displayTag: null, aliases: ["AWS", "Amazon", "亚马逊云科技", "Redshift", "Athena", "EMR", "Kinesis"] },
  gcp: { name: "Google Cloud", displayTag: null, aliases: ["Google Cloud", "BigQuery", "Dataflow", "Pub/Sub"] },
  azure: { name: "Microsoft Azure", displayTag: null, aliases: ["Azure", "Microsoft Fabric", "Synapse", "Event Hubs"] },

  // ── 音乐推荐（只有 AI 音乐与发现平台；唱片公司、乐器、流媒体平台随音乐产业与音乐科技一起移除了） ──
  suno: { name: "Suno", displayTag: "Suno", aliases: ["Suno"] },
  udio: { name: "Udio", displayTag: null, aliases: ["Udio"] },
  bandcamp: { name: "Bandcamp", displayTag: null, aliases: ["Bandcamp", "Bandcamp Daily"] },
};

/**
 * 身份词典：摘要和标题里出现的公司，必须在原文里也出现过，否则退回原标题、丢掉摘要（防止模型张冠李戴）。
 * 行业没有这个问题时可以留空数组。
 */
export const IDENTITY_LEXICON: ReadonlyArray<{ id: string; name: string; patterns: RegExp[] }> = [
  { id: "openai", name: "OpenAI", patterns: [/openai|chatgpt|\bgpt-?[o\d]|\bsora\b|\bcodex\b/i] },
  { id: "anthropic", name: "Anthropic", patterns: [/anthropic|\bclaude\b/i] },
  { id: "google", name: "Google / Gemini", patterns: [/google|deepmind|\bgemini\b|notebooklm/i] },
  { id: "deepseek", name: "DeepSeek", patterns: [/deepseek|深度求索/i] },
  { id: "qwen", name: "千问 Qwen", patterns: [/\bqwen|通义|千问/i] },
  { id: "kimi", name: "Kimi / 月之暗面", patterns: [/\bkimi\b|月之暗面|\bmoonshot\s?ai\b/i] },
  { id: "zhipu", name: "智谱 GLM", patterns: [/智谱|\bglm-?[4-9]/i] },
  { id: "minimax", name: "MiniMax", patterns: [/minimax/i] },
  { id: "xai", name: "xAI / Grok", patterns: [/\bxai\b|\bgrok\b/i] },
  { id: "meta", name: "Meta / Llama", patterns: [/\bMeta\b/, /\bmeta\s?ai\b|\bllama\b/i] },
  { id: "microsoft", name: "Microsoft / Copilot", patterns: [/microsoft|copilot|微软/i] },
  { id: "nvidia", name: "NVIDIA", patterns: [/nvidia|英伟达|\bcuda\b/i] },
  { id: "mistral", name: "Mistral", patterns: [/mistral/i] },
  { id: "hugging-face", name: "Hugging Face", patterns: [/hugging\s?face/i] },
  { id: "bytedance", name: "字节跳动", patterns: [/字节跳动|bytedance|豆包|doubao|火山引擎|volcengine|tiktok|抖音/i] },
  { id: "tencent", name: "腾讯", patterns: [/腾讯|tencent|混元|hunyuan/i] },
  { id: "baidu", name: "百度", patterns: [/百度|baidu|文心|ernie/i] },
  { id: "apache-flink", name: "Apache Flink", patterns: [/\bflink\b|ververica/i] },
  { id: "apache-kafka", name: "Apache Kafka", patterns: [/\bkafka\b/i] },
  { id: "apache-spark", name: "Apache Spark", patterns: [/\bspark\b|pyspark/i] },
  { id: "apache-iceberg", name: "Apache Iceberg", patterns: [/\biceberg\b|\bhudi\b|\bpaimon\b/i] },
  { id: "confluent", name: "Confluent", patterns: [/confluent/i] },
  { id: "clickhouse", name: "ClickHouse", patterns: [/clickhouse/i] },
  { id: "databricks", name: "Databricks", patterns: [/databricks|delta\s?lake/i] },
  { id: "snowflake", name: "Snowflake", patterns: [/snowflake/i] },
  { id: "pingcap", name: "PingCAP / TiDB", patterns: [/pingcap|\btidb\b|\btikv\b/i] },
  { id: "doris", name: "Apache Doris", patterns: [/apache\s?doris|\bdoris\b|selectdb/i] },
  { id: "starrocks", name: "StarRocks", patterns: [/starrocks/i] },
  { id: "risingwave", name: "RisingWave", patterns: [/risingwave/i] },
  { id: "materialize", name: "Materialize", patterns: [/materialize/i] },
  { id: "redpanda", name: "Redpanda", patterns: [/redpanda/i] },
  { id: "duckdb", name: "DuckDB", patterns: [/duckdb/i] },
  { id: "trino", name: "Trino", patterns: [/\btrino\b|\bpresto\b/i] },
  { id: "elastic", name: "Elastic", patterns: [/elastic\s?search|opensearch|\belastic\b/i] },
  { id: "oceanbase", name: "OceanBase", patterns: [/oceanbase/i] },
  { id: "tdengine", name: "TDengine", patterns: [/tdengine|涛思数据/i] },
  { id: "milvus", name: "Milvus", patterns: [/milvus|zilliz/i] },
  { id: "qdrant", name: "Qdrant", patterns: [/qdrant/i] },
  { id: "aliyun", name: "阿里云", patterns: [/阿里云|alibaba\s?cloud|maxcompute|hologres|dataworks/i] },
  { id: "huaweicloud", name: "华为云", patterns: [/华为云|huawei\s?cloud|gaussdb|opengauss/i] },
  { id: "aws", name: "AWS", patterns: [/\baws\b|amazon|亚马逊云科技|\bredshift\b|athena|\bemr\b|kinesis/i] },
  { id: "gcp", name: "Google Cloud", patterns: [/google\s?cloud|bigquery|dataflow|pub\/sub/i] },
  { id: "azure", name: "Microsoft Azure", patterns: [/\bazure\b|microsoft\s?fabric|synapse|event\s?hubs/i] },
  { id: "suno", name: "Suno", patterns: [/\bsuno\b/i] },
  { id: "udio", name: "Udio", patterns: [/\budio\b/i] },
];

/** 这些域名上的文章，发布方就是对应的公司（托管平台如 GitHub、arXiv 不算）。 */
export const PUBLISHER_DOMAINS: ReadonlyArray<{ entityId: string; domains: readonly string[] }> = [
  { entityId: "openai", domains: ["openai.com"] },
  { entityId: "anthropic", domains: ["anthropic.com", "claude.com"] },
  { entityId: "google", domains: ["deepmind.google", "ai.google", "blog.google"] },
  { entityId: "deepseek", domains: ["deepseek.com"] },
  { entityId: "qwen", domains: ["qwen.ai"] },
  { entityId: "xai", domains: ["x.ai"] },
  { entityId: "meta", domains: ["ai.meta.com"] },
  { entityId: "microsoft", domains: ["microsoft.com"] },
  { entityId: "nvidia", domains: ["nvidia.com"] },
  { entityId: "hugging-face", domains: ["huggingface.co"] },
  { entityId: "apache-flink", domains: ["flink.apache.org"] },
  { entityId: "apache-kafka", domains: ["kafka.apache.org"] },
  { entityId: "apache-spark", domains: ["spark.apache.org"] },
  { entityId: "apache-iceberg", domains: ["iceberg.apache.org"] },
  { entityId: "confluent", domains: ["confluent.io"] },
  { entityId: "clickhouse", domains: ["clickhouse.com"] },
  { entityId: "databricks", domains: ["databricks.com"] },
  { entityId: "snowflake", domains: ["snowflake.com"] },
  { entityId: "pingcap", domains: ["pingcap.com", "tidb.io"] },
  { entityId: "doris", domains: ["doris.apache.org", "selectdb.com"] },
  { entityId: "starrocks", domains: ["starrocks.io"] },
  { entityId: "risingwave", domains: ["risingwave.com", "risingwave.dev"] },
  { entityId: "materialize", domains: ["materialize.com"] },
  { entityId: "redpanda", domains: ["redpanda.com"] },
  { entityId: "duckdb", domains: ["duckdb.org"] },
  { entityId: "trino", domains: ["trino.io"] },
  { entityId: "oceanbase", domains: ["oceanbase.com"] },
  { entityId: "tdengine", domains: ["tdengine.com"] },
  { entityId: "milvus", domains: ["milvus.io", "zilliz.com"] },
  { entityId: "qdrant", domains: ["qdrant.tech"] },
  { entityId: "suno", domains: ["suno.com"] },
  { entityId: "udio", domains: ["udio.com"] },
  { entityId: "bandcamp", domains: ["bandcamp.com", "daily.bandcamp.com"] },
];

/** 原文里的这些写法也算提到了对应公司。 */
export const IDENTITY_CONTEXT_ALIASES: ReadonlyArray<{ entityId: string; pattern: RegExp }> = [
  { entityId: "meta", pattern: /@AIatMeta\b/i },
  { entityId: "zhipu", pattern: /\bZhipu(?:\s+AI\b|['’]s\b)/i },
  { entityId: "bytedance", pattern: /@ByteDance\w*/i },
];
