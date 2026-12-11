// ============================================================
// 视图：通知
// 领队编入 / 辩手申请 / 审批结果，都落在这里
// 解决 K2「消息靠传话、传到就变形」
// ============================================================
(function (global) {
  'use strict';
  var UI = global.UI, Store = global.Store;

  var TYPE_LABEL = {
    assemble: '集结',
    remove: '移出',
    apply: '申请',
    approve: '通过',
    reject: '未通过',
    stage: '赛程',
    meeting: '会议',
    avail: '报时间'
  };

  // 模辩待办：没报时间的人放到通知管理里，不用翻页面找
  function todoCard() {
    var isLeader = Store.isLeader();
    var me = Store.me();
    var items = [];

    if (isLeader) {
      Store.matchesAwaiting().forEach(function (m) {
        var st = Store.reportStats(m.id);
        if (st.total === 0) return;
        if (st.missing.length) {
          items.push({
            tone: 'pending',
            text: '「对 ' + m.opponent + ' · ' + m.hold + '」还有 ' + st.missing.length + ' 人没报时间：' +
              st.missing.map(function (x) { return x.name; }).join('、'),
            mid: m.id,
            act: 'remind',
            btn: '催报'
          });
        } else {
          items.push({
            tone: 'green',
            text: '「对 ' + m.opponent + '」' + st.total + ' 位参赛选手都报完了，可以确认时间',
            mid: m.id,
            act: 'confirm',
            btn: '确认时间'
          });
        }
      });
    } else if (me) {
      Store.myAvailTasks(me.id).forEach(function (m) {
        items.push({
          tone: 'pending',
          text: '「对 ' + m.opponent + ' · ' + m.hold + '」还差你的空闲时间，去报一下',
          mid: m.id,
          act: 'goto',
          btn: '去报时间'
        });
      });
    }

    if (!items.length) return '';

    return '<div class="card todo-card">' +
      '<div class="card-title">模辩待办 <span class="chip">' + items.length + ' 项</span></div>' +
      items.map(function (it) {
        return '<div class="todo-row">' +
          '<span class="note-dot tone-' + (it.tone === 'green' ? 'green' : 'primary') + '"></span>' +
          '<div class="todo-body">' + UI.esc(it.text) + '</div>' +
          '<button class="btn btn-sm" data-todo="' + it.mid + '" data-todo-act="' + it.act + '">' + it.btn + '</button>' +
        '</div>';
      }).join('') +
    '</div>';
  }

  function render() {
    var list = Store.getNotifications();
    var unread = Store.unreadCount();
    var isLeader = Store.isLeader();

    var rows = list.length === 0
      ? '<div class="empty">还没有通知。' +
          (isLeader ? '辩手的报名申请、模辩报时进度都会在这里提醒。' : '领队的集结与模辩报时提醒会推给你。') +
        '</div>'
      : list.map(function (n) {
          var tone = (n.type === 'reject' || n.type === 'remove') ? 'danger'
            : (n.type === 'assemble' || n.type === 'approve') ? 'green' : 'primary';
          return '<div class="note-row' + (n.read ? '' : ' unread') + '" data-open="' + n.id + '">' +
            '<span class="note-dot tone-' + tone + '"></span>' +
            '<div class="note-body">' +
              '<div class="note-text">' + UI.esc(n.text) + '</div>' +
              '<div class="note-at"><span class="chip">' + (TYPE_LABEL[n.type] || '通知') + '</span> ' + UI.esc(n.at || '') + '</div>' +
            '</div>' +
            (n.read ? '' : '<button class="btn btn-sm" data-rd="' + n.id + '">标为已读</button>') +
          '</div>';
        }).join('');

    return '' +
      '<div class="page-head">' +
        '<div><h1>通知管理</h1><div class="sub">' +
          (isLeader ? '辩手的报名申请、模辩报时进度都在这里' : '领队的集结通知、模辩报时提醒都会推给你') +
        '</div></div>' +
        '<div style="display:flex;gap:8px;align-items:center;">' +
          (unread ? '<span class="chip">' + unread + ' 条未读</span>' : '<span class="chip green">已全部读完</span>') +
          (unread ? '<button class="btn btn-sm" id="note-allread">全部标为已读</button>' : '') +
        '</div>' +
      '</div>' +
      todoCard() +
      '<div class="card">' + rows + '</div>';
  }

  function bind(root) {
    // 模辩待办：催报 / 确认 / 去报时间
    UI.$$('[data-todo]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        var mid = b.dataset.todo;
        var act = b.dataset.todoAct;
        if (act === 'remind') {
          var n = Store.remindUnreported(mid);
          UI.toast(n ? '已提醒 ' + n + ' 位没报时间的选手' : '所有人都已报过时间');
          global.Router.refresh();
        } else if (act === 'confirm') {
          Store.updateMatch(mid, { status: '已确认' });
          UI.toast('已确认时间，记得去同步给队员');
          global.Router.refresh();
        } else {
          location.hash = '#/match';
        }
      });
    });

    var all = UI.$('#note-allread', root);
    if (all) {
      all.addEventListener('click', function () {
        Store.markAllRead();
        UI.toast('已全部标为已读');
        global.Router.refresh();
      });
    }

    UI.$$('[data-rd]', root).forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        Store.markRead(b.dataset.rd);
        global.Router.refresh();
      });
    });

    // 点整条 → 切到对应赛事并回首页
    UI.$$('[data-open]', root).forEach(function (row) {
      row.addEventListener('click', function () {
        var n = Store.getNotifications().filter(function (x) { return x.id === row.dataset.open; })[0];
        if (n) {
          if (!n.read) Store.markRead(n.id);
          if (n.eventId) Store.setCurrentEvent(n.eventId);
        }
        global.Router.go('home');
        global.Router.refresh();
      });
    });
  }

  global.Views = global.Views || {};
  global.Views.notify = { render: render, bind: bind };
})(window);
