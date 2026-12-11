// ============================================================
// 章程解析器
// 从章程文字里提取：赛程节点（轮次 / 日期 / 时间 / 对手）、评分规则
// 纯函数，不依赖 DOM，方便单独跑测试
// ============================================================
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SfParser = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  // 把全角数字/标点折成半角，便于统一匹配
  function normalize(text) {
    return String(text == null ? '' : text)
      .replace(/[\uFF10-\uFF19]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/[\uFF1A]/g, ':')
      .replace(/[\uFF0C]/g, ',')
      .replace(/[\uFF1B]/g, ';')
      .replace(/\u3000/g, ' ')
      .replace(/\r/g, '\n');
  }

  // 轮次词表：长词优先，避免「半决赛」被当成「决赛」
  var STAGE_WORDS = [
    { re: /四分之一决赛|1\s*\/\s*4\s*决赛|八强赛|8\s*进\s*4/g, name: '四分之一决赛' },
    { re: /半决赛|4\s*进\s*2|四强赛/g, name: '半决赛' },
    { re: /季军赛|三、四名决赛|三四名决赛/g, name: '季军赛' },
    { re: /决赛/g, name: '决赛' },
    { re: /复赛第\s*([一二三四五1-5])\s*轮|复赛\s*第\s*([一二三四五1-5])\s*轮/g, name: '复赛第 {n} 轮', capture: true },
    { re: /复赛/g, name: '复赛' },
    { re: /小组赛|分组赛|小组阶段|小组循环/g, name: '小组赛' },
    { re: /初赛|预赛|首轮/g, name: '初赛' },
    { re: /第\s*([一二三四五1-5])\s*轮/g, name: '第 {n} 轮', capture: true }
  ];
  var CN_NUM = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5 };

  // 找出所有日期，返回 { index, end, iso }
  function findDates(text) {
    var out = [];
    var re1 = /(20\d{2})\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})\s*日?/g;
    var m;
    while ((m = re1.exec(text))) {
      out.push({ index: m.index, end: m.index + m[0].length, iso: mkISO(+m[1], +m[2], +m[3]) });
    }
    // 没写年份的「12月6日」：默认今年。只有「确实已经过去好几个月」才顺延到明年。
    // 不能只看月份：12 月导本赛季章程时，11 月 1 日会被算成明年的 11 月 1 日，整整错一年。
    var PAST_KEEP_DAYS = 120;
    var re2 = /(?:^|[^\d年./-])(\d{1,2})\s*月\s*(\d{1,2})\s*日/g;
    while ((m = re2.exec(text))) {
      var idx = m.index + m[0].indexOf(m[1]);
      if (out.some(function (d) { return Math.abs(d.index - idx) < 8; })) continue;  // 已被带年份的覆盖
      var now = new Date();
      var mo = +m[1], day = +m[2];
      var year = now.getFullYear();
      var guess = new Date(year, mo - 1, day);
      if (guess < now && (now - guess) / 86400000 > PAST_KEEP_DAYS) year += 1;
      out.push({ index: idx, end: idx + (m[1] + '月' + m[2] + '日').length, iso: mkISO(year, mo, day) });
    }
    return out.sort(function (a, b) { return a.index - b.index; });
  }

  function mkISO(y, m, d) {
    if (m < 1 || m > 12 || d < 1 || d > 31) return '';
    return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }

  // 就近取时间：优先「14:00」「14点」「14点半」
  function findTime(text, from, to) {
    var seg = text.slice(from, to);
    var m = seg.match(/(\d{1,2})\s*[:：]\s*(\d{2})/);
    if (m) {
      var h = +m[1], mi = +m[2];
      if (h <= 24 && mi < 60) return String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0');
    }
    m = seg.match(/(\d{1,2})\s*点\s*(半|(\d{1,2})\s*分)?/);
    if (m) {
      var hh = +m[1];
      var mm = m[2] === '半' ? 30 : (m[3] ? +m[3] : 0);
      if (hh <= 24 && mm < 60) return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
    }
    return '';
  }

  function findOpponent(text, from, to) {
    var seg = text.slice(from, to);
    var m = seg.match(/(?:对阵|对手\s*[:：]?|迎战|vs\.?\s*)\s*([^\s,;。、]{2,24})/i);
    return m ? m[1].replace(/[（(].*?[)）]/g, '').trim() : '';
  }

  // 取某位置所在的行范围（章程常是一行一个轮次，跨行取值会串到邻行）
  function lineBounds(text, idx) {
    var s = text.lastIndexOf('\n', Math.max(0, idx - 1)) + 1;
    var e = text.indexOf('\n', idx);
    if (e < 0) e = text.length;
    return [s, e];
  }

  // 从某位置往后取下一行（没有下一行就返回 null）
  function nextLine(text, from) {
    var e = text.indexOf('\n', from);
    if (e < 0) return null;
    var s = e + 1;
    if (s >= text.length) return null;
    var e2 = text.indexOf('\n', s);
    if (e2 < 0) e2 = text.length;
    return [s, e2];
  }

  // 同一行里的复合写法要合成一个节点。
  // 「小组赛第一轮」会被两条正则分别命中（小组赛 / 第 1 轮），
  // 不合成的话一行拆成两个节点：前一个把日期抢走，后一个只剩空日期。
  function mergeLineHits(text, hits) {
    var out = [];
    hits.forEach(function (h) {
      var prev = out[out.length - 1];
      if (prev && lineBounds(text, prev.index)[0] === lineBounds(text, h.index)[0]) {
        var gap = text.slice(prev.end, h.index).trim();
        var isContainer = /^(小组赛|复赛|初赛)$/.test(prev.name);
        var isRound = /^第 \d+ 轮$/.test(h.name);
        if (isContainer && isRound && gap === '') {
          prev.name = prev.name + h.name;   // 小组赛 + 第 1 轮 → 小组赛第 1 轮
          prev.end = h.end;
          return;
        }
        // 同一行出现两个互不相干的轮次词：留更具体的那个
        if (h.name.length > prev.name.length) out[out.length - 1] = h;
        return;
      }
      out.push(h);
    });
    return out;
  }

  // 主函数：提取赛程节点
  function extractStages(rawText) {
    var text = normalize(rawText);
    var dates = findDates(text);

    // 收集所有轮次词出现位置
    var hits = [];
    STAGE_WORDS.forEach(function (w) {
      var re = new RegExp(w.re.source, 'g');
      var m;
      while ((m = re.exec(text))) {
        // 「半决赛」里的「决赛」不算决赛：已被前面的词覆盖就跳过
        var covered = hits.some(function (h) {
          return m.index >= h.index && m.index < h.end;
        });
        if (covered) continue;
        var name = w.name;
        if (w.capture) {
          var n = CN_NUM[m[1] || m[2] || ''] || '';
          name = name.replace('{n}', String(n));
        }
        hits.push({ index: m.index, end: m.index + m[0].length, name: name });
      }
    });
    hits.sort(function (a, b) {
      if (a.index !== b.index) return a.index - b.index;
      return b.end - a.end;
    });
    hits = mergeLineHits(text, hits);

    // 哪些行里已经有轮次词：这些行的日期归自己，不能被别的行借走
    var hitLines = {};
    hits.forEach(function (h) { hitLines[lineBounds(text, h.index)[0]] = true; });

    var usedDate = {};
    var nodes = hits.map(function (h, i) {
      var lb = lineBounds(text, h.index);
      // 日期配对：先找同一行；同一行没有，才在前后窗口里找「不含轮次词的行」。
      // 否则上一行的日期会被下一行的轮次抢走，对手也跟着从上一行串进来。
      var cand = dates.filter(function (d) {
        if (usedDate[d.index]) return false;
        var dlb = lineBounds(text, d.index);
        if (dlb[0] === lb[0]) return true;
        if (hitLines[dlb[0]]) return false;
        return d.index >= h.index - 40 && d.index <= h.end + 80;
      }).sort(function (a, b) {
        var sa = lineBounds(text, a.index)[0] === lb[0] ? 0 : 1;
        var sb = lineBounds(text, b.index)[0] === lb[0] ? 0 : 1;
        if (sa !== sb) return sa - sb;
        return Math.abs(a.index - h.end) - Math.abs(b.index - h.end);
      });
      var d = cand[0];
      if (d) usedDate[d.index] = true;

      // 时间与对手只在本行找；日期在另一行时，再去日期那行找一次
      var seg = text.slice(lb[0], lb[1]);
      var time = findTime(seg, 0, seg.length);
      var opponent = findOpponent(seg, 0, seg.length);
      if (d) {
        var dlb2 = lineBounds(text, d.index);
        if (dlb2[0] !== lb[0]) {
          var dseg = text.slice(dlb2[0], dlb2[1]);
          if (!time) time = findTime(dseg, 0, dseg.length);
          if (!opponent) opponent = findOpponent(dseg, 0, dseg.length);
        }
      }

      // 有的章程把「对阵 X」单独写在日期下面一行：往下再看两行，
      // 碰到下一个轮次词就停（否则「对阵」会从下一场串过来）
      if (!opponent) {
        var from = d ? lineBounds(text, d.index)[1] : lb[1];
        for (var k = 0; k < 2; k++) {
          var nl = nextLine(text, from);
          if (!nl || hitLines[nl[0]]) break;
          var nseg = text.slice(nl[0], nl[1]);
          opponent = findOpponent(nseg, 0, nseg.length);
          if (opponent) break;
          from = nl[1];
        }
      }

      return {
        name: h.name,
        date: d ? d.iso : '',
        time: time,
        opponent: opponent || '待定',
        venue: '',
        order: i
      };
    });

    // 同名轮次只留一个
    var seen = {};
    nodes = nodes.filter(function (n) {
      if (seen[n.name]) return false;
      seen[n.name] = true;
      return true;
    });

    // 有日期的按日期排，没日期的排在后
    nodes.sort(function (a, b) {
      if (a.date && b.date) return a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
      if (a.date) return -1;
      if (b.date) return 1;
      return a.order - b.order;
    });
    nodes.forEach(function (n) { delete n.order; });
    return nodes;
  }

  // ---------- 补充截图里常见的信息（会议号 / 密码 / 场地）----------
  // 真实场景里这些细节往往只在微信截图上，文件版章程反而没有
  function extractMeeting(rawText) {
    var text = String(rawText || '').replace(/\r/g, '\n');
    var out = { no: '', pwd: '', note: '' };

    // 823-116-905 / 823 116 905 / 会议号：823116905
    var m = text.match(/(?:会议\s*号|会议\s*ID|会议编号|腾讯会议|入会号|房间号)\s*[:：]?\s*([0-9][0-9\s\-]{6,20})/i);
    if (!m) m = text.match(/\b(\d{3}[\s-]\d{3}[\s-]\d{3})\b/);
    if (m) out.no = String(m[1]).replace(/\s+/g, '').trim();
    // 统一成 3-3-3 的写法，腾讯会议就是这个格式
    if (out.no) {
      var digits = out.no.replace(/\D/g, '');
      if (digits.length === 9) out.no = digits.slice(0, 3) + '-' + digits.slice(3, 6) + '-' + digits.slice(6);
    }

    var p = text.match(/(?:入会)?密码\s*[:：]?\s*(\d{3,8})/);
    if (p) out.pwd = p[1];

    var v = text.match(/(?:地点|场地|地址)\s*[:：]\s*([^\n，,。;；]{2,30})/);
    if (v) out.note = v[1].trim();

    return out;
  }

  // 评分规则：优先取带「票 / 分 / 占比」的完整句子；标题行（如「三、评判规则」）不算
  function extractScoring(rawText) {
    var text = normalize(rawText);
    var parts = text.split(/[。;；\n]/).map(function (s) { return s.trim(); }).filter(Boolean);
    var isHeading = function (s) {
      return /^[（(]?[一二三四五六七八九十\d]+[）)]?\s*[、.．:：]?\s*[^，,。]{0,8}$/.test(s) || s.length < 10;
    };
    // 先找既有评分关键词、又带具体口径（票 / 分 / %）的
    var hit = parts.find(function (s) {
      return !isHeading(s) && s.length <= 200 && /(评分|评判|打分|计分|票数|评委|得分)/.test(s) &&
        /(票|分|%|百分|占比|权重)/.test(s);
    });
    if (hit) return hit;
    // 退一步：只要含关键词且不是标题
    hit = parts.find(function (s) {
      return !isHeading(s) && s.length <= 200 && /(评分|评判|打分|计分|票数|评委|得分)/.test(s);
    });
    return hit || '';
  }

  // ---------- 赛制环节（辩位可视化用）----------
  var POS_MAP = { '一': '一辩', '二': '二辩', '三': '三辩', '四': '四辩', '1': '一辩', '2': '二辩', '3': '三辩', '4': '四辩' };
  var TYPE_WORDS = [
    { re: /自由辩论/, type: '自由辩论' },
    { re: /总结陈词|总结|结辩/, type: '总结' },
    { re: /质询|盘问/, type: '质询' },
    { re: /攻辩/, type: '攻辩' },
    { re: /驳论/, type: '驳论' },
    { re: /对辩|对话/, type: '对辩' },
    { re: /小结/, type: '小结' },
    { re: /立论|陈词/, type: '立论' }
  ];

  // 从一行里取时长：「3 分钟」「1分30秒」「90秒」
  function pickDuration(line) {
    var m = line.match(/(\d+(?:\.\d+)?)\s*分钟/);
    if (m) return { text: m[1] + ' 分钟', raw: m[0] };
    m = line.match(/(\d+)\s*分\s*(\d+)?\s*秒/);
    if (m) return { text: m[1] + '分' + (m[2] ? m[2] + '秒' : ''), raw: m[0] };
    m = line.match(/(\d+)\s*秒/);
    if (m) return { text: m[1] + ' 秒', raw: m[0] };
    return null;
  }

  // 提取赛制环节表：只认「有辩位或环节名 + 有时长」的行，宁少不乱
  function extractSegments(rawText) {
    var text = normalize(rawText);
    var lines = text.split('\n');
    var out = [];
    var seen = {};

    lines.forEach(function (raw) {
      if (out.length >= 30) return;
      var line = raw.trim();
      if (!line || line.length > 70) return;

      var dur = pickDuration(line);
      if (!dur) return;

      var side = '';
      var hasZheng = /正方/.test(line);
      var hasFan = /反方/.test(line);
      if (hasZheng && hasFan) side = '双';
      else if (hasZheng) side = '正';
      else if (hasFan) side = '反';

      var pos = '';
      if (/自由辩论|自由人|全员|全体/.test(line)) pos = '全员';
      else {
        var pm = line.match(/第?\s*([一二三四1234])\s*辩/);
        if (pm) pos = POS_MAP[pm[1]] || '';
      }

      var type = '';
      for (var i = 0; i < TYPE_WORDS.length; i++) {
        if (TYPE_WORDS[i].re.test(line)) { type = TYPE_WORDS[i].type; break; }
      }

      // 既没辩位也没环节类型，说明只是「时长说明」一类的句子，不要
      if (!type && !pos) return;
      if (pos === '全员' && !type) return;

      // 环节名：去掉序号与时长，去掉开头重复的持方词
      var name = line
        .replace(/^[（(]?\s*[\d一二三四五六七八九十]+\s*[）)]?\s*[、.．)）:：]?\s*/, '')
        .replace(dur.raw, '')
        .replace(/[，,。;；、\s]+$/, '')
        .replace(/^[，,。;；、\s]+/, '')
        .replace(/(各|每人|双方|每方)\s*$/, '')
        .trim();
      if (!name || name.length > 30) return;
      if (seen[name]) return;
      seen[name] = true;

      out.push({
        no: out.length + 1,
        seg: name,
        side: side || '双',
        pos: pos || '全员',
        dur: dur.text,
        type: type || '环节'
      });
    });

    // 少于 4 个环节的当作没解析出来，交给调用方沿用模板，避免半截表误导
    return out.length >= 4 ? out : [];
  }

  return {
    normalize: normalize,
    extractStages: extractStages,
    extractScoring: extractScoring,
    extractSegments: extractSegments,
    extractMeeting: extractMeeting
  };
});
