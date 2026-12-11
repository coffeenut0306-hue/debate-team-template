// ============================================================
// 视图：赛事详情
// 评分规则、招募情况、逐轮赛程、参赛名单与报名审核
// 评分规则不在首页露出，只在这里看
// ============================================================
(function (global) {
  'use strict';
  var UI = global.UI, Store = global.Store, DocLib = global.DocLib;

  function statusChip(e) {
    var cls = e.status === '招募中' ? 'state-open' : e.status === '已结束' ? 'state-ended' : 'state-prep';
    return '<span class="chip ' + cls + '">' + UI.esc(e.status || '备赛中') + '</span>';
  }

  // 评分规则：没检出就只写这一句，不硬编解释
  function scoringText(fmt) {
    var rule = fmt && fmt.scoringRule ? String(fmt.scoringRule) : '';
    if (!rule || rule.indexOf('未检出') === 0) {
      return '<span class="detail-warn">请向主办方再次确认</span>';
    }
    return UI.esc(rule);
  }

  function nodeState(s, cur) {
    if (s.outcome === 'advanced') return { cls: 'is-adv', text: '已晋级' };
    if (s.outcome === 'eliminated') return { cls: 'is-out', text: '已淘汰' };
    if (cur && s.id === cur.id) return { cls: 'is-cur', text: '本轮' };
    return { cls: 'is-future', text: '未开赛' };
  }

  // 比赛会议信息：领队填，全队都能看到（没参赛的也能来旁听）
  function meetingCard(ev, isLeader) {
    var mt = Store.getMeeting(ev.id);
    var body;
    if (!mt.no && !mt.note) {
      body = '<div class="meet-empty">' + (isLeader
        ? '还没填会议号。填好之后全队都能在赛事详情里看到。'
        : '领队还没填写本场会议信息，等填好后这里会显示会议号。') + '</div>';
    } else {
      body = '<div class="meet-row">' +
        '<div class="meet-main">' +
          '<span class="meet-k">会议号</span>' +
          '<span class="meet-no">' + (mt.no ? UI.esc(mt.no) : '未填写') + '</span>' +
          (mt.pwd ? '<span class="meet-pwd">入会码 ' + UI.esc(mt.pwd) + '</span>' : '') +
        '</div>' +
        (mt.no ? '<button class="btn btn-sm" data-copy="' + UI.esc(mt.no) + '">复制会议号</button>' : '') +
      '</div>' +
      (mt.note ? '<div class="meet-note">' + UI.esc(mt.note) + '</div>' : '') +
      (mt.at ? '<div class="meet-at">更新于 ' + UI.esc(mt.at) + '</div>' : '');
    }

    return '<div class="card">' +
      '<div class="card-title">比赛会议信息 <span class="chip">全队可见</span></div>' +
      body +
      (isLeader ? '<div class="ev-actions">' +
        '<button class="btn btn-sm" data-meeting-edit="' + ev.id + '">' + (mt.no ? '修改会议信息' : '填写会议信息') + '</button>' +
        (mt.no ? '<button class="btn btn-sm btn-danger" data-meeting-clear="' + ev.id + '">清空</button>' : '') +
      '</div>' : '') +
    '</div>';
  }

  // 评委信息：领队补充，赛前让队员知道会被谁评
  function judgesCard(ev, isLeader) {
    var list = Store.getJudges(ev.id);
    var rows = list.length === 0
      ? '<div class="meet-empty">' + (isLeader
        ? '还没录入评委。赛前把评委名单补上，队员准备会更有针对性。'
        : '领队还没录入本场评委信息。') + '</div>'
      : '<div class="judge-list">' + list.map(function (j) {
          return '<div class="judge-item">' +
            '<span class="judge-avatar">' + UI.esc((j.name || '待').slice(0, 1)) + '</span>' +
            '<span class="judge-body">' +
              '<span class="judge-name">' + UI.esc(j.name) +
                (j.note ? ' <span class="chip">' + UI.esc(j.note) + '</span>' : '') + '</span>' +
              '<span class="judge-org">' + UI.esc(j.org || '单位未填') + '</span>' +
            '</span>' +
            (isLeader ? '<button class="asg-x" data-judge-del="' + j.id + '" title="删除评委">×</button>' : '') +
          '</div>';
        }).join('') + '</div>';

    return '<div class="card">' +
      '<div class="card-title">评委信息 <span class="chip">' + list.length + ' 位</span></div>' +
      rows +
      (isLeader ? '<div class="ev-actions"><button class="btn btn-sm" data-judge-add="' + ev.id + '">+ 添加评委</button></div>' : '') +
    '</div>';
  }

  // 赛事资料归档：领队与参赛辩手都能传（Word / 飞书链接），全队可看
  function docsCard(ev) {
    var docs = Store.getEventDocs(ev.id);
    var can = Store.canEditDocs(ev.id);
    return '<div class="card">' +
      '<div class="card-title">赛事资料 <span class="chip">' + docs.length + ' 份</span>' +
        (can ? '' : ' <span class="chip muted">仅查看</span>') + '</div>' +
      '<div class="list-sub" style="margin:-4px 0 10px;">章程、立论稿、赛前材料都可以归档到这里；' +
        'Word / PDF 直接上传，飞书文档粘链接</div>' +
      DocLib.list({
        key: 'doc-' + ev.id,
        items: docs,
        canEdit: can,
        emptyText: can ? '还没有归档资料。' : '这场赛事还没有归档资料。',
        addText: '归档资料'
      }) +
    '</div>';
  }

  function render() {
    var ev = Store.getCurrentEvent();
    var isLeader = Store.isLeader();
    if (!ev) {
      return '<div class="page-head"><div><h1>赛事详情</h1></div></div>' +
        '<div class="empty">没有选中赛事。<div class="actions"><button class="btn" onclick="location.hash=\'#/\'">回到赛事管理</button></div></div>';
    }

    var fmt = Store.getFormat(ev.formatId);
    var b = Store.brief(ev.id);
    var cur = Store.currentStage(ev.id);
    var me = Store.me();

    // ---- 赛程时间线 ----
    var timeline = (ev.schedule || []).map(function (s, i) {
      var st = nodeState(s, cur);
      var canMark = isLeader && cur && s.id === cur.id && !b.ended;
      return '<div class="tl-item ' + st.cls + '">' +
        '<span class="tl-dot"></span>' +
        '<div class="tl-body">' +
          '<div class="tl-title">' + UI.esc(s.name) +
            '<span class="chip">第 ' + (i + 1) + ' 轮</span>' +
            '<span class="chip tl-state">' + st.text + '</span>' +
          '</div>' +
          '<div class="tl-sub">' + UI.esc(s.date || '日期待定') + (s.time ? ' ' + UI.esc(s.time) : '') +
            ' · 对手 ' + UI.esc(s.opponent || '待定') + (s.venue ? ' · ' + UI.esc(s.venue) : '') + '</div>' +
        '</div>' +
        (canMark ? '<div class="tl-ops">' +
          '<button class="btn btn-sm btn-primary" data-adv="' + s.id + '">晋级</button>' +
          '<button class="btn btn-sm btn-danger" data-out="' + s.id + '">淘汰</button>' +
        '</div>' : '') +
      '</div>';
    }).join('');

    // ---- 参赛名单（领队可编入 / 审核；辩手看名单 + 报名） ----
    var assembled = Store.getAssembledMembers(ev.id);
    var pending = Store.getPendingApplications(ev.id);
    var members = Store.getMembers();

    var assembledHtml = assembled.length === 0
      ? '<div class="list-sub" style="padding:6px 0;">名单还是空的。' + (isLeader ? '下面可以把队员加进来。' : '') + '</div>'
      : '<div class="asg-grid">' + assembled.map(function (m) {
          var degree = Store.degreeOf(m.grade);
          return '<div class="asg-item">' +
            '<span class="asg-avatar">' + UI.esc(m.name.slice(0, 1)) + '</span>' +
            '<span class="asg-body"><span class="asg-name">' + UI.esc(m.name) +
              (me && me.id === m.id ? ' <span class="chip zheng" style="font-size:10px;">我</span>' : '') + '</span>' +
            '<span class="asg-meta">' + UI.esc(m.grade || '年级未填') + (degree ? ' · ' + degree : '') + '</span></span>' +
            (isLeader ? '<button class="asg-x" data-remove="' + m.id + '" title="移出名单">×</button>' : '') +
          '</div>';
        }).join('') + '</div>';

    var leaderBlock = '';
    if (isLeader) {
      var candidates = members.filter(function (m) {
        if (Store.isAssembled(ev.id, m.id)) return false;
        return !pending.some(function (a) { return a.memberId === m.id; });
      });
      var candidateHtml = candidates.length === 0
        ? '<div class="list-sub" style="padding:4px 0;">全队都已在名单里。</div>'
        : '<div class="asg-add">' + candidates.map(function (m) {
            return '<button class="btn btn-sm" data-assemble="' + m.id + '">+ ' + UI.esc(m.name) +
              ' <span style="color:var(--ink-3);">' + UI.esc(m.grade || '') + '</span></button>';
          }).join('') + '</div>';

      var pendingHtml = pending.length === 0 ? '' :
        '<div class="asg-sub-title">待审核报名（' + pending.length + '）</div>' +
        pending.map(function (a) {
          var m = Store.getMember(a.memberId);
          if (!m) return '';
          return '<div class="app-row">' +
            '<div class="list-main">' +
              '<div class="list-title">' + UI.esc(m.name) +
                ' <span class="chip">' + UI.esc(m.grade || '') + '</span></div>' +
              '<div class="list-sub">' + UI.esc(a.at || '') + ' 报名</div>' +
            '</div>' +
            '<div class="list-ops">' +
              '<button class="btn btn-sm btn-primary" data-approve="' + m.id + '">通过</button>' +
              '<button class="btn btn-sm btn-danger" data-reject="' + m.id + '">驳回</button>' +
            '</div>' +
          '</div>';
        }).join('');

      leaderBlock = '<div class="asg-sub-title">加入名单</div>' + candidateHtml + pendingHtml +
        '<div class="ev-actions">' +
          '<button class="btn btn-sm" data-recruit="' + (ev.recruitOpen ? '0' : '1') + '">' +
            (ev.recruitOpen ? '截止报名' : '重新开放报名') + '</button>' +
          '<button class="btn btn-sm" data-goto="team">去队伍管理加新队员 →</button>' +
        '</div>';
    }

    // 辩手：报名状态
    var debaterBlock = '';
    if (!isLeader && me) {
      var why = Store.applyBlockReason(ev.id, me.id);
      var app = Store.myApplication(ev.id, me.id);
      if (Store.isAssembled(ev.id, me.id)) {
        debaterBlock = '<div class="alert-box ok" style="margin:16px 0 0;"><b>你已在参赛名单里</b> —— ' +
          UI.esc(ev.name) + ' · ' + UI.esc(me.grade || '年级未填') + '。赛程变动会同步到通知。</div>';
      } else if (app && app.status === 'pending') {
        debaterBlock = '<div class="alert-box" style="margin:16px 0 0;border-left-color:var(--status-pending);background:var(--primary-wash);">' +
          '<b style="color:var(--status-pending);">报名已提交，等待领队审核</b> —— 提交于 ' + UI.esc(app.at || '') + '。</div>';
      } else {
        debaterBlock = '<div class="alert-box" style="margin:16px 0 0;border-left-color:var(--primary);background:var(--primary-wash);">' +
          (why ? '<b>暂时不能报名</b> —— ' + UI.esc(why) + '。' : '<b>报名开放中</b> —— 报名后由领队审核，通过即进入参赛名单。') +
          (why ? '' : '<div style="margin-top:12px;"><button class="btn btn-primary" data-signup="' + ev.id + '">报名参加</button></div>') +
        '</div>';
      }
    }

    var rec = b.recruit;
    var recruitDesc = rec.need
      ? rec.have + '/' + rec.need + ' 人 · ' + (rec.full ? '已招募完全' : '还差 ' + (rec.need - rec.have) + ' 人')
      : rec.have + ' 人';

    return '' +
      '<div class="back-row"><a href="#/" class="back-link">← 赛事管理</a></div>' +
      '<div class="page-head"><div>' +
        '<h1>' + UI.esc(ev.name) + '</h1>' +
        '<div class="sub">' + statusChip(ev) + ' <span class="chip">' + UI.esc(b.stageName) + ' · 第 ' + b.stageIndex + '/' + b.total + ' 轮</span>' +
          (b.ended ? ' <span class="chip state-ended">赛事已结束</span>' : '') + '</div>' +
      '</div>' +
      '<button class="btn" data-goto="calendar">在赛历中查看 →</button>' +
      '</div>' +

      // 关键信息
      '<div class="card">' +
        '<div class="card-title">赛事信息</div>' +
        '<div class="detail-grid">' +
          '<div class="detail-cell"><span class="detail-k">当前轮次</span><span class="detail-v">' + UI.esc(b.stageName) + '</span></div>' +
          '<div class="detail-cell"><span class="detail-k">本轮对手</span><span class="detail-v">' + UI.esc(b.opponent) + '</span></div>' +
          '<div class="detail-cell"><span class="detail-k">正赛时间</span><span class="detail-v">' + UI.esc(b.dateText) + '</span></div>' +
          '<div class="detail-cell"><span class="detail-k">赛制</span><span class="detail-v">' + UI.esc(fmt ? fmt.name : '未关联赛制') + '</span></div>' +
          '<div class="detail-cell"><span class="detail-k">招募情况</span><span class="detail-v">' + UI.esc(recruitDesc) + '</span></div>' +
          '<div class="detail-cell"><span class="detail-k">评分规则</span><span class="detail-v">' + scoringText(fmt) + '</span></div>' +
        '</div>' +
      '</div>' +

      // 会议号 + 评委：不参赛的辩手也要能看到
      meetingCard(ev, isLeader) +
      judgesCard(ev, isLeader) +
      docsCard(ev) +

      // 赛程
      '<div class="card">' +
        '<div class="card-title">赛程 <span class="chip">共 ' + (ev.schedule || []).length + ' 轮</span></div>' +
        '<div class="timeline">' + (timeline || '<div class="list-sub">还没排赛程，去「章程解析」把章程里的轮次导进来。</div>') + '</div>' +
        (isLeader ? '<div class="list-sub" style="margin-top:12px;">比赛日到了之后，在每一轮的右侧登记「晋级 / 淘汰」，登记后赛事自动推进。</div>' : '') +
      '</div>' +

      // 名单
      '<div class="card">' +
        '<div class="card-title">参赛名单 <span class="chip">' + assembled.length + ' 人</span></div>' +
        assembledHtml +
        debaterBlock +
        leaderBlock +
      '</div>';
  }

  function bind(root) {
    var ev = Store.getCurrentEvent();
    if (!ev) return;

    UI.$$('[data-goto]', root).forEach(function (b) {
      b.addEventListener('click', function () { location.hash = '#/' + b.dataset.goto; });
    });

    // 领队：登记本轮结果
    UI.$$('[data-adv]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        if (!confirm('登记本轮为「晋级」？赛程会推进到下一轮，并通知参赛队员。')) return;
        Store.markStage(ev.id, b.dataset.adv, 'advanced');
        UI.toast('已登记晋级');
        global.Router.refresh();
      });
    });
    UI.$$('[data-out]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        if (!confirm('登记本轮为「淘汰」？这场赛事会结束，并通知参赛队员。')) return;
        Store.markStage(ev.id, b.dataset.out, 'eliminated');
        UI.toast('已登记淘汰，赛事结束');
        global.Router.refresh();
      });
    });

    // 领队：编入 / 移出 / 审核 / 报名开关
    UI.$$('[data-assemble]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        var m = Store.getMember(b.dataset.assemble);
        if (!m) return;
        Store.assembleMember(ev.id, m.id);
        UI.toast('已把 ' + m.name + ' 加入名单，并发送通知');
        global.Router.refresh();
      });
    });
    UI.$$('[data-remove]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        var m = Store.getMember(b.dataset.remove);
        if (!m) return;
        if (!confirm('把 ' + m.name + ' 移出参赛名单？TA 会收到通知。')) return;
        Store.removeFromAssembly(ev.id, m.id);
        UI.toast('已移出 ' + m.name);
        global.Router.refresh();
      });
    });
    UI.$$('[data-approve]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        var m = Store.getMember(b.dataset.approve);
        if (!m) return;
        Store.reviewApplication(ev.id, m.id, true);
        UI.toast('已通过 ' + m.name + ' 的报名');
        global.Router.refresh();
      });
    });
    UI.$$('[data-reject]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        var m = Store.getMember(b.dataset.reject);
        if (!m) return;
        Store.reviewApplication(ev.id, m.id, false);
        UI.toast('已驳回 ' + m.name + ' 的报名');
        global.Router.refresh();
      });
    });
    UI.$$('[data-recruit]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        var open = b.dataset.recruit === '1';
        Store.setRecruit(ev.id, open);
        UI.toast(open ? '已开放报名' : '已截止报名');
        global.Router.refresh();
      });
    });

    // 领队：会议信息 / 评委
    UI.$$('[data-copy]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        var text = b.dataset.copy || '';
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () {
            UI.toast('会议号已复制：' + text);
          }, function () {
            UI.toast('复制失败，请手动选中会议号', true);
          });
        } else {
          UI.toast('当前环境不支持一键复制，请手动选中：' + text, true);
        }
      });
    });
    UI.$$('[data-meeting-edit]', root).forEach(function (b) {
      b.addEventListener('click', function () { openMeetingModal(ev); });
    });
    UI.$$('[data-meeting-clear]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        if (!confirm('清空本场会议信息？全队将看不到会议号。')) return;
        Store.updateMeeting(ev.id, { no: '', pwd: '', note: '' });
        UI.toast('会议信息已清空');
        global.Router.refresh();
      });
    });
    UI.$$('[data-judge-add]', root).forEach(function (b) {
      b.addEventListener('click', function () { openJudgeModal(ev); });
    });
    UI.$$('[data-judge-del]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        if (!confirm('删除这位评委？')) return;
        Store.removeJudge(ev.id, b.dataset.judgeDel);
        UI.toast('已删除评委');
        global.Router.refresh();
      });
    });

    // 辩手：报名
    UI.$$('[data-signup]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        var me = Store.me();
        if (!me) return;
        var why = Store.applyBlockReason(ev.id, me.id);
        if (why) { UI.toast(why, true); return; }
        if (Store.applyToEvent(ev.id, me.id)) {
          UI.toast('报名已提交，等领队审核');
          global.Router.refresh();
        }
      });
    });

    // 赛事资料归档
    DocLib.bind(root, {
      key: 'doc-' + ev.id,
      items: Store.getEventDocs(ev.id),
      canEdit: Store.canEditDocs(ev.id),
      addTitle: '归档赛事资料',
      addHint: 'Word / PDF 直接上传；飞书文档、视频粘贴链接',
      onAdd: function (doc) {
        Store.addEventDoc(ev.id, doc);
        UI.toast('已归档「' + (doc.title || '资料') + '」');
        global.Router.refresh();
      },
      onRemove: function (item) {
        Store.removeEventDoc(ev.id, item.id);
        if (item.fid && global.FileStore) global.FileStore.remove(item.fid);
        UI.toast('已删除资料');
        global.Router.refresh();
      }
    });
  }

  // ---------- 会议信息弹窗（领队） ----------
  function openMeetingModal(ev) {
    var mt = Store.getMeeting(ev.id);
    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.innerHTML = '<div class="modal">' +
      '<h2>比赛会议信息</h2>' +
      '<div class="list-sub" style="margin:-14px 0 18px;">填好后全队都能看到，包括本次没有参赛的队员</div>' +
      '<div class="form-grid">' +
        '<div class="form-row" style="grid-column:1/-1;"><label>会议号</label>' +
          '<input type="text" id="mt-no" value="' + UI.esc(mt.no) + '" placeholder="如 823-116-905 或会议链接"></div>' +
        '<div class="form-row"><label>入会码 / 密码</label>' +
          '<input type="text" id="mt-pwd" value="' + UI.esc(mt.pwd) + '" placeholder="没有可留空"></div>' +
        '<div class="form-row"><label>备注</label>' +
          '<input type="text" id="mt-note" value="' + UI.esc(mt.note) + '" placeholder="如 腾讯会议 · 提前 10 分钟试音"></div>' +
      '</div>' +
      '<div class="modal-ops">' +
        '<button class="btn" id="mt-cancel">取消</button>' +
        '<button class="btn btn-primary" id="mt-save">保存并通知全队</button>' +
      '</div>' +
    '</div>';
    document.body.appendChild(mask);

    function close() { mask.remove(); }
    UI.$('#mt-cancel', mask).addEventListener('click', close);
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });
    UI.$('#mt-save', mask).addEventListener('click', function () {
      Store.updateMeeting(ev.id, {
        no: UI.$('#mt-no', mask).value.trim(),
        pwd: UI.$('#mt-pwd', mask).value.trim(),
        note: UI.$('#mt-note', mask).value.trim()
      });
      close();
      UI.toast('会议信息已保存，全队可见');
      global.Router.refresh();
    });
  }

  // ---------- 添加评委弹窗（领队） ----------
  function openJudgeModal(ev) {
    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.innerHTML = '<div class="modal">' +
      '<h2>添加评委</h2>' +
      '<div class="form-grid">' +
        '<div class="form-row"><label>姓名</label><input type="text" id="jd-name" placeholder="如 陈立群"></div>' +
        '<div class="form-row"><label>单位 / 身份</label><input type="text" id="jd-org" placeholder="如 某某大学辩论队教练"></div>' +
        '<div class="form-row" style="grid-column:1/-1;"><label>备注</label><input type="text" id="jd-note" placeholder="如 主评 / 赛前一周公布"></div>' +
      '</div>' +
      '<div class="modal-ops">' +
        '<button class="btn" id="jd-cancel">取消</button>' +
        '<button class="btn btn-primary" id="jd-save">添加</button>' +
      '</div>' +
    '</div>';
    document.body.appendChild(mask);

    function close() { mask.remove(); }
    UI.$('#jd-cancel', mask).addEventListener('click', close);
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });
    UI.$('#jd-save', mask).addEventListener('click', function () {
      var name = UI.$('#jd-name', mask).value.trim();
      if (!name) { UI.toast('请填评委姓名', true); return; }
      Store.addJudge(ev.id, {
        name: name,
        org: UI.$('#jd-org', mask).value.trim(),
        note: UI.$('#jd-note', mask).value.trim()
      });
      close();
      UI.toast('已添加评委');
      global.Router.refresh();
    });
  }

  global.Views = global.Views || {};
  global.Views.event = { render: render, bind: bind };
})(window);
