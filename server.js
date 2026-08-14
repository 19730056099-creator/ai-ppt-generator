#!/usr/bin/env node
/**
 * AI PPT Generator — 零依赖 Node.js 后端
 *
 * 职责：
 *  1. 静态托管 public/ 前端资源
 *  2. POST /api/generate —— OpenAI 兼容协议的流式代理（SSE），把大模型输出
 *     以事件流（status / token / progress / done / error）实时推给前端
 *  3. 对模型输出做 JSON 提取、结构校验，必要时自动发起一次"修复"请求
 *
 * 配置（优先级：请求内 key > 环境变量 > 项目根目录 .env 文件）：
 *   DEEPSEEK_API_KEY | AI_API_KEY | OPENAI_API_KEY   接口密钥（绝不硬编码）
 *   DEEPSEEK_BASE_URL  默认 https://api.deepseek.com/v1
 *   DEEPSEEK_MODEL     默认 deepseek-v4-pro
 *   PORT               默认 3000
 *   AI_MOCK=1          无 Key 的演示/自测模式（模拟流式拆解）
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');

/* ---------------- .env 读取（不覆盖已存在的环境变量） ----------------
   注意：必须在下方配置常量求值之前执行，否则 .env 中的
   PORT / DEEPSEEK_BASE_URL / DEEPSEEK_MODEL 不会生效。 ---------------- */
function loadDotEnv() {
  const p = path.join(ROOT, '.env');
  if (!fs.existsSync(p)) return;
  const text = fs.readFileSync(p, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (!(m[1] in process.env)) process.env[m[1]] = v;
  }
}
loadDotEnv();

const PORT = Number(process.env.PORT || 3000);
const MOCK = process.env.AI_MOCK === '1' || process.env.AI_MOCK === 'true';
const BASE_URL = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
const MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-v4-pro';
const MAX_INPUT_CHARS = 100_000;
const MAX_TOKENS = 4096;

function resolveApiKey(reqKey) {
  if (reqKey && String(reqKey).trim()) return String(reqKey).trim();
  return process.env.DEEPSEEK_API_KEY || process.env.AI_API_KEY || process.env.OPENAI_API_KEY || '';
}

/* 请求级配置解析：前端可"临时填写"API 地址 / 模型 / Key（云端部署时无需服务器端配置）。
   安全约束：仅允许 http/https；非回环地址必须 https —— 防止部署实例被当作开放代理（SSRF）。 */
function resolveConfig(req) {
  const cfg = { key: resolveApiKey(req && req.key), baseUrl: BASE_URL, model: MODEL };
  if (!req || typeof req !== 'object') return cfg;
  if (typeof req.baseUrl === 'string' && req.baseUrl.trim()) {
    let u;
    try { u = new URL(req.baseUrl.trim()); } catch (_) {
      throw new Error('API 地址不合法，需形如 https://api.deepseek.com/v1');
    }
    const host = (u.hostname || '').toLowerCase();
    const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('API 地址仅支持 http/https 协议');
    if (u.protocol === 'http:' && !isLoopback) throw new Error('公网 API 地址必须使用 https（安全限制）');
    cfg.baseUrl = (u.origin + u.pathname).replace(/\/+$/, '');
  }
  if (typeof req.model === 'string' && req.model.trim()) {
    const m = req.model.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(m)) {
      throw new Error('模型 ID 不合法（仅允许字母/数字/._:-，最长 64 字符）');
    }
    cfg.model = m;
  }
  return cfg;
}

/* ---------------- SSE 发送器 ---------------- */

function sse(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  let closed = false;
  res.on('close', () => { closed = true; });
  // 每 8s 发送一条 SSE 注释行保活：防止模型"思考期"（首个 token 前）长时间无字节
  // 被浏览器/代理/网关按静默超时掐断连接，导致前端看不到任何生成过程。
  const pingTimer = setInterval(() => { if (!closed) res.write(': ping\n\n'); }, 8000);
  if (pingTimer.unref) pingTimer.unref();
  return {
    send(obj) { if (!closed) res.write(`data: ${JSON.stringify(obj)}\n\n`); },
    comment() { if (!closed) res.write(': ping\n\n'); },
    end() { if (!closed) { closed = true; clearInterval(pingTimer); res.end(); } },
  };
}

/* ---------------- 提示词 ---------------- */

