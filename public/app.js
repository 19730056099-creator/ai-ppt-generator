/* ============================================================
   app.js — AI PPT 生成器前端逻辑（原生 JS，无依赖）
   视图：输入 → 生成中（流式进度） → 演示（翻页/全屏/主题/导出）
   ============================================================ */
'use strict';

(function () {
  var $ = function (sel) { return document.querySelector(sel); };

  /* 注入与导出一致的幻灯片/主题样式（同一份 CSS，保证所见即所得） */
  var slideCssTag = document.createElement('style');
  slideCssTag.id = 'shared-slide-css';
  slideCssTag.textContent = ExportBuilder.EXPORT_CSS;
  document.head.appendChild(slideCssTag);

  /* ---------- 元素 ---------- */
  var viewInput = $('#input-view');
  var viewGenerating = $('#generating-view');
  var viewPresent = $('#present-view');
  var textInput = $('#text-input');
  var charCount = $('#char-count');
  var generateBtn = $('#generate-btn');
  var sampleBtn = $('#sample-btn');
  var apiBase = $('#api-base');
  var modelInput = $('#model-input');
  var apiBaseHint = $('#api-base-hint');
  var modelHint = $('#model-hint');
  var cancelBtn = $('#cancel-btn');
  var genStatus = $('#gen-status');
  var genTimer = $('#gen-timer');
  var genMeta = $('#gen-meta');
  var genStream = $('#gen-stream');
  var progressBar = $('#progress-bar');
  var stageWrap = $('#stage-wrap');
  var stage = $('#stage');
  var slideRoot = $('#slide-root');
  var prevBtn = $('#prev-btn');
  var nextBtn = $('#next-btn');
  var pageIndicator = $('#page-indicator');
  var slideTitleMini = $('#slide-title-mini');
  var dotsBox = $('#dots');
  var themeSelect = $('#theme-select');
  var fullscreenBtn = $('#fullscreen-btn');
  var exportBtn = $('#export-btn');
  var backBtn = $('#back-btn');
  var toastBox = $('#toast');

  var state = { deck: null, idx: 0, view: 'input' };

  /* 示例长文案（>400 字，覆盖多段落/多要点） */
  var SAMPLE_TEXT = [
    '「智汇笔记」AI 会议纪要助手 3.0 正式发布。新版聚焦三大升级：第一，实时语音转写准确率提升至 98%，',
    '支持中英日韩四国语言与行业术语库；第二，会后一分钟自动生成结构化纪要，智能提炼议题、结论、待办与责任人；',
    '第三，多端同步，手机、电脑、平板无缝接力，离线也可回看。',
    '',
    '为什么值得升级？传统会议记录平均每人每周耗费 2.5 小时整理，纪要遗漏率达 27%。',
    '智汇笔记通过大模型语义理解，把散乱的讨论还原成清晰的决策链路，让每场会议都有据可查、责任到人。',
    '',
    '企业版同步上线，支持私有化部署、权限分级与审计日志，已通过等保三级认证。',
    '上线首周购买企业版享 7 折优惠，教育与非营利机构长期免费。',
    '',
    '从今天起，把记录交给 AI，把时间还给思考。智汇笔记，让每一次讨论都变成可执行的结果。',
  ].join('');

  /* ---------- 小工具 ---------- */
  var toastTimer = null;
  function toast(msg, ms) {
    toastBox.textContent = msg;
    toastBox.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastBox.classList.remove('show'); }, ms || 3200);
  }

  function showView(name) {
    state.view = name;
    viewInput.classList.toggle('hidden', name !== 'input');
    viewGenerating.classList.toggle('hidden', name !== 'generating');
    viewPresent.classList.toggle('hidden', name !== 'present');
    if (name === 'present') requestAnimationFrame(fitStage);
  }

  function currentTheme() { return document.documentElement.getAttribute('data-theme') || 'sky'; }

  function setTheme(id) {
    document.documentElement.setAttribute('data-theme', id);
    try { localStorage.setItem('aippt-theme', id); } catch (e) { /* 隐私模式忽略 */ }
  }

  /* ---------- 输入视图 ---------- */
  function updateCharCount() {
    charCount.textContent = textInput.value.length.toLocaleString() + ' 字';
  }
  textInput.addEventListener('input', updateCharCount);
  sampleBtn.addEventListener('click', function () {
    textInput.value = SAMPLE_TEXT;
    updateCharCount();
    textInput.focus();
  });

  /* 高级设置：API 地址 / 模型 / Key 前端临时填写
     —— base/model 记住在本浏览器 localStorage，Key 仅存会话内存；
     留空时使用服务器端配置。 */
  function initSettings() {
    try {
      var savedBase = localStorage.getItem('aippt-api-base');
      if (savedBase) apiBase.value = savedBase;
      var savedModel = localStorage.getItem('aippt-model');
      if (savedModel) modelInput.value = savedModel;
    } catch (e) { /* 隐私模式忽略 */ }
    apiBase.addEventListener('input', function () {
      try { localStorage.setItem('aippt-api-base', apiBase.value.trim()); } catch (e) {}
    });
    modelInput.addEventListener('input', function () {
      try { localStorage.setItem('aippt-model', modelInput.value.trim()); } catch (e) {}
    });
    // 展示服务器端默认值（作为占位提示）
    fetch('/api/health')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (h) {
        if (!h) return;
        apiBaseHint.textContent = h.baseUrl;
        modelHint.textContent = h.model;
        apiBase.placeholder = h.baseUrl;
        modelInput.placeholder = h.model;
      })
      .catch(function () { /* 服务器不可达时保持默认提示 */ });
  }

  /* ---------- 生成流程（SSE 消费） ---------- */
  var pendingStreamText = '';
  var streamFlushTimer = null;
  var genTimerInterval = null;

  var STAGE_CHIP = { connect: 'connect', stream: 'stream', waiting: 'stream', repair: 'stream', done: 'done' };

  function resetGenUI() {
    genStatus.textContent = '正在连接生成服务…';
    genTimer.textContent = '';
    genMeta.textContent = '正在等待模型响应…';
    genStream.textContent = '';
    progressBar.className = '';
    progressBar.style.width = '3%';
    progressBar.classList.add('indeterminate');
    pendingStreamText = '';
    setStageChip('connect');
  }

  function setStageChip(stage) {
    var active = STAGE_CHIP[stage] || 'connect';
    ['connect', 'stream', 'done'].forEach(function (s) {
      var el = document.getElementById('chip-' + s);
      if (el) el.classList.toggle('active', s === active);
    });
  }

  function startGenTimer() {
    stopGenTimer();
    var t0 = Date.now();
    genTimer.textContent = '已耗时 0s';
    genTimerInterval = setInterval(function () {
      genTimer.textContent = '已耗时 ' + Math.round((Date.now() - t0) / 1000) + 's';
    }, 1000);
  }

  function stopGenTimer() {
    if (genTimerInterval) { clearInterval(genTimerInterval); genTimerInterval = null; }
  }

  function appendStreamText(t) {
    pendingStreamText += t;
    if (streamFlushTimer) return;
    streamFlushTimer = setTimeout(function () {
      streamFlushTimer = null;
      genStream.textContent += pendingStreamText;
      pendingStreamText = '';
      genStream.scrollTop = genStream.scrollHeight;
    }, 50);
  }

  function setProgress(fraction) {
    progressBar.classList.remove('indeterminate');
    var pct = Math.max(3, Math.min(100, Math.round(fraction * 100)));
    progressBar.style.width = pct + '%';
  }

  function setStatus(msg) { genStatus.textContent = msg; }

  function finalizeDeck(result) {
    stopGenTimer();
    setStageChip('done');
    setStatus('✅ 拆解完成，正在渲染演示…');
    genMeta.textContent = '共 ' + result.slides.length + ' 页';
    progressBar.classList.remove('indeterminate');
    progressBar.style.width = '100%';
    state.deck = result;
    state.idx = 0;
    buildDots();
    renderSlideNow();
    setTimeout(function () {
      showView('present');
      toast('✅ 生成完成：共 ' + result.slides.length + ' 页');
    }, 450);
  }

  function showGenError(err) {
    stopGenTimer();
    setStatus('生成失败：' + err.message);
    progressBar.classList.remove('indeterminate');
    progressBar.classList.add('error');
    progressBar.style.width = '100%';
    toast('❌ ' + err.message, 5200);
    setTimeout(function () { if (state.view === 'generating') showView('input'); }, 2600);
  }

  function generate(attempt) {
    var text = textInput.value.trim();
    if (text.length < 20) { toast('请先粘贴文案（建议 200 字以上）'); return; }

    /* 前端临时填写的 API 地址/模型/Key：仅随本次请求发送，留空则用服务器配置 */
    var key = $('#api-key').value.trim();
    var baseUrl = apiBase.value.trim();
    var model = modelInput.value.trim();
    if (baseUrl && !/^https?:\/\//i.test(baseUrl)) {
      toast('API 地址需以 http(s):// 开头');
      return;
    }
    var payload = { text: text };
    if (key) payload.key = key;
    if (baseUrl) payload.baseUrl = baseUrl;
    if (model) payload.model = model;

    showView('generating');
    resetGenUI();
    startGenTimer();

    var ctrl = new AbortController();
    cancelBtn.onclick = function () { ctrl.abort(); };

    var raw = '';
    var finished = false;
    var tokenCount = 0;

    fetch('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    })
      .then(function (resp) {
        if (!resp.ok) throw new Error('服务返回 HTTP ' + resp.status);
        return resp.body.getReader();
      })
      .then(function process(reader) {
        var decoder = new TextDecoder();
        var buf = '';
        function pump() {
          return reader.read().then(function (r) {
            if (r.done) return;
            buf += decoder.decode(r.value, { stream: true });
            var i;
            while ((i = buf.indexOf('\n\n')) >= 0) {
              var block = buf.slice(0, i);
              buf = buf.slice(i + 2);
              var lines = block.split('\n');
              for (var j = 0; j < lines.length; j++) {
                var line = lines[j];
                if (line.indexOf('data: ') !== 0) continue;
                var evt;
                try { evt = JSON.parse(line.slice(6)); } catch (e) { continue; }
                if (evt.type === 'status') {
                  setStatus(evt.message || '生成中…');
                  setStageChip(evt.stage || 'stream');
                } else if (evt.type === 'token') {
                  raw += evt.delta;
                  tokenCount++;
                  appendStreamText(evt.delta);
                } else if (evt.type === 'progress') {
                  setProgress(evt.fraction);
                  if (typeof evt.slides === 'number') {
                    genMeta.textContent = '已生成约 ' + evt.slides + ' 页大纲 · ' + Math.round(evt.fraction * 100) + '%';
                  } else {
                    genMeta.textContent = '正在生成… ' + Math.round(evt.fraction * 100) + '%';
                  }
                } else if (evt.type === 'done') {
                  finished = true;
                  finalizeDeck(evt.result);
                } else if (evt.type === 'error') {
                  throw new Error(evt.message || '生成失败');
                }
              }
            }
            return pump();
          });
        }
        return pump();
      })
      .then(function () {
        if (!finished) throw new Error('生成流意外中断，请重试');
      })
      .catch(function (err) {
        if (err && err.name === 'AbortError') {
          stopGenTimer();
          toast('已取消生成');
          showView('input');
          return;
        }
        // 思考期断流（未收到任何 token）：自动重试一次
        if (tokenCount === 0 && !attempt) {
          stopGenTimer();
          setStatus('连接中断（模型思考期无数据），正在自动重试…');
          setTimeout(function () { if (state.view === 'generating') generate(true); }, 900);
          return;
        }
        showGenError(err);
      });
  }
  generateBtn.addEventListener('click', function () { generate(false); });

  /* ---------- 演示视图 ---------- */
  function buildDots() {
    dotsBox.innerHTML = '';
    if (!state.deck) return;
    state.deck.slides.forEach(function (_, i) {
      var d = document.createElement('button');
      d.className = 'dot';
      d.title = '第 ' + (i + 1) + ' 页';
      d.addEventListener('click', function () { go(i - state.idx); });
      dotsBox.appendChild(d);
    });
  }

  function renderSlideNow() {
    if (!state.deck) return;
    var slides = state.deck.slides;
    var slide = slides[state.idx];
    slideRoot.replaceChildren(ExportBuilder.renderSlide(slide, state.idx, slides.length));
    pageIndicator.textContent = (state.idx + 1) + ' / ' + slides.length;
    slideTitleMini.textContent = slide.title || '';
    var dots = dotsBox.children;
    for (var i = 0; i < dots.length; i++) {
      dots[i].className = 'dot' + (i === state.idx ? ' on' : '');
    }
  }

  function go(delta) {
    if (!state.deck) return;
    var n = Math.max(0, Math.min(state.deck.slides.length - 1, state.idx + delta));
    if (n !== state.idx) { state.idx = n; renderSlideNow(); }
  }
  prevBtn.addEventListener('click', function () { go(-1); });
  nextBtn.addEventListener('click', function () { go(1); });

  /* 幻灯片自适应缩放（960×540 基准，等比缩放居中） */
  function fitStage() {
    if (state.view !== 'present') return;
    var w = stageWrap.clientWidth;
    var h = stageWrap.clientHeight;
    if (!w || !h) return;
    var s = Math.min(w / 960, h / 540);
    stage.style.transform = 'scale(' + s + ')';
  }
  window.addEventListener('resize', fitStage);
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(fitStage).observe(stageWrap);

  /* 键盘翻页 */
  window.addEventListener('keydown', function (e) {
    if (state.view !== 'present' || !state.deck) return;
    var k = e.key;
    if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'PageDown' || k === ' ') {
      e.preventDefault(); go(1);
    } else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp') {
      e.preventDefault(); go(-1);
    } else if (k === 'Home') {
      e.preventDefault(); go(-state.idx);
    } else if (k === 'End') {
      e.preventDefault(); go(state.deck.slides.length - 1 - state.idx);
    } else if (k === 'f' || k === 'F') {
      e.preventDefault(); toggleFullscreen();
    } else if (k === 'Escape') {
      if (!document.fullscreenElement) { e.preventDefault(); showView('input'); }
    }
  });

  /* 触屏左右滑动翻页 */
  var touchX = null;
  stageWrap.addEventListener('touchstart', function (e) { touchX = e.touches[0].clientX; }, { passive: true });
  stageWrap.addEventListener('touchend', function (e) {
    if (touchX === null) return;
    var dx = e.changedTouches[0].clientX - touchX;
    touchX = null;
    if (Math.abs(dx) > 44) go(dx < 0 ? 1 : -1);
  }, { passive: true });

  /* 全屏 */
  function toggleFullscreen() {
    try {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen();
    } catch (err) {
      toast('浏览器拒绝了全屏请求');
    }
  }
  fullscreenBtn.addEventListener('click', toggleFullscreen);
  document.addEventListener('fullscreenchange', function () {
    fullscreenBtn.textContent = document.fullscreenElement ? '🗗 退出全屏' : '⛶ 全屏';
  });

  /* 主题 */
  function initTheme() {
    var opts = Object.keys(ExportBuilder.THEMES).map(function (id) {
      return '<option value="' + id + '">' + ExportBuilder.THEMES[id].name + '</option>';
    }).join('');
    themeSelect.innerHTML = opts;
    var saved = 'sky';
    try { saved = localStorage.getItem('aippt-theme') || 'sky'; } catch (e) {}
    if (!ExportBuilder.THEMES[saved]) saved = 'sky';
    setTheme(saved);
    themeSelect.value = saved;
    themeSelect.addEventListener('change', function () { setTheme(themeSelect.value); });
  }

  /* 导出独立 HTML */
  function exportHtml() {
    if (!state.deck) { toast('请先生成 PPT'); return; }
    toast('正在打包独立 HTML…');
    try {
      var html = ExportBuilder.buildExportHtml(state.deck, currentTheme());
      var blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      var base = (state.deck.title || 'ai-ppt').replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, '-').slice(0, 60) || 'ai-ppt';
      a.download = base + '.html';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
      toast('⬇ 已导出，可用浏览器离线打开');
    } catch (err) {
      toast('导出失败：' + err.message, 5000);
    }
  }
  exportBtn.addEventListener('click', exportHtml);
  backBtn.addEventListener('click', function () { showView('input'); });

  /* ---------- 初始化 ---------- */
  initTheme();
  initSettings();
  updateCharCount();
})();
