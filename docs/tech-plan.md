# 技术方案 v0.2

对应资料包：ai-tutor-dev-pack（产品框架 v0.2.3，含 `11_省token改版.md`，2026-11-29 晚）。
状态：**负责人已确认技术栈（2026-11-30）**，阶段 1 开工。

## 变更记录
| 版本 | 日期 | 改动 |
| --- | --- | --- |
| v0.1 | 2026-11-30 | 初稿 |
| v0.2 | 2026-11-30 | 吸收 11 号文档（D26–D32）：上下文组装器和 token 记录提前到阶段 1；加第 7 节"通用性" |

## 0. 已定事项（来自负责人回答）

| 题 | 决定 |
| --- | --- |
| 技术栈 | 第 1 节的方案，已确认 |
| 考前是否替代原型 | 不替代。原型照常上课，产品按阶段推进，负责人有空时试用 |
| 阶段 1 科目 | 逻辑第 08、09 讲，用 seed 数据 |
| 原型文档导入 | 阶段 2 之后再做 |
| 产品日报定时任务 | 继续运行 |
| 平台 | 响应式 Web，手机优先 |
| 部署 | 阶段 1 只在开发环境跑；之后部署到负责人的服务器 |
| 登录 | 单账号 + 密码（数据结构按多学生设计，见第 7 节） |
| 界面语言 | 中文 |
| 大模型 | 阶段 1 接 DeepSeek；**支持学生自带 key**，供应商不限于 DeepSeek |
| 看图模型 | 由开发方挑选，见 4.4 |
| 费用上限 | 不设；每次调用记录 token 和费用，按周汇报 |
| 讲义版权 | 只给本人用，不共享 |
| 仓库可见性 | 已改为私有（2026-11-30）。资料包放在 `docs/spec/`，种子数据在 `docs/spec/seed/` |
| 通用性 | 任何学生上传符合要求的资料都能上课（2026-11-30 负责人提出），见第 7 节 |

讲义 PDF 即使仓库是私有的也不提交，阶段 4 存进文件存储。

## 1. 技术栈

| 层 | 选择 | 理由 |
| --- | --- | --- |
| 语言 | TypeScript（全栈） | 04 的类型草案能直接用；前后端共享类型 |
| 框架 | Next.js（App Router） | 一个服务同时出页面和接口；流式输出用 SSE 好做 |
| 数据库 | PostgreSQL 16 | 关系数据 + JSONB（状态机状态、解题步骤） |
| ORM | Drizzle | 类型安全，迁移文件是普通 SQL，方便在自有服务器上运维 |
| 任务队列 | pg-boss（基于 PostgreSQL） | 不用另装 Redis；结课存档要幂等、可重试（D14）；每周观察汇总走定时任务（D31） |
| 校验 | zod | 模型结构化输出的校验和重试 |
| 测试 | Vitest（单元、引擎）+ Playwright（页面，阶段 2 起） | 02 的每条验收都写成测试 |
| 文件存储 | 阶段 1–3 用本地目录；阶段 4 换 S3 兼容存储（MinIO 可自建） | 阶段 1 没有上传 |
| PDF 处理 | 阶段 4 再定（候选：mupdf 的 Node 绑定，或单独的 Python + PyMuPDF 服务） | 阶段 1–3 用不到 |
| 部署 | Docker Compose：app + postgres | 在负责人的服务器上一条命令启动 |

## 2. 目录结构

```
teacher/
├─ docs/
│  ├─ spec/                 需求资料包（原样）
│  ├─ tech-plan.md          本文件
│  └─ progress.md           每阶段验收结果
├─ src/
│  ├─ app/                  Next.js 页面和接口
│  ├─ engine/               教学引擎：纯函数状态机，不碰数据库和网络
│  │  ├─ types.ts           LessonState、事件、动作（05 第 2 节）
│  │  ├─ machine.ts         转移表 + 硬约束
│  │  ├─ grading.ts         选择题批改、对错表
│  │  ├─ mastery.ts         错题状态机、复查调度
│  │  └─ quiz-builder.ts    规则小测混排、选项打乱、冲刺年份过滤
│  ├─ context/              上下文组装器（D26–D30）
│  ├─ llm/                  大模型适配层
│  │  ├─ types.ts           统一接口
│  │  ├─ providers/         openai-compatible.ts、anthropic.ts（阶段 5）
│  │  ├─ router.ts          任务 → 模型路由
│  │  └─ tasks/             每个任务一个 prompt + zod schema
│  ├─ checker/              输出检查器（术语、编号式标签、长度、题干误导词）
│  ├─ services/             档案、错题、协议、调度：读写数据库
│  ├─ jobs/                 后台任务：结课存档、每周观察汇总
│  └─ db/                   Drizzle 表定义和迁移
├─ scripts/seed.ts          导入 docs/spec/seed
├─ tests/
├─ docker-compose.yml
└─ .env.example
```

