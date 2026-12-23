// 推文台插件 · 工具栏弹窗
const MP = 'https://mp.weixin.qq.com/';
const $ = (s) => document.querySelector(s);

function isMp(url) { return /^https:\/\/mp\.weixin\.qq\.com\//.test(url || ''); }

chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
  const tab = tabs && tabs[0];
  const box = $('#state');
  if (tab && isMp(tab.url)) {
    box.classList.add('on');
    box.innerHTML = '<b>已在这个公众号后台页面</b><br/>点页面右下角的「推文台」悬浮按钮即可打开面板。';
  } else {
    box.innerHTML = '<b>当前不在公众号后台</b><br/>先点下面按钮打开 mp.weixin.qq.com 并登录，再回到页面右下角用「推文台」。';
  }
});

$('#btnOpenMp').addEventListener('click', () => {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs && tabs[0];
    if (tab && isMp(tab.url)) { chrome.tabs.reload(tab.id); window.close(); return; }
    chrome.tabs.create({ url: MP });
    window.close();
  });
});

$('#btnOpenPub').addEventListener('click', () => {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs && tabs[0];
    if (!tab || !isMp(tab.url)) { $('#state').innerHTML = '<b>当前不在公众号后台</b><br/>请先用上面的按钮打开后台并登录。'; return; }
    const m = /[?&]token=(\d+)/.exec(tab.url || '');
    if (!m) { $('#state').innerHTML = '<b>这个后台页面里没带 token</b><br/>请在后台首页左侧点一下「发表记录」，再用「推文台」读取即可。'; return; }
    chrome.tabs.update(tab.id, { url: 'https://mp.weixin.qq.com/cgi-bin/appmsgpublish?sub=list&begin=0&count=10&token=' + m[1] + '&lang=zh_CN' });
    window.close();
  });
});