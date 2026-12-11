// ============================================================
// 空闲时间口语解析
// 真实场景里没人会填一张整齐的时间表，多半是一句话：
//   「除了周六晚上有课，其他时间都可以」
//   「周三下午不行，周日上午可以」
//   「12月5日 18:00-21:00」
// 这里把这类说法折成结构化时段：
//   { date, mode: 'free',   ranges: [{from,to}] }  → 这几段能来
//   { date, mode: 'except', except: [{from,to}] }  → 除这几段之外都能来
// 页面再把 except 展开成具体区间，跟别人的时段求交集。
// 纯本地规则，不联网、不调模型。
// ============================================================
(function (global) {
  'use strict';

  var DAY_FROM = '08:00';
  var DAY_TO = '22:30';
  var HORIZON = 21;          // 「其他时间都可以」最多铺到未来三周

  var WD = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 0, '天': 0, '末': 6 };

  // 时段词：真实对话里几乎只用这几个说法
  var PERIODS = [
    { re: /凌晨|清晨|早上|早晨|一早/, from: '07:00', to: '09:30' },
    { re: /上午|早上之后/, from: '08:00', to: '12:00' },
    { re: /中午|午间|午饭|午休/, from: '11:30', to: '13:30' },
    { re: /下午|午后/, from: '13:00', to: '18:00' },
    { re: /傍晚|晚饭前/, from: '17:00', to: '19:00' },
    { re: /晚上|晚间|夜里|夜晚|晚饭后/, from: '18:30', to: '22:30' },
    { re: /全天|一天|整天|白天|大半天/, from: '08:00', to: '22:30' }
  ];

  var NEG_RE = /不行|不可以|不能|没空|没时间|没有空|有事|有课|上课|考试|实验|开会|值班|不在|去不了|不空|来不了|忙|冲突/;
  var POS_RE = /可以|有空|有时间|都行|都成|都ok|都OK|随时|全天|一天|没问题|能来|都有空|均可|随意|任意/;

  function pad(n) { return String(n).padStart(2, '0'); }
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseISO(s) {
    var m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  }
  function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function addDays(d, n) {
    var x = new Date(d.getTime());
    x.setDate(x.getDate() + n);
    return x;
  }
  function minutes(hhmm) {
    var m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})$/);
    return m ? (+m[1]) * 60 + (+m[2]) : null;
  }
  function hhmm(mins) {
    var v = Math.max(0, Math.min(24 * 60, Math.round(mins)));
    return pad(Math.floor(v / 60)) + ':' + pad(v % 60);
  }
  function clampRange(r) {
    var a = minutes(r.from), b = minutes(r.to);
    if (a == null || b == null) return null;
    a = Math.max(a, minutes(DAY_FROM));
    b = Math.min(b, minutes(DAY_TO));
    return b > a ? { from: hhmm(a), to: hhmm(b) } : null;
  }
  function mergeRanges(list) {
    var arr = (list || []).map(function (r) {
      return { a: minutes(r.from), b: minutes(r.to) };
    }).filter(function (r) { return r.a != null && r.b != null && r.a < r.b; })
      .sort(function (x, y) { return x.a - y.a; });
    var out = [];
    arr.forEach(function (r) {
      var last = out[out.length - 1];
      if (last && r.a <= last.b) { if (r.b > last.b) last.b = r.b; }
      else out.push({ a: r.a, b: r.b });
    });
    return out;
  }
  function subtract(base, cut) {
    var out = base.map(function (r) { return { a: r.a, b: r.b }; });
    (cut || []).forEach(function (c) {
      var next = [];
      out.forEach(function (r) {
        if (c.b <= r.a || c.a >= r.b) { next.push(r); return; }
        if (c.a > r.a) next.push({ a: r.a, b: c.a });
        if (c.b < r.b) next.push({ a: c.b, b: r.b });
      });
      out = next;
    });
    return out.filter(function (r) { return r.b > r.a; });
  }
  function nextWeekday(base, wd, plus) {
    var d = new Date(base.getTime());
    var delta = (wd - d.getDay() + 7) % 7;
    d.setDate(d.getDate() + delta + (plus || 0));
    return d;
  }

  // ---- 一句话里提到的日期 ----
  // 只说「12月5日」时要补年份。不能一看见「早于今天」就跳明年：
  // 今天 12-12 说「12月5日」，跳成 2027-12-05 等于把一周前的日子算成一年后。
  // 规则：刚过去（21 天内）仍算本年；确实过了才跨到明年。
  var PAST_KEEP_DAYS = 21;
  function withYear(base, mo, day) {
    var d = new Date(base.getFullYear(), mo - 1, day);
    if (d >= base) return d;
    var pastDays = Math.round((base - d) / 86400000);
    if (pastDays <= PAST_KEEP_DAYS) return d;
    return new Date(base.getFullYear() + 1, mo - 1, day);
  }

  function datesIn(clause, base) {
    var out = [];
    var m;

    m = clause.match(/(\d{4})\s*[-/年]\s*(\d{1,2})\s*[-/月]\s*(\d{1,2})/);
    if (m) out.push(new Date(+m[1], +m[2] - 1, +m[3]));

    if (!out.length && (m = clause.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/))) {
      out.push(withYear(base, +m[1], +m[2]));
    }
    // 12/5 这种，排除 18:00 之类的时间
    if (!out.length && (m = clause.match(/(\d{1,2})\s*\/\s*(\d{1,2})(?!\s*[:：])/))) {
      out.push(withYear(base, +m[1], +m[2]));
    }
    if (!out.length && (m = clause.match(/(\d{1,2})\s*[日号]/))) {
      var d3 = new Date(base.getFullYear(), base.getMonth(), +m[1]);
      // 「5 日」只跨到本月的 5 日；已经过了就顺延到下个月（跨月而不是跨年）
      if (d3 < base) d3 = new Date(base.getFullYear(), base.getMonth() + 1, +m[1]);
      out.push(d3);
    }
    if (!out.length) {
      if (/大后天/.test(clause)) out.push(addDays(base, 3));
      else if (/后天/.test(clause)) out.push(addDays(base, 2));
      else if (/明天|明日/.test(clause)) out.push(addDays(base, 1));
      else if (/今天|今日|今晚/.test(clause)) out.push(addDays(base, 0));
    }
    if (!out.length) {
      var wm = clause.match(/(下{1,2}|这|本)?\s*(?:周|星期|礼拜)\s*([一二三四五六日天末])/);
      if (wm) {
        // 「周六」按最近的那个周六算，已经有了今天就不再往后推
        if (wm[2] === '末') {
          var sat = nextWeekday(base, 6);
          out.push(sat);
          out.push(addDays(sat, 1));
        } else {
          out.push(nextWeekday(base, WD[wm[2]], wm[1] === '下' ? 7 : 0));
        }
      }
    }
    // 去重
    var seen = {};
    return out.filter(function (d) {
      var k = iso(d);
      if (seen[k]) return false;
      seen[k] = true;
      return true;
    });
  }

  // ---- 一句话里提到的时间段 ----
  // 「下午2点到4点」要按 14:00–16:00 算，不能当凌晨 2 点
  function shiftPM(hour, clause) {
    if (hour >= 12) return hour;
    if (/(下午|午后|傍晚|晚上|晚间|夜里|夜晚|晚饭后)/.test(clause)) return hour + 12;
    return hour;
  }

  function rangesIn(clause) {
    var out = [];
    var m = clause.match(/(\d{1,2})\s*[:：]\s*(\d{2})\s*[-–—~～至到]\s*(\d{1,2})\s*[:：]\s*(\d{2})/);
    if (m) {
      var h1 = +m[1], h2 = +m[3];
      if (h1 < 12 && /(下午|晚上|傍晚|晚间)/.test(clause)) h1 += 12;
      if (h2 < 12 && /(下午|晚上|傍晚|晚间)/.test(clause)) h2 += 12;
      return [{ from: pad(h1) + ':' + m[2], to: pad(h2) + ':' + m[4] }].map(clampRange).filter(Boolean);
    }
    m = clause.match(/(\d{1,2})\s*点\s*(半)?\s*[-–—~～至到]\s*(\d{1,2})\s*点\s*(半)?/);
    if (m) {
      return [{
        from: pad(shiftPM(+m[1], clause)) + ':' + (m[2] ? '30' : '00'),
        to: pad(shiftPM(+m[3], clause)) + ':' + (m[4] ? '30' : '00')
      }].map(clampRange).filter(Boolean);
    }
    PERIODS.forEach(function (p) {
      if (p.re.test(clause)) out.push({ from: p.from, to: p.to });
    });
    return out.map(clampRange).filter(Boolean);
  }

  function parse(text, opts) {
    opts = opts || {};
    var base = parseISO(opts.today) || startOfDay(new Date());
    var horizon = Math.max(1, Math.min(60, opts.horizon || HORIZON));

    var raw = String(text == null ? '' : text).trim();
    if (!raw) return { slots: [], notes: ['没读到内容'], count: 0 };

    var clauses = raw.replace(/\r/g, '\n')
      .split(/[，,。；;\n]+|和|还有|以及|、/)
      .map(function (s) { return s.trim(); })
      .filter(Boolean);

    var freeBy = {};     // date -> ranges（明确可以）
    var blocks = {};     // date -> ranges（明确没空）
    var blockAll = {};   // date -> true（整天没空）
    var globalAll = false;
    var globalNone = false;
    var notes = [];
    var sawDate = false;
    var weekOnly = false;

    function apply(dates, ranges, isNeg) {
      dates.forEach(function (d) {
        var k = iso(d);
        sawDate = true;
        if (isNeg) {
          if (!ranges.length) blockAll[k] = true;
          else blocks[k] = mergeRanges((blocks[k] || []).concat(ranges))
            .map(function (r) { return { from: hhmm(r.a), to: hhmm(r.b) }; });
        } else {
          freeBy[k] = mergeRanges((freeBy[k] || []).concat(
            ranges.length ? ranges : [{ from: DAY_FROM, to: DAY_TO }]
          )).map(function (r) { return { from: hhmm(r.a), to: hhmm(r.b) }; });
        }
      });
    }

    var lastDates = [];

    clauses.forEach(function (c) {
      var dates = datesIn(c, base);
      var ranges = rangesIn(c);
      // 「周六上午可以，晚上不行」——后半句省略了日期，沿用前半句
      if (!dates.length && ranges.length && lastDates.length) dates = lastDates.slice();
      if (dates.length) lastDates = dates;
      var hasNeg = NEG_RE.test(c);
      var hasPos = POS_RE.test(c);
      var exceptAll = /(除了|除[^了])/.test(c) && /(其他|其它|其余|别的|之外)/.test(c);
      var otherOnly = /^(其他|其它|其余|别的)/.test(c) || /(其他|其它|其余|别的时间|别的日子)/.test(c);

      if (exceptAll) {
        globalAll = true;
        apply(dates, ranges, true);   // 「除了 X」里的 X 是没空
        return;
      }
      // 「这周都行」只铺完这一周，不铺三周
      if (/(这|本)\s*(周|星期|礼拜)/.test(c) && /(都|全|可以|行|有空)/.test(c) && !dates.length) {
        globalAll = true;
        weekOnly = true;
        return;
      }
      if (otherOnly && (hasPos || hasNeg)) {
        if (hasNeg && !hasPos) globalNone = true;
        else globalAll = true;
        return;
      }
      // 「每天下午都可以」→ 往后每天都按这个时段铺
      if (/(每天|天天|每日)/.test(c) && ranges.length) {
        for (var k = 0; k < horizon; k++) apply([addDays(base, k)], ranges, hasNeg && !hasPos);
        return;
      }
      if (!dates.length) {
        if (ranges.length) notes.push('「' + c + '」没说是哪一天，先跳过了');
        else if (/都|随时|随意/.test(c)) globalAll = true;
        return;
      }
      // 「除了周三」这种只说了排除对象的，按没空处理
      var isNeg = /^\s*除/.test(c) || (hasNeg && !hasPos);
      apply(dates, ranges, isNeg);
    });

    // 「其他时间都可以」→ 往后铺满 horizon 天
    var allDates = {};
    Object.keys(freeBy).forEach(function (k) { allDates[k] = 1; });
    Object.keys(blocks).forEach(function (k) { allDates[k] = 1; });
    Object.keys(blockAll).forEach(function (k) { allDates[k] = 1; });
    if (globalAll) {
      var span = weekOnly ? 7 : horizon;
      for (var i = 0; i < span; i++) allDates[iso(addDays(base, i))] = 1;
    }

    var slots = [];
    Object.keys(allDates).sort().forEach(function (k) {
      if (globalNone && !freeBy[k]) return;

      var free = freeBy[k] ? mergeRanges(freeBy[k]) : null;
      var allOff = !!blockAll[k];
      var block = allOff ? null : (blocks[k] ? mergeRanges(blocks[k]) : null);

      if (allOff && !free) return;   // 整天没空，等于这天不参与

      if (free) {
        var rest = allOff ? [] : subtract(free, block || []);
        if (!rest.length) return;
        slots.push({
          date: k, mode: 'free',
          ranges: rest.map(function (r) { return { from: hhmm(r.a), to: hhmm(r.b) }; })
        });
        return;
      }

      // 只说了「这段没空」→ 按「其余时间都可以」理解
      slots.push({
        date: k, mode: 'except',
        except: (block || []).map(function (r) { return { from: hhmm(r.a), to: hhmm(r.b) }; })
      });
    });

    if (slots.some(function (s) { return s.mode === 'except' && (s.except || []).length; })) {
      notes.push('只有「没空」信息的日期，按「除了这几段，其余时间都可以」处理');
    }
    if (!slots.length) {
      notes.push(sawDate ? '没识别出可用的日期或时段' : '没识别出日期，试试「除了周六晚上，其他都可以」这样的说法');
    }

    return { slots: slots, notes: notes, count: slots.length, globalAll: globalAll };
  }

  global.SfFree = { parse: parse, datesIn: datesIn, rangesIn: rangesIn, DAY_FROM: DAY_FROM, DAY_TO: DAY_TO };
})(window);
