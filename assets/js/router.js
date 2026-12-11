// ============================================================
// 路由器（hash 路由 + 身份守卫）
// 未登录一律去登录页；章程解析只对领队开放
// ============================================================
(function (global) {
  'use strict';

  var routes = {
    '': 'home',
    'home': 'home',
    'login': 'login',
    'event': 'event',
    'calendar': 'calendar',
    'parse': 'parse',
    'match': 'match',
    'team': 'team',
    'notify': 'notify',
    'admin': 'admin'
  };

  // 仅领队可访问
  var LEADER_ONLY = { parse: true };

  // 自带登录页、不参与队伍身份守卫的页面（管理员是独立会话）
  var SELF_AUTH = { admin: true, login: true };

  function currentRoute() {
    var h = location.hash.replace(/^#\/?/, '').trim();
    return routes[h] || 'home';
  }

  function go(name) {
    var target = '#/' + (name === 'home' ? '' : name);
    if (location.hash !== target) location.hash = target;
  }

  function refresh() {
    var name = currentRoute();
    var app = document.getElementById('app');
    if (!app) return;

    var Store = global.Store;
    var session = Store.getSession();
    // 管理员是独立会话（ADMIN_KEY），不占用队伍 session。
    // 他能进后台，也应该能进队伍管理页去管人。
    var isAdmin = !!(global.Auth && global.Auth.isAdmin && global.Auth.isAdmin());

    // 1. 没登录 → 只能待在登录页（管理后台自带登录，不受这条限制）
    if (!session && name !== 'login' && !SELF_AUTH[name] && !isAdmin) {
      name = 'login';
      if (location.hash !== '#/login') location.hash = '#/login';
    }

    // 2. 已登录不该停在登录页
    if (session && name === 'login') {
      name = 'home';
      if (location.hash !== '#/') location.hash = '#/';
    }

    // 3. 角色权限
    if (LEADER_ONLY[name] && !Store.isLeader() && !isAdmin) {
      if (global.UI) global.UI.toast('该页面仅领队可用', true);
      name = 'home';
      if (location.hash !== '#/') location.hash = '#/';
    }

    var view = global.Views[name];
    if (!view) return;

    app.innerHTML = view.render();

    // 顶栏（导航 / 身份 / 未读角标）跟随当前状态
    if (global.App && global.App.syncChrome) global.App.syncChrome(name);

    document.querySelectorAll('.nav a').forEach(function (a) {
      a.classList.toggle('active', a.dataset.tab === name);
    });

    view.bind(app);
  }

  global.Router = {
    currentRoute: currentRoute,
    refresh: refresh,
    go: go
  };
})(window);