function buildSystemPrompt() {
  return [
    '你是一名专业的演示文稿策划师。请把用户提供的长文案拆解为一套结构清晰的网页 PPT。',
    '只输出一个合法的 JSON 对象：不要输出任何解释文字、不要用 Markdown 代码块、不要输出省略号代替内容。',
    'JSON 结构如下：',
    '{',
    '  "title": "演示标题（不超过20字）",',
    '  "slides": [',
    '    { "layout": "cover",   "title": "封面标题", "subtitle": "副标题" },',
    '    { "layout": "section", "title": "章节标题", "note": "一句话说明" },',
    '    { "layout": "content", "title": "页标题", "points": ["要点1", "要点2"] },',
    '    { "layout": "twoCol",  "title": "页标题", "points": ["要点1", "要点2", "要点3", "要点4"] },',
    '    { "layout": "quote",   "title": "引语/金句", "subtitle": "出处或说明" },',
    '    { "layout": "ending",  "title": "谢谢观看", "subtitle": "结束语" }',
    '  ]',
    '}',
    '规则：',
    '1. 页数按内容量取 6~12 页；宁可精简。每页要点不超过 5 条，每条要点不超过 24 个字。',
    '2. 使用与原文相同的语言输出。',
    '3. 第 1 页用 cover，最后 1 页用 ending，中间按逻辑选用 section/content/twoCol/quote。',
    '4. 标题要提炼核心信息，不要照抄原文长句；要点用短句，去掉口头禅与冗余。',
    '5. 若原文包含数据、数字、结论，优先保留它们。',
  ].join('\n');
}

function buildUserPrompt(text) {
  return `以下是需要拆解成长文案：\n\n${text}\n\n请严格按照系统要求输出 JSON。`;
}

/* ---------------- 上游流式调用（OpenAI 兼容 SSE） ---------------- */

async function streamFromUpstream({ key, text, signal, onToken, baseUrl, model }) {
  const resp = await fetch(`${baseUrl || BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: model || MODEL,
      stream: true,
      temperature: 0.7,
      max_tokens: MAX_TOKENS,
      messages: [
        { role: 'system', content: buildSystemPrompt() },
        { role: 'user', content: buildUserPrompt(text) },
      ],
    }),
    signal,
  });
  if (!resp.ok) {
    let detail = '';
    try { detail = (await resp.text()).slice(0, 400); } catch (_) {}
    throw new Error(`上游 API 返回 ${resp.status}${detail ? '：' + detail : ''}`);
  }
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, '');
      buf = buf.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') return;
      try {
        const obj = JSON.parse(payload);
        const delta = obj.choices && obj.choices[0] && obj.choices[0].delta && obj.choices[0].delta.content;
        if (delta) onToken(String(delta));
      } catch (_) { /* 心跳/空行，忽略 */ }
    }
  }
}

async function repairJson(key, raw, signal, baseUrl, model) {
  const resp = await fetch(`${baseUrl || BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: model || MODEL,
      stream: false,
      temperature: 0,
      max_tokens: MAX_TOKENS,
      messages: [
        { role: 'system', content: '你是 JSON 修复器。把用户提供的文本修复成一个合法 JSON 对象，只输出 JSON，不要任何解释与代码块。' },
        { role: 'user', content: `请把下面文本修复为合法 JSON：\n\n${raw.slice(-8000)}` },
      ],
    }),
    signal,
  });
  if (!resp.ok) throw new Error(`JSON 修复请求失败（${resp.status}）`);
  const data = await resp.json();
  const content = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  return String(content || '');
}

/* ---------------- JSON 提取与结构校验 ---------------- */

const LAYOUTS = ['cover', 'section', 'content', 'twoCol', 'quote', 'ending'];

function extractJson(raw) {
  let t = String(raw).replace(/^\uFEFF/, '').trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) throw new Error('输出中未找到 JSON 对象');
  return JSON.parse(t.slice(start, end + 1));
}

function normalizeDeck(obj) {
  if (!obj || typeof obj !== 'object') throw new Error('JSON 顶层必须是对象');
  const title = String(obj.title || 'AI 演示文稿').slice(0, 40);
  if (!Array.isArray(obj.slides) || obj.slides.length === 0) throw new Error('缺少非空 slides 数组');
  const slides = obj.slides.map((s, i) => {
    if (s && typeof s === 'object') {
      let points = Array.isArray(s.points) ? s.points : [];
      if (!points.length && Array.isArray(s.content)) points = s.content;
      points = points.filter((p) => p != null).map((p) => String(p).trim()).filter(Boolean).slice(0, 6);
      return {
        layout: LAYOUTS.includes(s.layout) ? s.layout : (i === 0 ? 'cover' : 'content'),
        title: String(s.title || '').trim().slice(0, 60),
        subtitle: s.subtitle ? String(s.subtitle).trim().slice(0, 120) : '',
        note: s.note ? String(s.note).trim().slice(0, 200) : '',
        points,
      };
    }
    return { layout: 'content', title: `第 ${i + 1} 页`, subtitle: '', note: '', points: [String(s).slice(0, 200)] };
  });
  // 兜底：首页/尾页布局
  if (!slides[0].title) slides[0].title = title;
  slides[0].layout = 'cover';
  if (slides.length > 1) {
    slides[slides.length - 1].layout = 'ending';
    if (!slides[slides.length - 1].title) slides[slides.length - 1].title = '谢谢观看';
  }
  return { title, slides };
}

