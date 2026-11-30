# AI 私人老师

把你手里的讲义，变成一个一对一、会记住你、按你的速度教的私人老师。

- 需求资料：`docs/spec/`
- 技术方案：`docs/tech-plan.md`
- 开发进度：`docs/progress.md`

## 在自己电脑上体验

需要 Node.js 22 或更新版本。

1. 下载代码，切到开发分支：

   ```bash
   git clone https://github.com/lazybaby520/teacher.git
   cd teacher
   git checkout claude/zen-keller-yqz7e7
   ```

2. 安装依赖：

   ```bash
   npm install
   ```

3. 配置模型：把 `.env.example` 复制成 `.env.local`，填上接口地址、key 和模型名。

4. 启动：

   ```bash
   npm run dev
   ```

5. 浏览器打开 http://localhost:3000 ，选一个考点，点"开始上课"。

上课记录存在 `storage/state.json`。删掉这个文件就能从头开始。

## 没有 key 时检查流程

`scripts/mock-llm.mjs` 是一个模拟的模型服务，只回固定内容，用来检查页面和流程：

```bash
node scripts/mock-llm.mjs
```

然后在 `.env.local` 里填 `LLM_BASE_URL=http://localhost:4010/v1`、`LLM_API_KEY=mock`、`LLM_MODEL=mock`。

## 测试

```bash
npm test
```
