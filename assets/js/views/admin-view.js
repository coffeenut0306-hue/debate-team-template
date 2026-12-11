// ============================================================
// 视图：管理后台（管理员专用）
// 职责：
//   1. 决定哪个账号是领队（改角色，队伍页标签跟着变）
//   2. 创建队员账号（姓名 + 学号，初始口令 = 学号）
//   3. Excel / CSV / Word 批量导入名单，逐行核对后再入库
// 说明：这是「后台能力」的前端原型。口令校验在前端完成，
//      拿到源码的人理论上可绕过；正式版必须换成服务端认证 + 服务端写入。
// ============================================================
(function (global) {
  'use strict';
  var UI = global.UI, Store = global.Store, Auth = global.Auth, Importer = global.Importer;

  var GRADES = (Auth && Auth.GRADES) || ['26级本科生', '25级本科生', '24级本科生'];

  // 导入草稿：放在模块里，整页重绘后还在，不会因为点了个按钮就丢
  var draft = { rows: [], source: '', fileName: '', warnings: [] };
  var adminMsg = '';

  function pad(n) { return String(n).padStart(2, '0'); }
  function todayShort() {
    var d = new Date();
    return pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  // ---------- 单行体检 ----------
  function judge(rec, index, all) {
    var issues = [];
    var name = String(rec.name || '').trim();
    if (!name) issues.push('缺姓名');
    else if (!/^[\u4e00-\u9fa5·]{2,8}$/.test(name)) issues.push('姓名不像中文名');

    if (!rec.sid) issues.push('缺学号');
    else if (/e\+\d+$/i.test(String(rec.sid))) issues.push('学号被表格存成了科学计数');
    else if (!/^\d{6,16}$/.test(String(rec.sid))) issues.push('学号应为 6–16 位数字');

    if (!rec.grade) issues.push('年级没认出来');
    else if (!/^\d{2}级(本科生|硕士研究生|博士研究生)$/.test(rec.grade)) issues.push('年级写法不认识');

    if (rec.phone && !/^1[3-9]\d{9}$/.test(String(rec.phone))) issues.push('手机号格式不对');

    // 同名：库里已有账号 → 不能再建；同一批里重复 → 只留第一条
    var dupOf = '';
    if (name && Store.findAccount(name)) dupOf = '已有同名账号';
    if (!dupOf && name) {
      var first = (all || []).find(function (r, i) {
        return i !== index && String(r.name || '').trim() === name;
      });
      if (first) dupOf = '本表内重复';
    }

    return { issues: issues, dup: dupOf };
  }

  function rejudgeAll() {
    draft.rows.forEach(function (r, i) {
      var j = judge(r, i, draft.rows);
      r.issues = j.issues;
      r.dup = j.dup;
      r.ok = !j.issues.length && !j.dup;
    });
  }

  // ---------- 管理后台登录 ----------
  function renderLogin() {
    return '' +
      '<div class="page-head"><div><h1>管理后台</h1>' +
        '<div class="sub">仅管理员可进。这里的改动会直接写入队务数据，请谨慎操作</div>' +
      '</div></div>' +
      '<div class="card admin-login">' +
        '<div class="card-title">管理员登录</div>' +
        '<form id="adm-form" autocomplete="off">' +
          '<div class="form-grid">' +
            '<div class="form-row"><label>管理员账号</label>' +
              '<input type="text" id="adm-user" value="' + UI.esc((Auth && Auth.ADMIN_USER) || '') + '" placeholder="管理员账号">' +
            '</div>' +
            '<div class="form-row"><label>口令</label>' +
              '<input type="password" id="adm-pass" placeholder="管理员口令">' +
            '</div>' +
          '</div>' +
          '<div class="import-status" id="adm-err" style="' + (adminMsg ? '' : 'display:none;') + '">' + UI.esc(adminMsg) + '</div>' +
          '<div class="import-actions" style="margin-top:14px;">' +
            '<button class="btn btn-primary" type="submit" id="adm-login">进入后台</button>' +
            '<span class="import-hint">口令只保存摘要，页面无法回显。忘记后无法在页面里找回：没改过口令的账号，由部署者把源码里的初始口令换掉并调高 ADMIN_SEED_VER 后重新部署；已经改过又忘了，只能清空本站浏览器数据重新初始化（业务数据先导一份完整快照）。</span>' +
          '</div>' +
        '</form>' +
      '</div>';
  }

  // ---------- 账号表 ----------
  function accountRows() {
    var accounts = Store.getAccounts().slice().sort(function (a, b) {
      var order = { leader: 0, debater: 1, admin: 2 };
      return (order[a.role] || 9) - (order[b.role] || 9);
    });
    return accounts.map(function (a) {
      var m = a.memberId ? Store.getMember(a.memberId) : null;
      var roleChip = a.role === 'leader'
        ? '<span class="chip role-leader">领队</span>'
        : a.role === 'admin'
          ? '<span class="chip role-admin">管理员</span>'
          : '<span class="chip">辩手</span>';
      var ops = a.role === 'admin'
        ? '<span class="adm-muted">不可修改</span>'
        : (a.role === 'leader'
          ? '<button class="btn btn-sm" data-role-set="' + a.id + '" data-next="debater">改为辩手</button>'
          : '<button class="btn btn-sm btn-primary" data-role-set="' + a.id + '" data-next="leader">设为领队</button>') +
          '<button class="btn btn-sm" data-pw-reset="' + a.id + '">重置口令</button>' +
          '<button class="btn btn-sm btn-danger" data-acc-del="' + a.id + '">删除</button>';

      return '<tr>' +
        '<td class="adm-name">' + UI.esc(a.name || a.username) + '</td>' +
        '<td class="adm-user">' + UI.esc(a.username) + '</td>' +
        '<td>' + roleChip + '</td>' +
        '<td class="adm-muted">' + UI.esc(m ? ('已绑定 · ' + (m.grade || '年级未填')) : '未绑定队员') + '</td>' +
        '<td class="adm-ops">' + ops + '</td>' +
      '</tr>';
    }).join('');
  }

  // ---------- 导入预览 ----------
  function previewHtml() {
    if (!draft.rows.length) {
      return '<div class="list-sub" style="padding:6px 0;">还没有读入名单。选一个 Excel / CSV / Word 文件，或把表格文字粘进来。</div>';
    }

    var bad = draft.rows.filter(function (r) { return !r.ok; }).length;
    var picked = draft.rows.filter(function (r) { return r.pick && r.ok; }).length;

    var rows = draft.rows.map(function (r, i) {
      var gradeOpts = GRADES.slice();
      if (r.grade && gradeOpts.indexOf(r.grade) < 0) gradeOpts.unshift(r.grade);
      return '<tr class="adm-row' + (r.ok ? '' : ' is-bad') + '" data-idx="' + i + '">' +
        '<td class="adm-pick"><input type="checkbox" data-pick="' + i + '"' + (r.pick && r.ok ? ' checked' : '') + (r.ok ? '' : ' disabled') + '></td>' +
        '<td><input type="text" data-f="name" data-i="' + i + '" value="' + UI.esc(r.name || '') + '" placeholder="姓名"></td>' +
        '<td><input type="text" data-f="sid" data-i="' + i + '" value="' + UI.esc(r.sid || '') + '" placeholder="学号"></td>' +
        '<td><select data-f="grade" data-i="' + i + '">' +
          gradeOpts.map(function (g) {
            return '<option value="' + UI.esc(g) + '"' + (g === r.grade ? ' selected' : '') + '>' + UI.esc(g) + '</option>';
          }).join('') +
          '<option value=""' + (r.grade ? '' : ' selected') + '>— 请选择 —</option>' +
        '</select></td>' +
        '<td><input type="text" data-f="phone" data-i="' + i + '" value="' + UI.esc(r.phone || '') + '" placeholder="手机（可空）"></td>' +
        '<td class="adm-issue">' +
          (r.dup ? '<span class="chip chip-warn">' + UI.esc(r.dup) + '</span>' : '') +
          (r.issues && r.issues.length ? UI.esc(r.issues.join('、')) : '') +
          (r.gradeGuess && r.ok ? '<div class="adm-hint">学历按本科推断</div>' : '') +
        '</td>' +
      '</tr>';
    }).join('');

    return '<div class="adm-sum">' +
        '读到 <b>' + draft.rows.length + '</b> 行，可导入 <b>' + picked + '</b> 人' +
        (bad ? '，<span class="adm-bad">' + bad + ' 行有问题</span>' : '') +
        (draft.fileName ? ' · 来源：' + UI.esc(draft.fileName) : '') +
      '</div>' +
      (draft.warnings && draft.warnings.length
        ? '<div class="import-status tone-warn">' + UI.esc(draft.warnings.join('；')) + '</div>' : '') +
      '<div class="table-wrap"><table class="adm-table">' +
        '<tr><th class="adm-pick">导入</th><th>姓名</th><th>学号（初始口令）</th><th>年级</th><th>手机</th><th>检查结果</th></tr>' +
        rows +
      '</table></div>' +
      '<div class="import-actions" style="margin-top:12px;">' +
        '<button class="btn btn-primary" id="ad-import-btn"' + (picked ? '' : ' disabled') + '>确认导入 ' + picked + ' 人</button>' +
        '<button class="btn" id="ad-clear">清空</button>' +
        '<span class="import-hint">导入的是「队员 + 登录账号」，初始口令为学号；领队身份可在上面的账号表里设</span>' +
      '</div>';
  }

  function fmtWhen(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  // 导入快照前，先把「拿什么覆盖什么」摆清楚
  function snapPreviewHtml(snapCounts, current, exportedAt, cloudOn, redacted) {
    var fields = [
      ['账号', 'accounts'], ['队员', 'members'], ['赛事', 'events'],
      ['模辩', 'matches'], ['通知', 'notifications'], ['空闲时段', 'freetimes']
    ];
    return '<div class="adm-sum" style="margin-top:14px;">' +
        '<div><b>快照已读取</b>' +
          (exportedAt ? '<span class="adm-muted">导出时间 ' + UI.esc(fmtWhen(exportedAt)) + '</span>' : '') +
        '</div></div>' +
      (redacted
        ? '<div class="import-status tone-warn" style="margin:10px 0;">' +
            '<b>这是业务备份（顶栏「导出备份」导出的那种），不含账号口令。</b><br>' +
            '赛事、队员、赛制、模辩、通知会被这份文件替换；<b>本机已有账号的登录口令保持不变</b>，不会把谁锁在门外。' +
            '备份里新增的账号需要领队或管理员在「队伍管理」里重置口令后才能登录。' +
          '</div>'
        : '') +
      '<div class="list-sub" style="margin-bottom:8px;">' +
        (cloudOn
          ? '确认后会整份写入云端数据库（单事务，中途失败不留半截数据）。覆盖后想回退，再导入一次旧快照即可。'
          : '导入会用快照替换当前全部数据。覆盖后想回退，再导入一次旧快照即可。') +
      '</div>' +
      '<div class="table-wrap"><table class="adm-table">' +
        '<tr><th>内容</th><th>当前</th><th>快照</th></tr>' +
        fields.map(function (f) {
          return '<tr><td>' + f[0] + '</td><td class="adm-muted">' + (current[f[1]] || 0) + '</td>' +
            '<td><b>' + (snapCounts[f[1]] || 0) + '</b></td></tr>';
        }).join('') +
      '</table></div>' +
      '<div class="import-actions" style="margin-top:12px;">' +
        '<button class="btn btn-primary" id="adm-snap-apply">' +
          (redacted ? '确认导入业务数据' : '确认用快照覆盖') + '</button>' +
        '<button class="btn" id="adm-snap-cancel">取消</button>' +
        '<span class="import-hint">' +
          (cloudOn ? '写入云端后全队立即生效，管理员账号不会被顶掉' : '导入后需要重新登录') +
        '</span>' +
      '</div>';
  }

  function renderConsole() {
    var accounts = Store.getAccounts();
    var leaders = accounts.filter(function (a) { return a.role === 'leader'; }).length;
    var debaters = accounts.filter(function (a) { return a.role === 'debater'; }).length;
    var orphans = Store.getMembers().filter(function (m) { return !Store.findAccountByMember(m.id) && !Store.findAccount(m.name); });
    var c = Store.counts();
    var cloudOn = !!(global.CloudSync && global.CloudSync.cloudMode && global.CloudSync.cloudMode());

    var head = '<div class="page-head"><div><h1>管理后台</h1>' +
      '<div class="sub">账号与权限总控：谁能进领队端、队里有哪些人、名单怎么进系统</div></div>' +
      '<button class="btn" id="adm-logout">退出管理后台</button></div>';

    var stats = '<div class="adm-stats">' +
      '<div class="adm-stat"><b>' + accounts.length + '</b><span>账号总数</span></div>' +
      '<div class="adm-stat"><b>' + leaders + '</b><span>领队</span></div>' +
      '<div class="adm-stat"><b>' + debaters + '</b><span>辩手</span></div>' +
      '<div class="adm-stat' + (orphans.length ? ' is-warn' : '') + '"><b>' + orphans.length + '</b><span>队员未开号</span></div>' +
    '</div>';

    var accCard = '<div class="card">' +
      '<div class="card-title">账号与权限 <span class="chip">' + accounts.length + ' 个</span></div>' +
      '<div class="list-sub" style="margin-bottom:10px;">「设为领队」后，该账号登录即为领队端，能看章程解析、编队、改赛程。最后一个领队不允许撤销。</div>' +
      '<div class="table-wrap"><table class="adm-table">' +
        '<tr><th>姓名</th><th>登录账号</th><th>角色</th><th>绑定队员</th><th>操作</th></tr>' +
        accountRows() +
      '</table></div>' +
    '</div>';

    var createCard = '<div class="card">' +
      '<div class="card-title">新建账号</div>' +
      '<form id="ad-create" autocomplete="off">' +
        '<div class="form-grid">' +
          '<div class="form-row"><label>姓名（也是登录账号）</label><input type="text" id="ad-name" placeholder="真实姓名"></div>' +
          '<div class="form-row"><label>学号（初始口令）</label><input type="text" id="ad-sid" placeholder="6–16 位数字"></div>' +
          '<div class="form-row"><label>年级</label><select id="ad-grade">' +
            GRADES.map(function (g) { return '<option value="' + UI.esc(g) + '">' + UI.esc(g) + '</option>'; }).join('') +
          '</select></div>' +
          '<div class="form-row"><label>手机（可空）</label><input type="text" id="ad-phone" placeholder="11 位手机号"></div>' +
          '<div class="form-row"><label>身份</label><select id="ad-role">' +
            '<option value="debater">辩手</option><option value="leader">领队</option>' +
          '</select></div>' +
        '</div>' +
        '<div class="import-actions" style="margin-top:12px;">' +
          '<button class="btn btn-primary" type="submit">创建并下发账号</button>' +
          '<span class="import-hint">同名队员已存在时只补账号，不会重复建人</span>' +
        '</div>' +
      '</form>' +
    '</div>';

    var importCard = '<div class="card">' +
      '<div class="card-title">批量导入名单</div>' +
      '<div class="adm-steps">' +
        '<span class="adm-step"><b>1</b> 选文件</span>' +
        '<span class="adm-step"><b>2</b> 逐行核对</span>' +
        '<span class="adm-step"><b>3</b> 确认导入</span>' +
      '</div>' +
      '<div class="import-pane" style="margin-bottom:14px;">' +
        '<div class="ip-head">名单文件 <span class="chip">Excel / CSV / Word</span></div>' +
        '<input type="file" id="ad-file" accept=".xlsx,.xls,.csv,.docx,.txt" style="display:none;">' +
        '<div class="import-actions">' +
          '<button class="btn btn-primary" id="ad-file-btn">选择文件</button>' +
          '<button class="btn" id="ad-tpl">下载导入模板</button>' +
          '<span class="import-hint">支持的列：姓名 / 学号 / 年级 / 手机。表头换种叫法也认（学籍号、联系电话…）</span>' +
        '</div>' +
        '<div class="import-status" id="ad-file-status">文件不上传服务器，全部在浏览器本地解析。</div>' +
        '<div class="import-or"><span>或者把表格文字粘进来（一行一人，Tab 或空格分隔）</span></div>' +
        '<textarea id="ad-paste" class="chapter-input" style="min-height:90px;" placeholder="陈思远	20250001	25级本科生	13800138001"></textarea>' +
        '<div class="import-actions" style="margin-top:10px;">' +
          '<button class="btn" id="ad-paste-btn">解析粘贴内容</button>' +
        '</div>' +
      '</div>' +
      '<div id="ad-preview">' + previewHtml() + '</div>' +
    '</div>';

    var dataCard = '<div class="card">' +
      '<div class="card-title">数据导出与迁移 <span class="chip">可备份 · 可恢复</span></div>' +
      '<div class="list-sub" style="margin-bottom:10px;">当前数据：账号 ' + c.accounts + ' · 队员 ' + c.members +
        ' · 赛事 ' + c.events + ' · 模辩 ' + c.matches +
        (cloudOn ? ' · 空闲时段 ' + (c.freetimes || 0) : '') + '</div>' +
      '<div class="import-pane">' +
        '<div class="ip-head">快照文件 <span class="chip">JSON</span></div>' +
        '<div class="import-actions">' +
          '<button class="btn btn-primary" id="adm-snap-out">导出全部数据</button>' +
          '<button class="btn" id="adm-snap-in-btn">导入快照</button>' +
          '<input type="file" id="adm-snap-in" accept=".json,application/json" style="display:none;">' +
        '</div>' +
        '<div class="import-status" id="adm-snap-status">导出文件含账号的盐与哈希（不含任何明文口令），换设备或换环境都能原样恢复，登录口令不变。</div>' +
      '</div>' +
      '<div id="adm-snap-preview"></div>' +
      '<div class="adm-danger">' +
        '<div class="adm-danger-title">清空测试数据</div>' +
        '<div class="list-sub" style="margin-bottom:10px;">清空会直接删除' +
          (cloudOn ? '数据库里的行，全队立刻看到' : '本机数据') +
          '，删完可以用上面的快照一键导回来。</div>' +
        '<div class="form-grid">' +
          '<div class="form-row"><label>清空范围</label><select id="adm-wipe-mode">' +
            '<option value="content">只清业务数据（赛事 / 模辩 / 通知），账号和队员保留</option>' +
            '<option value="all">全部清空（连队员和账号一起，只留管理员）</option>' +
          '</select></div>' +
          '<div class="form-row"><label>输入 CLEAR 确认</label><input type="text" id="adm-wipe-word" placeholder="CLEAR"></div>' +
        '</div>' +
        '<div class="import-actions" style="margin-top:12px;">' +
          '<button class="btn btn-danger" id="adm-wipe-btn">执行清空</button>' +
          '<span class="import-hint">清空后队伍会话失效，需要重新登录；管理员账号始终保留</span>' +
        '</div>' +
      '</div>' +
    '</div>';

    var secCard = '<div class="card">' +
      '<div class="card-title">管理口令</div>' +
      '<form id="ad-pw" autocomplete="off">' +
        '<div class="form-grid">' +
          '<div class="form-row"><label>原口令</label><input type="password" id="ad-pw-old" placeholder="当前管理口令"></div>' +
          '<div class="form-row"><label>新口令</label><input type="password" id="ad-pw-new" placeholder="至少 8 位"></div>' +
        '</div>' +
        '<div class="import-actions" style="margin-top:12px;">' +
          '<button class="btn" type="submit">修改口令</button>' +
          '<span class="import-hint">只保存哈希，页面与源码里都不会出现明文</span>' +
        '</div>' +
      '</form>' +
    '</div>';

    return head + stats + accCard + createCard + importCard + dataCard + secCard;
  }

  function render() {
    return Auth && Auth.isAdmin() ? renderConsole() : renderLogin();
  }

  // ---------- 交互 ----------
  function bind(root) {
    if (Auth && Auth.isAdmin()) bindConsole(root);
    else bindLogin(root);
  }

  function bindLogin(root) {
    var form = UI.$('#adm-form', root);
    if (!form) return;
    var cloudOn = !!(global.CloudSync && global.CloudSync.cloudMode && global.CloudSync.cloudMode());

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var u = (UI.$('#adm-user', root).value || '').trim();
      var p = UI.$('#adm-pass', root).value || '';
      var err = UI.$('#adm-err', root);
      var btn = UI.$('#adm-login', root);
      function fail(text) {
        adminMsg = text;
        if (err) { err.textContent = text; err.style.display = ''; err.className = 'import-status tone-err'; }
        UI.toast(text, true);
      }

      if (!cloudOn) {
        var r = Auth.adminLogin(u, p);
        if (!r.ok) return fail(r.error);
        adminMsg = '';
        UI.toast('已进入管理后台');
        global.Router.refresh();
        return;
      }

      if (btn) { btn.disabled = true; btn.textContent = '正在核对…'; }
      global.CloudSync.login(u, p).then(function (s) {
        var r = Auth.adoptCloudAdmin(s.account);
        if (!r.ok) throw new Error(r.error);
        adminMsg = '';
        UI.toast('已进入管理后台（云端）');
        global.Router.refresh();
      }).catch(function (ex) {
        fail((ex && ex.message) || '登录失败');
        global.Cloud.logout().catch(function () {});
      }).then(function () {
        if (btn) { btn.disabled = false; btn.textContent = '进入后台'; }
      });
    });
  }

  function bindConsole(root) {
    var cloudOn = !!(global.CloudSync && global.CloudSync.signedIn && global.CloudSync.signedIn());

    // 云端操作统一收口：成功后回拉一次，界面与云端保持一致；
    // 失败则把云端的原话（例如「至少要保留一个领队账号」）直接给用户看
    function runCloud(promise, okText) {
      promise.then(function () {
        UI.toast(okText);
        global.Router.refresh();
      }).catch(function (e) {
        UI.toast((e && e.message) || '云端操作失败', true);
      });
    }

    // 退出
    var out = UI.$('#adm-logout', root);
    if (out) out.addEventListener('click', function () {
      Auth.adminLogout();
      adminMsg = '';
      if (global.CloudSync && global.CloudSync.signedIn && global.CloudSync.signedIn()) {
        global.CloudSync.logout().catch(function () {});
      }
      UI.toast('已退出管理后台');
      global.Router.refresh();
    });

    // 角色切换
    UI.$$('[data-role-set]', root).forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.dataset.roleSet;
        var next = btn.dataset.next;
        var acc = Store.getAccounts().find(function (a) { return a.id === id; });
        if (!acc) return;
        var label = next === 'leader' ? '设为领队' : '改为辩手';
        if (!confirm('把「' + acc.name + '」' + label + '？')) return;

        if (cloudOn) {
          runCloud(global.CloudSync.setRole(id, next), acc.name + ' 已' + label);
          return;
        }

        var r = Store.setAccountRole(id, next);
        if (!r.ok) { UI.toast(r.error, true); return; }
        // 通知本人（通知按人投递，'leader' 是领队端的特殊收件人）
        var toId = (r.account && r.account.memberId) || null;
        if (toId) {
          Store.addNotification({
            to: toId, type: 'role', eventId: null,
            text: next === 'leader' ? '管理员已把你设为领队，重新登录后可用领队端' : '管理员已把你的身份改为辩手'
          });
        }
        UI.toast(acc.name + ' 已' + label);
        global.Router.refresh();
      });
    });

    // 重置口令
    UI.$$('[data-pw-reset]', root).forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.dataset.pwReset;
        var acc = Store.getAccounts().find(function (a) { return a.id === id; });
        if (!acc) return;
        var input = global.prompt('把「' + acc.name + '」的登录口令重置为（6–16 位数字，通常是学号）：', '');
        if (input == null) return;
        if (cloudOn) {
          runCloud(global.CloudSync.resetPass(id, input), '已重置「' + acc.name + '」的口令');
          return;
        }
        var r = Auth.resetPassword(id, input);
        if (!r.ok) { UI.toast(r.error, true); return; }
        UI.toast('已重置「' + acc.name + '」的口令');
      });
    });

    // 删账号
    UI.$$('[data-acc-del]', root).forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.dataset.accDel;
        var acc = Store.getAccounts().find(function (a) { return a.id === id; });
        if (!acc) return;
        if (!confirm('删除「' + acc.name + '」的登录账号？队员档案会保留，只是不能再登录。')) return;
        if (cloudOn) {
          runCloud(global.CloudSync.removeAccount(id), '账号已删除');
          return;
        }
        var ok = Store.removeAccount(id);
        UI.toast(ok ? '账号已删除' : '该账号不能删除', !ok);
        global.Router.refresh();
      });
    });

    // 新建账号
    var createForm = UI.$('#ad-create', root);
    if (createForm) createForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = (UI.$('#ad-name', root).value || '').trim();
      var sid = (UI.$('#ad-sid', root).value || '').trim();
      var grade = UI.$('#ad-grade', root).value;
      var phone = (UI.$('#ad-phone', root).value || '').trim();
      var role = UI.$('#ad-role', root).value;

      if (!/^[\u4e00-\u9fa5·]{2,8}$/.test(name)) { UI.toast('请填写真实姓名（2–8 个汉字）', true); return; }
      if (!/^\d{6,16}$/.test(sid)) { UI.toast('学号应为 6–16 位数字', true); return; }
      if (phone && !/^1[3-9]\d{9}$/.test(phone)) { UI.toast('手机号格式不对', true); return; }

      if (cloudOn) {
        var btn = createForm.querySelector('button[type="submit"], button');
        if (btn) { btn.disabled = true; }
        global.CloudSync.createAccountWithMember({
          name: name, password: sid, role: role, grade: grade, phone: phone
        }).then(function () {
          UI.toast('已创建 ' + name + ' 的账号，初始口令为学号');
          global.Router.refresh();
        }).catch(function (e) {
          UI.toast((e && e.message) || '创建失败', true);
        }).then(function () {
          if (btn) { btn.disabled = false; }
        });
        return;
      }

      if (Store.findAccount(name)) { UI.toast('该姓名已存在账号，请直接改角色或重置口令', true); return; }

      var m = Store.getMembers().find(function (x) { return x.name === name; });
      if (!m) {
        m = Store.addMember({
          name: name,
          role: role === 'leader' ? '领队' : '辩手',
          grade: grade,
          phone: phone,
          note: '管理员创建',
          joinedAt: todayShort()
        });
      } else {
        Store.updateMember(m.id, { grade: grade, phone: phone, role: role === 'leader' ? '领队' : '辩手' });
      }
      var acc = Auth.ensureAccountFor(m, sid, role);
      if (!acc) { UI.toast('账号创建失败', true); return; }

      Store.addNotification({
        to: 'leader',
        type: 'join',
        eventId: null,
        text: '管理员创建了 ' + name + ' 的账号（' + grade + '）'
      });
      UI.toast('已创建 ' + name + ' 的账号，初始口令为学号');
      global.Router.refresh();
    });

    // ---- 导入 ----
    var fileInput = UI.$('#ad-file', root);
    var fileBtn = UI.$('#ad-file-btn', root);
    var status = UI.$('#ad-file-status', root);
    function setStatus(msg, tone) {
      if (!status) return;
      status.textContent = msg;
      status.className = 'import-status' + (tone ? ' tone-' + tone : '');
    }

    function acceptRows(res, fileName) {
      draft.rows = (res.rows || []).map(function (r) {
        return {
          name: r.name || '', sid: r.sid || '', grade: r.grade || '', phone: r.phone || '',
          gradeGuess: !!r.gradeGuess, line: r.line, pick: true
        };
      });
      draft.fileName = fileName || '';
      draft.source = res.source || '';
      draft.warnings = res.warnings || [];
      rejudgeAll();
      draft.rows.forEach(function (r) { if (!r.ok) r.pick = false; });
      paint();
    }

    function paint() {
      var box = UI.$('#ad-preview', root);
      if (box) box.innerHTML = previewHtml();
    }

    if (fileBtn && fileInput) {
      fileBtn.addEventListener('click', function () { fileInput.click(); });
      fileInput.addEventListener('change', function () {
        var file = fileInput.files && fileInput.files[0];
        if (!file) return;
        setStatus('正在解析「' + file.name + '」…');
        Importer.parseFile(file).then(function (res) {
          if (!res.rows.length) {
            setStatus('没读到名单行。检查一下表头和列名（需要姓名、学号两列）', 'err');
            return;
          }
          acceptRows(res, file.name);
          var bad = draft.rows.filter(function (r) { return !r.ok; }).length;
          setStatus('已读入 ' + draft.rows.length + ' 行' + (bad ? '，其中 ' + bad + ' 行需要修一下' : '') + '，请逐行核对后导入',
            bad ? 'warn' : 'ok');
        }).catch(function (e) {
          setStatus('解析失败：' + (e.message || '未知错误'), 'err');
        });
        fileInput.value = '';
      });
    }

    var pasteBtn = UI.$('#ad-paste-btn', root);
    if (pasteBtn) pasteBtn.addEventListener('click', function () {
      var txt = (UI.$('#ad-paste', root).value || '').trim();
      if (!txt) { UI.toast('先粘贴名单文字', true); return; }
      var res = Importer.fromPlainText(txt);
      if (!res.rows.length) {
        setStatus('没识别出名单行，确认每行至少包含姓名和学号', 'err');
        return;
      }
      acceptRows(res, '粘贴的文字');
      setStatus('已识别 ' + draft.rows.length + ' 行，请核对后导入', 'ok');
    });

    // 表格内的编辑与勾选
    var preview = UI.$('#ad-preview', root);
    if (preview) {
      preview.addEventListener('change', function (e) {
        var t = e.target;
        if (t.dataset && t.dataset.pick != null) {
          var i1 = Number(t.dataset.pick);
          if (draft.rows[i1]) draft.rows[i1].pick = !!t.checked;
          paint();
          return;
        }
        if (t.dataset && t.dataset.f != null) {
          var i2 = Number(t.dataset.i);
          var row = draft.rows[i2];
          if (!row) return;
          row[t.dataset.f] = t.value;
          if (t.dataset.f === 'grade') row.gradeGuess = false;
          rejudgeAll();
          paint();
        }
      });
    }

    // 确认导入
    if (preview) preview.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('#ad-import-btn') : null;
      if (btn) {
        var picked = draft.rows.filter(function (r) { return r.pick && r.ok; });
        if (!picked.length) { UI.toast('没有可导入的行', true); return; }
        if (!confirm('确认导入 ' + picked.length + ' 人？初始口令为各自学号。')) return;

        var done = 0, skipped = 0;
        picked.forEach(function (r) {
          if (Store.findAccount(r.name)) { skipped++; return; }
          var m = Store.getMembers().find(function (x) { return x.name === r.name; });
          if (!m) {
            m = Store.addMember({
              name: r.name, role: '辩手', grade: r.grade, phone: r.phone,
              note: '批量导入', joinedAt: todayShort()
            });
          } else {
            Store.updateMember(m.id, { grade: r.grade, phone: r.phone });
          }
          Auth.ensureAccountFor(m, r.sid, 'debater');
          done++;
        });

        Store.addNotification({
          to: 'leader', type: 'join', eventId: null,
          text: '管理员批量导入 ' + done + ' 名队员' + (skipped ? '（跳过 ' + skipped + ' 个已有账号）' : '')
        });
        draft = { rows: [], source: '', fileName: '', warnings: [] };
        UI.toast('已导入 ' + done + ' 人' + (skipped ? '，跳过 ' + skipped + ' 人' : ''));
        global.Router.refresh();
        return;
      }
      if (e.target.closest && e.target.closest('#ad-clear')) {
        draft = { rows: [], source: '', fileName: '', warnings: [] };
        paint();
        setStatus('已清空导入草稿');
      }
    });

    // 模板下载（CSV，Excel 直接能打开）
    var tpl = UI.$('#ad-tpl', root);
    if (tpl) tpl.addEventListener('click', function () {
      var csv = '\ufeff姓名,学号,年级,手机\n陈思远,20250001,25级本科生,13800138001\n';
      var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = '队员名单导入模板.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1200);
    });

    // 改管理口令
    var pwForm = UI.$('#ad-pw', root);
    if (pwForm) pwForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var oldPw = UI.$('#ad-pw-old', root).value;
      var newPw = UI.$('#ad-pw-new', root).value;

      if (cloudOn) {
        // 云端模式下改口令 = 改数据库里那条记录：先用旧口令登录一次验证身份，
        // 再重置。重置会让旧会话全部作废，所以改完必须重新登录。
        var me = Auth.getAdminSession() || {};
        if (!me.accountId) { UI.toast('云端会话信息不完整，请退出后重新登录', true); return; }
        UI.toast('正在更新云端口令…');
        global.Cloud.login(me.username, oldPw).then(function () {
          return global.Cloud.resetPass(me.accountId, newPw);
        }).then(function () {
          UI.$('#ad-pw-old', root).value = '';
          UI.$('#ad-pw-new', root).value = '';
          Auth.adminLogout();
          global.Cloud.clearSession();
          UI.toast('口令已更新，请用新口令重新进入后台');
          global.Router.refresh();
        }).catch(function (ex) {
          UI.toast((ex && ex.message) || '口令更新失败', true);
        });
        return;
      }

      var r = Auth.changeAdminPassword(oldPw, newPw);
      if (!r.ok) { UI.toast(r.error, true); return; }
      UI.$('#ad-pw-old', root).value = '';
      UI.$('#ad-pw-new', root).value = '';
      UI.toast('管理口令已更新');
    });

    // ---- 数据导出 / 导入 / 清空 ----
    var snapStatus = UI.$('#adm-snap-status', root);
    var snapPreview = UI.$('#adm-snap-preview', root);
    var pendingSnap = null;

    function setSnapStatus(msg, tone) {
      if (!snapStatus) return;
      snapStatus.textContent = msg;
      snapStatus.className = 'import-status' + (tone ? ' tone-' + tone : '');
    }

    // 下载快照：本地/云端共用一套，只是数据来源不同
    function downloadSnapshot(snap, note) {
      var d = new Date();
      var stamp = d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) +
        '-' + pad(d.getHours()) + pad(d.getMinutes());
      var blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = ((window.BRAND && window.BRAND.product) || '队务') + '-数据快照-' + stamp + '.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
      setSnapStatus('已导出' + (note || '') + '：账号 ' + snap.counts.accounts + ' · 队员 ' + snap.counts.members +
        ' · 赛事 ' + snap.counts.events + ' · 模辩 ' + snap.counts.matches +
        ' · 空闲时段 ' + (snap.counts.freetimes || 0) +
        '。文件含账号的盐与哈希（无明文口令），等同于管理凭据，请妥善保管。', 'ok');
    }

    var snapOut = UI.$('#adm-snap-out', root);
    if (snapOut) snapOut.addEventListener('click', function () {
      if (!cloudOn) { downloadSnapshot(Store.snapshot(), ''); return; }
      if (snapOut.disabled) return;
      snapOut.disabled = true;
      setSnapStatus('正在从云端读取完整数据…');
      global.CloudSync.exportData().then(function (snap) {
        snapOut.disabled = false;
        downloadSnapshot(snap, '（云端完整数据）');
      }).catch(function (e) {
        snapOut.disabled = false;
        setSnapStatus('导出失败：' + ((e && e.message) || e) + '，未生成文件', 'err');
      });
    });

    var snapIn = UI.$('#adm-snap-in', root);
    var snapInBtn = UI.$('#adm-snap-in-btn', root);
    if (snapInBtn && snapIn) {
      snapInBtn.addEventListener('click', function () { snapIn.click(); });
      snapIn.addEventListener('change', function () {
        var f = snapIn.files && snapIn.files[0];
        if (!f) return;
        var fr = new FileReader();
        fr.onload = function () {
          snapIn.value = '';
          var obj = null;
          try { obj = JSON.parse(String(fr.result || '')); } catch (e) { obj = null; }
          if (!obj) {
            pendingSnap = null;
            if (snapPreview) snapPreview.innerHTML = '';
            setSnapStatus('这个文件不是有效的 JSON', 'err');
            return;
          }
          var ins = Store.inspectSnapshot(obj);
          if (!ins.ok) {
            pendingSnap = null;
            if (snapPreview) snapPreview.innerHTML = '';
            setSnapStatus(ins.error, 'err');
            return;
          }
          pendingSnap = obj;
          if (snapPreview) snapPreview.innerHTML = snapPreviewHtml(ins.counts, Store.counts(), ins.exportedAt, cloudOn, !!ins.redacted);
          setSnapStatus('已读取「' + f.name + '」，核对下面数字后再确认覆盖。', 'warn');
        };
        fr.onerror = function () { setSnapStatus('读取文件失败', 'err'); };
        fr.readAsText(f);
      });
    }

    if (snapPreview) snapPreview.addEventListener('click', function (e) {
      var t = e.target;
      if (t.id === 'adm-snap-cancel') {
        pendingSnap = null;
        snapPreview.innerHTML = '';
        setSnapStatus('已取消，原数据未改动');
        return;
      }
      if (t.id !== 'adm-snap-apply' || !pendingSnap) return;

      // 云端模式：整份写进数据库（服务端一个事务，失败不留半截数据）
      if (cloudOn) {
        // 业务备份没有账号口令：整份写进云端等于把全队口令清空，谁都登不进。
        var insNow = Store.inspectSnapshot(pendingSnap);
        if (insNow.ok && insNow.redacted) {
          setSnapStatus('这是业务备份（不含账号口令），不能写入云端：整份导入会把云端账号的口令清空，全队都登不进去。换环境或回滚请用「导出全部数据」的完整快照。', 'err');
          return;
        }
        if (!global.confirm('确认用这份快照覆盖云端数据？\n云端现有的队员、赛事、赛制、模辩、通知会被替换。')) return;
        var btn = UI.$('#adm-snap-apply');
        if (btn) { btn.disabled = true; btn.textContent = '正在写入云端…'; }
        setSnapStatus('正在写入云端，请稍候…');
        global.CloudSync.importSnapshot(pendingSnap).then(function (r) {
          pendingSnap = null;
          if (snapPreview) snapPreview.innerHTML = '';
          var d = r || {};
          setSnapStatus('已写入云端：账号 ' + (d.accounts || 0) + ' · 队员 ' + (d.members || 0) +
            ' · 赛事 ' + (d.events || 0) + ' · 其他 ' + (d.items || 0) + '。已重新拉取，全队立即生效。', 'ok');
          UI.toast('云端数据已按快照覆盖');
          global.Router.refresh();
        }).catch(function (e) {
          if (btn) { btn.disabled = false; btn.textContent = '确认用快照覆盖'; }
          setSnapStatus('导入失败：' + ((e && e.message) || e) + '（云端数据未改动）', 'err');
        });
        return;
      }

      var r = Store.importSnapshot(pendingSnap, Auth.ensureAdminAccount);
      if (!r.ok) { setSnapStatus(r.error, 'err'); return; }
      pendingSnap = null;
      if (snapPreview) snapPreview.innerHTML = '';
      var base = '已导入' + (r.redacted ? '业务数据' : '快照') + '：账号 ' + r.counts.accounts +
        ' · 队员 ' + r.counts.members + ' · 赛事 ' + r.counts.events + '。';
      if (r.redacted) {
        base += r.accountsAdded
          ? '其中 ' + r.accountsAdded + ' 个新账号还没有口令，需要重置后才能登录。'
          : '所有账号口令均未改动。';
      } else {
        base += r.adminReset
          ? '管理员口令已恢复为本机初始口令，请重新登录后台。'
          : '管理员口令未改动，请重新登录。';
      }
      setSnapStatus(base, 'ok');
      UI.toast('已导入快照：账号 ' + r.counts.accounts + ' · 队员 ' + r.counts.members + ' · 赛事 ' + r.counts.events);
      global.Router.refresh();
    });

    var wipeBtn = UI.$('#adm-wipe-btn', root);
    if (wipeBtn) wipeBtn.addEventListener('click', function () {
      var word = (UI.$('#adm-wipe-word', root).value || '').trim();
      var mode = UI.$('#adm-wipe-mode', root).value;
      if (word !== 'CLEAR') { UI.toast('请先输入 CLEAR 确认', true); return; }

      var label = mode === 'all'
        ? '全部数据（含队员与账号，只保留管理员）'
        : '业务数据（赛事、模辩、通知；账号和队员保留）';

      // 云端模式：直接删数据库里的行，本地镜像随后回拉覆盖
      if (cloudOn) {
        if (!global.confirm('确认清空云端' + label + '？\n清空后可以用快照导回来。')) return;
        wipeBtn.disabled = true;
        setSnapStatus('正在清空云端…');
        global.CloudSync.wipeData(mode).then(function (r) {
          wipeBtn.disabled = false;
          var d = r || {};
          UI.$('#adm-wipe-word', root).value = '';
          setSnapStatus('云端已清空：赛事 ' + (d.events || 0) + ' · 其他数据 ' + (d.items || 0) +
            (mode === 'all' ? ' · 队员 ' + (d.members || 0) + ' · 账号 ' + (d.accounts || 0) : '') +
            '。管理员账号始终保留。', 'ok');
          UI.toast('云端已清空');
          global.Router.refresh();
        }).catch(function (e) {
          wipeBtn.disabled = false;
          setSnapStatus('清空失败：' + ((e && e.message) || e) + '（云端数据未改动）', 'err');
        });
        return;
      }

      if (!global.confirm('确认清空' + label + '？\n清空后可以用快照导回来。')) return;
      var r = Store.wipe(mode);
      Auth.ensureAdminAccount();
      UI.toast('已清空。剩余账号 ' + r.after.accounts + ' · 队员 ' + r.after.members + ' · 赛事 ' + r.after.events);
      global.Router.refresh();
    });
  }

  global.Views = global.Views || {};
  global.Views.admin = { render: render, bind: bind };
})(window);
