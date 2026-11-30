# 技术方案 v0.1（阶段 0）

对应资料包：ai-tutor-dev-pack（产品框架 v0.2.3，2026-11-29 整理）。
状态：**待负责人确认**。确认后开始阶段 1。

## 0. 已定事项（来自负责人回答）

| 题 | 决定 |
| --- | --- |
| 考前是否替代原型 | 不替代。原型照常上课，产品按阶段推进，负责人有空时试用 |
| 阶段 1 科目 | 逻辑第 08、09 讲，用 seed 数据 |
| 原型文档导入 | 阶段 2 之后再做 |
| 产品日报定时任务 | 继续运行 |
| 平台 | 响应式 Web，手机优先 |
| 部署 | 阶段 1 只在开发环境跑；之后部署到负责人的服务器 |
| 登录 | 单账号 + 密码 |
| 界面语言 | 中文 |
| 大模型 | 阶段 1 接 DeepSeek；**支持学生自带 key**，供应商不限于 DeepSeek |
| 看图模型 | 由开发方挑选，见 4.4 |
| 费用上限 | 不设；每次调用记录 token 和费用，按周汇报 |
| 讲义版权 | 只给本人用，不共享 |

**待处理：** 仓库 `lazybaby520/teacher` 目前是公开的。仓库改成私有之前，资料包、seed 数据、教学协议原文、讲义都不提交，只放在开发环境的本地目录（见 2.2）。

## 1. 技术栈

| 层 | 选择 | 理由 |
| --- | --- | --- |
| 语言 | TypeScript（全栈） | 04 的类型草案能直接用；前后端共享类型 |
| 框架 | Next.js（App Router） | 一个服务同时出页面和接口；流式输出用 SSE 好做 |
| 数据库 | PostgreSQL 16 | 关系数据 + JSONB（状态机状态、解题步骤） |
| ORM | Drizzle | 类型安全，迁移文件是普通 SQL，方便在自有服务器上运维 |
| 任务队列 | pg-boss（基于 PostgreSQL） | 不用另装 Redis；结课存档要幂等、可重试（D14） |
| 校验 | zod | 模型结构化输出的校验和重试 |
| 测试 | Vitest（单元、引擎）+ Playwright（页面，阶段 2 起） | 02 的每条验收都写成测试 |
| 文件存储 | 阶段 1–3 用本地目录；阶段 4 换 S3 兼容存储（MinIO 可自建） | 阶段 1 没有上传 |
| PDF 处理 | 阶段 4 再定（候选：mupdf 的 Node 绑定，或单独的 Python + PyMuPDF 服务） | 阶段 1–3 用不到 |
| 部署 | Docker Compose：app + postgres | 在负责人的服务器上一条命令启动 |

## 2. 目录结构

```
teacher/
├─ docs/
│  ├─ tech-plan.md          本文件
│  └─ progress.md           每阶段验收结果
├─ src/
│  ├─ app/                  Next.js 页面和接口
│  │  ├─ (pages)/           首页、上课、地图、错题本、协议、设置
│  │  └─ api/               lesson、answer、interject、settings 等接口（SSE）
│  ├─ engine/               教学引擎：纯函数状态机，不碰数据库和网络
│  │  ├─ states.ts          LessonState（05 第 2 节）
│  │  ├─ transitions.ts     转移表 + 硬约束
│  │  ├─ grading.ts         选择题批改、对错表、掌握度计算
│  │  └─ quiz-builder.ts    规则小测混排、选项打乱、冲刺年份过滤
│  ├─ llm/                  大模型适配层
│  │  ├─ types.ts           统一接口
│  │  ├─ providers/         openai-compatible.ts、anthropic.ts（阶段 5）
│  │  ├─ router.ts          任务 → 模型路由
│  │  ├─ context.ts         上下文拼装（省 token，见 4.3）
│  │  └─ tasks/             explain、reteach、generate-question、classify-intent……每个任务一个 prompt + zod schema
│  ├─ checker/              输出检查器（术语、编号式标签、长度、题干误导词）
│  ├─ services/             档案、错题、协议、调度：读写数据库
│  ├─ jobs/                 后台任务：结课存档等
│  └─ db/
│     ├─ schema.ts          Drizzle 表定义
│     └─ migrations/
├─ scripts/seed.ts          从 SEED_DIR 导入种子数据
├─ tests/
├─ docker-compose.yml
└─ .env.example
```

