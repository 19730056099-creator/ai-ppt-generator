import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto('http://127.0.0.1:3000/');
await page.click('#sample-btn');
await page.click('#generate-btn');
const t0 = Date.now();
let firstTokenAt = null;
const interval = setInterval(async () => {
  const s = await page.evaluate(() => ({
    view: document.getElementById('present-view').classList.contains('hidden') ? 'generating' : 'present',
    status: document.getElementById('gen-status')?.textContent,
    streamLen: document.getElementById('gen-stream')?.textContent.length,
    barW: document.getElementById('progress-bar')?.style.width,
    barClass: document.getElementById('progress-bar')?.className,
  }));
  if (s.streamLen > 0 && !firstTokenAt) firstTokenAt = Date.now();
  console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s 视图=${s.view} 状态=${s.status} 流长度=${s.streamLen} 进度条=${s.barW} (${s.barClass})`);
  if (s.view === 'present') { clearInterval(interval); console.log(`首 token 延迟=${firstTokenAt ? ((firstTokenAt - t0) / 1000).toFixed(1) : 'N/A'}s 页面错误=${errors.length}`); await browser.close(); process.exit(0); }
}, 2000);
setTimeout(() => { clearInterval(interval); console.log('TIMEOUT 180s'); browser.close(); process.exit(1); }, 180000);
