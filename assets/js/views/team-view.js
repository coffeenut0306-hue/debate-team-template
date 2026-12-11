// ============================================================
// 视图：队伍（单队管理，队名与校名来自 brand.js）
// 领队端「队伍管理」：队员名单 + 学历/年级标签筛选 + 增删改 + 履历
//   辩位不在这里管（辩位在章程解析的环节表里看，队伍管理只管人）
// 辩手端「参赛信息」：按赛事看同场队友与履历 + 自己的履历 + 赛事资料归档
// ============================================================
(function (global) {
  'use strict';
  var UI = global.UI, Store = global.Store, Auth = global.Auth, DocLib = global.DocLib;

  var GRADES = (Auth && Auth.GRADES) || ['26级本科生', '25级本科生', '24级本科生'];

  // 筛选状态留在模块里，点标签只重画列表，不整页刷新
  var filt = { degree: '全部', year: '全部' };
  // 履历默认是「只读浏览」状态；只有点了编辑才露出文字框，保存/取消后收起
  var resumeEditing = false;
  // 上一次保存的结果，常驻在卡片上。toast 一闪就没了，用户会以为「存了但没上云」
  var resumeNotice = null;
  var DEGREES = ['全部', '本科', '硕士', '博士'];
  var YEARS = [
    { key: '全部', label: '全部年级' },
    { key: '25', label: '25级及以上' },
    { key: '24', label: '24级及以上' },
    { key: '23', label: '23级及以上' }
  ];

  function statusChip(e) {
    var cls = e.status === '招募中' ? 'state-open' : e.status === '已结束' ? 'state-ended' : 'state-prep';
    return '<span class="chip ' + cls + '">' + UI.esc(e.status || '备赛中') + '</span>';
  }

  // 领队与管理员都能管人（管理员从后台登录后也应看到队伍管理，而不是「参赛信息」）
  function canManage() {
    if (Store.isLeader()) return true;
    return !!(Auth && Auth.isAdmin && Auth.isAdmin());
  }

  function render() {
    return canManage() ? renderLeader() : renderDebater();
  }

  // ---------- 领队端：队伍管理 ----------
  function renderLeader() {
    var members = Store.getMembers();
    var team = Store.getTeam();
    var shown = Store.filterMembers(filt);

    var head = '<div class="page-head"><div><h1>队伍管理</h1><div class="sub">' +
      UI.esc(team.name) + ' · ' + members.length + ' 名注册队员。按学历和年级筛人，赛前点兵不用翻整份名单' +
      '</div></div>' +
      '<button class="btn btn-primary" id="add-member">+ 添加队员</button>' +
    '</div>';

    var filterBar = '<div class="filter-bar">' +
      '<span class="filter-label">学历</span>' +
      DEGREES.map(function (d) {
        return '<button class="tag-chip sm' + (filt.degree === d ? ' on' : '') + '" data-degree="' + d + '">' +
          (d === '全部' ? '全部' : d) + '</button>';
      }).join('') +
      '<span class="filter-sep"></span>' +
      '<span class="filter-label">年级</span>' +
      YEARS.map(function (y) {
        return '<button class="tag-chip sm' + (filt.year === y.key ? ' on' : '') + '" data-year="' + y.key + '">' +
          y.label + '</button>';
      }).join('') +
    '</div>' +
    '<div class="filter-note">年级筛选只作用于本科生（「25级及以上」= 25、24、23 …）；硕士、博士不参与年级筛选。</div>';

    var listCard = '<div class="card">' +
      '<div class="card-title">队员 <span class="chip" id="team-count">' + shown.length + ' / ' + members.length + ' 人</span></div>' +
      filterBar +
      '<div id="team-list">' + listRows(shown) + '</div>' +
    '</div>';

    // 辩位可视化入口保留一句提示，不再放辩位字段
    var tipCard = '<div class="card">' +
      '<div class="card-title">怎么分工</div>' +
      '<div class="list-sub">队伍管理只维护「人」。具体谁打几辩，去「章程解析」看这场赛事的环节表，' +
        '按持方和辩位查每个位置要负责哪些环节。</div>' +
      '<div class="ev-actions"><button class="btn btn-sm" data-goto="parse">去查看辩位环节 →</button></div>' +
    '</div>';

    return head + listCard + renderTeamFreeCard(members) + tipCard;
  }

  // 本地演示模式没有服务端把关：辩手进「队伍管理」也能拿到整份名单。
  // 云端 RPC 已经把手机号对辩手收口了，这里补一道，两种模式行为一致。
  function maskPhone(p) {
    return String(p || '').replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2');
  }
  function canSeePhone(m) {
    if (typeof Auth !== 'undefined' && Auth && Auth.isAdmin && Auth.isAdmin()) return true;
    if (Store.isLeader()) return true;
    var s = Store.getSession ? Store.getSession() : null;
    return !!(s && s.memberId && m && s.memberId === m.id);
  }

  function listRows(list) {
    if (!list.length) {
      return '<div class="empty" style="padding:36px 16px;">没有符合条件的队员。<br>换个筛选条件，或添加新队员。</div>';
    }
    return list.map(function (m) {
      var roleChip = m.role === '领队'
        ? '<span class="chip zheng">领队</span>'
        : '<span class="chip">辩手</span>';
      var degree = Store.degreeOf(m.grade);
      var degreeChip = degree ? '<span class="chip">' + degree + '</span>' : '';
      var hasAccount = !!Store.findAccountByMember(m.id);
      var eventCount = Store.eventsOfMember(m.id).length;
      var contact = m.phone ? ' · ' + UI.esc(canSeePhone(m) ? m.phone : maskPhone(m.phone)) : '';
      return '<div class="list-row">' +
        '<span class="asg-avatar">' + UI.esc(String(m.name || '?').slice(0, 1)) + '</span>' +
        '<div class="list-main">' +
          '<div class="list-title">' + UI.esc(m.name) + ' ' + degreeChip + roleChip +
            (hasAccount ? '' : ' <span class="chip muted">未开通账号</span>') + '</div>' +
          '<div class="list-sub">' + UI.esc(m.grade || '年级未填') + contact +
            ' · 参赛 ' + eventCount + ' 次' +
            (m.resumeAt ? ' · 履历更新于 ' + UI.esc(m.resumeAt) : ' · 未填履历') + '</div>' +
        '</div>' +
        '<div class="list-ops">' +
          '<button class="btn btn-sm" data-resume="' + m.id + '">履历</button>' +
          '<button class="btn btn-sm" data-act="edit" data-id="' + m.id + '">编辑</button>' +
          '<button class="btn btn-sm btn-danger" data-act="del" data-id="' + m.id + '">移除</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  // ---------- 辩手端：参赛信息 ----------
  function renderDebater() {
    var me = Store.me();
    if (!me) {
      return '<div class="page-head"><div><h1>参赛信息</h1></div></div>' +
        '<div class="empty">当前身份没有绑定队员，无法查看参赛信息。</div>';
    }

    var myEvents = Store.eventsOfMember(me.id).slice().sort(function (a, b) {
      var ba = Store.brief(a.id), bb = Store.brief(b.id);
      if (ba.ended !== bb.ended) return ba.ended ? 1 : -1;
      return String(bb.date || '').localeCompare(String(ba.date || ''));
    });

    var mateIds = {};
    myEvents.forEach(function (e) {
      (e.assembled || []).forEach(function (id) { if (id !== me.id) mateIds[id] = true; });
    });
    var mateCount = Object.keys(mateIds).length;

    var head = '<div class="page-head"><div><h1>参赛信息</h1><div class="sub">' +
      '我参加过的 ' + myEvents.length + ' 项赛事，与 ' + mateCount + ' 位队友同场过；' +
      '点「履历」看对方的参赛经历，资料归档里可以传 Word 或飞书链接' +
      '</div></div></div>';

    var resumeCard = renderResumeEditor(me);
    var freeCard = renderFreeTimeCard(me);

    if (myEvents.length === 0) {
      return head + resumeCard + freeCard +
        '<div class="card"><div class="card-title">我的参赛</div>' +
        '<div class="empty" style="padding:28px 12px;">还没有进入任何赛事的参赛名单。<br>' +
        '报名通过、或被领队编入名单后，这里会显示同场队友和他们的履历。</div></div>';
    }

    var eventCards = myEvents.map(function (ev) {
      var b = Store.brief(ev.id);
      var list = Store.getAssembledMembers(ev.id);
      var docs = Store.getEventDocs(ev.id);

      var rows = list.map(function (m) {
        var isMe = m.id === me.id;
        var shared = isMe ? myEvents.length : Store.sharedEventCount(me.id, m.id);
        var roleChip = m.role === '领队' ? '<span class="chip zheng">领队</span>' : '';
        var degree = Store.degreeOf(m.grade);
        return '<div class="list-row">' +
          '<span class="asg-avatar">' + UI.esc(String(m.name || '?').slice(0, 1)) + '</span>' +
          '<div class="list-main">' +
            '<div class="list-title">' + UI.esc(m.name) +
              (degree ? ' <span class="chip">' + degree + '</span>' : '') + roleChip +
              (isMe ? ' <span class="chip zheng">我</span>' : '') + '</div>' +
            '<div class="list-sub">' + UI.esc(m.grade || '年级未填') +
              ' · ' + (isMe ? '我参赛 ' + myEvents.length + ' 项'
                            : '与我共同参赛 ' + shared + ' 场') +
              (m.resumeAt ? ' · 履历更新于 ' + UI.esc(m.resumeAt) : ' · 未填履历') + '</div>' +
          '</div>' +
          '<div class="list-ops">' +
            '<button class="btn btn-sm" data-resume="' + m.id + '">' + (isMe ? '我的履历' : '简历') + '</button>' +
          '</div>' +
        '</div>';
      }).join('');

      return '<div class="card">' +
        '<div class="card-title">' + UI.esc(ev.name) + ' ' + statusChip(ev) +
          '<span class="chip">' + UI.esc(b.stageName) + '</span>' +
          (b.ended ? '<span class="chip state-ended">已结束</span>' : '') + '</div>' +
        '<div class="list-sub" style="margin:-6px 0 8px;">对手 ' + UI.esc(b.opponent) +
          ' ｜ 正赛时间 ' + UI.esc(b.dateText) + '</div>' +
        '<div class="asg-sub-title">本次队友（' + list.length + ' 人）</div>' +
        (rows || '<div class="list-sub">这份名单里还没有其他人。</div>') +
        '<div class="asg-sub-title">资料归档 <span class="chip">' + docs.length + ' 份</span></div>' +
        DocLib.list({
          key: 'doc-' + ev.id,
          items: docs,
          canEdit: Store.canEditDocs(ev.id),
          emptyText: Store.canEditDocs(ev.id)
            ? '还没有资料。可以把章程、立论稿、模辩录像链接归档到这里，全队都能看到。'
            : '这份赛事还没有归档资料。',
          addText: '归档资料'
        }) +
      '</div>';
    }).join('');

    return head + resumeCard + freeCard + eventCards;
  }

  // 同步状态条：把「存到哪了」写在卡片上，而不是靠一闪而过的 toast
  function renderSyncNote(me) {
    var cs = global.CloudSync;
    var cloud = !!(cs && cs.cloudMode && cs.cloudMode());

    if (!cloud) {
      return '<div class="resume-sync is-local" id="resume-sync">本机演示模式：履历只存在这台设备上</div>';
    }

    // 会话丢了（换浏览器、清缓存、过期）：本地身份还在，但云端写不进去
    if (!(cs.signedIn && cs.signedIn())) {
      return '<div class="resume-sync is-err" id="resume-sync">' +
        '云端登录已失效，改动存不进云端。<a href="#/login" data-goto-login>重新登录</a>' +
      '</div>';
    }

    // 上一次保存的结果优先展示
    if (resumeNotice) {
      return '<div class="resume-sync ' + (resumeNotice.kind === 'ok' ? 'is-ok' : 'is-err') +
        '" id="resume-sync">' + UI.esc(resumeNotice.text) + '</div>';
    }

    // 本机还有一份没传上去的（会话断了时暂存的）
    var p = (cs.pendingResume && cs.pendingResume()) || null;
    if (p && me && p.memberId === me.id) {
      return '<div class="resume-sync is-err" id="resume-sync">' +
        '本机暂存了一份没传上去的履历，登录状态下刷新会自动补传。' +
      '</div>';
    }

    if (me && me.resumeAt) {
      return '<div class="resume-sync is-ok" id="resume-sync">已同步到云端 · ' + UI.esc(me.resumeAt) + '</div>';
    }
    return '<div class="resume-sync is-ok" id="resume-sync">云端已连接，保存后会立刻同步给全队</div>';
  }

  function renderResumeEditor(me) {
    var hasResume = !!(me.resumeHtml && me.resumeHtml.trim());
    var title = '<div class="card-title">我的履历' +
      (me.resumeAt ? ' <span class="chip">更新于 ' + UI.esc(me.resumeAt) + '</span>' : '') + '</div>';

    var note = renderSyncNote(me);

    // 有内容且不在编辑态：直接给一份渲染好的、只读的成品，像看简历一样看
    if (hasResume && !resumeEditing) {
      return '<div class="card">' + title + note +
        '<div class="resume-read resume-body">' + UI.sanitizeHtml(me.resumeHtml) + '</div>' +
        '<div class="resume-foot">' +
          '<button class="btn btn-sm" id="resume-edit">编辑履历</button>' +
          '<span class="list-sub" style="margin:0;">领队可以随时查看这份履历</span>' +
        '</div>' +
      '</div>';
    }

    // 编辑态（或还没有履历）：才出文字框
    return '<div class="card">' + title + note +
      '<div class="list-sub" style="margin-bottom:12px;">' +
        (hasResume
          ? '改完点保存，就会换成新的浏览版；不保存就点取消。'
          : '支持直接粘贴 HTML（从公众号、文档复制来的排版会保留），保存后所有人看到的是渲染好的版本。') +
      '</div>' +
      '<textarea id="my-resume" class="resume-input" placeholder="例如：' +
        '&lt;h3&gt;参赛经历&lt;/h3&gt;&lt;ul&gt;&lt;li&gt;2025 校赛 四强&lt;/li&gt;&lt;/ul&gt;">' +
        UI.esc(me.resumeHtml || '') + '</textarea>' +
      '<div class="resume-foot">' +
        '<button class="btn btn-primary" id="resume-save">保存履历</button>' +
        (hasResume ? '<button class="btn" id="resume-cancel">取消</button>' : '') +
        '<button class="btn" id="resume-preview">预览效果</button>' +
        (hasResume
          ? '<span class="list-sub" style="margin:0;">已有履历，领队可随时查看</span>'
          : '<span class="list-sub" style="margin:0;">还没有履历</span>') +
      '</div>' +
      '<div class="resume-preview" id="resume-preview-box" style="display:none;"></div>' +
    '</div>';
  }

  // ---------- 空闲时段 ----------
  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }
  function nowStamp() {
    var d = new Date();
    return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' +
      pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function toMin(s) {
    var m = String(s || '').match(/^(\d{1,2}):(\d{2})$/);
    return m ? (+m[1]) * 60 + (+m[2]) : null;
  }
  function fmtMin(v) { return pad2(Math.floor(v / 60)) + ':' + pad2(v % 60); }

  // 求若干人当天可用区间的交集
  function intersectRanges(lists) {
    var cur = (lists[0] || []).map(function (r) { return { a: toMin(r.from), b: toMin(r.to) }; })
      .filter(function (r) { return r.a != null && r.b != null && r.b > r.a; });
    for (var i = 1; i < lists.length && cur.length; i++) {
      var nxt = (lists[i] || []).map(function (r) { return { a: toMin(r.from), b: toMin(r.to) }; })
        .filter(function (r) { return r.a != null && r.b != null && r.b > r.a; });
      var res = [];
      cur.forEach(function (x) {
        nxt.forEach(function (y) {
          var a = Math.max(x.a, y.a), b = Math.min(x.b, y.b);
          if (b > a) res.push({ a: a, b: b });
        });
      });
      cur = res;
    }
    return cur.map(function (r) { return { from: fmtMin(r.a), to: fmtMin(r.b) }; });
  }

  function slotsSummary(slots, limit) {
    var list = (slots || []).filter(function (s) { return s && s.date; }).slice(0, limit || 6);
    if (!list.length) return '';
    return '<div class="free-days">' + list.map(function (s) {
      var tags = s.mode === 'except'
        ? '<span class="free-tag is-none">除 ' +
            ((s.except || []).map(function (r) { return r.from + '–' + r.to; }).join('、') || '整天') + ' 外均可</span>'
        : (s.ranges || []).map(function (r) {
            return '<span class="free-tag">' + r.from + '–' + r.to + '</span>';
          }).join('');
      return '<div class="free-day"><b>' + UI.esc(String(s.date).slice(5)) + '</b>' + tags + '</div>';
    }).join('') + '</div>';
  }

  // 辩手：填自己的空闲时间（一句话，解析成结构化时段）
  function renderFreeTimeCard(me) {
    var rec = Store.freetimeOf(me.id);
    var has = !!(rec && rec.raw && String(rec.raw).trim());
    var title = '<div class="card-title">我的空闲时间' +
      (has && rec.updatedAt ? ' <span class="chip">更新于 ' + UI.esc(rec.updatedAt) + '</span>' : '') + '</div>';

    return '<div class="card">' + title +
      '<div class="list-sub" style="margin-bottom:10px;">' +
        '一句话就行，例如「除了周三晚上有课，其他时间都可以」。领队据此找全队共同空档，用来约集训和模辩。' +
      '</div>' +
      '<textarea id="my-free" class="resume-input" rows="3" placeholder="例如：除了周六晚上有课，其他时间都可以">' +
        UI.esc(has ? rec.raw : '') + '</textarea>' +
      '<div class="resume-foot">' +
        '<button class="btn" id="free-parse">识别一下</button>' +
        '<button class="btn btn-primary" id="free-save">保存空闲时间</button>' +
        (has
          ? '<span class="list-sub" style="margin:0;">已登记，改完再点保存</span>'
          : '<span class="list-sub" style="margin:0;">还没登记</span>') +
      '</div>' +
      '<div class="free-preview" id="free-preview"' + (has ? '' : ' style="display:none;"') + '>' +
        (has ? slotsSummary(rec.slots) : '') +
      '</div>' +
    '</div>';
  }

  // 领队：看全队登记情况 + 一键算共同空档
  function renderTeamFreeCard(members) {
    var filled = members.filter(function (m) { return !!Store.freetimeOf(m.id); });
    var rows = members.map(function (m) {
      var rec = Store.freetimeOf(m.id);
      var sub = rec
        ? '更新于 ' + UI.esc(rec.updatedAt || '') + ' · ' + ((rec.slots || []).length) + ' 天可用'
        : '还没登记';
      return '<div class="list-row">' +
        '<span class="asg-avatar">' + UI.esc(String(m.name || '?').slice(0, 1)) + '</span>' +
        '<div class="list-main">' +
          '<div class="list-title">' + UI.esc(m.name) +
            (m.role === '领队' ? ' <span class="chip zheng">领队</span>' : '') + '</div>' +
          '<div class="list-sub">' + sub + '</div>' +
        '</div>' +
        '<div class="list-ops">' +
          (rec
            ? '<button class="btn btn-sm" data-see-free="' + m.id + '">看时段</button>'
            : '<span class="chip muted">未登记</span>') +
        '</div>' +
      '</div>';
    }).join('');

    return '<div class="card">' +
      '<div class="card-title">全队空闲时段 <span class="chip">已填 ' + filled.length + ' / ' +
        members.length + ' 人</span></div>' +
      '<div class="list-sub" style="margin-bottom:10px;">' +
        (filled.length
          ? '点「算共同空档」看所有已登记的人都能来的时段；没登记的人不参与计算。'
          : '还没有人登记空闲时段。队员在「参赛信息」里填一句就行。') +
      '</div>' +
      '<div class="ev-actions" style="margin-bottom:10px;">' +
        '<button class="btn btn-primary btn-sm" id="free-common-btn"' +
          (filled.length < 2 ? ' disabled' : '') + '>算共同空档</button>' +
        (filled.length < 2 ? '<span class="list-sub" style="margin:0;">至少 2 人登记才能算</span>' : '') +
      '</div>' +
      '<div id="free-common-out"></div>' +
      (members.length ? rows : '<div class="empty" style="padding:28px 12px;">名单还是空的。</div>') +
    '</div>';
  }

  function bindFreeTime(root, me) {
    // ---- 辩手 ----
    var parseBtn = UI.$('#free-parse', root);
    var freeSave = UI.$('#free-save', root);

    function preview(r) {
      var box = UI.$('#free-preview', root);
      if (!box) return;
      box.style.display = '';
      box.innerHTML = slotsSummary(r.slots, 8) +
        ((r.notes && r.notes.length)
          ? '<div class="list-sub" style="margin-top:8px;">' + UI.esc(r.notes.join('；')) + '</div>'
          : '');
    }

    if (parseBtn) parseBtn.addEventListener('click', function () {
      if (!global.SfFree) { UI.toast('解析模块没加载', true); return; }
      var raw = (UI.$('#my-free', root) || {}).value || '';
      var r = global.SfFree.parse(raw, {});
      if (!r.count) { UI.toast((r.notes && r.notes[0]) || '没识别出空闲时段', true); return; }
      preview(r);
    });

    if (freeSave) freeSave.addEventListener('click', function () {
      if (freeSave.disabled) return;
      if (!global.SfFree) { UI.toast('解析模块没加载', true); return; }
      var who = Store.me();
      if (!who) { UI.toast('请先登录', true); return; }
      var raw = ((UI.$('#my-free', root) || {}).value || '').trim();
      if (!raw) { UI.toast('先写一句你的空闲时间', true); return; }
      var r = global.SfFree.parse(raw, {});
      if (!r.count) { UI.toast((r.notes && r.notes[0]) || '没识别出空闲时段，换个说法试试', true); return; }

      var payload = { raw: raw, slots: r.slots, updatedAt: nowStamp() };
      var cs = global.CloudSync;

      if (cs && cs.cloudMode && cs.cloudMode()) {
        if (!cs.signedIn || !cs.signedIn()) { UI.toast('云端登录已失效，请重新登录后再保存', true); return; }
        if (!who.id) { UI.toast('这个账号还没绑定队员档案，请让管理员绑定', true); return; }
        freeSave.disabled = true;
        freeSave.textContent = '正在保存…';
        cs.saveFreeTime(who.id, payload).then(function () {
          UI.toast('空闲时间已同步到云端');
          global.Router.refresh();
        }).catch(function (e) {
          freeSave.disabled = false;
          freeSave.textContent = '保存空闲时间';
          UI.toast((e && e.message) || '保存失败，请重试', true);
        });
        return;
      }

      Store.setFreeTime(who.id, payload);
      UI.toast('空闲时间已保存到本机');
      global.Router.refresh();
    });

    // ---- 领队：看某人时段 ----
    UI.$$('[data-see-free]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        var m = Store.getMember(b.dataset.seeFree);
        var rec = m && Store.freetimeOf(m.id);
        if (!m) return;
        var mask = document.createElement('div');
        mask.className = 'modal-mask';
        mask.innerHTML = '<div class="modal">' +
          '<h2>' + UI.esc(m.name) + ' 的空闲时间</h2>' +
          '<div class="list-sub" style="margin:-12px 0 14px;">' +
            (rec && rec.updatedAt ? '更新于 ' + UI.esc(rec.updatedAt) : '') +
            (rec && rec.raw ? '<div style="margin-top:8px;">原话：' + UI.esc(rec.raw) + '</div>' : '') +
          '</div>' +
          (rec ? (slotsSummary(rec.slots, 30) || '<div class="empty" style="padding:24px 10px;">没有可用的时段</div>')
               : '<div class="empty" style="padding:24px 10px;">还没登记</div>') +
          '<div class="modal-ops"><button class="btn" id="fs-close">关闭</button></div>' +
        '</div>';
        document.body.appendChild(mask);
        function close() { mask.remove(); }
        UI.$('#fs-close', mask).addEventListener('click', close);
        mask.addEventListener('click', function (e) { if (e.target === mask) close(); });
      });
    });

    // ---- 领队：算共同空档 ----
    var commonBtn = UI.$('#free-common-btn', root);
    if (commonBtn) commonBtn.addEventListener('click', function () {
      var out = UI.$('#free-common-out', root);
      if (!out) return;

      var people = Store.getMembers().map(function (m) {
        var rec = Store.freetimeOf(m.id);
        if (!rec || !rec.slots || !rec.slots.length) return null;
        return { name: m.name, days: Store.concreteSlots(rec.slots) };
      }).filter(Boolean);

      if (people.length < 2) {
        out.innerHTML = '<div class="import-status tone-err">至少需要 2 人有登记才能算共同空档。</div>';
        return;
      }

      var dates = {};
      people.forEach(function (p) {
        p.days.forEach(function (d) { if (d.date) dates[d.date] = 1; });
      });

      var hits = [];
      Object.keys(dates).sort().forEach(function (date) {
        var per = people.map(function (p) {
          var day = p.days.filter(function (d) { return d.date === date; })[0];
          return day ? day.ranges : [];
        });
        // 有一个人这天完全没空 → 这天就不可能凑齐
        if (per.some(function (r) { return !r.length; })) return;
        var inter = intersectRanges(per);
        if (inter.length) hits.push({ date: date, ranges: inter });
      });

      var head = '<div class="list-sub" style="margin:4px 0 10px;">按 ' + people.length +
        ' 名已登记队员求交集，共找到 ' + hits.length + ' 天全员都能来的时段。</div>';

      if (!hits.length) {
        out.innerHTML = '<div class="import-status tone-err">' + head +
          '<div style="margin-top:6px;">这 ' + people.length +
          ' 人近期没有共同空档。可以让没登记的队员补登记，或放宽到「多数人可到」。</div></div>';
        return;
      }

      out.innerHTML = '<div class="import-status tone-ok">' + head +
        slotsSummary(hits.map(function (h) { return { date: h.date, mode: 'free', ranges: h.ranges }; }), 10) +
        '</div>';
    });
  }

  function bind(root) {
    var isLeader = canManage();

    // ---- 领队：筛选（只重画列表，不刷新整页）----
    function repaint() {
      var shown = Store.filterMembers(filt);
      var box = UI.$('#team-list', root);
      if (box) box.innerHTML = listRows(shown);
      var cnt = UI.$('#team-count', root);
      if (cnt) cnt.textContent = shown.length + ' / ' + Store.getMembers().length + ' 人';
      UI.$$('[data-degree]', root).forEach(function (b) {
        b.classList.toggle('on', b.dataset.degree === filt.degree);
      });
      UI.$$('[data-year]', root).forEach(function (b) {
        b.classList.toggle('on', b.dataset.year === filt.year);
      });
      bindRows(root);
    }

    UI.$$('[data-degree]', root).forEach(function (b) {
      b.addEventListener('click', function () { filt.degree = b.dataset.degree; repaint(); });
    });
    UI.$$('[data-year]', root).forEach(function (b) {
      b.addEventListener('click', function () { filt.year = b.dataset.year; repaint(); });
    });

    // ---- 领队：添加 / 编辑 / 移除（按 member id，筛选后下标会变）----
    var add = UI.$('#add-member', root);
    if (add) add.addEventListener('click', function () { openMemberModal(null); });

    bindRows(root);

    // ---- 空闲时段：辩手填写 / 领队查看与算共同空档 ----
    bindFreeTime(root, Store.me());

    // ---- 辩手：编辑自己的履历 ----
    var editBtn = UI.$('#resume-edit', root);
    if (editBtn) editBtn.addEventListener('click', function () {
      resumeEditing = true;
      var y = window.scrollY;
      global.Router.refresh();
      window.scrollTo(0, y);
      var box = UI.$('#my-resume', root);
      if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
    });

    var cancelBtn = UI.$('#resume-cancel', root);
    if (cancelBtn) cancelBtn.addEventListener('click', function () {
      resumeEditing = false;
      var y = window.scrollY;
      global.Router.refresh();
      window.scrollTo(0, y);
    });

    var save = UI.$('#resume-save', root);
    if (save) {
      save.addEventListener('click', function () {
        if (save.disabled) return;
        var me = Store.me();
        if (!me) return;
        var raw = UI.$('#my-resume', root).value;
        var d = new Date();
        var at = String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') +
          ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
        var y = window.scrollY;

        function done() {
          resumeEditing = false;
          resumeNotice = { kind: 'ok', text: '已同步到云端 · ' + at };
          UI.toast('履历已保存，已同步到云端');
          global.Router.refresh();
          window.scrollTo(0, y);
        }
        function failed(text) {
          // 关键：存不上就明说，并且留在编辑态，别把用户刚敲的内容吞掉
          save.disabled = false;
          save.textContent = '保存履历';

          // 同时把内容暂存在本机：会话恢复后自动补传，用户不用重打一遍
          var cs0 = global.CloudSync;
          var stashed = false;
          if (cs0 && cs0.stashResume && me && me.id) {
            stashed = cs0.stashResume(me.id, raw, at);
          }
          var msg = (text || '保存失败') + (stashed ? '；内容已暂存在本机，重新登录后会自动补传' : '');
          resumeNotice = { kind: 'err', text: msg };

          // 状态条就地变红，不用刷新页面（刷新会把输入框里的文字冲掉）
          var bar = UI.$('#resume-sync', root);
          if (bar) {
            bar.className = 'resume-sync is-err';
            bar.textContent = msg;
          }
          UI.toast(text || '保存失败，请重试', true);
        }

        // 云端模式：先写云，成功了再收起输入框。写不上就不装成功。
        var cs = global.CloudSync;
        if (cs && cs.cloudMode && cs.cloudMode()) {
          if (!cs.signedIn || !cs.signedIn()) {
            failed('云端会话已失效，请重新登录后再保存');
            return;
          }
          if (!me.id) {
            failed('这个账号还没绑定队员档案，请让管理员在后台绑定');
            return;
          }
          save.disabled = true;
          save.textContent = '正在保存…';
          cs.saveResume(me.id, raw, at).then(done).catch(function (e) {
            failed((e && e.message) || '保存失败');
          });
          return;
        }

        // 本地演示模式：只写本机
        Store.updateMember(me.id, { resumeHtml: raw, resumeAt: at });
        done();
      });
    }

    var prev = UI.$('#resume-preview', root);
    if (prev) {
      prev.addEventListener('click', function () {
        var box = UI.$('#resume-preview-box', root);
        var raw = UI.$('#my-resume', root).value;
        if (!raw.trim()) {
          box.style.display = 'none';
          UI.toast('还没有填内容', true);
          return;
        }
        box.innerHTML = '<div class="resume-body">' + UI.sanitizeHtml(raw) + '</div>';
        box.style.display = '';
      });
    }

    UI.$$('[data-goto]', root).forEach(function (b) {
      b.addEventListener('click', function () { location.hash = '#/' + b.dataset.goto; });
    });

    // ---- 辩手：每个赛事的资料归档 ----
    if (!isLeader) {
      var me0 = Store.me();
      if (me0) {
        Store.eventsOfMember(me0.id).forEach(function (ev) {
          bindDocs(root, ev.id);
        });
      }
    }
  }

  // 列表里的按钮要在筛选重画后重新绑，所以单独抽出来
  function bindRows(root) {
    UI.$$('[data-act="edit"]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        var m = Store.getMember(b.dataset.id);
        if (m) openMemberModal(m);
      });
    });

    UI.$$('[data-act="del"]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        var m = Store.getMember(b.dataset.id);
        if (!m || b.disabled) return;
        if (!confirm('确认移除队员 ' + m.name + '？同时会从各赛事名单里移除，并注销登录账号。')) return;
        var cs = global.CloudSync;
        if (cs && cs.cloudMode && cs.cloudMode()) {
          b.disabled = true;
          b.textContent = '移除中…';
          cs.removeMember(m.id).then(function () {
            UI.toast('已移除 ' + m.name);
            global.Router.refresh();
          }).catch(function (e) {
            b.disabled = false;
            b.textContent = '移除';
            UI.toast((e && e.message) || '云端删除失败，未做任何改动', true);
          });
          return;
        }
        Store.removeMember(m.id);
        UI.toast('已移除 ' + m.name);
        global.Router.refresh();
      });
    });

    UI.$$('[data-resume]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        var m = Store.getMember(b.dataset.resume);
        if (!m) return;
        if (!Store.canViewResume(Store.me(), m)) {
          UI.toast('只有同场队友可以查看这份履历', true);
          return;
        }
        openResumeModal(m);
      });
    });
  }

  function bindDocs(root, eventId) {
    var items = Store.getEventDocs(eventId);
    DocLib.bind(root, {
      key: 'doc-' + eventId,
      items: items,
      canEdit: Store.canEditDocs(eventId),
      addTitle: '归档赛事资料',
      addHint: 'Word / PDF 直接上传；飞书文档、网盘视频粘贴链接即可',
      onAdd: function (doc) {
        Store.addEventDoc(eventId, doc);
        UI.toast('已归档「' + (doc.title || '资料') + '」');
        global.Router.refresh();
      },
      onRemove: function (item) {
        Store.removeEventDoc(eventId, item.id);
        if (item.fid && global.FileStore) global.FileStore.remove(item.fid);
        UI.toast('已删除资料');
        global.Router.refresh();
      }
    });
  }

  // ---------- 队员编辑弹窗（领队，无辩位）----------
  function openMemberModal(member) {
    var isEdit = !!member;
    var name = member ? member.name : '';
    var role = member ? member.role : '辩手';
    var grade = member ? (member.grade || '') : GRADES[0];
    var phone = member ? (member.phone || '') : '';
    var note = member ? member.note : '';

    // 年级按学历分组，便于挑
    function groupOf(g) { return Store.degreeOf(g) || '其他'; }
    var groups = {};
    GRADES.forEach(function (g) {
      var k = groupOf(g);
      (groups[k] = groups[k] || []).push(g);
    });
    if (grade && GRADES.indexOf(grade) < 0) {
      var k0 = groupOf(grade) || '其他';
      (groups[k0] = groups[k0] || []).unshift(grade);
    }
    var gradeOpts = Object.keys(groups).map(function (k) {
      return '<optgroup label="' + UI.esc(k) + '">' + groups[k].map(function (g) {
        return '<option value="' + UI.esc(g) + '"' + (g === grade ? ' selected' : '') + '>' + UI.esc(g) + '</option>';
      }).join('') + '</optgroup>';
    }).join('');

    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.innerHTML = '<div class="modal">' +
      '<h2>' + (isEdit ? '编辑队员' : '添加队员') + '</h2>' +
      '<div class="list-sub" style="margin:-14px 0 16px;">队伍管理只维护人和年级；辩位在赛事的环节表里看</div>' +
      '<div class="form-grid">' +
        '<div class="form-row"><label>姓名</label><input type="text" id="fm-name" value="' + UI.esc(name) + '"></div>' +
        '<div class="form-row"><label>角色</label><select id="fm-role">' +
          ['辩手', '领队'].map(function (r) { return '<option' + (r === role ? ' selected' : '') + '>' + r + '</option>'; }).join('') +
        '</select></div>' +
        '<div class="form-row" style="grid-column:1/-1;"><label>年级 / 学历</label><select id="fm-grade">' + gradeOpts + '</select></div>' +
        '<div class="form-row"><label>手机号</label><input type="tel" id="fm-phone" maxlength="11" value="' + UI.esc(phone) + '" placeholder="11 位手机号"></div>' +
        (isEdit ? '' :
          '<div class="form-row"><label>学号</label><input type="text" id="fm-sid" placeholder="填写即可开通登录账号"></div>') +
        '<div class="form-row" style="grid-column:1/-1;"><label>备注</label><input type="text" id="fm-note" value="' + UI.esc(note) + '" placeholder="如：新人，赛制理解成本高"></div>' +
      '</div>' +
      (isEdit ? '' : '<div class="auth-hint" style="margin-top:-4px;">填了学号就会同时开通账号：账号为姓名，密码为学号；不填则只建档案、暂不能登录</div>') +
      '<div class="modal-ops">' +
        '<button class="btn" id="fm-cancel">取消</button>' +
        '<button class="btn btn-primary" id="fm-save">保存</button>' +
      '</div>' +
    '</div>';
    document.body.appendChild(mask);

    function close() { mask.remove(); }
    UI.$('#fm-cancel', mask).addEventListener('click', close);
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });
    var fmSave = UI.$('#fm-save', mask);
    fmSave.addEventListener('click', function () {
      if (fmSave.disabled) return;
      var data = {
        name: UI.$('#fm-name', mask).value.trim() || '未命名队员',
        role: UI.$('#fm-role', mask).value,
        grade: UI.$('#fm-grade', mask).value,
        phone: UI.$('#fm-phone', mask).value.trim(),
        note: UI.$('#fm-note', mask).value.trim()
      };
      var sidEl = UI.$('#fm-sid', mask);
      var sid = sidEl ? sidEl.value.trim() : '';
      var cs = global.CloudSync;
      var cloud = !!(cs && cs.cloudMode && cs.cloudMode());

      function finish(text) { close(); UI.toast(text); global.Router.refresh(); }
      function fail(text) { fmSave.disabled = false; fmSave.textContent = '保存'; UI.toast(text, true); }

      // ---------- 云端模式：先写云，成功才关弹窗 ----------
      if (cloud) {
        fmSave.disabled = true;
        fmSave.textContent = '保存中…';
        if (isEdit) {
          cs.upsertMember({
            id: member.id, name: data.name, role: data.role,
            grade: data.grade, phone: data.phone, note: data.note
          }).then(function () {
            finish('已更新 ' + data.name);
          }).catch(function (e) {
            fail((e && e.message) || '云端更新失败');
          });
          return;
        }
        // 新建：学号合法才顺手开号
        var pw = /^\d{6,16}$/.test(sid) ? sid : '';
        cs.addMemberWithAccount({
          name: data.name, role: data.role, grade: data.grade,
          phone: data.phone, note: data.note, username: data.name, password: pw
        }).then(function (res) {
          if (!sid) { finish('已添加 ' + data.name); return; }
          if (!pw) { finish('已添加 ' + data.name + '（学号需 6–16 位数字，未开通账号）'); return; }
          if (res.account) { finish('已添加 ' + data.name + '，账号已开通'); return; }
          finish('已添加 ' + data.name + '，但账号未开通：' + (res.accountError || '未知原因'));
        }).catch(function (e) {
          fail((e && e.message) || '云端新增失败');
        });
        return;
      }

      // ---------- 本地演示模式 ----------
      if (isEdit) {
        Store.updateMember(member.id, data);
        UI.toast('已更新 ' + data.name);
      } else {
        var m = Store.addMember(data);
        if (sid) {
          if (!/^\d{6,16}$/.test(sid)) {
            UI.toast('学号应为 6–16 位数字，队员已添加但未开通账号', true);
          } else if (Store.findAccount(data.name)) {
            UI.toast('姓名已存在同名账号，未开通登录', true);
          } else {
            Auth.createAccountForMember(m, sid);
            UI.toast('已添加 ' + data.name + '，账号已开通');
          }
        } else {
          UI.toast('已添加 ' + data.name);
        }
      }
      close();
      global.Router.refresh();
    });
  }

  // ---------- 履历查看弹窗 ----------
  function openResumeModal(m) {
    var me = Store.me();
    var isSelf = me && me.id === m.id;
    var isLeader = Store.isLeader();

    var events = (isLeader || isSelf)
      ? Store.eventsOfMember(m.id)
      : Store.sharedEvents(me ? me.id : '', m.id);

    var eventRows = events.length === 0
      ? '<div class="list-sub">还没有参赛记录。</div>'
      : events.map(function (e) {
          var b = Store.brief(e.id);
          return '<div class="resume-ev">' +
            '<span class="resume-ev-name">' + UI.esc(e.name) + '</span>' +
            '<span class="chip">' + UI.esc(b.stageName) + '</span>' +
            (b.ended ? '<span class="chip state-ended">已结束</span>' : '') +
          '</div>';
        }).join('');

    var body = (m.resumeHtml && m.resumeHtml.trim())
      ? '<div class="resume-body">' + UI.sanitizeHtml(m.resumeHtml) + '</div>'
      : '<div class="empty" style="padding:36px 18px;">' + UI.esc(m.name) + ' 还没有填写履历</div>';

    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.innerHTML = '<div class="modal">' +
      '<h2>' + UI.esc(m.name) + ' 的履历</h2>' +
      '<div class="list-sub" style="margin:-12px 0 16px;">' +
        UI.esc(m.grade || '年级未填') +
        (Store.degreeOf(m.grade) ? ' · ' + Store.degreeOf(m.grade) : '') +
        (m.resumeAt ? ' · 更新于 ' + UI.esc(m.resumeAt) : '') +
      '</div>' +
      '<div class="asg-sub-title" style="margin-top:0;">' +
        (isLeader || isSelf ? '参赛记录' : '与我共同参加的赛事') + '（' + events.length + '）</div>' +
      eventRows +
      '<div class="asg-sub-title">履历</div>' +
      body +
      '<div class="modal-ops"><button class="btn" id="rs-close">关闭</button></div>' +
    '</div>';
    document.body.appendChild(mask);

    function close() { mask.remove(); }
    UI.$('#rs-close', mask).addEventListener('click', close);
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });
  }

  global.Views = global.Views || {};
  global.Views.team = { render: render, bind: bind };
})(window);
