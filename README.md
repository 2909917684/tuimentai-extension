# 推文台 · 公众号写作助手（浏览器插件版）

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

在微信公众号后台写作时就地提供：客观扣分体检、逐段评价、标题/结尾建议、校对与摘要候选、六种排版与摘录复制、发表记录数据台、选题日历与写作库。**本地优先**，可选接入你自己的大模型（OpenAI 兼容接口），不经过任何中转服务器。

本项目完全开源，采用 [MIT 许可证](LICENSE)，可自由使用、修改、分发与商用。

## 功能一览

| 模块 | 说明 | 是否需要 API Key |
| --- | --- | --- |
| 数据台 | 复用当前公众号后台登录态，只读获取「发表记录」，按发布日汇总阅读/点赞/分享/评论，支持导出 | 否 |
| 文章体检 | 标题、开头、结构、具体信息密度、语言干净、结尾、排版与合规七项 100 分起扣，每条扣分附实测值与证据；分数完全由固定规则计算，不调用 AI | 否 |
| 标题 | 六项固定规则打分 + 标题候选生成 | 打分否 / 生成是 |
| 结尾 | 四项固定规则打分 + 四种风格结尾生成 | 打分否 / 生成是 |
| 排版 | 六种排版风格、智能排版、摘要候选、一键复制带内联样式的富文本，直接粘贴到公众号编辑器 | 否 |
| 选题 | 热点日历（节日、电商节点、情绪/职场节点、24 节气）+ 截图选题 | 日历否 / 截图是 |
| 素材 / 写作库 | 本地写作方法库与勾选状态，纯本地无网络请求 | 否 |
| 设置 | 配置自己的大模型接口（Base URL / Model / API Key），支持连接测试 | — |

内置预设：火山方舟（豆包）、DeepSeek、通义千问、Kimi、硅基流动、OpenAI，也可填任意 OpenAI 兼容接口。

## 安装

1. 下载本仓库代码（或 Releases 中的打包 zip），解压到本地目录。
2. 打开 Chrome / Edge 浏览器，进入 `chrome://extensions/`。
3. 打开右上角「开发者模式」。
4. 点击「加载已解压的扩展程序」，选择解压后的目录（包含 `manifest.json` 的那一层）。
5. 打开 [公众号后台](https://mp.weixin.qq.com/) 并登录，点击页面右下角「推文台」悬浮按钮即可使用。

> 要求 Chrome 111 及以上（Manifest V3）。工具栏图标仅为状态提示与快捷入口，主界面在公众号后台页面内。

## 隐私与权限说明

- **本地优先**：体检打分、逐段评价、标题/结尾规则评分、排版、摘要、写作库、选题日历均为纯前端计算，不发任何网络请求。
- **数据台**：`page-bridge.js` 运行在公众号后台页面主世界，复用你**已登录的会话**（同源 fetch + 当前 cookie + 地址栏 token）只读调用后台「发表记录」接口，与后台页面自身请求完全一致，不修改任何数据。
- **API Key**：仅保存在浏览器 `chrome.storage` 本地，不上传、不写入代码仓库、不经过第三方中转；开启 AI 功能时请求从你的浏览器直接发往你填写的接口地址。
- **权限清单**：`storage`（本地保存设置与草稿）、`clipboardWrite`（复制排版/摘录）、`host_permissions: mp.weixin.qq.com/*`（注入后台页面）、`optional_host_permissions: https://*/*`（仅在启用自定义 AI 接口时按需申请）。
- 本插件与微信官方无关，涉及平台规则请以公众号后台最新页面为准。

## 目录结构

```text
.
├── manifest.json      # MV3 清单
├── background.js      # Service Worker：转发 OpenAI 兼容大模型请求，规避页面跨域
├── page-bridge.js     # MAIN world 页面桥：只读读取发表记录
├── content.js         # 内容脚本：悬浮按钮、抽屉面板与全部交互
├── engine.js          # 纯前端引擎：排版渲染、评分规则、标题/结尾/摘要算法
├── library.js         # 本地写作方法库数据
├── topic.js           # 选题热点日历与截图提示词
├── panel.css          # 面板样式（注入 Shadow DOM，不影响后台页面）
├── popup.html/js      # 工具栏弹窗
├── icons/             # 16/32/48/128 图标
├── LICENSE            # MIT 许可证
└── README.md
```

## 仓库镜像（Gitee 为主，GitHub 为镜像）

本仓库可配置为 **Gitee 主仓库 → GitHub 自动镜像**。`.github/workflows/mirror.yml` 每 6 小时从 Gitee 拉取并强制同步到 GitHub 的 `main` 分支，也支持在 Actions 页面手动触发。

在 GitHub 仓库 **Settings → Secrets and variables → Actions** 中配置：

- Variables：`GITEE_REPO` = `你的Gitee用户名/tuimentai-extension`（必填）
- Secrets：`GITEE_TOKEN` = Gitee 私人访问令牌（仅当 Gitee 主仓库为私有时需要）

> GitHub 不提供原生的「拉取镜像」设置，因此用 GitHub Actions 定时同步实现等效镜像端；所有正式改动请在 Gitee 主仓库提交，避免双向冲突。

## 本地开发

无需构建工具与第三方依赖，直接修改源码后在 `chrome://extensions/` 点击「重新加载」即可生效。

打包发布用：

```bash
zip -r tuimentai-extension-v1.4.0.zip manifest.json background.js page-bridge.js \
  content.js engine.js library.js topic.js panel.css popup.html popup.js icons
```

## 贡献

欢迎 Issue 与 Pull Request：提交前请确认不包含真实 API Key、账号数据或个人隐私信息；规则改动建议附上可复现的实测样例。

## 许可证

[MIT](LICENSE) © 2026 推文台 contributors
