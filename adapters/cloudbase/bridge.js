// 云端同步层
// 只做一件事：把「云端是账号与名单的真源」这件事翻译成视图层能直接用的本地数据。
// 视图层照旧同步读 Store，所有异步都收敛在这个文件里。
(function (global) {
  'use strict';

  var Store = global.Store;
  var Cloud = global.Cloud;

  function lib() { return global.Cloud; }

  // 当前环境是否「能够」走云端：域名必须是 CloudBase 托管域名。
  // 体验版不能加安全域名，所以 非 CloudBase 自有域名 / localhost 上一律降级为本地演示。
  function cloudMode() {
    var c = lib();
    return !!(c && c.originOk && c.originOk());
  }

  function signedIn() {
    var c = lib();
    return !!(cloudMode() && c.session && c.session());
  }

  function account() {
    var c = lib();
    var s = c && c.session && c.session();
    return (s && s.account) || null;
  }

  function statusText() {
    if (!cloudMode()) return '本地演示模式：数据只保存在这台设备上';
    var a = account();
    if (!a) return '云端已就绪，等待登录（账号由管理员后台创建）';
    return '云端已连接 · ' + (a.name || a.username) + '（' + roleText(a.role) + '）';
  }

  function roleText(r) {
    return r === 'admin' ? '管理员' : (r === 'leader' ? '领队' : '辩手');
  }

  // 拉取云端 → 写入本地镜像。管理员多拉一份账号表（只有管理员有权读）。
  function pull() {
    var c = lib();
    if (!signedIn()) return Promise.resolve({ ok: false, reason: 'NO_SESSION' });
    var a = account() || {};
    var wantAccounts = a.role === 'admin';
    var jobs = [c.members(), c.events(), c.items()];
    if (wantAccounts) jobs.push(c.accounts());

    // 首次接管：云端还什么都没有、本机却有内容时，不能一把清空——
    // 那等于把用户之前在本地录的赛事全删了。保留本地并立刻推上去。
    var firstTakeover = !Store.cloudMeta();
    var localEvents = Store.getEvents() || [];
    var localState = Store.getState() || {};
    var localForms = localState.formats || [];
    var localMatches = localState.matches || [];
    var localNotes = localState.notifications || [];

    return Promise.all(jobs).then(function (res) {
      var bag = (res[2] && res[2].data) || res[2] || {};
      var cloudEvents = (res[1] && res[1].events) || [];
      var bootstrap = firstTakeover && !cloudEvents.length && localEvents.length > 0;

      var mirror = {
        members: (res[0] && res[0].members) || [],
        events: bootstrap ? localEvents : cloudEvents,
        formats: (bag.formats && bag.formats.length) ? bag.formats : (bootstrap ? localForms : []),
        matches: (bag.matches && bag.matches.length) ? bag.matches : (bootstrap ? localMatches : []),
        notifications: (bag.notifications && bag.notifications.length) ? bag.notifications : (bootstrap ? localNotes : []),
        freetimes: (bag.freetimes && bag.freetimes.length) ? bag.freetimes : [],
        accounts: wantAccounts ? ((res[3] && res[3].accounts) || []) : null
      };
      // 回灌期间静音变更侦测，否则「拉下来」会被当成「用户改了」，又推回去
      Store.setCloudSilent(true);
      try {
        Store.applyCloudMirror(mirror);
      } finally {
        Store.setCloudSilent(false);
      }
      // 本地优先的一批数据，接管后要真的写进云端，否则下次刷新又只剩本机
      if (bootstrap) {
        onLocalChange({
          events: { changed: localEvents.map(function (e) { return e.id; }), removed: [] },
          items: localForms.map(function (f) { return { kind: 'format', id: f.id, op: 'save' }; })
            .concat(localMatches.map(function (m) { return { kind: 'match', id: m.id, op: 'save' }; }))
            .concat(localNotes.map(function (n) { return { kind: 'notification', id: n.id, op: 'save' }; }))
        });
      }
      // 登录/刷新拉到名单后，把之前暂存没传上去的履历补发掉
      flushStash();
      return {
        ok: true,
        members: mirror.members.length,
        events: mirror.events.length,
        accounts: mirror.accounts ? mirror.accounts.length : null,
        bootstrap: bootstrap
      };
    }).catch(function (e) {
      // 会话失效就清掉，别让界面停在「有身份但读不到数据」的半死状态
      if (e && (e.code === 'UNAUTHORIZED' || e.code === 'NO_ACCOUNT')) c.clearSession();
      return { ok: false, code: e && e.code, error: (e && e.message) || '同步失败' };
    });
  }

  // 登录：成功即拿到云端会话，先把排队没推上去的改动补推，再把名单拉进本地
  // 顺序不能颠倒：先拉取会把本地改动盖掉，队列就白留了
  function login(username, password) {
    return lib().login(username, password).then(function (s) {
      return flush().then(function () {
        // 补推没成功就别拉取：拉下来会盖掉本地还没推上去的改动
        if (hasPending()) {
          if (global.UI) global.UI.toast('本地还有改动没同步到云端，本次先不拉取，稍后自动重试', true);
          return s;
        }
        return pull().then(function () { return s; });
      });
    });
  }

  function logout() {
    var c = lib();
    if (!c) return Promise.resolve();
    return c.logout().then(function () {
      if (Store.clearCloudMirror) Store.clearCloudMirror();
    });
  }

  // 建账号（管理员）：先落队员，再开账号，两步都在云端，最后统一回拉
  function createAccountWithMember(o) {
    var c = lib();
    // 界面传的是中文角色，这里必须认两种写法，否则领队会被建成辩手
    var role = (o.role === 'leader' || o.role === '领队') ? 'leader' : 'debater';
    return c.memberUpsert({
      name: o.name,
      role: role === 'leader' ? '领队' : '辩手',
      grade: o.grade || '',
      phone: o.phone || '',
      note: o.note || '管理员创建'
    }).then(function (m) {
      return c.accountCreate({
        username: o.username || o.name,
        password: o.password,
        role: role,
        name: o.name,
        memberId: (m && m.id) || null
      });
    }).then(function (acc) {
      return pull().then(function () { return acc; });
    });
  }

  // 新建队员并（可选）开通账号：开号失败时队员仍在，要把原因说清楚
  function addMemberWithAccount(o) {
    var c = lib();
    var role = (o.role === 'leader' || o.role === '领队') ? 'leader' : 'debater';
    var base = {
      name: o.name,
      role: role === 'leader' ? '领队' : '辩手',
      grade: o.grade || '',
      phone: o.phone || '',
      note: o.note || ''
    };
    if (!o.password) {
      return c.memberUpsert(base).then(function (r) {
        return pull().then(function () { return { member: r, account: null }; });
      });
    }
    return c.memberUpsert(base).then(function (r) {
      return c.accountCreate({
        username: o.username || o.name,
        password: o.password,
        role: role,
        name: o.name,
        memberId: r.id
      }).then(function (acc) {
        return { member: r, account: acc, accountError: null };
      }).catch(function (e) {
        // 队员建成了、账号没建成：把错误带回去，由界面如实提示
        return { member: r, account: null, accountError: (e && e.message) || '账号创建失败' };
      });
    }).then(function (res) {
      return pull().then(function () { return res; });
    });
  }

  function setRole(id, role) {
    return lib().setRole(id, role).then(function (r) { return pull().then(function () { return r; }); });
  }

  function resetPass(id, password) {
    return lib().resetPass(id, password).then(function (r) { return pull().then(function () { return r; }); });
  }

  function removeAccount(id) {
    return lib().removeAccount(id).then(function (r) { return pull().then(function () { return r; }); });
  }

  function upsertMember(m) {
    return lib().memberUpsert(m).then(function (r) { return pull().then(function () { return r; }); });
  }

  // 保存履历：云端写成功后立刻回拉，本地镜像与云端保持一致。
  // 失败则原样抛出，让界面告诉用户「没存上」，而不是假装成功。
  function saveResume(id, html, at) {
    return lib().saveResume(id, html, at).then(function (r) {
      clearStash();
      return pull().then(function () { return r; });
    });
  }

  // ---------- 履历的本地暂存 ----------
  // 会话过期 / 网络断掉时，用户刚敲的那份履历不能丢。
  // 先存在这台设备上，下次登录（pull 成功）自动补发到云端。
  var STASH_KEY = 'sf_pending_resume';

  function readStash() {
    try {
      var raw = global.localStorage.getItem(STASH_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function stashResume(id, html, at) {
    if (!id) return false;
    try {
      global.localStorage.setItem(STASH_KEY, JSON.stringify({
        memberId: id, html: html, at: at, ts: Date.now()
      }));
      return true;
    } catch (e) { return false; }
  }

  function clearStash() {
    try { global.localStorage.removeItem(STASH_KEY); } catch (e) { /* ignore */ }
  }

  function pendingResume() { return readStash(); }

  // 登录或拉取成功后补发暂存履历。失败就留着，下次再试，绝不吞内容。
  function flushStash() {
    var p = readStash();
    if (!p || !p.memberId || !signedIn()) return Promise.resolve(false);
    return lib().saveResume(p.memberId, p.html, p.at).then(function () {
      clearStash();
      // 本地镜像跟着更新，界面立刻显示刚补发的那份
      if (Store.updateMember) {
        if (Store.setCloudSilent) Store.setCloudSilent(true);
        try { Store.updateMember(p.memberId, { resumeHtml: p.html, resumeAt: p.at }); }
        finally { if (Store.setCloudSilent) Store.setCloudSilent(false); }
      }
      if (global.UI && global.UI.toast) global.UI.toast('已补传之前暂存的履历');
      return true;
    }).catch(function () { return false; });
  }

  // 空闲时段：与履历同样的「先写云，再回拉」，失败就报错，不假装成功
  function saveFreeTime(memberId, payload) {
    return lib().saveFreeTime(memberId, payload).then(function (r) {
      return pull().then(function () { return r; });
    });
  }

  // ---------- 管理员批量操作 ----------
  // 导出：从数据库取完整数据（含账号的盐与哈希），拼成本地快照同款格式。
  // 不能直接用本地镜像——镜像里的账号没有盐/哈希，导出来的文件恢复不了登录。
  function exportData() {
    return lib().adminExport().then(function (r) {
      // rpc 已把 data 解包一层，这里拿到的就是业务数据本身
      var data = r || {};
      return {
        app: 'sifang-debate',
        schema: 'sifang.db.v5',
        exportedAt: new Date().toISOString(),
        counts: {
          accounts: (data.accounts || []).length,
          members: (data.members || []).length,
          events: (data.events || []).length,
          formats: (data.formats || []).length,
          matches: (data.matches || []).length,
          notifications: (data.notifications || []).length,
          freetimes: (data.freetimes || []).length
        },
        data: data
      };
    });
  }

  // 导入：整份快照覆盖云端。传的是快照对象（带壳或裸 state 都认）。
  // 失败时云端不会留半截数据——服务端一个事务做完。
  function importSnapshot(obj) {
    var payload = (obj && obj.app === 'sifang-debate' && obj.data) ? obj.data : obj;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return Promise.reject(new Error('快照格式不对，已中止'));
    }
    // 业务备份（顶栏导出的脱敏版）里没有账号口令：整份写进云端会把全队口令清空。
    // 云端只接受「完整快照」（管理后台「导出全部数据」）。
    var accs = payload.accounts || [];
    if ((obj && obj.redacted) || (accs.length && accs.every(function (a) { return a && !a.hash && !a.salt; }))) {
      return Promise.reject(new Error('这是业务备份（不含账号口令），不能写入云端。换环境或回滚请用「导出全部数据」的完整快照'));
    }
    return lib().adminImport(payload).then(function (r) {
      return pull().then(function () { return r; });
    });
  }

  function wipeData(mode) {
    return lib().adminWipe(mode || 'content').then(function (r) {
      return pull().then(function () { return r; });
    });
  }

  // 删队员：先把它绑定的账号注销，再删名单行。
  // 顺序不能反——账号留着会指向一个已经不存在的 member，登录后所有页面都空。
  function removeMember(id) {
    var c = lib();
    var accs = (Store.getAccounts() || []).filter(function (a) { return a.memberId === id; });
    var chain = Promise.resolve();
    accs.forEach(function (a) {
      chain = chain.then(function () {
        return c.removeAccount(a.id).catch(function () { return null; });
      });
    });
    return chain.then(function () {
      return c.memberRemove(id);
    }).then(function (r) {
      return pull().then(function () { return r; });
    });
  }

  // ---------- 本地变更 → 云端 ----------
  // Store 每次 save() 都会把「谁变了」交过来。这里合并 500ms 内的多次改动再推，
  // 避免拖一下日历就发十几个请求。
  // 队列要能挺过「会话过期 / 断网 / 刷新」：以前未登录直接丢弃、flush 先清空再推送，
  // 一次掉线或一次失败，这部分改动就永久没了（界面上却已经显示保存成功）。
  var QUEUE_KEY = 'sf-cloud-queue.v1';
  // 队列只在「真的连了云端」时才落盘，并且最多认 24 小时：
  // 本地演示期间改的东西（含「恢复演示」产生的删除）绝不能在以后某次登录时被灌进线上库。
  var QUEUE_TTL = 24 * 3600 * 1000;
  var pendingEv = {}, pendingEvDel = {};
  var pendingItem = {}, pendingItemDel = {};
  var flushTimer = null, retryTimer = null;
  var flushing = false;
  var retryDelay = 8000;      // 失败退避：8s 起，翻倍到 60s 封顶

  function hasPending() {
    return Object.keys(pendingEv).length || Object.keys(pendingEvDel).length ||
      Object.keys(pendingItem).length || Object.keys(pendingItemDel).length;
  }

  // 队列落盘：刷新页面 / 关掉标签页都不丢
  function persistQueue() {
    if (!cloudMode()) {
      try { localStorage.removeItem(QUEUE_KEY); } catch (e) { /* ignore */ }
      return;
    }
    try {
      if (hasPending()) {
        localStorage.setItem(QUEUE_KEY, JSON.stringify({
          at: Date.now(),
          ev: Object.keys(pendingEv),
          evDel: Object.keys(pendingEvDel),
          item: pendingItem,
          itemDel: pendingItemDel
        }));
      } else {
        localStorage.removeItem(QUEUE_KEY);
      }
    } catch (e) { /* 存不进去只影响跨刷新，不影响本次会话 */ }
  }

  function restoreQueue() {
    try {
      var q = JSON.parse(localStorage.getItem(QUEUE_KEY) || 'null');
      if (!q) return;
      // 过期队列直接丢掉：宁可少推一次，也不能把一天前的本地数据写进云端
      if (!q.at || Date.now() - q.at > QUEUE_TTL) {
        localStorage.removeItem(QUEUE_KEY);
        return;
      }
      (q.ev || []).forEach(function (id) { pendingEv[id] = true; });
      (q.evDel || []).forEach(function (id) { pendingEvDel[id] = true; });
      Object.keys(q.item || {}).forEach(function (k) { pendingItem[k] = q.item[k]; });
      Object.keys(q.itemDel || {}).forEach(function (k) { pendingItemDel[k] = q.itemDel[k]; });
    } catch (e) { /* 队列坏了就当没有 */ }
  }
  restoreQueue();

  function onLocalChange(d) {
    // 本地演示模式（没接云端）根本不该记队列，否则以后切到云端一登录就被补推上去
    if (!d || !cloudMode()) return;
    (d.events && d.events.changed || []).forEach(function (id) { pendingEv[id] = true; delete pendingEvDel[id]; });
    (d.events && d.events.removed || []).forEach(function (id) { pendingEvDel[id] = true; delete pendingEv[id]; });
    (d.items || []).forEach(function (it) {
      var k = it.kind + ':' + it.id;
      if (it.op === 'save') { pendingItem[k] = { kind: it.kind, id: it.id }; delete pendingItemDel[k]; }
      else { pendingItemDel[k] = { kind: it.kind, id: it.id }; delete pendingItem[k]; }
    });
    persistQueue();
    // 没登录也照记：等下次登录先补推再拉取，改动不会凭空消失
    if (!signedIn()) return;
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, 500);
  }

  function findItem(kind, id) {
    var st = Store.getState() || {};
    var list = kind === 'format' ? st.formats : kind === 'match' ? st.matches : st.notifications;
    return (list || []).filter(function (x) { return x.id === id; })[0] || null;
  }

  // 推送失败的那一项放回队列，等退避重试；不在失败时清空
  function requeue(key) {
    var i = key.indexOf('|');
    var kind = key.slice(0, i), v = key.slice(i + 1);
    if (kind === 'ev') { pendingEv[v] = true; return; }
    if (kind === 'evDel') { pendingEvDel[v] = true; return; }
    var j = v.indexOf(':');
    var pair = { kind: v.slice(0, j), id: v.slice(j + 1) };
    if (kind === 'item') pendingItem[v] = pair;
    else pendingItemDel[v] = pair;
  }

  function scheduleRetry() {
    if (retryTimer) return;
    retryTimer = setTimeout(function () {
      retryTimer = null;
      retryDelay = Math.min(retryDelay * 2, 60000);
      flush();
    }, retryDelay);
  }

  function flush() {
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    if (!cloudMode()) return Promise.resolve({ ok: false, reason: 'LOCAL_MODE' });
    if (!signedIn()) {
      // 会话没了：队列留着（并落盘），登录后由 login() 先补推再拉取
      persistQueue();
      return Promise.resolve({ ok: false, reason: 'NO_SESSION' });
    }
    if (flushing) { flushTimer = setTimeout(flush, 600); return Promise.resolve({ ok: false, reason: 'BUSY' }); }
    if (!hasPending()) return Promise.resolve({ ok: true, pushed: 0 });

    var c = lib();
    // 先按 key 建好任务再清空队列：失败时凭 key 原样放回去
    var jobs = [];
    Object.keys(pendingEv).forEach(function (id) {
      var ev = Store.getEvent(id);
      if (!ev) return;
      jobs.push({ key: 'ev|' + id, run: function () { return c.eventSave(ev); } });
    });
    Object.keys(pendingEvDel).forEach(function (id) {
      jobs.push({ key: 'evDel|' + id, run: function () { return c.eventRemove(id); } });
    });
    Object.keys(pendingItem).forEach(function (k) {
      var it = pendingItem[k];
      var obj = findItem(it.kind, it.id);
      if (!obj) return;
      jobs.push({ key: 'item|' + k, run: function () { return c.itemSave(it.kind, obj); } });
    });
    Object.keys(pendingItemDel).forEach(function (k) {
      var it = pendingItemDel[k];
      jobs.push({ key: 'itemDel|' + k, run: function () { return c.itemRemove(it.kind, it.id); } });
    });

    pendingEv = {}; pendingEvDel = {}; pendingItem = {}; pendingItemDel = {};
    persistQueue();
    flushing = true;

    var failed = 0, lastErr = null;
    var chain = Promise.resolve();
    jobs.forEach(function (job) {
      chain = chain.then(function () {
        return job.run().catch(function (e) {
          failed++;
          lastErr = e;
          requeue(job.key);
        });
      });
    });

    return chain.then(function () {
      flushing = false;
      persistQueue();
      if (!failed) {
        retryDelay = 8000;
        if (hasPending()) return flush();      // 期间又攒了新改动
        return { ok: true, pushed: jobs.length };
      }
      if (global.UI) {
        var why = (lastErr && lastErr.message) || '网络异常';
        global.UI.toast(failed + ' 项改动还没同步到云端（' + why + '）：已留在队列里，恢复后自动重试', true);
      }
      scheduleRetry();
      return { ok: false, failed: failed, error: lastErr };
    });
  }

  // 网络恢复时立刻补推，不等退避定时器
  if (global.addEventListener) {
    global.addEventListener('online', function () { if (signedIn() && hasPending()) flush(); });
  }

  global.CloudSync = {
    cloudMode: cloudMode,
    signedIn: signedIn,
    account: account,
    statusText: statusText,
    roleText: roleText,
    pull: pull,
    login: login,
    logout: logout,
    createAccountWithMember: createAccountWithMember,
    addMemberWithAccount: addMemberWithAccount,
    setRole: setRole,
    resetPass: resetPass,
    removeAccount: removeAccount,
    upsertMember: upsertMember,
    saveResume: saveResume,
    saveFreeTime: saveFreeTime,
    importSnapshot: importSnapshot,
    exportData: exportData,
    wipeData: wipeData,
    stashResume: stashResume,
    pendingResume: pendingResume,
    flushStash: flushStash,
    removeMember: removeMember,
    onLocalChange: onLocalChange,
    flush: flush
  };
})(window);
