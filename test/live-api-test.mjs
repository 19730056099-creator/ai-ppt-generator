#!/usr/bin/env node
/**
 * live-api-test.mjs — 真实大模型接口联调（读取 .env 中的 Key）
 * 用法：node test/live-api-test.mjs [文案文件]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = '3230';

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

const server = spawn(process.execPath, ['server.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT, AI_MOCK: '0' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
server.stdout.on('data', (d) => (log += d));
server.stderr.on('data', (d) => (log += d));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
const check = (n, c, e = '') => { console.log(`${c ? '  ✔' : '  ✘'} ${n}${e ? ' — ' + e : ''}`); if (!c) failures++; };

try {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/api/health`); if (r.ok) break; } catch (_) {}
    await wait(300);
  }
  const health = await (await fetch(`http://127.0.0.1:${PORT}/api/health`)).json();
  check('服务启动且已读取 .env 中的 Key', health.keyConfigured === true);
  check(`模型为 ${health.model}`, !!health.model, health.model);

  const resp = await fetch(`http://127.0.0.1:${PORT}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: SAMPLE, model: health.model }), // 显式回传模型，验证请求级配置路径
  });
  check('SSE 响应 200', resp.status === 200, `status=${resp.status}`);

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
        if (line.startsWith('data: ')) {
          try { events.push(JSON.parse(line.slice(6))); } catch (_) {}
        }
      }
    }
  }

  const tokens = events.filter((e) => e.type === 'token');
  const doneEvt = events.find((e) => e.type === 'done');
  const errEvt = events.find((e) => e.type === 'error');
  if (errEvt) console.error('  上游错误:', errEvt.message);

  check('真实模型流式返回 token', tokens.length >= 20, `tokens=${tokens.length}`);
  check('包含进度事件', events.some((e) => e.type === 'progress'));
  check('进度事件携带已生成页数', events.some((e) => e.type === 'progress' && typeof e.slides === 'number'));
  const waiting = events.filter((e) => e.type === 'status' && e.stage === 'waiting');
  if (waiting.length) console.log(`  ℹ 思考期反馈：收到 ${waiting.length} 条等待状态（首个 token 前有可见过程）`);
  else console.log('  ℹ 首个 token 到达较快（<6s），未触发等待心跳');
  check('包含 done 事件', !!doneEvt);
  check('done 回显请求级模型', doneEvt?.model === health.model, doneEvt?.model);
  const slides = doneEvt?.result?.slides ?? [];
  check('页数在 6~12 之间', slides.length >= 6 && slides.length <= 12, `实际 ${slides.length}`);
  for (const s of slides) check(`slide 合法（${s.layout}）`, typeof s.title === 'string' && Array.isArray(s.points));
  check('首尾 cover/ending', slides[0]?.layout === 'cover' && slides.at(-1)?.layout === 'ending');
  console.log('  生成标题:', doneEvt?.result?.title);
  console.log('  页标题:', slides.map((s) => s.title).join(' | '));
  if (doneEvt) fs.writeFileSync(path.join(__dirname, 'output', 'live-api-result.json'), JSON.stringify(doneEvt.result, null, 2));
  console.log('  （结果已存 test/output/live-api-result.json）');
} catch (e) {
  failures++;
  console.error('✘ 联调异常:', e.message);
  console.error('服务器日志:\n' + log.slice(-2000));
} finally {
  server.kill();
}
console.log(failures === 0 ? '\n✅ 真实接口联调通过' : `\n❌ ${failures} 项失败`);
process.exit(failures === 0 ? 0 : 1);
