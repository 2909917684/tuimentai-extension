// 推文台插件 · 内容脚本（运行在 mp.weixin.qq.com 页面的隔离世界）
// 职责：在公众号后台页面右下角挂一个「推文台」悬浮按钮 + 抽屉面板：
//   数据台（读发表记录）/ 文章体检（打分 + 逐段评价）/ 标题 / 结尾 / 排版 / 设置
(() => {
  if (window.__TMT_CONTENT__) return;
  window.__TMT_CONTENT__ = true;

  const E = window.Engine;
  if (!E) { console.warn('[推文台] engine.js 没有加载成功'); return; }

  /* ============================ 基础小工具 ============================ */
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const escAttr = (s) => esc(s).replace(/"/g, '&quot;');
  const scoreClass = (v) => (v >= 90 ? 'great' : v >= 75 ? 'good' : v >= 60 ? 'fair' : 'poor');
  const scoreColor = (v) => (v >= 90 ? '#16A34A' : v >= 75 ? '#4D7C0F' : v >= 60 ? '#D97706' : '#07C160');
  const fmtNum = (n) => (n == null ? '—' : Number(n).toLocaleString('zh-CN'));
  function fmtDate(ts, mode) {
    if (ts == null || ts === '') return '—';
    let n = Number(ts); if (!isFinite(n)) return String(ts);
    if (n < 1e12) n *= 1000;
    const d = new Date(n);
    const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0'), mi = String(d.getMinutes()).padStart(2, '0');
    if (mode === 'date') return y + '-' + m + '-' + dd;
    if (mode === 'md') return Number(m) + '/' + Number(dd);
    return y + '-' + m + '-' + dd + ' ' + hh + ':' + mi;
  }
  function extractJson(text, wantArray) {
    if (!text) return null;
    const s = String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
    try {
      const j = JSON.parse(s);
      if (wantArray && !Array.isArray(j)) return j.titles || j.items || j.endings || j.sections || j;
      return j;
    } catch (e) {}
    const starts = [s.indexOf('['), s.indexOf('{')].filter((i) => i >= 0);
    if (!starts.length) return null;
    const start = Math.min.apply(null, starts);
    const end = Math.max(s.lastIndexOf(']'), s.lastIndexOf('}'));
    if (end > start) { try { return JSON.parse(s.slice(start, end + 1)); } catch (e) {} }
    return null;
  }
  function debounce(fn, ms) { let t = null; return function () { const a = arguments; clearTimeout(t); t = setTimeout(() => fn.apply(null, a), ms); }; }

  /* ============================ 数据映射（与服务端同口径） ============================ */
  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(String(v).replace(/[^\d.-]/g, ''));
    return isFinite(n) ? n : null;
  }
  function firstNum(obj, keys) {
    for (const k of keys) { const n = num(obj[k]); if (n !== null) return n; }
    return null;
  }
  function mapArticle(a) {
    const s = (v) => (v === undefined || v === null ? '' : String(v));
    // 新版后台「发表记录」：like_num 是点赞，old_like_num 是在看，页面上的「赞」= 两者之和
    const likeNum = firstNum(a, ['like_num', 'likeNum', 'like', 'like_count']);
    const oldLike = firstNum(a, ['old_like_num', 'oldLikeNum', 'looking_num']);
    const likeSum = (likeNum !== null || oldLike !== null) ? (likeNum || 0) + (oldLike || 0) : null;
    return {
      id: s(a.appmsgid != null ? a.appmsgid : (a.aid != null ? a.aid : '')) + '_' + s(a.itemidx != null ? a.itemidx : '0') + '_' + s(a.create_time != null ? a.create_time : ''),
      title: s(a.title),
      digest: s(a.digest),
      link: s(a.content_url || a.link),
      cover: s(a.cover),
      read: firstNum(a, ['read_num', 'readNum', 'read', 'read_count', 'int_page_read_num']),
      like: likeSum,
      oldLike: oldLike,
      share: firstNum(a, ['share_num', 'shareNum', 'share', 'share_count', 'forward_num']),
      comment: firstNum(a, ['comment_count', 'comment_num', 'commentCount']),
      createTime: num(a.create_time != null ? a.create_time : (a.createTime != null ? a.createTime : (a.send_time != null ? a.send_time : a.datetime))),
      isDeleted: !!(a.is_deleted != null ? a.is_deleted : a.isDeleted),
    };
  }

  /* ============================ 页面桥通信 ============================ */
  const bridgePending = new Map();
  let bridgeSeq = 0;
  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    const d = ev.data;
    if (!d || d.source !== 'tuimentai-bridge') return;
    const p = bridgePending.get(d.id);
    if (!p) return;
    bridgePending.delete(d.id);
    clearTimeout(p.timer);
    p.resolve(d);
  });
  function bridgeRequest(type, payload, timeoutMs) {
    return new Promise((resolve, reject) => {
      const id = 'tmt_' + (++bridgeSeq) + '_' + Date.now();
      const timer = setTimeout(() => {
        bridgePending.delete(id);
        reject(new Error('读取超时：公众号后台没有响应（可以刷新页面，或先手动打开「发表记录」页再试）'));
      }, timeoutMs || 30000);
      bridgePending.set(id, { resolve: resolve, timer: timer });
      window.postMessage(Object.assign({ source: 'tuimentai-ext', type: type, id: id }, payload || {}), '*');
    });
  }

  /* ============================ 常量 / 状态 ============================ */
  const AI_PRESETS = {
    ark: { name: '火山方舟（豆包）', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-seed-1-6-250615' },
    deepseek: { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
    qwen: { name: '通义千问（兼容模式）', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
    moonshot: { name: 'Kimi（月之暗面）', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
    siliconflow: { name: '硅基流动', baseUrl: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V3' },
    openai: { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    custom: { name: '自定义（域名需自行加进 manifest）', baseUrl: '', model: '' },
  };
  const THEME_NAMES = { paper: '暖纸', minimal: '墨白', daily: '日更极简', checklist: '青笺', magazine: '号外', indigo: '靛蓝', clay: '陶土' };

  const state = {
    tab: 'data',
    title: '',
    body: '',
    theme: 'paper',
    smartUndo: null,
    discipline: [],
    profile: 'essay',
    ai: { preset: 'ark', baseUrl: AI_PRESETS.ark.baseUrl, model: AI_PRESETS.ark.model, apiKey: '' },
    mp: { items: [], total: 0, hasMetrics: false, loaded: false, loading: false, sortKey: 'createTime', sortAsc: false },
    review: null,
    aiReview: null,
    titleCands: null,
    titleCandsLabel: '',
    endingCands: null,
    endingCandsLabel: '',
  };

  function storageGet(keys) { return new Promise((res) => { try { chrome.storage.local.get(keys, (o) => res(o || {})); } catch (e) { res({}); } }); }
  function storageSet(obj) { return new Promise((res) => { try { chrome.storage.local.set(obj, () => res()); } catch (e) { res(); } }); }
  const saveState = debounce(() => {
    storageSet({ tmt_state: { title: state.title, body: state.body, theme: state.theme, ai: state.ai, discipline: state.discipline, profile: state.profile } });
  }, 400);

  /* ============================ 模板 ============================ */
  const TPL = `
<div class="tmt-wrap">
  <button class="tmt-fab" id="tmtFab" title="推文台 · 公众号写作助手"><span class="tmt-fab-mark">推</span><span>推文台</span></button>

  <aside class="tmt-drawer" id="tmtDrawer" hidden>
    <header class="tmt-head">
      <div class="tmt-brand">
        <span class="tmt-logo">推</span>
        <div><b>推文台</b><span>公众号写作助手 · 插件版 · 只读不改后台</span></div>
      </div>
      <button class="tmt-x" id="tmtClose" title="收起">×</button>
    </header>

    <nav class="tmt-tabs" id="tmtTabs">
      <button data-tab="data" class="on">数据台</button>
      <button data-tab="review">文章体检</button>
      <button data-tab="title">标题</button>
      <button data-tab="ending">结尾</button>
      <button data-tab="layout">排版</button>
      <button data-tab="topic">选题</button>
      <button data-tab="materials">素材</button>
      <button data-tab="library">写作库</button>
      <button data-tab="settings">设置</button>
    </nav>

    <div class="tmt-body" id="tmtBody">

      <!-- 数据台 -->
      <section class="tmt-panel on" data-panel="data">
        <div class="tmt-bar">
          <label>篇数
            <select id="tmtLimit">
              <option value="20">最近 20 篇</option>
              <option value="50" selected>最近 50 篇</option>
              <option value="100">最近 100 篇</option>
            </select>
          </label>
          <button class="tmt-btn primary" id="tmtLoadMp">读取发表记录</button>
          <button class="tmt-btn ghost" id="tmtCopyTable">复制表格</button>
        </div>
        <div class="tmt-hint" id="tmtMpHint">数据来自你当前浏览器里已登录的公众号后台「发表记录」页，只读，不会改动或发布任何内容。</div>
        <div id="tmtMpResult" hidden>
          <div class="tmt-kpis" id="tmtKpis" style="margin-top:12px"></div>
          <div class="tmt-card">
            <div class="tmt-card-head"><b>最近文章阅读走势</b><span id="tmtChartHint"></span></div>
            <div id="tmtChart"></div>
          </div>
          <div class="tmt-card">
            <div class="tmt-card-head"><b>已发表文章</b><span id="tmtTableHint"></span></div>
            <div class="tmt-table-wrap">
              <table class="tmt-table" id="tmtTable">
                <thead><tr>
                  <th>标题</th>
                  <th class="s" data-sort="createTime">时间 <i>↕</i></th>
                  <th class="s num" data-sort="read">阅读 <i>↕</i></th>
                  <th class="s num" data-sort="like">赞 / 在看 <i>↕</i></th>
                  <th class="s num" data-sort="share">分享 <i>↕</i></th>
                  <th class="s num" data-sort="comment">评论 <i>↕</i></th>
                </tr></thead>
                <tbody></tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      <!-- 文章体检 -->
      <section class="tmt-panel" data-panel="review">
        <div class="tmt-card">
          <div class="tmt-row" style="margin-bottom:8px;align-items:center">
            <label style="font-size:12px;color:#6b625a;white-space:nowrap">稿件类型</label>
            <select id="tmtProfile" class="tmt-input" style="max-width:220px">${E.PROFILES.map((p) => '<option value="' + p.id + '">' + esc(p.label) + ' · ' + esc(p.desc) + '</option>').join('')}</select>
          </div>
          <div class="tmt-row">
            <input id="tmtTitleInput" class="tmt-input" placeholder="文章标题（可留空，只体检正文）" maxlength="64"/>
            <button class="tmt-btn ghost small" id="tmtGrabEditor" title="在公众号图文编辑页可用：自动读取标题和正文">从编辑器抓取</button>
          </div>
          <textarea id="tmtBodyInput" class="tmt-textarea" placeholder="把文章正文贴到这里（支持轻量 Markdown：## 小标题、> 引用、- 列表、**加粗**），然后点「体检打分」"></textarea>
          <div class="tmt-bar">
            <button class="tmt-btn primary" id="tmtRunReview">体检打分 · 逐段评价</button>
            <button class="tmt-btn ghost" id="tmtAiReview">AI 深度点评</button>
            <span class="tmt-hint" id="tmtBodyCount"></span>
          </div>
        </div>
        <div id="tmtReviewEmpty" class="tmt-empty">把正文贴进来，按固定规则体检：标题、开头、结构、具体信息密度、语言干净、结尾、排版与合规七项，每项 100 分起扣，只扣「数得出来」的项（字数、段数、句长、词表命中、二连字重合、标点），每条扣分都标实测值和证据，总分 = 七项得分 × 固定权重；不调用 AI 打分。</div>
        <div id="tmtReviewResult" hidden></div>
      </section>

      <!-- 标题 -->
      <section class="tmt-panel" data-panel="title">
        <div class="tmt-card">
          <div class="tmt-row"><input id="tmtTitleLabInput" class="tmt-input" placeholder="拟好的标题贴这里，先打个分（六项：具体度 / 张力 / 共鸣 / 长度 / 表达 / 完整）" maxlength="64"/></div>
          <div id="tmtTitleScore" class="tmt-tip-box">把标题贴进来，或者直接点下面「生成标题候选」。</div>
          <div class="tmt-bar">
            <button class="tmt-btn primary" id="tmtGenTitles">生成标题候选</button>
            <span class="tmt-hint" id="tmtTitleGenSrc"></span>
          </div>
        </div>
        <div id="tmtTitleCands"></div>
        <div id="tmtDigestBox"></div>
      </section>

      <!-- 结尾 -->
      <section class="tmt-panel" data-panel="ending">
        <div class="tmt-card">
          <div id="tmtEndingNow" class="tmt-tip-box">正文还是空的。先在「文章体检」里贴正文。</div>
          <div class="tmt-bar">
            <button class="tmt-btn primary" id="tmtGenEndings">生成 4 种风格的结尾</button>
            <span class="tmt-hint" id="tmtEndingGenSrc"></span>
          </div>
        </div>
        <div id="tmtEndingCands"></div>
      </section>

      <!-- 排版 -->
      <section class="tmt-panel" data-panel="layout">
        <div class="tmt-bar">
          <label>主题
            <select id="tmtTheme">
              <option value="paper">暖纸（随笔）</option>
              <option value="minimal">墨白（极简观点）</option>
              <option value="daily">日更极简（16px / 1.9 / 单一深红）</option>
              <option value="checklist">青笺（清单干货）</option>
              <option value="magazine">号外（杂志感）</option>
              <option value="indigo">靛蓝（观点 / 深度）</option>
              <option value="clay">陶土（故事 / 生活）</option>
            </select>
          </label>
          <button class="tmt-btn ghost" id="tmtSmartFmt">智能排版</button>
          <button class="tmt-btn ghost" id="tmtSmartUndo" hidden>撤销</button>
          <button class="tmt-btn primary" id="tmtCopyRich">复制排版 → 粘贴到公众号</button>
        </div>
        <div class="tmt-hint" style="margin-bottom:10px">复制后回到公众号图文编辑页，在正文区域 Ctrl+V 粘贴（带内联样式，样式不会丢）。正文在「文章体检」里编辑，这里实时预览。</div>
        <div class="tmt-card tmt-preview-wrap"><div id="tmtPreview" class="tmt-preview"></div></div>
      </section>

      <!-- 选题 -->
      <section class="tmt-panel" data-panel="topic">
        <div class="tmt-card">
          <div class="tmt-card-head"><b>截图选题</b><span>看这波流量是爆发型还是长周期</span></div>
          <div class="tmt-hint" style="margin-bottom:8px">上传热榜 / 热搜 / 后台数据 / 文章或评论截图。AI 先读图里的信号，再判断流量类型、时效窗口，给 3 个选题角度。截图只发给你自己配置的模型；需支持图片输入的模型（豆包 Seed 1.6、GPT-4o、Qwen-VL 等）。</div>
          <div class="tmt-row"><input type="file" id="tmtTopicFile" accept="image/*" class="tmt-input" /><button class="tmt-btn small" id="tmtTopicClear">清空</button></div>
          <div id="tmtTopicPreview" hidden style="margin:8px 0"><img id="tmtTopicImg" style="max-width:100%;max-height:220px;border-radius:8px;border:1px solid var(--line);display:block" alt="截图预览"></div>
          <input id="tmtTopicNote" class="tmt-input" placeholder="可选：补充说明，例如「这是我们号后台近 7 天阅读」" style="margin:6px 0" />
          <div class="tmt-bar"><button class="tmt-btn primary" id="tmtTopicRun">分析这张截图</button><span class="tmt-hint" id="tmtTopicStatus"></span></div>
          <div id="tmtTopicResult"></div>
        </div>
        <div class="tmt-card">
          <div class="tmt-card-head"><b>热点日历</b><span>提前 7 天准备选题</span></div>
          <div class="tmt-bar"><button class="tmt-btn small" id="tmtCalPrev">← 上月</button><b id="tmtCalTitle"></b><button class="tmt-btn small" id="tmtCalNext">下月 →</button><button class="tmt-btn small ghost" id="tmtCalToday">回到本月</button></div>
          <div id="tmtCalUpcoming" class="tmt-hint" style="margin-bottom:6px"></div>
          <div id="tmtCalList"></div>
        </div>
      </section>

      <!-- 素材库 -->
      <section class="tmt-panel" data-panel="materials">
        <div class="tmt-card">
          <div class="tmt-card-head"><b>添加素材</b><span>只存在本机浏览器</span></div>
          <div class="tmt-bar"><select id="tmtMatType" style="width:auto"><option>金句</option><option>案例</option><option>数据</option><option>经历</option><option>读者原话</option><option>灵感</option></select><input id="tmtMatTags" class="tmt-input" placeholder="标签，用逗号分隔，如：职场,自律" style="flex:1"></div>
          <textarea id="tmtMatText" class="tmt-textarea" style="min-height:84px" placeholder="记一句金句、一个案例、一个数据、一段读者原话或灵感…"></textarea>
          <div class="tmt-bar"><button class="tmt-btn primary" id="tmtMatAdd">保存素材</button><button class="tmt-btn" id="tmtMatExport">导出 JSON</button><label class="tmt-btn" style="cursor:pointer">导入<input type="file" id="tmtMatImport" accept=".json,application/json" hidden /></label><span class="tmt-hint" id="tmtMatCount"></span></div>
        </div>
        <div class="tmt-card">
          <div class="tmt-bar"><input id="tmtMatSearch" class="tmt-input" placeholder="搜索内容或标签…" style="flex:1"></div>
          <div class="tmt-bar" id="tmtMatFilterBar"></div>
          <div id="tmtMatList"></div>
        </div>
      </section>

      <!-- 写作库 -->
      <section class="tmt-panel" data-panel="library">
        <div class="tmt-hint" style="margin-bottom:8px">选题、结构、标题、开头、去 AI 味、排版、合规的本地方法库；勾选状态只存本机。</div>
        <div id="tmtLibrary"></div>
      </section>

      <!-- 设置 -->
      <section class="tmt-panel" data-panel="settings">
        <div class="tmt-card">
          <div class="tmt-card-head"><b>大模型（可选）</b><span>不填也能用全部本地功能</span></div>
          <p class="tmt-hint" style="margin:0 0 10px">数据台、体检打分、逐段评价、本地标题 / 结尾、排版都不需要 Key。填了以后「AI 深度点评 / AI 改写 / AI 标题 / AI 结尾」才会调用大模型；请求直接从你的浏览器发往你填的接口，不经过任何中转服务器。</p>
          <div class="tmt-field"><label>接口预设</label>
            <select id="tmtAiPreset">
              <option value="ark">火山方舟（豆包）</option>
              <option value="deepseek">DeepSeek</option>
              <option value="qwen">通义千问（兼容模式）</option>
              <option value="moonshot">Kimi（月之暗面）</option>
              <option value="siliconflow">硅基流动</option>
              <option value="openai">OpenAI</option>
              <option value="custom">自定义</option>
            </select>
          </div>
          <div class="tmt-field"><label>接口地址 Base URL</label><input id="tmtAiBaseUrl" class="tmt-input" placeholder="https://.../v1"/></div>
          <div class="tmt-field"><label>模型名</label><input id="tmtAiModel" class="tmt-input" placeholder="例如 doubao-seed-1-6-250615"/></div>
          <div class="tmt-field"><label>API Key</label><input id="tmtAiKey" type="password" class="tmt-input" placeholder="留空表示不用 AI" autocomplete="off"/></div>
          <div class="tmt-bar">
            <button class="tmt-btn primary" id="tmtSaveAi">保存</button>
            <button class="tmt-btn ghost" id="tmtTestAi">测试连接</button>
            <span class="tmt-hint" id="tmtAiHint"></span>
          </div>
        </div>
        <div class="tmt-card">
          <div class="tmt-card-head"><b>说明</b></div>
          <ul class="tmt-note">
            <li>只读：插件只读取后台页面里的发表记录与正文，不会替你发布、群发、删除或修改任何内容。</li>
            <li>数据只存在本机浏览器（chrome.storage.local），不上传任何第三方服务器。</li>
            <li>「读取发表记录」走的是公众号后台网页自己用的地址（和你打开「发表记录」页看到的是同一份数据）。微信改版时可能失效：先手动打开一次「发表记录」页，再回来点读取。</li>
            <li>AI 接口如果用的是自定义域名：把它加到 extension/manifest.json 的 host_permissions，再到 chrome://extensions 点「重新加载」。</li>
          </ul>
        </div>
      </section>

    </div>

    <footer class="tmt-foot"><span id="tmtFootState">本地规则运行中</span><span>v1.4 · 仅注入 mp.weixin.qq.com</span></footer>
  </aside>

  <div class="tmt-toast" id="tmtToast"></div>
</div>`;

  /* ============================ 挂载 Shadow DOM ============================ */
  let shadow = null;
  const $ = (sel) => (shadow ? shadow.querySelector(sel) : null);
  const $$ = (sel) => (shadow ? Array.from(shadow.querySelectorAll(sel)) : []);
  let toastTimer = null;
  function toast(msg) {
    const el = $('#tmtToast'); if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function mount() {
    const host = document.createElement('div');
    host.id = 'tmt-ext-host';
    host.style.cssText = 'all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483000;';
    shadow = host.attachShadow({ mode: 'open' });
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = chrome.runtime.getURL('panel.css');
    shadow.appendChild(link);
    const holder = document.createElement('div');
    holder.innerHTML = TPL;
    shadow.appendChild(holder.firstElementChild);
    (document.documentElement || document.body).appendChild(host);
    // 双保险：再把 css 文本直接塞进 shadow 的 <style>（防止个别页面 CSP 拦 <link>）
    try {
      fetch(chrome.runtime.getURL('panel.css'))
        .then((r) => r.text())
        .then((css) => {
          if (!css || !shadow) return;
          const st = document.createElement('style');
          st.textContent = css;
          shadow.insertBefore(st, shadow.firstChild);
        })
        .catch(() => {});
    } catch (e) {}
  }

  /* ============================ 数据台 ============================ */
  async function loadMp() {
    if (state.mp.loading) return;
    state.mp.loading = true;
    const btn = $('#tmtLoadMp'); const old = btn.textContent;
    btn.disabled = true; btn.textContent = '读取中…';
    $('#tmtMpHint').textContent = '正在从公众号后台读取发表记录…';
    try {
      const limit = Number($('#tmtLimit').value || 50);
      const res = await bridgeRequest('mp-articles', { limit: limit }, 60000);
      if (!res || !res.ok) {
        const msg = (res && res.message) || '读取失败';
        $('#tmtMpHint').textContent = msg;
        toast(msg);
        return;
      }
      const seen = {};
      const items = [];
      for (const a of (res.list || [])) {
        const m = mapArticle(a);
        if (!m.title) continue;
        if (seen[m.id]) continue;
        seen[m.id] = 1;
        items.push(m);
      }
      items.sort((a, b) => (b.createTime || 0) - (a.createTime || 0));
      state.mp.items = items.slice(0, limit);
      state.mp.total = res.total || items.length;
      state.mp.hasMetrics = state.mp.items.some((a) => a.read != null);
      state.mp.loaded = true;
      $('#tmtMpHint').textContent = '已读取 ' + state.mp.items.length + ' 篇' + (state.mp.hasMetrics ? '' : ' · 返回里没有阅读数，可能后台改版了');
      $('#tmtMpResult').hidden = false;
      renderData();
      toast('已读取 ' + state.mp.items.length + ' 篇发表记录');
    } catch (e) {
      $('#tmtMpHint').textContent = '读取失败：' + (e && e.message || e);
      toast('读取失败：' + (e && e.message || e));
    } finally {
      state.mp.loading = false;
      btn.disabled = false; btn.textContent = old;
    }
  }

  function renderData() {
    const items = state.mp.items;
    if (!items.length) return;
    const withRead = items.filter((i) => i.read != null);
    const reads = withRead.map((i) => i.read);
    const sumRead = reads.reduce((a, b) => a + b, 0);
    const avgRead = reads.length ? Math.round(sumRead / reads.length) : null;
    const maxRead = reads.length ? Math.max.apply(null, reads) : null;
    const maxItem = maxRead != null ? withRead.find((i) => i.read === maxRead) : null;
    const likes = items.filter((i) => i.like != null).map((i) => i.like);
    const sumLike = likes.length ? likes.reduce((a, b) => a + b, 0) : null;
    const likeRate = sumLike != null && sumRead > 0 ? (sumLike / sumRead * 100).toFixed(2) + '%' : null;
    const latest = items[0];
    $('#tmtKpis').innerHTML =
      '<div class="tmt-kpi"><div class="tmt-k-label">已读取文章</div><div class="tmt-k-value">' + items.length + '<small>篇</small></div><div class="tmt-k-sub">后台共 ' + (state.mp.total || '—') + ' 篇 · 最近 ' + (latest ? fmtDate(latest.createTime, 'date') : '—') + '</div></div>' +
      '<div class="tmt-kpi"><div class="tmt-k-label">总阅读</div><div class="tmt-k-value">' + (reads.length ? fmtNum(sumRead) : '—') + '</div><div class="tmt-k-sub">基于 ' + withRead.length + ' 篇有阅读数的文章</div></div>' +
      '<div class="tmt-kpi accent"><div class="tmt-k-label">篇均阅读</div><div class="tmt-k-value">' + (avgRead != null ? fmtNum(avgRead) : '—') + '</div><div class="tmt-k-sub">' + (maxItem ? '最高 ' + fmtNum(maxRead) + ' · ' + esc(maxItem.title.slice(0, 10)) + (maxItem.title.length > 10 ? '…' : '') : '返回里没有阅读数') + '</div></div>' +
      '<div class="tmt-kpi"><div class="tmt-k-label">赞 · 在看率</div><div class="tmt-k-value">' + (likeRate || '—') + '</div><div class="tmt-k-sub">' + (sumLike != null ? '赞 + 在看合计 ' + fmtNum(sumLike) : '返回里没有赞/在看数') + '</div></div>';
    renderChart(items);
    renderTable();
  }

  function niceCeil(max) {
    if (max <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(max)));
    const f = max / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  }
  function renderChart(items) {
    const box = $('#tmtChart');
    // 按发布日汇总：同一天发多篇不会再出现重复日期和标题叠字；只取最近 14 天
    const src = items.filter((i) => i.read != null).slice(0, 40);
    if (!src.length) {
      box.innerHTML = '<div class="tmt-ph">这次返回的数据里没有阅读数。</div>';
      $('#tmtChartHint').textContent = '';
      return;
    }
    const map = new Map();
    src.forEach((it) => {
      const key = fmtDate(it.createTime, 'date') || '未知';
      const t = it.createTime || 0;
      if (!map.has(key)) map.set(key, { key, label: fmtDate(it.createTime, 'md') || '—', total: 0, count: 0, titles: [], t });
      const d = map.get(key);
      d.total += (it.read || 0); d.count++; d.titles.push(it.title || '无标题'); d.t = Math.min(d.t, t);
    });
    const data = Array.from(map.values()).sort((a, b) => a.t - b.t).slice(-14);
    const n = data.length;
    const mx = Math.max.apply(null, data.map((d) => d.total).concat([1]));
    const niceMax = niceCeil(mx);
    const topIdx = data.findIndex((d) => d.total === mx);
    const W = 560, H = 192, padL = 42, padR = 12, padT = 26, padB = 30;
    const iw = W - padL - padR, ih = H - padT - padB;
    const gap = n > 1 ? Math.min(18, iw / n * 0.28) : 0;
    const bw = Math.max(8, Math.min(30, (iw - gap * (n - 1)) / n));
    const startX = padL + (iw - (n * bw + (n - 1) * gap)) / 2;
    const shortNum = (v) => (v >= 10000 ? (v / 10000).toFixed(1) + '万' : String(v));
    let grid = '';
    for (let k = 0; k <= 3; k++) {
      const y = padT + ih * (1 - k / 3);
      const v = Math.round(niceMax * k / 3);
      grid += '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y.toFixed(1) + '" stroke="#EEF0F3" stroke-width="1"/>';
      grid += '<text x="' + (padL - 8) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end" font-size="10" fill="#8A9099">' + shortNum(v) + '</text>';
    }
    let bars = '';
    data.forEach((d, i) => {
      const x = startX + i * (bw + gap);
      const h = Math.max(2, ih * d.total / niceMax);
      const y = padT + ih - h;
      const isTop = i === topIdx;
      const fill = isTop ? '#07C160' : '#BBE5CC';
      const tip = d.key + ' · 共 ' + d.count + ' 篇 · 阅读合计 ' + fmtNum(d.total) + '\n' + d.titles.map((t) => '· ' + t).join('\n');
      bars += '<g><title>' + esc(tip) + '</title>' +
        '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="4" fill="' + fill + '"/>' +
        '<text x="' + (x + bw / 2).toFixed(1) + '" y="' + (y - 6).toFixed(1) + '" text-anchor="middle" font-size="10.5" font-weight="' + (isTop ? '700' : '400') + '" fill="' + (isTop ? '#15803D' : '#4B5563') + '">' + shortNum(d.total) + '</text>' +
        '<text x="' + (x + bw / 2).toFixed(1) + '" y="' + (H - 10) + '" text-anchor="middle" font-size="10" fill="' + (isTop ? '#15803D' : '#8A9099') + '">' + d.label + '</text>' +
        (d.count > 1 ? '<circle cx="' + (x + bw / 2).toFixed(1) + '" cy="' + (padT + ih + 5) + '" r="1.8" fill="#07C160"/>' : '') +
        '</g>';
    });
    box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="最近文章阅读走势（按发布日汇总）">' + grid + bars + '</svg>';
    $('#tmtChartHint').textContent = '最近 ' + src.length + ' 篇 · 按发布日汇总为 ' + n + ' 天 · 深绿为单日最高' + (n < src.length ? '' : '');
  }
  function sortedItems() {
    const k = state.mp.sortKey;
    const arr = state.mp.items.slice();
    arr.sort((a, b) => {
      let va = a[k], vb = b[k];
      if (va == null) va = -1;
      if (vb == null) vb = -1;
      return state.mp.sortAsc ? va - vb : vb - va;
    });
    return arr;
  }
  function renderTable() {
    const items = state.mp.items;
    const reads = items.filter((i) => i.read != null).map((i) => i.read);
    const maxRead = reads.length ? Math.max.apply(null, reads) : null;
    const sorted = sortedItems();
    const tbody = $('#tmtTable tbody');
    if (!sorted.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="tmt-ph">没有读到文章。可能是这个公众号还没有发表过内容。</td></tr>';
    } else {
      tbody.innerHTML = sorted.map((a) =>
        '<tr>' +
        '<td class="tmt-td-title">' + (a.link ? '<a href="' + escAttr(a.link) + '" target="_blank" rel="noreferrer">' + esc(a.title) + '</a>' : '<span class="tt">' + esc(a.title) + '</span>') + (a.digest ? '<div class="tmt-digest">' + esc(a.digest) + '</div>' : '') + '</td>' +
        '<td class="tmt-td-date">' + fmtDate(a.createTime, 'datetime') + '</td>' +
        '<td class="tmt-td-num num' + (a.read === maxRead && a.read != null ? ' top' : '') + (a.read == null ? ' none' : '') + '">' + (a.read != null ? fmtNum(a.read) : '—') + '</td>' +
        '<td class="tmt-td-num num' + (a.like == null ? ' none' : '') + '">' + (a.like != null ? fmtNum(a.like) : '—') + '</td>' +
        '<td class="tmt-td-num num' + (a.share == null ? ' none' : '') + '">' + (a.share != null ? fmtNum(a.share) : '—') + '</td>' +
        '<td class="tmt-td-num num' + (a.comment == null ? ' none' : '') + '">' + (a.comment != null ? fmtNum(a.comment) : '—') + '</td>' +
        '</tr>'
      ).join('');
    }
    $$('#tmtTable th.s').forEach((th) => {
      th.classList.toggle('sorted', th.dataset.sort === state.mp.sortKey);
      const ic = th.querySelector('i');
      if (ic) ic.textContent = th.dataset.sort === state.mp.sortKey ? (state.mp.sortAsc ? '↑' : '↓') : '↕';
    });
    $('#tmtTableHint').textContent = '共 ' + items.length + ' 篇 · 点表头排序';
  }

  async function copyTable() {
    const items = sortedItems();
    if (!items.length) return toast('还没有数据可复制');
    const lines = ['标题\t发布时间\t阅读\t赞/在看\t分享\t评论'];
    for (const a of items) {
      lines.push([a.title, fmtDate(a.createTime, 'datetime'), a.read == null ? '' : a.read, a.like == null ? '' : a.like, a.share == null ? '' : a.share, a.comment == null ? '' : a.comment].join('\t'));
    }
    await copyText(lines.join('\n'));
    toast('表格已复制（制表符分隔，可直接贴进表格）');
  }

  /* ============================ 剪贴板 ============================ */
  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); return true; }
    catch (e) {
      const ta = document.createElement('textarea');
      ta.value = t; ta.style.cssText = 'position:fixed;left:-9999px;top:0';
      (document.body || document.documentElement).appendChild(ta); ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e2) {}
      ta.remove();
      return ok;
    }
  }
  async function copyRich() {
    if (!state.body.trim()) return toast('正文是空的，先在「文章体检」里贴入或写正文');
    const html = E.renderArticle(state.body, state.theme);
    let ok = false;
    try {
      if (navigator.clipboard && window.ClipboardItem) {
        const item = new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([state.body], { type: 'text/plain' }),
        });
        await navigator.clipboard.write([item]);
        ok = true;
      }
    } catch (e) { ok = false; }
    if (!ok) {
      const holder = document.createElement('div');
      holder.contentEditable = 'true';
      holder.style.cssText = 'position:fixed;left:-9999px;top:0;width:600px;';
      holder.innerHTML = html;
      (document.body || document.documentElement).appendChild(holder);
      const range = document.createRange(); range.selectNodeContents(holder);
      const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
      try { ok = document.execCommand('copy'); } catch (e3) {}
      sel.removeAllRanges(); holder.remove();
    }
    toast(ok ? '已复制排版好的正文，去公众号编辑器 Ctrl+V 粘贴' : '复制失败：可以手动选中下方预览内容后复制');
  }

  /* ============================ AI 调用（经后台 Service Worker） ============================ */
  // 仅在用户主动使用 AI 时才申请对应域名的临时访问权限（安装时不索取任何 AI 域名权限）
  function ensureHost(baseUrl) {
    return new Promise((resolve) => {
      try {
        if (!chrome.permissions || !chrome.permissions.request) return resolve(true);
        let origin = '';
        try { origin = new URL(baseUrl || 'https://ark.cn-beijing.volces.com').origin + '/*'; } catch (e) { return resolve(true); }
        chrome.permissions.contains({ origins: [origin] }, (has) => {
          if (chrome.runtime.lastError || has) return resolve(true);
          chrome.permissions.request({ origins: [origin] }, (granted) => {
            resolve(!!granted && !chrome.runtime.lastError);
          });
        });
      } catch (e) { resolve(true); }
    });
  }
  async function aiRequest(payload) {
    if (!state.ai.apiKey) return { ok: false, code: 'no_key', message: '还没配置大模型 API Key（设置里填，不填也能用本地功能）' };
    const granted = await ensureHost(state.ai.baseUrl);
    if (!granted) return { ok: false, code: 'no_perm', message: '没有获得访问 ' + state.ai.baseUrl + ' 的权限：再点一次按钮并在弹窗里选「允许」' };
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: 'ai-chat', payload: Object.assign({}, payload, { ai: state.ai }) }, (res) => {
          if (chrome.runtime.lastError) return resolve({ ok: false, message: chrome.runtime.lastError.message || '后台通信失败' });
          resolve(res || { ok: false, message: '大模型没有响应' });
        });
      } catch (e) { resolve({ ok: false, message: String((e && e.message) || e) }); }
    });
  }

  /* ============================ 标题 & 结尾 & 正文 同步 ============================ */
  function updateBodyCount() {
    const el = $('#tmtBodyCount'); if (!el) return;
    el.textContent = state.body.trim() ? '正文约 ' + E.cjkLen(E.stripMd(state.body)) + ' 字' : '';
  }
  function syncInputs() {
    $('#tmtTitleInput').value = state.title || '';
    $('#tmtTitleLabInput').value = state.title || '';
    $('#tmtBodyInput').value = state.body || '';
    $('#tmtTheme').value = state.theme || 'paper';
    if ($('#tmtProfile')) $('#tmtProfile').value = state.profile || 'essay';
    updateBodyCount();
  }
  function setTitle(v) {
    state.title = String(v == null ? '' : v);
    const a = $('#tmtTitleInput'), b = $('#tmtTitleLabInput');
    if (a) a.value = state.title;
    if (b) b.value = state.title;
    saveState();
    updateTitleScore();
    updateEndingPanel();
  }
  function setBody(v) {
    state.body = String(v == null ? '' : v);
    const ta = $('#tmtBodyInput'); if (ta) ta.value = state.body;
    state.aiReview = null;
    saveState();
    updateBodyCount();
    if (state.tab === 'review') runReview();
    if (state.tab === 'layout') renderLayoutPreview();
    if (state.tab === 'title') updateTitleScore();
    if (state.tab === 'ending') updateEndingPanel();
  }

  function renderDigests() {
    const box = $('#tmtDigestBox'); if (!box) return;
    if (!state.body.trim()) { box.innerHTML = '<div class="tmt-card"><div class="tmt-card-head"><b>摘要候选</b><span>摘要 ≤120 字</span></div><div class="tmt-hint">先在「文章体检」贴正文，这里按原文句子拼 3 条摘要候选（客观检查：字数 40–120、与正文二连字重合 ≥4、含具体要素、无夸张词和感叹号）。</div></div>'; return; }
    const items = E.genDigests(state.body, state.title);
    box.innerHTML = '<div class="tmt-card"><div class="tmt-card-head"><b>摘要候选</b><span>从原文抽句拼成，客观检查，不计入总分</span></div>' +
      (items.length ? items.map((it, i) =>
        '<div class="tmt-sec" style="margin-bottom:8px">' +
        '<div class="tmt-sec-head"><span class="tmt-sec-label">' + esc(it.kind) + '</span><span class="tmt-sec-chars">' + it.len + ' 字</span><span class="tmt-sec-score ' + scoreClass(it.score) + '">' + it.score + '</span></div>' +
        '<div class="tmt-sec-text">' + esc(it.text) + '</div>' +
        (it.checks.length ? '<div class="tmt-sec-issues">' + it.checks.map((c) => '<span class="tmt-tag">' + esc(c.code) + ' ' + esc(c.rule) + '（' + esc(c.actual) + '）−' + c.deduct + '</span>').join('') + '</div>' : '<div class="tmt-sec-sugg">→ 四项检查未扣分</div>') +
        '<div class="tmt-sec-ops"><button class="tmt-link-btn" data-digest-copy="' + i + '">复制这条摘要</button></div>' +
        '</div>').join('') : '<div class="tmt-hint">正文太短，拼不出摘要候选。</div>') + '</div>';
    box.querySelectorAll('[data-digest-copy]').forEach((b) => b.addEventListener('click', () => {
      const it = items[Number(b.dataset.digestCopy)]; if (!it) return;
      copyText(it.text); toast('摘要已复制');
    }));
  }

  function updateTitleScore() {
    renderDigests();
    const box = $('#tmtTitleScore'); if (!box) return;
    const t = (state.title || '').trim();
    if (!t) { box.innerHTML = '把标题贴进来，或者直接点下面「生成标题候选」。'; return; }
    const sc = E.scoreTitle(t, state.body);
    const ded = (sc.deductions || []).length
      ? '<div class="tmt-ts-tips" style="list-style:none;padding:0;margin:2px 0 6px">' + sc.deductions.map((x) => '<div style="font-size:11.5px;line-height:1.55;color:#8a4a2f">[' + esc(x.code) + '] ' + esc(x.rule) + ' · 实测 ' + esc(x.actual) + ' → <b>−' + x.deduct + '</b></div>').join('') + '</div>'
      : '';
    box.innerHTML =
      '<div class="tmt-ts-head"><span>标题分（100 起扣 · 六项固定规则）</span><b class="' + scoreClass(sc.total) + '">' + sc.total + '</b><span class="tmt-ts-tags">' + (sc.tags || []).map((x) => '<i>' + esc(x) + '</i>').join('') + '</span></div>' +
      '<div>' + sc.dims.map((d) => '<div class="tmt-ts-dim"><span>' + esc(d.label) + '</span><div class="tmt-bar-bg"><i style="width:' + Math.max(2, Math.round(d.score / d.max * 100)) + '%;background:' + scoreColor(Math.round(d.score / d.max * 100)) + '"></i></div><em>' + d.score + '/' + d.max + '</em></div>').join('') + '</div>' +
      ded +
      '<ul class="tmt-ts-tips">' + (sc.tips || []).slice(0, 3).map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>';
  }

  function renderTitleCandidates() {
    const box = $('#tmtTitleCands');
    const items = state.titleCands;
    $('#tmtTitleGenSrc').textContent = state.titleCandsLabel || '';
    if (!box) return;
    if (!items || !items.length) { box.innerHTML = ''; return; }
    box.innerHTML = items.map((it, i) => {
      const sc = E.scoreTitle(it.title, state.body);
      return '<div class="tmt-cand">' +
        '<span class="tmt-type">' + esc(it.type || '候选') + '</span>' +
        '<div class="tmt-text-body"><div class="tmt-t">' + esc(it.title) + (it.reason ? '<span class="tmt-reason">' + esc(it.reason) + '</span>' : '') + '</div></div>' +
        '<span class="tmt-sc ' + scoreClass(sc.total) + '" title="标题预估分">' + sc.total + '</span>' +
        '<span class="tmt-ops"><button class="tmt-btn small" data-act="use" data-i="' + i + '">用这个</button><button class="tmt-btn small ghost" data-act="copy" data-i="' + i + '">复制</button></span>' +
        '</div>';
    }).join('');
  }

  async function doGenTitles() {
    const body = state.body.trim();
    if (!body) return toast('先在「文章体检」里贴入正文，再生成标题');
    const btn = $('#tmtGenTitles'); const old = btn.textContent;
    btn.disabled = true; btn.textContent = '生成中…';
    $('#tmtTitleGenSrc').textContent = '正在读正文、拟标题…';
    let items = null, label = '';
    try {
      if (state.ai.apiKey) {
        const prompt = '你是公众号主编，帮我把下面这篇文章拟 10 个标题。\n' +
          '要求：\n' +
          '- 每个标题 12–28 字，具体、有钩子、不夸张、不标题党、不用感叹号堆叠\n' +
          '- 覆盖不同路子：反常识、数字、具体场景、提问、自曝代价、克制陈述\n' +
          '- 必须贴着文章真实内容，不编造文中没有的事实\n' +
          '- reason 用一句话说明钩子在哪\n' +
          '只输出 JSON 数组，不要任何解释，格式：[{"title":"...","type":"反常识","reason":"..."}]\n\n' +
          '文章标题（供参考）：' + (state.title || '（无）') + '\n正文：\n' + body.slice(0, 4500);
        const r = await aiRequest({ messages: [{ role: 'user', content: prompt }], temperature: 0.8 });
        if (r.ok) {
          let arr = extractJson(r.content, true);
          if (arr && !Array.isArray(arr)) arr = arr.titles || arr.items || [];
          if (Array.isArray(arr) && arr.length) {
            items = arr.map((x) => ({ title: String((x && (x.title || x.t)) || '').trim(), type: String((x && x.type) || 'AI'), reason: String((x && x.reason) || '') })).filter((x) => x.title);
            label = 'AI 生成 · 请核对是否贴合原文';
          }
        }
        if (!items) label = 'AI 不可用（' + ((r && r.message) || '未返回可用结果') + '），已用本地模板';
      } else {
        label = '本地模板生成 · 配置 AI 后质量更高';
      }
      if (!items || !items.length) { items = E.genTitlesLocal(body); if (!label) label = '本地模板生成'; }
      state.titleCands = items; state.titleCandsLabel = label;
      renderTitleCandidates();
    } catch (e) {
      state.titleCands = E.genTitlesLocal(body); state.titleCandsLabel = '本地模板生成（AI 请求失败）';
      renderTitleCandidates();
    } finally { btn.disabled = false; btn.textContent = old; }
  }

  function updateEndingPanel() {
    const box = $('#tmtEndingNow'); if (!box) return;
    if (!state.body.trim()) { box.innerHTML = '正文还是空的。先在「文章体检」里贴正文。'; return; }
    const en = E.analyzeEnding(state.body, state.title);
    const cls = scoreClass(en.score);
    box.innerHTML =
      '<div class="tmt-ts-head"><span>当前结尾（100 起扣 · 四项固定规则）</span><b class="' + cls + '">' + en.score + '</b><span class="tmt-ts-tags">' + (en.types || []).map((x) => '<i>' + esc(x) + '</i>').join('') + '</span></div>' +
      (en.issues && en.issues.length ? '<div style="margin-bottom:4px">' + en.issues.map((x) => '<span class="tmt-tag" style="margin-right:4px">' + esc(x) + '</span>').join('') + '</div>' : '') +
      '<ul class="tmt-ts-tips" style="margin-top:0">' + (en.tips || []).slice(0, 2).map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>';
  }

  function renderEndingCandidates() {
    const box = $('#tmtEndingCands');
    const items = state.endingCands;
    $('#tmtEndingGenSrc').textContent = state.endingCandsLabel || '';
    if (!box) return;
    if (!items || !items.length) { box.innerHTML = ''; return; }
    box.innerHTML = items.map((it, i) => {
      const sc = E.analyzeEnding(state.body + '\n\n' + it.text, state.title);
      return '<div class="tmt-cand">' +
        '<span class="tmt-type">' + esc(it.style || '结尾') + '</span>' +
        '<div class="tmt-text-body"><div class="tmt-text">' + esc(it.text) + '</div></div>' +
        '<span class="tmt-sc ' + scoreClass(sc.score) + '" title="把这段接到正文后重新算的结尾分">' + sc.score + '</span>' +
        '<span class="tmt-ops"><button class="tmt-btn small" data-act="append" data-i="' + i + '">追加到正文</button><button class="tmt-btn small ghost" data-act="replace" data-i="' + i + '">替换结尾</button><button class="tmt-btn small ghost" data-act="copy" data-i="' + i + '">复制</button></span>' +
        '</div>';
    }).join('');
  }

  async function doGenEndings() {
    const body = state.body.trim();
    if (!body) return toast('先在「文章体检」里贴入正文，再生成结尾');
    const btn = $('#tmtGenEndings'); const old = btn.textContent;
    btn.disabled = true; btn.textContent = '生成中…';
    $('#tmtEndingGenSrc').textContent = '正在读全文、写结尾…';
    let items = null, label = '';
    try {
      if (state.ai.apiKey) {
        const prompt = '你是公众号编辑。为下面这篇文章写 4 个不同风格的结尾（每个 50–130 字）：\n' +
          '1) 回扣式：回扣标题或开头的一句话 2) 提问式：把一个具体问题留给读者 3) 留白式：停在画面上，不总结 4) 收束式：用一句克制的判断收尾\n' +
          '要求：承接原文语气；不喊口号、不升华、不说教；不新增文中没有的事实；不要用"愿你/相信/终将/让我们一起"。\n' +
          '只输出 JSON 数组，不要任何解释，格式：[{"style":"回扣式","text":"..."}]\n\n' +
          '文章标题：' + (state.title || '（无）') + '\n正文：\n' + body.slice(0, 4500);
        const r = await aiRequest({ messages: [{ role: 'user', content: prompt }], temperature: 0.75 });
        if (r.ok) {
          let arr = extractJson(r.content, true);
          if (arr && !Array.isArray(arr)) arr = arr.endings || arr.items || [];
          if (Array.isArray(arr) && arr.length) {
            items = arr.map((x) => ({ style: String((x && x.style) || '结尾'), text: String((x && (x.text || x.content)) || '').trim() })).filter((x) => x.text);
            label = 'AI 生成 · 可直接用或改成自己的话';
          }
        }
        if (!items) label = 'AI 不可用（' + ((r && r.message) || '未返回可用结果') + '），已用本地模板';
      } else {
        label = '本地模板生成 · 请改成自己的话，或配置 AI';
      }
      if (!items || !items.length) { items = E.genEndingsLocal(body, state.title); if (!label) label = '本地模板生成'; }
      state.endingCands = items; state.endingCandsLabel = label;
      renderEndingCandidates();
    } catch (e) {
      state.endingCands = E.genEndingsLocal(body, state.title); state.endingCandsLabel = '本地模板生成（AI 请求失败）';
      renderEndingCandidates();
    } finally { btn.disabled = false; btn.textContent = old; }
  }

  function replaceEndingWith(text) {
    const lines = state.body.replace(/\r/g, '').split('\n');
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    if (lines.length) lines.pop();
    setBody((lines.join('\n').trim() + '\n\n' + text).trim());
  }

  /* ============================ 文章体检 ============================ */
  const runReviewDebounced = debounce(() => { if (state.tab === 'review') runReview(); }, 500);

  function runReview() {
    const has = !!state.body.trim();
    const empty = $('#tmtReviewEmpty'), res = $('#tmtReviewResult');
    if (empty) empty.hidden = has;
    if (res) res.hidden = !has;
    if (!has) { state.review = null; return; }
    state.review = E.analyze({ title: state.title, body: state.body });
    renderReview(state.review);
    if (state.aiReview) applyAiReview(state.aiReview);
  }

  function renderReview(r) {
    const box = $('#tmtReviewResult');
    if (!box) return;
    const ringColor = { great: '#16A34A', good: '#4D7C0F', fair: '#D97706', poor: '#07C160' }[r.grade.key] || '#07C160';
    const audit = r.audit || [];
    const badgeText = '命中 ' + audit.length + ' 条';
    const s = r.stats;
    const chips = ['全文 ' + s.chars + ' 字', s.paragraphs + ' 段', s.sentences + ' 句', '平均句长 ' + s.avgSent + ' 字', '约 ' + s.readMin + ' 分钟读完', '具体要素 ' + (s.concretes || 0) + ' 处（' + (s.concreteRate || 0) + '/千字）', '大词 ' + s.bigCount + ' 次', '行话套话 ' + s.aiCount + ' 次'];

    let html = '';
    html += '<div class="tmt-scorecard">' +
      '<div class="tmt-ring" style="--p:' + r.total + ';--ring-c:' + ringColor + '"><div class="tmt-ring-in"><b>' + r.total + '</b><small>分</small></div></div>' +
      '<div class="tmt-scoremeta">' +
      '<div class="tmt-gradeline"><b>' + esc(r.grade.label) + '</b><span class="tmt-badge ' + r.grade.key + '">' + esc(badgeText) + '</span></div>' +
      '<p>' + esc(r.verdict) + ' ' + esc(r.grade.note) + '</p>' +
      '<div class="tmt-chips">' + chips.map((x) => '<span>' + esc(x) + '</span>').join('') + '</div>' +
      '</div></div>';

    // 评分口径 + 扣分明细（可复核）
    html += '<details class="tmt-card" style="padding:10px 12px"><summary style="cursor:pointer;font-size:12.5px;font-weight:600;color:var(--ink)">评分怎么算的：100 分起扣 × 固定权重，命中 ' + audit.length + ' 条规则（点开看每条实测值）</summary>' +
      '<div style="font-size:11.5px;line-height:1.7;color:#6b625a;margin:8px 0 6px">' +
      '<b>' + esc(r.method.formula) + '</b><br/>权重：' + r.dims.map((d) => esc(d.label) + ' ' + d.weight + '%').join(' · ') + '<br/>' +
      '只统计能数字复核的写法特征（字数、段数、句长、词表命中次数、二连字重合、标点、比例）。不用随机数、不调用 AI；同一段文字每次结果完全相同。<br/>' +
      '不评价观点是否成立、经历是否真实、文笔好坏——这些只在下方「交稿自检」由人勾选。</div>' +
      (audit.length
        ? '<div style="border-top:1px dashed #e2d9cf;margin-top:6px;padding-top:6px">' + audit.map((x) =>
            '<div style="display:flex;gap:6px;font-size:11.5px;line-height:1.6;padding:3px 0;border-bottom:1px solid #f3ede5">' +
            '<span style="flex:none;font-weight:700;color:#9E4630;min-width:30px">[' + esc(x.code) + ']</span>' +
            '<span style="flex:1;color:#3f3a35">' + esc(x.dim) + ' · ' + esc(x.rule) + '<br/><span style="color:#8a8178">实测 ' + esc(x.actual) + ' ｜ 阈值 ' + esc(x.threshold) + (x.evidence ? ' ｜ 证据「' + esc(x.evidence) + '」' : '') + '</span></span>' +
            '<span style="flex:none;font-weight:700;color:#9E4630;white-space:nowrap">−' + x.deduct + ' × ' + x.weight + '% = −' + x.weighted + '</span>' +
            '</div>').join('') + '</div>'
        : '<div style="font-size:11.5px;color:#16A34A;margin-top:4px">七项检查没有触发任何扣分规则。</div>') +
      '</details>';

    html += '<div id="tmtAiNote"></div>';

    // 七个维度
    html += '<div class="tmt-card"><div class="tmt-card-head"><b>七项检查</b><span>每项 100 分起扣 · 权重固定</span></div>' +
      r.dims.map((d) =>
        '<div class="tmt-dim">' +
        '<div class="tmt-dim-top"><span class="tmt-dim-label">' + esc(d.label) + '</span><span class="tmt-dim-w">权重 ' + d.weight + '%' + (d.deduct ? ' · −' + d.deduct + ' 分' : '') + '</span><span class="tmt-dim-score ' + scoreClass(d.score) + '">' + d.score + '</span></div>' +
        '<div class="tmt-bar-bg"><i style="width:' + Math.max(2, d.score) + '%;background:' + scoreColor(d.score) + '"></i></div>' +
        (d.evidence && d.evidence.length ? '<div class="tmt-dim-ev">' + esc(d.evidence.join(' · ')) + '</div>' : '') +
        ((d.deductions || []).length ? '<div style="margin:3px 0 2px">' + d.deductions.map((x) =>
          '<div style="font-size:11.5px;line-height:1.55;color:#8a4a2f">[' + esc(x.code) + '] ' + esc(x.rule) + ' · 实测 ' + esc(x.actual) + ' → −' + x.deduct + '</div>').join('') + '</div>' : '') +
        (d.tip ? '<div class="tmt-dim-tip">' + esc(d.tip) + '</div>' : '') +
        '</div>'
      ).join('') + '</div>';

    // 最该先改的三件事
    html += '<div class="tmt-card"><div class="tmt-card-head"><b>最该先改的 ' + r.fixes.length + ' 件事</b><span>按扣分多少排序，不是拍脑袋</span></div>' +
      '<ol class="tmt-fixes">' + r.fixes.map((f) =>
        '<li><b>' + esc(f.where) + '</b>：' + esc(f.issue) +
        (f.how ? '<div class="how">怎么改：' + esc(f.how) + '</div>' : '') +
        (f.quote ? '<div class="quote">原文：「' + esc(f.quote) + '」</div>' : '') +
        '</li>'
      ).join('') + '</ol></div>';

    // 逐段评价
    html += '<div class="tmt-card"><div class="tmt-card-head"><b>逐段评价</b><span>' + r.sections.length + ' 块 · 每块 100 分起扣，括号里是命中规则和扣分</span></div>' +
      r.sections.map((sec, idx) =>
        '<div class="tmt-sec" data-idx="' + idx + '" data-para="' + (sec.paraIndex != null ? sec.paraIndex : '') + '">' +
        '<div class="tmt-sec-head"><span class="tmt-sec-label">' + esc(sec.label) + '</span><span class="tmt-sec-chars">' + sec.chars + ' 字</span><span class="tmt-sec-score ' + scoreClass(sec.score) + '">' + sec.score + '</span></div>' +
        '<div class="tmt-sec-text">' + esc(sec.text.length > 140 ? sec.text.slice(0, 140) + '…' : sec.text) + '</div>' +
        (sec.issues && sec.issues.length ? '<div class="tmt-sec-issues">' + sec.issues.map((x) => '<span class="tmt-tag">' + esc(x) + '</span>').join('') + '</div>' : '') +
        (sec.sugg && sec.sugg.length ? '<div class="tmt-sec-sugg">' + sec.sugg.slice(0, 2).map((x) => '→ ' + esc(x)).join('<br/>') + '</div>' : '') +
        '<div class="tmt-ai-note" hidden></div>' +
        (sec.kind !== 'h' ? '<div class="tmt-sec-ops"><button class="tmt-link-btn" data-rewrite="' + idx + '">AI 改写这段</button></div>' : '') +
        '</div>'
      ).join('') + '</div>';

    // 校对（不计分）
    const pf = E.proofread(state.body);
    html += '<div class="tmt-card"><div class="tmt-card-head"><b>校对（不计分）</b><span>常见错别字 / 标点误用，词表有限只作提醒</span></div>' +
      (pf.hits.length ? pf.hits.map((h) =>
        '<div style="font-size:12px;line-height:1.65;padding:4px 0;border-bottom:1px dashed #eee">' +
        '<b style="color:#9E4630">' + esc(h.wrong) + ' → ' + esc(h.right) + '</b> ×' + h.count +
        (h.hint ? ' · ' + esc(h.hint) : '') +
        '<div style="color:#8a8178">原文：…' + esc(h.sample) + '…</div></div>').join('')
        : '<div class="tmt-hint">没发现词表里的常见错别字和标点误用。</div>') + '</div>';

    // 稿件类型自检清单
    const prof = E.PROFILES.find((x) => x.id === state.profile) || E.PROFILES[0];
    html += '<div class="tmt-card"><div class="tmt-card-head"><b>交稿自检 · ' + esc(prof.label) + '</b><span>勾选只存本机 · 换类型会清空勾选</span></div>' +
      '<ul class="tmt-disc">' + E.disciplineFor(state.profile).map((t, i) =>
        '<li><label><input type="checkbox" data-i="' + i + '"' + (state.discipline[i] ? ' checked' : '') + '/><span>' + esc(t) + '</span></label></li>'
      ).join('') + '</ul></div>';

    box.innerHTML = html;

    // 事件：AI 改写
    box.querySelectorAll('[data-rewrite]').forEach((b) => b.addEventListener('click', () => doRewriteSection(Number(b.dataset.rewrite))));
    // 事件：自检清单
    box.querySelectorAll('.tmt-disc input').forEach((cb) => cb.addEventListener('change', () => {
      const arr = state.discipline.slice();
      box.querySelectorAll('.tmt-disc input').forEach((x) => { arr[Number(x.dataset.i)] = x.checked; });
      state.discipline = arr; saveState();
    }));
  }

  function applyAiReview(obj) {
    if (!obj) return;
    const noteBox = $('#tmtAiNote');
    if (noteBox) {
      const flavor = Array.isArray(obj.ai_flavor) && obj.ai_flavor.length ? '<div class="tmt-demo"><b>AI 抓到的套话：</b>' + esc(obj.ai_flavor.slice(0, 5).join(' / ')) + '</div>' : '';
      const fixes = Array.isArray(obj.top_fixes) && obj.top_fixes.length ? '<div class="tmt-demo"><b>AI 认为最该先改：</b><br/>' + obj.top_fixes.slice(0, 3).map((x, i) => (i + 1) + '. ' + esc(x)).join('<br/>') + '</div>' : '';
      noteBox.className = 'tmt-card';
      noteBox.style.cssText = 'border-left:3px solid var(--accent);background:#F1FBF5;padding:10px 12px;font-size:12.5px;line-height:1.65';
      noteBox.hidden = false;
      noteBox.innerHTML = '<b>AI 总评（不参与评分，只作参考）：</b>' + esc(obj.verdict || '') + flavor + fixes;
    }
    const secs = Array.isArray(obj.sections) ? obj.sections : [];
    $$('#tmtReviewResult .tmt-sec').forEach((el) => {
      const para = el.dataset.para;
      const aiBox = el.querySelector('.tmt-ai-note');
      if (!aiBox) return;
      if (!para) { aiBox.hidden = true; return; }
      const item = secs.find((x) => Number(x && x.index) === Number(para));
      if (!item) { aiBox.hidden = true; return; }
      aiBox.hidden = false;
      const demo = item.demo ? '<div class="tmt-demo"><b>示范：</b>' + esc(item.demo) + ' <button class="tmt-link-btn" data-adopt="' + el.dataset.idx + '">采用示范</button></div>' : '';
      aiBox.innerHTML = '<b>AI 点评：</b>' + esc(item.comment || '') + (item.suggestion ? '<br/><b>怎么改：</b>' + esc(item.suggestion) : '') + demo;
    });
    $$('#tmtReviewResult [data-adopt]').forEach((b) => b.addEventListener('click', () => {
      const el = b.closest('.tmt-sec');
      if (!el) return;
      const para = el.dataset.para;
      const item = secs.find((x) => Number(x && x.index) === Number(para));
      const sec = state.review && state.review.sections[Number(el.dataset.idx)];
      if (!item || !item.demo || !sec) return;
      replaceParagraph(sec.text, item.demo);
      toast('已采用示范，正文已替换这一段');
    }));
  }

  function replaceParagraph(oldText, newText) {
    const lines = state.body.split('\n');
    const i = lines.findIndex((l) => l.trim() === oldText.trim());
    if (i < 0) { toast('找不到原段落，可能正文刚被改过，请重新体检'); return; }
    lines[i] = newText.trim();
    state.body = lines.join('\n');
    const ta = $('#tmtBodyInput'); if (ta) ta.value = state.body;
    saveState(); updateBodyCount();
    const keepAi = state.aiReview;
    runReview();
    state.aiReview = keepAi;
    if (keepAi) applyAiReview(keepAi);
  }

  async function doAiReview() {
    if (!state.body.trim()) return toast('先在「文章体检」里贴入正文');
    if (!state.ai.apiKey) return toast('先在「设置」里填大模型 API Key（不填也能用本地体检）');
    const btn = $('#tmtAiReview'); const old = btn.textContent;
    btn.disabled = true; btn.textContent = '点评中…';
    try {
      const r = state.review || E.analyze({ title: state.title, body: state.body });
      const paras = r.sections.filter((s) => s.kind !== 'h');
      const list = paras.map((s) => s.label + '：' + s.text.slice(0, 300)).join('\n');
      const prompt = '你是严格的公众号审稿编辑。按"能不能留住读者 / 有没有真东西 / 有没有 AI 腔和套话 / 结尾有没有余味"审这篇公众号文章。\n' +
        '注意：不要打总分、不要给任何数字评分（评分由固定规则计算，你只给具体意见）。\n' +
        '只输出 JSON 对象，不要任何解释，格式：\n' +
        '{"verdict":"一句话总评（50字内）","sections":[{"index":1,"comment":"这一段的问题或亮点（30字内）","suggestion":"具体怎么改（60字内）","demo":"可选：改后的示范句，不适用就空字符串"}],"top_fixes":["最该先改的3件事，每条40字内"],"ai_flavor":["检测到的 AI 腔/套话原文，最多5条"]}\n' +
        'sections 的 index 对应我给的段落编号 P1、P2… 的数字。\n\n' +
        '文章标题：' + (state.title || '（无）') + '\n全文约 ' + r.stats.chars + ' 字，规则评分 ' + r.total + ' 分（' + r.grade.label + '）。\n段落清单：\n' + list;
      const res = await aiRequest({ messages: [{ role: 'user', content: prompt }], temperature: 0.4 });
      if (!res.ok) return toast(res.message || 'AI 调用失败');
      const obj = extractJson(res.content, false);
      if (!obj || typeof obj !== 'object') return toast('AI 返回的不是预期 JSON，请重试一次');
      state.aiReview = obj;
      applyAiReview(obj);
      toast('AI 点评已贴上，每段下面都能看到');
    } catch (e) { toast('AI 点评失败：' + (e && e.message || e)); }
    finally { btn.disabled = false; btn.textContent = old; }
  }

  async function doRewriteSection(idx) {
    const r = state.review; if (!r) return;
    const sec = r.sections[idx]; if (!sec) return;
    if (!state.ai.apiKey) return toast('先在「设置」里填大模型 API Key，才能用 AI 改写');
    const el = $('#tmtReviewResult .tmt-sec[data-idx="' + idx + '"]');
    const box = el ? el.querySelector('.tmt-ai-note') : null;
    const btn = el ? el.querySelector('[data-rewrite]') : null;
    if (btn) { btn.disabled = true; btn.textContent = '改写中…'; }
    if (box) { box.hidden = false; box.innerHTML = '<b>AI 正在改写这一段…</b>'; }
    try {
      const prompt = '把下面这段公众号正文改得更具体、更像人写的：保留原意和作者语气，删掉套话、空泛词和过长的句子，可以拆段，但不要编造原文没有的事实和数据。只输出改写后的段落本身，不要解释。\n' + sec.text;
      const res = await aiRequest({ messages: [{ role: 'user', content: prompt }], temperature: 0.6 });
      if (!res.ok) { if (box) box.innerHTML = '<b>改写失败：</b>' + esc(res.message || ''); return; }
      const text = String(res.content || '').trim().replace(/^```[\s\S]*?\n|```$/g, '').trim();
      const paras = text.split(/\n+/).map((s) => s.trim()).filter(Boolean);
      if (box && paras.length) {
        box.hidden = false;
        box.innerHTML = '<b>AI 改写：</b><div class="tmt-demo">' + paras.map((p) => esc(p)).join('<br/>') + ' <button class="tmt-link-btn" data-rewrite-adopt="' + idx + '">采用改写</button></div>';
        const ab = box.querySelector('[data-rewrite-adopt]');
        if (ab) ab.addEventListener('click', () => { replaceParagraph(sec.text, paras.join('\n')); toast('已采用改写，正文已替换这一段'); });
      }
    } catch (e) { if (box) box.innerHTML = '<b>改写失败：</b>' + esc((e && e.message) || e); }
    finally { if (btn) { btn.disabled = false; btn.textContent = 'AI 改写这段'; } }
  }



  /* ============================ 选题：截图分析 + 热点日历 ============================ */
  let tmtTopicImg = '';
  const tmtCal = { y: 0, m: 0 };
  const CAL_TAG_CLASS = { '节日': 'fest', '节气': 'term', '电商': 'shop', '情绪/职场': 'mood' };
  const FLOW_CLASS = { '爆发型': 'burst', '长周期型': 'long', '混合型': 'mix' };

  function initTopicTab() {
    if (!tmtCal.y) { const n = new Date(); tmtCal.y = n.getFullYear(); tmtCal.m = n.getMonth() + 1; }
    renderCalendar();
    if (!initTopicTab.done) {
      initTopicTab.done = true;
      const file = $('#tmtTopicFile'), prev = $('#tmtTopicPreview'), img = $('#tmtTopicImg');
      file.addEventListener('change', () => {
        const f = file.files && file.files[0]; if (!f) return;
        if (!/^image\//.test(f.type)) { toast('请选择图片文件'); file.value = ''; return; }
        if (f.size > 12 * 1024 * 1024) { toast('图片超过 12MB，请裁剪后再传'); file.value = ''; return; }
        const fr = new FileReader();
        fr.onload = () => {
          const raw = new Image();
          raw.onload = () => {
            const max = 1280, sc = Math.min(1, max / Math.max(raw.width, raw.height));
            const cv = document.createElement('canvas');
            cv.width = Math.max(1, Math.round(raw.width * sc)); cv.height = Math.max(1, Math.round(raw.height * sc));
            cv.getContext('2d').drawImage(raw, 0, 0, cv.width, cv.height);
            try { tmtTopicImg = cv.toDataURL('image/jpeg', 0.86); } catch (e) { tmtTopicImg = fr.result; }
            img.src = tmtTopicImg; prev.hidden = false;
            $('#tmtTopicStatus').textContent = '已载入 ' + cv.width + '×' + cv.height;
            $('#tmtTopicResult').innerHTML = '';
          };
          raw.onerror = () => { toast('图片读取失败，换一张试试'); };
          raw.src = fr.result;
        };
        fr.readAsDataURL(f);
      });
      $('#tmtTopicClear').addEventListener('click', () => { tmtTopicImg = ''; file.value = ''; prev.hidden = true; img.removeAttribute('src'); $('#tmtTopicResult').innerHTML = ''; $('#tmtTopicStatus').textContent = ''; });
      $('#tmtTopicRun').addEventListener('click', runTopicShot);
      $('#tmtCalPrev').addEventListener('click', () => { tmtCal.m--; if (tmtCal.m < 1) { tmtCal.m = 12; tmtCal.y--; } renderCalendar(); });
      $('#tmtCalNext').addEventListener('click', () => { tmtCal.m++; if (tmtCal.m > 12) { tmtCal.m = 1; tmtCal.y++; } renderCalendar(); });
      $('#tmtCalToday').addEventListener('click', () => { const n = new Date(); tmtCal.y = n.getFullYear(); tmtCal.m = n.getMonth() + 1; renderCalendar(); });
      $('#tmtTopicResult').addEventListener('click', (ev) => {
        const b = ev.target.closest ? ev.target.closest('button[data-save-angle]') : null; if (!b) return;
        const txt = b.getAttribute('data-save-angle') || '';
        materialAdd({ type: '灵感', text: txt, tags: ['截图选题'] });
        toast('已存入素材库 · 灵感');
      });
    }
  }

  const TOPIC_TPL = `
    <div class="tmt-flow-card">
      <div class="tmt-flow-head">
        <span class="tmt-flow-badge {{cls}}">{{flowType}}</span>
        <span class="tmt-flow-conf">置信度 {{confidence}}%</span>
        <span class="tmt-flow-window">时效窗口：{{window}}</span>
      </div>
      <div class="tmt-flow-seen">{{seen}}</div>
      <div class="tmt-flow-verdict"><b>追不追：</b>{{verdict}}</div>
      <div class="tmt-flow-sub"><b>为什么是现在：</b>{{whyNow}}</div>
      <div class="tmt-flow-sub"><b>账号贴合点：</b>{{fit}}</div>
      <div class="tmt-flow-block"><b>截图里的信号</b><ul>{{evidence}}</ul></div>
      <div class="tmt-flow-block"><b>选题角度</b>{{angles}}</div>
      <div class="tmt-flow-block"><b>别追 / 注意</b><ul>{{avoid}}</ul></div>
    </div>`;

  function renderTopicResult(o) {
    const cls = FLOW_CLASS[o.flowType] || 'mix';
    const ev = (o.evidence || []).map((x) => '<li>' + esc(x) + '</li>').join('') || '<li>截图未显示明确信号</li>';
    const av = (o.avoid || []).map((x) => '<li>' + esc(x) + '</li>').join('') || '<li>暂无</li>';
    const ang = (o.angles || []).map((a, i) => '<div class="tmt-angle"><div class="tmt-angle-t"><span class="tmt-angle-no">' + (i + 1) + '</span>' + esc(a.title || '') + '</div><div class="tmt-angle-p"><b>角度：</b>' + esc(a.angle || '') + '</div><div class="tmt-angle-p"><b>结构：</b>' + esc(a.structure || '') + '</div><div class="tmt-angle-p"><b>开头：</b>' + esc(a.hook || '') + '</div><div class="tmt-angle-ops"><button class="tmt-btn small" data-save-angle="' + esc((a.title || '') + '\n角度：' + (a.angle || '') + '\n结构：' + (a.structure || '') + '\n开头：' + (a.hook || '')) + '">存入素材库</button></div></div>').join('');
    $('#tmtTopicResult').innerHTML = TOPIC_TPL
      .replace('{{cls}}', cls).replace('{{flowType}}', esc(o.flowType)).replace('{{confidence}}', esc(o.confidence == null ? '-' : o.confidence))
      .replace('{{window}}', esc(o.window || '-')).replace('{{seen}}', esc(o.seen || '')).replace('{{verdict}}', esc(o.verdict || '-'))
      .replace('{{whyNow}}', esc(o.whyNow || '-')).replace('{{fit}}', esc(o.fit || '-')).replace('{{evidence}}', ev).replace('{{angles}}', ang).replace('{{avoid}}', av);
  }

  async function runTopicShot() {
    const st = $('#tmtTopicStatus');
    if (!window.TopicKit) { toast('选题数据未加载（topic.js）'); return; }
    if (!tmtTopicImg) { toast('先选一张截图'); return; }
    if (!state.ai.apiKey) { toast('先在「设置」里填大模型 API Key（需要支持图片输入的模型）'); return; }
    const btn = $('#tmtTopicRun'); btn.disabled = true; st.textContent = '正在读图分析…';
    $('#tmtTopicResult').innerHTML = '';
    try {
      const prompt = window.TopicKit.buildTopicPrompt(($('#tmtTopicNote').value || '').trim());
      const r = await aiRequest({ messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: tmtTopicImg } }] }], temperature: 0.4, maxTokens: 1600 });
      if (!r || !r.ok) { st.textContent = ''; $('#tmtTopicResult').innerHTML = '<div class="tmt-empty">' + esc((r && r.message) || '分析失败') + '<br><span class="tmt-hint">如果提示模型不支持图片：在设置里换成支持视觉的模型（如豆包 Seed 1.6 / GPT-4o / Qwen-VL）。</span></div>'; return; }
      const o = window.TopicKit.parseTopicJson(r.content);
      if (!o) { $('#tmtTopicResult').innerHTML = '<div class="tmt-empty">模型返回不是标准 JSON，原文如下：<br><br>' + esc(r.content).replace(/\n/g, '<br>') + '</div>'; st.textContent = '请重试一次'; return; }
      renderTopicResult(o); st.textContent = '分析完成（仅作参考）';
    } catch (e) { st.textContent = ''; $('#tmtTopicResult').innerHTML = '<div class="tmt-empty">' + esc(String((e && e.message) || e)) + '</div>'; }
    finally { btn.disabled = false; }
  }

  function renderCalendar() {
    const TK = window.TopicKit; const box = $('#tmtCalList'); if (!TK || !box) return;
    const y = tmtCal.y, m = tmtCal.m;
    $('#tmtCalTitle').textContent = y + ' 年 ' + m + ' 月';
    const now = new Date(); const todayKey = now.getFullYear() + '-' + (now.getMonth() + 1) + '-' + now.getDate();
    const up = TK.upcoming(8, new Date(y === now.getFullYear() && m === now.getMonth() + 1 ? undefined : new Date(y, m - 1, 1)));
    // 仅当查看本月时显示「未来 7 天」
    if (y === now.getFullYear() && m === now.getMonth() + 1) {
      const list = TK.upcoming(8);
      $('#tmtCalUpcoming').innerHTML = list.length ? '<b>未来 7 天：</b>' + list.map((x) => (x.diff === 0 ? '今天' : x.diff + ' 天后') + '「' + esc(x.name) + '」').join(' · ') : '未来 7 天没有固定节点，可以蹭当下的热点或写常青题。';
    } else $('#tmtCalUpcoming').innerHTML = '';
    const items = TK.calendarFor(y, m);
    if (!items.length) { box.innerHTML = '<div class="tmt-empty">这个月没有内置节点，建议写常青题或借当下热点。</div>'; return; }
    box.innerHTML = items.map((it) => {
      const wd = '日一二三四五六'[new Date(y, m - 1, it.day).getDay()];
      const isToday = (y + '-' + m + '-' + it.day) === todayKey;
      return '<div class="tmt-cal-item' + (isToday ? ' today' : '') + '"><div class="tmt-cal-date"><b>' + it.day + '</b><span>' + wd + '</span></div><div class="tmt-cal-main"><div class="tmt-cal-name">' + esc(it.name) + '<span class="tmt-cal-tag ' + (CAL_TAG_CLASS[it.type] || 'mood') + '">' + esc(it.type) + '</span>' + (isToday ? '<span class="tmt-cal-today">今天</span>' : '') + '</div><div class="tmt-cal-ideas">' + (it.ideas || []).map((x) => '· ' + esc(x)).join('<br>') + '</div></div></div>';
    }).join('');
  }

  /* ============================ 素材库（localStorage） ============================ */
  const MAT_KEY = 'tuimentai.materials.v1';
  const MAT_TYPES = ['金句', '案例', '数据', '经历', '读者原话', '灵感'];
  const MAT_TAG_CLASS = { '金句': 'quote', '案例': 'case', '数据': 'data', '经历': 'story', '读者原话': 'voice', '灵感': 'idea' };
  let tmtMatFilter = '';
  function matLoad() { try { const a = JSON.parse(localStorage.getItem(MAT_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function matSave(list) { try { localStorage.setItem(MAT_KEY, JSON.stringify(list)); } catch (e) { toast('本机存储失败'); } }
  function materialAdd(item) {
    const list = matLoad();
    list.unshift({ id: 'm' + Date.now() + Math.random().toString(36).slice(2, 6), type: item.type || '灵感', text: String(item.text || '').trim(), tags: Array.isArray(item.tags) ? item.tags.filter(Boolean) : [], at: Date.now() });
    matSave(list);
    const listBox = $('#tmtMatList'); if (listBox && listBox.dataset.ready) renderMaterials();
    return true;
  }
  function initMaterialsTab() {
    const box = $('#tmtMatList'); if (!box) return;
    if (!initMaterialsTab.done) {
      initMaterialsTab.done = true;
      $('#tmtMatFilterBar').innerHTML = '<button class="tmt-chip on" data-matfilter="">全部</button>' + MAT_TYPES.map((t) => '<button class="tmt-chip" data-matfilter="' + t + '">' + t + '</button>').join('');
      $('#tmtMatFilterBar').addEventListener('click', (ev) => {
        const b = ev.target.closest ? ev.target.closest('button[data-matfilter]') : null; if (!b) return;
        tmtMatFilter = b.getAttribute('data-matfilter') || '';
        Array.from($('#tmtMatFilterBar').children).forEach((x) => x.classList.toggle('on', x === b));
        renderMaterials();
      });
      $('#tmtMatAdd').addEventListener('click', () => {
        const text = ($('#tmtMatText').value || '').trim();
        if (!text) { toast('先写点内容'); return; }
        const tags = ($('#tmtMatTags').value || '').split(/[,，、\s]+/).map((x) => x.trim()).filter(Boolean);
        materialAdd({ type: $('#tmtMatType').value, text, tags });
        $('#tmtMatText').value = ''; $('#tmtMatTags').value = '';
        renderMaterials(); toast('已保存到素材库');
      });
      $('#tmtMatSearch').addEventListener('input', () => renderMaterials());
      box.addEventListener('click', (ev) => {
        const b = ev.target.closest ? ev.target.closest('button[data-matop]') : null; if (!b) return;
        const id = b.getAttribute('data-id'), op = b.getAttribute('data-matop');
        const list = matLoad(); const it = list.find((x) => x.id === id); if (!it) return;
        if (op === 'copy') { copyText(it.text); toast('已复制'); }
        else if (op === 'insert') { insertToBody(it.text); }
        else if (op === 'del') { matSave(list.filter((x) => x.id !== id)); renderMaterials(); toast('已删除'); }
      });
      $('#tmtMatExport').addEventListener('click', () => {
        const blob = new Blob([JSON.stringify(matLoad(), null, 2)], { type: 'application/json' });
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'tuimentai-materials-' + new Date().toISOString().slice(0, 10) + '.json'; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000); toast('已导出 JSON');
      });
      $('#tmtMatImport').addEventListener('change', (ev) => {
        const f = ev.target.files && ev.target.files[0]; if (!f) return;
        const fr = new FileReader();
        fr.onload = () => {
          try {
            const arr = JSON.parse(fr.result); if (!Array.isArray(arr)) throw new Error('格式不是数组');
            const cur = matLoad(); const have = new Set(cur.map((x) => x.text));
            let n = 0;
            arr.forEach((x) => { if (x && x.text && !have.has(String(x.text))) { cur.unshift({ id: 'm' + Date.now() + Math.random().toString(36).slice(2, 6), type: MAT_TYPES.includes(x.type) ? x.type : '灵感', text: String(x.text), tags: Array.isArray(x.tags) ? x.tags : [], at: x.at || Date.now() }); have.add(String(x.text)); n++; } });
            matSave(cur); renderMaterials(); toast('导入 ' + n + ' 条');
          } catch (e) { toast('导入失败：不是推文台导出的 JSON'); }
          ev.target.value = '';
        };
        fr.readAsText(f);
      });
      box.dataset.ready = '1';
    }
    renderMaterials();
  }
  function insertToBody(text) {
    const ta = $('#tmtBodyInput'); if (!ta) { copyText(text); toast('已复制（正文框未找到）'); return; }
    const v = ta.value || ''; ta.value = v + (v && !/\n$/.test(v) ? '\n\n' : '') + text;
    ta.dispatchEvent(new Event('input', { bubbles: true })); toast('已插入正文末尾');
  }
  function renderMaterials() {
    const box = $('#tmtMatList'); if (!box) return;
    const q = (($('#tmtMatSearch') && $('#tmtMatSearch').value) || '').trim().toLowerCase();
    const all = matLoad();
    const list = all.filter((x) => (!tmtMatFilter || x.type === tmtMatFilter) && (!q || (x.text + ' ' + (x.tags || []).join(' ')).toLowerCase().includes(q)));
    $('#tmtMatCount').textContent = '共 ' + all.length + ' 条' + (list.length !== all.length ? ' · 筛选出 ' + list.length + ' 条' : '');
    if (!list.length) { box.innerHTML = '<div class="tmt-empty">' + (all.length ? '没有匹配的素材，换个关键词或类型。' : '素材库还是空的。把平时看到的金句、案例、数据、读者原话记在这里，写稿时一键插入。') + '</div>'; return; }
    box.innerHTML = list.map((x) => {
      const d = new Date(x.at || Date.now()); const ds = (d.getMonth() + 1) + '/' + d.getDate();
      return '<div class="tmt-mat-card"><div class="tmt-mat-head"><span class="tmt-mat-type ' + (MAT_TAG_CLASS[x.type] || 'idea') + '">' + esc(x.type) + '</span><span class="tmt-mat-tags">' + (x.tags || []).map((t) => '<i>#' + esc(t) + '</i>').join('') + '</span><span class="tmt-mat-date">' + ds + '</span></div><div class="tmt-mat-text">' + esc(x.text).replace(/\n/g, '<br>') + '</div><div class="tmt-mat-ops"><button class="tmt-btn small" data-matop="insert" data-id="' + x.id + '">插入正文</button><button class="tmt-btn small" data-matop="copy" data-id="' + x.id + '">复制</button><button class="tmt-btn small ghost" data-matop="del" data-id="' + x.id + '">删除</button></div></div>';
    }).join('');
  }

  /* ============================ 写作库（本地方法库） ============================ */
  function renderLibrary() {
    const box = $('#tmtLibrary'); if (!box) return;
    const lib = window.WritingLib;
    if (!lib || !lib.sections) { box.innerHTML = '<div class="tmt-empty">写作库数据没有加载：请确认 library.js 和插件一起加载。</div>'; return; }
    if (box.dataset.built === '1') return;
    box.dataset.built = '1';
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem('tuimentai.libcheck.v1') || '{}'); } catch (e) {}
    const key = (si, bi, ii) => 's' + si + 'b' + bi + 'i' + ii;
    let html = '';
    lib.sections.forEach((sec, si) => {
      html += '<details class="tmt-lib-sec"' + (si === 0 ? ' open' : '') + '><summary>' + esc(sec.title) + ' <em>' + esc(sec.sub || '') + '</em></summary><div class="tmt-lib-body">';
      (sec.blocks || []).forEach((b, bi) => {
        html += '<div class="tmt-lib-block">';
        if (b.h) html += '<h4>' + esc(b.h) + '</h4>';
        if (b.p) html += '<p>' + esc(b.p) + '</p>';
        if (b.list) html += '<ul>' + b.list.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>';
        if (b.check) html += '<ul class="tmt-lib-check">' + b.check.map((x, ii) => { const k = key(si, bi, ii); return '<li><label><input type="checkbox" data-lk="' + k + '"' + (saved[k] ? ' checked' : '') + '/><span>' + esc(x) + '</span></label></li>'; }).join('') + '</ul>';
        if (b.table) html += '<table><thead><tr>' + b.table.cols.map((h) => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + b.table.rows.map((r) => '<tr>' + r.map((x) => '<td>' + esc(x) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
        html += '</div>';
      });
      html += '</div></details>';
    });
    box.innerHTML = html;
    box.addEventListener('change', (ev) => {
      const cb = ev.target && ev.target.closest ? ev.target.closest('input[data-lk]') : null; if (!cb) return;
      try { saved[cb.dataset.lk] = cb.checked; localStorage.setItem('tuimentai.libcheck.v1', JSON.stringify(saved)); } catch (e) {}
    });
  }

  /* ============================ 从公众号编辑器抓取 ============================ */
  function grabEditor() {
    let title = '';
    try {
      const sels = ['#title', 'textarea[name="title"]', '.title_input', '.js_title', 'input[name="title"]', '.ww_editor_title textarea', '.ww_editor_title input', '[data-testid="title"]', '[contenteditable="true"][data-placeholder*="标题"]'];
      for (const sel of sels) {
        const el = document.querySelector(sel);
        if (!el) continue;
        const v = (typeof el.value === 'string' && el.value) || el.textContent || '';
        if (v && v.trim()) { title = v.trim(); break; }
      }
    } catch (e) {}
    const readDoc = (doc) => {
      try {
        if (!doc) return '';
        const el = doc.querySelector('#js_content') || doc.querySelector('.ProseMirror') || doc.querySelector('#ueditor_0') || doc.querySelector('.rich_media_content') || doc.querySelector('iframe#ueditor_0') && null || doc.querySelector('[contenteditable="true"]');
        if (!el) return '';
        const html = el.innerHTML || '';
        if (!html.trim()) return '';
        const tmp = doc.createElement('div');
        tmp.innerHTML = html.replace(/<\/(p|section|div|h[1-6]|li|blockquote)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n');
        return (tmp.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
      } catch (e) { return ''; }
    };
    let body = readDoc(document);
    if (!body) {
      const frames = Array.from(document.querySelectorAll('iframe')).filter((f) => /ueditor|editor|js_editor/i.test((f.id || '') + ' ' + (f.name || '') + ' ' + (f.src || '')) || true);
      for (const fr of frames) {
        try { body = readDoc(fr.contentDocument); } catch (e) {}
        if (body) break;
      }
    }
    if (!title && !body) { toast('没抓取到内容：请确认当前在公众号「图文编辑」页面（有标题输入框和正文编辑器）'); return; }
    if (title) setTitle(title);
    if (body) setBody(body);
    state.aiReview = null;
    runReview();
    toast('已抓取' + (title ? '标题 ' : '') + (body ? '正文约 ' + E.cjkLen(E.stripMd(state.body)) + ' 字' : ''));
  }

  /* ============================ 排版 ============================ */
  function renderLayoutPreview() {
    const box = $('#tmtPreview'); if (!box) return;
    box.innerHTML = E.renderArticle(state.body, state.theme);
  }
  const renderLayoutPreviewDebounced = debounce(renderLayoutPreview, 250);

  function doSmartFormat() {
    if (!state.body.trim()) return toast('正文是空的，先在「文章体检」里贴入正文');
    const before = state.body;
    const after = E.smartFormat(state.body);
    if (after === before) return toast('已经是排好的结构了，不需要再改');
    state.smartUndo = before;
    $('#tmtSmartUndo').hidden = false;
    setBody(after);
    toast('已自动识别小标题、拆分长段；不满意可点「撤销」');
  }

  /* ============================ 设置 ============================ */
  function fillSettings() {
    $('#tmtAiPreset').value = state.ai.preset || 'ark';
    $('#tmtAiBaseUrl').value = state.ai.baseUrl || '';
    $('#tmtAiModel').value = state.ai.model || '';
    $('#tmtAiKey').value = state.ai.apiKey || '';
    $('#tmtAiHint').textContent = state.ai.apiKey ? '已配置：AI 功能可用' : '未配置：本地功能全部可用';
  }
  function updateFootState() {
    const el = $('#tmtFootState'); if (!el) return;
    el.textContent = state.ai.apiKey ? 'AI 已配置 · 本地规则兜底' : '本地规则运行中（未配 AI）';
  }
  function saveAiSettings() {
    state.ai = {
      preset: $('#tmtAiPreset').value || 'custom',
      baseUrl: $('#tmtAiBaseUrl').value.trim(),
      model: $('#tmtAiModel').value.trim(),
      apiKey: $('#tmtAiKey').value.trim(),
    };
    saveState();
    updateFootState();
    $('#tmtAiHint').textContent = state.ai.apiKey ? '已保存：AI 功能可用' : '已保存：未填 Key，继续用本地功能';
    toast('AI 设置已保存');
  }
  async function testAi() {
    saveAiSettings();
    if (!state.ai.apiKey) return toast('先填 API Key');
    const btn = $('#tmtTestAi'); const old = btn.textContent;
    btn.disabled = true; btn.textContent = '测试中…';
    $('#tmtAiHint').textContent = '正在测试连接…';
    try {
      const r = await aiRequest({ messages: [{ role: 'user', content: '只回复两个字：可用' }], temperature: 0, maxTokens: 20 });
      if (r.ok) { $('#tmtAiHint').textContent = '连接正常：' + String(r.content || '').trim().slice(0, 20); toast('大模型连接正常'); }
      else { $('#tmtAiHint').textContent = '连接失败：' + (r.message || ''); toast(r.message || '连接失败'); }
    } finally { btn.disabled = false; btn.textContent = old; }
  }

  /* ============================ Tab / 抽屉 ============================ */
  function switchTab(name) {
    state.tab = name;
    $$('#tmtTabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
    $$('.tmt-panel').forEach((p) => p.classList.toggle('on', p.dataset.panel === name));
    if (name === 'data') {
      if (!state.mp.loaded && !state.mp.loading) loadMp();
      else if (state.mp.loaded) renderData();
    }
    if (name === 'review') runReview();
    if (name === 'title') { updateTitleScore(); if (state.titleCands) renderTitleCandidates(); }
    if (name === 'ending') { updateEndingPanel(); if (state.endingCands) renderEndingCandidates(); }
    if (name === 'layout') renderLayoutPreview();
    if (name === 'library') renderLibrary();
    if (name === 'topic') initTopicTab();
    if (name === 'materials') initMaterialsTab();
    if (name === 'settings') fillSettings();
  }
  function openDrawer() {
    $('#tmtDrawer').hidden = false;
    $('#tmtFab').style.display = 'none';
    switchTab(state.tab || 'data');
  }
  function closeDrawer() {
    $('#tmtDrawer').hidden = true;
    $('#tmtFab').style.display = '';
  }

  /* ============================ 事件绑定 ============================ */
  function bindAll() {
    $('#tmtFab').addEventListener('click', openDrawer);
    $('#tmtClose').addEventListener('click', closeDrawer);
    $('#tmtTabs').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-tab]');
      if (b) switchTab(b.dataset.tab);
    });

    // 数据台
    $('#tmtLoadMp').addEventListener('click', loadMp);
    $('#tmtCopyTable').addEventListener('click', copyTable);
    $('#tmtTable thead').addEventListener('click', (e) => {
      const th = e.target.closest('th.s');
      if (!th) return;
      const k = th.dataset.sort;
      if (state.mp.sortKey === k) state.mp.sortAsc = !state.mp.sortAsc;
      else { state.mp.sortKey = k; state.mp.sortAsc = (k === 'createTime') ? false : true; }
      renderTable();
    });

    // 体检
    $('#tmtTitleInput').addEventListener('input', () => {
      state.title = $('#tmtTitleInput').value;
      $('#tmtTitleLabInput').value = state.title;
      saveState(); updateTitleScore(); updateEndingPanel();
    });
    $('#tmtBodyInput').addEventListener('input', () => {
      state.body = $('#tmtBodyInput').value;
      state.aiReview = null;
      saveState(); updateBodyCount();
      if (state.tab === 'review') runReviewDebounced();
      if (state.tab === 'layout') renderLayoutPreviewDebounced();
      if (state.tab === 'title') updateTitleScore();
      if (state.tab === 'ending') updateEndingPanel();
    });
    $('#tmtRunReview').addEventListener('click', () => { state.aiReview = null; runReview(); toast('已重新体检'); });
    $('#tmtProfile').addEventListener('change', () => {
      state.profile = $('#tmtProfile').value || 'essay';
      state.discipline = [];
      saveState();
      if (state.review) renderReview(state.review);
      toast('已切换为「' + (E.PROFILES.find((x) => x.id === state.profile) || E.PROFILES[0]).label + '」');
    });
    $('#tmtAiReview').addEventListener('click', () => { runReview(); doAiReview(); });
    $('#tmtGrabEditor').addEventListener('click', grabEditor);

    // 标题
    $('#tmtTitleLabInput').addEventListener('input', () => {
      state.title = $('#tmtTitleLabInput').value;
      $('#tmtTitleInput').value = state.title;
      saveState(); updateTitleScore(); updateEndingPanel();
    });
    $('#tmtGenTitles').addEventListener('click', doGenTitles);
    $('#tmtTitleCands').addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const items = state.titleCands || []; const it = items[Number(b.dataset.i)];
      if (!it) return;
      if (b.dataset.act === 'use') { setTitle(it.title); toast('已用这个标题'); }
      else { await copyText(it.title); toast('标题已复制'); }
    });

    // 结尾
    $('#tmtGenEndings').addEventListener('click', doGenEndings);
    $('#tmtEndingCands').addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const items = state.endingCands || []; const it = items[Number(b.dataset.i)];
      if (!it) return;
      const act = b.dataset.act;
      if (act === 'append') { setBody((state.body.trim() + '\n\n' + it.text).trim()); toast('已追加到正文末尾'); }
      else if (act === 'replace') { replaceEndingWith(it.text); toast('已替换结尾'); }
      else { await copyText(it.text); toast('结尾已复制'); }
    });

    // 排版
    $('#tmtTheme').addEventListener('change', () => { state.theme = $('#tmtTheme').value || 'paper'; saveState(); renderLayoutPreview(); });
    $('#tmtSmartFmt').addEventListener('click', doSmartFormat);
    $('#tmtSmartUndo').addEventListener('click', () => {
      if (state.smartUndo == null) return;
      const before = state.smartUndo; state.smartUndo = null;
      $('#tmtSmartUndo').hidden = true;
      setBody(before);
      toast('已撤销智能排版');
    });
    $('#tmtCopyRich').addEventListener('click', copyRich);

    // 设置
    $('#tmtAiPreset').addEventListener('change', () => {
      const p = AI_PRESETS[$('#tmtAiPreset').value];
      if (!p) return;
      if ($('#tmtAiPreset').value !== 'custom') { $('#tmtAiBaseUrl').value = p.baseUrl; $('#tmtAiModel').value = p.model; }
    });
    $('#tmtSaveAi').addEventListener('click', saveAiSettings);
    $('#tmtTestAi').addEventListener('click', testAi);
  }

  /* ============================ 启动 ============================ */
  async function init() {
    mount();
    bindAll();
    try {
      const o = await storageGet(['tmt_state']);
      const s = o && o.tmt_state;
      if (s && typeof s === 'object') {
        if (typeof s.title === 'string') state.title = s.title;
        if (typeof s.body === 'string') state.body = s.body;
        if (typeof s.theme === 'string' && E.THEMES[s.theme]) state.theme = s.theme;
        if (typeof s.profile === 'string' && E.PROFILES.some((p) => p.id === s.profile)) state.profile = s.profile;
        if (Array.isArray(s.discipline)) state.discipline = s.discipline;
        if (s.ai && typeof s.ai === 'object') state.ai = Object.assign({}, state.ai, s.ai);
      }
    } catch (e) {}
    syncInputs();
    updateFootState();
    fillSettings();
  }
  init();
})();