### 2.1 引擎和外部隔开
`src/engine/` 只接收"当前状态 + 事件"，返回"下一个状态 + 要执行的动作"（如"请模型写第 2 个小概念的讲解"）。它不调模型、不读库。05 的转移规则和硬约束（D6、D11）全部能用单元测试覆盖，测试不花 token。

### 2.2 种子数据
`scripts/seed.ts` 默认读 `docs/spec/seed/*.json`，也可以用环境变量 `SEED_DIR` 指定别的目录。原型的真实错题和考点直接当测试用例。

## 3. 数据库表

字段含义和状态枚举照 04 和 11，不改名。下表只列表名和要点。**所有学生数据表都带 `student_id`**（第 7 节）。

| 表 | 对应 04 | 要点 |
| --- | --- | --- |
| users | — | 账号；密码哈希（argon2）。一个账号对应一个学生 |
| students | Student | timezone、exam_date、density_preference |
| exams | — | 考试配置：名称、日期、科目分值、真题年份范围、留给冲刺的年份（第 7 节） |
| subjects | Subject | main_textbook_id、sprint_start_date、banned_labels |
| textbooks / pages / terms | Textbook / Page / Term | 阶段 1 只建记录，不存 PDF |
| knowledge_points | KnowledgePoint | solve_steps、sub_concepts 存 JSONB；confusable_with、rewrite_to、prerequisites |
| textbook_rules | TextbookRule | 单独成表，题目的 rule_ids 指向它；is_supplement |
| course_map_entries / order_changes | CourseMapEntry / OrderChange | status 用 MapStatus；abandoned / formula_only 时 abandon_reason 必填（CHECK 约束） |
| questions | Question | level、step_tested、exam_year、exam_number、reserved_for；教材例题也解析年份（D32） |
| past_exam_usage | — | 做过的真题原题，避免重复（C14） |
| lesson_sessions | LessonSession | state（JSONB）、protocol_version、archived、**summary**（课后摘要，下一课开场用，11 的 3.3） |
| lesson_messages | — | 本课消息流：讲解、卡片、对错表、插问、回答。前端按顺序渲染（B1） |
| attempts | Attempt | free_text_intent |
| mistakes / mistake_events | Mistake | status 用 MistakeStatus；**summary**（一行摘要，冷数据用，D28）；history 拆成事件表 |
| doubts | Doubt | 产品里保留单独实体（D8），开课时只取本考点相关的 |
| protocols / protocol_rules / protocol_changes | Protocol 等 | `text` 进提示词，`rationale` 不进（D27） |
| observations | Observation | 加 aggregated_at（D31） |
| provider_configs | — | 自带 key：供应商、base_url、模型名、**加密后的 key**（AES-256-GCM，主密钥放服务器环境变量） |
| model_routes | — | 任务类型 → provider_config + 模型 |
| llm_calls | — | 每次调用：任务、模型、**上下文 token 数**、缓存命中 token、输出 token、耗时、估算费用、是否超预算、是否被检查器打回（D26） |

总表（四科进度一页看完，C4）是查询出来的视图，不单独存。

## 4. 大模型适配层

### 4.1 统一接口

```ts
type LlmTask =
  | 'explain' | 'reteach' | 'diagnose_mistake' | 'generate_question'
  | 'classify_intent' | 'grade_open_answer' | 'answer_interjection'
  | 'lesson_summary' | 'protocol_draft' | 'vision_extract' | 'weekly_observation'

interface GenerateRequest<T> {
  task: LlmTask
  context: AssembledContext   // 由上下文组装器生成，见第 5 节
  schema?: z.ZodType<T>       // 要结构化输出时给
  images?: ImageInput[]       // 仅 vision_extract
}
```

