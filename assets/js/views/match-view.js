// ============================================================
// 视图：约模辩
// 领队发起（对方已初步确认）→ 参赛选手各自报可用时段 → 冲突检测
// → 全员报完转「待确认」→ 领队确认 → 一键同步
// 时间不再手打文字：小日历点日期 + 轮盘选时段，同一天可以加多段
// 约上之后，领队与本场参赛选手都能上传资料（视频链接 / 文档）
// ============================================================
(function (global) {
  'use strict';
  var UI = global.UI, Store = global.Store, DocLib = global.DocLib;

  function pad(n) { return String(n).padStart(2, '0'); }
  function iso(y, m, d) { return y + '-' + pad(m) + '-' + pad(d); }

  // 半小时粒度的可选时间：06:00 ~ 24:00
  var TIME_OPTIONS = (function () {
    var arr = [];
    for (var h = 6; h <= 23; h++) { arr.push(pad(h) + ':00'); arr.push(pad(h) + ':30'); }
    arr.push('24:00');
    return arr;
  })();

  function statusChip(m) {
    var color = UI.STATUS_COLOR[m.status] || 'var(--status-pending)';
    return '<span class="chip" style="color:' + color + ';border-color:' + color + ';">' +
      '<span class="status-dot" style="background:' + color + ';"></span>' + UI.esc(m.status) + '</span>';
  }

  // 把 slots 拼成「12-04 18:00–21:00」这样的行
  function slotLines(slots) {
    if (!slots || !slots.length) return ['时段待定'];
    return slots.map(function (s) {
      var rs = (s.ranges || []).map(function (r) { return r.from + '–' + r.to; }).join('、');
      return (s.date ? s.date.slice(5) + ' ' : '') + (rs || '待定');
    });
  }

  function slotTextOf(slots) {
    var t = Store.slotText(slots);
    return t || '时段待定';
  }

  // ---------- 卡片 ----------
  function card(m, i, isLeader, me) {
    var sideCls = m.hold === '正方' ? 'zheng' : 'fan';
    var conflictHtml = m.conflict
      ? '<span class="chip" style="color:var(--danger);border-color:var(--danger);">⚠ 时间冲突</span>'
      : '<span class="chip green">时间无冲突</span>';

    var st = Store.reportStats(m.id);
    var lines = slotLines(m.slots);

    // 每人报的时段
    var availRows = (m.participants || []).map(function (id) {
      var mem = Store.getMember(id);
      if (!mem) return '';
      var arr = Store.availOf(m.id, id);
      var txt = Store.slotBrief(arr, 2);
      return '<div class="avail-row">' +
        '<span class="avail-name">' + UI.esc(mem.name) + '</span>' +
        '<span class="avail-time' + (txt ? '' : ' is-missing') + '">' + UI.esc(txt || '还没报') + '</span>' +
      '</div>';
    }).join('');

    // 领队：这场的共同空闲（系统推算）摘要
    var freeHint = '';
    if (isLeader) {
      var rec = Store.recommendSlots(m.id, 2);
      if (rec.info.reported) {
        freeHint = '<div class="free-line">' +
          '<span class="free-k">共同空闲</span>' +
          (rec.windows.length
            ? rec.windows.map(function (w) {
                return '<span class="slot-chip">' + UI.esc(w.date.slice(5) + ' ' + w.from + '–' + w.to) + '</span>';
              }).join('')
            : '<span class="list-sub">目前没有全员都空的重合时段</span>') +
          (rec.info.missing.length ? '<span class="list-sub">（还差 ' + rec.info.missing.length + ' 人没报）</span>' : '') +
        '</div>';
      }
    }

    var missingHtml = st.missing.length
      ? '<div class="list-sub" style="color:var(--status-pending);">还没报（' + st.missing.length + '/' + st.total + '）：' +
        UI.esc(st.missing.map(function (x) { return x.name; }).join('、')) + '</div>'
      : (st.total ? '<div class="list-sub" style="color:var(--green);">✓ ' + st.total + ' 位参赛选手都报了时间</div>' : '');

    var mineHtml = '';
    if (!isLeader && me) {
      var joined = (m.participants || []).indexOf(me.id) > -1;
      if (!joined) {
        mineHtml = '<div class="list-sub">你不在本场参赛名单里，可看时间安排，不用报时间。</div>';
      } else {
        var myTxt = Store.slotText(Store.availOf(m.id, me.id));
        mineHtml = '<div class="list-sub">我的可用时段：' +
          (myTxt ? UI.esc(myTxt) : '<span style="color:var(--status-pending);">还没报，点下面按钮选</span>') + '</div>';
      }
    }

    var ops = '';
    var canReport = !isLeader && me && (m.participants || []).indexOf(me.id) > -1 && m.status !== '已完成';
    if (canReport) {
      var hasMine = !!Store.slotText(Store.availOf(m.id, me.id));
      ops += '<button class="btn btn-sm' + (hasMine ? '' : ' btn-primary') +
        '" data-act="avail" data-i="' + i + '">' + (hasMine ? '改我的时段' : '报我的时段') + '</button>';
    }
    if (isLeader) {
      ops += '<button class="btn btn-sm" data-act="viewavail" data-i="' + i + '">查看空闲</button>';
      if (m.status !== '已完成') {
        if (st.missing.length) {
          ops += '<button class="btn btn-sm" data-act="remind" data-i="' + i + '">催报未报（' + st.missing.length + '）</button>';
        }
        if (m.status === '待报时间' || m.status === '待确认') {
          ops += '<button class="btn btn-sm btn-primary" data-act="confirm" data-i="' + i + '">确认时间</button>';
        } else if (m.status === '已确认') {
          ops += '<button class="btn btn-sm btn-primary" data-act="confirm" data-i="' + i + '">标记完成</button>';
        }
        ops += '<button class="btn btn-sm" data-act="players" data-i="' + i + '">参赛选手</button>';
        ops += '<button class="btn btn-sm" data-act="sync" data-i="' + i + '">同步给队员</button>';
        ops += '<button class="btn btn-sm btn-danger" data-act="del" data-i="' + i + '">删除</button>';
      }
    }

    var players = (m.participants || []).map(function (id) {
      var mm = Store.getMember(id);
      return mm ? '<span class="chip">' + UI.esc(mm.name) + '</span>' : '';
    }).join('');

    var matls = Store.getMatchMatls(m.id);

    return '<div class="card match-card">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">' +
        '<div class="match-title">对 ' + UI.esc(m.opponent) +
          ' · <span class="chip ' + sideCls + '">' + UI.esc(m.hold) + '</span></div>' +
        statusChip(m) +
      '</div>' +
      '<div class="list-sub" style="margin-top:8px;">辩题：' + UI.esc(m.topic) + '</div>' +
      '<div class="match-slots">' + lines.map(function (l) {
        return '<span class="slot-chip">' + UI.esc(l) + '</span>';
      }).join('') + '</div>' +
      '<div class="list-sub">对方意愿：' + UI.esc(m.intent || '已初步确认') + ' ｜ ' + conflictHtml + '</div>' +
      '<div class="list-sub" style="margin-top:8px;">参赛选手（' + (m.participants || []).length + '）：' + (players || '待定') + '</div>' +
      freeHint +
      '<div class="avail-box">' +
        '<div class="avail-head">报时进度 ' + st.reported + '/' + st.total + '</div>' +
        (availRows || '<div class="list-sub">还没有参赛选手。</div>') +
      '</div>' +
      mineHtml +
      missingHtml +
      (m.syncNote ? '<div class="list-sub" style="color:var(--green);">✓ ' + UI.esc(m.syncNote) + '</div>' : '') +
      '<div class="asg-sub-title">模辩资料 <span class="chip">' + matls.length + ' 份</span></div>' +
      DocLib.list({
        key: 'matl-' + m.id,
        items: matls,
        canEdit: Store.canEditMatchMatls(m.id),
        emptyText: '还没有资料。录像链接、模辩用的立论稿都可以传到这里，参赛选手和领队都能看。',
        addText: '上传资料'
      }) +
      (ops ? '<div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;">' + ops + '</div>' : '') +
    '</div>';
  }

  function render() {
    var ev = Store.getCurrentEvent();
    if (!ev) return '<div class="empty">请先在「赛事管理」创建赛事。</div>';

    var isLeader = Store.isLeader();
    var me = Store.me();
    var matches = Store.getMatches(ev.id);

    var listHtml = matches.length === 0
      ? '<div class="empty">还没有约模辩，' + (isLeader ? '在下方发起第一场。' : '等领队发起后这里会显示安排。') + '</div>'
      : matches.map(function (m, i) { return card(m, i, isLeader, me); }).join('');

    var createCard = isLeader
      ? '<div class="card">' +
          '<div class="card-title">发起一场模辩</div>' +
          '<div class="list-sub" style="margin:-4px 0 14px;">对方已初步确认意愿后发起；系统会给每位参赛选手推送「确认时间」的通知。</div>' +
          '<div class="form-grid">' +
            '<div class="form-row"><label>对手队伍</label><input type="text" id="mf-opponent" placeholder="如：中国人民大学辩论队"></div>' +
            '<div class="form-row"><label>对方意愿</label><select id="mf-intent">' +
              ['已初步确认', '待对方回复'].map(function (v) { return '<option>' + v + '</option>'; }).join('') +
            '</select></div>' +
            '<div class="form-row"><label>我方持方</label><select id="mf-hold"><option>正方</option><option>反方</option></select></div>' +
            '<div class="form-row" style="grid-column:1/-1;"><label>辩题</label><input type="text" id="mf-topic" placeholder="如：网络实名制有利于/不利于言论自由"></div>' +
            '<div class="form-row" style="grid-column:1/-1;"><label>时间（可加多段）</label>' +
              '<div class="slot-pick-row">' +
                '<button class="btn" id="mf-pick">选择日期与时段</button>' +
                '<div class="slot-preview" id="mf-slots"><span class="list-sub">还没选时间</span></div>' +
              '</div>' +
            '</div>' +
            '<div class="form-row" style="grid-column:1/-1;"><label>参赛选手</label>' +
              '<span class="list-sub">默认取本赛事参赛名单（' +
              Store.getAssembled(ev.id).length + ' 人），发起后可再调整</span></div>' +
          '</div>' +
          '<div class="modal-ops"><button class="btn btn-primary" id="mf-add">发起约模辩</button></div>' +
        '</div>'
      : '<div class="card">' +
          '<div class="card-title">怎么参与</div>' +
          '<div class="list-sub">领队和对方确认意向后会发起模辩。被选进参赛名单的人会收到通知，' +
            '点「报我的时段」用日历选日期和可用时段（同一天可以加多段），全员报完后领队确认。</div>' +
        '</div>';

    return '' +
      '<div class="page-head"><div><h1>约模辩</h1><div class="sub">' +
        (isLeader
          ? '发起（对方已确认意愿）→ 参赛选手各自选可用时段 → 系统算共同空闲 → 确认并同步'
          : '被选进名单后选上你的可用时段，领队定好会同步给你') +
      '</div></div></div>' +
      (isLeader ? commonCard(matches) : '') +
      '<div style="margin-bottom:20px;">' + listHtml + '</div>' +
      createCard;
  }

  // ---------- 全员共同空闲（领队一眼看） ----------
  var fcMatchId = '';
  var fcCursor = null;
  var fcManual = false;

  function todayParts() {
    var d = new Date();
    return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() };
  }
  function todayISO() {
    var t = todayParts();
    return t.y + '-' + pad(t.m) + '-' + pad(t.d);
  }

  function commonCard(matches) {
    if (!matches.length) return '';
    if (!fcCursor) { var t = todayParts(); fcCursor = { y: t.y, m: t.m }; }
    if (!fcMatchId || !matches.some(function (m) { return m.id === fcMatchId; })) {
      fcMatchId = matches[0].id;
    }
    return '<div class="card free-card">' +
      '<div class="card-title">全员共同空闲 <span class="chip">系统推算</span></div>' +
      '<div class="list-sub" style="margin:-4px 0 12px;">把每位参赛选手报的时间取交集。有人说「除了周六晚上，其他都可以」也会先折算成具体时段再算。</div>' +
      '<div class="free-toolbar">' +
        '<select id="fc-match" class="free-select">' +
          matches.map(function (m) {
            return '<option value="' + m.id + '"' + (m.id === fcMatchId ? ' selected' : '') + '>对 ' +
              UI.esc(m.opponent) + ' · ' + UI.esc(m.hold) + '</option>';
          }).join('') +
        '</select>' +
        '<div class="fc-monthnav">' +
          '<button class="btn btn-sm" data-fcmv="-1" aria-label="上个月">‹</button>' +
          '<span id="fc-month"></span>' +
          '<button class="btn btn-sm" data-fcmv="1" aria-label="下个月">›</button>' +
        '</div>' +
      '</div>' +
      '<div id="fc-body"></div>' +
    '</div>';
  }

  function paintFree(root, matches) {
    var box = UI.$('#fc-body', root);
    var sel = UI.$('#fc-match', root);
    if (!box || !sel) return;
    fcMatchId = sel.value;
    var m = Store.getMatch(fcMatchId);
    var monthEl = UI.$('#fc-month', root);
    if (monthEl) monthEl.textContent = fcCursor.y + ' 年 ' + fcCursor.m + ' 月';
    if (!m) { box.innerHTML = ''; return; }

    var info = Store.commonFree(fcMatchId);
    var stats = Store.reportStats(fcMatchId);

    var head = '<div class="fc-stats">报时 ' + stats.reported + '/' + stats.total +
      (info.missing.length ? ' · 还没报：' + UI.esc(info.missing.map(function (id) {
        var mm = Store.getMember(id); return mm ? mm.name : '';
      }).filter(Boolean).join('、')) : '') + '</div>';

    if (!info.reported) {
      box.innerHTML = head + '<div class="list-sub">还没有人报时间。等他们在下面的卡片里点「报我的时段」。</div>';
      return;
    }

    var byDate = {};
    info.slots.forEach(function (s) { byDate[s.date] = s.ranges; });

    // 小日历：只标「全员都空」的日子
    var y = fcCursor.y, mo = fcCursor.m;
    var startWeekday = new Date(y, mo - 1, 1).getDay();
    var days = new Date(y, mo, 0).getDate();
    var prevDays = new Date(y, mo - 1, 0).getDate();
    var cells = [];
    for (var i = startWeekday - 1; i >= 0; i--) cells.push({ d: prevDays - i, other: true, date: '' });
    for (var d = 1; d <= days; d++) cells.push({ d: d, other: false, date: ISO(y, mo, d) });
    var tail = (7 - (cells.length % 7)) % 7;
    for (var t = 1; t <= tail; t++) cells.push({ d: t, other: true, date: '' });

    var g = '<div class="cal-grid mini fc-grid">' +
      ['日', '一', '二', '三', '四', '五', '六'].map(function (w) {
        return '<div class="cal-wd">' + w + '</div>';
      }).join('') +
      cells.map(function (c) {
        var ranges = c.date ? byDate[c.date] : null;
        var cls = 'cal-cell' + (c.other ? ' is-other' : '') +
          (c.date === todayISO() ? ' is-today' : '') +
          (ranges && ranges.length ? ' is-free' : '');
        return '<div class="' + cls + '">' +
          '<div class="cal-day">' + c.d + '</div>' +
          (ranges && ranges.length ? '<div class="cal-marks"><span class="cal-mark is-free">可约</span></div>' : '') +
        '</div>';
      }).join('') +
    '</div>';

    // 本月具体时段，直接给「采用」
    var monthKey = y + '-' + pad(mo);
    var rows = info.slots.filter(function (s) { return s.date.slice(0, 7) === monthKey; });

    // 当前月没有、但别处有：自动翻到第一个有交集的日子（用户手动翻过就不再动）
    if (!rows.length && !fcManual && info.slots.length) {
      var firstDate = info.slots[0].date;
      fcCursor = { y: +firstDate.slice(0, 4), m: +firstDate.slice(5, 7) };
      paintFree(root, matches);
      return;
    }
    var listHtml = rows.length
      ? rows.map(function (s) {
          return '<div class="fc-day">' +
            '<span class="fc-date">' + UI.esc(s.date.slice(5)) + '</span>' +
            s.ranges.map(function (r) {
              var mins = toMins(r.to) - toMins(r.from);
              return '<button class="slot-chip fc-use" data-fcuse="' + s.date + '|' + r.from + '|' + r.to + '">' +
                UI.esc(r.from + '–' + r.to) + '<em>' + fmtSpan(mins) + '</em></button>';
            }).join('') +
          '</div>';
        }).join('')
      : '<div class="list-sub">这个月没有全员都空的重合时段，翻到下个月看看。</div>';

    box.innerHTML = head + g + '<div class="list-sub" style="margin:10px 0 6px;">点时间段可直接定下来：</div>' +
      listHtml +
      '<div class="fc-note">推算规则：每人每天的空闲取交集，短于 1 小时的碎片不算；' +
      '有人写「除了某时段都有空」会按 08:00–22:30 折算。</div>';

    UI.$$('[data-fcuse]', box).forEach(function (b) {
      b.addEventListener('click', function () {
        var p = b.dataset.fcuse.split('|');
        var mm = Store.getMatch(fcMatchId);
        if (!mm) return;
        if (!confirm('把这场模辩定在 ' + p[0].slice(5) + ' ' + p[1] + '–' + p[2] + '？')) return;
        Store.updateMatch(fcMatchId, {
          slots: [{ date: p[0], mode: 'free', ranges: [{ from: p[1], to: p[2] }] }],
          status: mm.status === '待报时间' ? '待确认' : mm.status
        });
        UI.toast('已定在 ' + p[0].slice(5) + ' ' + p[1] + '–' + p[2] + '，记得同步给队员');
        global.Router.refresh();
      });
    });
  }

  function ISO(y, m, d) { return y + '-' + pad(m) + '-' + pad(d); }
  function toMins(t) {
    var p = String(t || '').split(':');
    return (+p[0]) * 60 + (+p[1] || 0);
  }
  function fmtSpan(mins) {
    if (!mins || mins <= 0) return '';
    var h = Math.floor(mins / 60), mm = mins % 60;
    return h + (mm ? '.' + Math.round(mm / 60 * 10) + ' 小时' : ' 小时');
  }

  // ---------- 绑定 ----------
  function bind(root) {
    var ev = Store.getCurrentEvent();
    if (!ev) return;

    var isLeader = Store.isLeader();
    var me = Store.me();

    // 共同空闲小日历（领队）
    if (isLeader) {
      var matchesForFree = Store.getMatches(ev.id);
      if (matchesForFree.length) {
        paintFree(root, matchesForFree);
        var fcSel = UI.$('#fc-match', root);
        if (fcSel) fcSel.addEventListener('change', function () { paintFree(root, matchesForFree); });
        UI.$$('[data-fcmv]', root).forEach(function (b) {
          b.addEventListener('click', function () {
            var m2 = fcCursor.m + Number(b.dataset.fcmv);
            var y2 = fcCursor.y;
            if (m2 < 1) { m2 = 12; y2 -= 1; }
            if (m2 > 12) { m2 = 1; y2 += 1; }
            fcCursor = { y: y2, m: m2 };
            fcManual = true;
            paintFree(root, matchesForFree);
          });
        });
      }
    }

    // 发起时选的时间（本次渲染内有效）
    var newSlots = [];

    function paintNewSlots() {
      var box = UI.$('#mf-slots', root);
      if (!box) return;
      if (!newSlots.length) {
        box.innerHTML = '<span class="list-sub">还没选时间</span>';
        return;
      }
      box.innerHTML = newSlots.map(function (s) {
        return '<span class="slot-chip">' + UI.esc(s.date.slice(5) + ' ' +
          (s.ranges || []).map(function (r) { return r.from + '–' + r.to; }).join('、')) + '</span>';
      }).join('');
    }

    var pickBtn = UI.$('#mf-pick', root);
    if (pickBtn) {
      pickBtn.addEventListener('click', function () {
        openSlotPicker({
          title: '选择模辩时间',
          hint: '先在左边点日期（可多选），再到右边用滚轮选时段；同一天可以加多段',
          value: newSlots,
          onSave: function (slots) {
            newSlots = slots;
            paintNewSlots();
            UI.toast(slots.length ? '已选 ' + slots.length + ' 天的时间' : '已清空时间');
          }
        });
      });
    }

    // 领队：发起
    var add = UI.$('#mf-add', root);
    if (add) {
      add.addEventListener('click', function () {
        var opponent = UI.$('#mf-opponent', root).value.trim() || '未命名队伍';
        var intent = UI.$('#mf-intent', root).value;
        var hold = UI.$('#mf-hold', root).value;
        var topic = UI.$('#mf-topic', root).value.trim() || '（未定辩题）';

        var m = Store.createMatch(ev.id, {
          opponent: opponent, intent: intent, hold: hold, topic: topic, slots: newSlots
        });
        var n = (m.participants || []).length;
        if (m.conflict) {
          UI.toast('时间与其他模辩重叠，建议改一下', true);
        } else {
          UI.toast('已发起约模辩，' + n + ' 位参赛选手收到确认通知');
        }
        global.Router.refresh();
      });
    }

    // 卡片内的操作
    UI.$$('[data-act]', root).forEach(function (btn) {
      btn.addEventListener('click', function () {
        var i = parseInt(btn.dataset.i, 10);
        var act = btn.dataset.act;
        var m = Store.getMatches(ev.id)[i];
        if (!m) return;

        if (act === 'avail') {
          if (!me) { UI.toast('当前身份没有绑定队员', true); return; }
          if ((m.participants || []).indexOf(me.id) < 0) {
            UI.toast('你不在本场参赛名单里', true);
            return;
          }
          openSlotPicker({
            title: '我的可用时段',
            hint: '选你能来的日期与时段，可以加多段；领队会按大家都空的时间定',
            value: Store.availOf(m.id, me.id),
            onSave: function (slots) {
              Store.reportAvail(m.id, me.id, slots);
              var left = Store.unreportedParticipants(m.id).length;
              UI.toast(left ? '已报上我的时段，还差 ' + left + ' 人' : '已报上，全员报完，等领队确认');
              global.Router.refresh();
            }
          });
          return;
        }

        if (act === 'viewavail') {
          openAvailModal(m);
          return;
        }

        if (!isLeader) return;

        if (act === 'confirm') {
          if (m.status === '待报时间' || m.status === '待确认') {
            Store.updateMatch(m.id, { status: '已确认' });
            UI.toast('已确认时间，记得同步给队员');
          } else if (m.status === '已确认') {
            Store.updateMatch(m.id, { status: '已完成' });
            UI.toast('模辩已完成');
          }
          global.Router.refresh();
        } else if (act === 'remind') {
          var n = Store.remindUnreported(m.id);
          UI.toast(n ? '已提醒 ' + n + ' 位没报时间的选手' : '所有人都已报过时间');
          global.Router.refresh();
        } else if (act === 'players') {
          openPlayersModal(m);
        } else if (act === 'sync') {
          var note = '已同步给全队：' + m.hold + ' · ' + slotTextOf(m.slots) + '，对手 ' + m.opponent +
            '，几点、资料在哪一目了然';
          Store.updateMatch(m.id, { syncNote: note });
          UI.toast('已同步给全队队员');
          global.Router.refresh();
        } else if (act === 'del') {
          if (confirm('确认删除这场模辩？')) {
            Store.removeMatch(m.id);
            UI.toast('已删除');
            global.Router.refresh();
          }
        }
      });
    });

    // 资料归档（每张卡片一个块）
    Store.getMatches(ev.id).forEach(function (m) {
      var items = Store.getMatchMatls(m.id);
      DocLib.bind(root, {
        key: 'matl-' + m.id,
        items: items,
        canEdit: Store.canEditMatchMatls(m.id),
        addTitle: '上传模辩资料',
        addHint: '视频链接（录像 / 回放）直接粘；文档可以上传 Word / PDF',
        onAdd: function (doc) {
          Store.addMatchMatl(m.id, doc);
          UI.toast('已上传「' + (doc.title || '资料') + '」');
          global.Router.refresh();
        },
        onRemove: function (item) {
          Store.removeMatchMatl(m.id, item.id);
          if (item.fid && global.FileStore) global.FileStore.remove(item.fid);
          UI.toast('已删除资料');
          global.Router.refresh();
        }
      });
    });
  }

  // ---------- 小日历 + 轮盘：选日期与时段 ----------
  // 两种表达方式都支持：
  //   正向「这几段能来」 / 负向「除了这几段都能来」
  // 顶上还能贴一句大白话（「除了周六晚上有课，其他都可以」），自动折算进日历
  var WHEEL_FROM = '09:00';
  var WHEEL_TO = '12:00';

  function splitISO(s) {
    var m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
  }
  function sortByFrom(list) {
    return list.slice().sort(function (a, b) { return a.from.localeCompare(b.from); });
  }

  function openSlotPicker(opts) {
    var t0 = todayParts();
    var cursor = { y: t0.y, m: t0.m };
    var sel = {};          // date -> { mode, ranges, except }
    var active = '';
    var wheelFrom = WHEEL_FROM;
    var wheelTo = WHEEL_TO;

    (opts.value || []).forEach(function (raw) {
      var s = Store.normalizeSlot(raw);
      if (!s || !s.date) return;
      sel[s.date] = {
        mode: s.mode,
        ranges: (s.ranges || []).map(function (r) { return { from: r.from, to: r.to }; }),
        except: (s.except || []).map(function (r) { return { from: r.from, to: r.to }; })
      };
      if (!active) active = s.date;
    });
    if (active) {
      var a0 = splitISO(active);
      if (a0) cursor = { y: a0.y, m: a0.m };
    }

    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.innerHTML = '<div class="modal modal-wide">' +
      '<div class="sheet-grip" aria-hidden="true"></div>' +
      '<h2>' + UI.esc(opts.title || '选择时间') + '</h2>' +
      (opts.hint ? '<div class="list-sub" style="margin:-14px 0 14px;">' + UI.esc(opts.hint) + '</div>' : '') +
      '<div class="pk-quick">' +
        '<input type="text" id="pk-quick-text" placeholder="一句话也行：除了周六晚上有课，其他时间都可以">' +
        '<button class="btn btn-sm btn-primary" id="pk-quick-run">识别</button>' +
      '</div>' +
      '<div class="pk-quick-note" id="pk-quick-note"></div>' +
      '<div class="picker">' +
        '<div class="picker-cal">' +
          '<div class="pk-cal-head">' +
            '<button class="btn btn-sm" data-pmv="-1" aria-label="上个月">‹</button>' +
            '<div class="pk-month" id="pk-month"></div>' +
            '<button class="btn btn-sm" data-pmv="1" aria-label="下个月">›</button>' +
          '</div>' +
          '<div id="pk-grid"></div>' +
          '<div class="list-sub" style="margin-top:8px;">点日期多选；再点一下取消。有标记的表示这天已经填了时段</div>' +
        '</div>' +
        '<div class="picker-times">' +
          '<div class="pk-active" id="pk-active">请先在左边点一个日期</div>' +
          '<div class="mode-tabs" id="pk-modes">' +
            '<button class="mode-tab on" data-mode="free">这几段能来</button>' +
            '<button class="mode-tab" data-mode="except">除了这几段都能来</button>' +
          '</div>' +
          '<div class="range-list" id="pk-ranges"></div>' +
          '<div class="pk-computed" id="pk-computed"></div>' +
          '<div class="wheel-block is-off" id="pk-wheel-block">' +
            '<div class="wheel-caption"><span>开始</span><span>结束</span></div>' +
            '<div class="wheel" id="pk-wheel">' +
              '<div class="wheel-col" data-col="from"></div>' +
              '<div class="wheel-col" data-col="to"></div>' +
              '<div class="wheel-mid" aria-hidden="true"></div>' +
            '</div>' +
            '<button class="btn btn-sm btn-primary" id="pk-addrange">+ 加这段时间</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="modal-ops">' +
        '<button class="btn" id="pk-clear">清空已选</button>' +
        '<button class="btn" id="pk-cancel">取消</button>' +
        '<button class="btn btn-primary" id="pk-save">保存</button>' +
      '</div>' +
    '</div>';
    document.body.appendChild(mask);

    function close() { mask.remove(); }
    function cur() { return active ? sel[active] : null; }

    // ---- 轮盘列 ----
    function buildCol(col, selected) {
      col.innerHTML = '<div class="wheel-pad"></div>' +
        TIME_OPTIONS.map(function (t) {
          return '<div class="wheel-item' + (t === selected ? ' on' : '') + '">' + t + '</div>';
        }).join('') +
        '<div class="wheel-pad"></div>';
      var idx = Math.max(0, TIME_OPTIONS.indexOf(selected));
      try { col.scrollTop = idx * 44; } catch (e) { /* ignore */ }
    }
    var colFrom = UI.$('[data-col="from"]', mask);
    var colTo = UI.$('[data-col="to"]', mask);
    buildCol(colFrom, wheelFrom);
    buildCol(colTo, wheelTo);

    function readWheel(col, fallback) {
      var idx = Math.round((col.scrollTop || 0) / 44);
      idx = Math.max(0, Math.min(TIME_OPTIONS.length - 1, idx));
      return TIME_OPTIONS[idx] || fallback;
    }
    function syncWheel() {
      wheelFrom = readWheel(colFrom, wheelFrom);
      wheelTo = readWheel(colTo, wheelTo);
      UI.$$('.wheel-item', colFrom).forEach(function (it) {
        it.classList.toggle('on', it.textContent === wheelFrom);
      });
      UI.$$('.wheel-item', colTo).forEach(function (it) {
        it.classList.toggle('on', it.textContent === wheelTo);
      });
    }
    [colFrom, colTo].forEach(function (col) {
      col.addEventListener('scroll', function () {
        wheelFrom = readWheel(colFrom, wheelFrom);
        wheelTo = readWheel(colTo, wheelTo);
        paintModes();
      });
    });

    // ---- 小日历 ----
    function dayMark(d) {
      var s = sel[d];
      if (!s) return '';
      if (s.mode === 'except') return s.except.length ? '除 ' + s.except.length + ' 段' : '全天';
      return s.ranges.length ? s.ranges.length + ' 段' : '待加';
    }

    function paintCal() {
      var y = cursor.y, m = cursor.m;
      var first = new Date(y, m - 1, 1);
      var startWeekday = first.getDay();
      var days = new Date(y, m, 0).getDate();
      var prevDays = new Date(y, m - 1, 0).getDate();

      var cells = [];
      for (var i = startWeekday - 1; i >= 0; i--) cells.push({ d: prevDays - i, other: true, date: '' });
      for (var d = 1; d <= days; d++) cells.push({ d: d, other: false, date: ISO(y, m, d) });
      var tail = (7 - (cells.length % 7)) % 7;
      for (var t = 1; t <= tail; t++) cells.push({ d: t, other: true, date: '' });

      UI.$('#pk-month', mask).textContent = y + ' 年 ' + m + ' 月';

      var box = UI.$('#pk-grid', mask);
      box.innerHTML = '<div class="cal-grid mini">' +
        ['日', '一', '二', '三', '四', '五', '六'].map(function (w) { return '<div class="cal-wd">' + w + '</div>'; }).join('') +
        cells.map(function (c) {
          var has = c.date && sel[c.date];
          var cls = 'cal-cell' +
            (c.other ? ' is-other' : '') +
            (has ? ' is-sel' : '') +
            (c.date && c.date === active ? ' is-active' : '');
          return '<div class="' + cls + '"' + (c.date ? ' data-date="' + c.date + '"' : '') + '>' +
            '<div class="cal-day">' + c.d + '</div>' +
            (has ? '<div class="cal-marks"><span class="cal-mark is-prac">' + UI.esc(dayMark(c.date)) + '</span></div>' : '') +
          '</div>';
        }).join('') +
      '</div>';

      UI.$$('[data-date]', box).forEach(function (c) {
        c.addEventListener('click', function () {
          var date = c.dataset.date;
          if (sel[date]) {
            delete sel[date];
            if (active === date) {
              var keys = Object.keys(sel).sort();
              active = keys.length ? keys[0] : '';
            }
          } else {
            sel[date] = { mode: 'free', ranges: [], except: [] };
            active = date;
          }
          paintCal();
          paintActive();
        });
      });
    }

    // ---- 模式（能来 / 除了…都能来） ----
    function paintModes() {
      var s = cur();
      UI.$$('.mode-tab', mask).forEach(function (b) {
        var on = !!s && b.dataset.mode === (s.mode || 'free');
        b.classList.toggle('on', on);
      });
      var addBtn = UI.$('#pk-addrange', mask);
      if (addBtn) {
        addBtn.textContent = s && s.mode === 'except'
          ? '+ 加「没空」的时段 ' + wheelFrom + '–' + wheelTo
          : '+ 加这段时间 ' + wheelFrom + '–' + wheelTo;
      }
    }

    function paintActive() {
      var block = UI.$('#pk-wheel-block', mask);
      var actEl = UI.$('#pk-active', mask);
      var listBox = UI.$('#pk-ranges', mask);
      var modes = UI.$('#pk-modes', mask);
      var comp = UI.$('#pk-computed', mask);
      var s = cur();

      if (!s) {
        actEl.textContent = '请先在左边点一个日期';
        listBox.innerHTML = '';
        if (comp) comp.innerHTML = '';
        if (modes) modes.style.display = 'none';
        if (block) block.classList.add('is-off');
        return;
      }
      if (modes) modes.style.display = '';
      if (block) block.classList.remove('is-off');
      actEl.textContent = active.slice(5) + (s.mode === 'except' ? ' · 除了下面这些时间，其余都能来' : ' · 能来的时段');

      var isExcept = s.mode === 'except';
      var list = isExcept ? s.except : s.ranges;
      listBox.innerHTML = list.length
        ? list.map(function (r, k) {
            return '<div class="range-row' + (isExcept ? ' is-off-row' : '') + '">' +
              '<span class="range-text">' + (isExcept ? '没空 ' : '') + UI.esc(r.from + ' – ' + r.to) + '</span>' +
              '<button class="asg-x" data-rg-del="' + k + '" title="删掉这段">×</button>' +
            '</div>';
          }).join('')
        : '<div class="list-sub">' + (isExcept
            ? '这一天目前是「全天都能来」。如果某些时间不行，用下面滚轮加上。'
            : '这一天还没加时段。用下面滚轮选好开始 / 结束，点「加这段时间」。') + '</div>';

      UI.$$('[data-rg-del]', listBox).forEach(function (b) {
        b.addEventListener('click', function () {
          var arr = cur() ? (cur().mode === 'except' ? cur().except : cur().ranges) : null;
          if (!arr) return;
          arr.splice(parseInt(b.dataset.rgDel, 10), 1);
          paintCal();
          paintActive();
        });
      });

      // 负向表达折算后到底哪些时间能来
      if (comp) {
        if (isExcept) {
          var opened = Store.openRangesOf({ date: active, mode: 'except', except: s.except });
          comp.innerHTML = '<div class="pk-computed-k">折算后能来</div>' +
            (opened.length
              ? opened.map(function (r) { return '<span class="slot-chip">' + UI.esc(r.from + '–' + r.to) + '</span>'; }).join('')
              : '<span class="list-sub">整天都没空</span>');
        } else {
          comp.innerHTML = '';
        }
      }
      paintModes();
    }

    UI.$$('[data-pmv]', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        var m2 = cursor.m + Number(b.dataset.pmv);
        var y2 = cursor.y;
        if (m2 < 1) { m2 = 12; y2 -= 1; }
        if (m2 > 12) { m2 = 1; y2 += 1; }
        cursor = { y: y2, m: m2 };
        paintCal();
      });
    });

    UI.$$('.mode-tab', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        var s = cur();
        if (!s) { UI.toast('先在左边点一个日期', true); return; }
        s.mode = b.dataset.mode;
        paintCal();
        paintActive();
      });
    });

    UI.$('#pk-addrange', mask).addEventListener('click', function () {
      if (!active) { UI.toast('先在左边点一个日期', true); return; }
      syncWheel();
      var from = wheelFrom, to = wheelTo;
      if (from >= to) { UI.toast('结束时间要晚于开始时间', true); return; }
      var s = cur();
      var isExcept = s.mode === 'except';
      var arr = isExcept ? s.except : s.ranges;
      var clash = arr.some(function (r) { return !(to <= r.from || from >= r.to); });
      if (clash) { UI.toast('这段时间和已加的时段重叠了', true); return; }
      arr.push({ from: from, to: to });
      if (isExcept) s.except = sortByFrom(arr); else s.ranges = sortByFrom(arr);
      paintCal();
      paintActive();
      UI.toast((isExcept ? '已加没空 ' : '已加 ') + from + '–' + to);
    });

    // ---- 一句话识别 ----
    function note(msg, isErr) {
      var el = UI.$('#pk-quick-note', mask);
      if (!el) return;
      el.textContent = msg || '';
      el.className = 'pk-quick-note' + (msg ? (isErr ? ' is-err' : ' is-ok') : '');
    }
    function runQuick() {
      var txt = UI.$('#pk-quick-text', mask).value.trim();
      if (!txt) { note('先写一句你的时间，比如「除了周六晚上有课，其他都可以」', true); return; }
      if (!global.SfFree) { note('解析组件未加载', true); return; }
      var res = global.SfFree.parse(txt, { today: todayISO() });
      if (!res.slots.length) {
        note((res.notes && res.notes[0]) || '没识别出时间，换个说法试试', true);
        return;
      }
      res.slots.forEach(function (s) {
        sel[s.date] = {
          mode: s.mode,
          ranges: (s.ranges || []).map(function (r) { return { from: r.from, to: r.to }; }),
          except: (s.except || []).map(function (r) { return { from: r.from, to: r.to }; })
        };
      });
      active = res.slots[0].date;
      var d0 = splitISO(active);
      if (d0) cursor = { y: d0.y, m: d0.m };
      paintCal();
      paintActive();
      note('识别到 ' + res.slots.length + ' 天：' + Store.slotBrief(res.slots, 2) +
        (res.notes && res.notes.length ? '（' + res.notes.join('；') + '）' : ''), false);
      UI.toast('已填进日历，可再手动微调');
    }
    UI.$('#pk-quick-run', mask).addEventListener('click', runQuick);
    UI.$('#pk-quick-text', mask).addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); runQuick(); }
    });

    UI.$('#pk-clear', mask).addEventListener('click', function () {
      sel = {};
      active = '';
      paintCal();
      paintActive();
      note('已清空', false);
    });

    UI.$('#pk-cancel', mask).addEventListener('click', close);
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });

    UI.$('#pk-save', mask).addEventListener('click', function () {
      var dates = Object.keys(sel).sort();
      if (!dates.length) { UI.toast('还没选日期', true); return; }
      var empty = dates.filter(function (d) {
        var s = sel[d];
        return s.mode !== 'except' && !s.ranges.length;
      });
      if (empty.length) {
        UI.toast(empty.map(function (d) { return d.slice(5); }).join('、') + ' 还没加时段', true);
        return;
      }
      var slots = dates.map(function (d) {
        var s = sel[d];
        return s.mode === 'except'
          ? { date: d, mode: 'except', except: sortByFrom(s.except) }
          : { date: d, mode: 'free', ranges: sortByFrom(s.ranges) };
      });
      close();
      opts.onSave(slots);
    });

    paintCal();
    paintActive();
  }


  // 领队：看全员空闲
  function openAvailModal(m) {
    var st = Store.reportStats(m.id);
    var rows = (m.participants || []).map(function (id) {
      var mem = Store.getMember(id);
      if (!mem) return '';
      var txt = Store.slotText(Store.availOf(m.id, id));
      return '<div class="doc-row">' +
        '<span class="asg-avatar">' + UI.esc(String(mem.name).slice(0, 1)) + '</span>' +
        '<div class="doc-main">' +
          '<div class="doc-name">' + UI.esc(mem.name) + '</div>' +
          '<div class="doc-meta' + (txt ? '' : ' is-missing') + '">' + UI.esc(txt || '还没报时间') + '</div>' +
        '</div>' +
      '</div>';
    }).join('');

    var info = Store.commonFree(m.id);
    var commonHtml = '<div class="avail-box" style="margin:0 0 14px;">' +
      '<div class="avail-head">全员共同空闲（系统推算）</div>' +
      (info.reported
        ? (info.slots.length
            ? info.slots.slice(0, 6).map(function (s) {
                return '<div class="avail-row"><span class="avail-name">' + UI.esc(s.date.slice(5)) + '</span>' +
                  '<span class="avail-time">' + UI.esc(s.ranges.map(function (r) { return r.from + '–' + r.to; }).join('、')) + '</span></div>';
              }).join('')
            : '<div class="list-sub">还没有所有人都空的重合时段。</div>')
        : '<div class="list-sub">还没有人报时间。</div>') +
      (info.missing.length ? '<div class="list-sub">还没报：' +
        UI.esc(info.missing.map(function (id) { var x = Store.getMember(id); return x ? x.name : ''; }).filter(Boolean).join('、')) +
        '（他们报完之后交集才完整）</div>' : '') +
    '</div>';

    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.innerHTML = '<div class="modal">' +
      '<h2>参赛选手空闲</h2>' +
      '<div class="list-sub" style="margin:-12px 0 14px;">报时进度 ' + st.reported + '/' + st.total + '</div>' +
      commonHtml + rows +
      '<div class="modal-ops"><button class="btn" id="av-close">关闭</button></div>' +
    '</div>';
    document.body.appendChild(mask);
    function close() { mask.remove(); }
    UI.$('#av-close', mask).addEventListener('click', close);
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });
  }

  // 领队：调整本场参赛选手
  function openPlayersModal(m) {
    var members = Store.getMembers();
    var checked = {};
    (m.participants || []).forEach(function (id) { checked[id] = true; });

    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.innerHTML = '<div class="modal">' +
      '<h2>参赛选手</h2>' +
      '<div class="list-sub" style="margin:-14px 0 16px;">勾选本场模辩要上场 / 参与的人，新加进来的人会收到「报时间」通知</div>' +
      '<div class="pick-list">' +
        members.map(function (mm) {
          return '<label class="pick-check">' +
            '<input type="checkbox" value="' + mm.id + '"' + (checked[mm.id] ? ' checked' : '') + '>' +
            '<span class="pick-check-name">' + UI.esc(mm.name) + '</span>' +
            '<span class="pick-check-meta">' + UI.esc(mm.grade || '') + '</span>' +
          '</label>';
        }).join('') +
      '</div>' +
      '<div class="modal-ops">' +
        '<button class="btn" id="pl-cancel">取消</button>' +
        '<button class="btn btn-primary" id="pl-save">保存</button>' +
      '</div>' +
    '</div>';
    document.body.appendChild(mask);

    function close() { mask.remove(); }
    UI.$('#pl-cancel', mask).addEventListener('click', close);
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });
    UI.$('#pl-save', mask).addEventListener('click', function () {
      var ids = UI.$$('input[type="checkbox"]', mask).filter(function (x) { return x.checked; })
        .map(function (x) { return x.value; });
      if (!ids.length) { UI.toast('至少选一位参赛选手', true); return; }
      Store.setMatchParticipants(m.id, ids);
      close();
      UI.toast('参赛选手已更新');
      global.Router.refresh();
    });
  }

  global.Views = global.Views || {};
  global.Views.match = { render: render, bind: bind };
})(window);
