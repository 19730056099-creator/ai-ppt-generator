#!/usr/bin/env node
/**
 * self-test.mjs — 端到端自测（无需浏览器与 API Key）
 *
 * 覆盖：
 *  1. 服务启动 + /api/health 状态
 *  2. 静态资源托管（首页/脚本）
 *  3. AI_MOCK=1 下 POST /api/generate 的 SSE 全事件流（status/token/progress/done）
 *  4. 生成的 deck 结构合法性（cover/ending、slides、points）
 *  5. 导出 HTML：自包含（无外链）、内嵌数据/主题/翻页与全屏运行时
 *  6. 无 Key 且非 mock 时的明确错误路径
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const { buildExportHtml, THEMES } = require(path.join(ROOT, 'public', 'export-builder.js'));
const { parseDeck, extractJson, buildMockDeck, resolveConfig } = require(path.join(ROOT, 'server.js'));

let failures = 0;
function check(name, cond, extra = '') {
  console.log(`${cond ? '  ✔' : '  ✘'} ${name}${extra ? ` — ${extra}` : ''}`);
  if (!cond) failures++;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(url, timeout = 12000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const r = await fetch(url);
      if (r.ok) return r;
    } catch (_) { /* 还没就绪 */ }
    await wait(200);
  }
  throw new Error('服务未就绪: ' + url);
}

const SAMPLE = [
  '「智汇笔记」AI 会议纪要助手 3.0 正式发布。新版聚焦三大升级：第一，实时语音转写准确率提升至 98%，',
  '支持中英日韩四国语言与行业术语库；第二，会后一分钟自动生成结构化纪要，智能提炼议题、结论、待办与责任人；',
  '第三，多端同步，手机、电脑、平板无缝接力，离线也可回看。',
  '为什么值得升级？传统会议记录平均每人每周耗费 2.5 小时整理，纪要遗漏率达 27%。',
  '智汇笔记通过大模型语义理解，把散乱的讨论还原成清晰的决策链路，让每场会议都有据可查、责任到人。',
  '企业版同步上线，支持私有化部署、权限分级与审计日志，已通过等保三级认证。',
  '上线首周购买企业版享 7 折优惠，教育与非营利机构长期免费。',
  '从今天起，把记录交给 AI，把时间还给思考。智汇笔记，让每一次讨论都变成可执行的结果。',
].join('');

