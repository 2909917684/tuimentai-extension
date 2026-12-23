// 推文台插件 · 后台 Service Worker
// 只做一件事：替内容脚本向大模型接口（OpenAI 兼容）发请求，避免页面跨域限制。
async function aiChat(body) {
  const ai = (body && body.ai) || {};
  const baseUrl = String(ai.baseUrl || '').trim();
  const apiKey = String(ai.apiKey || '').trim();
  const model = String(ai.model || '').trim();
  if (!apiKey) return { ok: false, code: 'no_key', message: '还没有配置大模型 API Key（推文台 → 设置）' };
  if (!baseUrl || !model) return { ok: false, code: 'bad_config', message: 'AI 配置不完整：需要接口地址和模型名' };
  let url = baseUrl.replace(/\/+$/, '');
  if (!/\/chat\/completions$/.test(url)) url += '/chat/completions';
  const payload = {
    model,
    messages: Array.isArray(body.messages) ? body.messages.slice(0, 20) : [],
    temperature: typeof body.temperature === 'number' ? body.temperature : 0.7,
    stream: false,
  };
  if (body.maxTokens) payload.max_tokens = body.maxTokens;
  let resp;
  try {
    resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(120000),
    });
  } catch (e) {
    const msg = e && e.name === 'TimeoutError' ? '超时（120 秒）' : String((e && e.message) || e);
    return { ok: false, code: 'network', message: '请求大模型失败：' + msg + '（自定义接口地址需要把域名加到 manifest.json 的 host_permissions，再在扩展页点「重新加载」）' };
  }
  const text = await resp.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) {}
  if (!resp.ok) {
    const m = (data && data.error && data.error.message) || (data && data.message) || text.slice(0, 200);
    return { ok: false, code: 'http_' + resp.status, message: '大模型接口返回 ' + resp.status + '：' + m };
  }
  const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (typeof content !== 'string') return { ok: false, code: 'shape', message: '大模型返回格式不符合预期（需要 OpenAI 兼容的 /chat/completions 接口）' };
  return { ok: true, content };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'ai-chat') return false;
  aiChat(msg.payload || {})
    .then((r) => sendResponse(r))
    .catch((e) => sendResponse({ ok: false, code: 'error', message: String((e && e.message) || e) }));
  return true; // 异步响应
});