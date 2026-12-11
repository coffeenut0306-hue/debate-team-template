// ============================================================
// 视图：登录 / 注册
// 领队：预置账号 + 密码登录
// 辩手：账号 = 真实姓名，密码 = 学号；注册即入队
// 预留「学校账号登录（统一身份认证）」入口，暂未开放
// ============================================================
(function (global) {
  'use strict';
  var UI = global.UI, Store = global.Store, Auth = global.Auth;

  // 品牌标记：四方格（纯几何，不涉及任何学校 / 机构标识）。
  // 想换成自己学校的校徽：在 brand.js 里把 emblem 填成图片路径即可，
  // brand.js 会在启动时用图片替换掉这个几何标记。
  var EMBLEM = '<svg class="brand-mark" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<rect x="2" y="2" width="9.2" height="9.2" rx="2.4"></rect>' +
    '<rect x="12.8" y="2" width="9.2" height="9.2" rx="2.4" opacity=".5"></rect>' +
    '<rect x="2" y="12.8" width="9.2" height="9.2" rx="2.4" opacity=".5"></rect>' +
    '<rect x="12.8" y="12.8" width="9.2" height="9.2" rx="2.4"></rect>' +
  '</svg>';

  var tab = 'login'; // 'login' | 'register'

  function render() {
    // 每次进登录页都从「登录」开始：上次停在注册页不该带到下一次
    tab = 'login';
    var team = Store.getTeam();
    var cloudOn = !!(global.CloudSync && global.CloudSync.cloudMode && global.CloudSync.cloudMode());

    // 演示账号只对本地模式有意义：云端模式下的账号是管理员在后台真实创建的，
    // 继续展示这组种子口令只会让人白试一遍
    var demoBox = cloudOn ? '' :
      '<details class="demo-box">' +
        '<summary>演示账号（点击展开）</summary>' +
        '<div class="demo-body">' +
          '<div class="demo-row"><span class="demo-tag">领队</span>' +
            '<code>' + UI.esc(Auth.LEADER_USER) + '</code> / <code>' + UI.esc(Auth.LEADER_PASS) + '</code></div>' +
          Auth.DEMO_DEBATERS.map(function (d) {
            return '<div class="demo-row"><span class="demo-tag">辩手</span>' +
              '<code>' + UI.esc(d.name) + '</code> / <code>' + UI.esc(d.sid) + '</code>' +
              '<span class="demo-note">' + UI.esc(d.name) + ' 的学号</span></div>';
          }).join('') +
          '<div class="demo-tip">正式上线后应删除此区块，账号由后台下发或走学校统一身份认证</div>' +
        '</div>' +
      '</details>';

    return '' +
      '<div class="login-wrap">' +
        '<div class="login-hero">' +
          '<div class="login-emblem">' + EMBLEM + '</div>' +
          '<h1 class="login-title">' + UI.esc((global.BRAND && global.BRAND.product) || '队务') + '</h1>' +
          '<div class="login-team">' + UI.esc(team.name) + ' · 队务管理平台</div>' +
          '<div class="login-cloud' + (cloudOn ? ' is-cloud' : '') + '">' +
            UI.esc(global.CloudSync ? global.CloudSync.statusText() : '本地演示模式') +
          '</div>' +
        '</div>' +

        '<div class="login-panel">' +
          '<div class="auth-tabs" role="tablist">' +
            '<button class="auth-tab' + (tab === 'login' ? ' on' : '') + '" data-tab="login" role="tab">登录</button>' +
            '<button class="auth-tab' + (tab === 'register' ? ' on' : '') + '" data-tab="register" role="tab">注册</button>' +
          '</div>' +

          // ---------- 登录 ----------
          '<div class="auth-pane' + (tab === 'login' ? ' on' : '') + '" data-pane="login">' +
            '<div class="form-row"><label for="au-user">账号</label>' +
              '<input type="text" id="au-user" autocomplete="username" placeholder="真实姓名（领队为队务账号）"></div>' +
            '<div class="form-row"><label for="au-pass">密码</label>' +
              '<input type="password" id="au-pass" autocomplete="current-password" placeholder="学号"></div>' +
            '<div class="auth-msg" data-msg="login"></div>' +
            '<button class="btn btn-primary auth-submit" id="au-login">登 录</button>' +
            '<div class="auth-hint">辩手：账号填真实姓名，密码填学号；领队：使用队务下发的账号密码</div>' +
          '</div>' +

          // ---------- 注册 ----------
          '<div class="auth-pane' + (tab === 'register' ? ' on' : '') + '" data-pane="register">' +
            '<div class="form-grid auth-grid">' +
              '<div class="form-row"><label for="rg-name">真实姓名</label>' +
                '<input type="text" id="rg-name" placeholder="将作为登录账号"></div>' +
              '<div class="form-row"><label for="rg-grade">年级</label>' +
                '<select id="rg-grade">' +
                  Auth.GRADES.map(function (g) { return '<option>' + UI.esc(g) + '</option>'; }).join('') +
                '</select></div>' +
              '<div class="form-row"><label for="rg-phone">手机号</label>' +
                '<input type="tel" id="rg-phone" inputmode="numeric" maxlength="11" placeholder="11 位手机号"></div>' +
              '<div class="form-row"><label for="rg-sid">学号</label>' +
                '<input type="text" id="rg-sid" inputmode="numeric" placeholder="同时作为登录密码"></div>' +
              '<div class="form-row" style="grid-column:1/-1;"><label for="rg-sid2">确认学号</label>' +
                '<input type="text" id="rg-sid2" inputmode="numeric" placeholder="再填一次学号"></div>' +
            '</div>' +
            '<div class="auth-msg" data-msg="register"></div>' +
            '<button class="btn btn-primary auth-submit" id="au-register">注册并加入队伍</button>' +
            '<div class="auth-hint">注册后即成为队伍成员，可直接参与集结与模辩。学号只以加密摘要保存，不存明文</div>' +
          '</div>' +
        '</div>' +

        // 将来的学校统一身份认证
        '<button class="sso-btn" id="au-sso" disabled>' +
          '<span class="sso-ico">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
              '<path d="M3 9l9-5 9 5-9 5-9-5z"></path><path d="M7 11.5V16c0 1.5 2.2 3 5 3s5-1.5 5-3v-4.5"></path>' +
            '</svg>' +
          '</span>' +
          '<span>学校账号登录</span>' +
          '<span class="sso-soon">统一身份认证 · 敬请期待</span>' +
        '</button>' +

        demoBox +

        // 管理员通道：独立口令，不与队伍账号混用
        '<div class="login-admin"><a href="#/admin">管理员入口 · 管理后台</a></div>' +
        '<div class="login-build">版本 ' + UI.esc(global.__SF_BUILD__ || 'dev') + '</div>' +
      '</div>';
  }

  function msg(root, pane, text, isErr) {
    var box = UI.$('[data-msg="' + pane + '"]', root);
    if (!box) return;
    box.textContent = text || '';
    box.className = 'auth-msg' + (text ? (isErr ? ' err' : ' ok') : '');
  }

  function bind(root) {
    // 切换登录 / 注册
    UI.$$('.auth-tab', root).forEach(function (b) {
      b.addEventListener('click', function () {
        tab = b.dataset.tab;
        UI.$$('.auth-tab', root).forEach(function (x) { x.classList.toggle('on', x === b); });
        UI.$$('.auth-pane', root).forEach(function (p) {
          p.classList.toggle('on', p.dataset.pane === tab);
        });
      });
    });

    // 登录：能连云端就走云端（口令在数据库里比对），连不上才退回本地演示账号
    var busy = false;
    function doLogin() {
      if (busy) return;
      var user = UI.$('#au-user', root).value;
      var pass = UI.$('#au-pass', root).value;
      var btn = UI.$('#au-login', root);

      if (!(global.CloudSync && global.CloudSync.cloudMode())) {
        var res = Auth.login(user, pass);
        if (!res.ok) { msg(root, 'login', res.error, true); return; }
        msg(root, 'login', '', false);
        UI.toast('欢迎回来，' + res.name);
        global.Router.go('home');
        global.Router.refresh();
        return;
      }

      busy = true;
      if (btn) { btn.disabled = true; btn.textContent = '正在核对…'; }
      msg(root, 'login', '正在向云端核对账号…', false);

      global.CloudSync.login(user, pass).then(function (s) {
        var r = Auth.adoptCloud(s.account);
        if (!r.ok) throw new Error(r.error);
        msg(root, 'login', '', false);
        UI.toast('欢迎回来，' + r.name);
        global.Router.go('home');
        global.Router.refresh();
      }).catch(function (e) {
        var text = (e && e.message) || '登录失败';
        if (e && e.hint) text += '　' + e.hint;
        msg(root, 'login', text, true);
      }).then(function () {
        busy = false;
        if (btn) { btn.disabled = false; btn.textContent = '登 录'; }
      });
    }

    var loginBtn = UI.$('#au-login', root);
    if (loginBtn) loginBtn.addEventListener('click', doLogin);

    ['au-user', 'au-pass'].forEach(function (id) {
      var el = UI.$('#' + id, root);
      if (el) el.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); doLogin(); }
      });
    });

    // 注册
    var regBtn = UI.$('#au-register', root);
    if (regBtn) {
      regBtn.addEventListener('click', function () {
        // 云端模式下账号必须由管理员创建：自助注册会把口令写进浏览器，
        // 与「口令只存云端」这条底线冲突
        if (global.CloudSync && global.CloudSync.cloudMode()) {
          msg(root, 'register', '账号由管理员在后台创建，请找领队或管理员要账号', true);
          return;
        }
        var sid = UI.$('#rg-sid', root).value.trim();
        var sid2 = UI.$('#rg-sid2', root).value.trim();
        if (sid !== sid2) {
          msg(root, 'register', '两次填写的学号不一致', true);
          return;
        }
        var res = Auth.register({
          name: UI.$('#rg-name', root).value,
          grade: UI.$('#rg-grade', root).value,
          phone: UI.$('#rg-phone', root).value,
          studentId: sid
        });
        if (!res.ok) {
          msg(root, 'register', res.error, true);
          return;
        }
        msg(root, 'register', '注册成功，已加入队伍', false);
        UI.toast('注册成功，欢迎加入 ' + Store.getTeam().short + '，' + res.name);
        global.Router.go('home');
        global.Router.refresh();
      });
    }

    // 学校账号登录：暂未开放，给个明确反馈
    var sso = UI.$('#au-sso', root);
    if (sso) {
      sso.addEventListener('click', function () {
        UI.toast('学校统一身份认证尚未接入，当前请用队务账号登录', true);
      });
    }
  }

  global.Views = global.Views || {};
  global.Views.login = { render: render, bind: bind };
})(window);
