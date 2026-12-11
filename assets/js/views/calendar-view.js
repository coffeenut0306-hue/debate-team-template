// ============================================================
// 视图：赛历
// 两类日程同屏：
//   正赛（章程解析出来的轮次，含小组赛）—— 青色系，可登记晋级 / 淘汰
//   模辩（约好的对练场次）—— 紫色系，只读，不参与赛事推进
// 点任意日期可以看当天全部安排并跳转；领队还能就地改期（改完自动通知队员）
// 顶部「导出日历」生成 .ics，导进手机系统日历后自带提前提醒
// ============================================================
(function (global) {
  'use strict';
  var UI = global.UI, Store = global.Store;

  // TODAY 每次渲染都重取：页面开着跨过午夜，「今天」高亮和「回到今天」不能还停在昨天
  var TODAY = new Date();
  var cursor = { y: TODAY.getFullYear(), m: TODAY.getMonth() + 1 };

  function pad(n) { return String(n).padStart(2, '0'); }
  function iso(y, m, d) { return y + '-' + pad(m) + '-' + pad(d); }
  function todayISO() { return iso(TODAY.getFullYear(), TODAY.getMonth() + 1, TODAY.getDate()); }

  function splitDate(s) {
    var m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
  }
  function monthOf(dateISO) { return String(dateISO || '').slice(0, 7); }
  function prettyDate(dateISO) {
    var d = splitDate(dateISO);
    if (!d) return dateISO || '日期待定';
    var wd = ['日', '一', '二', '三', '四', '五', '六'][new Date(d.y, d.m - 1, d.d).getDay()];
    return d.m + ' 月 ' + d.d + ' 日 · 周' + wd;
  }

  // 把「正赛节点」和「模辩时段」收进同一个列表，统一排序
  function allItems() {
    var out = [];
    Store.getEvents().forEach(function (e) {
      (e.schedule || []).forEach(function (s, i) {
        out.push({ kind: 'stage', ev: e, stage: s, index: i, date: s.date || '', time: s.time || '' });
      });
    });
    Store.allMatchSlots().forEach(function (p) {
      out.push({
        kind: 'practice', ev: p.ev, match: p.match, date: p.date || '',
        time: (p.ranges && p.ranges[0]) ? p.ranges[0].from : ''
      });
    });
    return out;
  }

  function itemsOfMonth(list, y, m) {
    return list.filter(function (n) {
      var d = splitDate(n.date);
      return d && d.y === y && d.m === m;
    }).sort(function (a, b) {
      return (a.date + (a.time || '99:99')).localeCompare(b.date + (b.time || '99:99'));
    });
  }

  function stateOf(n) {
    if (n.kind === 'practice') {
      var stt = n.match.status === '已确认' || n.match.status === '已完成' ? '已确认' : '待定时间';
      return { cls: 'is-prac', text: stt };
    }
    var s = n.stage;
    if (s.outcome === 'advanced') return { cls: 'is-adv', text: '已晋级' };
    if (s.outcome === 'eliminated') return { cls: 'is-out', text: '已淘汰' };
    var cur = Store.currentStage(n.ev.id);
    if (cur && cur.id === s.id) return { cls: 'is-cur', text: s.date && s.date <= todayISO() ? '待登记结果' : '本轮' };
    return { cls: 'is-future', text: '未开赛' };
  }

  // 单元格里的小标记
  function markText(n) {
    if (n.kind === 'practice') {
      var r = (n.match.slots || []).filter(function (s) { return s.date === n.date; })[0];
      var rs = r ? Store.openRangesOf(r) : [];
      var t = rs && rs[0] ? rs[0].from : '';
      return '模辩' + (t ? ' ' + t : '');
    }
    return n.stage.name;
  }

  function grid(y, m, list) {
    var first = new Date(y, m - 1, 1);
    var startWeekday = first.getDay();
    var daysInMonth = new Date(y, m, 0).getDate();
    var prevMonthDays = new Date(y, m - 1, 0).getDate();

    var cells = [];
    for (var i = startWeekday - 1; i >= 0; i--) {
      cells.push({ d: prevMonthDays - i, other: true, date: '' });
    }
    for (var d = 1; d <= daysInMonth; d++) {
      cells.push({ d: d, other: false, date: iso(y, m, d) });
    }
    var tail = (7 - (cells.length % 7)) % 7;
    for (var t = 1; t <= tail; t++) {
      cells.push({ d: t, other: true, date: '' });
    }

    var byDate = {};
    list.forEach(function (n) {
      if (!n.date) return;
      (byDate[n.date] = byDate[n.date] || []).push(n);
    });

    return '<div class="cal-grid">' +
      ['日', '一', '二', '三', '四', '五', '六'].map(function (w) {
        return '<div class="cal-wd">' + w + '</div>';
      }).join('') +
      cells.map(function (c) {
        var items = c.date ? (byDate[c.date] || []) : [];
        items.sort(function (a, b) { return (a.kind === 'practice' ? 1 : 0) - (b.kind === 'practice' ? 1 : 0); });
        var cls = 'cal-cell' + (c.other ? ' is-other' : '') + (c.date === todayISO() ? ' is-today' : '') +
          (items.length ? ' has-node' : '');
        var open = c.date ? ' data-day="' + c.date + '" role="button" tabindex="0" aria-label="' +
          c.date + ' 的安排"' : '';
        return '<div class="' + cls + '"' + open + '>' +
          '<div class="cal-day">' + c.d + '</div>' +
          (items.length ? '<div class="cal-marks">' + items.map(function (n) {
            var st = stateOf(n);
            var title = n.kind === 'practice'
              ? '模辩 · ' + n.match.opponent + ' · ' + n.match.hold
              : n.ev.name + ' · ' + n.stage.name;
            return '<span class="cal-mark ' + st.cls + '" title="' + UI.esc(title) + '">' +
              UI.esc(markText(n)) + '</span>';
          }).join('') + '</div>' : '') +
        '</div>';
      }).join('') +
    '</div>';
  }

  function practiceRangeText(m, date) {
    var s = (m.slots || []).filter(function (x) { return x.date === date; })[0];
    if (!s) return '时段待定';
    var rs = Store.openRangesOf(s);
    if (!rs.length) return '无可用时段';
    return rs.map(function (r) { return r.from + '–' + r.to; }).join('、');
  }

  function monthListHtml(list, y, m, isLeader) {
    var month = itemsOfMonth(list, y, m);
    var undated = list.filter(function (n) { return !n.date; });

    if (month.length === 0 && undated.length === 0) {
      return '<div class="list-sub" style="padding:8px 0;">这个月没有比赛。去「章程解析」把章程里的赛程导进来，或去「约模辩」约一场。</div>';
    }

    function row(n) {
      if (n.kind === 'practice') {
        var sl = (n.match.slots || []).filter(function (s) { return s.date === n.date; })[0];
        var rs = sl ? Store.openRangesOf(sl) : [];
        var firstFrom = rs && rs[0] ? rs[0].from : '待定';
        return '<div class="cal-row is-prac" data-dayopen="' + n.date + '">' +
          '<div class="cal-date">' +
            '<b>' + n.date.slice(8) + '</b>' +
            '<span>' + UI.esc(firstFrom) + '</span>' +
          '</div>' +
          '<div class="cal-main">' +
            '<div class="cal-title">模辩 · 对 ' + UI.esc(n.match.opponent) +
              ' <span class="chip prac">' + UI.esc(n.match.hold) + '</span>' +
              '<span class="chip">' + UI.esc(n.match.status) + '</span></div>' +
            '<div class="cal-sub">' + UI.esc(practiceRangeText(n.match, n.date)) +
              ' · ' + UI.esc(n.ev.name) + ' · 辩题 ' + UI.esc(n.match.topic) + '</div>' +
          '</div>' +
          '<div class="cal-ops"><button class="btn btn-sm" data-goto-match="' + n.ev.id + '">看模辩</button></div>' +
        '</div>';
      }
      var st = stateOf(n);
      var cur = Store.currentStage(n.ev.id);
      var canMark = isLeader && cur && cur.id === n.stage.id &&
        n.ev.status !== '已结束' && n.stage.outcome === 'pending';
      return '<div class="cal-row ' + st.cls + '" data-dayopen="' + (n.date || '') + '">' +
        '<div class="cal-date">' +
          '<b>' + (n.stage.date ? n.stage.date.slice(8) : '—') + '</b>' +
          '<span>' + (n.stage.time || '待定') + '</span>' +
        '</div>' +
        '<div class="cal-main">' +
          '<div class="cal-title">' + UI.esc(n.stage.name) +
            ' <span class="chip ' + (st.cls === 'is-adv' ? 'green' : '') + '">' + st.text + '</span></div>' +
          '<div class="cal-sub">' + UI.esc(n.ev.name) + ' · 对手 ' + UI.esc(n.stage.opponent || '待定') +
            (n.stage.venue ? ' · ' + UI.esc(n.stage.venue) : '') + '</div>' +
        '</div>' +
        '<div class="cal-ops">' +
          '<button class="btn btn-sm" data-dayopen-btn="' + (n.date || '') + '">详情</button>' +
          (canMark
            ? '<button class="btn btn-sm btn-primary" data-adv="' + n.ev.id + '|' + n.stage.id + '">晋级</button>' +
              '<button class="btn btn-sm btn-danger" data-out="' + n.ev.id + '|' + n.stage.id + '">淘汰</button>'
            : '') +
        '</div>' +
      '</div>';
    }

    var html = month.map(row).join('');
    if (undated.length) {
      html += '<div class="asg-sub-title">日期待定（' + undated.length + '）</div>' + undated.map(row).join('');
    }
    return html;
  }

  function render() {
    TODAY = new Date();
    var isLeader = Store.isLeader();
    var list = allItems();
    var month = itemsOfMonth(list, cursor.y, cursor.m);

    var pendingCnt = month.filter(function (n) {
      if (n.kind !== 'stage') return false;
      var st = stateOf(n);
      return st.cls === 'is-cur' && n.date <= todayISO();
    }).length;

    var stageCnt = month.filter(function (n) { return n.kind === 'stage'; }).length;
    var pracCnt = month.filter(function (n) { return n.kind === 'practice'; }).length;

    var waitHtml = (isLeader && pendingCnt)
      ? '<div class="alert-box" style="margin-top:0;margin-bottom:18px;border-left-color:var(--status-pending);background:var(--primary-wash);">' +
          '<b style="color:var(--status-pending);">有 ' + pendingCnt + ' 轮比赛到了日子，还没登记结果</b> —— 在下方点「晋级」或「淘汰」，赛事会自动推进。</div>'
      : '';

    return '' +
      '<div class="page-head"><div><h1>赛历</h1><div class="sub">正赛与模辩同屏。点日期看当天安排、直接跳转；领队可就地改期，改完自动通知队员</div></div>' +
        '<div class="head-ops">' +
          '<button class="btn" id="btn-ics">导出日历</button>' +
          (isLeader ? '<button class="btn btn-primary" id="btn-add-node">+ 手动加节点</button>' : '') +
        '</div>' +
      '</div>' +
      waitHtml +
      '<div class="card">' +
        '<div class="cal-head">' +
          '<button class="btn btn-sm" data-mv="-1" aria-label="上个月">‹</button>' +
          '<div class="cal-month">' + cursor.y + ' 年 ' + cursor.m + ' 月</div>' +
          '<button class="btn btn-sm" data-mv="1" aria-label="下个月">›</button>' +
          '<button class="btn btn-sm" data-mv="0">今天</button>' +
          '<div class="cal-legend">' +
            '<span class="cal-mark is-cur">正赛本轮</span>' +
            '<span class="cal-mark is-prac">模辩</span>' +
            '<span class="cal-mark is-adv">已晋级</span>' +
            '<span class="cal-mark is-out">已淘汰</span>' +
          '</div>' +
        '</div>' +
        grid(cursor.y, cursor.m, list) +
        '<div class="list-sub cal-tip">点日期看当天详情；有安排的日期右上角有标记</div>' +
      '</div>' +
      '<div class="card">' +
        '<div class="card-title">' + cursor.m + ' 月日程 ' +
          '<span class="chip">正赛 ' + stageCnt + '</span> <span class="chip prac">模辩 ' + pracCnt + '</span></div>' +
        monthListHtml(list, cursor.y, cursor.m, isLeader) +
      '</div>';
  }

  // ---------- 当天详情（点日期 / 点「详情」） ----------
  function openDay(dateISO, isLeader) {
    if (!dateISO) { UI.toast('这一轮还没定日期，去「赛事详情」里改', true); return; }
    var items = allItems().filter(function (n) { return n.date === dateISO; });

    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.innerHTML = '<div class="modal day-sheet">' +
      '<div class="sheet-grip" aria-hidden="true"></div>' +
      '<h2>' + UI.esc(prettyDate(dateISO)) + '</h2>' +
      '<div id="day-body">' + dayBody(items, dateISO, isLeader) + '</div>' +
      '<div class="modal-ops">' +
        (isLeader ? '<button class="btn" id="day-add">在这天加节点</button>' : '') +
        '<button class="btn btn-primary" id="day-close">关闭</button>' +
      '</div>' +
    '</div>';
    document.body.appendChild(mask);

    function close() { mask.remove(); }
    UI.$('#day-close', mask).addEventListener('click', close);
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });

    var addBtn = UI.$('#day-add', mask);
    if (addBtn) addBtn.addEventListener('click', function () { close(); openAddNode(dateISO); });

    // 跳转：回赛事详情 / 约模辩
    UI.$$('[data-jump-ev]', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        Store.setCurrentEvent(b.dataset.jumpEv);
        close();
        location.hash = '#/event';
      });
    });
    UI.$$('[data-jump-match]', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        Store.setCurrentEvent(b.dataset.jumpMatch);
        close();
        location.hash = '#/match';
      });
    });

    // 领队就地改期
    UI.$$('[data-edit-stage]', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        var parts = b.dataset.editStage.split('|');
        showEditForm(mask, parts[0], parts[1], dateISO, close);
      });
    });
  }

  function dayBody(items, dateISO, isLeader) {
    if (!items.length) {
      return '<div class="list-sub">这天没有安排。' +
        (isLeader ? '要加一轮比赛，用下面的「在这天加节点」。' : '等领队安排。') + '</div>';
    }
    return items.map(function (n) {
      if (n.kind === 'practice') {
        return '<div class="day-item is-prac">' +
          '<div class="day-item-head"><b>模辩 · 对 ' + UI.esc(n.match.opponent) + '</b>' +
            '<span class="chip prac">' + UI.esc(n.match.hold) + '</span>' +
            '<span class="chip">' + UI.esc(n.match.status) + '</span></div>' +
          '<div class="day-item-sub">' + UI.esc(practiceRangeText(n.match, n.date)) +
            ' · 辩题 ' + UI.esc(n.match.topic) + '</div>' +
          '<div class="day-item-sub">' + UI.esc(n.ev.name) + '</div>' +
          '<div class="day-item-ops"><button class="btn btn-sm" data-jump-match="' + n.ev.id + '">去约模辩页</button></div>' +
        '</div>';
      }
      var st = stateOf(n);
      return '<div class="day-item ' + st.cls + '">' +
        '<div class="day-item-head"><b>' + UI.esc(n.stage.name) + '</b>' +
          '<span class="chip ' + (st.cls === 'is-adv' ? 'green' : '') + '">' + st.text + '</span></div>' +
        '<div class="day-item-sub">' + UI.esc(n.ev.name) + '</div>' +
        '<div class="day-item-sub">正赛时间 ' + UI.esc(n.stage.time || '待定') +
          ' ｜ 对手 ' + UI.esc(n.stage.opponent || '待定') +
          (n.stage.venue ? ' ｜ ' + UI.esc(n.stage.venue) : '') + '</div>' +
        '<div class="day-item-ops">' +
          '<button class="btn btn-sm" data-jump-ev="' + n.ev.id + '">赛事详情</button>' +
          (isLeader ? '<button class="btn btn-sm btn-primary" data-edit-stage="' + n.ev.id + '|' + n.stage.id + '">改日期 / 时间</button>' : '') +
        '</div>' +
      '</div>';
    }).join('');
  }

  function showEditForm(mask, evId, stageId, dateISO, closeSheet) {
    var body = UI.$('#day-body', mask);
    var ev = Store.getEvent(evId);
    var st = ev && (ev.schedule || []).filter(function (s) { return s.id === stageId; })[0];
    if (!body || !st) return;

    body.innerHTML = '<div class="day-edit">' +
      '<div class="day-edit-title">改「' + UI.esc(st.name) + '」的赛程</div>' +
      '<div class="form-grid">' +
        '<div class="form-row"><label>日期</label><input type="date" id="de-date"></div>' +
        '<div class="form-row"><label>正赛时间</label><input type="text" id="de-time" placeholder="14:00"></div>' +
        '<div class="form-row"><label>对手</label><input type="text" id="de-opp" placeholder="待抽签"></div>' +
        '<div class="form-row"><label>场地</label><input type="text" id="de-venue" placeholder="线上 / 仙林校区"></div>' +
      '</div>' +
      '<div class="list-sub">保存后会通知集结名单里的队员，赛历与「我的赛事」同步更新。</div>' +
      '<div class="modal-ops">' +
        '<button class="btn" id="de-cancel">取消</button>' +
        '<button class="btn btn-primary" id="de-save">保存</button>' +
      '</div>' +
    '</div>';

    UI.$('#de-date', body).value = st.date || dateISO;
    UI.$('#de-time', body).value = st.time || '';
    UI.$('#de-opp', body).value = st.opponent || '';
    UI.$('#de-venue', body).value = st.venue || '';

    UI.$('#de-cancel', body).addEventListener('click', function () {
      body.innerHTML = dayBody(allItems().filter(function (n) { return n.date === dateISO; }), dateISO, true);
      // 取消后重新挂一遍跳转 / 改期按钮
      UI.$$('[data-jump-ev]', mask).forEach(function (b) {
        b.onclick = function () {
          Store.setCurrentEvent(b.dataset.jumpEv);
          closeSheet();
          location.hash = '#/event';
        };
      });
      UI.$$('[data-edit-stage]', mask).forEach(function (b) {
        b.onclick = function () {
          var parts = b.dataset.editStage.split('|');
          showEditForm(mask, parts[0], parts[1], dateISO, closeSheet);
        };
      });
    });

    UI.$('#de-save', body).addEventListener('click', function () {
      var date = UI.$('#de-date', body).value;
      if (!date) { UI.toast('请选一个日期', true); return; }
      var patch = {
        date: date,
        time: UI.$('#de-time', body).value.trim(),
        opponent: UI.$('#de-opp', body).value.trim() || '待抽签',
        venue: UI.$('#de-venue', body).value.trim()
      };
      Store.rescheduleStage(evId, stageId, patch);
      var d = splitDate(date);
      if (d) cursor = { y: d.y, m: d.m };
      closeSheet();
      UI.toast('已改到 ' + date.slice(5) + (patch.time ? ' ' + patch.time : '') + '，并通知了队员');
      global.Router.refresh();
    });
  }

  // ---------- 导出 .ics ----------
  function openExport() {
    var monthKey = cursor.y + '-' + pad(cursor.m);
    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.innerHTML = '<div class="modal">' +
      '<h2>导出到手机日历</h2>' +
      '<div class="list-sub" style="margin:-14px 0 16px;">下载一个 .ics 文件，用手机上的「日历」打开即可导入，' +
        '事件自带提前提醒。文件只包含日程，不含队员隐私。</div>' +
      '<div class="form-grid">' +
        '<div class="form-row"><label>导出范围</label><select id="ics-scope">' +
          '<option value="all">全部日程</option>' +
          '<option value="month">' + cursor.m + ' 月（' + monthKey + '）</option>' +
          '<option value="stage">只看正赛</option>' +
          '<option value="practice">只看模辩</option>' +
        '</select></div>' +
        '<div class="form-row"><label>提前提醒</label><select id="ics-alert">' +
          '<option value="1d2h">提前 1 天 + 提前 2 小时</option>' +
          '<option value="2h">只提前 2 小时</option>' +
          '<option value="none">不加提醒</option>' +
        '</select></div>' +
      '</div>' +
      '<div class="import-status" id="ics-count">—</div>' +
      '<details class="demo-box" style="margin:10px 0 0;max-width:none;">' +
        '<summary>手机上怎么导入？</summary>' +
        '<div class="demo-body" style="max-width:none;">' +
          '<div class="list-sub">iPhone：点开下载的 .ics →「日历」里选择要加入的日历 → 添加全部。' +
          '<br>Android / 微信：用「文件打开方式」选系统日历或 Google 日历导入。' +
          '<br>电脑：双击文件，Outlook / 系统日历会询问是否导入。</div>' +
        '</div>' +
      '</details>' +
      '<div class="modal-ops">' +
        '<button class="btn" id="ics-cancel">取消</button>' +
        '<button class="btn btn-primary" id="ics-save">下载 .ics</button>' +
      '</div>' +
    '</div>';
    document.body.appendChild(mask);
    function close() { mask.remove(); }
    UI.$('#ics-cancel', mask).addEventListener('click', close);
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });

    function currentItems() {
      var scope = UI.$('#ics-scope', mask).value;
      return global.ICS.collect({
        scope: scope,
        month: scope === 'month' ? monthKey : ''
      });
    }
    function refreshCount() {
      var n = currentItems().length;
      var el = UI.$('#ics-count', mask);
      if (el) {
        el.textContent = n ? ('将导出 ' + n + ' 个日程') : '这个范围里还没有日程，先在赛历里安排比赛';
        el.className = 'import-status' + (n ? ' tone-ok' : ' tone-err');
      }
    }
    UI.$('#ics-scope', mask).addEventListener('change', refreshCount);
    refreshCount();

    UI.$('#ics-save', mask).addEventListener('click', function () {
      var items = currentItems();
      if (!items.length) { UI.toast('这个范围里没有日程', true); return; }
      global.ICS.download(items, {
        alert: UI.$('#ics-alert', mask).value,
        calName: ((window.BRAND && window.BRAND.product) || '队务') + ' · ' + Store.getTeam().name,
        fileName: 'sifang-calendar-' + (UI.$('#ics-scope', mask).value === 'month' ? monthKey : UI.today()) + '.ics'
      });
      close();
      UI.toast('已导出 ' + items.length + ' 个日程，用手机日历打开即可导入');
    });
  }

  // 手动加节点（章程里没写清楚时兜底）
  function openAddNode(presetDate) {
    var events = Store.getEvents();
    if (!events.length) { UI.toast('先建一场赛事', true); return; }
    var cur = Store.getCurrentEvent() || events[0];

    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.innerHTML = '<div class="modal">' +
      '<h2>添加赛程节点</h2>' +
      '<div class="form-grid">' +
        '<div class="form-row" style="grid-column:1/-1;"><label>所属赛事</label><select id="an-ev">' +
          events.map(function (e) { return '<option value="' + e.id + '"' + (e.id === cur.id ? ' selected' : '') + '>' + UI.esc(e.name) + '</option>'; }).join('') +
        '</select></div>' +
        '<div class="form-row"><label>轮次</label><input type="text" id="an-name" placeholder="小组赛 / 复赛第 1 轮 / 半决赛"></div>' +
        '<div class="form-row"><label>日期</label><input type="date" id="an-date"></div>' +
        '<div class="form-row"><label>时间</label><input type="text" id="an-time" placeholder="14:00"></div>' +
        '<div class="form-row"><label>对手</label><input type="text" id="an-opp" placeholder="待抽签"></div>' +
      '</div>' +
      '<div class="modal-ops"><button class="btn" id="an-cancel">取消</button>' +
      '<button class="btn btn-primary" id="an-save">添加</button></div>' +
    '</div>';
    document.body.appendChild(mask);
    function close() { mask.remove(); }
    UI.$('#an-cancel', mask).addEventListener('click', close);
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });
    UI.$('#an-save', mask).addEventListener('click', function () {
      var name = UI.$('#an-name', mask).value.trim();
      if (!name) { UI.toast('请填轮次名', true); return; }
      var evId = UI.$('#an-ev', mask).value;
      var date = UI.$('#an-date', mask).value;
      Store.addStage(evId, {
        name: name,
        date: date,
        time: UI.$('#an-time', mask).value.trim(),
        opponent: UI.$('#an-opp', mask).value.trim() || '待抽签',
        venue: ''
      });
      var d = splitDate(date);
      if (d) cursor = { y: d.y, m: d.m };
      close();
      UI.toast('已添加「' + name + '」');
      global.Router.refresh();
    });
    var di = UI.$('#an-date', mask);
    if (di) di.value = presetDate || todayISO();
  }

  function bind(root) {
    var isLeader = Store.isLeader();

    UI.$$('[data-mv]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        var dir = b.dataset.mv;
        if (dir === '0') {
          cursor = { y: TODAY.getFullYear(), m: TODAY.getMonth() + 1 };
        } else {
          var m = cursor.m + Number(dir);
          var y = cursor.y;
          if (m < 1) { m = 12; y -= 1; }
          if (m > 12) { m = 1; y += 1; }
          cursor = { y: y, m: m };
        }
        global.Router.refresh();
      });
    });

    // 点日期格 → 当天详情
    UI.$$('[data-day]', root).forEach(function (cell) {
      cell.addEventListener('click', function () { openDay(cell.dataset.day, isLeader); });
      cell.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDay(cell.dataset.day, isLeader); }
      });
    });
    UI.$$('[data-dayopen-btn]', root).forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        openDay(b.dataset.dayopenBtn, isLeader);
      });
    });
    // 列表行点开详情（按钮除外）
    UI.$$('.cal-row[data-dayopen]', root).forEach(function (row) {
      row.addEventListener('click', function (e) {
        if (e.target.closest('button')) return;
        openDay(row.dataset.dayopen, isLeader);
      });
    });
    UI.$$('[data-goto-match]', root).forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        Store.setCurrentEvent(b.dataset.gotoMatch);
        location.hash = '#/match';
      });
    });

    function mark(key, outcome, ask) {
      var parts = String(key).split('|');
      var evId = parts[0], stageId = parts[1];
      if (!confirm(ask)) return;
      if (Store.markStage(evId, stageId, outcome)) {
        UI.toast(outcome === 'advanced' ? '已登记晋级，赛事推进到下一轮' : '已登记淘汰，赛事结束');
        global.Router.refresh();
      } else {
        UI.toast('登记失败：这一轮可能已出结果', true);
      }
    }
    UI.$$('[data-adv]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        mark(b.dataset.adv, 'advanced', '登记本轮为「晋级」？赛程推进到下一轮，并通知参赛队员。');
      });
    });
    UI.$$('[data-out]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        mark(b.dataset.out, 'eliminated', '登记本轮为「淘汰」？这场赛事会结束，并通知参赛队员。');
      });
    });

    var add = document.getElementById('btn-add-node');
    if (add) add.addEventListener('click', function () { openAddNode(''); });

    var ics = document.getElementById('btn-ics');
    if (ics) ics.addEventListener('click', openExport);
  }

  global.Views = global.Views || {};
  global.Views.calendar = {
    render: render,
    bind: bind,
    focusTo: function (isoDate) {
      var d = splitDate(isoDate);
      if (d) cursor = { y: d.y, m: d.m };
    }
  };
})(window);
