// ============================================================
// adapters/templates/http-rest.js —— 接「你自己的后端」示例
// ============================================================
//
// 这不是会被加载的代码，是一份**照抄模板**。
// 场景：你已经有 Supabase / 自建 Node 服务 / 别的云，不想用腾讯云开发。
//
// 做法（只改 adapters/cloudbase/transport.js 里三处）：
//
//   1) apiBase()  → 你的 API 根地址
//   2) http()     → 把 POST 打到 `${apiBase()}/rpc/${name}`，body 是参数 JSON
//   3) anonToken()→ 自建后端通常不需要匿名身份，直接 resolve(null)
//
// 契约见 adapters/README.md 第三节：22 个 RPC、参数以 p_ 开头、第一个参数是 p_token。
// 你的后端只要按同样的名字和参数实现一遍，前端**一行都不用改**。
// ============================================================

(function (global) {
  'use strict';

  var CONFIG = {
    // 建议不要写死在源码里，从 localStorage 或构建时注入都行
    baseUrl: 'https://api.your-team.example',
    timeoutMs: 15000
  };

  var SESS_KEY = 'sf-rest.session.v1';

  function readSession() {
    try { return JSON.parse(localStorage.getItem(SESS_KEY) || 'null'); } catch (e) { return null; }
  }
  function setSession(s) {
    try { localStorage.setItem(SESS_KEY, JSON.stringify(s || null)); } catch (e) {}
    return s;
  }

  // 统一的错误形状：上层（bridge / 视图）依赖 code 和 message 区分「口令错」与「网络断」
  function mkErr(message, code) {
    var e = new Error(message);
    e.code = code || 'UNKNOWN';
    return e;
  }

  function http(path, opt) {
    opt = opt || {};
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, CONFIG.timeoutMs);

    return fetch(CONFIG.baseUrl + path, {
      method: opt.method || 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, opt.headers || {}),
      body: opt.body === undefined ? undefined : JSON.stringify(opt.body),
      signal: ctrl.signal
    }).then(function (res) {
      clearTimeout(timer);
      return res.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) {}
        if (!res.ok) {
          // 约定：后端把业务错误也放在 200 里，或者用 4xx + { code, message }
          throw mkErr((data && data.message) || ('请求失败 HTTP ' + res.status),
                      (data && data.code) || ('HTTP_' + res.status));
        }
        return data;
      });
    }).catch(function (e) {
      clearTimeout(timer);
      if (e && e.name === 'AbortError') throw mkErr('请求超时，检查网络或服务地址', 'TIMEOUT');
      if (e && e.code) throw e;
      throw mkErr('连不上服务：' + (e && e.message), 'NETWORK');
    });
  }

  function rpc(name, args) {
    var s = readSession();
    var payload = Object.assign({}, args || {});
    // 服务端约定：除登录三件套外，第一个参数都是 p_token
    if (s && s.token && ['sf_login'].indexOf(name) < 0) payload.p_token = s.token;
    return http('/rpc/' + name, { body: payload });
  }

  var api = {
    rpc: rpc,
    session: readSession,
    setSession: setSession,
    clearSession: function () { setSession(null); },

    // 下面这些方法名与 cloudbase/transport.js 完全对应，
    // bridge.js 依赖它们，所以名字不能改
    login: function (username, password) {
      return rpc('sf_login', { p_username: username, p_password: password })
        .then(function (r) { return setSession(r); });
    },
    logout: function () {
      var s = readSession();
      if (!s || !s.token) return Promise.resolve({ ok: true });
      return rpc('sf_logout', {}).catch(function () { return { ok: true }; })
        .then(function (r) { setSession(null); return r; });
    },
    whoami: function () { return rpc('sf_whoami', {}); },

    members: function () { return rpc('sf_members_list', {}); },
    memberUpsert: function (m) { return rpc('sf_members_upsert', { p_member: m }); },
    memberRemove: function (id) { return rpc('sf_members_remove', { p_id: id }); },
    saveResume: function (id, html, at) {
      return rpc('sf_member_save_resume', { p_id: id, p_html: html, p_at: at });
    },
    saveFreeTime: function (memberId, payload) {
      return rpc('sf_freetime_save', { p_member_id: memberId, p_payload: payload });
    },

    events: function () { return rpc('sf_events_list', {}); },
    eventSave: function (ev) { return rpc('sf_event_save', { p_event: ev }); },
    eventRemove: function (id) { return rpc('sf_event_remove', { p_event_id: id }); },
    items: function () { return rpc('sf_items_list', {}); },
    itemSave: function (kind, item) { return rpc('sf_item_save', { p_kind: kind, p_item: item }); },
    itemRemove: function (kind, id) { return rpc('sf_item_remove', { p_kind: kind, p_item_id: id }); },

    accounts: function () { return rpc('sf_accounts_list', {}); },
    accountCreate: function (o) { return rpc('sf_accounts_create', o); },
    setRole: function (id, role, memberId) {
      return rpc('sf_accounts_set_role', { p_id: id, p_role: role, p_member_id: memberId });
    },
    resetPass: function (id, password) {
      return rpc('sf_accounts_reset_pass', { p_id: id, p_password: password });
    },
    removeAccount: function (id) { return rpc('sf_accounts_remove', { p_id: id }); },

    adminExport: function () { return rpc('sf_admin_export', {}); },
    adminImport: function (data) { return rpc('sf_admin_import_data', { p_data: data }); },
    adminWipe: function (mode) { return rpc('sf_admin_wipe', { p_mode: mode }); }
  };

  global.exampleTransport = api;
})(window);
