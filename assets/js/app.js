// ============================================================
// 应用入口
// 顶栏状态同步（身份 / 导航 / 未读角标）+ 全局事件
// ============================================================
(function (global) {
  'use strict';
  var UI = global.UI, Store = global.Store, Router = global.Router, Auth = global.Auth;

  // 当前页面能否连云端：只有 CloudBase 托管域名可以（体验版不能加安全域名）
  function cloudMode() {
    return !!(global.CloudSync && global.CloudSync.cloudMode && global.CloudSync.cloudMode());
  }

  // 导出备份 / 恢复演示属于「会动全队数据」的操作：只给领队和管理员。
  // 辩手端既不该看到按钮，也不能靠手点 DOM 绕过去 —— 处理函数里同样判一次。
  function canManageData() {
    return !!(Store.isLeader() || (Auth && Auth.isAdmin && Auth.isAdmin()));
  }

  // 统一的文本下载：先挂到文档上再点，下载队列拿走后再释放 URL。
  // 立刻 revoke 会让 Safari / 部分 WebView 把下载取消掉（文件要么没有、要么打不开）。
  function downloadText(fileName, text, mime) {
    var blob = new Blob([text], { type: mime || 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  // 备份文件名：品牌名 + 日期 + 扩展名。
  // 注意括号：少了它 || 的优先级低于 +，结果会变成「四方辩论」两个字，既没日期也没 .json，
  // 下载下来双击打不开，导入框的 accept=".json" 还会把它过滤掉。
  function backupName(kind) {
    var brand = (window.BRAND && window.BRAND.product) || '队务';
    return brand + '-' + (kind || '备份') + '-' + UI.today() + '.json';
  }

  // 每次渲染后同步顶栏：登录页收起导航，辩手端少一项，身份标签跟着变
  function syncChrome(routeName) {
    var isLogin = routeName === 'login';
    var isAdminRoute = routeName === 'admin';
    document.body.classList.toggle('is-login', isLogin);
    document.body.classList.toggle('is-admin', isAdminRoute);

    var s = Store.getSession();
    var me = Store.me();

    // 队名跟着数据走（将来换队伍只改数据）
    var teamEl = document.getElementById('brand-team');
    if (teamEl) teamEl.textContent = Store.getTeam().name;

    var tag = document.getElementById('mode-tag');
    var isAdmin = !!(Auth && Auth.isAdmin && Auth.isAdmin());
    if (tag) {
      if (isAdminRoute) tag.textContent = Auth.isAdmin() ? '管理后台 · 已登录' : '管理后台 · 未登录';
      else if (isAdmin && !s) tag.textContent = '管理员';
      else if (!s) tag.textContent = '未登录';
      else tag.textContent = (s.role === 'leader' ? '领队端' : '辩手端') + (me ? ' · ' + me.name : '');
    }

    // 管理入口：已在后台里就不再显示（避免自己指自己）
    var adminBtn = document.getElementById('btn-admin');
    if (adminBtn) adminBtn.style.display = isAdminRoute ? 'none' : '';

    // 领队专属导航（章程解析）
    UI.$$('.nav a[data-role="leader"]').forEach(function (a) {
      a.style.display = (Store.isLeader() || isAdmin) ? '' : 'none';
    });

    // 队伍页双端不同名：领队「队伍管理」/ 辩手「参赛信息」
    var navTeam = document.getElementById('nav-team-text') || document.getElementById('nav-team');
    if (navTeam) navTeam.textContent = (Store.isLeader() || isAdmin) ? '队伍管理' : '参赛信息';

    // 未读通知角标
    var badge = document.getElementById('nav-badge');
    if (badge) {
      var n = s ? Store.unreadCount() : 0;
      badge.textContent = n > 9 ? '9+' : String(n);
      badge.style.display = n > 0 ? '' : 'none';
    }

    // 切换身份只在登录后出现
    var sw = document.getElementById('btn-switch');
    if (sw) sw.style.display = s ? '' : 'none';

    // 备份 / 恢复：辩手端不显示（处理函数里还会再拦一次）
    var manage = canManageData();
    ['btn-export', 'btn-reset'].forEach(function (id) {
      var b = document.getElementById(id);
      if (b) b.style.display = manage ? '' : 'none';
    });
  }

  function init() {
    // 首次进入 / 重置后补齐预置账号（领队 + 演示辩手）
    // 云端模式下账号的真源在数据库里，本地再撒一遍只会造出「点不动的假账号」
    if (!cloudMode()) Auth.ensureSeed();

    // 带着云端会话刷新时，先把名单拉回来再渲染，避免看到上一次的旧镜像
    if (cloudMode() && window.CloudSync.signedIn()) {
      window.CloudSync.pull().then(function () { Router.refresh(); });
    }

    window.addEventListener('hashchange', function () { Router.refresh(); });

    // 注册 service worker：有它 Chrome 才给「安装到桌面」的入口，断网也能打开看过的页面。
    // file:// 直接打开时浏览器不支持，跳过即可（不影响其他功能）。
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register('sw.js').catch(function () { /* 注册失败不影响使用 */ });
    }

    // 顶栏「导出备份」
    var btnExport = document.getElementById('btn-export');
    if (btnExport) {
      btnExport.addEventListener('click', function () {
        if (!canManageData()) { UI.toast('只有领队或管理员能导出数据', true); return; }
        // 脱敏版：不含账号的盐与哈希（本地模式下哈希约等于全队口令）
        downloadText(backupName('备份'), Store.exportBusiness());
        UI.toast('已导出业务备份（不含账号口令）');
      });
    }

    // 顶栏「恢复演示数据」
    var btnReset = document.getElementById('btn-reset');
    if (btnReset) {
      btnReset.addEventListener('click', function () {
        if (!canManageData()) { UI.toast('只有领队或管理员能恢复演示数据', true); return; }
        // 云端模式下「恢复演示数据」只会重置本机镜像，云端一行都不会变，
        // 与其让人以为清了数据，不如直接说清楚
        if (cloudMode()) {
          UI.toast('云端模式下没有演示数据可恢复：数据由数据库决定', true);
          return;
        }
        if (confirm('将清空当前数据并恢复为演示数据，确定？')) {
          Store.reset();
          Auth.ensureSeed();   // 数据重置后重新下发预置账号
          Auth.adminLogout();  // 管理会话也一并清掉
          Store.logout();
          UI.toast('已恢复演示数据，请重新登录');
          Router.go('login');
          Router.refresh();
        }
      });
    }

    // 顶栏「退出登录」
    var btnSwitch = document.getElementById('btn-switch');
    if (btnSwitch) {
      btnSwitch.addEventListener('click', function () {
        Auth.logout();
        UI.toast('已退出登录');
        Router.go('login');
        Router.refresh();
      });
    }

    // 窄屏「更多」菜单：备份 / 恢复 / 退出都收在这里
    var btnMore = document.getElementById('btn-more');
    var moreMenu = document.getElementById('more-menu');
    if (btnMore && moreMenu) {
      btnMore.addEventListener('click', function (e) {
        e.stopPropagation();
        moreMenu.classList.toggle('open');
      });
      document.addEventListener('click', function (e) {
        if (!moreMenu.classList.contains('open')) return;
        if (moreMenu.contains(e.target) || e.target === btnMore) return;
        moreMenu.classList.remove('open');
      });
      moreMenu.addEventListener('click', function () {
        moreMenu.classList.remove('open');
      });
    }

    // 顶栏「白天 / 黑夜」切换（右上角）
    var btnTheme = document.getElementById('btn-theme');    if (btnTheme) {
      btnTheme.addEventListener('click', function () {
        var cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
        var next = cur === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        try { localStorage.setItem('sf-theme', next); } catch (e) {}
        UI.toast(next === 'dark' ? '已切换到黑夜版' : '已切换到白天版');
      });
    }

    Router.refresh();
  }

  global.App = { syncChrome: syncChrome };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
