// ============================================================
// brand.js —— 换学校只需要改这一个文件（外加 manifest.webmanifest）
// ============================================================
//
// 为什么单独抽出来：品牌信息（校名、队名、校徽、主色、账号前缀）原本散落在
// 25 个文件里，换学校时靠批量字符串替换，漏一处就会在某个页面露出旧校名。
// 现在它们只在这里出现，其余代码一律通过 window.BRAND 取值，不写死任何学校。
//
// 修改步骤：
//   1) 改下面的字段（必改：school / schoolShort / team / teamShort / emblem）
//   2) 把 assets/img/emblem.png 换成你学校的标识（透明底 PNG，建议 512×512 以内）
//   3) 改 manifest.webmanifest 里的 name / short_name（它是 JSON，读不到这里）
//   4) 如果换主色，改 theme.primary / theme.primaryNight
//
// 注意：这个文件必须在 store.js 之前加载（store 用它构造队伍信息）。
// ============================================================
(function (global) {
  'use strict';

  var BRAND = {
    // ---- 产品名：显示在顶栏左侧、「…队务管理平台」前面 ----
    product: '四方辩论',

    // ---- 学校与队伍：所有界面文案的来源 ----
    school: '示例大学',            // 学校全称
    schoolShort: '示例大',         // 简称（窄屏、统计卡片用）
    team: '示例队伍',              // 队伍全称
    teamShort: '示例队',            // 队伍简称（队伍页标题、日历名）

    // ---- 标识 ----
    // 留空 = 用内置的几何四方格标记（纯几何图形，不涉及任何学校/机构的版权）。
    // 想用自己学校的校徽：把一张透明底 PNG 放进 assets/img/，在这里填 'assets/img/xxx.png'。
    // brand.js 会在启动时用图片替换掉几何标记，尺寸与暗色提亮都由样式表接管。
    emblem: '',
    emblemAlt: '队伍标识',

    // ---- 常用地名与域名：只影响演示数据 ----
    campus: '示例大学校区',
    leagueName: '示例高校辩论联赛',    // 演示里的主赛事
    inviteName: '示例区域高校辩论邀请赛',  // 演示里的第二项赛事
    feishuDomain: 'example.feishu.cn',

    // ---- 预置账号名 ----
    // 领队账号：演示数据自动下发；管理员账号：见 backend/cloudbase/sql/004_seed_admin.sql
    leaderUser: 'leader',
    adminUser: 'admin',

    // ---- 主色 ----
    // primary 用于白天主题，primaryNight 用于黑夜主题（夜间要用更亮的同色相，
    // 否则深色底上会糊成一团）。不填则沿用样式表里的默认青绿。
    theme: {
      primary: '#0f766e',
      primaryNight: '#5eead4'
    }
  };

  global.BRAND = BRAND;

  // ---------- 下面是应用逻辑，换学校时不需要改 ----------

  function hexToRgb(hex) {
    var h = String(hex || '').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length !== 6) return null;
    var n = parseInt(h, 16);
    if (isNaN(n)) return null;
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  // 把主色写进样式表变量：软底色（--primary-soft / --primary-wash）由主色派生，
  // 这样改主色只填一个十六进制值，不用手动算四个带透明度的变体。
  function applyTheme() {
    var t = BRAND.theme || {};
    var day = hexToRgb(t.primary);
    var night = hexToRgb(t.primaryNight);
    if (!day && !night) return;

    var css = '';
    if (day) {
      css += ':root{' +
        '--primary:' + t.primary + ';' +
        '--primary-soft:rgba(' + day.r + ',' + day.g + ',' + day.b + ',0.08);' +
        '--primary-wash:rgba(' + day.r + ',' + day.g + ',' + day.b + ',0.05);' +
        '}';
    }
    if (night) {
      css += '[data-theme="dark"]{' +
        '--primary:' + t.primaryNight + ';' +
        '--primary-soft:rgba(' + night.r + ',' + night.g + ',' + night.b + ',0.12);' +
        '--primary-wash:rgba(' + night.r + ',' + night.g + ',' + night.b + ',0.07);' +
        '}';
    }

    var el = document.createElement('style');
    el.id = 'brand-theme';
    el.textContent = css;
    document.head.appendChild(el);
  }

  function setMeta(name, content) {
    var el = document.querySelector('meta[name="' + name + '"]');
    if (el) el.setAttribute('content', content);
  }

  // 文档级品牌（标题、描述、主屏图标名）在 head 里就能设，不用等 DOM
  function applyDoc() {
    document.title = BRAND.product + ' · ' + BRAND.team + '队务管理';
    setMeta('description', BRAND.team + '队务管理：赛事、赛历、章程解析、约模辩、队伍与资料');
    setMeta('apple-mobile-web-app-title', BRAND.product);
  }

  // 页面内的品牌元素（顶栏名称）在 DOM 就绪后再设。
  // 顶栏队名还会被 app.js 用 Store.getTeam().name 覆盖成同一个值，
  // 这里先设是为了避免首帧闪一下占位文案。
  function applyDom() {
    var nameEl = document.querySelector('.brand-name');
    if (nameEl) nameEl.textContent = BRAND.product;
    var teamEl = document.getElementById('brand-team');
    if (teamEl) teamEl.textContent = BRAND.team;
    applyEmblem();
  }

  // 只有填了 emblem 才替换：默认保留内置几何标记，零版权风险、也不多发一次请求
  function applyEmblem() {
    if (!BRAND.emblem) return;
    var hosts = document.querySelectorAll('.brand-emblem, .login-emblem');
    for (var i = 0; i < hosts.length; i++) {
      var img = document.createElement('img');
      img.className = 'brand-emblem-img';
      img.src = BRAND.emblem;
      img.alt = BRAND.emblemAlt;
      hosts[i].innerHTML = '';
      hosts[i].appendChild(img);
    }
  }

  applyDoc();
  applyTheme();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applyDom);
  } else {
    applyDom();
  }
})(window);
