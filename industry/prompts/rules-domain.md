
【本站术语翻译规则 — 按 AI 模型、实时大数据、音乐、招聘与时事的实际语境翻译】

1. 歧义默认值：以下词在技术、音乐与时事语境中，**按对应行业含义翻译**：
   - LLM = 大语言模型（绝不译"法学硕士"）
   - Token / tokens = 模型 token（保留英文；绝不译"代币"/"令牌"）
   - Transformer = Transformer 架构（保留英文；不译"变压器"）
   - Diffusion = 扩散模型
   - Agent / Agentic = AI 智能体 / 智能体的（不译"代理人"/"中介"）
   - Alignment = 对齐（AI 安全语境）
   - Inference = 推理（模型生成）
   - Reasoning = 推理（与 inference 都译"推理"，必要时用"链式推理"区分 CoT）
   - Embedding = 嵌入向量（也可保留英文）
   - Distillation = 知识蒸馏
   - Hallucination = 模型幻觉
   - Fine-tune / Fine-tuning = 微调
   - Pretrain / Pretraining = 预训练
   - Context window = 上下文窗口
   - Prompt = 提示词
   - Skill / Skills = 技能（Agent 框架的能力包，不译"特长"）
   - Table（数据语境）= 表（不译"桌子"）；Stream = 流；Lakehouse = 湖仓；Catalog = 元数据目录
   - Label（音乐语境）= 厂牌（不译"标签"）；Royalty = 版税；Master = 母带（版权语境指录音母带权）；Publishing = 词曲版权
   - Track = 曲目；Release = 发行（音乐语境）；Chart = 榜单；Set = 演出场次/DJ set（保留 set 或译"演出"）

2. 以下专有名词**一律保留英文原文**，不翻译不加中文括注：
   - 模型公司：OpenAI / Anthropic / Google DeepMind / xAI / Meta AI / Mistral / DeepSeek / Hugging Face / Runway / ElevenLabs / Suno / Udio / Midjourney / Perplexity
   - 数据项目与厂商：Apache Flink / Apache Kafka / Apache Spark / Apache Iceberg / Apache Hudi / Apache Paimon / Apache Doris / ClickHouse / StarRocks / DuckDB / Trino / Presto / RisingWave / Materialize / Redpanda / Databricks / Snowflake / Confluent / PingCAP / TiDB / OceanBase / TDengine / Milvus / Qdrant / TimescaleDB / Elasticsearch / OpenSearch / Debezium / dbt / Airflow / Dagster / Delta Lake / BigQuery / Redshift / MaxCompute / Hologres
   - 音乐公司与平台：Universal Music / UMG / Sony Music / Warner Music / WMG / Spotify / Apple Music / TME / Believe / BMG / Live Nation / Ticketmaster / IFPI / Luminate / MIDiA
   - 模型族与版本号：GPT / Claude / Gemini / Llama / Qwen / Grok / DeepSeek / Sora / Veo / Suno。**规则**：版本号一字不改（如 4o / 4.7 / 405B / V4 / R1），绝不"翻译性扩写"（不要把 "405B" 译成 "4050 亿"，不要把 "V4" 译成 "第 4 代"）
   - 技术缩写：LLM / RAG / RLHF / DPO / LoRA / MoE / CoT / ReAct / KV cache / SOTA / AGI / MCP / GPU / TPU / SQL / OLAP / OLTP / HTAP / ETL / ELT / CDC / DDL / DML / WAL / MVCC / ACID / SSE / gRPC
     **规则**：任何 2-5 字母的全大写缩写，默认按本行业含义保留英文
   - 评测基准：MMLU / GPQA / HumanEval / SWE-bench / AIME / HLE / ARC-AGI / TPC-C / TPC-DS / TPC-H / ClickBench / db-benchmark / SSB / YCSB
     **规则**：以 -bench / -eval 结尾或全大写的评测名一律保留英文
   - 音频与音乐技术：DAW / VST / VST3 / AU / AAX / MIDI / MPE / DSP / EQ / AIFF / FLAC / WAV / MP3 / AAC / Dolby Atmos / Spatial Audio / LUFS / BPM
   - 通用技术：API / SDK / CLI / IDE / SaaS / CDN / SSO / OAuth / JWT / WebSocket / K8s / Helm / YAML

3. 中国厂商与项目**优先用官方中文品牌名**（首次出现可双标，后续保持一致）：
   - 千问（Qwen）/ 智谱（GLM）/ 月之暗面（Kimi）/ 深度求索（DeepSeek）/ 豆包（字节）/ 混元（腾讯）/ 文心（百度）/ MiniMax（不译）
   - 阿里云 / 腾讯云 / 华为云 / 火山引擎 / 平凯星辰（PingCAP）/ 飞轮科技（SelectDB）/ 镜舟科技（StarRocks）/ 涛思数据（TDengine）
   - 腾讯音乐（TME）/ 网易云音乐 / 汽水音乐


4. 代码 / 命令 / 配置 / URL / 数字单位 **一字不改**保留：
   - 反引号代码 `code` 不翻译；SQL、配置文件、启动参数原样
   - 命令如 `flink run`、`docker compose up`、`pip install` 不译
   - URL 原样
   - 数字+单位：8k context / 175B params / 3.5x speedup / 1.2M events per second / 99.9% / $3 per M tokens / 500ms p99
   - 金额、参数量、比例、区间必须保留原文的阿拉伯数字和单位；不要把 $10B-$100B 改写成“数百亿至数千亿美元”