### 2.1 引擎和外部隔开
`src/engine/` 只接收"当前状态 + 事件"，返回"下一个状态 + 要执行的动作"（如"请模型写第 2 个小概念的讲解"）。它不调模型、不读库。好处：05 的转移规则和硬约束（D6、D11）全部能用单元测试覆盖，测试不花 token。

### 2.2 种子数据放在仓库外
`scripts/seed.ts` 从环境变量 `SEED_DIR` 指定的目录读 `seed/*.json`。仓库改成私有后，再决定是否把 seed 放进仓库。依赖 seed 的测试在找不到 `SEED_DIR` 时跳过，并打印原因；引擎测试用仓库内的小型合成数据，不依赖 seed。

## 3. 数据库表

字段含义和状态枚举照 04，不改名。下表只列表名和要点。

| 表 | 对应 04 | 要点 |
| --- | --- | --- |
| users | — | 单账号；密码哈希（argon2） |
| students | Student | timezone、exam_date、density_preference |
| subjects | Subject | main_textbook_id、sprint_start_date |
| textbooks / pages / terms | Textbook / Page / Term | 阶段 1 只建记录，不存 PDF |
| knowledge_points | KnowledgePoint | solve_steps、sub_concepts 存 JSONB；confusable_with、rewrite_to、prerequisites |
| textbook_rules | TextbookRule | 单独成表，题目的 rule_ids 指向它；is_supplement |
| course_map_entries / order_changes | CourseMapEntry / OrderChange | status 用 MapStatus 枚举；abandoned / formula_only 时 abandon_reason 必填（数据库 CHECK 约束） |
| questions | Question | level、step_tested、exam_year、exam_number、reserved_for |
| lesson_sessions | LessonSession | state 存 JSONB；protocol_version；archived |
| lesson_messages | — | 本课消息流：讲解、卡片、对错表、插问、回答。前端按顺序渲染（B1） |
| attempts | Attempt | free_text_intent |
| mistakes / mistake_events | Mistake | status 用 MistakeStatus；history 拆成事件表 |
| doubts | Doubt | |
| protocols / protocol_rules / protocol_changes | Protocol 等 | 阶段 1 建表并导入默认协议；生成器在阶段 3 |
| observations | Observation | 阶段 2 之后 |
| provider_configs | — | 自带 key：供应商、base_url、模型名、**加密后的 key**（AES-256-GCM，主密钥放服务器环境变量，不进库） |
| model_routes | — | 任务类型 → provider_config + 模型 |
| llm_calls | — | 每次调用：任务、供应商、模型、输入 / 缓存命中 / 输出 token、耗时、估算费用、是否被检查器打回 |

## 4. 大模型适配层

### 4.1 统一接口

```ts
type LlmTask =
  | 'explain' | 'reteach' | 'diagnose_mistake' | 'generate_question'
  | 'classify_intent' | 'grade_open_answer' | 'answer_interjection'
  | 'archive_summary' | 'protocol_draft' | 'vision_extract'

interface GenerateRequest<T> {
  task: LlmTask
  system: string          // 固定部分：放最前面，命中缓存
  context: string         // 半固定：考点、术语、相关协议规则
  messages: ChatMessage[] // 只放本课最近几条
  schema?: z.ZodType<T>   // 要结构化输出时给
  stream?: boolean
  images?: ImageInput[]   // 仅 vision_extract
}

interface LlmClient {
  generate<T>(req: GenerateRequest<T>): Promise<GenerateResult<T>>
  stream(req: GenerateRequest<string>): AsyncIterable<string>
}
```

### 4.2 供应商和自带 key
- **openai-compatible**：一个实现覆盖 DeepSeek、通义千问、Kimi、智谱、OpenAI、OpenRouter 等，只要填 base_url、key、模型名。阶段 1 只实现这一个。
- **anthropic**：阶段 5 加，用官方 SDK。
- 设置页可以添加多个供应商配置，给每类任务选一个。保存前做一次连通测试。
- 开发环境里，key 通过环境的安全表单填写，由代理注入，不出现在聊天和代码里。

### 4.3 省 token 的做法
1. **不发历史记录。** 每次调用只发：固定提示词 + 本考点数据 + 学生档案摘要（1–2 千 token）+ 本课最近几条消息。
2. **固定内容放前面。** 拼装顺序固定为：任务提示词 → 本阶段的协议规则 → 术语表 → 考点数据 → 档案摘要 → 本课消息。前四段在同一节课里不变，DeepSeek 会自动缓存命中。
3. **能用代码做的不调模型。** 选择题批改、对错表、掌握度、复查调度、成果页全部用代码算（03 的 2.1）。
4. **讲解可复用。** 小概念讲解生成后存进 `sub_concepts.explanation`，同一讲法下次直接用；换讲法时才重新生成。
5. `llm_calls` 记录缓存命中 token，周报里能看到省了多少。

