// 推文台插件 · 页面桥（运行在公众号后台页面的 MAIN world）
// 作用：复用你当前已登录的公众号后台会话，读取「发表记录」数据，再通过 window.postMessage 交给内容脚本。
// 说明：和后台页面自己发出的请求完全一样（同源 fetch + 你当前的登录 cookie + 地址栏里的 token），只读，不修改任何东西。
(() => {
  if (window.__TMT_BRIDGE__) return;
  window.__TMT_BRIDGE__ = true;

  const SRC_IN = 'tuimentai-ext';
  const SRC_OUT = 'tuimentai-bridge';

  /* ---------------- 解析工具 ---------------- */
  const D = (s) => String(s == null ? '' : s)
    .replace(/&quot;/g, '"').replace(/&#34;/g, '"')
    .replace(/&#39;/g, "'").replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
  const unesc = (s) => String(s == null ? '' : s).replace(/\\\//g, '/');

  // 把 publish_list 一项项展开成文章数组：
  // 兼容 ① runtime cgiData（item.appmsg_info 直接是数组） ② HTML 里的 publish_page（publish_info 是 &quot; 转义的 JSON 字符串）
  function flatten(page) {
    const out = [];
    const list = (page && page.publish_list) || [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      let info = item.publish_info;
      if (typeof info === 'string') {
        try { info = JSON.parse(D(info)); } catch (e) { try { info = JSON.parse(info); } catch (e2) { info = null; } }
      }
      let sent = (info && info.sent_info) || item.sent_info || {};
      if (typeof sent === 'string') { try { sent = JSON.parse(sent); } catch (e) { sent = {}; } }
      const sendTime = Number(sent && sent.time) || null;
      const srcs = [];
      if (info && Array.isArray(info.appmsg_info)) srcs.push.apply(srcs, info.appmsg_info);
      if (Array.isArray(item.appmsg_info)) srcs.push.apply(srcs, item.appmsg_info);
      if (info && Array.isArray(info.appmsgex)) srcs.push.apply(srcs, info.appmsgex);
      if (Array.isArray(item.appmsgex)) srcs.push.apply(srcs, item.appmsgex);
      for (const a of srcs) {
        if (!a || typeof a !== 'object') continue;
        out.push(Object.assign({}, a, {
          title: a.title ? D(a.title) : '',
          digest: a.digest ? D(a.digest) : '',
          content_url: unesc(a.content_url || a.link || ''),
          cover: unesc(a.cover || ''),
          create_time: a.create_time || sendTime,
        }));
      }
    }
    return out;
  }

  // 从 HTML 文本里截出 `marker = { ... }` 的平衡大括号 JSON（字符串内的括号不算）
  function extractObj(text, marker) {
    const i = text.indexOf(marker);
    if (i < 0) return null;
    const start = text.indexOf('{', i + marker.length - 1);
    if (start < 0) return null;
    let depth = 0, inStr = false, esc = false;
    for (let k = start; k < text.length; k++) {
      const ch = text[k];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
      } else if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          try { return JSON.parse(text.slice(start, k + 1)); } catch (e) { return { __err: e.message }; }
        }
      }
    }
    return null;
  }

  /* ---------------- 登录态 / token ---------------- */
  function getToken() {
    try { const m = /[?&]token=(\d+)/.exec(location.href); if (m) return m[1]; } catch (e) {}
    try {
      const w = window.wx;
      const t = (w && w.data && (w.data.t || w.data.token)) ||
        (w && w.commonData && w.commonData.data && (w.commonData.data.t || w.commonData.data.token)) ||
        (w && w.cgiData && (w.cgiData.token || w.cgiData.t));
      if (t) return String(t);
    } catch (e) {}
    // 从页面 cookie 里也兜一下（有些后台页只在 cookie 里带 token 线索，没有就返回 null）
    return null;
  }
  // 账号语言：大陆订阅号/服务号多为 zh_CN，海外号可能是 en / zh_TW / zh_HK，跟随页面自身语言，避免接口返回登录页
  function getLang() {
    try {
      const m = /[?&]lang=([A-Za-z_]+)/.exec(location.href); if (m) return m[1];
      const w = window.wx;
      const l = (w && w.commonData && w.commonData.lang) || (w && w.data && w.data.lang) || (w && w.cgiData && w.cgiData.lang);
      if (l && /^[A-Za-z_]+$/.test(String(l))) return String(l);
      const h = (document.documentElement && document.documentElement.lang || '').replace('-', '_');
      if (/^(en|zh|ja|ko)/i.test(h)) return h;
      if (document.cookie && /(?:^|;\s*)lang=([A-Za-z_]+)/.test(document.cookie)) return RegExp.$1;
    } catch (e) {}
    return 'zh_CN';
  }
  function onPublishPage() {
    try { return /appmsgpublish/.test(location.pathname); } catch (e) { return false; }
  }
  function pageCgiData() {
    try {
      const d = window.wx && window.wx.cgiData;
      if (d && Array.isArray(d.publish_list)) return d;
    } catch (e) {}
    return null;
  }

  /* ---------------- 读取发表记录 ---------------- */
  async function fetchArticles(limit) {
    limit = Math.max(5, Math.min(200, Number(limit) || 50));
    const token = getToken();
    if (!token) {
      return { ok: false, code: 'not_logged_in', message: '没检测到公众号登录状态：请先在 mp.weixin.qq.com 登录公众号后台（或刷新一下后台页面），再点「读取发表记录」。' };
    }
    const maxPages = Math.max(1, Math.min(12, Math.ceil(limit / 10) + 1));
    const count = 20;
    const all = [];
    let total = -1, begin = 0, pages = 0, mode = '';
    for (let i = 0; i < maxPages; i++) {
      let page = null;
      // 第一页如果当前就在「发表记录」页且页面已经渲染好数据，直接用页面里的（不发请求、最快）
      const d = onPublishPage() ? pageCgiData() : null;
      if (d && i === 0 && d.publish_list.length) {
        page = { publish_list: d.publish_list, total_count: d.total_count || d.publish_count || 0 };
        total = Number(page.total_count) || -1;
        mode = 'page';
      }
      if (!page) {
        const u = '/cgi-bin/appmsgpublish?sub=list&begin=' + begin + '&count=' + count + '&token=' + token + '&lang=' + encodeURIComponent(getLang());
        let r, text;
        try { r = await fetch(u, { credentials: 'include' }); text = await r.text(); }
        catch (e) { return { ok: false, step: 'fetch', message: '请求公众号后台失败：' + (e && e.message || e) + '（可试试刷新页面后重试）' }; }
        // 老形态：直接返回 JSON
        if (/^\s*\{/.test(text) && text.indexOf('publish_list') >= 0) {
          try {
            const j = JSON.parse(text);
            page = typeof j.publish_page === 'string' ? JSON.parse(j.publish_page) : j.publish_page;
            if (page) { total = Number(j.total_count || page.total_count || 0); mode = 'json'; }
          } catch (e) { page = null; }
        }
        // 现在的形态：服务端渲染 HTML，数据在 <script> 的 publish_page = {...} 里
        if (!page) {
          let obj = extractObj(text, 'publish_page_noencode = ');
          if (obj && !obj.__err) mode = 'html-noencode';
          else { obj = extractObj(text, 'publish_page = '); if (obj && !obj.__err) mode = 'html'; }
          if (obj && obj.__err) return { ok: false, step: 'parse', message: '解析发表记录失败（' + obj.__err + '）' };
          if (!obj) {
            if (/loginpage|请先登录|扫码登录|安全验证|sign\s*in|log\s*in|verif|passport|session expired/i.test(text)) {
              return { ok: false, code: 'not_logged_in', step: 'login', message: '公众号后台登录已失效或需要安全验证：请刷新公众号后台页面重新登录后再试。' };
            }
            return { ok: false, step: 'shape', message: '没从后台返回的内容里找到发表记录（微信可能改版了）。可以先手动打开一次「发表记录」页面，再回来点「读取发表记录」。' };
          }
          page = obj;
          if (total < 0) total = Number(page.total_count || 0);
        }
      }
      const list = (page && page.publish_list) || [];
      if (!list.length) break;
      const got = flatten(page);
      for (const a of got) all.push(a);
      pages++;
      begin += list.length;
      if (all.length >= limit) break;
      if (total > 0 && begin >= total) break;
    }
    return { ok: true, total, pages, mode, list: all };
  }

  /* ---------------- 消息通道 ---------------- */
  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    const d = ev.data;
    if (!d || d.source !== SRC_IN) return;
    const reply = (obj) => window.postMessage(Object.assign({ source: SRC_OUT, id: d.id }, obj), location.origin);
    if (d.type === 'mp-ping') {
      reply({ ok: true, token: !!getToken(), onPublishPage: onPublishPage(), hasCgiData: !!pageCgiData() });
    } else if (d.type === 'mp-articles') {
      Promise.resolve()
        .then(() => fetchArticles(d.limit))
        .then((res) => reply(res))
        .catch((e) => reply({ ok: false, message: String(e && e.message || e) }));
    }
  });
})();