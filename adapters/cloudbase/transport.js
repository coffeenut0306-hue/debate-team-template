// CloudBase 客户端（HTTP 直连 PostgREST，不依赖 SDK）
// 为什么不用 SDK：本环境是 PostgreSQL 模式，node-sdk / app.database() 走不通；
// 而网关的 /auth/v1 与 /v1/rdb/rest 两条 HTTP 通路是实测可用的，直接请求更小、更可控。
//
// 三条原则：
//   1. 匿名登录只当「调用通行证」，队伍身份由 sifang 自己的账号表决定，两者不混；
//   2. 口令只在云端比对（RPC 函数里），前端从头到尾拿不到盐和哈希；
//   3. 所有业务函数名以 sf_ 开头，集中在这一层，视图层不直接拼路径。
(function (global) {
  'use strict';

  var CONFIG = global.SF_CLOUD || {};
  var SESS_KEY = 'sf-cloud-sess.v1';
  var ANON_KEY = 'sf-cloud-anon.v1';
  var DEV_KEY = 'sf-cloud-device.v1';

  var anonCache = null;

  function mkErr(message, code) {
    var e = new Error(message || '未知错误');
    e.code = code || 'APP_ERROR';
    return e;
  }

  // 常见故障 → 具体到「去哪点哪个开关」，避免只丢一句英文错误码
  var HINTS = [
    [/Failed to fetch|NetworkError|Load failed|CORS|ERR_FAILED|ERR_ABORTED/i,
      '浏览器拦下了跨域请求。体验版不能自行添加安全域名，所以只有 CloudBase 自有域名（…tcloudbaseapp.com）能调通后端；在 非 CloudBase 自有域名 或 localhost 上打开时，请用「本地演示」模式。'],
    [/PGRST202|function.*not.*exist|找不到函数/i,
      '云端函数不存在：把 cloudbase/sql/003_rpc.sql 整份重新执行一次。'],
    [/PGRST301|401|jwt|token/i,
      '调用通行证过期了，刷新页面会自动重新获取；反复出现就用无痕窗口试一次。'],
    [/4045|login_type_disabled/i,
      '这个环境没有开启「匿名登录」：云开发平台 → 身份认证 → 登录方式，打开匿名登录。'],
    [/relation .* does not exist|42P01/i,
      '云端表还没建：执行 cloudbase/sql/003_rpc.sql。']
  ];

  function explain(err) {
    var msg = (err && (err.message || err)) || '未知错误';
    var e = mkErr(String(msg), (err && err.code) || 'NETWORK');
    for (var i = 0; i < HINTS.length; i++) {
      if (HINTS[i][0].test(String(msg))) { e.hint = HINTS[i][1]; break; }
    }
    return e;
  }

  function hasEnv() { return !!String(CONFIG.env || '').trim(); }
  function apiBase() { return 'https://' + String(CONFIG.env).trim() + '.api.tcloudbasegateway.com'; }

  // 体验版不允许自行添加安全域名（实测 tcb cors add 直接报「当前套餐无法执行此操作」），
  // 所以只有 CloudBase 托管域名能过网关的跨域校验。这不是配置失误，是套餐限制。
  function originOk() {
    if (!CONFIG.enabled || !hasEnv()) return false;
    var loc = global.location || {};
    var h = String(loc.hostname || '').toLowerCase();
    if (!h) return false;
    if (/\.tcloudbaseapp\.com$/.test(h)) return true;
    return !!(CONFIG.allowLocal && (h === 'localhost' || h === '127.0.0.1'));
  }

  function readJson(key) {
    try {
      var raw = global.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function writeJson(key, val) {
    try {
      if (val == null) global.localStorage.removeItem(key);
      else global.localStorage.setItem(key, JSON.stringify(val));
    } catch (e) { /* 无痕模式忽略 */ }
  }

  function deviceId() {
    var d = readJson(DEV_KEY);
    if (d && d.id) return d.id;
    var id = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0;
      var v = c === 'x' ? r : ((r & 0x3) | 0x8);
      return v.toString(16);
    });
    writeJson(DEV_KEY, { id: id });
    return id;
  }

  function http(path, opt) {
    opt = opt || {};
    var headers = { 'content-type': 'application/json' };
    if (opt.token) headers.authorization = 'Bearer ' + opt.token;
    if (opt.device) headers['x-device-id'] = deviceId();

    return global.fetch(apiBase() + path, {
      method: opt.method || 'POST',
      headers: headers,
      body: JSON.stringify(opt.body === undefined ? {} : opt.body)
    }).then(function (res) {
      return res.text().then(function (txt) {
        var body = null;
        if (txt) { try { body = JSON.parse(txt); } catch (e) { body = txt; } }
        if (!res.ok) {
          var msg = (body && (body.message || body.error_description || body.error || body.hint)) || ('HTTP ' + res.status);
          var e = mkErr(String(msg), (body && (body.code || body.error_code)) || ('HTTP_' + res.status));
          e.status = res.status;
          e.body = body;
          throw e;
        }
        return body;
      });
    }).catch(function (err) {
      if (err && err.status) throw err;   // 已带状态的业务错误，原样抛出
      if (err && err.code && err.code !== 'NETWORK') throw err;
      throw explain(err);                 // 网络层失败：多半是被跨域挡下
    });
  }

  // 匿名登录只拿「通行证」，30–60 分钟有效，本地缓存一份，避免每次刷新都新建匿名用户
  function anonToken(force) {
    if (!force) {
      if (anonCache && anonCache.exp > Date.now()) return Promise.resolve(anonCache.token);
      var stored = readJson(ANON_KEY);
      if (stored && stored.token && stored.exp > Date.now()) {
        anonCache = stored;
        return Promise.resolve(stored.token);
      }
    }
    return http('/auth/v1/signin/anonymously', { body: {}, device: true }).then(function (r) {
      var tk = (r && (r.access_token || r.accessToken || r.token)) || '';
      if (!tk) throw mkErr('匿名登录没有返回 access_token：检查环境是否开启了匿名登录', 'NO_TOKEN');
      var ttl = Number(r.expires_in || r.expiresIn || 3600) * 1000;
      anonCache = { token: tk, exp: Date.now() + Math.max(60000, ttl - 120000) };
      writeJson(ANON_KEY, anonCache);
      return tk;
    });
  }

  function rpc(name, args, retried) {
    return anonToken(false).then(function (tok) {
      return http('/v1/rdb/rest/rpc/' + name, { token: tok, body: args || {} }).catch(function (e) {
        if (!retried && (e.status === 401 || /PGRST30\d/.test(String(e.code)))) {
          anonCache = null;
          writeJson(ANON_KEY, null);
          return rpc(name, args, true);
        }
        throw e;
      });
    }).then(function (r) {
      if (r && r.ok === false) {
        var e = mkErr(r.error || '操作失败', r.code || 'APP_ERROR');
        if (r.hint) e.hint = r.hint;
        throw e;
      }
      return (r && typeof r === 'object' && 'data' in r) ? r.data : r;
    });
  }

  // ---------- 队伍会话（与匿名通行证分开存）----------
  function session() {
    var s = readJson(SESS_KEY);
    if (!s || !s.token) return null;
    if (s.exp && Number(s.exp) < Date.now()) return null;
    return s;
  }
  function setSession(s) { writeJson(SESS_KEY, s || null); return s; }
  function clearSession() { writeJson(SESS_KEY, null); }

  function login(username, password) {
    return rpc('sf_login', { p_username: String(username || ''), p_password: String(password || '') })
      .then(function (d) {
        var s = { token: d.token, account: d.account, exp: d.exp || 0 };
        setSession(s);
        return s;
      });
  }

  function logout() {
    var s = session();
    clearSession();
    if (!s) return Promise.resolve({ ok: true });
    return rpc('sf_logout', { p_token: s.token }).catch(function () { return { ok: true }; });
  }

  function whoami() {
    var s = session();
    if (!s) return Promise.reject(mkErr('还没有登录云端', 'NO_SESSION'));
    return rpc('sf_whoami', { p_token: s.token }).then(function (d) {
      setSession({ token: s.token, account: d.account, exp: d.exp });
      return d;
    });
  }

  function tokenArg() {
    var s = session();
    if (!s) throw mkErr('还没有登录云端', 'NO_SESSION');
    return s.token;
  }

  // ---------- 名单 / 账号 ----------
  function members() { return rpc('sf_members_list', { p_token: tokenArg() }); }
  function memberUpsert(m) { return rpc('sf_members_upsert', { p_token: tokenArg(), p_member: m }); }
  function memberRemove(id) { return rpc('sf_members_remove', { p_token: tokenArg(), p_id: id }); }
  // 履历单独一个入口：辩手只能改自己那条，管理员/领队可以代改
  function saveResume(id, html, at) {
    return rpc('sf_member_save_resume', { p_token: tokenArg(), p_id: id, p_html: html, p_at: at });
  }

  // 空闲时段：与履历同一套权限模型
  function saveFreeTime(memberId, payload) {
    return rpc('sf_freetime_save', { p_token: tokenArg(), p_member_id: memberId, p_payload: payload || {} });
  }

  // 管理员的批量操作：导入整份快照 / 按范围清空（都是单事务，干到一半不会留半截数据）
  function adminImport(data) {
    return rpc('sf_admin_import_data', { p_token: tokenArg(), p_data: data });
  }
  function adminWipe(mode) {
    return rpc('sf_admin_wipe', { p_token: tokenArg(), p_mode: mode || 'content' });
  }
  // 导出用专用接口：只有它返回账号的盐与哈希，普通列表接口永远不带
  function adminExport() {
    return rpc('sf_admin_export', { p_token: tokenArg() });
  }

  // ---------- 赛事 / 赛制 / 模辩 / 通知 ----------
  // 一条赛事存一份 JSON（阶段、招募、会议、评委、资料、报名都在里面），
  // 这样任何子结构的改动都是一次原子写入，不会出现「阶段存了、名单没存」的半截状态。
  function events() { return rpc('sf_events_list', { p_token: tokenArg() }); }
  function eventSave(ev) { return rpc('sf_event_save', { p_token: tokenArg(), p_event: ev }); }
  function eventRemove(id) { return rpc('sf_event_remove', { p_token: tokenArg(), p_event_id: id }); }
  function items() { return rpc('sf_items_list', { p_token: tokenArg() }); }
  function itemSave(kind, item) { return rpc('sf_item_save', { p_token: tokenArg(), p_kind: kind, p_item: item }); }
  function itemRemove(kind, id) { return rpc('sf_item_remove', { p_token: tokenArg(), p_kind: kind, p_item_id: id }); }

  function accounts() { return rpc('sf_accounts_list', { p_token: tokenArg() }); }
  function accountCreate(o) {
    return rpc('sf_accounts_create', {
      p_token: tokenArg(),
      p_username: o.username,
      p_password: o.password,
      p_role: o.role || 'debater',
      p_name: o.name || null,
      p_member_id: o.memberId || null
    });
  }
  function setRole(id, role, memberId) {
    return rpc('sf_accounts_set_role', { p_token: tokenArg(), p_id: id, p_role: role, p_member_id: memberId || null });
  }
  function resetPass(id, password) {
    return rpc('sf_accounts_reset_pass', { p_token: tokenArg(), p_id: id, p_password: password });
  }
  function removeAccount(id) { return rpc('sf_accounts_remove', { p_token: tokenArg(), p_id: id }); }

  // 自检：给 cloud-check.html 用，只报「哪一步断了」，不回传任何凭据
  function diagnose() {
    var steps = [];
    function step(name, run) {
      var rec = { name: name, status: 'running', detail: '' };
      steps.push(rec);
      return Promise.resolve().then(run).then(function (d) {
        rec.status = 'ok'; rec.detail = d || '通过';
      }).catch(function (e) {
        rec.status = 'fail'; rec.detail = (e && e.message) || String(e); rec.hint = (e && e.hint) || '';
      });
    }
    return step('域名检查（' + (global.location ? global.location.hostname : '未知') + '）', function () {
      if (!CONFIG.enabled) throw mkErr('cloudbase-config.js 里 enabled 是 false');
      if (!hasEnv()) throw mkErr('cloudbase-config.js 里没有填 env');
      if (!originOk()) throw mkErr('当前域名不在 CloudBase 白名单里', 'ORIGIN');
      return '当前域名可以直连网关';
    })
      .then(function () {
        return step('匿名登录（拿通行证）', function () {
          return anonToken(true).then(function () { return '已获得 access_token'; });
        });
      })
      .then(function () {
        return step('调用云端函数 sf_members_list', function () {
          return rpc('sf_members_list', { p_token: 'probe' }).then(function () { return '函数存在且可执行'; })
            .catch(function (e) {
              // 「登录已失效」说明函数确实执行了，只是探针 token 无效 —— 这算通过
              if (e.code === 'UNAUTHORIZED') return '函数存在（探针 token 失效属正常）';
              throw e;
            });
        });
      })
      .then(function () { return steps; });
  }

  global.Cloud = {
    config: CONFIG,
    originOk: originOk,
    explain: explain,
    session: session,
    setSession: setSession,
    clearSession: clearSession,
    login: login,
    logout: logout,
    whoami: whoami,
    rpc: rpc,
    members: members,
    memberUpsert: memberUpsert,
    memberRemove: memberRemove,
    saveResume: saveResume,
    saveFreeTime: saveFreeTime,
    adminImport: adminImport,
    adminWipe: adminWipe,
    adminExport: adminExport,
    events: events,
    eventSave: eventSave,
    eventRemove: eventRemove,
    items: items,
    itemSave: itemSave,
    itemRemove: itemRemove,
    accounts: accounts,
    accountCreate: accountCreate,
    setRole: setRole,
    resetPass: resetPass,
    removeAccount: removeAccount,
    diagnose: diagnose
  };
})(window);
