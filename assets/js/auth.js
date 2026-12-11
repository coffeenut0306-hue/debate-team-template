// ============================================================
// 账号层
// 领队：预置账号（账号 + 随机密码）
// 辩手：自行注册（账号 = 真实姓名，密码 = 学号）
// 密码只存「盐 + SHA-256」，不存明文
// 说明：纯前端应用的账号体系只用于演示流程与数据归属，
//      浏览器本地即可被读取，不等于服务器端认证
// ============================================================
(function (global) {
  'use strict';
  var Store = global.Store;

  // ---- 预置账号（演示用；正式部署时改成后台下发）----
  var LEADER_USER = (global.BRAND && global.BRAND.leaderUser) || 'leader';
  // 演示口令是**公开的**：纯前端代码里藏不住口令，写死一个「看起来像秘密」的字符串
  // 只会误导使用者。正式部署请立刻在后台「重置口令」改掉它。
  var LEADER_PASS = 'demo-leader';   // 公开的演示口令：正式部署后请立刻在后台重置

  // ---- 管理员账号 ----
  // 源码里**只放盐和哈希**，不放明文口令：这个目录会被整体发布到公网，
  // 明文写进来等于把口令贴在网上。真正的口令另行交付给使用者。
  // 注意：纯前端校验只能"提高门槛"，拿到源码的人仍可离线爆破，正式版必须换服务端认证。
  var ADMIN_USER = (global.BRAND && global.BRAND.adminUser) || 'admin';
  var ADMIN_SALT = 'e927f66ad76f1f92';
  var ADMIN_HASH = '07a1e0699750c074e2b93971d46eeb4f9373b2c178568a3fc40e625051bb19d4';
  // 上面这一对只是「初始口令」。它只在首次初始化时写进本地账号；
  // 管理员一旦在后台改过口令，这个常量就再也不许覆盖用户的设定 ——
  // 否则「上线后第一件事是改口令」会变成假动作（改完一刷新就回滚）。
  // 需要随版本更换初始口令时（例如口令外泄），把 ADMIN_SEED_VER +1：
  // 版本号变了才会覆盖一次，且只覆盖「还没被用户改过」的账号。
  var ADMIN_SEED_VER = 1;

  // 管理会话独立于普通会话：管理员登录不会顶掉当前辩手/领队身份
  var ADMIN_KEY = 'sf-admin.v1';

  // 演示辩手账号：密码即学号
  var DEMO_DEBATERS = [
    { name: '陈思远', sid: '20250001' },
    { name: '王凯', sid: '20250002' },
    { name: '李北', sid: '20250003' }
  ];

  // 年级选项：入学年份 + 学历（队伍管理按「本科 / 硕士 / 博士」筛选，所以学历要分清）
  var GRADES = [
    '26级本科生', '25级本科生', '24级本科生', '23级本科生', '22级本科生',
    '26级硕士研究生', '25级硕士研究生', '24级硕士研究生', '23级硕士研究生',
    '26级博士研究生', '25级博士研究生', '24级博士研究生', '23级博士研究生'
  ];

  // ---------- SHA-256（同步实现）----------
  // 不用 crypto.subtle：它是异步的，且要求安全上下文，file:// 下不可用
  var K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }

  function utf8Bytes(str) {
    var out = [], i, c, c2, cp;
    for (i = 0; i < str.length; i++) {
      c = str.charCodeAt(i);
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
        c2 = str.charCodeAt(++i);
        cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      }
    }
    return out;
  }

  function sha256(str) {
    var bytes = utf8Bytes(String(str));
    var bitLen = bytes.length * 8;
    var hi = Math.floor(bitLen / 4294967296);
    var lo = bitLen >>> 0;

    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    bytes.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255);
    bytes.push((lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);

    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
             0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var w = new Array(64);
    var i, t, off, a, b, c, d, e, f, g, h, S0, S1, ch, maj, t1, t2;

    for (off = 0; off < bytes.length; off += 64) {
      for (t = 0; t < 16; t++) {
        i = off + t * 4;
        w[t] = ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) | 0;
      }
      for (t = 16; t < 64; t++) {
        S0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
        S1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + S0 + w[t - 7] + S1) | 0;
      }

      a = H[0]; b = H[1]; c = H[2]; d = H[3];
      e = H[4]; f = H[5]; g = H[6]; h = H[7];

      for (t = 0; t < 64; t++) {
        S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        ch = (e & f) ^ (~e & g);
        t1 = (h + S1 + ch + K[t] + w[t]) | 0;
        S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        maj = (a & b) ^ (a & c) ^ (b & c);
        t2 = (S0 + maj) | 0;
        h = g; g = f; f = e;
        e = (d + t1) | 0;
        d = c; c = b; b = a;
        a = (t1 + t2) | 0;
      }

      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }

    return H.map(function (x) {
      return ('00000000' + (x >>> 0).toString(16)).slice(-8);
    }).join('');
  }

  function salt() {
    var s = '', chars = 'abcdef0123456789';
    try {
      var ab = new Uint32Array(4);
      (global.crypto || global.msCrypto).getRandomValues(ab);
      for (var i = 0; i < 4; i++) s += ab[i].toString(16);
    } catch (e) {
      for (var j = 0; j < 32; j++) s += chars[Math.floor(Math.random() * chars.length)];
    }
    return s;
  }

  // 加盐 + 两轮摘要（第二轮带盐，避免同口令同哈希）
  function digest(password, saltStr) {
    var once = sha256(saltStr + '|' + password);
    return sha256(once + '|' + saltStr);
  }

  // ---------- 预置账号 ----------
  // 管理员口令的写回规则（这里是唯一写 seed 口令的地方）：
  //   1) 账号不存在 → 写入源码里的初始口令；
  //   2) 账号已存在 → 只纠角色，绝不碰 salt/hash；
  //   3) 源码换了初始口令（ADMIN_SEED_VER 变了）且用户没自己改过 → 才覆盖一次。
  // 旧数据没有 seedVer 字段：只补记版本号，不覆盖口令（宁可保留现状，也不悄悄改人家的密码）。
  function seedAdminPatch(adm) {
    var patch = {};
    if (adm.role !== 'admin' || adm.memberId) {
      // 角色被误改 → 纠回管理员，否则管理入口就彻底丢了
      patch.role = 'admin';
      patch.memberId = null;
    }
    if (adm.pwSetByUser) return patch;                  // 用户自己改的，永远以用户为准
    if (adm.seedVer == null) {
      patch.seedVer = ADMIN_SEED_VER;                   // 老数据：只记版本，不改口令
    } else if (adm.seedVer !== ADMIN_SEED_VER) {
      patch.salt = ADMIN_SALT;                          // 版本轮换：新初始口令下发一次
      patch.hash = ADMIN_HASH;
      patch.seedVer = ADMIN_SEED_VER;
    }
    return patch;
  }

  function ensureSeed() {
    // 管理员账号（只有哈希，口令不在源码里）
    var adm = Store.findAccount(ADMIN_USER);
    if (!adm) {
      Store.addAccount({
        username: ADMIN_USER,
        role: 'admin',
        memberId: null,
        salt: ADMIN_SALT,
        hash: ADMIN_HASH,
        seedVer: ADMIN_SEED_VER,
        name: '管理员'
      });
    } else {
      var patch = seedAdminPatch(adm);
      if (Object.keys(patch).length) Store.updateAccount(adm.id, patch);
    }

    // 领队账号：只有队里确实存在领队队员时才下发。
    // 否则清空测试数据后，每次刷新都会凭空补出一个「未绑定队员」的领队账号，
    // 让「只保留管理员」这个交付状态维持不住。
    if (!Store.findAccount(LEADER_USER)) {
      var lead = Store.leaderMember();
      if (lead) {
        Store.addAccount({
          username: LEADER_USER,
          role: 'leader',
          memberId: lead.id,
          salt: 'seed-leader',
          hash: digest(LEADER_PASS, 'seed-leader'),
          name: lead.name
        });
      }
    }

    // 演示辩手账号（密码 = 学号）
    DEMO_DEBATERS.forEach(function (d) {
      if (Store.findAccount(d.name)) return;
      var m = Store.getMembers().find(function (x) { return x.name === d.name; });
      if (!m) return;
      Store.addAccount({
        username: d.name,
        role: 'debater',
        memberId: m.id,
        salt: 'seed-' + m.id,
        hash: digest(d.sid, 'seed-' + m.id),
        name: d.name
      });
    });
  }

  // ---------- 登录 ----------
  function login(username, password) {
    var u = String(username || '').trim();
    var p = String(password || '');
    if (!u) return { ok: false, error: '请输入账号（真实姓名）' };
    if (!p) return { ok: false, error: '请输入密码（学号）' };

    var acc = Store.findAccount(u);
    if (!acc) return { ok: false, error: '账号不存在，账号为你的真实姓名' };
    if (acc.role === 'admin') return { ok: false, error: '这是管理员账号，请从右上角「管理后台」进入' };
    // 账号在、但没有口令（典型：导入了不含账号口令的业务备份）：
    // 不能报「密码不正确」把人绕死，得说清楚该找谁重置。
    if (!acc.salt || !acc.hash) {
      return { ok: false, error: '这个账号还没有设置登录口令，请让领队或管理员在「队伍管理」里重置后再登录' };
    }
    if (digest(p, acc.salt) !== acc.hash) return { ok: false, error: '密码不正确，密码为你的学号' };

    var memberId = acc.memberId;
    if (acc.role === 'leader' && !Store.getMember(memberId)) {
      var lead = Store.leaderMember();
      memberId = lead ? lead.id : null;
    }

    Store.setSession({
      role: acc.role,
      memberId: memberId,
      accountId: acc.id,
      username: acc.username
    });

    var m = Store.getMember(memberId);
    return { ok: true, session: Store.getSession(), name: m ? m.name : acc.username };
  }

  function logout() { Store.logout(); }

  // ---------- 注册（辩手，注册即入队）----------
  function register(form) {
    var name = String(form.name || '').trim();
    var grade = String(form.grade || '').trim();
    var phone = String(form.phone || '').trim();
    var sid = String(form.studentId || '').trim();

    if (name.length < 2) return { ok: false, error: '请填写真实姓名（至少 2 个字）' };
    if (name.length > 12) return { ok: false, error: '姓名过长，请核对' };
    if (!grade) return { ok: false, error: '请选择年级' };
    if (!/^1[3-9]\d{9}$/.test(phone)) return { ok: false, error: '请填写正确的 11 位手机号' };
    if (!/^\d{6,16}$/.test(sid)) return { ok: false, error: '学号应为 6–16 位数字（学号即登录密码）' };

    if (Store.findAccount(name)) {
      return { ok: false, error: '该姓名已注册，请直接登录；如有问题请联系领队' };
    }
    var dupSid = Store.getAccounts().some(function (a) {
      return a.role === 'debater' && digest(sid, a.salt) === a.hash;
    });
    if (dupSid) return { ok: false, error: '该学号已被注册，请核对或联系领队' };

    // 领队可能早就把这个名字录进名单了（只是没开号）：直接绑定那人。
    // 不查名单的话队伍里会出现两个同名队员，报名、集结、履历从此各算各的。
    var existing = Store.getMembers().filter(function (m) { return m.name === name; })[0];
    if (existing && existing.role === '领队') {
      return { ok: false, error: '这是领队的姓名，请直接登录或联系管理员' };
    }
    if (existing && Store.findAccountByMember(existing.id)) {
      return { ok: false, error: '该姓名已注册，请直接登录；如有问题请联系领队' };
    }

    var member = existing || Store.addMember({
      name: name,
      role: '辩手',
      grade: grade,
      phone: phone,
      note: '自行注册入队',
      joinedAt: todayShort()
    });
    if (existing) {
      // 已有档案：只补空字段，以本人这次填的为准，不覆盖领队登记过的信息
      var patch = {};
      if (!existing.phone) patch.phone = phone;
      if (!existing.grade) patch.grade = grade;
      if (Object.keys(patch).length) Store.updateMember(existing.id, patch);
    }

    var saltStr = salt();
    Store.addAccount({
      username: name,
      role: 'debater',
      memberId: member.id,
      salt: saltStr,
      hash: digest(sid, saltStr),
      name: name
    });

    // 让领队知道队里来了新人
    Store.addNotification({
      to: 'leader',
      type: 'join',
      eventId: null,
      text: name + ' 注册并入队（' + grade + '）'
    });

    Store.setSession({ role: 'debater', memberId: member.id, username: name });
    return { ok: true, member: member, name: name };
  }

  function todayShort() {
    var d = new Date();
    function p(n) { return String(n).padStart(2, '0'); }
    return p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  // 领队手动加队员时，可顺便开一个账号（初始密码 = 学号）
  function createAccountForMember(member, studentId) {
    if (!member || !studentId) return null;
    if (Store.findAccount(member.name)) return null;
    var saltStr = salt();
    return Store.addAccount({
      username: member.name,
      role: member.role === '领队' ? 'leader' : 'debater',
      memberId: member.id,
      salt: saltStr,
      hash: digest(String(studentId), saltStr),
      name: member.name
    });
  }

  // ---------- 管理员 ----------
  // 管理会话单独存一个键：管理员登录不会顶掉当前辩手/领队身份，
  // 退出管理后台也不影响正在用的账号
  function getAdminSession() {
    try {
      var raw = localStorage.getItem(ADMIN_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function isAdmin() {
    var s = getAdminSession();
    return !!(s && s.username);
  }

  function adminLogin(username, password) {
    var u = String(username || '').trim();
    var p = String(password || '');
    if (!u || !p) return { ok: false, error: '请输入管理员账号和口令' };

    var acc = Store.findAccount(u);
    if (!acc || acc.role !== 'admin') return { ok: false, error: '非管理员账号' };
    if (!acc.salt || !acc.hash) return { ok: false, error: '管理员账号没有可用口令，需要部署者按文档恢复初始口令' };
    if (digest(p, acc.salt) !== acc.hash) return { ok: false, error: '口令不正确' };

    var s = { username: acc.username, at: Date.now() };
    try { localStorage.setItem(ADMIN_KEY, JSON.stringify(s)); } catch (e) { /* ignore */ }
    return { ok: true, session: s };
  }

  function adminLogout() {
    try { localStorage.removeItem(ADMIN_KEY); } catch (e) { /* ignore */ }
  }

  // 改管理口令：先验旧口令，只写回新哈希
  // pwSetByUser 一旦置上，ensureSeed 就再也不会用源码初始口令覆盖它
  function changeAdminPassword(oldPw, newPw) {
    if (!isAdmin()) return { ok: false, error: '请先登录管理后台' };
    if (String(newPw || '').length < 8) return { ok: false, error: '新口令至少 8 位' };
    var acc = Store.findAccount((getAdminSession() || {}).username);
    if (!acc || acc.role !== 'admin') return { ok: false, error: '管理员账号不存在' };
    if (digest(String(oldPw || ''), acc.salt) !== acc.hash) return { ok: false, error: '原口令不正确' };
    var saltStr = salt();
    Store.updateAccount(acc.id, {
      salt: saltStr,
      hash: digest(String(newPw), saltStr),
      pwSetByUser: true,
      seedVer: ADMIN_SEED_VER
    });
    return { ok: true };
  }

  // 重置某个账号的登录口令（默认就是学号），管理员用
  function resetPassword(accountId, plain) {
    if (!isAdmin()) return { ok: false, error: '请先登录管理后台' };
    var acc = Store.getAccounts().find(function (a) { return a.id === accountId; });
    if (!acc) return { ok: false, error: '账号不存在' };
    var p = String(plain || '').trim();
    if (!/^\d{6,16}$/.test(p)) return { ok: false, error: '口令应为 6–16 位数字（学号）' };
    var saltStr = salt();
    Store.updateAccount(acc.id, { salt: saltStr, hash: digest(p, saltStr) });
    return { ok: true };
  }

  // 确保某队员有账号（有了就不动，避免把人家改过的密码冲掉）
  function ensureAccountFor(member, plain, role) {
    if (!member) return null;
    var exist = Store.findAccountByMember(member.id) || Store.findAccount(member.name);
    if (exist) return exist;
    var saltStr = salt();
    return Store.addAccount({
      username: member.name,
      role: role || (member.role === '领队' ? 'leader' : 'debater'),
      memberId: member.id,
      salt: saltStr,
      hash: digest(String(plain || ''), saltStr),
      name: member.name
    });
  }

  // 只修管理员账号：导入快照 / 清空数据之后调用。
  // 不碰领队和演示辩手，免得把演示账号带回干净数据里。
  // force=true 只在「导入别人的快照」时用：快照里的管理员口令本机并不知道，
  // 不恢复成本机初始口令就可能被锁在后台外面。这是显式行为，界面会一并提示。
  function ensureAdminAccount(force) {
    var acc = Store.findAccount(ADMIN_USER);
    if (acc && force) {
      Store.updateAccount(acc.id, {
        role: 'admin', memberId: null,
        salt: ADMIN_SALT, hash: ADMIN_HASH,
        seedVer: ADMIN_SEED_VER, pwSetByUser: false
      });
      return Store.findAccount(ADMIN_USER);
    }
    if (acc) {
      var patch = seedAdminPatch(acc);
      if (Object.keys(patch).length) Store.updateAccount(acc.id, patch);
      return Store.findAccount(ADMIN_USER);
    }
    return Store.addAccount({
      username: ADMIN_USER,
      role: 'admin',
      memberId: null,
      salt: ADMIN_SALT,
      hash: ADMIN_HASH,
      seedVer: ADMIN_SEED_VER,
      name: '管理员'
    });
  }

  // ---------- 云端身份 ----------
  // 云端登录成功后把身份接到本地会话上：视图层仍然同步读 Store.getSession()，
  // 不用为「上云」把几百处同步调用改成异步。
  function adoptCloud(account) {
    if (!account) return { ok: false, error: '云端没有返回账号信息' };
    var memberId = account.memberId || null;
    if (account.role === 'leader' && !Store.getMember(memberId)) {
      var lead = Store.leaderMember();
      if (lead) memberId = lead.id;
    }
    if (account.role === 'admin') {
      return { ok: false, error: '这是管理员账号，请从右上角「管理后台」进入' };
    }
    Store.setSession({
      role: account.role,
      memberId: memberId,
      accountId: account.id,
      username: account.username
    });
    var m = Store.getMember(memberId);
    return { ok: true, session: Store.getSession(), name: m ? m.name : (account.name || account.username) };
  }

  function adoptCloudAdmin(account) {
    if (!account || account.role !== 'admin') {
      return { ok: false, error: '这个账号不是管理员' };
    }
    var s = { username: account.username, role: 'admin', accountId: account.id, provider: 'cloud', at: Date.now() };
    try { localStorage.setItem(ADMIN_KEY, JSON.stringify(s)); } catch (e) { /* ignore */ }
    return { ok: true, session: s };
  }

  global.Auth = {
    LEADER_USER: LEADER_USER,
    LEADER_PASS: LEADER_PASS,
    ADMIN_USER: ADMIN_USER,
    DEMO_DEBATERS: DEMO_DEBATERS,
    GRADES: GRADES,
    sha256: sha256,
    digest: digest,
    ensureSeed: ensureSeed,
    ensureAdminAccount: ensureAdminAccount,
    login: login,
    logout: logout,
    register: register,
    createAccountForMember: createAccountForMember,
    getAdminSession: getAdminSession,
    isAdmin: isAdmin,
    adminLogin: adminLogin,
    adminLogout: adminLogout,
    changeAdminPassword: changeAdminPassword,
    resetPassword: resetPassword,
    ensureAccountFor: ensureAccountFor,
    adoptCloud: adoptCloud,
    adoptCloudAdmin: adoptCloudAdmin
  };
})(window);
