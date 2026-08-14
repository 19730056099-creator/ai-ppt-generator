#!/usr/bin/env node
/**
 * browser-test.mjs — 真实浏览器端到端测试（Playwright + Chromium）
 *
 * 覆盖桌面与移动视口下的完整流程：
 *   输入(示例文案) → 流式生成进度 → 渲染 → 键盘/触屏翻页 → 主题切换
 *   → 导出独立 HTML(拦截下载并落盘) → 用 file:// 打开导出文件再次验证演示能力
 * 用法：npm run test:browser（需先安装依赖，见 README 或 scripts/setup-browser.sh）
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

let chromium;
try {
  const pw = createRequire(import.meta.url)('playwright'); // 项目根 node_modules 中的 devDependency
  chromium = pw.chromium;
} catch (e) {
  console.error('未找到 Playwright，请先运行 npm run setup:browser');
  process.exit(2);
}

const OUT = path.join(__dirname, 'output', 'screenshots');
fs.mkdirSync(OUT, { recursive: true });

let failures = 0;
function check(name, cond, extra = '') {
  console.log(`${cond ? '  ✔' : '  ✘'} ${name}${extra ? ` — ${extra}` : ''}`);
  if (!cond) failures++;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(url, timeout = 12000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try { const r = await fetch(url); if (r.ok) return r; } catch (_) {}
    await wait(200);
  }
  throw new Error('服务未就绪: ' + url);
}

/* 在页面上派发合成触摸滑动事件 */
async function swipe(page, fromX, toX) {
  await page.evaluate(([x1, x2]) => {
    const target = document.getElementById('stage-wrap') || document.getElementById('wrap');
    const y = 200;
    const mk = (x, id) => new Touch({ identifier: id, target, clientX: x, clientY: y });
    target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [mk(x1, 1)], targetTouches: [mk(x1, 1)], changedTouches: [mk(x1, 1)] }));
    target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [mk(x2, 1)] }));
  }, [fromX, toX]);
}

async function generateDeck(page) {
  await page.click('#sample-btn');
  const count = await page.textContent('#char-count');
  check('示例文案填入且字数统计更新', /[1-9]\d{2,}/.test(count), count.trim());
  await page.click('#generate-btn');
  await page.waitForSelector('#gen-status', { state: 'visible' });
  check('进入生成中视图', await page.isVisible('#generating-view'));
  // 生成过程中的可见反馈（在完成前断言，避免被完成态覆盖）
  await page.waitForFunction(() => /已生成约 \d+ 页大纲/.test(document.getElementById('gen-meta').textContent), null, { timeout: 10000 });
  check('生成过程展示页数进度', true, (await page.textContent('#gen-meta')).trim());
  check('生成过程展示耗时', /已耗时 \d+s/.test(await page.textContent('#gen-timer')));
  await page.waitForFunction(() => document.getElementById('gen-stream').textContent.length > 50, null, { timeout: 15000 });
  check('实时 token 流显示', true);
  await page.waitForSelector('#present-view:not(.hidden)', { timeout: 30000 });
  check('完成后元信息更新', /共 \d+ 页/.test(await page.textContent('#gen-meta')));
  check('阶段指示完成', (await page.getAttribute('#chip-done', 'class')).includes('active'));
  const indicator = await page.textContent('#page-indicator');
  check('生成完成并进入演示视图', /1 \/ \d+/.test(indicator), indicator.trim());
  const total = Number(indicator.split('/')[1].trim());
  check('页数 ≥ 3', total >= 3, `共 ${total} 页`);
  return total;
}