function parseDeck(raw) {
  return normalizeDeck(extractJson(raw));
}

/* ---------------- Mock 模式（无 Key 演示/自测） ---------------- */

function countSlides(raw) {
  const m = String(raw).match(/"layout"/g);
  return m ? m.length : 0;
}

function buildMockDeck(text) {
  const sentences = text
    .split(/[。！？!?.\n；;]+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length > 1);
  const title = (sentences[0] || 'AI 演示文稿').slice(0, 18);
  const slides = [{ layout: 'cover', title, subtitle: '由 AI 自动拆解生成', points: [] }];
  const layouts = ['content', 'twoCol', 'quote', 'content', 'section', 'twoCol'];
  const chunks = [];
  for (let i = 0; i < sentences.length; i += 3) chunks.push(sentences.slice(i, i + 3));
  chunks.slice(0, 8).forEach((c, i) => {
    const layout = layouts[i % layouts.length];
    const pts = c.map((s) => s.slice(0, 60));
    slides.push({
      layout,
      title: c[0].slice(0, 24),
      subtitle: layout === 'quote' ? `要点 ${i + 1}` : '',
      note: layout === 'section' ? `第 ${i + 1} 部分 · ${pts.length} 条要点` : '',
      points: layout === 'quote' ? [] : pts,
    });
  });
  if (slides.length < 3) {
    slides.push({ layout: 'content', title: '内容要点', points: sentences.slice(0, 4).map((s) => s.slice(0, 60)) });
  }
  slides.push({ layout: 'ending', title: '谢谢观看', subtitle: 'AI PPT Generator', points: [] });
  return { title, slides };
}

function mockStream(deck, send, signal) {
  return new Promise((resolve, reject) => {
    const json = JSON.stringify(deck);
    const chunks = [];
    for (let i = 0; i < json.length; i += 16) chunks.push(json.slice(i, i + 16));
    const expected = 1600;
    let sent = 0;
    let sentJson = '';
    let i = 0;
    const timer = setInterval(() => {
      if (signal.aborted) { clearInterval(timer); reject(new Error('aborted')); return; }
      if (i >= chunks.length) { clearInterval(timer); resolve(); return; }
      const c = chunks[i++];
      sent += c.length;
      sentJson += c;
      send.send({ type: 'token', delta: c });
      send.send({ type: 'progress', fraction: Math.min(0.98, sent / expected), slides: countSlides(sentJson), chars: sent });
    }, 12);
  });
}

/* ---------------- 请求处理 ---------------- */

function readJsonBody(req, limit) {
  return new Promise((resolve, reject) => {
    let body = '';
    let tooBig = false;
    req.on('data', (d) => {
      body += d;
      if (body.length > limit) { tooBig = true; req.destroy(); }
    });
    req.on('end', () => {
      if (tooBig) return reject(new Error(`文案过长（最多 ${MAX_INPUT_CHARS} 字）`));
      try { resolve(JSON.parse(body || '{}')); }
      catch (_) { reject(new Error('请求体不是合法 JSON')); }
    });
    req.on('error', reject);
  });
}

