// ============================================================
// 日历导出（.ics）
// 导出的文件可以直接导进 iOS 日历 / Android / 系统自带日历 / Google 日历，
// 事件里带 VALARM，到点会按设置提前弹提醒。
// 时间处理：队里所有时间都是北京时间（UTC+8，无夏令时），
// 统一换算成 UTC 再写进 DTSTART/DTEND，任何时区的手机都能显示成正确的北京时间。
// ============================================================
(function (global) {
  'use strict';

  function pad(n) { return String(n).padStart(2, '0'); }
  function pad4(n) { return String(n).padStart(4, '0'); }
  function parseISO(s) {
    var m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  }
  function minutes(hhmm) {
    var m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})$/);
    return m ? (+m[1]) * 60 + (+m[2]) : null;
  }

  // 2026-12-05 18:00（北京）→ 20261205T100000Z
  function utcStamp(dateISO, hhmm) {
    var d = parseISO(dateISO);
    if (!d) return '';
    var mins = minutes(hhmm);
    if (mins == null) return '';
    var ts = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0) - 8 * 3600 * 1000 + mins * 60000;
    var x = new Date(ts);
    return pad4(x.getUTCFullYear()) + pad(x.getUTCMonth() + 1) + pad(x.getUTCDate()) +
      'T' + pad(x.getUTCHours()) + pad(x.getUTCMinutes()) + '00Z';
  }
  function dateStamp(dateISO) {
    var d = parseISO(dateISO);
    return d ? pad4(d.getFullYear()) + pad(d.getMonth() + 1) + pad(d.getDate()) : '';
  }
  function nowStamp() {
    var d = new Date();
    return pad4(d.getUTCFullYear()) + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) +
      'T' + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + 'Z';
  }

  // iCalendar 文本转义
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r?\n/g, '\\n');
  }

  // 一行最多 75 字节，中文一个字 3 字节，按字节折行（续行前加一个空格）
  function fold(line) {
    var out = [];
    var cur = '';
    var bytes = 0;
    for (var i = 0; i < line.length; i++) {
      var ch = line.charAt(i);
      var code = line.charCodeAt(i);
      var size = code < 128 ? 1 : (code < 2048 ? 2 : 3);
      // 代理对（emoji 之类）算 4 字节，避免截断成半个字
      if (code >= 0xD800 && code <= 0xDBFF) {
        ch += line.charAt(i + 1);
        i++;
        size = 4;
      }
      if (bytes + size > 73) {
        out.push(cur);
        cur = ' ';
        bytes = 1;
      }
      cur += ch;
      bytes += size;
    }
    out.push(cur);
    return out.join('\r\n');
  }

  var ALARM_TEXT = {
    '2h': [{ trigger: '-PT2H', label: '2 小时前' }],
    '1d2h': [{ trigger: '-P1D', label: '提前 1 天' }, { trigger: '-PT2H', label: '提前 2 小时' }],
    'none': []
  };

  // items: [{ uid, date, start, end, allDay, title, desc, location, alarms:[] }]
  function build(items, opts) {
    opts = opts || {};
    var alarms = ALARM_TEXT[opts.alert || '1d2h'] || ALARM_TEXT['1d2h'];
    var calName = opts.calName || (((global.BRAND && global.BRAND.product) || '队务') + ' · 队务日历');
    var stamp = nowStamp();

    var lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Sifang Debate//UCASS Debate Team//ZH-CN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:' + esc(calName),
      'X-WR-TIMEZONE:Asia/Shanghai',
      'X-WR-CALDESC:' + esc((global.BRAND && global.BRAND.team || '辩论队') + ' · 正赛与模辩日程')
    ];

    (items || []).forEach(function (it) {
      if (!it || !it.date || !it.title) return;
      var uid = (it.uid || ('ev-' + it.date + '-' + it.title)) + '@sifang-debate';
      lines.push('BEGIN:VEVENT');
      lines.push('UID:' + esc(uid));
      lines.push('DTSTAMP:' + stamp);

      if (it.allDay || !it.start) {
        lines.push('DTSTART;VALUE=DATE:' + dateStamp(it.date));
        var d = parseISO(it.date);
        if (d) {
          var nx = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
          lines.push('DTEND;VALUE=DATE:' + pad4(nx.getFullYear()) + pad(nx.getMonth() + 1) + pad(nx.getDate()));
        }
      } else {
        var start = utcStamp(it.date, it.start);
        var end = utcStamp(it.date, it.end || it.start);
        if (!start) return;
        if (!end || end <= start) {
          // 没写结束时间：按两小时算，不产生零长度事件
          end = utcStamp(it.date, addMinutes(it.start, 120));
        }
        lines.push('DTSTART:' + start);
        lines.push('DTEND:' + end);
      }

      lines.push('SUMMARY:' + esc(it.title));
      if (it.desc) lines.push('DESCRIPTION:' + esc(it.desc));
      if (it.location) lines.push('LOCATION:' + esc(it.location));
      lines.push('STATUS:CONFIRMED');
      lines.push('TRANSP:OPAQUE');

      alarms.forEach(function (a) {
        lines.push('BEGIN:VALARM');
        lines.push('ACTION:DISPLAY');
        lines.push('TRIGGER:' + a.trigger);
        lines.push('DESCRIPTION:' + esc(it.title + '（' + a.label + '提醒）'));
        lines.push('END:VALARM');
      });

      lines.push('END:VEVENT');
    });

    lines.push('END:VCALENDAR');
    return lines.map(fold).join('\r\n') + '\r\n';
  }

  function addMinutes(hhmm, add) {
    var m = minutes(hhmm);
    if (m == null) return hhmm;
    var v = Math.min(24 * 60 - 1, m + add);
    return pad(Math.floor(v / 60)) + ':' + pad(v % 60);
  }

  // ---------- 从数据层收集事件 ----------
  // scope: 'all' | 'month' | 'stage' | 'practice'
  function collect(opts) {
    opts = opts || {};
    var Store = global.Store;
    if (!Store) return [];
    var items = [];
    var month = opts.month || '';           // '2026-12'
    var scope = opts.scope || 'all';
    var evs = Store.getEvents();

    function inMonth(date) { return !month || String(date || '').slice(0, 7) === month; }

    if (scope !== 'practice') {
      evs.forEach(function (e) {
        (e.schedule || []).forEach(function (s) {
          if (!s.date || !inMonth(s.date)) return;
          var bits = [];
          if (s.opponent) bits.push('对手：' + s.opponent);
          if (s.venue) bits.push('场地：' + s.venue);
          var meet = e.meeting || {};
          if (meet.no) bits.push('会议号：' + meet.no + (meet.pwd ? '（密码 ' + meet.pwd + '）' : ''));
          if (meet.note) bits.push(meet.note);
          var judges = (e.judges || []).filter(function (j) { return j && j.name && j.name !== '待定'; });
          if (judges.length) bits.push('评委：' + judges.map(function (j) { return j.name; }).join('、'));
          bits.push('赛程来自「' + ((global.BRAND && global.BRAND.product) || '队务') + '」章程解析');
          items.push({
            uid: 'stage-' + e.id + '-' + (s.id || s.name),
            date: s.date,
            start: s.time || '',
            end: s.time ? addMinutes(s.time, 150) : '',
            allDay: !s.time,
            title: '【' + e.name + '】' + s.name,
            desc: bits.join('\n'),
            location: s.venue || ''
          });
        });
      });
    }

    if (scope !== 'stage') {
      var state = Store.getState ? Store.getState() : { matches: [] };
      (state.matches || []).forEach(function (m) {
        var e = Store.getEvent(m.eventId) || { name: '模辩' };
        (m.slots || []).forEach(function (slot) {
          if (!slot.date || !inMonth(slot.date)) return;
          var ranges = Store.openRangesOf ? Store.openRangesOf(slot) : (slot.ranges || []);
          ranges.forEach(function (r, k) {
            items.push({
              uid: 'practice-' + m.id + '-' + slot.date + '-' + k,
              date: slot.date,
              start: r.from,
              end: r.to,
              title: '模辩 · 对 ' + m.opponent,
              desc: ['我方持方：' + m.hold, '辩题：' + m.topic,
                '状态：' + m.status,
                '同场：' + (m.participants || []).map(function (id) {
                  var mm = Store.getMember(id);
                  return mm ? mm.name : '';
                }).filter(Boolean).join('、'),
                '来自「' + ((global.BRAND && global.BRAND.product) || '队务') + '」约模辩'].join('\n'),
              location: m.hold === '正方' ? '正方席' : '反方席'
            });
          });
        });
      });
    }

    items.sort(function (a, b) {
      return (a.date + (a.start || '99:99')).localeCompare(b.date + (b.start || '99:99'));
    });
    return items;
  }

  function download(items, opts) {
    opts = opts || {};
    var text = build(items, opts);
    if (typeof document === 'undefined') return text;
    var name = opts.fileName || ('sifang-calendar-' + new Date().toISOString().slice(0, 10) + '.ics');
    var a = document.createElement('a');
    a.download = name;
    a.rel = 'noopener';
    var url = '';
    if (typeof URL !== 'undefined' && URL.createObjectURL) {
      try {
        url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }));
      } catch (e) { url = ''; }
    }
    // 少数环境没有 Blob URL（老 WebView / 测试环境），退回 data URI
    a.href = url || ('data:text/calendar;charset=utf-8,' + encodeURIComponent(text));
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (url) setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    return text;
  }

  global.ICS = {
    build: build,
    collect: collect,
    download: download,
    utcStamp: utcStamp,
    escapeText: esc,
    fold: fold
  };
})(window);
