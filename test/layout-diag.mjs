import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const server = spawn(process.execPath, ['server.js'], { cwd: '/home/mengzhouyi/case-ai-ppt-generator', env: { ...process.env, PORT: '3226', AI_MOCK: '1' }, stdio: 'ignore' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 50; i++) { try { const r = await fetch('http://127.0.0.1:3226/api/health'); if (r.ok) break; } catch {} await wait(200); }
const browser = await chromium.launch({ headless: true });

async function measure(viewport) {
  const ctx = await browser.newContext({ viewport, isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:3226/');
  const inputOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  await page.click('#sample-btn');
  await page.click('#generate-btn');
  await page.waitForSelector('#present-view:not(.hidden)', { timeout: 30000 });
  await wait(500);
  const m = await page.evaluate(() => {
    const tb = document.querySelector('#present-toolbar').getBoundingClientRect();
    const wrap = document.querySelector('#stage-wrap').getBoundingClientRect();
    const slide = document.querySelector('#slide-root .slide').getBoundingClientRect();
    const nav = document.querySelector('#deck-nav').getBoundingClientRect();
    const dots = document.querySelector('#dots').getBoundingClientRect();
    return {
      viewport: [window.innerWidth, window.innerHeight],
      toolbar: { h: Math.round(tb.height), rows: [...document.querySelectorAll('#present-toolbar > *')].map((e) => Math.round(e.getBoundingClientRect().top)) },
      wrap: { w: Math.round(wrap.width), h: Math.round(wrap.height) },
      slide: { w: Math.round(slide.width), h: Math.round(slide.height) },
      scale: +(slide.width / 960).toFixed(3),
      slideFitsInWrap: slide.left >= wrap.left - 1 && slide.right <= wrap.right + 1 && slide.top >= wrap.top - 1 && slide.bottom <= wrap.bottom + 1,
      navInViewport: nav.bottom <= window.innerHeight + 1 && nav.left >= 0,
      dotsAboveNav: dots.top <= nav.top - 2,
      bodyNoHScroll: document.documentElement.scrollWidth <= window.innerWidth + 1,
    };
  });
  await ctx.close();
  return { inputOverflow, ...m };
}

console.log('▶ 390×844 竖屏');
console.log(JSON.stringify(await measure({ width: 390, height: 844 }), null, 2));
console.log('▶ 844×390 横屏');
console.log(JSON.stringify(await measure({ width: 844, height: 390 }), null, 2));
console.log('▶ 1280×800 桌面');
console.log(JSON.stringify(await measure({ width: 1280, height: 800 }), null, 2));

await browser.close(); server.kill();