### 4.4 看图模型（第 10 题）
- **首选：DeepSeek 的 `deepseek-flash`。** 按 DeepSeek 文档和近期资料，这个模型从 2026-09 起支持图片输入。用它的话一把 key 就够，价格也低。
- **备选：通义千问的视觉模型（Qwen-VL 系列）。** 中文印刷体和公式的识别口碑好，接口兼容 OpenAI 格式，适配层不用改。
- **决定方法：** 阶段 4 开始时，用《数学逆袭必背考点》（扫描版）和《数学实战秒杀》（公式乱码）各抽 10 页做对比，比较公式和页码的识别正确率。DeepSeek 达标就只用它，不达标就把 `vision_extract` 路由到备选模型。
- 模型名和单图计费在接入前以官方文档为准再核一遍。

### 4.5 结构化输出
出题、诊断、意图分类要求模型返回 JSON，用 zod 校验。校验失败带上错误信息重试 1 次，再失败就记日志，并给学生显示文字版退路（B2）。

## 5. 输出检查器
发给学生的每条模型输出都先过检查器：
- 编号式标签正则（`规则\s*\d+`、`陷阱\s*[①②1-9]`、`类型\s*[A-Z]` 等）+ 每科 `bannedLabels`：命中就带原因打回重写，最多 2 次；还不通过就不发，记为 ❌ 并进自查清单。
- 讲解超过长度上限：打回拆短。
- 题目自检：正确选项位置分布（D21）、题干和错误选项的字面重合（D22）、冲刺年份（D23，出题器先硬过滤，检查器再查一遍）。
- 表外术语：阶段 1 只记录，不拦截。

## 6. 阶段 1 任务拆分

目标：用逻辑第 08、09 讲上完一节课。

| # | 任务 | 产出 | 对应验收 |
| --- | --- | --- | --- |
| 1 | 项目骨架：Next.js、Drizzle、PostgreSQL、Vitest、docker-compose | 能启动、能跑空测试 | — |
| 2 | 数据库表（第 3 节中阶段 1 用到的部分）+ 迁移 | schema.ts | — |
| 3 | seed 导入脚本：考点、术语、书上原话、默认协议、错题样例 | `npm run seed` | 原型数据当测试用例 |
| 4 | 教学引擎状态机 + 转移表 + 硬约束，纯函数 | engine/ + 单元测试 | 答错后不会直接出新题；新考点第一条是讲解 |
| 5 | 规则小测出题器：混排 `confusableWith`、打乱选项 | quiz-builder + 测试 | 用 L7/L8 场景，小测里两类题混在一起 |
| 6 | 批改与对错表：代码判对错，引用书上原话 + 页码 | grading + 测试 | 每轮都出现对错表，全对也出现 |
| 7 | 大模型适配层（openai-compatible）+ 路由 + 调用日志 + 自带 key 的加密存储 | llm/ | — |
| 8 | 任务提示词：讲解、重讲（含判断步骤）、出题、错因诊断、意图分类、插问回答 | llm/tasks/ | D19、D5、B8 |
| 9 | 输出检查器 | checker/ + 测试 | "规则 1""陷阱①"被拦下 |
| 10 | 上课接口（SSE）：开课、作答、插问、继续 | api/lesson | 插问后回到原步骤 |
| 11 | 上课页：消息流、卡片（选择 + 自由输入）、对错表、流程步骤高亮、插问框 | 页面 | 讲解先显示再出卡片；卡片失败退回文字 |
| 12 | 单账号登录 + 设置页（模型配置） | 页面 | — |
| 13 | 端到端试跑一节课，写 `docs/progress.md` | 验收记录 | 08 阶段 1 全部验收项 |

任务 4–6、9 不需要 key，可以先做。任务 7 之后需要 key 才能真正试跑。

## 7. 需要负责人确认的点

1. 技术栈：TypeScript 全栈 + Next.js + PostgreSQL + Drizzle + pg-boss。
2. 仓库可见性：改私有，还是保持公开、敏感数据不进仓库。
3. 自有服务器的基本情况（系统、能否装 Docker），在部署前告诉我就行，不影响阶段 1。