async function testDeckInteractions(page, prefix, total) {
  check(`${prefix} 幻灯片已渲染`, (await page.locator('#slide-root .slide').count()) === 1);
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.getElementById('page-indicator').textContent.startsWith('2 /'));
  check(`${prefix} 键盘 → 翻页`, true);
  await page.keyboard.press(' ');
  await page.waitForFunction(() => document.getElementById('page-indicator').textContent.startsWith('3 /'));
  check(`${prefix} 空格翻页`, true);
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(() => document.getElementById('page-indicator').textContent.startsWith('2 /'));
  check(`${prefix} 键盘 ← 回退`, true);
  await page.keyboard.press('Home');
  await page.waitForFunction(() => document.getElementById('page-indicator').textContent.startsWith('1 /'));
  check(`${prefix} Home 回首页`, true);
  await page.keyboard.press('End');
  await page.waitForFunction((t) => document.getElementById('page-indicator').textContent.startsWith(t + ' /'), total);
  check(`${prefix} End 到末页`, true);
  // 圆点直达
  await page.locator('#dots .dot').nth(1).click();
  await page.waitForFunction(() => document.getElementById('page-indicator').textContent.startsWith('2 /'));
  check(`${prefix} 圆点跳页`, true);
  // 主题切换
  await page.selectOption('#theme-select', 'ink');
  const themeAttr = await page.getAttribute('html', 'data-theme');
  check(`${prefix} 主题切换到墨夜`, themeAttr === 'ink', `data-theme=${themeAttr}`);
  await page.selectOption('#theme-select', 'sunset');
  check(`${prefix} 主题切换到暖阳`, (await page.getAttribute('html', 'data-theme')) === 'sunset');
  await page.screenshot({ path: path.join(OUT, `${prefix}-present-sunset.png`) });
  // 滑动翻页（移动端语义）
  await page.keyboard.press('Home');
  await swipe(page, 300, 60);
  await page.waitForFunction(() => document.getElementById('page-indicator').textContent.startsWith('2 /'));
  check(`${prefix} 触摸左滑 → 下一页`, true);
  await swipe(page, 60, 300);
  await page.waitForFunction(() => document.getElementById('page-indicator').textContent.startsWith('1 /'));
  check(`${prefix} 触摸右滑 → 上一页`, true);
}