async function handleGenerate(req, res) {
  const send = sse(res);
  const controller = new AbortController();
  res.on('close', () => controller.abort());

  let parsed;
  try { parsed = await readJsonBody(req, MAX_INPUT_CHARS + 65536); }
  catch (e) { send.send({ type: 'error', message: e.message }); return send.end(); }

  const text = String(parsed.text || '').trim();
  if (!text) { send.send({ type: 'error', message: '文案为空，请输入内容' }); return send.end(); }
  if (text.length > MAX_INPUT_CHARS) {
    send.send({ type: 'error', message: `文案过长（最多 ${MAX_INPUT_CHARS} 字）` });
    return send.end();
  }

  /* 请求级配置（前端临时填写的 API 地址/模型/Key），校验失败直接报错 */
  let cfg;
  try { cfg = resolveConfig(parsed); }
  catch (e) { send.send({ type: 'error', message: e.message }); return send.end(); }

  send.send({ type: 'status', stage: 'connect', message: '已连接生成服务' });

  let waitingTimer = null; // 思考期可见反馈：每 6s 推送一次等待状态
  const clearWaitingTimer = () => { if (waitingTimer) { clearInterval(waitingTimer); waitingTimer = null; } };
  const startWaitingFeedback = (label) => {
    clearWaitingTimer();
    let seconds = 0;
    waitingTimer = setInterval(() => {
      if (controller.signal.aborted) return;
      seconds += 6;
      send.send({ type: 'status', stage: 'waiting', message: `${label}（已等待 ${seconds} 秒）` });
    }, 6000);
  };

  try {
    /* ---- Mock 模式 ---- */
    if (MOCK) {
      send.send({ type: 'status', stage: 'stream', message: '（AI_MOCK 模拟模式）正在生成演示结构…' });
      await mockStream(buildMockDeck(text), send, controller.signal);
      send.send({ type: 'done', result: buildMockDeck(text), mock: true, model: cfg.model });
      return send.end();
    }

    if (!cfg.key) {
      send.send({
        type: 'error',
        message: '未配置 API Key：请在页面「高级设置」中临时填写，或在服务器环境变量设置 DEEPSEEK_API_KEY（/ .env 文件）',
      });
      return send.end();
    }

    /* ---- 真实调用：流式转发（思考期心跳 + 页数进度反馈） ---- */
    send.send({ type: 'status', stage: 'stream', message: `AI（${cfg.model}）正在拆解文案…` });
    startWaitingFeedback(`模型正在思考`);
    let raw = '';
    let lastProgress = 0;
    const expectedChars = Math.min(MAX_TOKENS * 3.2, Math.max(1200, 900 + text.length * 0.18));
    const onToken = (delta) => {
      clearWaitingTimer();
      raw += delta;
      send.send({ type: 'token', delta });
      const frac = Math.min(0.95, raw.length / expectedChars);
      if (frac - lastProgress > 0.02) {
        lastProgress = frac;
        send.send({ type: 'progress', fraction: frac, slides: countSlides(raw), chars: raw.length });
      }
    };
    await streamFromUpstream({
      key: cfg.key, text, signal: controller.signal, onToken, baseUrl: cfg.baseUrl, model: cfg.model,
    });
    clearWaitingTimer();
    if (!raw.trim()) throw new Error('模型未返回任何内容');

    let result;
    try {
      result = parseDeck(raw);
    } catch (_) {
      send.send({ type: 'status', stage: 'repair', message: '结构解析失败，正在让模型修复 JSON…' });
      startWaitingFeedback('正在修复结构');
      const repaired = await repairJson(cfg.key, raw, controller.signal, cfg.baseUrl, cfg.model);
      clearWaitingTimer();
      try {
        result = parseDeck(repaired);
      } catch (_) {
        throw new Error('模型输出无法解析为 PPT 结构，请重试或缩短文案');
      }
    }
    send.send({ type: 'progress', fraction: 1, slides: result.slides.length, chars: raw.length });
    send.send({ type: 'done', result, model: cfg.model });
    send.end();
  } catch (e) {
    clearWaitingTimer();
    if (controller.signal.aborted) { send.end(); return; }
    send.send({ type: 'error', message: e && e.message ? e.message : '生成失败' });
    send.end();
  }
}

/* ---------------- 静态文件服务 ---------------- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); }
  catch (_) { res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Bad Request'); }
  if (rel === '/') rel = '/index.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== PUBLIC_DIR) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Forbidden');
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 Not Found');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, `http://${req.headers.host || 'localhost'}`); }
  catch (_) { res.writeHead(400); return res.end(); }

  if (req.method === 'GET' && url.pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({
      ok: true,
      service: 'ai-ppt-generator',
      model: MODEL,
      baseUrl: BASE_URL,
      keyConfigured: Boolean(resolveApiKey('')),
      mock: MOCK,
      node: process.version,
    }));
  }
  if (req.method === 'POST' && url.pathname === '/api/generate') return handleGenerate(req, res);
  if (url.pathname === '/api/generate') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'POST' });
    return res.end('Method Not Allowed');
  }
  if (req.method === 'GET') return serveStatic(req, res, url.pathname);
  res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Method Not Allowed');
});

if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[ai-ppt-generator] http://localhost:${PORT}`);
    console.log(`[ai-ppt-generator] model=${MODEL} base=${BASE_URL} mock=${MOCK} key=${resolveApiKey('') ? '已配置' : '未配置'}`);
  });
} else {
  // 供单元测试引用
  module.exports = { parseDeck, extractJson, normalizeDeck, buildMockDeck, resolveApiKey, resolveConfig };
}
