/* 推文台 · 引擎：Markdown-lite 排版渲染、排版体检、标题/结尾评分与生成、全文评分与分段诊断（纯前端，无依赖） */
window.Engine = (function () {
  'use strict';

  const SANS = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif';
  const SERIF = '"Noto Serif SC", "Songti SC", "STSong", "SimSun", Georgia, serif';

  /* ============================ 基础文本工具 ============================ */
  function cjkLen(s) {
    s = String(s || ''); let n = 0;
    for (const ch of s) {
      if (/\s/.test(ch)) continue;
      n += /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/.test(ch) ? 1 : 0.5;
    }
    return Math.round(n * 10) / 10;
  }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function escAttr(s) { return esc(s).replace(/"/g, '&quot;'); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, Math.round(v))); }
  function uniq(arr) { return [...new Set(arr)]; }

  function stripMd(src) {
    return String(src || '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/^#{1,3}\s+/gm, '')
      .replace(/^>\s?/gm, '')
      .replace(/^\s*[-*•]\s+/gm, '')
      .replace(/^\s*\d+[.、)]\s*/gm, '')
      .replace(/^(-{3,}|\*{3,}|_{3,})$/gm, '')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/==([^=]+)==/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1$2')
      .trim();
  }

  function splitSentences(text) {
    const out = [];
    const re = /[^。！？!?；;\n]+(?:[。！？!?；;]+[”"」』）)]*)?/g;
    let m;
    while ((m = re.exec(String(text || '')))) { const s = m[0].trim(); if (s) out.push(s); }
    return out;
  }

  function countNumberTokens(text) {
    const t = String(text || '');
    const arabic = t.match(/\d+(?:\.\d+)?/g) || [];
    const cn = t.match(/[一二两三四五六七八九十百千万半]+(?:个月|月|年|天|周|小时|分钟|次|篇|步|条|块|元|岁|倍)/g) || [];
    return arabic.length + cn.length;
  }

  function collectHits(text, list) {
    const textS = String(text || '');
    const hits = [];
    for (const w of list) {
      let idx = textS.indexOf(w), c = 0;
      while (idx !== -1) { c++; idx = textS.indexOf(w, idx + w.length); }
      if (c) hits.push({ word: w, count: c });
    }
    hits.sort((a, b) => b.count - a.count);
    return hits;
  }

  const STOP_CHARS = /[的了是在和就都而及与着或把被让给向从对为以于之其此这那有没不也很更太才又再还只我你他她它们个一二三四五六七八九十]/;

  /* ============================ 词表 ============================ */
  const AI_WORDS = ['赋能', '抓手', '闭环', '底层逻辑', '生态位', '组合拳', '颗粒度', '对齐', '沉淀', '复用', '链路', '势能', '护城河', '飞轮', '范式', '结构性', '系统性', '全方位', '深层次', '多维度', '综上所述', '总而言之', '由此可见', '值得注意的是', '不难发现', '毋庸置疑', '毫无疑问', '让我们一起', '在这个快节奏的时代', '在这个信息爆炸的时代', '在当今社会', '随着时代的发展', '随着科技的发展', '时代洪流', '时代浪潮', '滚滚洪流'];
  const AI_STARTERS = ['首先', '其次', '再次', '最后，', '最后 ', '第一，', '第二，', '第三，', '其一', '其二', '此外', '另外', '与此同时', '不仅如此', '更重要的是', '总而言之', '综上所述', '由此可见', '因此', '总之', '换句话说', '从这个角度来看', '从某种意义上说', '总的来说'];
  const BIG_WORDS = ['意义', '价值', '灵魂', '本质', '真相', '答案', '自由', '成长', '蜕变', '觉醒', '格局', '维度', '力量', '美好', '幸福', '时代', '世界', '人生', '命运', '远方', '羁绊', '治愈', '共鸣', '温柔', '岁月', '时光', '洪流', '浪潮'];
  const FILLERS = ['其实', '就是', '真的', '然后', '所以', '但是', '可能', '觉得', '比较', '非常', '特别', '一个', '这个', '那个', '东西', '事情', '时候', '感觉', '好像', '似乎', '大概', '应该'];
  const AD_WORDS = ['最佳', '最好', '最低价', '顶级', '极致', '国家级', '世界级', '绝对', '100%', '全网最低', '唯一', '首个', '首选', '零风险', '包治', '根治', '神效', '万能', '永久', '史无前例', '前所未有', '最便宜'];
  /* 网络行话 / 公文套话 / 绝对化用语 / 互动词：纯本地词表计数，命中只提示 */
  const AI_EXTRA = ['方法论', '认知升级', '迭代', '复盘', '壁垒', '降维打击', '拉齐', '打通', '深度融合', '顶层设计', '业务价值', '用户心智', '增长飞轮', '价值锚点', '差异化竞争', '全链路', '端到端', '沉浸式', '联动', '破圈', '出圈', '心智', '卡位', '模型思维', '存量博弈', '增量市场', '第二曲线', '长期主义', '复利效应', '信息茧房', '情绪价值', '社交货币', '内容矩阵', '流量池', '私域池', '转化漏斗', '痛点挖掘', '场景化', '标准化流程', '精细化运营', '颗粒', '归因', '反哺', '撬动', '串联', '贯穿', '承载', '落脚点', '发力点', '着力点'];
  const CLICHE_WORDS = ['综上所述', '值得注意的是', '不难发现', '由此可见', '总而言之', '众所周知', '毋庸置疑', '换句话说', '与此同时', '在此基础上', '总的来说', '事实上', '显而易见', '不言而喻', '一言以蔽之', '究其原因', '从某种程度上说'];
  const ABSOLUTE_WORDS = ['最好', '最强', '最优', '最快', '最有效', '最低价', '第一品牌', '百分之百', '100%', '根治', '彻底解决', '保证有效', '无效退款', '国家级', '世界级', '绝对安全', '零风险', '稳赚', '包过', '秒杀全网', '史上最', '全网最低'];
  const SOFT_ABS_WORDS = ['唯一', '独一无二', '顶级', '极致', '永久', '前所未有', '史无前例'];
  const INTERACTION_WORDS = ['留言', '评论', '点个', '点赞', '在看', '转发', '分享', '关注', '回复', '自取', '告诉我', '你怎么', '同感', '扣1', '底部'];
  const TIME_WORDS = ['那天', '昨天', '前天', '凌晨', '早上', '上午', '中午', '下午', '晚上', '上周', '上个月', '去年', '前年', '当时', '有一次', '记得', '小时候', '那年', '那天晚上'];
  const PERSON_WORDS = ['朋友', '我妈', '我爸', '妈妈', '爸爸', '同事', '老板', '领导', '客户', '老师', '学生', '孩子', '女儿', '儿子', '老婆', '老公', '医生', '护士', '外卖', '地铁', '咖啡', '会议室', '医院', '工位', '键盘', '手机', '房租', '工资', '体检', '泡面', '便利店'];
  const EXAMPLE_CUES = ['比如', '例如', '举个例子', '有一次', '拿', '来说', '像是', '譬如'];
  const STOP_WORDS = new Set(['我们', '你们', '他们', '她们', '这个', '那个', '这些', '那些', '什么', '怎么', '为什么', '因为', '所以', '但是', '可是', '如果', '虽然', '然后', '就是', '不是', '可以', '没有', '自己', '一个', '起来', '出来', '过来', '过去', '下来', '现在', '已经', '还是', '或者', '只是', '不过', '其实', '真的', '非常', '特别', '觉得', '知道', '时候', '这样', '那样', '事情', '东西', '问题', '地方', '开始', '发现', '看到', '感觉', '应该', '需要', '可能', '不会', '不能', '不要', '一点', '一些', '这种', '那种', '很多', '许多', '所有', '任何', '第一', '第二', '第三', '最后', '首先', '其次', '再次', '另外', '此外', '同时', '于是', '接着', '比如', '例如', '甚至', '而且', '并且', '以及', '以为', '认为', '这里', '那里', '哪里', '以后', '以前', '之后', '之前', '当时', '今天', '明天', '昨天', '今年', '去年', '明年', '一天', '每天', '有点', '有些', '一直', '一定', '一起', '一样', '一次', '多少', '几个', '怎么样', '是不是', '有没有', '能不能', '要不要', '为了', '关于', '对于', '根据', '通过', '按照', '由于', '除了', '只要', '只有', '无论', '不管', '即使', '哪怕', '尽管', '直到', '等到', '自从', '作为', '成为', '变成', '显得', '使得', '让我', '让人', '终于', '果然', '竟然', '居然', '当然', '确实', '的确', '原来', '本来', '原本', '大概', '也许', '或许', '恐怕', '难免', '未必', '何况', '况且', '尤其', '特别是', '尤其是', '反正', '总之', '总而言之', '综上', '总的来说', '换句话说', '简单说', '也就是说', '譬如', '诸如', '好比', '如同', '犹如', '仿佛', '好像', '似乎', '类似', '举例', '来说', '几乎', '立刻', '马上', '突然', '忽然', '渐渐', '慢慢', '常常', '经常', '往往', '通常', '一般', '始终', '永远', '从来', '曾经', '刚刚', '刚才', '快要', '就要', '正在', '仍然', '依然', '不仅', '不但', '其实', '于是', '接着', '比如', '例如', '的话', '那种', '这种', '件事', '件事', '一点', '一下', '一些', '一起']);

  function topKeywords(text, n = 6) {
    const clean = String(text || '').replace(/[^\u4e00-\u9fa5]/g, ' ');
    const segs = clean.split(/\s+/).filter((s) => s.length >= 2);
    const freq = new Map();
    for (const seg of segs) {
      for (let len = 2; len <= 4; len++) {
        for (let i = 0; i + len <= seg.length; i++) {
          const w = seg.slice(i, i + len);
          if (STOP_CHARS.test(w[0]) || STOP_CHARS.test(w[len - 1])) continue;
          if (STOP_WORDS.has(w)) continue;
          freq.set(w, (freq.get(w) || 0) + 1);
        }
      }
    }
    let arr = [...freq.entries()].map(([w, c]) => ({ w, c, len: w.length, score: c * (w.length >= 3 ? 1.2 : 1) }));
    arr = arr.filter((x) => x.c >= 2 || (x.len >= 3 && x.c >= 1 && clean.length < 420));
    arr.sort((a, b) => b.score - a.score || b.len - a.len);
    const out = [];
    for (const x of arr) {
      if (out.some((o) => o.w.includes(x.w) && o.c >= x.c)) continue;
      if (out.some((o) => x.w.includes(o.w) && x.c <= o.c + 1)) continue;
      out.push(x);
      if (out.length >= n) break;
    }
    return out.map((x) => x.w);
  }

  function titleOverlap(title, text) {
    const t = String(title || '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '');
    const src = String(text || '');
    if (t.length < 2) return 0;
    let hit = 0;
    for (let i = 0; i < t.length - 1; i++) {
      const bg = t.slice(i, i + 2);
      if (/^[\u4e00-\u9fa5]{2}$/.test(bg) && !STOP_CHARS.test(bg[0]) && !STOP_CHARS.test(bg[1]) && src.includes(bg)) hit++;
    }
    return hit;
  }

  /* ============================ 主题（内联样式，粘贴进公众号不丢） ============================ */
  const THEMES = {
    minimal: {
      id: 'minimal', name: '墨白', desc: '极简黑白 · 观点长文', swatch: ['#1A1A1A', '#F5F4F1', '#FFE58A'],
      t: {
        article: `font-family:${SANS};font-size:16px;line-height:1.85;letter-spacing:0.02em;color:#2B2B2B;word-break:break-word;`,
        p: 'margin:0 0 20px 0;text-align:justify;',
        h1: 'margin:0 0 24px 0;font-size:22px;line-height:1.4;font-weight:700;color:#111111;',
        h2: 'margin:36px 0 18px 0;padding-left:12px;border-left:4px solid #111111;font-size:18px;line-height:1.5;font-weight:700;color:#111111;',
        h3: 'margin:26px 0 12px 0;font-size:16.5px;line-height:1.5;font-weight:700;color:#111111;',
        quoteWrap: 'margin:22px 0;padding:14px 18px;background:#F5F4F1;border-radius:6px;',
        quoteP: 'margin:0;font-size:15px;line-height:1.8;color:#555555;',
        ul: 'margin:0 0 20px 0;padding-left:22px;list-style-type:disc;',
        ol: 'margin:0 0 20px 0;padding-left:22px;',
        li: 'margin-bottom:10px;line-height:1.8;color:#2B2B2B;',
        strong: 'font-weight:700;color:#111111;',
        em: 'font-style:italic;',
        highlight: 'background:linear-gradient(transparent 60%, #FFE58A 60%);font-weight:500;color:#111111;',
        code: 'font-family:Menlo,Consolas,monospace;font-size:14px;background:#F2F1EE;padding:1px 5px;border-radius:4px;color:#444444;',
        img: 'display:block;width:100%;border-radius:6px;margin:0;',
        imgCaption: 'margin:8px 0 0 0;font-size:13px;color:#999999;text-align:center;',
        footnote: 'font-size:12px;color:#999999;word-break:break-all;',
      },
      hrHtml: '<section style="margin:34px 0;text-align:center;color:#B9B4AA;font-size:12px;letter-spacing:8px;">· · ·</section>',
    },
    paper: {
      id: 'paper', name: '暖纸', desc: '暖调随笔 · 有呼吸感', swatch: ['#3A3532', '#B4583C', '#F3D9C9'],
      h2Prefix: '<span style="display:inline-block;width:7px;height:7px;background:#B4583C;margin-right:10px;vertical-align:middle;"></span>',
      t: {
        article: `font-family:${SANS};font-size:16px;line-height:1.95;letter-spacing:0.04em;color:#3A3532;word-break:break-word;`,
        p: 'margin:0 0 22px 0;text-align:justify;',
        h1: `margin:0 0 24px 0;font-size:22px;font-weight:700;color:#2C2825;font-family:${SERIF};line-height:1.45;`,
        h2: `margin:40px 0 22px 0;font-size:18px;font-weight:700;color:#2C2825;font-family:${SERIF};letter-spacing:0.06em;line-height:1.5;`,
        h3: 'margin:28px 0 12px 0;font-size:16.5px;font-weight:700;color:#9E4630;line-height:1.5;',
        quoteWrap: 'margin:24px 0;padding:4px 0 4px 16px;border-left:2px solid #B4583C;',
        quoteP: `margin:0;font-size:15.5px;line-height:1.85;color:#6B5E55;font-family:${SERIF};`,
        ul: 'margin:0 0 20px 0;padding-left:22px;list-style-type:disc;',
        ol: 'margin:0 0 20px 0;padding-left:22px;',
        li: 'margin-bottom:10px;line-height:1.85;color:#3A3532;',
        strong: 'font-weight:600;color:#9E4630;',
        em: 'font-style:italic;',
        highlight: 'background:linear-gradient(transparent 62%, #F3D9C9 62%);font-weight:500;color:#2C2825;',
        code: 'font-family:Menlo,Consolas,monospace;font-size:14px;background:#F5EFE8;padding:1px 5px;border-radius:4px;color:#6B5E55;',
        img: 'display:block;width:100%;border-radius:6px;margin:0;',
        imgCaption: 'margin:8px 0 0 0;font-size:13px;color:#A69C90;text-align:center;',
        footnote: 'font-size:12px;color:#A69C90;word-break:break-all;',
      },
      hrHtml: '<section style="margin:36px 0;text-align:center;line-height:1;"><span style="display:inline-block;width:30px;height:1px;background:#C9BFB2;vertical-align:middle;"></span><span style="display:inline-block;width:5px;height:5px;background:#B4583C;margin:0 12px;vertical-align:middle;"></span><span style="display:inline-block;width:30px;height:1px;background:#C9BFB2;vertical-align:middle;"></span></section>',
    },
    daily: {
      id: 'daily', name: '日更极简', desc: '黑白极简 · 16px / 行高 1.9 · 单一深红强调', swatch: ['#333333', '#C0392B', '#FFFFFF'],
      h2Prefix: '<span style="color:#C0392B;margin-right:8px;">/</span>',
      t: {
        article: `font-family:${SANS};font-size:16px;line-height:1.9;letter-spacing:0.5px;color:#333333;word-break:break-word;max-width:677px;margin:0 auto;`,
        p: 'margin:0 0 22px 0;text-align:justify;',
        h1: 'margin:0 0 24px 0;font-size:21px;line-height:1.45;font-weight:700;color:#222222;',
        h2: 'margin:28px 0 14px 0;font-size:17px;line-height:1.5;font-weight:700;color:#C0392B;',
        h3: 'margin:24px 0 12px 0;font-size:16.5px;line-height:1.5;font-weight:700;color:#222222;',
        quoteWrap: 'margin:22px 0;padding:2px 0 2px 14px;border-left:3px solid #C0392B;',
        quoteP: 'margin:0;font-size:15.5px;line-height:1.85;color:#555555;',
        ul: 'margin:0 0 20px 0;padding-left:22px;list-style-type:disc;',
        ol: 'margin:0 0 20px 0;padding-left:22px;',
        li: 'margin-bottom:10px;line-height:1.85;color:#333333;',
        strong: 'font-weight:700;color:#C0392B;',
        em: 'font-style:italic;',
        highlight: 'background:#FBEAE7;font-weight:600;color:#C0392B;padding:0 2px;',
        code: 'font-family:Menlo,Consolas,monospace;font-size:14px;background:#F4F4F4;padding:1px 5px;border-radius:4px;color:#444444;',
        img: 'display:block;width:100%;border-radius:4px;margin:0;',
        imgCaption: 'margin:8px 0 0 0;font-size:13px;color:#999999;text-align:center;',
        footnote: 'font-size:12px;color:#999999;word-break:break-all;',
      },
      hrHtml: '<section style="margin:34px 0;text-align:center;color:#BBBBBB;font-size:12px;letter-spacing:8px;">· · ·</section>',
    },
    checklist: {
      id: 'checklist', name: '青笺', desc: '清单干货 · 卡片高亮', swatch: ['#2F5D50', '#F1F6F4', '#9BC2B5'],
      liPrefix: '<span style="color:#2F5D50;font-weight:700;margin-right:8px;">✓</span>',
      t: {
        article: `font-family:${SANS};font-size:15.5px;line-height:1.85;letter-spacing:0.02em;color:#2F3330;word-break:break-word;`,
        p: 'margin:0 0 20px 0;text-align:justify;',
        h1: 'margin:0 0 24px 0;font-size:21px;line-height:1.4;font-weight:700;color:#1F3D34;',
        h2: 'display:inline-block;margin:34px 0 18px 0;padding:5px 14px;background:#2F5D50;color:#FFFFFF;font-size:15px;font-weight:600;line-height:1.6;border-radius:999px;letter-spacing:0.03em;',
        h3: 'margin:24px 0 12px 0;padding-bottom:6px;border-bottom:1px dashed #BFD3CB;font-size:16.5px;font-weight:700;color:#2F5D50;line-height:1.5;',
        quoteWrap: 'margin:20px 0;padding:12px 16px;background:#F1F6F4;border-left:3px solid #2F5D50;border-radius:0 8px 8px 0;',
        quoteP: 'margin:0;font-size:15px;line-height:1.8;color:#3E544C;',
        ul: 'margin:0 0 20px 0;padding-left:0;list-style-type:none;',
        ol: 'margin:0 0 20px 0;padding-left:22px;',
        li: 'margin-bottom:10px;line-height:1.8;color:#2F3330;',
        liUl: 'margin-bottom:10px;padding:10px 14px;background:#F7FAF9;border-left:3px solid #9BC2B5;border-radius:0 8px 8px 0;line-height:1.8;color:#2F3330;list-style-type:none;',
        strong: 'font-weight:700;color:#1F4A3E;',
        em: 'font-style:italic;',
        highlight: 'background:#DCEFE6;font-weight:500;color:#1F3D34;padding:0 2px;',
        code: 'font-family:Menlo,Consolas,monospace;font-size:14px;background:#EDF3F1;padding:1px 5px;border-radius:4px;color:#2F5D50;',
        img: 'display:block;width:100%;border-radius:10px;margin:0;',
        imgCaption: 'margin:8px 0 0 0;font-size:13px;color:#8FA69D;text-align:center;',
        footnote: 'font-size:12px;color:#8FA69D;word-break:break-all;',
      },
      hrHtml: '<section style="margin:30px 0;border-top:1px dashed #C9DAD3;height:1px;"></section>',
    },
    magazine: {
      id: 'magazine', name: '号外', desc: '杂志排版 · 标题有分量', swatch: ['#16233A', '#F3F5F9', '#FDE68A'],
      t: {
        article: `font-family:${SANS};font-size:16px;line-height:1.85;letter-spacing:0.01em;color:#262A30;word-break:break-word;`,
        p: 'margin:0 0 20px 0;text-align:justify;',
        h1: 'margin:0 0 24px 0;font-size:22px;line-height:1.4;font-weight:800;color:#16233A;',
        h2: 'margin:40px 0 20px 0;padding:10px 0;border-top:2px solid #16233A;border-bottom:1px solid #D8DEE8;font-size:19px;font-weight:800;color:#16233A;line-height:1.45;letter-spacing:0.02em;',
        h3: 'margin:26px 0 12px 0;font-size:16.5px;font-weight:700;color:#B45309;line-height:1.5;',
        quoteWrap: 'margin:24px 0;padding:18px 20px;background:#F3F5F9;border-radius:10px;',
        quoteP: 'margin:0;font-size:15px;line-height:1.82;color:#33415C;font-weight:500;',
        ul: 'margin:0 0 20px 0;padding-left:22px;list-style-type:square;',
        ol: 'margin:0 0 20px 0;padding-left:22px;',
        li: 'margin-bottom:10px;line-height:1.82;color:#262A30;',
        strong: 'font-weight:800;color:#16233A;',
        em: 'font-style:italic;',
        highlight: 'background:linear-gradient(transparent 55%, #FDE68A 55%);font-weight:500;color:#262A30;',
        code: 'font-family:Menlo,Consolas,monospace;font-size:14px;background:#EDF0F6;padding:1px 5px;border-radius:4px;color:#33415C;',
        img: 'display:block;width:100%;border-radius:10px;margin:0;',
        imgCaption: 'margin:8px 0 0 0;font-size:13px;color:#8B94A6;text-align:center;',
        footnote: 'font-size:12px;color:#8B94A6;word-break:break-all;',
      },
      hrHtml: '<section style="margin:34px 0;"><span style="display:inline-block;width:36px;height:2px;background:#16233A;"></span></section>',
    },
    indigo: {
      id: 'indigo', name: '靛蓝', desc: '深蓝克制 · 观点 / 深度长文', swatch: ['#1E2A44', '#3B5B92', '#DCE6F5'],
      h2Prefix: '<span style="display:inline-block;width:18px;height:2px;background:#3B5B92;margin-right:10px;vertical-align:middle;"></span>',
      t: {
        article: `font-family:${SANS};font-size:16px;line-height:1.9;letter-spacing:0.02em;color:#232C3D;word-break:break-word;`,
        p: 'margin:0 0 22px 0;text-align:justify;',
        h1: 'margin:0 0 24px 0;font-size:22px;line-height:1.42;font-weight:700;color:#1E2A44;',
        h2: 'margin:38px 0 18px 0;font-size:18px;line-height:1.5;font-weight:700;color:#1E2A44;letter-spacing:0.02em;',
        h3: 'margin:28px 0 12px 0;font-size:16px;line-height:1.55;font-weight:700;color:#3B5B92;',
        quoteWrap: 'margin:24px 0;padding:14px 18px;background:#F2F5FA;border-left:3px solid #3B5B92;border-radius:0 6px 6px 0;',
        quoteP: 'margin:0;font-size:15px;line-height:1.82;color:#3B4A63;',
        ul: 'margin:0 0 20px 0;padding-left:22px;list-style-type:disc;',
        ol: 'margin:0 0 20px 0;padding-left:22px;',
        li: 'margin-bottom:10px;line-height:1.82;color:#232C3D;',
        strong: 'font-weight:700;color:#1E2A44;',
        em: 'font-style:italic;',
        highlight: 'background:linear-gradient(transparent 60%, #DCE6F5 60%);font-weight:500;color:#1E2A44;',
        code: 'font-family:Menlo,Consolas,monospace;font-size:14px;background:#EDF1F8;padding:1px 5px;border-radius:4px;color:#3B5B92;',
        img: 'display:block;width:100%;border-radius:8px;margin:0;',
        imgCaption: 'margin:8px 0 0 0;font-size:13px;color:#8793A8;text-align:center;',
        footnote: 'font-size:12px;color:#8793A8;word-break:break-all;',
      },
      hrHtml: '<section style="margin:32px 0;border-top:1px solid #DCE3EF;height:1px;"></section>',
    },
    clay: {
      id: 'clay', name: '陶土', desc: '陶土墨绿 · 故事 / 生活记录', swatch: ['#4A3B2F', '#B5653C', '#EFE3D2'],
      h2Prefix: '<span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#B5653C;margin-right:10px;vertical-align:middle;"></span>',
      t: {
        article: `font-family:${SANS};font-size:16px;line-height:1.95;letter-spacing:0.03em;color:#40362C;word-break:break-word;`,
        p: 'margin:0 0 22px 0;text-align:justify;',
        h1: 'margin:0 0 24px 0;font-size:22px;line-height:1.42;font-weight:700;color:#3A2E24;',
        h2: 'margin:38px 0 18px 0;font-size:18px;line-height:1.5;font-weight:700;color:#3A2E24;',
        h3: 'margin:28px 0 12px 0;font-size:16px;line-height:1.55;font-weight:700;color:#B5653C;',
        quoteWrap: 'margin:24px 0;padding:16px 18px;background:#F6EEE2;border-radius:10px;',
        quoteP: 'margin:0;font-size:15px;line-height:1.85;color:#5A4A3A;',
        ul: 'margin:0 0 20px 0;padding-left:22px;list-style-type:circle;',
        ol: 'margin:0 0 20px 0;padding-left:22px;',
        li: 'margin-bottom:10px;line-height:1.85;color:#40362C;',
        strong: 'font-weight:700;color:#8A4A28;',
        em: 'font-style:italic;',
        highlight: 'background:linear-gradient(transparent 60%, #EBD3B8 60%);font-weight:500;color:#3A2E24;',
        code: 'font-family:Menlo,Consolas,monospace;font-size:14px;background:#F3EADB;padding:1px 5px;border-radius:4px;color:#8A4A28;',
        img: 'display:block;width:100%;border-radius:10px;margin:0;',
        imgCaption: 'margin:8px 0 0 0;font-size:13px;color:#9A8B7A;text-align:center;',
        footnote: 'font-size:12px;color:#9A8B7A;word-break:break-all;',
      },
      hrHtml: '<section style="margin:34px 0;text-align:center;color:#C7B49A;font-size:13px;letter-spacing:6px;">· · ·</section>',
    },
  };
  const THEME_ORDER = ['paper', 'minimal', 'daily', 'checklist', 'magazine', 'indigo', 'clay'];

  /* ============================ Markdown-lite 解析与渲染 ============================ */
  function parseBlocks(src) {
    const lines = String(src || '').replace(/\r/g, '').split('\n');
    const blocks = [];
    let i = 0;
    while (i < lines.length) {
      const t = lines[i].trim();
      if (!t) { i++; continue; }
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { blocks.push({ type: 'hr' }); i++; continue; }
      let m;
      if ((m = /^(#{1,3})\s+(.*)$/.exec(t))) { blocks.push({ type: 'h' + m[1].length, text: m[2].trim() }); i++; continue; }
      if ((m = /^!\[(.*?)\]\((.*?)\)\s*$/.exec(t))) { blocks.push({ type: 'img', alt: m[1].trim(), src: m[2].trim() }); i++; continue; }
      if (/^>\s?/.test(t) || t === '>') {
        const buf = [];
        while (i < lines.length && /^>\s?/.test(lines[i].trim())) { buf.push(lines[i].trim().replace(/^>\s?/, '')); i++; }
        blocks.push({ type: 'quote', text: buf.join('\n') });
        continue;
      }
      if (/^[-*•]\s+/.test(t)) {
        const items = [];
        while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) { items.push(lines[i].trim().replace(/^[-*•]\s+/, '')); i++; }
        blocks.push({ type: 'ul', items });
        continue;
      }
      if (/^\d+[.、)]\s*/.test(t)) {
        const items = [];
        while (i < lines.length && /^\d+[.、)]\s*/.test(lines[i].trim())) { items.push(lines[i].trim().replace(/^\d+[.、)]\s*/, '')); i++; }
        blocks.push({ type: 'ol', items });
        continue;
      }
      blocks.push({ type: 'p', text: t });
      i++;
    }
    return blocks;
  }

  function inline(text, t) {
    let s = esc(text);
    s = s.replace(/`([^`]+)`/g, (m, c) => `<code style="${t.code}">${c}</code>`);
    s = s.replace(/\*\*([^*]+?)\*\*/g, `<strong style="${t.strong}">$1</strong>`);
    s = s.replace(/==([^=]+?)==/g, `<span style="${t.highlight}">$1</span>`);
    s = s.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, `$1<span style="${t.footnote}">（链接：$2）</span>`);
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, `$1<em style="${t.em}">$2</em>`);
    s = s.replace(/\n/g, '<br/>');
    return s;
  }

  function renderArticle(src, themeId) {
    const theme = THEMES[themeId] || THEMES.paper;
    const T = theme.t;
    const blocks = parseBlocks(src);
    const parts = [];
    for (const b of blocks) {
      if (b.type === 'p') parts.push(`<p style="${T.p}">${inline(b.text, T)}</p>`);
      else if (b.type === 'h1') parts.push(`<h1 style="${T.h1}">${inline(b.text, T)}</h1>`);
      else if (b.type === 'h2') parts.push(`<h2 style="${T.h2}">${theme.h2Prefix || ''}${inline(b.text, T)}</h2>`);
      else if (b.type === 'h3') parts.push(`<h3 style="${T.h3}">${inline(b.text, T)}</h3>`);
      else if (b.type === 'quote') parts.push(`<blockquote style="${T.quoteWrap}">${b.text.split('\n').map((l) => `<p style="${T.quoteP}">${inline(l, T)}</p>`).join('')}</blockquote>`);
      else if (b.type === 'ul') parts.push(`<ul style="${T.ul}">${b.items.map((it) => `<li style="${T.liUl || T.li}">${theme.liPrefix || ''}${inline(it, T)}</li>`).join('')}</ul>`);
      else if (b.type === 'ol') parts.push(`<ol style="${T.ol}">${b.items.map((it) => `<li style="${T.li}">${inline(it, T)}</li>`).join('')}</ol>`);
      else if (b.type === 'hr') parts.push(theme.hrHtml);
      else if (b.type === 'img') parts.push(`<section style="margin:22px 0 8px 0;"><img src="${escAttr(b.src)}" alt="${escAttr(b.alt)}" style="${T.img}"/>${b.alt ? `<p style="${T.imgCaption}">${esc(b.alt)}</p>` : ''}</section>`);
    }
    if (!parts.length) return `<section style="${T.article}"><p style="${T.p};color:#B9B2A6;">正文还是空的，在左边写下第一段，这里会实时变成公众号排版。</p></section>`;
    return `<section style="${T.article}">${parts.join('')}</section>`;
  }

  function renderFullHtml(title, src, themeId) {
    const theme = THEMES[themeId] || THEMES.paper;
    const T = theme.t;
    return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><title>${esc(title || '未命名文章')}</title></head>
<body style="margin:0;padding:28px 18px;background:#FFFFFF;">
<section style="max-width:677px;margin:0 auto;">
<h1 style="${T.h1};font-size:24px;margin-bottom:20px;">${esc(title || '')}</h1>
${renderArticle(src, themeId)}
</section>
</body></html>`;
  }

  /* ============================ 智能排版 ============================ */
  function smartFormat(raw) {
    let lines = String(raw || '').replace(/\r/g, '').split('\n').map((l) => l.replace(/\s+$/g, '').replace(/^\s+/g, ''));
    const out = [];
    for (const line of lines) {
      const t = line.trim();
      if (!t) { out.push(''); continue; }
      const isMd = /^(#{1,3}\s|>|[-*•]\s|\d+[.、)]\s|!\[|==)/.test(t);
      if (!isMd && t.length <= 26 && !/[。！？!?；;，,、：:”"」』）)]$/.test(t) && cjkLen(t) >= 2) {
        out.push('## ' + t);
      } else {
        out.push(t);
      }
    }
    const res = [];
    for (const line of out) {
      const t = line.trim();
      if (!t) { res.push(''); continue; }
      const isMd = /^(#{1,3}\s|>|[-*•]\s|\d+[.、)]\s|!\[)/.test(t);
      if (isMd || cjkLen(t) <= 125) { res.push(t); continue; }
      const sents = splitSentences(t);
      if (sents.length <= 1) { res.push(t); continue; }
      let cur = '';
      for (const s of sents) {
        if (cjkLen(cur) + cjkLen(s) > 105 && cjkLen(cur) > 0) {
          res.push(cur.trim()); res.push(''); cur = '';
        }
        cur += s;
      }
      if (cur.trim()) res.push(cur.trim());
    }
    return res.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  /* ============================ 排版体检 ============================ */
  function layoutCheck(src) {
    const items = []; let penalty = 0;
    const add = (level, msg, deduct) => { items.push({ level, msg, deduct: deduct || 0 }); penalty += deduct || 0; };
    const blocks = parseBlocks(src);
    const paras = blocks.filter((b) => b.type === 'p');
    const plain = stripMd(src);
    const totalChars = cjkLen(plain);
    paras.forEach((b, i) => {
      const L = cjkLen(b.text);
      if (L > 150) add('warn', `第 ${i + 1} 段约 ${Math.round(L)} 字，手机上一屏读不完，建议在句号处拆开`, 8);
      const sents = splitSentences(b.text);
      const longest = sents.reduce((m, s) => Math.max(m, cjkLen(s)), 0);
      if (longest > 62) add('info', `第 ${i + 1} 段有一句 ${Math.round(longest)} 字的长句，读起来要一口气`, 3);
    });
    let runChars = 0, flagged = false;
    for (const b of blocks) {
      if (b.type === 'h2' || b.type === 'h3' || b.type === 'h1') { runChars = 0; continue; }
      if (b.type === 'p' || b.type === 'quote') {
        runChars += cjkLen(b.text);
        if (runChars > 1000 && !flagged) { add('info', `连续约 ${Math.round(runChars)} 字没有小标题，读者容易在中途划走`, 3); flagged = true; }
      }
    }
    const noSpace = (plain.match(/[\u4e00-\u9fa5][A-Za-z0-9]/g) || []).length + (plain.match(/[A-Za-z0-9][\u4e00-\u9fa5]/g) || []).length;
    if (noSpace >= 6) add('tip', `中文和英文/数字之间有 ${noSpace} 处没加空格，加上会更透气`, 0);
    const halfPunc = (plain.match(/[\u4e00-\u9fa5][,;:!?]/g) || []).length;
    if (halfPunc >= 3) add('tip', `有 ${halfPunc} 处中文后面用了半角标点，建议换成中文标点`, 0);
    const repeatPunc = (plain.match(/[！？!?。，,]{2,}/g) || []).length;
    if (repeatPunc) add('info', `有 ${repeatPunc} 处连续标点（如“！！”），克制一点更有力`, 3);
    const adHits = collectHits(plain, uniq(AD_WORDS.concat(ABSOLUTE_WORDS)));
    if (adHits.length) add('warn', `疑似极限词/敏感表述：${uniq(adHits.map((h) => h.word)).slice(0, 4).join('、')}（广告法提示）`, 6);
    if (/(转发到朋友圈|集赞|分享给.{0,8}(领|送|得|抽)|不转不是|点赞.{0,6}(领|抽|送)|点个在看.{0,6}(领|抽|送))/.test(plain)) add('warn', '出现「集赞 / 转发领资料」类诱导分享表述，可能触发平台限制', 6);
    if (/\[[^\]]+\]\(https?:/.test(src)) add('info', '正文里的外链在公众号里点不了，已转成文字标注', 3);
    const imgs = blocks.filter((b) => b.type === 'img');
    if (imgs.some((im) => !im.alt)) add('tip', '有图片没写说明（![图片说明](链接)），补一句图注会更完整', 0);
    const hl = (src.match(/==[^=]+==/g) || []).length;
    if (hl > 6) add('tip', `高亮了 ${hl} 处，重点太多等于没有重点，留 3 处以内`, 0);
    if (!items.length) items.push({ level: 'ok', msg: '排版没发现明显问题：段落长度、标点、合规检查都通过' });
    return { items, penalty, totalChars, readMin: Math.max(1, Math.round(totalChars / 420)) };
  }

/* ============================ 客观评分引擎（固定规则 · 纯计数 · 可复算） ============================
     口径：
     1) 只测「数得出来、能复核」的写法特征：字数、段数、句长、词表命中次数、二连字重合、标点、结构比例。
     2) 每个维度 100 分起扣；命中一条规则扣固定分；维度得分 = 100 − 该维度扣分合计（下限 0）。
     3) 总分 = Σ(维度得分 × 固定权重) / 100，四舍五入。权重公开写死。
     4) 不调用模型、不用随机数、不做“印象分/加分项”；同一段文字任何时候结果完全一致。
     5) 不评价观点是否成立、经历是否真实、文笔好坏——那部分只列进「随笔自检」由人勾选。
     每条扣分都带：规则编号、实测值、阈值、证据原文，界面逐条列出，可人工复核。
  */
  const SCORE_WEIGHTS = { title: 15, opening: 15, structure: 15, density: 20, clean: 15, ending: 10, layout: 10 };
  const SCORE_BASE = 100;

  function newDim(key, label, weight) {
    return { key, label, weight, score: 100, deduct: 0, evidence: [], deductions: [], tip: '' };
  }
  function addDed(dim, code, rule, deduct, actual, threshold, evidence, tip) {
    const d = Math.max(0, Math.round(deduct));
    if (!d) return;
    dim.deductions.push({ code, rule, deduct: d, actual: String(actual), threshold: String(threshold), evidence: String(evidence || ''), tip: tip || '' });
    if (tip && !dim.tip) dim.tip = tip;
  }
  function finalizeDim(dim) {
    const cut = Math.min(SCORE_BASE, dim.deductions.reduce((a, x) => a + x.deduct, 0));
    dim.deduct = cut;
    dim.score = clamp(SCORE_BASE - cut, 0, 100);
    return dim;
  }
  function rate(n, unit) { return Math.round(n / unit * 10) / 10; }

  /* ---------- 标题评分（六项检查，100 起扣，无加分项） ---------- */
  const TITLE_CLICKBAIT = ['震惊', '惊呆', '速看', '紧急', '必看', '疯传', '转疯了', '不看后悔', '99%的人', '刷爆', '爆火', '史上最', '全网最', '一定要看'];
  const TITLE_SPECIFIC_RE = /(\d|[一二两三四五六七八九十百千万半]\s*(?:个|年|月|天|周|小时|分钟|次|篇|步|条|块|元|岁|倍|杯|顿|件|本))|(我|你|他|她)|(朋友|老板|同事|妈|爸|孩子|客户|读者|医生|老师|外卖|地铁|咖啡|工资|房租|体检|手机)/;

  function scoreTitle(title, body) {
    const t = String(title || '').trim();
    const dims = [
      { key: 'len', label: '长度', score: 100, max: 100, deduct: 0, deductions: [] },
      { key: 'banned', label: '不夸张', score: 100, max: 100, deduct: 0, deductions: [] },
      { key: 'jargon', label: '无行话大词', score: 100, max: 100, deduct: 0, deductions: [] },
      { key: 'spec', label: '具体信息', score: 100, max: 100, deduct: 0, deductions: [] },
      { key: 'overlap', label: '呼应正文', score: 100, max: 100, deduct: 0, deductions: [] },
      { key: 'clear', label: '指代清楚', score: 100, max: 100, deduct: 0, deductions: [] },
    ];
    if (!t) {
      dims.forEach((d) => { d.score = 0; });
      return { total: 0, dims, deductions: [], tips: ['先写一个标题，或者用下面的候选标题。'], tags: [], len: 0, formula: '100 − 六项扣分合计' };
    }
    const dm = {}; dims.forEach((d) => { dm[d.key] = d; });
    const tips = [];
    const put = (k, code, rule, deduct, actual, threshold, evidence, tip) => {
      if (!deduct) return;
      addDed(dm[k], code, rule, deduct, actual, threshold, evidence, tip);
      if (tip && !tips.includes(tip)) tips.push(tip);
    };
    const len = cjkLen(t);
    // T1 长度：14–28 满；10–13 / 29–32 扣 12；其余扣 28
    const lenCut = (len >= 14 && len <= 28) ? 0 : ((len >= 10 && len <= 13) || (len >= 29 && len <= 32)) ? 12 : 28;
    put('len', 'T1', '标题字数不在 14–28 字：10–13 或 29–32 扣 12，其余扣 28', lenCut, len + ' 字', '14–28 字', t, `当前 ${len} 字，标题压到 14–28 字（手机订阅号列表两行内看完）。`);
    // T2 夸张词
    const cbHits = collectHits(t, TITLE_CLICKBAIT);
    if (cbHits.length) put('banned', 'T2', '夸张/标题党词命中，每个扣 15，上限 30', Math.min(30, cbHits.reduce((a, h) => a + h.count, 0) * 15), cbHits.map((h) => h.word + '×' + h.count).join('、'), '0 个', t, '删掉夸张词：' + cbHits.map((h) => h.word).join('、'));
    // T3 感叹号
    const bangCount = (t.match(/[！!]/g) || []).length;
    put('banned', 'T3', '感叹号：每个扣 5，上限 10', Math.min(10, bangCount * 5), bangCount + ' 个', '0 个', bangCount ? '！'.repeat(Math.min(bangCount, 3)) : '', '标题不用感叹号，靠事实和落差。');
    // T4 行话 / 大词
    const jHits = uniq([...collectHits(t, AI_WORDS).map((h) => h.word), ...collectHits(t, BIG_WORDS).map((h) => h.word)]);
    if (jHits.length) put('jargon', 'T4', '行话/大词命中，每个扣 10，上限 20', Math.min(20, jHits.length * 10), jHits.join('、'), '0 个', jHits.join('、'), '把「' + jHits[0] + '」换成一个具体的人、动作或数字。');
    // T5 具体信息：数字/人称/人物场景词
    if (!TITLE_SPECIFIC_RE.test(t)) put('spec', 'T5', '标题里没有任何具体要素（数字 / 人称 / 人物场景词）扣 12', 12, '0 项', '≥ 1 项', t, '标题里加一个具体的人、数字或物件。');
    // T6 呼应正文：与开头 200 字二连字重合 ≥ 2
    if (body && stripMd(body)) {
      const head = stripMd(body).slice(0, 200);
      const ov = titleOverlap(t, head);
      put('overlap', 'T6', '标题与正文开头 200 字的二连字重合 < 2 扣 15（只查字面，同义改写不算）', ov < 2 ? 15 : 0, '重合 ' + ov + ' 处', '≥ 2 处', '', '在开头 200 字里把标题的原词写出来（字面重合检查，同义改写不命中）。');
    }
    // T7 指代不清
    if (/^(这件事|这个|那个|它|这些|那些|这样|那样)/.test(t) || (/(这件事|这个|那个)/.test(t) && len < 12)) put('clear', 'T7', '标题以指代词开头，或含指代词且不足 12 字，扣 10', 10, t.slice(0, 8), '不用指代词', t, '把「这件事 / 它」换成具体名词。');
    const all = [];
    dims.forEach((d) => {
      d.score = clamp(100 - d.deductions.reduce((a, x) => a + x.deduct, 0), 0, 100);
      d.deduct = 100 - d.score;
      d.deductions.forEach((x) => all.push(Object.assign({ dim: d.label }, x)));
    });
    const total = clamp(100 - all.reduce((a, x) => a + x.deduct, 0), 0, 100);
    if (!all.length) tips.push('六项可数检查（长度 / 不夸张 / 无行话 / 具体 / 呼应 / 指代）均未触发扣分。');
    const tags = [];
    if (/\d/.test(t)) tags.push('数字');
    if (/(为什么|怎么|如何|？|\?|吗)/.test(t)) tags.push('提问');
    if (/(其实|原来|不是.{1,12}是|却|反而|才发现|才明白)/.test(t)) tags.push('反差');
    if (/(我|你)/.test(t)) tags.push('人称');
    if (/(方法|清单|步骤|技巧|攻略|指南|复盘|教训|经验)/.test(t)) tags.push('干货');
    return { total, dims, deductions: all, tips, tags, len, formula: '100 − 六项扣分合计' };
  }

  /* ---------- 结尾评分（四项检查，100 起扣，无加分项） ---------- */
  const PREACH_WORDS = ['我们应该', '我们都应该', '愿你', '希望你', '希望大家', '希望我们', '相信', '终将', '一定会', '让我们一起', '请记住', '你要相信', '人生就是'];
  const SUMMARY_WORDS = ['总之', '总的来说', '综上', '归根结底', '所以说', '总结一下'];
  const JUDGE_RE = /(不是.{1,18}而是|其实|说到底|无非|真正|反倒|反而)/;

  function analyzeEnding(body, title) {
    const plain = stripMd(body);
    const paras = plain.split(/\n+/).map((s) => s.trim()).filter(Boolean);
    if (!paras.length) return { score: 0, types: ['无'], issues: ['正文为空'], tips: ['先写正文'], text: '', len: 0, deductions: [] };
    const last = paras[paras.length - 1];
    const tail = (paras.length > 1 && cjkLen(last) < 24) ? paras[paras.length - 2] + last : last;
    const text = tail.length > 280 ? tail.slice(-280) : tail;
    const len = cjkLen(text);
    let score = 100; const issues = [], tips = [], types = [], deductions = [];
    const add = (code, rule, deduct, actual, threshold, evidence, tip) => {
      if (!deduct) return;
      deductions.push({ code, rule, deduct, actual, threshold, evidence: evidence || '', tip: tip || '' });
      issues.push(`${rule}（${actual}）−${deduct}`);
      if (tip) tips.push(tip);
      score -= deduct;
    };
    // E1 长度 12–180 字
    add('E1', '结尾长度不在 12–180 字', (len > 180 || len < 12) ? 15 : 0, len + ' 字', '12–180 字', '', '结尾压到 80 字以内，只留一句最想让人记住的话。');
    // E2 说教 / 升华词
    const pv = collectHits(text, PREACH_WORDS);
    if (pv.length) add('E2', '说教 / 升华词命中', 25, pv.map((h) => h.word + '×' + h.count).join('、'), '0 个', pv.map((h) => h.word).join('、'), '删掉「' + pv[0].word + '」这类句子，换成一个具体动作或一句留白。');
    // E3 总结词
    const sm = collectHits(text, SUMMARY_WORDS);
    if (sm.length) add('E3', '总结词收尾', 10, sm.map((h) => h.word).join('、'), '0 个', sm.map((h) => h.word).join('、'), '删掉总结词，把结论换成一句具体的话或一个问题。');
    // E4 回扣标题 / 开头一段（二连字重合 ≥ 2）
    const first = paras[0] || '';
    const ovT = title ? titleOverlap(title, text) : 0;
    const ovF = titleOverlap(first, text);
    if (title || first) add('E4', '结尾与标题/开头一段无二连字重合', (ovT >= 2 || ovF >= 2) ? 0 : 10, `标题重合 ${ovT} / 开头重合 ${ovF}`, '任一 ≥ 2', '', '结尾回扣开头或标题里的原词（字面重合检查）。');
    // E5 结尾三段内是否有互动引导（留言/评论/关注/回复等）
    const tail3 = paras.slice(-3).join('\n');
    const hasInteract = INTERACTION_WORDS.some((k) => tail3.includes(k));
    add('E5', '结尾三段没有互动引导词（留言/评论/关注/回复等）', hasInteract ? 0 : 6, hasInteract ? '有' : '0 个', '≥ 1 个', '', '结尾给一句具体的互动引导：抛一个具体问题，或给一个明确的关注理由（如「想看后续，点个关注」）。');
    // 类型：描述性标签，不参与加减分
    const endsQ = /[？?]\s*$/.test(text) || /(你觉得|你呢|你怎么看|你会|欢迎.*聊|评论区)/.test(text);
    if (endsQ) types.push('提问互动');
    if (ovT >= 2 || ovF >= 2) types.push('回扣开头/标题');
    if (JUDGE_RE.test(text)) types.push('有判断');
    if (countNumberTokens(text) > 0) types.push('含数字');
    if (/(——|…|\.\.\.)\s*$/.test(text.trim())) types.push('留白');
    if (!types.length) types.push('陈述收束');
    if (!issues.length) tips.push('四项检查（长度 / 说教词 / 总结词 / 回扣）均未触发扣分。');
    return { score: clamp(score, 0, 100), types: uniq(types), issues, tips, text, len, deductions };
  }

  /* ============================ 全文分析 ============================ */
  function findSplitPoint(text) {
    const sents = splitSentences(text);
    if (sents.length < 2) return text.slice(Math.max(0, Math.floor(text.length * 0.55)), Math.floor(text.length * 0.55) + 10);
    const total = cjkLen(text);
    let acc = 0;
    for (let i = 0; i < sents.length - 1; i++) {
      acc += cjkLen(sents[i]);
      if (acc >= total * 0.45) return sents[i + 1].slice(0, Math.min(12, sents[i + 1].length));
    }
    return sents[sents.length - 1].slice(0, 12);
  }

  const GRADE_TABLE = [
    { min: 90, label: '扣分极少', short: '扣分极少', key: 'great', note: '可数检查里几乎没有扣分项。观点和经历是否真实，仍需你自己判断。' },
    { min: 75, label: '少量扣分', short: '少量扣分', key: 'good', note: '有几条可数规则被触发，对照下方明细逐条改。' },
    { min: 60, label: '多项扣分', short: '多项扣分', key: 'fair', note: '多条规则被触发，先改加权扣分最多的 2–3 条。' },
    { min: 0, label: '扣分较多', short: '扣分较多', key: 'poor', note: '草稿状态。先按明细改扣分最多的项，再看分数变化。' },
  ];

  function analyze(article) {
    const title = (article && article.title || '').trim();
    const body = (article && article.body) || '';
    const plain = stripMd(body);
    const blocks = parseBlocks(body);
    const paras = blocks.filter((b) => b.type === 'p' || b.type === 'quote');
    const totalChars = cjkLen(plain);
    const allSents = splitSentences(plain);
    const titleInfo = scoreTitle(title, body);
    const endingInfo = analyzeEnding(body, title);
    const layout = layoutCheck(body);
    const method = {
      mode: '固定规则扣分制（纯本地计数，不含 AI，不含随机数）',
      base: 100,
      weights: SCORE_WEIGHTS,
      formula: '总分 = Σ(维度得分 × 权重%)；维度得分 = 100 − 该维度命中规则扣分（下限 0）',
      note: '只统计可数字复核的写法特征；观点是否成立、经历是否真实、文笔好坏不在评分范围内。',
      rulesHit: 0,
    };

    if (totalChars === 0) {
      const emptyDims = [
        newDim('title', '标题', SCORE_WEIGHTS.title),
        newDim('opening', '开头', SCORE_WEIGHTS.opening),
        newDim('structure', '结构', SCORE_WEIGHTS.structure),
        newDim('density', '具体信息密度', SCORE_WEIGHTS.density),
        newDim('clean', '语言干净', SCORE_WEIGHTS.clean),
        newDim('ending', '结尾', SCORE_WEIGHTS.ending),
        newDim('layout', '排版与合规', SCORE_WEIGHTS.layout),
      ].map((d) => { d.score = 0; d.deduct = 0; return d; });
      return {
        total: 0, grade: GRADE_TABLE[GRADE_TABLE.length - 1],
        verdict: '正文还是空的。去「排版推文」写下正文，再回来体检。',
        dims: emptyDims, sections: [], fixes: [{ where: '全文', issue: '正文为空', how: '先写正文。', quote: '' }],
        titleInfo, endingInfo, layout, audit: [], method,
        stats: { chars: 0, paragraphs: 0, sentences: 0, avgSent: 0, readMin: 1, digits: 0, aiCount: 0, bigCount: 0, concreteRate: 0, concretes: 0, timeHits: 0, personHits: 0, quoteHits: 0, fillerCount: 0, dashCount: 0, firstPerson: 0, headings: 0, dupSents: 0, starterParas: 0, clicheCount: 0, softAbsCount: 0 },
      };
    }

    /* ---------- 全局实测值（全部可数） ---------- */
    const paraLens = paras.map((b) => cjkLen(b.text));
    const nP = paras.length;
    const avgPara = nP ? paraLens.reduce((a, b) => a + b, 0) / nP : 0;
    const avgSent = allSents.length ? totalChars / allSents.length : 0;
    const longSentN = allSents.filter((s) => cjkLen(s) > 55).length;
    const longSentRatio = allSents.length ? longSentN / allSents.length : 0;
    const headings = blocks.filter((b) => ['h1', 'h2', 'h3'].includes(b.type));
    const unit = Math.max(0.35, totalChars / 1000); // 不足 350 字也按 0.35 千字折算，避免小样本放大
    const numberCount = countNumberTokens(plain);
    const countWord = (list) => list.reduce((a, w) => a + (plain.split(w).length - 1), 0);
    const timeHits = countWord(TIME_WORDS);
    const personHits = countWord(PERSON_WORDS);
    const exampleHits = countWord(EXAMPLE_CUES);
    const quoteHits = (plain.match(/[“「"][^”」"\n]{2,}[”」"]/g) || []).length;
    const concreteTypes = [['数字', numberCount], ['时间词', timeHits], ['人物场景词', personHits], ['引号原话', quoteHits], ['举例词', exampleHits]];
    const typeHit = concreteTypes.filter((x) => x[1] > 0);
    const concreteTotal = concreteTypes.reduce((a, x) => a + x[1], 0);
    const concreteRate = rate(concreteTotal, unit);
    const firstPerson = (plain.match(/我/g) || []).length;
    const aiHits = collectHits(plain, uniq(AI_WORDS.concat(AI_EXTRA)));
    const aiCount = aiHits.reduce((a, h) => a + h.count, 0);
    const clicheHits = collectHits(plain, CLICHE_WORDS);
    const clicheCount = clicheHits.reduce((a, h) => a + h.count, 0);
    const softAbsHits = collectHits(plain, SOFT_ABS_WORDS);
    const softAbsCount = softAbsHits.reduce((a, h) => a + h.count, 0);
    const connectorParas = paras.filter((b) => /^(其实|所以|而且|但是|但|因为|因此|于是)/.test(b.text));
    const summaryEnders = paras.filter((b) => /(由此可见|总之|因此|说到底|这就是|所以说)[。！？]?$/.test(b.text));
    const triadCount = (plain.match(/(不仅.{0,30}而且|一方面.{0,40}另一方面|既.{0,20}又.{0,20})/g) || []).length;
    const bigHits = collectHits(plain, BIG_WORDS);
    const bigCount = bigHits.reduce((a, h) => a + h.count, 0);
    const bigRate = rate(bigCount, unit);
    const fillerCount = countWord(FILLERS);
    const fillerRate = rate(fillerCount, unit);
    const dashCount = (plain.match(/——/g) || []).length;
    const starterHits = paras.filter((b) => AI_STARTERS.some((w) => b.text.startsWith(w)));
    const repeatPunc = (plain.match(/[！？!?]{2,}/g) || []).length;
    let parallel = 0;
    for (let i = 0; i + 2 < paraLens.length; i++) {
      const a = paraLens[i], b = paraLens[i + 1], c = paraLens[i + 2];
      const mx = Math.max(a, b, c), mn = Math.min(a, b, c);
      if (mx > 20 && mn / mx > 0.82) parallel++;
    }
    const normSents = allSents.map((s) => s.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '')).filter((s) => cjkLen(s) >= 8);
    const dupSents = normSents.length - new Set(normSents).size;

    /* ---------- D1 标题（权重 15） ---------- */
    const dTitle = newDim('title', '标题', SCORE_WEIGHTS.title);
    if (!title) addDed(dTitle, 'T0', '未填写标题', 100, '无标题', '必填', '', '先写标题，或到「标题」页生成候选。');
    else titleInfo.deductions.forEach((x) => addDed(dTitle, x.code, x.rule, x.deduct, x.actual, x.threshold, x.evidence, x.tip));
    dTitle.evidence.push(title ? `实测：${titleInfo.len} 字，六项检查命中 ${titleInfo.deductions.length} 条` : '实测：未填写标题');

    /* ---------- D2 开头（权重 15） ---------- */
    const dOpen = newDim('opening', '开头', SCORE_WEIGHTS.opening);
    const oText = paras.slice(0, 2).map((b) => b.text).join('\n').slice(0, 300);
    const oChars = cjkLen(oText);
    const oNum = countNumberTokens(oText);
    const oTime = TIME_WORDS.filter((w) => oText.includes(w));
    const oQuote = /[“「"]/.test(oText);
    const oPerson = PERSON_WORDS.filter((w) => oText.includes(w));
    const oTypes = [oNum > 0, oTime.length > 0, oQuote, oPerson.length > 0].filter(Boolean).length;
    dOpen.evidence.push(`实测：前两段 ${Math.round(oChars)} 字；数字 ${oNum}、时间词 ${oTime.length}、原话 ${oQuote ? 1 : 0}、人物场景词 ${oPerson.length}`);
    if (nP > 0) {
      if (oTypes === 0) addDed(dOpen, 'O1', '开头两段没有任何可验证要素（数字/时间词/原话/人物场景词）', 25, '0 类', '≥ 1 类', '', '开头两段直接摆一个具体场景、一个数字或一句原话，别先交代背景。');
      const gm = oText.match(/(在这个|当今|随着.{0,12}的|自古以来|众所周知|我们生活|每个人|人生|时代)/);
      if (gm) addDed(dOpen, 'O2', '开头命中宏大词', 20, gm[0], '0 个', gm[0], `删掉「${gm[0]}」这类宏大背景，直接从具体的时间、场景或一句话开始。`);
      const oStarters = uniq(paras.slice(0, 2).map((b) => AI_STARTERS.find((w) => b.text.startsWith(w))).filter(Boolean));
      if (oStarters.length) addDed(dOpen, 'O3', '开头两段以套话连接词起句', 10, oStarters.join('、'), '0 个', oStarters.join('、'), `删掉「${oStarters[0]}」这类起句，直接接上一段的事实。`);
      if (oChars > 200) addDed(dOpen, 'O4', '前两段合计超过 200 字才进入具体内容', 10, Math.round(oChars) + ' 字', '≤ 200 字', '', '前两段压到 200 字以内：第一句就给场景、数字或原话。');
    }

    /* ---------- D3 结构（权重 15） ---------- */
    const dStruct = newDim('structure', '结构', SCORE_WEIGHTS.structure);
    const longParaN = paraLens.filter((l) => l > 150).length;
    dStruct.evidence.push(`实测：${nP} 段、平均段长 ${Math.round(avgPara)} 字、超长段(>150字) ${longParaN} 段、小标题 ${headings.length} 个；${allSents.length} 句、平均句长 ${Math.round(avgSent)} 字、长句(>55字) ${longSentN} 句（${(longSentRatio * 100).toFixed(0)}%）`);
    if (nP <= 2 && totalChars > 120) addDed(dStruct, 'S1', '全文 ≤ 2 段且超过 120 字', 25, nP + ' 段 / ' + Math.round(totalChars) + ' 字', '> 2 段', '', '按语义拆成 4 段以上，手机上一段别超过 4 行（约 100 字）。');
    if (avgPara > 140) addDed(dStruct, 'S2', '平均段长 > 140 字', 15, Math.round(avgPara) + ' 字', '≤ 140 字', '', '把长段在句号处拆开，每段 60–120 字。');
    else if (avgPara < 35 && nP >= 4) addDed(dStruct, 'S3', '平均段长 < 35 字（段落太碎）', 10, Math.round(avgPara) + ' 字', '≥ 35 字', '', '把零碎的单句段合并成有完整意思的段落。');
    if (nP && longParaN / nP > 0.2) addDed(dStruct, 'S4', '超长段(>150字)占比 > 20%', 10, `${longParaN}/${nP}（${(longParaN / nP * 100).toFixed(0)}%）`, '≤ 20%', '', '超长段在句号处拆开，一段只说一件事。');
    if (totalChars > 900 && headings.length === 0) addDed(dStruct, 'S5', '全文 > 900 字且没有小标题', 15, '0 个', '≥ 1 个', '', '每 300–500 字加一个小标题，用具体的动作或名词。');
    else if (headings.length > Math.max(1, nP * 0.6)) addDed(dStruct, 'S6', '小标题数超过段落数的 60%（标题过密）', 8, `${headings.length} 个 / ${nP} 段`, `≤ ${Math.floor(Math.max(1, nP * 0.6))} 个`, '', '减少小标题，只给主要转折加。');
    if (avgSent > 42) addDed(dStruct, 'S7', '平均句长 > 42 字', 12, Math.round(avgSent) + ' 字', '≤ 42 字', '', '把最长的句子在逗号处断开，一句只说一件事。');
    if (longSentRatio > 0.15) addDed(dStruct, 'S8', '长句(>55字)占比 > 15%', 10, `${longSentN}/${allSents.length}（${(longSentRatio * 100).toFixed(0)}%）`, '≤ 15%', '', '把超过 55 字的长句拆成两句。');

    /* ---------- D4 具体信息密度（权重 20） ---------- */
    const dDensity = newDim('density', '具体信息密度', SCORE_WEIGHTS.density);
    dDensity.evidence.push(`实测：数字 ${numberCount}、时间词 ${timeHits}、人物场景词 ${personHits}、引号原话 ${quoteHits}、举例词 ${exampleHits} → 合计 ${concreteTotal} 处 ≈ ${concreteRate} 处/千字；命中类型 ${typeHit.length}/5（${typeHit.map((x) => x[0]).join('、') || '无'}）；大词 ${bigCount} 次 ≈ ${bigRate} 次/千字`);
    if (totalChars < 200) addDed(dDensity, 'D1', '正文不足 200 字，统计样本不足', 30, Math.round(totalChars) + ' 字', '≥ 200 字', '', '正文太短，统计容易失真；写够 200 字再看这项。');
    if (typeHit.length < 2) addDed(dDensity, 'D2', '具体要素命中类型 < 2 类（数字/时间词/人物场景词/原话/举例）', 25, typeHit.length + ' 类', '≥ 2 类', '', '补数字、时间、原话、具体的人或动作，别整篇只有概括。');
    else if (typeHit.length === 2) addDed(dDensity, 'D3', '具体要素命中类型 = 2 类', 10, '2 类', '≥ 3 类', '', '再补一类可验证信息：原话、时间或一个具体场景。');
    if (concreteRate < 6) addDed(dDensity, 'D4', '具体要素密度 < 6 处/千字', 25, concreteRate + ' 处/千字', '≥ 20 处/千字为 0 扣；6–12 扣 12；12–20 扣 5', '', '每 300 字至少放一个能验证的东西：数字、时间、原话、具体的人或动作。');
    else if (concreteRate < 12) addDed(dDensity, 'D4', '具体要素密度 6–12 处/千字', 12, concreteRate + ' 处/千字', '≥ 20 处/千字', '', '每 300 字至少放一个能验证的东西：数字、时间、原话、具体的人或动作。');
    else if (concreteRate < 20) addDed(dDensity, 'D4', '具体要素密度 12–20 处/千字', 5, concreteRate + ' 处/千字', '≥ 20 处/千字', '', '细节勉强够用，可以再补一个具体场景或原话。');
    if (bigCount >= 2 && bigRate > 5) addDed(dDensity, 'D5', '大词密度 > 5 次/千字', 12, bigRate + ' 次/千字（' + bigHits.slice(0, 3).map((h) => h.word).join('、') + '）', '≤ 5 次/千字', bigHits.slice(0, 3).map((h) => h.word).join('、'), '把「价值 / 意义 / 答案」这类大词换成具体动作、数字或场景。');
    else if (bigCount >= 2 && bigRate > 3) addDed(dDensity, 'D6', '大词密度 3–5 次/千字', 6, bigRate + ' 次/千字（' + bigHits.slice(0, 3).map((h) => h.word).join('、') + '）', '≤ 3 次/千字', bigHits.slice(0, 3).map((h) => h.word).join('、'), '把「价值 / 意义 / 答案」这类大词换成具体动作、数字或场景。');
    const dupRatio = normSents.length ? dupSents / normSents.length : 0;
    if (normSents.length >= 4 && dupRatio > 0.1) addDed(dDensity, 'D7', '重复句（去标点后 ≥8 字且完全相同）占比 > 10%', 15, `${dupSents}/${normSents.length}（${(dupRatio * 100).toFixed(0)}%）`, '≤ 10%', '', '删掉重复出现的句子。');
    if (totalChars > 4000) addDed(dDensity, 'D8', '全文 > 4000 字', 5, Math.round(totalChars) + ' 字', '≤ 4000 字', '', '篇幅过长，考虑拆成两篇或删掉重复论证。');

    /* ---------- D5 语言干净（权重 15） ---------- */
    const dClean = newDim('clean', '语言干净', SCORE_WEIGHTS.clean);
    dClean.evidence.push(`实测：行话/套话 ${aiCount} 次、套话起句段 ${starterHits.length}/${nP}、填充词 ${fillerCount} 次（${fillerRate} 次/千字）、破折号 ${dashCount} 次、连续三段字数近似 ${parallel} 组、连续感叹/问号 ${repeatPunc} 处；参考（不计分）：第一人称「我」${firstPerson} 次`);
    if (aiCount) addDed(dClean, 'C1', '行话/套话命中，每次扣 6，上限 30', Math.min(30, aiCount * 6), aiCount + ' 次（' + aiHits.slice(0, 4).map((h) => h.word + '×' + h.count).join('、') + '）', '0 次', aiHits.slice(0, 4).map((h) => h.word).join('、'), `删掉「${aiHits[0].word}」这类行话，换成一个具体动作或数字：谁做了什么，结果是多少。`);
    if (starterHits.length >= 2 && starterHits.length / nP > 0.25) addDed(dClean, 'C2', '套话连接词起句的段落 > 25% 且 ≥ 2 段', 15, `${starterHits.length}/${nP} 段`, '≤ 25%', starterHits.slice(0, 3).map((b) => b.text.slice(0, 8)).join(' / '), '删掉「首先 / 其次 / 此外 / 综上所述」这类起句，直接接事实。');
    if (fillerCount > Math.max(5, totalChars / 160)) addDed(dClean, 'C3', '填充词/口头禅偏多', 10, `${fillerCount} 次（阈值 ${Math.round(Math.max(5, totalChars / 160))} 次）`, '≤ 5 次或 ≤ 1 次/160 字', '', '删掉多余的「其实 / 就是 / 然后 / 感觉」。');
    if (dashCount > Math.max(3, totalChars / 450)) addDed(dClean, 'C4', '破折号偏多', 8, `${dashCount} 次（阈值 ${Math.round(Math.max(3, totalChars / 450))} 次）`, '≤ 3 次或 ≤ 1 次/450 字', '', '破折号留 1–2 处就够，其余改成逗号或句号。');
    if (parallel >= 1) addDed(dClean, 'C5', '连续三段字数几乎相同（最短/最长 > 0.82），每组扣 4，上限 12', Math.min(12, parallel * 4), parallel + ' 组', '0 组', '', '刻意打破整齐：该短的段砍到一句话，该长的段展开细节。');
    if (repeatPunc) addDed(dClean, 'C6', '连续感叹号/问号（如「！！」「？？」）', 5, repeatPunc + ' 处', '0 处', '', '去掉重复标点，一个感叹号已经够重。');
    if (clicheCount) addDed(dClean, 'C7', '书面语/公文套话命中，每次扣 4，上限 12', Math.min(12, clicheCount * 4), clicheCount + ' 次（' + clicheHits.slice(0, 4).map((h) => h.word + '×' + h.count).join('、') + '）', '0 次', clicheHits.slice(0, 4).map((h) => h.word).join('、'), `删掉「${clicheHits[0].word}」这类公文腔，直接说事。`);
    if (connectorParas.length >= 3) addDed(dClean, 'C8', '≥ 3 段以连接词（其实/所以/而且/但是/因为）起句', 4, connectorParas.length + ' 段', '≤ 2 段', connectorParas.slice(0, 3).map((b) => b.text.slice(0, 8)).join(' / '), '删掉段首的连接词，让上一段自然接下一段。');
    if (summaryEnders.length >= 2) addDed(dClean, 'C9', '≥ 2 段以总结句收尾（由此可见/总之/说到底）', 3, summaryEnders.length + ' 段', '≤ 1 段', summaryEnders.slice(0, 2).map((b) => b.text.slice(-10)).join(' / '), '段末别总结，把话停在具体事实或判断上。');
    if (triadCount >= 2) addDed(dClean, 'C10', '三连排比句式（不仅…而且 / 一方面…另一方面）≥ 2 处', 3, triadCount + ' 处', '≤ 1 处', '', '排比留一处就够，其余拆成短句。');
    if (softAbsCount) addDed(dClean, 'C11', '软性绝对化词（唯一/顶级/极致等）提示', Math.min(3, softAbsCount), softAbsCount + ' 次（' + softAbsHits.slice(0, 4).map((h) => h.word + '×' + h.count).join('、') + '）', '叙事可用；广告文案改为可验证表述', softAbsHits.slice(0, 3).map((h) => h.word).join('、'), '叙事里可以留，带货/广告文案里换成可验证的说法（具体数字、条件、适用人群）。');

    /* ---------- D6 结尾（权重 10） ---------- */
    const dEnding = newDim('ending', '结尾', SCORE_WEIGHTS.ending);
    endingInfo.deductions.forEach((x) => addDed(dEnding, x.code, x.rule, x.deduct, x.actual, x.threshold, x.evidence, x.tip));
    dEnding.evidence.push(`实测：结尾 ${endingInfo.len} 字；类型标签 ${endingInfo.types.join(' / ')}（标签不计分）`);

    /* ---------- D7 排版与合规（权重 10） ---------- */
    const dLayout = newDim('layout', '排版与合规', SCORE_WEIGHTS.layout);
    let gi = 0;
    layout.items.forEach((it) => {
      if (it.deduct > 0) { gi++; addDed(dLayout, 'G' + gi, it.msg, it.deduct, it.msg, '0 条', '', it.msg); }
    });
    const infoTips = layout.items.filter((it) => it.deduct === 0 && it.level !== 'ok').length;
    dLayout.evidence.push(`实测：排版/合规扣分项 ${layout.items.filter((it) => it.deduct > 0).length} 条，扣 ${layout.penalty} 分；另有 ${infoTips} 条不计分建议`);

    const dims = [dTitle, dOpen, dStruct, dDensity, dClean, dEnding, dLayout].map(finalizeDim);
    const total = clamp(dims.reduce((a, d) => a + d.score * d.weight / 100, 0), 0, 100);
    const grade = GRADE_TABLE.find((g) => total >= g.min);
    const weightedCut = dims.map((d) => ({ label: d.label, cut: Math.round(d.deduct * d.weight) / 100 })).sort((a, b) => b.cut - a.cut);

    /* ---------- 扣分明细（按加权扣分从大到小） ---------- */
    const audit = [];
    dims.forEach((d) => d.deductions.forEach((x) => audit.push({
      dim: d.label, weight: d.weight, code: x.code, rule: x.rule, deduct: x.deduct,
      weighted: Math.round(x.deduct * d.weight) / 100, actual: x.actual, threshold: x.threshold, evidence: x.evidence,
    })));
    audit.sort((a, b) => b.weighted - a.weighted);
    method.rulesHit = audit.length;

    /* ---------- 逐段评价（同一套规则：100 起扣，逐条列明） ---------- */
    const sections = [];
    let pIdx = 0, hIdx = 0, lastPSec = null;
    for (let bi = 0; bi < blocks.length; bi++) {
      const b = blocks[bi];
      if (b.type === 'hr' || b.type === 'img') continue;
      if (b.type === 'h1' || b.type === 'h2' || b.type === 'h3') {
        hIdx++;
        const text = b.text || '';
        const len = cjkLen(text);
        const sec = { kind: 'h', label: '小标题' + hIdx, text, chars: Math.round(len), score: 100, issues: [], sugg: [], penalties: [] };
        const ded = (code, name, deduct, actual, sug) => { sec.penalties.push({ code, rule: name, deduct, actual }); sec.issues.push(`${name}（${actual}）−${deduct}`); sec.score -= deduct; if (sug) sec.sugg.push(sug); };
        if (len > 22) ded('H1', '小标题偏长', 10, `${Math.round(len)} 字 > 22`, `压到 12 字以内，只留一个信息点：「${text.slice(0, 14)}…」`);
        const hw = uniq([...collectHits(text, AI_WORDS).map((h) => h.word), ...collectHits(text, BIG_WORDS).map((h) => h.word)]);
        if (hw.length) ded('H2', '小标题含行话/大词', 8, hw.slice(0, 2).join('、'), '小标题用具体的动作或名词，不用抽象大词');
        sec.score = clamp(sec.score, 0, 100);
        if (!sec.issues.length) sec.sugg.push('未触发扣分规则，可保留');
        sections.push(sec);
        continue;
      }
      const text = (b.type === 'ul' || b.type === 'ol') ? b.items.join('；') : b.text;
      pIdx++;
      const len = cjkLen(text);
      const sents = splitSentences(text);
      const pAvgSent = sents.length ? len / sents.length : len;
      const sec = { kind: b.type === 'quote' ? 'quote' : 'p', label: 'P' + pIdx, paraIndex: pIdx, text, chars: Math.round(len), score: 100, issues: [], sugg: [], penalties: [] };
      const ded = (code, name, deduct, actual, sug) => { const d = Math.max(1, Math.round(deduct)); sec.penalties.push({ code, rule: name, deduct: d, actual }); sec.issues.push(`${name}（${actual}）−${d}`); sec.score -= d; if (sug) sec.sugg.push(sug); };
      if (len > 160) {
        const cut = Math.min(22, 8 + (len - 160) / 10);
        const sp = findSplitPoint(text);
        ded('P1', '段落偏长', cut, `约 ${Math.round(len)} 字 > 160`, `在“${sp}…”前拆成两段，每段 60–120 字`);
      } else if (len < 16 && paras.length > 1) {
        ded('P2', '段落过短', 8, `约 ${Math.round(len)} 字 < 16`, '要么并到上一段，要么补一句具体信息（谁、何时、做了什么）');
      }
      const pAi = collectHits(text, AI_WORDS);
      const pBig = collectHits(text, BIG_WORDS);
      const starter = AI_STARTERS.find((w) => text.startsWith(w));
      if (starter) ded('P3', '套话起句', 6, `「${starter}」`, `删掉「${starter}」，直接接上一段的事实`);
      if (pAi.length) {
        const ws = uniq(pAi.map((h) => h.word));
        const cnt = pAi.reduce((a, h) => a + h.count, 0);
        ded('P4', '行话/套话', Math.min(18, cnt * 6), `${cnt} 次：${ws.slice(0, 3).join('、')}`, `把「${ws[0]}」换成一个具体动作或数字：谁做了什么，结果是多少`);
      }
      const concrete = countNumberTokens(text) > 0 || TIME_WORDS.some((w) => text.includes(w)) || /[“「"]/.test(text) || PERSON_WORDS.some((w) => text.includes(w));
      if (pBig.length) {
        const d = pBig.reduce((a, h) => a + h.count, 0);
        const ws = uniq(pBig.map((h) => h.word)).slice(0, 3);
        if ((d >= 2 && !concrete) || (d >= 3 && !/\d/.test(text))) ded('P5', '大词无落点', 10, `${d} 次：${ws.join('、')}`, `把「${ws[0]}」落到一个具体场景或数字上，别停在概念里`);
      }
      if (!concrete && len > 70) ded('P6', '无可验证要素', 8, `${Math.round(len)} 字 > 70 且无数字/时间/原话/人物场景词`, '补一个看得见的细节：时间 + 地点 + 一个动作或一句原话');
      if (pAvgSent > 46) ded('P7', '长句多', 8, `平均 ${Math.round(pAvgSent)} 字 > 46`, '把最长的句子在逗号处断开，一句只说一件事');
      if ((text.match(/——/g) || []).length >= 2 && len > 90) ded('P8', '破折号偏多', 4, `${(text.match(/——/g) || []).length} 个`, '连续用破折号显得用力，留一处就够');
      if (pIdx <= 2) {
        const gm = text.match(/(在这个|当今|随着.{0,12}的|自古以来|众所周知|我们生活|每个人)/);
        if (gm) ded('P9', '开头偏宏大', 12, `「${gm[0]}」`, '删掉宏大背景，直接写一个具体的时间、场景或一句话');
      }
      sec.score = clamp(sec.score, 0, 100);
      if (!sec.issues.length) sec.sugg.push('未触发扣分规则，可保留');
      sections.push(sec);
      lastPSec = sec;
    }
    // 结尾维度里非长度类扣分，同步记到最后一段（长度已在 P1 计过，不重复）
    if (lastPSec && endingInfo.deductions.length) {
      let cut = 0;
      endingInfo.deductions.forEach((x) => {
        if (x.code === 'E1') return;
        lastPSec.penalties.push({ code: x.code, rule: x.rule, deduct: x.deduct, actual: x.actual });
        lastPSec.issues.push(`${x.rule}（${x.actual}）−${x.deduct}`);
        if (x.tip) lastPSec.sugg.push(x.tip);
        cut += x.deduct;
      });
      if (cut) { lastPSec.score = clamp(lastPSec.score - cut, 0, 100); if (lastPSec.issues.length) lastPSec.sugg = lastPSec.sugg.filter((s) => s !== '未触发扣分规则，可保留'); }
    }

    /* ---------- 最该先改的三件事（按扣分多少排序，不由人拍脑袋） ---------- */
    const fixes = [];
    const secDeduct = (s) => s.penalties.reduce((a, x) => a + x.deduct, 0);
    const worstSecs = sections.filter((s) => s.penalties.length && s.kind === 'p').sort((a, b) => secDeduct(b) - secDeduct(a)).slice(0, 2);
    for (const s of worstSecs) fixes.push({ where: `${s.label}（−${secDeduct(s)} 分）`, issue: s.issues[0], how: s.sugg[0] || '', quote: s.text.slice(0, 46) + (s.text.length > 46 ? '…' : '') });
    const dimsByLoss = dims.filter((d) => d.deductions.length).sort((a, b) => b.deduct * b.weight - a.deduct * a.weight);
    for (const d of dimsByLoss) {
      if (fixes.length >= 3) break;
      const x = d.deductions[0];
      fixes.push({ where: `全文 · ${d.label}（−${Math.round(d.deduct * d.weight / 100)} 分）`, issue: `[${x.code}] ${x.rule}；实测 ${x.actual}，阈值 ${x.threshold}，本维度扣 ${x.deduct} 分 × 权重 ${d.weight}%`, how: x.tip || d.tip || '', quote: x.evidence || '' });
    }
    if (!fixes.length) fixes.push({ where: '全文', issue: '可数规则未触发任何扣分', how: '按所选稿件类型的自检清单逐条人工核对（尤其是标题承诺是否在开头兑现、材料之间是否有真实联系）后再发。', quote: '' });

    let verdict;
    if (!audit.length) verdict = `全文约 ${Math.round(totalChars)} 字；七项检查未触发任何扣分，得 100 分。这只说明可数规则没有命中，不代表文章已经被证明写得好。`;
    else {
      const top = weightedCut[0];
      verdict = `全文约 ${Math.round(totalChars)} 字；命中 ${audit.length} 条扣分规则，加权合计 −${100 - total} 分，得 ${total} 分。扣分最多的是「${top.label}」（−${top.cut} 分）。`;
    }

    return {
      total, grade, verdict, dims, sections, fixes, titleInfo, endingInfo, layout, audit, method,
      stats: {
        chars: Math.round(totalChars), paragraphs: nP, sentences: allSents.length,
        avgSent: Math.round(avgSent), readMin: layout.readMin,
        digits: numberCount, aiCount, bigCount, concretes: concreteTotal, concreteRate,
        timeHits, personHits, quoteHits, fillerCount, dashCount, firstPerson,
        headings: headings.length, dupSents, starterParas: starterHits.length, clicheCount, softAbsCount,
      },
    };
  }
  /* ============================ 本地标题 / 结尾生成（无 API Key 兜底） ============================ */
  function genTitlesLocal(body) {
    const plain = stripMd(body);
    const rawSents = splitSentences(plain);
    const sents = rawSents.map((s) => s.replace(/[。！？!?；;，,]+$/, '').trim())
      .filter((s) => cjkLen(s) >= 8 && cjkLen(s) <= 28)
      .filter((s) => !/^(于是|后来|毕竟|而|但|但是|所以|因为|然后|接着|真正|那|这|一开始|比如|就像|结果|最后|首先|其实|另外|同时|不过|而且|并且|于)/.test(s))
      .filter((s) => !/[吗呢吧]$/.test(s));
    const kws = topKeywords(plain, 6);
    const nums = uniq(plain.match(/\d+(?:\.\d+)?(?:%|％|万|千|百|元|块|天|年|个月|小时|分钟|次|步|个|条|篇|倍)/g) || []);
    const out = [], seen = new Set();
    const push = (t, type) => {
      t = String(t || '').replace(/[\r\n]+/g, '').replace(/^[\s，,：:、]+|[\s，,：:、]+$/g, '').trim();
      const L = cjkLen(t);
      if (L < 7 || L > 30 || seen.has(t)) return;
      seen.add(t); out.push({ title: t, type, source: 'local' });
    };
    for (const s of sents) { if (/(不是|而是|其实|原来|你以为|才发现|才明白|才承认|才知道|直到|反而|却|并没有)/.test(s)) push(s, '反差句'); }
    for (const s of sents) { if (/\d/.test(s) || /[二两三四五六七八九十百千万半]+(?:个月|年|月|天|周|次|篇|倍)/.test(s)) push(s, '数字句'); }
    for (const s of sents.filter((x) => cjkLen(x) >= 10 && cjkLen(x) <= 24).slice(0, 4)) push(s, '原句');
    const goodKws = kws.filter((k) => cjkLen(k) >= 2 && !STOP_CHARS.test(k[0]) && !STOP_CHARS.test(k[k.length - 1]));
    for (const kw of goodKws.slice(0, 4)) {
      push(`关于${kw}，说点实话`, '关键词');
      push(`${kw}这件事，我想认真聊聊`, '关键词');
      const s = sents.find((x) => x.includes(kw) && cjkLen(x) <= 17 && !x.startsWith(kw));
      if (s) push(`${kw}：${s}`, '关键词');
      if (nums[0]) push(`${nums[0]}之后，我对${kw}有了新的理解`, '数字');
    }
    for (const kw of goodKws.slice(0, 2)) push(`为什么${kw}这件事，越说越说不清？`, '提问');
    const firstLine = (plain.split(/\n+/)[0] || '').trim().slice(0, 20);
    if (out.length < 6 && firstLine) push(firstLine, '开头句');
    return out.slice(0, 12);
  }

  function genEndingsLocal(body, title) {
    const plain = stripMd(body);
    const paras = plain.split(/\n+/).map((s) => s.trim()).filter(Boolean);
    const sents = splitSentences(plain).map((s) => s.replace(/[。！？!?；;]+$/, '').trim()).filter((s) => cjkLen(s) >= 10 && cjkLen(s) <= 34);
    const core = sents.find((s) => /(其实|不是.{1,14}而是|说到底|真正|无非|才发现|才明白)/.test(s)) || sents[sents.length - 1] || '';
    const kw = topKeywords(plain, 2)[0] || (title ? title.replace(/[：:，,。？?！!]/g, '').slice(0, 10) : '这件事');
    const firstCue = (splitSentences(paras[0] || '')[0] || '').replace(/[。！？!?]+$/, '').slice(0, 26);
    const out = [];
    if (core) out.push({ style: '回扣式', text: `写到这里，再回到开头${firstCue ? `那句“${firstCue}”` : '那个问题'}——${core}。这大概就是${kw}给我的答案。` });
    out.push({ style: '提问式', text: `关于${kw}，你现在是怎么想的？如果这篇文章让你想起某个具体的瞬间，欢迎在评论区讲一讲。` });
    out.push({ style: '留白式', text: `关于${kw}，先写到这里。剩下的，留给下一次真正遇到的时候再去验证。` });
    if (core) out.push({ style: '收束式', text: `说到底，${core}。别的，都可以慢慢来。` });
    return out;
  }

  /* ============================ 稿件类型 + 自检清单（每种类型 8 条） ============================ */
  const PROFILES = [
    {
      id: 'essay', label: '随笔 / 杂感', desc: '写自己的一件事、一个念头',
      list: [
        '全文只抓一个具体矛盾，不堆热点、不写宏大叙事',
        '材料之间有真实联系，不是靠“都在变化”之类的说法硬串',
        '写清自己此刻的判断、依据、犹豫和不确定，不假装想明白了',
        '不编造亲身经历；没有真实体验就换角度，不用“我当时怎样”凑内容',
        '标题的承诺在开头尽快兑现，正文要给出新的理解或可操作的判断过程',
        '不先定结论再找材料；避开整齐分段、排比、强行升华和正确废话',
        '想清楚读者为什么要继续读、收藏或转发，但不为数据硬求互动',
        '如果只是流程完整、内容没立住，直接指出问题并继续改，不用“整体还行”掩盖',
      ],
    },
    {
      id: 'opinion', label: '观点 / 评论', desc: '对一件事、一个现象表态',
      list: [
        '开头 200 字内亮明要评的这件事，不先铺时代背景',
        '核心观点一句话能说清，并且全文只围绕这一句展开',
        '每个分论点至少配一个事实、数据或可核实的例子，不只讲道理',
        '主动写出反方最强的一点并回应，不立稻草人',
        '区分事实、推测和你的判断，不把推测写成定论',
        '引用他人观点 / 数据标清来源与时间，不编造出处',
        '结论不过度外推：个案只说个案，别一句话否定所有人',
        '检查标题是否比正文更绝对（标题党），不一致就改标题',
      ],
    },
    {
      id: 'howto', label: '干货 / 教程', desc: '教人做成一件事的步骤文',
      list: [
        '开头说清读者看完能做成什么、适合谁看',
        '步骤有先后顺序，每一步是一个可执行的动作，不是原则',
        '每步标出所需时间 / 工具 / 成本或前置条件',
        '关键处给一个具体例子或数字（做之前 → 做之后）',
        '写出最容易踩的 1–2 个坑，以及怎么判断自己踩了',
        '术语第一次出现时用一句大白话解释',
        '全文小标题是动作或结果（“先写标题”），不是抽象名词（“方法论”）',
        '结尾给一个今天就能做的第一步，或一张检查清单',
      ],
    },
    {
      id: 'story', label: '故事 / 叙事', desc: '有人物、有场景、有转折',
      list: [
        '第一段就出现人物 + 时间 + 一个具体场景（或一句原话）',
        '每个场景有可感知的细节：动作、物件、声音、对话，而不是概括',
        '冲突 / 转折清楚：谁想要什么、卡在哪、发生了什么变化',
        '时间线不跳来跳去；倒叙要给读者一个锚点',
        '人物说的话像人说的，不用书面语替人物发言',
        '不替读者总结“这个故事告诉我们”，把意思留在情节里',
        '结尾停在一个画面、动作或一句原话上，不强行升华',
        '检查人名、时间、地点前后一致，不出现前后矛盾',
      ],
    },
    {
      id: 'emotion', label: '情感 / 共鸣', desc: '写一种感受、一段关系',
      list: [
        '写的是具体的人和事，不是“我们都曾……”的泛泛人群',
        '情绪靠细节托出来（动作、物件、一句话），不靠形容词堆砌',
        '不教读者该怎么做、不替读者下结论',
        '至少有一个只有亲历者才写得出的细节',
        '标题给画面或一句话，不用“看哭了 / 扎心了”这类套路',
        '段落长短有呼吸，情绪最重的地方反而句子更短',
        '不把一段关系写成非黑即白的控诉或歌颂',
        '结尾克制：留白或回扣开头一个物件，不喊口号',
      ],
    },
    {
      id: 'sales', label: '种草 / 带货', desc: '推荐产品、活动或课程',
      list: [
        '开头 100 字内说清“为谁解决什么问题”，不先讲品牌故事',
        '每个卖点都对应一个具体使用场景或可验证事实',
        '不写绝对化用语（最、第一、100%、根治、永久），避免广告法风险',
        '不引导点赞 / 转发 / 集赞，避免诱导分享限制',
        '价格、规格、活动时间写清楚，不制造虚假紧迫感',
        '写一个真实局限 / 不适合谁，比一味夸更可信',
        '和同类相比只说可核实差异，不贬低竞品',
        '结尾给明确的下一步（怎么买 / 怎么用），不喊口号',
      ],
    },
  ];
  const DISCIPLINE = PROFILES[0].list;
  function disciplineFor(typeId) {
    const p = PROFILES.find((x) => x.id === typeId) || PROFILES[0];
    return p.list;
  }

  const SAMPLE = {
    title: '我花了三个月才承认：不是所有努力都值得坚持',
    body: `去年十月，我把一个做了三个月的栏目停掉了。

关掉后台的那一刻，我盯着那条几乎水平的阅读曲线看了很久。说不难受是假的。毕竟这三个月里，我几乎每天凌晨一点还在改标题。

一开始我以为问题出在标题上。于是我翻遍了同类账号，把那些阅读过万的文章拆成模板：悬念式、数字式、反差式，一个一个往自己头上套。

结果更糟。数据没起来，我写东西也越来越别扭——每写一句，都要先问自己：这像不像爆款？

后来是一位做内容的朋友点醒了我。她只问了一句：“你写的这些东西，自己愿意看完吗？”

我愣住了。那三个月里，我写了很多篇自己都不会点开的文章。

真正让我改变的，是停更之后的那两周。没有了日更的数字压力，我终于把之前收藏的几十篇旧文章重新读了一遍。我发现，那些真正被读者记住的，几乎都不是技巧最花哨的，而是作者真的有一件事想弄明白。

于是我重新开始写。不再先定标题，而是先问自己：这件事，我到底想清楚了哪一步？

阅读量没有立刻涨。但后台的留言变多了，有人说“你写的就是我最近的困惑”。

那天晚上我关掉电脑，第一次没有去看阅读数。

说到底，不是所有努力都值得坚持。值得坚持的，是那件让你愿意把一个问题想得更清楚的事。

你呢？最近有没有哪件事，是你咬着牙坚持、却越来越不像自己的？`,
  };

  /* ============================ 校对（常见错别字 / 标点误用，只提示不计分） ============================ */
  const TYPO_PAIRS = [
    ['即然', '既然'], ['按装', '安装'], ['必竟', '毕竟'], ['布署', '部署'], ['精减', '精简'], ['做为', '作为'],
    ['已后', '以后'], ['以经', '已经'], ['因该', '应该'], ['需知', '须知'], ['迫不急待', '迫不及待'], ['再接再励', '再接再厉'],
    ['一如继往', '一如既往'], ['默守成规', '墨守成规'], ['走头无路', '走投无路'], ['谈笑风声', '谈笑风生'], ['金榜提名', '金榜题名'],
    ['不径而走', '不胫而走'], ['美仑美奂', '美轮美奂'], ['震憾', '震撼'], ['编缉', '编辑'], ['脉膊', '脉搏'], ['松驰', '松弛'],
    ['冒然', '贸然'], ['寒喧', '寒暄'], ['凑和', '凑合'], ['峻工', '竣工'], ['亲睐', '青睐'], ['修茸', '修葺'], ['座落', '坐落'],
    ['幅射', '辐射'], ['气慨', '气概'], ['膺品', '赝品'], ['既使', '即使'], ['相形见拙', '相形见绌'], ['惹事生非', '惹是生非'],
    ['直接了当', '直截了当'], ['兴高彩烈', '兴高采烈'], ['无精打彩', '无精打采'], ['情不自尽', '情不自禁'], ['不厌其繁', '不厌其烦'],
    ['截止目前', '截至目前'], ['帐号', '账号'], ['登陆账号', '登录账号'], ['莫明其妙', '莫名其妙'], ['慢不经心', '漫不经心'],
  ];
  function proofread(body) {
    const plain = stripMd(body || '');
    const hits = [];
    const sample = (idx, len) => plain.slice(Math.max(0, idx - 10), Math.min(plain.length, idx + len + 10)).replace(/\n+/g, ' ');
    for (const [wrong, right] of TYPO_PAIRS) {
      let idx = plain.indexOf(wrong), c = 0, first = -1;
      while (idx !== -1) { if (first < 0) first = idx; c++; idx = plain.indexOf(wrong, idx + wrong.length); }
      if (c) hits.push({ type: '错别字 / 表述', wrong, right, count: c, sample: sample(first, wrong.length) });
    }
    const punc = [
      { re: /"[^"\n]{1,40}"/g, type: '标点', wrong: '英文双引号 " "', right: '中文引号 “ ”', hint: '中文正文里把英文双引号换成中文引号' },
      { re: /\.\.\./g, type: '标点', wrong: '三个英文点 ...', right: '省略号 ……', hint: '中文省略号是 6 个点：……' },
      { re: /--/g, type: '标点', wrong: '双连字符 --', right: '破折号 ——', hint: '中文破折号是 ——（两个 em 破折号）' },
      { re: /[\u4e00-\u9fa5],/g, type: '标点', wrong: '中文后跟半角逗号 ,', right: '，', hint: '中文正文用全角逗号' },
      { re: /[\u4e00-\u9fa5];/g, type: '标点', wrong: '中文后跟半角分号 ;', right: '；', hint: '中文正文用全角分号' },
      { re: /[\u4e00-\u9fa5]\?/g, type: '标点', wrong: '中文后跟半角问号 ?', right: '？', hint: '中文正文用全角问号' },
      { re: /[\u4e00-\u9fa5]!/g, type: '标点', wrong: '中文后跟半角叹号 !', right: '！', hint: '中文正文用全角叹号' },
    ];
    for (const it of punc) {
      const ms = plain.match(it.re) || [];
      if (ms.length) hits.push({ type: it.type, wrong: it.wrong, right: it.right, count: ms.length, hint: it.hint, sample: ms[0] });
    }
    return { hits, total: hits.reduce((a, h) => a + h.count, 0) };
  }

  /* ============================ 摘要候选（公众号摘要 ≤120 字，客观检查） ============================ */
  function scoreDigest(digest, body) {
    const d = String(digest || '').trim();
    const len = cjkLen(d);
    const plain = stripMd(body || '');
    const dims = [];
    const add = (code, rule, deduct, actual, threshold) => { if (deduct) dims.push({ code, rule, deduct, actual, threshold }); };
    add('X1', '摘要字数不在 40–120 字', (len < 40 || len > 120) ? 20 : 0, len + ' 字', '40–120 字');
    const ov = titleOverlap(d, plain);
    add('X2', '摘要与正文二连字重合 < 4（疑似脱离原文）', ov < 4 ? 25 : 0, '重合 ' + ov + ' 处', '≥ 4 处');
    const concrete = countNumberTokens(d) > 0 || /[“「"]/.test(d) || TIME_WORDS.some((w) => d.includes(w)) || PERSON_WORDS.some((w) => d.includes(w));
    add('X3', '摘要里没有具体要素（数字/时间/原话/人物场景）', concrete ? 0 : 15, concrete ? '有' : '0 项', '≥ 1 项');
    const clickbait = collectHits(d, TITLE_CLICKBAIT);
    const bang = (d.match(/[！!]/g) || []).length;
    add('X4', '摘要含夸张词或感叹号', (clickbait.length ? 15 : 0) + (bang ? 10 : 0), (clickbait.length ? clickbait.map((h) => h.word).join('、') : '无夸张词') + ' / 感叹号 ' + bang + ' 个', '0');
    const cut = Math.min(100, dims.reduce((a, x) => a + x.deduct, 0));
    return { score: 100 - cut, len, checks: dims };
  }
  function genDigests(body, title) {
    const plain = stripMd(body || '');
    const paras = plain.split(/\n+/).map((s) => s.trim()).filter(Boolean);
    if (!paras.length) return [];
    const sents = splitSentences(plain).map((s) => s.replace(/[。！？!?；;]+$/, '').trim()).filter((s) => cjkLen(s) >= 8);
    const judge = sents.find((s) => JUDGE_RE.test(s)) || '';
    const numSent = sents.find((s) => countNumberTokens(s) > 0) || '';
    const first = sents[0] || '';
    const kws = topKeywords(plain, 3);
    const compose = (starters, max) => {
      const picked = [];
      for (const x of starters) { if (!x || picked.includes(x)) continue; picked.push(x); if (cjkLen(picked.join('。')) >= 46) break; }
      let t = picked.join('。');
      if (cjkLen(t) > max) t = t.slice(0, max - 1);
      t = t.replace(/[，,、；;：:\s]+$/, '');
      return t ? t + '。' : '';
    };
    const out = [];
    const push = (text, kind) => { text = String(text || '').trim(); if (!text || out.some((x) => x.text === text)) return; if (cjkLen(text) < 8) return; out.push({ text, kind }); };
    const second = sents[1] || '';
    const last = sents[sents.length - 1] || '';
    const cands = [
      ['开头 + 判断句', compose([first, judge, numSent, second], 118)],
      [numSent ? '数字句 + 判断句' : '第二句 + 判断句', compose([numSent || second || last, judge, first], 118)],
      ['关键词', kws.length ? compose([first, '围绕' + kws.slice(0, 2).join('和') + '，' + (judge || '这篇给了一个具体判断')], 118) : ''],
      ['结尾句 + 判断句', compose([last && last !== first ? last : second, judge || first], 118)],
      ['开头 + 结尾', compose([first, last && last !== first ? last : second], 118)],
    ];
    for (const [kind, text] of cands) { push(text, kind); if (out.length >= 3) break; }
    return out.slice(0, 3).map((x) => Object.assign(x, scoreDigest(x.text, body)));
  }


  /* ============================ 发布包元信息（标签 / 首评 / 转发语 草稿，全部来自正文抽词，可人工改） ============================ */
  function genPublishMeta(body, title) {
    const plain = stripMd(body || '');
    const paras = plain.split(/\n+/).map((s) => s.trim()).filter(Boolean);
    const sents = splitSentences(plain).map((s) => s.replace(/[。！？!?；;]+$/, '').trim()).filter((s) => cjkLen(s) >= 10);
    const tags = topKeywords(plain, 5).slice(0, 3);
    const judge = sents.find((s) => JUDGE_RE.test(s)) || sents[0] || '';
    const first = sents[0] || '';
    const shortJudge = judge.length > 42 ? judge.slice(0, 42) + '…' : judge;
    const shareTpl = [
      { kind: '态度型', text: (title ? title + '。' : '') + (shortJudge || '这篇把一件事说清楚了。') },
      { kind: '转给朋友型', text: '如果你也在纠结这件事，可以看看这篇：' + (title || shortJudge || '一篇讲清判断方法的文章') },
    ];
    const commentTpl = title && /[？?]/.test(title)
      ? '你怎么看「' + title.replace(/[？?]/g, '') + '」？说说你的经历。'
      : '你遇到过类似的事吗？评论区说说你的做法。';
    return { tags, shareTpl, comment: commentTpl, firstSentence: first };
  }

  return {
    THEMES, THEME_ORDER, DISCIPLINE, PROFILES, disciplineFor, SAMPLE, proofread, scoreDigest, genDigests, genPublishMeta, AI_EXTRA, CLICHE_WORDS, ABSOLUTE_WORDS, SOFT_ABS_WORDS,
    cjkLen, stripMd, splitSentences, parseBlocks, renderArticle, renderFullHtml,
    smartFormat, layoutCheck, scoreTitle, analyzeEnding, analyze,
    genTitlesLocal, genEndingsLocal, topKeywords, titleOverlap,
  };
})();