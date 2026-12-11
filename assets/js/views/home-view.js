// ============================================================
// 视图：赛事管理（首页）
// 只列正赛联赛（模辩不在这里，走「约模辩」）
// 每张卡看四件事：赛程 / 状态 / 本轮对手 / 正赛时间
// ============================================================
(function (global) {
  'use strict';
  var UI = global.UI, Store = global.Store;

  function statusChip(e) {
    var cls = e.status === '招募中' ? 'state-open' : e.status === '已结束' ? 'state-ended' : 'state-prep';
    return '<span class="chip ' + cls + '">' + UI.esc(e.status || '备赛中') + '</span>';
  }

  // 辩手在这场比赛里的报名状态
  function myState(ev) {
    var me = Store.me();
    if (!me) return { text: '', tone: '', canSignup: false };
    if (Store.isAssembled(ev.id, me.id)) return { text: '已报名 · 在名单里', tone: 'green', canSignup: false };
    var app = Store.myApplication(ev.id, me.id);
    if (app && app.status === 'pending') return { text: '报名审核中', tone: 'pending', canSignup: false };
    if (app && app.status === 'rejected') return { text: '报名未通过', tone: 'danger', canSignup: true };
    return { text: '', tone: '', canSignup: true };
  }

  function card(ev, isLeader) {
    var b = Store.brief(ev.id);
    // 「已报名 / 审核中」是辩手视角的措辞，领队端不显示
    var my = isLeader ? { text: '', tone: '', canSignup: false } : myState(ev);
    var pending = Store.getPendingApplications(ev.id).length;

    var recruitText = b.recruit.need
      ? b.recruit.have + '/' + b.recruit.need + ' 人' + (b.recruit.full ? ' · 已齐' : ' · 缺 ' + (b.recruit.need - b.recruit.have))
      : b.recruit.have + ' 人';

    var stateChip = my.text
      ? '<span class="chip ' + (my.tone === 'green' ? 'green' : '') + '"' +
        (my.tone === 'danger' ? ' style="color:var(--danger);border-color:var(--danger);"' : '') + '>' + UI.esc(my.text) + '</span>'
      : '';

    // 辩手可报名时给一个直接报名的按钮（详情里也有）；被驳回的可以重新报名
    var signupBtn = '';
    if (!isLeader && my.canSignup) {
      var why = Store.applyBlockReason(ev.id, Store.me() ? Store.me().id : '');
      signupBtn = why
        ? '<span class="ev-hint">' + UI.esc(why) + '</span>'
        : '<button class="btn btn-sm btn-primary" data-signup="' + ev.id + '">' +
          (my.tone === 'danger' ? '重新报名' : '报名') + '</button>';
    }

    // 整条赛程链：小组赛 › 复赛第 1 轮 › 复赛第 2 轮 › 半决赛 › 决赛
    var route = (ev.schedule || []).map(function (s) {
      var cls = s.outcome === 'advanced' ? 'done'
        : s.outcome === 'eliminated' ? 'out'
        : (!b.ended && s.name === b.stageName ? 'cur' : '');
      return '<span class="ev-step ' + cls + '">' + UI.esc(s.name) + '</span>';
    }).join('<span class="ev-arrow">›</span>');

    return '<div class="ev-card' + (b.ended ? ' is-ended' : '') + '">' +
      '<div class="ev-top">' +
        '<div class="ev-name">' + UI.esc(ev.name) + '</div>' +
        '<div class="ev-tags">' + statusChip(ev) + stateChip +
          (isLeader && pending ? '<span class="chip" style="color:var(--status-pending);border-color:var(--status-pending);">待审核 ' + pending + '</span>' : '') +
        '</div>' +
      '</div>' +
      (route ? '<div class="ev-route">' + route + '</div>' : '') +
      '<div class="ev-meta">' +
        '<div class="ev-mi"><span class="ev-k">赛程</span><span class="ev-v">' + UI.esc(b.stageName) +
          '<em>第 ' + b.stageIndex + '/' + b.total + ' 轮</em></span></div>' +
        '<div class="ev-mi"><span class="ev-k">本轮对手</span><span class="ev-v">' + UI.esc(b.opponent) + '</span></div>' +
        '<div class="ev-mi"><span class="ev-k">正赛时间</span><span class="ev-v">' + UI.esc(b.dateText) + '</span></div>' +
        '<div class="ev-mi"><span class="ev-k">招募</span><span class="ev-v">' + UI.esc(recruitText) + '</span></div>' +
      '</div>' +
      '<div class="ev-foot">' +
        '<button class="btn btn-sm" data-detail="' + ev.id + '">查看详情</button>' +
        signupBtn +
        '<span class="ev-hint" style="margin-left:auto;">' + (b.ended ? '赛事已结束' : (isLeader ? '晋级 / 淘汰在赛历里登记' : '报名后由领队审核')) + '</span>' +
      '</div>' +
    '</div>';
  }

  function render() {
    var isLeader = Store.isLeader();
    var events = Store.getEvents().filter(function (e) { return e.kind !== 'practice'; });

    // 按下一个比赛日排序，最近的在前
    events = events.slice().sort(function (a, b) {
      var ba = Store.brief(a.id), bb = Store.brief(b.id);
      if (ba.ended !== bb.ended) return ba.ended ? 1 : -1;
      return String(ba.date || '9999').localeCompare(String(bb.date || '9999'));
    });

    var head = '<div class="page-head"><div><h1>赛事管理</h1><div class="sub">' +
      (isLeader ? '本队参加的正赛联赛。赛程、对手、正赛时间一屏看清，晋级与淘汰在赛历里登记'
                : '本队参加的正赛联赛，可报名参加，领队审核后进入名单') +
      '</div></div>' +
      (isLeader ? '<button class="btn btn-primary" id="btn-new-event">+ 新建赛事</button>' : '') +
      '</div>';

    if (events.length === 0) {
      return head + '<div class="empty">还没有赛事。' +
        (isLeader ? '先新建一场，或去「章程解析」把章程里的赛程导进来。' : '等领队创建赛事后就能报名。') +
        '<div class="actions">' +
        (isLeader ? '<button class="btn btn-primary" data-goto="parse">去解析章程</button>' +
          '<button class="btn" id="btn-new-event-2">新建赛事</button>' : '') +
        '</div></div>';
    }

    return head + '<div class="ev-list">' + events.map(function (e) { return card(e, isLeader); }).join('') + '</div>';
  }

  // ---------- 新建赛事 ----------
  function openNewEvent() {
    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.innerHTML = '<div class="modal">' +
      '<h2>新建赛事</h2>' +
      '<div class="form-grid">' +
        '<div class="form-row" style="grid-column:1/-1;"><label>赛事名称</label>' +
          '<input type="text" id="ne-name" placeholder="如：2026 首都高校辩论联赛"></div>' +
        '<div class="form-row"><label>首个轮次</label>' +
          '<input type="text" id="ne-stage" value="小组赛" placeholder="小组赛 / 初赛"></div>' +
        '<div class="form-row"><label>本轮日期</label><input type="date" id="ne-date"></div>' +
        '<div class="form-row"><label>正赛时间</label><input type="text" id="ne-time" placeholder="14:00"></div>' +
        '<div class="form-row"><label>本轮对手</label><input type="text" id="ne-opp" placeholder="待抽签"></div>' +
        '<div class="form-row"><label>招募人数</label><input type="number" id="ne-size" value="4" min="1"></div>' +
      '</div>' +
      '<div class="modal-ops"><button class="btn" id="ne-cancel">取消</button>' +
      '<button class="btn btn-primary" id="ne-save">创建</button></div>' +
    '</div>';
    document.body.appendChild(mask);
    function close() { mask.remove(); }
    UI.$('#ne-cancel', mask).addEventListener('click', close);
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });
    UI.$('#ne-save', mask).addEventListener('click', function () {
      var name = UI.$('#ne-name', mask).value.trim();
      if (!name) { UI.toast('请填赛事名称', true); return; }
      var ev = Store.addEvent({
        name: name,
        status: '招募中',
        recruitOpen: true,
        teamSize: Math.max(1, parseInt(UI.$('#ne-size', mask).value, 10) || 4),
        schedule: [{
          name: UI.$('#ne-stage', mask).value.trim() || '小组赛',
          date: UI.$('#ne-date', mask).value,
          time: UI.$('#ne-time', mask).value.trim(),
          opponent: UI.$('#ne-opp', mask).value.trim() || '待抽签',
          venue: '',
          outcome: 'pending'
        }]
      });
      Store.setCurrentEvent(ev.id);
      close();
      UI.toast('已创建「' + name + '」');
      global.Router.refresh();
    });
    var d = UI.$('#ne-date', mask);
    if (d) d.value = UI.today();
  }

  function bind(root) {
    UI.$$('[data-detail]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        Store.setCurrentEvent(b.dataset.detail);
        location.hash = '#/event';
      });
    });

    UI.$$('[data-signup]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        var me = Store.me();
        if (!me) return;
        var why = Store.applyBlockReason(b.dataset.signup, me.id);
        if (why) { UI.toast(why, true); return; }
        if (Store.applyToEvent(b.dataset.signup, me.id)) {
          UI.toast('报名已提交，等领队审核');
          global.Router.refresh();
        } else {
          UI.toast('报名失败，请刷新后重试', true);
        }
      });
    });

    UI.$$('[data-goto]', root).forEach(function (b) {
      b.addEventListener('click', function () { location.hash = '#/' + b.dataset.goto; });
    });

    ['btn-new-event', 'btn-new-event-2'].forEach(function (id) {
      var btn = document.getElementById(id);
      if (btn) btn.addEventListener('click', openNewEvent);
    });
  }

  global.Views = global.Views || {};
  global.Views.home = { render: render, bind: bind };
})(window);