async function sseGenerate(port, extraBody = {}) {
  const resp = await fetch(`http://127.0.0.1:${port}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: SAMPLE, ...extraBody }),
  });
  if (resp.status !== 200) throw new Error('HTTP ' + resp.status);
  const events = [];
  const reader = resp.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      for (const line of block.split('\n')) {
        if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)));
      }
    }
  }
  return events;
}

function spawnServer(env) {
  const s = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  s.stdout.on('data', (d) => (log += d));
  s.stderr.on('data', (d) => (log += d));
  s.log = () => log;
  return s;
}

async function main() {
  console.log('▶ 阶段 0：JSON 解析与结构归一化（单元）');
  {
    const ok1 = parseDeck('```json\n{"title":"T","slides":[{"layout":"content","title":"A","points":["p1","p2"]},{"title":"B"}]}\n```');
    check('带代码围栏的 JSON 可解析', ok1.title === 'T' && ok1.slides.length === 2);
    check('首页强制 cover / 尾页强制 ending', ok1.slides[0].layout === 'cover' && ok1.slides[1].layout === 'ending');
    check('缺 points 的页归一化为空数组', Array.isArray(ok1.slides[1].points));

    const ok2 = parseDeck('前缀说明文字 {"title":"X","slides":[{"layout":"quote","title":"金句"}]} 后缀文字');
    check('JSON 前后夹带文字也能提取', ok2.title === 'X');
    check('首页按约定归一为 cover', ok2.slides[0].layout === 'cover');

    let threw = false;
    try { parseDeck('完全没有 JSON 的普通文本回答'); } catch (_) { threw = true; }
    check('非 JSON 输出抛错（触发修复流程）', threw);

    const bad = parseDeck('{"slides":[{"layout":"unknown-layout","title":123,"points":[null,"ok"]}]}');
    check('异常字段被清洗（layout/数字标题/null 要点）', bad.slides[0].layout === 'cover' && typeof bad.slides[0].title === 'string' && bad.slides[0].points.length === 1);

    const mock = buildMockDeck(SAMPLE);
    check('mock deck 结构完整', mock.slides.length >= 5 && mock.slides[0].layout === 'cover' && mock.slides.at(-1).layout === 'ending');

    // 请求级配置（前端临时填写 API 地址/模型）
    const cfg = resolveConfig({ baseUrl: 'https://api.example.com/v1/', model: 'my-model-1' });
    check('请求级配置覆盖 API 地址/模型', cfg.baseUrl === 'https://api.example.com/v1' && cfg.model === 'my-model-1');
    let ssrf = false;
    try { resolveConfig({ baseUrl: 'http://evil.example.com' }); } catch (_) { ssrf = true; }
    check('公网 http 地址被拒绝（SSRF 防护）', ssrf);
    let badProto = false;
    try { resolveConfig({ baseUrl: 'ftp://x.com' }); } catch (_) { badProto = true; }
    check('非 http(s) 协议被拒绝', badProto);
    const loop = resolveConfig({ baseUrl: 'http://127.0.0.1:9999/v1', model: '' });
    check('回环地址允许 http（本地调试）', loop.baseUrl === 'http://127.0.0.1:9999/v1');
    let badModel = false;
    try { resolveConfig({ model: 'bad model!' }); } catch (_) { badModel = true; }
    check('非法模型 ID 被拒绝', badModel);
  }

  console.log('▶ 阶段 1：服务启动与静态托管（AI_MOCK=1, PORT=3210）');
  const server = spawnServer({ PORT: '3210', AI_MOCK: '1' });
  try {
    await waitFor('http://127.0.0.1:3210/api/health');
    const health = await (await fetch('http://127.0.0.1:3210/api/health')).json();
    check('health.ok=true', health.ok === true);
    check('health 报告 mock 模式', health.mock === true);
    const envModel = process.env.DEEPSEEK_MODEL;
    let dotenvModel = null;
    try {
      const dotenvText = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
      const m = dotenvText.match(/^\s*DEEPSEEK_MODEL\s*=\s*(.+)\s*$/m);
      if (m) dotenvModel = m[1].trim();
    } catch (_) { /* 无 .env 用默认值 */ }
    const expectedModel = envModel || dotenvModel || 'deepseek-v4-pro';
    check(`health 报告模型 ${expectedModel}`, health.model === expectedModel, `实际 ${health.model}`);

    const indexResp = await fetch('http://127.0.0.1:3210/');
    const html = await indexResp.text();
    check('首页 200 且含输入框', indexResp.status === 200 && html.includes('id="text-input"'));
    const cssResp = await fetch('http://127.0.0.1:3210/styles.css');
    check('styles.css 可访问', cssResp.status === 200 && (await cssResp.text()).includes('#text-input'));
    const ebResp = await fetch('http://127.0.0.1:3210/export-builder.js');
    const ebText = await ebResp.text();
    check('export-builder.js 可访问且含幻灯片样式', ebResp.status === 200 && ebText.includes('.slide') && ebText.includes('[data-theme="ink"]'));
    const jsResp = await fetch('http://127.0.0.1:3210/app.js');
    check('app.js 可访问', jsResp.status === 200);
    const notFound = await fetch('http://127.0.0.1:3210/no-such-file');
    check('未知路径返回 404', notFound.status === 404);
    const traversal = await fetch('http://127.0.0.1:3210/..%2F..%2Fetc%2Fpasswd');
    check('路径穿越被拦截(403/404)', [403, 404].includes(traversal.status));
    const badEnc = await fetch('http://127.0.0.1:3210/%zz');
    check('畸形编码返回 400 且服务不崩溃', badEnc.status === 400);
    const method = await fetch('http://127.0.0.1:3210/api/generate');
    check('GET /api/generate 返回 405', method.status === 405);
    const healthAfter = await fetch('http://127.0.0.1:3210/api/health');
    check('异常请求后服务仍存活', healthAfter.status === 200);

    console.log('▶ 阶段 2：SSE 流式生成（输入 → 生成）');
    const events = await sseGenerate(3210);
    check('包含 status 事件', events.some((e) => e.type === 'status'));
    const tokenCount = events.filter((e) => e.type === 'token').length;
    check('包含多个 token 事件（流式）', tokenCount >= 5, `tokens=${tokenCount}`);
    check('包含 progress 进度事件', events.some((e) => e.type === 'progress'));
    check('progress 事件携带已生成页数', events.some((e) => e.type === 'progress' && typeof e.slides === 'number' && e.slides >= 1));
    const done = events.find((e) => e.type === 'done');
    check('包含 done 事件且带 slides', done && Array.isArray(done.result.slides), `slides=${done?.result?.slides?.length}`);
    const slides = done?.result?.slides ?? [];
    check('页数 ≥ 3', slides.length >= 3, `实际 ${slides.length}`);
    for (const s of slides) {
      check(`slide 结构合法（${s.layout}）`, typeof s.title === 'string' && Array.isArray(s.points));
    }
    check('首尾布局为 cover/ending', slides[0]?.layout === 'cover' && slides.at(-1)?.layout === 'ending');

    const evCustom = await sseGenerate(3210, { baseUrl: 'http://127.0.0.1:3222', model: 'demo-model-x' });
    check('请求级自定义 API/模型在 mock 下通过校验并完成', evCustom.some((e) => e.type === 'done'));
    const evBadBase = await sseGenerate(3210, { baseUrl: 'http://evil.example.com' });
    check('SSE 拒绝公网 http 地址', evBadBase.some((e) => e.type === 'error' && /https/.test(e.message)));
    const evBadModel = await sseGenerate(3210, { model: 'bad model!' });
    check('SSE 拒绝非法模型 ID', evBadModel.some((e) => e.type === 'error' && /模型/.test(e.message)));

    console.log('▶ 阶段 3：导出独立 HTML');
    for (const themeId of Object.keys(THEMES)) {
      const exported = buildExportHtml(done.result, themeId);
      check(`主题 ${THEMES[themeId].name}：DOCTYPE+闭合`, /^<!doctype html>/i.test(exported) && exported.includes('</html>'));
      check(`主题 ${THEMES[themeId].name}：应用所选主题`, exported.includes(`data-theme="${themeId}"`));
      check(`主题 ${THEMES[themeId].name}：无外部资源`, !/<link/i.test(exported) && !/src="https?:/i.test(exported) && !/href="https?:/i.test(exported));
      check(`主题 ${THEMES[themeId].name}：内嵌数据与运行时`, exported.includes('window.__DECK__') && exported.includes('requestFullscreen') && exported.includes("getElementById('prev')"));
    }
    check('主题数量 ≥ 3', Object.keys(THEMES).length >= 3, `实际 ${Object.keys(THEMES).length}`);
    const outDir = path.join(__dirname, 'output');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'export-sample.html'), buildExportHtml(done.result, 'ink'));
    console.log('  （示例导出文件已写入 test/output/export-sample.html）');

    console.log('▶ 阶段 4：无 Key 且非 mock 的错误路径');
    const server2 = spawnServer({ PORT: '3211', AI_MOCK: '0', DEEPSEEK_API_KEY: '', AI_API_KEY: '', OPENAI_API_KEY: '' });
    try {
      await waitFor('http://127.0.0.1:3211/api/health');
      const ev2 = await sseGenerate(3211);
      const err = ev2.find((e) => e.type === 'error');
      check('返回明确错误事件', !!err, err?.message?.slice(0, 40));
      check('错误信息提示配置 Key', /Key|key/.test(err?.message ?? ''));
    } finally {
      server2.kill();
    }

    console.log('▶ 阶段 5：空输入校验');
    const ev3 = await sseGenerate(3210, { text: '   ' });
    check('空文案返回错误事件', ev3.some((e) => e.type === 'error'));
  } catch (e) {
    failures++;
    console.error('✘ 测试异常:', e.message);
    console.error('服务器日志:\n' + server.log());
  } finally {
    server.kill();
  }

  console.log(failures === 0 ? '\n✅ 全部自测通过' : `\n❌ ${failures} 项失败`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