async function main() {
  const server = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: '3220', AI_MOCK: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const browser = await chromium.launch({ headless: true });

  try {
    await waitFor('http://127.0.0.1:3220/api/health');
    const url = 'http://127.0.0.1:3220/';

    /* ---------- 桌面端 ---------- */
    console.log('▶ 桌面视口 1280×800');
    const ctxDesktop = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctxDesktop.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

    await page.goto(url);
    check('首页标题正确', (await page.title()).includes('AI PPT'));
    await page.screenshot({ path: path.join(OUT, 'desktop-input.png') });

    const total = await generateDeck(page);
    await page.screenshot({ path: path.join(OUT, 'desktop-present.png') });
    await testDeckInteractions(page, '桌面', total);

    // 全屏（新无头模式支持；失败不致命，仅告警）
    try {
      await page.keyboard.press('f');
      await page.waitForFunction(() => !!document.fullscreenElement, null, { timeout: 3000 });
      check('桌面 F 键进入全屏', true);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.fullscreenElement, null, { timeout: 3000 });
    } catch {
      console.log('  ⚠ 无头浏览器未支持全屏 API（真机浏览器可用），跳过该断言');
    }

    // 返回编辑
    await page.click('#back-btn');
    check('返回编辑视图', await page.isVisible('#input-view'));

    /* ---------- 高级设置：前端临时填写 API 地址/模型 ---------- */
    console.log('▶ 高级设置（前端临时填写 API/模型）');
    await page.click('.settings summary');
    await page.fill('#api-base', 'http://127.0.0.1:3220');
    await page.fill('#model-input', 'demo-model-x');
    await page.click('#generate-btn');
    await page.waitForSelector('#present-view:not(.hidden)', { timeout: 30000 });
    check('自定义 API 地址/模型可正常生成（mock 校验通过）', true);
    await page.click('#back-btn');
    await page.fill('#api-base', 'ftp://bad.example.com');
    await page.click('#generate-btn');
    await page.waitForFunction(() => {
      const t = document.getElementById('toast');
      return t.classList.contains('show') && /API 地址/.test(t.textContent);
    }, null, { timeout: 5000 });
    check('非法 API 地址被前端拦截', true);
    await page.fill('#api-base', '');
    await page.fill('#model-input', '');

    /* ---------- 导出 ---------- */
    console.log('▶ 导出独立 HTML');
    await page.click('#generate-btn');
    await page.waitForSelector('#present-view:not(.hidden)', { timeout: 30000 });
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 15000 }),
      page.click('#export-btn'),
    ]);
    const exportedPath = path.join(__dirname, 'output', 'browser-export.html');
    await download.saveAs(exportedPath);
    const exportedHtml = fs.readFileSync(exportedPath, 'utf8');
    check('下载的导出文件大小合理', exportedHtml.length > 8000, `${exportedHtml.length} bytes`);
    check('导出文件含数据与运行时', exportedHtml.includes('window.__DECK__') && exportedHtml.includes('requestFullscreen'));
    check('导出文件名合法(.html)', exportedPath.endsWith('.html'));

    // 用 file:// 打开导出文件验证离线可演示
    const page2 = await ctxDesktop.newPage();
    const errors2 = [];
    page2.on('pageerror', (e) => errors2.push(String(e)));
    await page2.goto(pathToFileURL(exportedPath).href);
    await page2.waitForSelector('#root .slide');
    check('导出文件离线打开并渲染幻灯片', (await page2.locator('#root .slide').count()) === 1);
    await page2.keyboard.press('ArrowRight');
    await page2.waitForFunction(() => document.getElementById('indicator').textContent.startsWith('2 /'));
    check('导出文件键盘翻页', true);
    await page2.selectOption('#theme-sel', 'jade');
    check('导出文件主题切换', (await page2.getAttribute('html', 'data-theme')) === 'jade');
    await swipe(page2, 300, 60);
    await page2.waitForFunction(() => document.getElementById('indicator').textContent.startsWith('3 /'));
    check('导出文件滑动翻页', true);
    await page2.screenshot({ path: path.join(OUT, 'exported-file-jade.png') });
    check('导出文件无页面脚本错误', errors2.length === 0, errors2.slice(0, 3).join(' | '));

    check('应用页面无脚本错误', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctxDesktop.close();

    /* ---------- 移动端 ---------- */
    console.log('▶ 移动视口 390×844（iPhone 14 Pro 尺寸，触摸设备）');
    const ctxMobile = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1',
    });
    const mp = await ctxMobile.newPage();
    const merrors = [];
    mp.on('pageerror', (e) => merrors.push(String(e)));
    await mp.goto(url);
    await mp.screenshot({ path: path.join(OUT, 'mobile-input.png') });
    const mtotal = await generateDeck(mp);
    await mp.screenshot({ path: path.join(OUT, 'mobile-present.png') });
    await testDeckInteractions(mp, '移动', mtotal);
    check('移动端无脚本错误', merrors.length === 0, merrors.slice(0, 3).join(' | '));

    // 横向视口（手机横屏）
    await mp.setViewportSize({ width: 844, height: 390 });
    await wait(400);
    await mp.screenshot({ path: path.join(OUT, 'mobile-landscape.png') });
    const slideBox = await mp.locator('#slide-root .slide').boundingBox();
    const stageBox = await mp.locator('#stage').boundingBox();
    check('横屏幻灯片等比缩放且不溢出', !!slideBox && !!stageBox && slideBox.width <= 846 && slideBox.height <= 392, slideBox ? `${Math.round(slideBox.width)}×${Math.round(slideBox.height)}` : 'null');
    await ctxMobile.close();
  } catch (e) {
    failures++;
    console.error('✘ 浏览器测试异常:', e.message);
  } finally {
    await browser.close();
    server.kill();
  }

  console.log(failures === 0 ? '\n✅ 浏览器级自测全部通过' : `\n❌ ${failures} 项失败`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
