#!/usr/bin/env node
// 线上体检：不依赖浏览器，直接请求网关与站点，判断「是没传上去 / 没建库 / 没开匿名登录 / 跨域被拒」
//
// 用法：node tools/verify-online.js --env <envId> --domain <site> [--admin admin]
//   env    = 环境 ID（形如 myteam-9a8b7c-1305026942），用来拼 api.tcloudbasegateway.com
//   domain = 站点域名。默认是 <env>.tcloudbaseapp.com 但带 APPID 后缀，建议显式传
//   admin  = 管理员账号名，默认 admin
//
// 退出码：0 全过；1 有失败项。适合放进发布流程的最后一环。
const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
  const k = process.argv[i], v = process.argv[i + 1];
  if (k && k.startsWith('--')) args[k.slice(2)] = v && !v.startsWith('--') ? v : true;
}

const env = String(args.env || '').trim();
const domain = String(args.domain || '').replace(/^https?:\/\//, '').replace(/\/$/, '').trim();

if (!env || !domain) {
  console.error('用法：node tools/verify-online.js --env <envId> --domain <site.tcloudbaseapp.com>');
  process.exit(1);
}

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
};

const GATE = 'https://' + env + '.api.tcloudbasegateway.com';
const SITE = 'https://' + domain;
const signal = (ms) => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };
const get = (url, opts) => fetch(url, Object.assign({ signal: signal(15000), redirect: 'follow' }, opts || {}));

(async () => {
  console.log('\n[1] 静态站点');
  let html = '';
  try {
    const r = await get(SITE + '/index.html');
    html = await r.text();
    ok('首页 200', r.status === 200, 'HTTP ' + r.status);
  } catch (e) {
    ok('首页可达', false, e.message + '（域名写错 / 托管没传）');
  }
  ok('页面标题已生成', /<title>[^<]+<\/title>/.test(html), html ? '标题是空的' : '');
  ok('BUILD 标记存在（缓存自愈依赖它）', /var BUILD = '[^']+'/.test(html));
  ok('不引用外部 CDN（外链卡住会导致白屏）', !/cdn\.jsdelivr|unpkg\.com|cdnjs\.cloudflare/i.test(html));

  console.log('\n[2] 关键资源（少一个就是白屏或功能残）');
  const assets = [
    'brand.js',
    'assets/css/main.css',
    'assets/js/store.js',
    'assets/js/auth.js',
    'adapters/cloudbase/config.js',
    'adapters/cloudbase/transport.js',
    'adapters/cloudbase/bridge.js',
    'assets/js/views/login-view.js',
    'assets/img/icon-192.png',
    'assets/vendor/pdfjs/pdf.min.js',
    'manifest.webmanifest',
    'sw.js'
  ];
  for (const a of assets) {
    try {
      const r = await get(SITE + '/' + a);
      ok(a, r.status === 200, 'HTTP ' + r.status);
    } catch (e) {
      ok(a, false, e.message);
    }
  }

  console.log('\n[3] 网关与环境');
  try {
    const r = await get(GATE + '/');
    ok('网关存活（根路径应 401）', r.status === 401, 'HTTP ' + r.status);
  } catch (e) {
    ok('网关可达', false, e.message + '（环境 ID 写错 / 环境未初始化 / region 不一致）');
  }

  console.log('\n[4] 匿名通行证（前端调 RPC 的前提）');
  let token = '';
  try {
    const r = await get(GATE + '/auth/v1/signin/anonymously', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-device-id': 'verify-' + Date.now() },
      body: '{}'
    });
    const j = await r.json().catch(() => ({}));
    token = j.access_token || (j.data && j.data.access_token) || '';
    ok('匿名登录拿到 token', !!token, 'HTTP ' + r.status + ' ' + JSON.stringify(j).slice(0, 200));
    if (!token) console.log('      → 控制台：身份认证 → 登录方式 → 打开「匿名登录」');
  } catch (e) {
    ok('匿名登录', false, e.message);
  }

  console.log('\n[5] 业务 RPC（建库验证）');
  if (token) {
    const rpc = async (fn, body) => {
      const r = await get(GATE + '/v1/rdb/rest/rpc/' + fn, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
        body: JSON.stringify(body)
      });
      const text = await r.text();
      let j = null;
      try { j = JSON.parse(text); } catch (e) { /* 非 JSON 说明是网关/权限问题 */ }
      return { status: r.status, json: j, text };
    };

    const who = await rpc('sf_whoami', { p_token: 'bogus-token' });
    ok('sf_whoami 存在且能识别失效会话',
      !!(who.json && who.json.ok === false && who.json.code === 'UNAUTHORIZED'),
      'HTTP ' + who.status + ' ' + who.text.slice(0, 160));

    const list = await rpc('sf_members_list', { p_token: 'bogus-token' });
    ok('sf_members_list 同样拒绝伪造 token',
      !!(list.json && list.json.ok === false),
      'HTTP ' + list.status + ' ' + list.text.slice(0, 160));

    if (who.json && who.json.code === undefined) {
      console.log('      → 函数不存在：把 backend/cloudbase/sql/003_rpc.sql 整份执行到这个库');
    }
    if (who.status === 404 || (who.json && /PGRST106|Invalid schema/.test(who.text))) {
      console.log('      → schema 错了：业务对象必须建在 public，不能建在自定义 schema');
    }
  } else {
    console.log('  - 跳过（没有通行证）');
  }

  console.log('\n[6] 管理员账号');
  console.log('  ' + (args.admin || 'admin') + ' 应已入库（backend/cloudbase/sql/004_seed_admin.sql）。');
  console.log('  演示口令是公开的，正式启用后请立刻在后台改掉。');

  console.log('\n==== 结果：' + pass + ' 通过，' + fail + ' 失败 ====');
  process.exit(fail ? 1 : 0);
})();
