# AI PPT 生成器

**长文案 → AI 拆解 → 网页 PPT** 的全栈应用：粘贴长文案，后端调用 OpenAI 兼容协议的大模型
（默认 `deepseek-v4-pro`）**流式**拆解为多页 PPT 结构，前端实时显示生成进度并渲染为网页演示，
支持全屏演示、键盘/触屏翻页、4 套配色主题，并可导出为**可离线打开的独立 HTML 文件**。

> 源码仓库：https://github.com/19730056099-creator/ai-ppt-generator

## 功能一览

- **输入与生成**：粘贴长文案（最多 10 万字）→ 一键生成，AI 自动拆解为 6~12 页结构
  （cover / section / content / twoCol / quote / ending 六种版式）。
- **临时配置（云端友好）**：页面「⚙️ 高级设置」可**临时填写 API 地址 / 模型 ID / API Key**，
  仅随本次请求发送、不写入服务器——部署到云端后**无需在服务器配置任何环境变量**即可使用；
  API 地址与模型会记住在本浏览器（localStorage），Key 仅存会话内存。
- **实时反馈**：后端以 SSE 流式转发模型输出，前端实时显示状态、原始 token 流与进度条。
- **网页 PPT**：960×540 基准画布等比自适应缩放，兼容 PC / 平板 / 手机（含横竖屏）。
- **演示交互**：`← → ↑ ↓ 空格 PageUp/PageDown` 翻页、`Home/End` 跳首尾、`F` 全屏、`Esc` 退出、
  触屏左右滑动、底部圆点直达任意页。
- **多主题**：晴空·蓝 / 墨夜·黑 / 暖阳·橙 / 松石·绿（≥3 套），选择记忆到 localStorage。
- **独立导出**：一键下载单文件 HTML——内嵌数据、全部样式与演示运行时（翻页/键盘/全屏/主题切换），
  双击即可离线演示，无任何外部资源依赖。

## 快速开始

```bash
# 1. 配置 API Key（三选一，见下文「API Key 配置」）
cp .env.example .env   # 然后编辑 .env 填入 DEEPSEEK_API_KEY

# 2. 启动（零 npm 依赖，Node ≥ 18）
npm start              # 或 node server.js

# 3. 打开浏览器
#    http://localhost:3000
```

无 Key 时也可体验完整流程：`AI_MOCK=1 npm start`（本地模拟流式拆解）。
也可以在页面「⚙️ 高级设置」中临时填写 Key——**仅保存在浏览器内存中**，刷新即失效，不会落盘。

## API Key 配置（不硬编码）

按以下优先级读取，代码中不含任何密钥：

1. 请求体中的 `key` 字段（页面「高级设置」临时填写，仅随请求发送）
2. 环境变量 `DEEPSEEK_API_KEY` → `AI_API_KEY` → `OPENAI_API_KEY`
3. 项目根目录 `.env` 文件（已被 `.gitignore` 忽略）

API 地址与模型同样支持请求级覆盖（`baseUrl` / `model` 字段），优先级高于环境变量与 `.env`。

## 云端部署

服务器**零 npm 依赖**，且由于 API 地址/模型/Key 可在前端临时填写，**无需任何环境变量即可运行**。
任一支持 Node.js 长连接的平台均可（Render / Railway / Fly.io / Zeabur / 任意 VPS）：

```bash
node server.js          # 平台自动注入 PORT；本地默认 3000，监听 0.0.0.0
```

可选的环境变量（作为前端留空时的默认值）：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DEEPSEEK_API_KEY` | — | 默认密钥（前端临时填写优先） |
| `DEEPSEEK_BASE_URL` | `https://api.deepseek.com/v1` | 默认接口地址 |
| `DEEPSEEK_MODEL` | `deepseek-v4-pro` | 默认模型 ID |
| `PORT` | `3000` | 服务端口 |
| `AI_MOCK` | `0` | `1` = 无 Key 模拟模式（演示/自测） |

> ⚠️ **安全提示**：因前端可指定任意 OpenAI 兼容地址，服务端已强制公网地址必须 `https`
> （本机回环地址允许 `http` 以便调试），防止实例被当作开放代理（SSRF）。
> 若在不可信的多租户场景部署，建议固定服务器端 `DEEPSEEK_BASE_URL` 并移除前端输入项。

SSE 说明：生成接口为 `text/event-stream` 长连接，已带 `X-Accel-Buffering: no` 并在模型
"思考期"每 8 秒发送保活心跳，可穿过 Nginx 等反代；若平台 CDN 有响应缓冲，请关闭该域名的缓冲。

## 架构

```
server.js                 零依赖 Node 后端：静态托管 + /api/generate(SSE) + /api/health
  └─ 流式代理 OpenAI 兼容 /chat/completions（stream:true）
  └─ JSON 提取/结构校验，失败自动发起一次"修复"请求
public/
  index.html               三视图：输入 / 生成中 / 演示
  styles.css               应用外壳样式（响应式）
  app.js                   前端逻辑：SSE 消费、翻页、全屏、主题、导出
  export-builder.js        独立 HTML 构建器 + 共享幻灯片渲染函数 + 主题定义
test/
  self-test.mjs            端到端自测（npm test）
  browser-test.mjs         浏览器级全流程测试（npm run test:browser）
  layout-diag.mjs          多视口布局诊断（npm run test:layout）
scripts/
  setup-browser.sh         安装 Playwright + Chromium
```

## 自测

```bash
npm test                 # 端到端自测（无需浏览器/Key）：SSE 全事件流、JSON 解析、导出 HTML、错误路径
npm run setup:browser    # 安装 Playwright + Chromium（缓存于 .test-browser/，已 gitignore）
npm run test:browser     # 真实浏览器全流程：桌面 + iPhone 视口，输入→生成→翻页→主题→导出→离线打开
npm run test:layout      # 三视口布局诊断（缩放/溢出/控件遮挡）
```

覆盖：健康检查、静态托管与路径穿越防护、Mock 模式 SSE 全事件流（status/token/progress/done）、
JSON 解析与结构归一化（代码围栏/夹带文字/异常字段）、deck 结构校验（cover/ending、points）、
导出 HTML 自包含性（无外链/内嵌数据与运行时）、无 Key 错误路径、空输入校验，
以及浏览器内的键盘/空格/Home/End/圆点翻页、触屏滑动、主题切换、全屏、
导出文件离线演示（file://）、移动竖屏/横屏与桌面布局。截图输出至 `test/output/screenshots/`。

## 接口

- `GET /api/health` — 服务状态（模型、是否已配置 Key、是否 mock）
- `POST /api/generate` — 请求 `{ "text": "长文案", "key?": "sk-...", "baseUrl?": "https://…", "model?": "…" }`，
  响应 `text/event-stream`，事件：`status`（阶段消息，含思考期等待心跳）、`token`（增量文本）、
  `progress`（0~1 进度 + 已生成页数）、`done`（`{result: {title, slides[]}}`）、`error`（错误消息）。
  请求级 `baseUrl`/`model`/`key` 优先于服务器配置；公网 API 地址强制 https（回环除外）。