### 4.2 供应商和自带 key
- **openai-compatible**：一个实现覆盖 DeepSeek、通义千问、Kimi、智谱、OpenAI、OpenRouter 等，填 base_url、key、模型名即可。阶段 1 只实现这一个。
- **anthropic**：阶段 5 加，用官方 SDK。
- 设置页可以添加多个供应商配置，给每类任务选一个。保存前做一次连通测试。
- 开发环境里，key 通过环境的安全表单填写，由代理注入，不出现在聊天和代码里。

### 4.3 看图模型
- **首选：DeepSeek 的 `deepseek-flash`。** 按 DeepSeek 文档和近期资料，这个模型从 2026-09 起支持图片输入。一把 key 就够，价格低。
- **备选：通义千问的视觉模型（Qwen-VL 系列）。** 中文印刷体和公式识别口碑好，接口兼容 OpenAI 格式。
- **决定方法：** 阶段 4 开始时，用扫描版和公式乱码版讲义各抽 10 页对比公式和页码的识别正确率。DeepSeek 达标就只用它，不达标就把 `vision_extract` 路由到备选。
- 接入前以官方文档核对模型名和单图计费。

### 4.4 结构化输出
出题、诊断、意图分类要求模型返回 JSON，用 zod 校验。校验失败带上错误信息重试 1 次，再失败就记日志，并给学生显示文字版退路（B2）。

## 5. 上下文组装器（D26–D30，阶段 1 就做）

11 号文档要求阶段 1 实现，越晚加越难改。

### 5.1 每次调用只放这些（D26）
按固定顺序拼，前面几段在同一节课里不变，DeepSeek 自动缓存命中：

1. 任务提示词（通用，不含任何学科内容）
2. 当前阶段的协议规则**正文**（D27：不放 rationale）
3. 本科术语表 + 禁用标签
4. 当前考点：书上原话、解题步骤、小概念、统一讲法；易混考点只放原话和步骤
5. 热数据（D28）：本考点及易混考点的活跃错题全文；已掌握错题只放一行摘要；上一节课的摘要
6. 本课最近几轮消息（轮数上限可配）

不放：其他科目、归档数据、整本教材。教材页按考点页码取，单次调用不超过 5 页（D30）。

### 5.2 预算和报警
- 每类任务有上下文 token 预算（初值：讲解 6k、出题 6k、批改诊断 4k、插问 6k），可配置。
- 超预算时先按优先级裁剪（先裁最近消息的早期部分，再裁易混考点），裁完仍超就记 `over_budget` 并报警。
- 每次调用写 `llm_calls`。成果页和周报显示**每节课 token 成本**（11 的新指标）。

### 5.3 课与课之间（D29）
- 每节课是一个独立的模型会话。开课时组装器从数据库生成"开场上下文"：下一课、待复查错题、上节课摘要。学生点"继续下一课"即可，不用复制开场白。
- 一节课内消息超过轮数上限时，把已完成部分压成摘要再继续。
- 结课时用便宜模型写本课摘要，存 `lesson_sessions.summary`。

### 5.4 验收（写成测试）
- 数学课的提示词里不出现逻辑科内容（D26 原文要求）。
- 提示词里不出现任何 `rationale` 文本。
- 已掌握且隔天复查通过的错题，只以一行摘要出现。
- 每次调用都有 `llm_calls` 记录，含上下文 token 数。

## 6. 输出检查器
发给学生的每条模型输出都先过检查器：
- 编号式标签正则（`规则\s*\d+`、`陷阱\s*[①②1-9]`、`类型\s*[A-Z]` 等）+ 每科 `banned_labels`：命中就带原因打回重写，最多 2 次；还不通过就不发，记 ❌ 并进自查清单。
- 讲解超过长度上限：打回拆短。
- 题目自检：正确选项位置分布（D21）、题干和错误选项的字面重合（D22）、冲刺年份（D23、D32）。
- 表外术语：阶段 1 只记录，不拦截。

## 7. 通用性：任何学生、任何资料

负责人要求：任何学生上传符合要求的资料，产品都能按这套方法教。落到代码上有 5 条约束：

