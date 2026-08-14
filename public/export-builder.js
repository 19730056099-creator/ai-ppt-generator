/*!
 * export-builder.js — 独立 HTML 导出构建器 + 共享渲染函数
 * 在浏览器中以 window.ExportBuilder 暴露，在 Node 中可直接 require 用于自测。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ExportBuilder = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  /* 主题清单（要求至少 3 套） */
  var THEMES = {
    sky: { name: '晴空 · 蓝' },
    ink: { name: '墨夜 · 黑' },
    sunset: { name: '暖阳 · 橙' },
    jade: { name: '松石 · 绿' },
  };

  /* 单页渲染函数：纯 DOM，无闭包依赖，同时被 app 与导出运行时复用 */
  function renderSlide(slide, index, total) {
    var el = document.createElement('div');
    el.className = 'slide ' + (slide.layout || 'content');

    var num = document.createElement('div');
    num.className = 'slide-num';
    num.textContent = (index + 1) + ' / ' + total;
    el.appendChild(num);

    var layout = slide.layout || 'content';
    var title = slide.title || '';

    if (layout === 'cover') {
      var t = document.createElement('h1');
      t.className = 'slide-title cover-title';
      t.textContent = title;
      el.appendChild(t);
      if (slide.subtitle) {
        var s = document.createElement('p');
        s.className = 'cover-sub';
        s.textContent = slide.subtitle;
        el.appendChild(s);
      }
      var chip = document.createElement('span');
      chip.className = 'cover-chip';
      chip.textContent = '✦ AI 生成演示文稿';
      el.appendChild(chip);
    } else if (layout === 'section') {
      var k = document.createElement('span');
      k.className = 'section-kicker';
      k.textContent = 'PART ' + String(index + 1).padStart(2, '0');
      el.appendChild(k);
      var t2 = document.createElement('h1');
      t2.className = 'slide-title';
      t2.textContent = title;
      el.appendChild(t2);
      if (slide.note) {
        var n = document.createElement('p');
        n.className = 'section-note';
        n.textContent = slide.note;
        el.appendChild(n);
      }
    } else if (layout === 'quote') {
      var q = document.createElement('div');
      q.className = 'quote-mark';
      q.textContent = '\u201C';
      el.appendChild(q);
      var q2 = document.createElement('h2');
      q2.className = 'quote-text';
      q2.textContent = title;
      el.appendChild(q2);
      if (slide.subtitle) {
        var src = document.createElement('p');
        src.className = 'quote-src';
        src.textContent = '—— ' + slide.subtitle;
        el.appendChild(src);
      }
    } else if (layout === 'ending') {
      var t3 = document.createElement('h1');
      t3.className = 'slide-title ending-title';
      t3.textContent = title;
      el.appendChild(t3);
      if (slide.subtitle) {
        var s3 = document.createElement('p');
        s3.className = 'ending-sub';
        s3.textContent = slide.subtitle;
        el.appendChild(s3);
      }
      var chip2 = document.createElement('span');
      chip2.className = 'cover-chip';
      chip2.textContent = 'AI PPT Generator · 离线演示文件';
      el.appendChild(chip2);
    } else {
      /* content | twoCol */
      if (title) {
        var h = document.createElement('h2');
        h.className = 'slide-title';
        h.textContent = title;
        el.appendChild(h);
        if (slide.subtitle) {
          var kicker = document.createElement('div');
          kicker.className = 'slide-kicker';
          kicker.textContent = slide.subtitle;
          el.appendChild(kicker);
        }
      }
      var pts = (slide.points || []).slice(0, 6);
      var list = document.createElement('ul');
      list.className = 'points' + (layout === 'twoCol' ? ' two-col' : '');
      pts.forEach(function (p, i) {
        var li = document.createElement('li');
        var m = document.createElement('span');
        m.className = 'pt-marker';
        m.textContent = String(i + 1).padStart(2, '0');
        var txt = document.createElement('span');
        txt.className = 'pt-text';
        txt.textContent = String(p);
        li.appendChild(m);
        li.appendChild(txt);
        list.appendChild(li);
      });
      el.appendChild(list);
    }
    return el;
  }

  /* 导出的独立 HTML 所携带的全部 CSS（自包含，无任何外部资源） */
  var EXPORT_CSS = [
    '*{-webkit-box-sizing:border-box;box-sizing:border-box}',
    'html,body{margin:0;padding:0}',
    'html{height:100%}',
    'body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC",sans-serif;background:var(--bg);color:var(--fg)}',
    'body.export-page{height:100%;overflow:hidden}',
    /* ---- 4 套主题 ---- */
    ':root,[data-theme="sky"]{--bg:#eef4fb;--surface:#ffffff;--slide-bg:#ffffff;--fg:#1c2b3a;--muted:#5b6b7c;--accent:#2f6fed;--accent2:#22b8cf;--on-accent:#ffffff;--border:#dbe6f2;--chip-bg:#eaf1fb;--shadow:0 14px 40px rgba(31,58,95,.14)}',
    '[data-theme="ink"]{--bg:#0e1116;--surface:#171c24;--slide-bg:#171c24;--fg:#e8ecf2;--muted:#93a0af;--accent:#5b8cff;--accent2:#22d3ee;--on-accent:#ffffff;--border:#2a3240;--chip-bg:#1f2733;--shadow:0 14px 44px rgba(0,0,0,.55)}',
    '[data-theme="sunset"]{--bg:#fdf5ea;--surface:#fffaf2;--slide-bg:#fffaf2;--fg:#3d2c1e;--muted:#8a735c;--accent:#f97316;--accent2:#f43f5e;--on-accent:#ffffff;--border:#f3e2ca;--chip-bg:#fdeedb;--shadow:0 14px 40px rgba(190,110,40,.16)}',
    '[data-theme="jade"]{--bg:#ecf6f3;--surface:#fbfefd;--slide-bg:#fbfefd;--fg:#12332e;--muted:#56716b;--accent:#0f9d8f;--accent2:#38bdf8;--on-accent:#ffffff;--border:#d4e8e2;--chip-bg:#e0f1ec;--shadow:0 14px 40px rgba(10,90,80,.14)}',
    /* ---- 导出页结构 ---- */
    '#wrap{position:fixed;top:52px;left:0;right:0;bottom:0;overflow:hidden;display:-webkit-box;display:-webkit-flex;display:flex;-webkit-box-align:center;-webkit-align-items:center;align-items:center;-webkit-box-pack:center;-webkit-justify-content:center;justify-content:center;-webkit-tap-highlight-color:transparent}',
    '#stage{width:960px;height:540px;-webkit-flex:0 0 auto;flex:0 0 auto;position:relative;-webkit-transform-origin:center center;transform-origin:center center;will-change:transform}',
    '#root{position:absolute;inset:0}',
    /* ---- 幻灯片 ---- */
    '.slide{position:absolute;inset:0;background:var(--slide-bg);color:var(--fg);border:1px solid var(--border);border-radius:18px;-webkit-box-shadow:var(--shadow);box-shadow:var(--shadow);padding:52px 60px;overflow:hidden;display:-webkit-box;display:-webkit-flex;display:flex;-webkit-box-orient:vertical;-webkit-box-direction:normal;-webkit-flex-direction:column;flex-direction:column;-webkit-box-pack:center;-webkit-justify-content:center;justify-content:center;-webkit-animation:slidein .3s ease;animation:slidein .3s ease}',
    '@-webkit-keyframes slidein{from{opacity:0;-webkit-transform:translateX(28px);transform:translateX(28px)}to{opacity:1;-webkit-transform:none;transform:none}}',
    '@keyframes slidein{from{opacity:0;-webkit-transform:translateX(28px);transform:translateX(28px)}to{opacity:1;-webkit-transform:none;transform:none}}',
    '.slide-num{position:absolute;right:26px;bottom:18px;font-size:13px;color:var(--muted);letter-spacing:.08em;font-variant-numeric:tabular-nums}',
    '.slide-title{font-size:34px;font-weight:700;margin:0 0 24px;line-height:1.3;letter-spacing:.01em}',
    '.slide-kicker{font-size:14px;color:var(--accent);letter-spacing:.12em;margin:-14px 0 26px;font-weight:600}',
    '.points{list-style:none;margin:0;padding:0;display:-webkit-box;display:-webkit-flex;display:flex;-webkit-box-orient:vertical;-webkit-box-direction:normal;-webkit-flex-direction:column;flex-direction:column;gap:14px}',
    '.points li{display:-webkit-box;display:-webkit-flex;display:flex;gap:14px;-webkit-box-align:start;-webkit-align-items:flex-start;align-items:flex-start}',
    '.pt-marker{font-size:12px;font-weight:700;color:var(--accent);border:1.5px solid var(--accent);border-radius:8px;padding:2px 7px;-webkit-flex:0 0 auto;flex:0 0 auto;margin-top:4px;font-variant-numeric:tabular-nums;line-height:1.4}',
    '.pt-text{font-size:19px;line-height:1.55}',
    '.points.two-col{display:grid;grid-template-columns:1fr 1fr;gap:14px 40px}',
    '.slide.cover,.slide.section,.slide.ending{background:-webkit-linear-gradient(315deg,var(--accent),var(--accent2));background:linear-gradient(135deg,var(--accent),var(--accent2));color:var(--on-accent);border:none;-webkit-box-align:center;-webkit-align-items:center;align-items:center;text-align:center}',
    '.slide.cover .slide-num,.slide.section .slide-num,.slide.ending .slide-num{color:rgba(255,255,255,.75)}',
    '.cover-title{font-size:60px;font-weight:800;margin:0;max-width:820px}',
    '.cover-sub{font-size:21px;opacity:.94;margin:22px 0 0;max-width:700px;line-height:1.6}',
    '.cover-chip{position:absolute;left:30px;top:26px;font-size:12.5px;letter-spacing:.14em;opacity:.9;border:1px solid rgba(255,255,255,.55);border-radius:999px;padding:4px 12px}',
    '.slide.ending .cover-chip{top:auto;bottom:26px}',
    '.section-kicker{font-size:14px;letter-spacing:.4em;opacity:.85;margin-bottom:16px}',
    '.slide.section .slide-title{font-size:50px;margin-bottom:18px}',
    '.section-note{font-size:17px;opacity:.92;margin:0;max-width:660px;line-height:1.7}',
    '.slide.quote{text-align:center;-webkit-box-align:center;-webkit-align-items:center;align-items:center}',
    '.quote-mark{font-family:Georgia,"Times New Roman",serif;font-size:120px;line-height:.55;color:var(--accent);height:80px;display:-webkit-box;display:-webkit-flex;display:flex;-webkit-box-align:end;-webkit-align-items:flex-end;align-items:flex-end}',
    '.quote-text{font-size:36px;font-weight:700;max-width:760px;margin:6px 0 26px;line-height:1.5}',
    '.quote-src{font-size:16px;color:var(--muted);margin:0}',
    '.ending-title{font-size:58px;font-weight:800;margin-bottom:8px}',
    '.ending-sub{font-size:20px;opacity:.94;margin:18px 0 0}',
    /* ---- 导出页工具条 ---- */
    '#bar{position:fixed;top:0;left:0;right:0;height:52px;display:-webkit-box;display:-webkit-flex;display:flex;-webkit-box-align:center;-webkit-align-items:center;align-items:center;gap:10px;padding:0 14px;background:var(--surface);border-bottom:1px solid var(--border);z-index:10}',
    '#bar button,#bar select{border:1px solid var(--border);background:transparent;color:var(--fg);border-radius:10px;padding:6px 12px;cursor:pointer;font-size:13px;font-family:inherit;-webkit-tap-highlight-color:transparent}',
    '#bar button:hover{background:var(--chip-bg)}',
    '#indicator{font-variant-numeric:tabular-nums;font-size:13px;color:var(--muted);min-width:48px;text-align:center}',
    '#title-mini{font-size:13px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;-webkit-box-flex:1;-webkit-flex:1;flex:1;text-align:center}',
    '.spacer{-webkit-box-flex:1;-webkit-flex:1;flex:1}',
    '#bar .brand{font-size:12px;color:var(--muted);white-space:nowrap}',
    '#dots{position:fixed;bottom:10px;left:50%;-webkit-transform:translateX(-50%);transform:translateX(-50%);display:-webkit-box;display:-webkit-flex;display:flex;gap:6px;z-index:10}',
    '.dot{width:8px;height:8px;border-radius:50%;border:none;background:var(--border);cursor:pointer;padding:0;-webkit-transition:all .2s ease;transition:all .2s ease}',
    '.dot.on{background:var(--accent);width:22px;border-radius:5px}',
    '@media (max-width:640px){#wrap{top:48px}#bar{gap:6px;padding:0 8px;height:48px}#bar .brand,#title-mini{display:none}#bar button,#bar select{padding:6px 9px;font-size:12px}.slide{padding:36px 30px}.cover-title{font-size:44px}.slide-title{font-size:26px}.pt-text{font-size:16px}.points.two-col{grid-template-columns:1fr;gap:10px}}',
  ].join('\n');

  function escHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function themeOptions(themeId) {
    return Object.keys(THEMES).map(function (id) {
      return '<option value="' + id + '"' + (id === themeId ? ' selected' : '') + '>' + escHtml(THEMES[id].name) + '</option>';
    }).join('');
  }

  /* 导出文件内的运行时脚本（翻页/键盘/触屏/全屏/主题/自适应缩放） */
  function exportRuntimeSource() {
    return [
      '(function () {',
      "  'use strict';",
      '  var deck = window.__DECK__ || { slides: [] };',
      '  var slides = deck.slides;',
      '  var total = slides.length;',
      '  var idx = 0;',
      "  var root = document.getElementById('root');",
      "  var wrap = document.getElementById('wrap');",
      "  var stage = document.getElementById('stage');",
      "  var dotsBox = document.getElementById('dots');",
      "  var indicator = document.getElementById('indicator');",
      "  var titleMini = document.getElementById('title-mini');",
      "  var themeSel = document.getElementById('theme-sel');",
      '  var renderSlide = ' + renderSlide.toString() + ';',
      '  function show() {',
      '    root.replaceChildren(renderSlide(slides[idx], idx, total));',
      "    indicator.textContent = (idx + 1) + ' / ' + total;",
      "    titleMini.textContent = slides[idx].title || '';",
      '    var dots = dotsBox.children;',
      "    for (var i = 0; i < dots.length; i++) dots[i].className = 'dot' + (i === idx ? ' on' : '');",
      '  }',
      '  function go(d) { var n = Math.max(0, Math.min(total - 1, idx + d)); if (n !== idx) { idx = n; show(); } }',
      '  function fit() {',
      '    var s = Math.min(wrap.clientWidth / 960, wrap.clientHeight / 540);',
      "    stage.style.transform = 'scale(' + s + ')';",
      '  }',
      '  function setTheme(id) {',
      "    document.documentElement.setAttribute('data-theme', id);",
      '    themeSel.value = id;',
      "    try { localStorage.setItem('aippt-theme', id); } catch (e) {}",
      '  }',
      '  function toggleFs() {',
      '    if (document.fullscreenElement) document.exitFullscreen();',
      "    else document.documentElement.requestFullscreen().catch(function () {});",
      '  }',
      '  (function buildDots() {',
      '    for (var i = 0; i < total; i++) {',
      '      (function (n) {',
      "        var d = document.createElement('button');",
      "        d.className = 'dot';",
      "        d.title = '第 ' + (n + 1) + ' 页';",
      "        d.addEventListener('click', function () { idx = n; show(); });",
      '        dotsBox.appendChild(d);',
      '      })(i);',
      '    }',
      '  })();',
      "  document.getElementById('prev').addEventListener('click', function () { go(-1); });",
      "  document.getElementById('next').addEventListener('click', function () { go(1); });",
      "  themeSel.addEventListener('change', function () { setTheme(themeSel.value); });",
      "  document.getElementById('fs').addEventListener('click', toggleFs);",
      "  document.addEventListener('keydown', function (e) {",
      '    var k = e.key;',
      "    if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].indexOf(k) >= 0) { e.preventDefault(); go(1); }",
      "    else if (['ArrowLeft', 'ArrowUp', 'PageUp'].indexOf(k) >= 0) { e.preventDefault(); go(-1); }",
      "    else if (k === 'Home') { e.preventDefault(); idx = 0; show(); }",
      "    else if (k === 'End') { e.preventDefault(); idx = total - 1; show(); }",
      "    else if (k === 'f' || k === 'F') { e.preventDefault(); toggleFs(); }",
      '  });',
      '  var tx = null;',
      "  wrap.addEventListener('touchstart', function (e) { tx = e.touches[0].clientX; }, { passive: true });",
      "  wrap.addEventListener('touchend', function (e) {",
      '    if (tx === null) return;',
      '    var dx = e.changedTouches[0].clientX - tx;',
      '    tx = null;',
      '    if (Math.abs(dx) > 44) go(dx < 0 ? 1 : -1);',
      '  }, { passive: true });',
      "  window.addEventListener('resize', fit);",
      "  setTheme(window.__THEME__ || 'sky');",
      '  fit();',
      '  show();',
      '})();',
    ].join('\n');
  }

  /* 构建完全独立的 HTML 字符串 */
  function buildExportHtml(deck, themeId) {
    var safeTheme = THEMES[themeId] ? themeId : 'sky';
    var data = JSON.stringify(deck || { title: '', slides: [] }).replace(/</g, '\\u003c');
    return [
      '<!doctype html>',
      '<html lang="zh-CN" data-theme="' + safeTheme + '">',
      '<head>',
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
      '<meta name="generator" content="AI PPT Generator">',
      '<title>' + escHtml((deck && deck.title) || 'AI 演示文稿') + '</title>',
      '<style>' + EXPORT_CSS + '</style>',
      '</head>',
      '<body class="export-page">',
      '<div id="wrap"><div id="stage"><div id="root"></div></div></div>',
      '<div id="bar">',
      '  <button id="prev" title="上一页 (←)">&#9664;</button>',
      '  <span id="indicator">1 / ' + ((deck && deck.slides && deck.slides.length) || 1) + '</span>',
      '  <button id="next" title="下一页 (→)">&#9654;</button>',
      '  <span id="title-mini"></span>',
      '  <span class="spacer"></span>',
      '  <select id="theme-sel" title="切换配色主题">' + themeOptions(safeTheme) + '</select>',
      '  <button id="fs" title="全屏 (F)">&#9974; 全屏</button>',
      '  <span class="brand">AI PPT Generator</span>',
      '</div>',
      '<div id="dots"></div>',
      '<script>',
      'window.__DECK__ = ' + data + ';',
      'window.__THEME__ = ' + JSON.stringify(safeTheme) + ';',
      exportRuntimeSource(),
      '<\/script>',
      '</body>',
      '</html>',
    ].join('\n');
  }

  return {
    THEMES: THEMES,
    EXPORT_CSS: EXPORT_CSS,
    renderSlide: renderSlide,
    buildExportHtml: buildExportHtml,
  };
});