1. **代码里不写任何学科。** 逻辑、数学、管综只出现在数据和测试里。提示词模板是通用的；学科内容（术语、书上原话、解题步骤、禁用标签）全部来自导入的数据。
2. **考试是配置。** `exams` 表存考试名称、日期、科目分值、真题年份范围、冲刺留存年份。原型的"2017–2021 平时练、2022–2026 留给冲刺"是一份配置，不是常量。没有考试的学习者（第二圈用户）可以不填，排课改按学生自己定的目标日期。
3. **教学环节按资料有无自动取舍。** 没有真题就跳过"真题原题"环节，用应用题代替；没有易混考点就不混排；考点没有书上原话时，标"补充，书上没有原话"。引擎测试要覆盖"没有真题的科目也能上完一节课"。
4. **数据按学生隔离。** MVP 只有一个账号，但每张学生数据表都带 `student_id`，查询都按它过滤。以后开放注册不用改表。教学协议是"全局默认 + 每个学生的个人覆盖"（03 的 2.2）。
5. **第二份测试数据。** 除了逻辑 seed，再造一个和管综无关的小科目（合成数据，无真题、无易混考点），所有引擎测试两份数据都跑一遍，用来发现写死的地方。

### 7.1 资料要求（草稿，阶段 4 定稿成 `docs/material-requirements.md`）
"符合要求"的资料，第一版定为：
- 格式：PDF。文字版、扫描版都收；扫描版走看图模型识别。
- 每科至少一本**主教材**，有目录或清楚的章节结构，考点能对应到页码。
- 真题、答案、辅助资料、素材书都是可选的。有真题时，每份要能认出年份和题号。
- 不收：手写笔记照片、视频、网页链接（MVP 之后再说）。
- 导入后系统给出检查结果：哪本书能当主教材、哪些页识别质量差、缺了什么。资料不达标时告诉学生缺什么，而不是硬排课。

## 8. 阶段 1 任务拆分

目标：用逻辑第 08、09 讲上完一节课；第二份合成科目也能跑通引擎测试。

| # | 任务 | 产出 | 对应验收 |
| --- | --- | --- | --- |
| 1 | 项目骨架：Next.js、Drizzle、PostgreSQL、Vitest、docker-compose | 能启动、能跑测试 | — |
| 2 | 教学引擎状态机 + 转移表 + 硬约束，纯函数 | engine/ + 单元测试 | 答错后不会直接出新题；新考点第一条是讲解；没有真题也能上完 |
| 3 | 规则小测出题器：混排 `confusableWith`、打乱选项、过滤冲刺年份 | quiz-builder + 测试 | L7/L8 场景两类题混在一起 |
| 4 | 批改与对错表：代码判对错，引用书上原话 + 页码 | grading + 测试 | 每轮都出现对错表，全对也出现 |
| 5 | 错题状态机 + 掌握度 | mastery + 测试 | 同类新题对 2 次才到 tentative |
| 6 | 输出检查器 | checker/ + 测试 | "规则 1""陷阱①"被拦下 |
| 7 | 上下文组装器 + token 预算 | context/ + 测试 | 第 5.4 节全部验收 |
| 8 | 数据库表 + 迁移 + seed 导入 | db/、scripts/seed.ts | 原型数据当测试用例 |
| 9 | 大模型适配层（openai-compatible）+ 路由 + 调用日志 + 自带 key 加密存储 | llm/ | 每次调用有 llm_calls 记录 |
| 10 | 任务提示词：讲解、重讲（含判断步骤）、出题、错因诊断、意图分类、插问回答、课后摘要 | llm/tasks/ | D19、D5、B8 |
| 11 | 上课接口（SSE）：开课、作答、插问、继续 | api/ | 插问后回到原步骤 |
| 12 | 上课页：消息流、卡片（选择 + 自由输入）、对错表、流程步骤高亮、插问框 | 页面 | 讲解先显示再出卡片；卡片失败退回文字 |
| 13 | 单账号登录 + 设置页（模型配置） | 页面 | — |
| 14 | 端到端试跑一节课，写 `docs/progress.md` | 验收记录 | 08 阶段 1 全部验收项 |

任务 2–7 不需要 key、不需要数据库，先做。任务 9 之后需要 key 才能真正试跑。

## 9. 待负责人提供
- 模型 key（任务 9 之前）。
- 自有服务器的基本情况（系统、能否装 Docker），部署前告诉我即可。
