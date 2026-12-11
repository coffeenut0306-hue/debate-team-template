// ============================================================
// 数据层 · 本地状态与持久化（与后端无关：这里只认 localStorage，云端数据由 adapters 同步进来）
// 内置模拟数据 + localStorage 持久化 + 增删改查
// 账号体系：领队预置账号 / 辩手自行注册（账号=真实姓名，密码=学号）
// 纯前端，无后端
// ============================================================
(function (global) {
  'use strict';

  // v5：赛制改为「一场赛事一份」（章程解析按赛事归档，多份章程不再互相覆盖）
  //     赛事增加资料库（Word / 飞书链接）
  //     模辩改为「日期 + 多个时间段」，并可上传视频链接与文档
  //     队员去掉辩位，改为学历 + 年级标签
  // v5.1（结构向后兼容，不换键）：时段支持「负向」表达
  //     slot.mode === 'except' → 这一天「除了 except 里的时段，其余都能来」
  //     缺省 mode === 'free' → ranges 就是能来的时段
  var KEY = 'sifang.db.v5';
  var SESSION_KEY = 'sf-session.v5';

  // 一天的可用时间窗：负向表达（「除了晚上都有空」）要落成具体区间，得有个边界
  var DAY_FROM = '08:00';
  var DAY_TO = '22:30';

  // 队伍信息来自 brand.js。这里保留兜底值：万一 brand.js 没加载成功，
  // 界面会显示「示例大学」而不是一片 undefined —— 出错时也要能看懂。
  var B = global.BRAND || {};
  var TEAM = {
    school: B.school || '示例大学',
    name: B.team || '示例队伍',
    short: B.teamShort || '示例队'
  };

  var LEADER_NAME = '周牧之';
  // 演示数据里的校名/地名/文档域名也走 brand.js，避免开源仓库里残留某个学校的信息
  var BR_SCHOOL = B.school || '示例大学';
  var BR_SHORT = B.schoolShort || '示例大';
  var BR_FEISHU = B.feishuDomain || 'example.feishu.cn';
  var BR_CAMPUS = B.campus || '示例大学校区';
  var BR_LEAGUE = B.leagueName || '示例高校辩论联赛';
  var BR_INVITE = B.inviteName || '示例区域高校辩论邀请赛';


  // ---- 小工具 ----
  function pad(n) { return String(n).padStart(2, '0'); }
  function stamp() {
    var d = new Date();
    return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function uid(prefix) {
    return (prefix || 'id') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
  }
  function clone(obj) { return JSON.parse(JSON.stringify(obj)); }

  // ---- 内置赛制环节（14 环节，基于真实赛制表）----
  function seedSegments() {
    return [
      { no: 1, seg: '正方一辩立论',       side: '正', pos: '一辩', dur: '3 分钟',  type: '立论' },
      { no: 2, seg: '反方四辩质询',       side: '反', pos: '四辩', dur: '1分30秒', type: '质询' },
      { no: 3, seg: '反方一辩立论',       side: '反', pos: '一辩', dur: '3 分钟',  type: '立论' },
      { no: 4, seg: '正方四辩质询',       side: '正', pos: '四辩', dur: '1分30秒', type: '质询' },
      { no: 5, seg: '正方二辩驳论',       side: '正', pos: '二辩', dur: '2 分钟',  type: '驳论' },
      { no: 6, seg: '反方二辩驳论',       side: '反', pos: '二辩', dur: '2 分钟',  type: '驳论' },
      { no: 7, seg: '正方三辩攻辩',       side: '正', pos: '三辩', dur: '2 分钟',  type: '攻辩' },
      { no: 8, seg: '反方三辩攻辩',       side: '反', pos: '三辩', dur: '2 分钟',  type: '攻辩' },
      { no: 9, seg: '自由人对话（对辩）', side: '双', pos: '二辩', dur: '各2分钟', type: '对辩' },
      { no: 10, seg: '正方三辩小结',      side: '正', pos: '三辩', dur: '2 分钟',  type: '小结' },
      { no: 11, seg: '反方三辩小结',      side: '反', pos: '三辩', dur: '2 分钟',  type: '小结' },
      { no: 12, seg: '自由辩论',          side: '双', pos: '全员', dur: '各4分钟', type: '自由辩论' },
      { no: 13, seg: '反方四辩总结陈词',  side: '反', pos: '四辩', dur: '4 分钟',  type: '总结' },
      { no: 14, seg: '正方四辩总结陈词',  side: '正', pos: '四辩', dur: '4 分钟',  type: '总结' }
    ];
  }

  // 每场赛事一份赛制：earlyData 只写「这一场」的赛程与规则，绝不互相污染
  function seedFormat(eventId, eventName, scoring) {
    return {
      id: 'fmt-' + eventId,
      eventId: eventId,
      name: (eventName || '赛事') + ' · 章程赛制',
      source: '内置样例',
      scoringRule: scoring || '未检出（需向主办方确认）',
      parsedAt: '',
      segments: seedSegments()
    };
  }

  // 学籍只留年级 + 学历（领队筛选要用，辩位已从队伍管理移除）
  function seedMembers() {
    return [
      {
        id: 'm1', name: '陈思远', role: '辩手', grade: '26级本科生',
        phone: '13801002001', note: '新人，赛制理解成本高',
        resumeHtml: '', resumeAt: '', joinedAt: '09-12'
      },
      {
        id: 'm2', name: '周牧之', role: '领队', grade: '24级硕士研究生',
        phone: '13801002002', note: '兼任领队，多比赛并行',
        resumeHtml: '<h3>参赛经历</h3><ul><li>2025 ' + BR_LEAGUE + ' 八强 · 四辩</li><li>2024 ' + BR_SCHOOL + '校辩论赛 冠军 · 最佳辩手</li></ul>' +
          '<h3>擅长环节</h3><p>总结陈词、价值升华，兼修一辩立论框架。</p>' +
          '<h3>带队经历</h3><p>连续两年带队备赛，习惯先把赛制拆成表格再分工。</p>',
        resumeAt: '11-20 19:30', joinedAt: '09-01'
      },
      {
        id: 'm3', name: '王凯', role: '辩手', grade: '25级本科生',
        phone: '13801002003', note: '',
        resumeHtml: '<h3>参赛经历</h3><ul><li>2025 ' + BR_SHORT + '新生辩论赛 四强</li></ul>' +
          '<h3>擅长环节</h3><p>驳论、对辩节奏控制。</p>',
        resumeAt: '11-18 10:05', joinedAt: '09-12'
      },
      {
        id: 'm4', name: '李北', role: '辩手', grade: '24级本科生',
        phone: '13801002004', note: '',
        resumeHtml: '<h3>参赛经历</h3><ul><li>2025 院际联赛 亚军</li></ul>' +
          '<h3>擅长环节</h3><p>攻辩设陷、小结收束。</p>',
        resumeAt: '11-22 16:40', joinedAt: '09-12'
      },
      {
        id: 'm5', name: '沈亦航', role: '辩手', grade: '23级本科生',
        phone: '13801002005', note: '老队员，赛前带训',
        resumeHtml: '<h3>参赛经历</h3><ul><li>2024 华语辩论世界杯 北京赛区 八强</li></ul>',
        resumeAt: '11-10 09:20', joinedAt: '09-01'
      },
      {
        id: 'm6', name: '许知微', role: '辩手', grade: '25级硕士研究生',
        phone: '13801002006', note: '一辩稿写得快',
        resumeHtml: '<h3>参赛经历</h3><ul><li>2023 全国大学生辩论赛 最佳辩手</li></ul>',
        resumeAt: '11-25 14:10', joinedAt: '09-01'
      },
      {
        id: 'm7', name: '顾清言', role: '辩手', grade: '24级博士研究生',
        phone: '13801002007', note: '资料检索、政策类辩题',
        resumeHtml: '',
        resumeAt: '', joinedAt: '09-01'
      }
    ];
  }

  // 模辩：日期 + 多时间段；已约的可以挂资料（视频链接 / 文档）
  function seedMatches() {
    return [
      {
        id: 'mt1',
        eventId: 'ev1',
        opponent: '中国人民大学辩论队',
        hold: '正方',
        topic: '网络实名制有利于/不利于言论自由',
        slots: [{ date: '2026-12-04', ranges: [{ from: '18:00', to: '21:00' }] }],
        time: '12-04 18:00–21:00',
        intent: '已初步确认',
        status: '待报时间',
        conflict: false,
        participants: ['m1', 'm2', 'm3'],
        availSlots: { m1: [{ date: '2026-12-04', ranges: [{ from: '18:00', to: '21:00' }] }] },
        matls: [],
        syncNote: ''
      },
      {
        id: 'mt2',
        eventId: 'ev1',
        opponent: '中国人民大学辩论队',
        hold: '反方',
        topic: '网络实名制有利于/不利于言论自由',
        slots: [{ date: '2026-12-05', ranges: [{ from: '15:00', to: '17:00' }] }],
        time: '12-05 15:00–17:00',
        intent: '已初步确认',
        status: '已确认',
        conflict: false,
        participants: ['m1', 'm2', 'm3'],
        availSlots: {
          m1: [{ date: '2026-12-05', ranges: [{ from: '15:00', to: '17:00' }] }],
          m2: [{ date: '2026-12-05', ranges: [{ from: '15:00', to: '17:00' }] }],
          m3: [{ date: '2026-12-05', ranges: [{ from: '15:00', to: '17:00' }] }]
        },
        matls: [
          {
            id: 'ml1', kind: 'link', title: '一辩稿 · 飞书文档',
            url: 'https://' + BR_FEISHU + '/docx/doccnDEMOMODA01',
            fileName: '', size: 0, at: '11-29 21:40', byId: 'm2', byName: '周牧之'
          }
        ],
        syncNote: '已同步给全队：反方 · 12-05 15:00–17:00 · 对手 中国人民大学辩论队'
      }
    ];
  }

  // 赛程节点（stage）：一场正赛的一轮，日期到了由领队登记「晋级 / 淘汰」
  function stage(id, name, date, time, opponent, venue) {
    return { id: id, name: name, date: date, time: time, opponent: opponent, venue: venue || '', outcome: 'pending' };
  }

  function seedEvents() {
    return [
      {
        id: 'ev1',
        name: '2026 ' + BR_LEAGUE,
        kind: 'league',
        formatId: 'fmt-ev1',
        status: '招募中',
        recruitOpen: true,
        teamSize: 4,
        schedule: [
          stage('s1', '小组赛',    '2026-11-28', '14:00', '中国人民大学辩论队', BR_CAMPUS),
          stage('s2', '复赛第 1 轮', '2026-12-06', '10:00', '待抽签', ''),
          stage('s3', '复赛第 2 轮', '2026-12-13', '14:00', '待抽签', ''),
          stage('s4', '半决赛',    '2026-12-20', '14:00', '待抽签', ''),
          stage('s5', '决赛',      '2027-01-03', '19:00', '待抽签', '')
        ],
        assembled: ['m2', 'm3', 'm1'],
        applications: [
          { memberId: 'm4', at: '11-29 21:05', status: 'pending', note: '' }
        ],
        meeting: { no: '823-116-905', pwd: '2611', note: '腾讯会议 · 提前 10 分钟入会试音', at: '11-29 20:30' },
        judges: [
          { id: 'j1', name: '陈立群', org: '北京师范大学辩论队教练', note: '主评' },
          { id: 'j2', name: '徐澜', org: '北京广播电视台主持人', note: '' },
          { id: 'j3', name: '待定', org: '主办方指派', note: '赛前一周公布' }
        ],
        // 章程解析归档：一场赛事一条记录，点开就是这场自己的赛程与规则
        parseLog: [
          {
            id: 'pl1', at: '11-20 21:12', fileName: '2026' + BR_LEAGUE + '章程.pdf',
            via: 'pdf', nodes: 5, scoring: true,
            scoringRule: '比赛采用 3 票制，每位评委 3 票，可全投一方；得票多者胜',
            note: ''
          }
        ],
        // 赛事资料库：领队与参赛辩手都可以归档
        docs: [
          {
            id: 'dc1', kind: 'link', title: '联赛章程（飞书文档）',
            url: 'https://' + BR_FEISHU + '/docx/doccnDEMOCHARTER',
            fileName: '', size: 0, at: '11-20 21:15', byId: 'm2', byName: '周牧之'
          }
        ],
        note: ''
      },
      {
        id: 'ev2',
        name: '2026 ' + BR_INVITE,
        kind: 'league',
        formatId: 'fmt-ev2',
        status: '备赛中',
        recruitOpen: false,
        teamSize: 4,
        schedule: [
          stage('s1', '小组赛',    '2026-12-12', '09:30', '天津大学辩论队', '线上'),
          stage('s2', '复赛第 1 轮', '2026-12-19', '14:00', '待抽签', ''),
          stage('s3', '半决赛',    '2027-01-09', '10:00', '待抽签', '')
        ],
        assembled: ['m2', 'm1', 'm3', 'm4'],
        applications: [],
        meeting: { no: '', pwd: '', note: '', at: '' },
        judges: [],
        parseLog: [],
        docs: [],
        note: ''
      }
    ];
  }

  function seedNotifications() {
    return [
      {
        id: 'nt-seed-1', to: 'm1', type: 'assemble', eventId: 'ev1', read: false, at: '11-29 20:12',
        text: '周牧之 把你编入了「2026 ' + BR_LEAGUE + '」的集结队伍'
      },
      {
        id: 'nt-seed-2', to: 'm3', type: 'assemble', eventId: 'ev1', read: true, at: '11-29 20:12',
        text: '周牧之 把你编入了「2026 ' + BR_LEAGUE + '」的集结队伍'
      },
      {
        id: 'nt-seed-3', to: 'leader', type: 'apply', eventId: 'ev1', read: false, at: '11-29 21:05',
        text: '李北 报名参加「2026 ' + BR_LEAGUE + '」，等待审核'
      }
    ];
  }

  // ---- 初始状态 ----
  function defaults() {
    var events = seedEvents();
    return {
      team: { school: TEAM.school, name: TEAM.name, short: TEAM.short },
      accounts: [],
      events: events,
      // 一场赛事一份赛制，绝不共用
      // ev1 已解析过（归档里记了评分规则），ev2 还没解析 → 详情里演示「请向主办方再次确认」
      formats: events.map(function (e) {
        return seedFormat(e.id, e.name,
          e.id === 'ev1' ? '比赛采用三票制，每位评委 3 票，可全投一方；得票多者获胜' : '');
      }),
      members: seedMembers(),
      matches: seedMatches(),
      notifications: seedNotifications(),
      // 空闲时段：一人一条，按 memberId 唯一
      freetimes: [],
      currentEventId: 'ev1'
    };
  }

  // ---- 数据整形：补齐新字段，避免旧 localStorage 让新功能报错 ----
  function migrate(data) {
    data = Object.assign(defaults(), data || {});

    if (!data.team) data.team = { school: TEAM.school, name: TEAM.name, short: TEAM.short };
    if (!Array.isArray(data.accounts)) data.accounts = [];
    if (!Array.isArray(data.formats)) data.formats = [];
    if (!Array.isArray(data.matches)) data.matches = [];
    if (!Array.isArray(data.notifications)) data.notifications = seedNotifications();
    if (!Array.isArray(data.freetimes)) data.freetimes = [];

    // 队员：旧写法「大一 · 理工科」只留年级；「研究生」补成「硕士研究生」
    data.members = (data.members || []).map(function (m) {
      m.resumeHtml = m.resumeHtml || '';
      m.resumeAt = m.resumeAt || '';
      m.phone = m.phone || '';
      m.joinedAt = m.joinedAt || '';
      m.grade = String(m.grade || '').split('·')[0].split('・')[0].trim();
      if (/^\d{2}级研究生$/.test(m.grade)) m.grade = m.grade.replace('研究生', '硕士研究生');
      // 辩位已从队伍管理移除，字段不再使用
      delete m.position;
      return m;
    });

    // 赛事补字段
    data.events = (data.events || []).map(function (e, i) {
      if (!Array.isArray(e.assembled)) e.assembled = i === 0 ? ['m2', 'm3', 'm1'] : [];
      if (!Array.isArray(e.applications)) e.applications = [];
      if (e.kind !== 'league') e.kind = 'league';
      if (typeof e.recruitOpen !== 'boolean') e.recruitOpen = e.status === '招募中';
      if (!e.teamSize || e.teamSize < 1) e.teamSize = 4;

      if (!Array.isArray(e.schedule)) {
        e.schedule = [stage('s1', e.stage || '初赛', e.startDate || '', '', e.opponent || '待定', '')];
      }
      e.schedule = e.schedule.map(function (s, k) {
        if (!s.id) s.id = 's' + (k + 1);
        if (['pending', 'advanced', 'eliminated'].indexOf(s.outcome) < 0) s.outcome = 'pending';
        s.date = s.date || '';
        s.time = s.time || '';
        s.opponent = s.opponent || '待定';
        s.venue = s.venue || '';
        s.name = s.name || ('第 ' + (k + 1) + ' 轮');
        return s;
      });

      if (['招募中', '备赛中', '已结束'].indexOf(e.status) < 0) {
        e.status = e.schedule.some(function (s) { return s.outcome === 'eliminated'; }) ? '已结束' : '备赛中';
      }

      e.meeting = Object.assign({ no: '', pwd: '', note: '', at: '' }, e.meeting || {});
      if (!Array.isArray(e.judges)) e.judges = [];
      e.judges = e.judges.map(function (j, k) {
        if (!j.id) j.id = 'j-' + (k + 1);
        j.name = j.name || '待定';
        j.org = j.org || '';
        j.note = j.note || '';
        return j;
      });

      if (!Array.isArray(e.parseLog)) e.parseLog = [];
      if (!Array.isArray(e.docs)) e.docs = [];

      // 关键：每个赛事必须指向自己的那份赛制，绝不能多人共用
      var own = data.formats.filter(function (f) { return f.eventId === e.id; })[0];
      if (!own) {
        var tpl = seedFormat(e.id, e.name);
        var shared = data.formats.filter(function (f) { return f.id === e.formatId; })[0];
        if (shared && shared.segments && shared.segments.length) {
          tpl.segments = clone(shared.segments);
          tpl.scoringRule = shared.scoringRule || tpl.scoringRule;
        }
        data.formats.push(tpl);
        own = tpl;
      }
      e.formatId = own.id;
      return e;
    });

    // 模辩：旧字段尽量折成新结构
    data.matches = (data.matches || []).map(function (m) {
      if (!Array.isArray(m.participants) || !m.participants.length) {
        var ev = (data.events || []).filter(function (x) { return x.id === m.eventId; })[0];
        m.participants = (ev && ev.assembled ? ev.assembled : []).slice();
      }
      if (!Array.isArray(m.slots)) m.slots = [];
      if (!Array.isArray(m.matls)) m.matls = [];
      if (!m.availSlots || typeof m.availSlots !== 'object') m.availSlots = {};
      if (!m.intent) m.intent = '已初步确认';
      if (m.status === '协商中' || !m.status) m.status = '待报时间';
      if (['待报时间', '待确认', '已确认', '已完成'].indexOf(m.status) < 0) m.status = '待报时间';
      m.time = m.time || '';
      // 旧版是按人存文字（availBy / avail），折成一句备注，不参与结构化统计
      if (m.availBy && typeof m.availBy === 'object' && !Object.keys(m.availSlots).length) {
        var conv = {};
        Object.keys(m.availBy).forEach(function (id) {
          if (!Array.isArray(m.availBy[id]) || !m.availBy[id].length) return;
          conv[id] = [{ date: '', ranges: [], text: m.availBy[id].join('、') }];
        });
        m.availSlots = conv;
      }
      if (!Object.keys(m.availSlots).length && Array.isArray(m.avail) && m.avail.length) {
        var who = (m.participants || [])[0] || 'm1';
        m.availSlots = {};
        m.availSlots[who] = [{ date: '', ranges: [], text: m.avail.join('、') }];
      }
      delete m.availBy;
      delete m.avail;

      // 时段统一整形（新增 mode / except，旧数据默认 free）
      m.slots = (m.slots || []).map(normalizeSlot).filter(function (s) { return s && s.date; });
      Object.keys(m.availSlots).forEach(function (id) {
        var arr = m.availSlots[id];
        m.availSlots[id] = (Array.isArray(arr) ? arr : []).map(normalizeSlot).filter(Boolean);
      });
      return m;
    });

    return data;
  }

  // ---- 快照识别：兼容带外壳的新格式，和早期 export() 直接吐出的裸 state ----
  function payloadOf(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    if (obj.app === 'sifang-debate' && obj.data && typeof obj.data === 'object') {
      return { data: obj.data, meta: obj };
    }
    var looksLikeState = ['accounts', 'events', 'members'].some(function (k) {
      return Array.isArray(obj[k]);
    });
    if (looksLikeState) return { data: obj, meta: { exportedAt: '' } };
    return null;
  }


  // ---------- 脱敏备份的合并导入 ----------
  // 顶栏「导出备份」导出的文件里，账号只剩姓名/角色/绑定关系，没有盐和哈希。
  // 整份替换的后果是「人人有账号、人人没口令」：名单显示已开通，登录全报密码错误。
  // 所以这类文件一律走合并：本机已有的账号保留原口令，本机没有的建号但标记待设口令。
  function isRedactedPayload(meta, data) {
    if (meta && meta.redacted) return true;
    var list = (data && data.accounts) || [];
    if (!list.length) return false;
    return list.every(function (a) { return a && !a.hash && !a.salt; });
  }

  function mergeRedactedAccounts(incoming, local) {
    var byName = {};
    (local || []).forEach(function (a) {
      if (a && a.username) byName[String(a.username).toLowerCase()] = a;
    });
    var added = 0, kept = 0, seen = {};
    var out = (incoming || []).map(function (inc) {
      var key = String(inc.username || '').toLowerCase();
      seen[key] = true;
      var mine = byName[key];
      if (mine) {
        var hasPw = !!(mine.hash && mine.salt);
        if (hasPw) kept++;
        return {
          id: mine.id,
          username: mine.username,
          role: inc.role || mine.role,
          memberId: inc.memberId || mine.memberId || null,
          name: inc.name || mine.name,
          salt: mine.salt || '',
          hash: mine.hash || '',
          needsPw: !hasPw,
          pwSetByUser: !!mine.pwSetByUser,
          seedVer: mine.seedVer,
          provider: mine.provider || 'local',
          createdAt: mine.createdAt || stamp()
        };
      }
      added++;
      return {
        id: uid('acc'),
        username: inc.username,
        role: inc.role || 'debater',
        memberId: inc.memberId || null,
        name: inc.name || inc.username,
        salt: '',
        hash: '',
        needsPw: true,
        provider: 'local',
        createdAt: stamp()
      };
    });
    // 本机有、备份里没有的账号（典型是管理员）不能因为导入而消失
    (local || []).forEach(function (a) {
      if (!a || !a.username) return;
      if (seen[String(a.username).toLowerCase()]) return;
      out.push(a);
    });
    return { accounts: out, added: added, kept: kept };
  }

  function countsOf(s) {
    s = s || {};
    return {
      accounts: (s.accounts || []).length,
      members: (s.members || []).length,
      events: (s.events || []).length,
      matches: (s.matches || []).length,
      notifications: (s.notifications || []).length,
      freetimes: (s.freetimes || []).length
    };
  }

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) return migrate(JSON.parse(raw));
    } catch (e) { /* ignore */ }
    return defaults();
  }

  var state = load();

  // ---- 变更侦测 ----
  // 赛事/赛制/模辩/通知的写入口非常分散（阶段、招募、会议、评委、资料、报名……），
  // 逐个去调云同步必然漏。这里统一在 save() 时与上一次快照对比，
  // 谁变了就报给云同步层，写入口一个都不用改。
  var KIND_LIST = [
    ['events', 'events'],
    ['format', 'formats'],
    ['match', 'matches'],
    ['notification', 'notifications']
  ];
  var snaps = {};
  var cloudSilent = 0;   // >0 表示这次写入来自云端回灌，不能再推回去，否则会打回声

  function snapshotOf(list) {
    var m = {};
    (list || []).forEach(function (x) {
      try { m[x.id] = JSON.stringify(x); } catch (e) { m[x.id] = ''; }
    });
    return m;
  }
  function rebuildSnaps() {
    KIND_LIST.forEach(function (p) { snaps[p[0]] = snapshotOf(state[p[1]]); });
  }
  function diffOne(key, list) {
    var prev = snaps[key] || {};
    var next = snapshotOf(list);
    var changed = [], removed = [];
    Object.keys(next).forEach(function (id) {
      if (prev[id] !== next[id]) changed.push(id);
    });
    Object.keys(prev).forEach(function (id) {
      if (!Object.prototype.hasOwnProperty.call(next, id)) removed.push(id);
    });
    snaps[key] = next;
    return { changed: changed, removed: removed };
  }
  function diffAll() {
    var out = { events: diffOne('events', state.events), items: [] };
    KIND_LIST.slice(1).forEach(function (p) {
      var d = diffOne(p[0], state[p[1]]);
      d.changed.forEach(function (id) { out.items.push({ kind: p[0], id: id, op: 'save' }); });
      d.removed.forEach(function (id) { out.items.push({ kind: p[0], id: id, op: 'remove' }); });
    });
    return out;
  }
  rebuildSnaps();

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
    if (cloudSilent) {
      // 云端回灌：只更新快照，不外报
      rebuildSnaps();
      return;
    }
    var d = diffAll();
    if ((d.events.changed.length || d.events.removed.length || d.items.length) &&
        global.CloudSync && global.CloudSync.onLocalChange) {
      try { global.CloudSync.onLocalChange(d); } catch (e) { /* ignore */ }
    }
  }

  // ---- 会话（身份）----
  function readSession() {
    try {
      var s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
      if (s && (s.role === 'leader' || s.role === 'debater')) return s;
    } catch (e) { /* ignore */ }
    return null;
  }

  var session = readSession();

  // 自愈：会话里的人被删了就挂回领队 / 退出，别让下游拿到 null 崩掉
  function memberExists(id) {
    return (state.members || []).some(function (m) { return m.id === id; });
  }
  if (session && session.memberId && !memberExists(session.memberId)) {
    if (session.role === 'leader') {
      var lead = (state.members || []).find(function (m) { return m.role === '领队'; }) ||
        (state.members || [])[0] || null;
      session = { role: 'leader', memberId: lead ? lead.id : null };
      try { localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch (e) { /* ignore */ }
    } else {
      session = null;
      try { localStorage.removeItem(SESSION_KEY); } catch (e) { /* ignore */ }
    }
  }

  // ---- 时间的公共小函数（模辩时段用）----
  function minutes(hhmm) {
    var m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})$/);
    return m ? (+m[1]) * 60 + (+m[2]) : null;
  }
  function hhmm(mins) {
    var v = Math.max(0, Math.min(24 * 60, Math.round(mins)));
    return pad(Math.floor(v / 60)) + ':' + pad(v % 60);
  }
  // 区间集合：合并重叠、去掉空段，内部一律用 { a, b } 分钟数表示
  function mergeRanges(list) {
    var arr = (list || []).map(function (r) {
      return { a: minutes(r.from), b: minutes(r.to) };
    }).filter(function (r) { return r.a != null && r.b != null && r.a < r.b; })
      .sort(function (x, y) { return x.a - y.a; });
    var out = [];
    arr.forEach(function (r) {
      var last = out[out.length - 1];
      if (last && r.a <= last.b) { if (r.b > last.b) last.b = r.b; }
      else out.push({ a: r.a, b: r.b });
    });
    return out;
  }
  function toRangeList(list) {
    return mergeRanges(list).map(function (r) { return { from: hhmm(r.a), to: hhmm(r.b) }; });
  }
  function subtractRanges(base, cut) {
    var out = base.map(function (r) { return { a: r.a, b: r.b }; });
    (cut || []).forEach(function (c) {
      var next = [];
      out.forEach(function (r) {
        if (c.b <= r.a || c.a >= r.b) { next.push(r); return; }
        if (c.a > r.a) next.push({ a: r.a, b: c.a });
        if (c.b < r.b) next.push({ a: c.b, b: r.b });
      });
      out = next;
    });
    return out.filter(function (r) { return r.b > r.a; });
  }
  function intersectRanges(a, b) {
    var out = [];
    (a || []).forEach(function (x) {
      (b || []).forEach(function (y) {
        var from = Math.max(x.a, y.a), to = Math.min(x.b, y.b);
        if (to > from) out.push({ a: from, b: to });
      });
    });
    return out.sort(function (p, q) { return p.a - q.a; });
  }

  // 一天的空闲：free → ranges；except → 全天窗减去没空的时段
  function normalizeSlot(s) {
    if (!s || typeof s !== 'object' || !s.date) {
      // 老数据里可能有「只有一句文字、没有日期」的记录，保留文字免得丢信息
      if (s && s.text) return { date: '', mode: 'free', ranges: [], except: [], text: String(s.text) };
      return null;
    }
    var slot = {
      date: String(s.date),
      mode: s.mode === 'except' ? 'except' : 'free',
      ranges: toRangeList(s.ranges || []),
      except: toRangeList(s.except || [])
    };
    if (s.text) slot.text = String(s.text);
    return slot;
  }

  function openRangesOf(slot) {
    if (!slot) return [];
    if (slot.mode === 'except') {
      var base = [{ a: minutes(DAY_FROM), b: minutes(DAY_TO) }];
      return subtractRanges(base, mergeRanges(slot.except || []))
        .map(function (r) { return { from: hhmm(r.a), to: hhmm(r.b) }; });
    }
    return toRangeList(slot.ranges || []);
  }

  // 把时段（可能含负向表达）折成「某天几点到几点确实有空」
  function concreteSlots(slots) {
    return (slots || []).map(normalizeSlot).filter(Boolean).filter(function (s) {
      return !!s.date;
    }).map(function (s) {
      return { date: s.date, ranges: openRangesOf(s) };
    });
  }

  // 两段时间表是否有重叠（同一天 + 区间相交）
  function slotsOverlap(slotsA, slotsB) {
    var A = concreteSlots(slotsA), B = concreteSlots(slotsB);
    var hit = false;
    A.forEach(function (sa) {
      if (hit) return;
      B.forEach(function (sb) {
        if (hit || sb.date !== sa.date) return;
        if (mergeRanges(sa.ranges).some(function (ra) {
          return mergeRanges(sb.ranges).some(function (rb) { return ra.a < rb.b && rb.a < ra.b; });
        })) hit = true;
      });
    });
    return hit;
  }

  // ---- 增删改查 API ----
  var Store = {
    // 云端回灌期间静音变更侦测，避免「拉下来 → 又推回去」的回声
    setCloudSilent: function (on) { cloudSilent = on ? 1 : 0; },
    getState: function () { return state; },

    // ---------- 队伍信息 ----------
    getTeam: function () {
      return state.team || { school: TEAM.school, name: TEAM.name, short: TEAM.short };
    },
    updateTeam: function (patch) {
      state.team = Object.assign(Store.getTeam(), patch);
      save();
      return state.team;
    },

    // ---------- 账号 ----------
    getAccounts: function () { return state.accounts || (state.accounts = []); },
    findAccount: function (username) {
      var u = String(username == null ? '' : username).trim();
      if (!u) return null;
      return Store.getAccounts().find(function (a) { return a.username === u; }) || null;
    },
    findAccountByMember: function (memberId) {
      return Store.getAccounts().find(function (a) { return a.memberId === memberId; }) || null;
    },
    addAccount: function (a) {
      a.id = a.id || uid('acc');
      a.provider = a.provider || 'local';
      a.createdAt = a.createdAt || stamp();
      Store.getAccounts().push(a);
      save();
      return a;
    },
    removeAccountByMember: function (memberId) {
      state.accounts = Store.getAccounts().filter(function (a) { return a.memberId !== memberId; });
      save();
    },
    updateAccount: function (id, patch) {
      var a = Store.getAccounts().find(function (x) { return x.id === id; });
      if (a) { Object.assign(a, patch); save(); }
      return a;
    },
    removeAccount: function (id) {
      var acc = Store.getAccounts().find(function (x) { return x.id === id; });
      if (!acc || acc.role === 'admin') return false;
      state.accounts = Store.getAccounts().filter(function (x) { return x.id !== id; });
      save();
      return true;
    },
    // 管理员改角色：账号角色与队员身份一起改（队伍页的「领队」标签跟着走）
    setAccountRole: function (accountId, role) {
      var acc = Store.getAccounts().find(function (x) { return x.id === accountId; });
      if (!acc || acc.role === 'admin') return { ok: false, error: '管理员账号不能改角色' };
      if (role !== 'leader' && role !== 'debater') return { ok: false, error: '未知角色' };

      // 不能把最后一个领队撤掉，否则领队端会没人能进
      if (acc.role === 'leader' && role === 'debater') {
        var leaders = Store.getAccounts().filter(function (a) { return a.role === 'leader'; });
        if (leaders.length <= 1) return { ok: false, error: '至少要保留一个领队账号' };
      }

      acc.role = role;
      var m = Store.getMember(acc.memberId);
      if (m) m.role = role === 'leader' ? '领队' : '辩手';
      save();
      return { ok: true, account: acc, member: m };
    },
    countLeaders: function () {
      return Store.getAccounts().filter(function (a) { return a.role === 'leader'; }).length;
    },

    // ---------- 身份 ----------
    getSession: function () { return session; },
    isLeader: function () { return !!session && session.role === 'leader'; },
    isDebater: function () { return !!session && session.role === 'debater'; },
    me: function () {
      if (!session) return null;
      if (session.memberId) {
        var found = Store.getMember(session.memberId);
        if (found) return found;
      }
      return session.role === 'leader' ? Store.leaderMember() : null;
    },
    setSession: function (role, memberId, extra) {
      if (role && typeof role === 'object') {
        session = role;
      } else {
        session = Object.assign({ role: role, memberId: memberId || null }, extra || {});
      }
      try { localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch (e) { /* ignore */ }
      return session;
    },
    logout: function () {
      session = null;
      try { localStorage.removeItem(SESSION_KEY); } catch (e) { /* ignore */ }
    },
    leaderMember: function () {
      return state.members.find(function (m) { return m.role === '领队'; }) || state.members[0] || null;
    },

    // ---------- 赛事 ----------
    getEvents: function () { return state.events; },
    getEvent: function (id) { return state.events.find(function (e) { return e.id === id; }); },
    getCurrentEvent: function () { return Store.getEvent(state.currentEventId) || state.events[0]; },
    setCurrentEvent: function (id) { state.currentEventId = id; save(); },
    addEvent: function (ev) {
      ev.id = ev.id || uid('ev');
      if (!Array.isArray(ev.assembled)) ev.assembled = [];
      if (!Array.isArray(ev.applications)) ev.applications = [];
      if (!Array.isArray(ev.schedule)) ev.schedule = [];
      if (!Array.isArray(ev.judges)) ev.judges = [];
      if (!Array.isArray(ev.parseLog)) ev.parseLog = [];
      if (!Array.isArray(ev.docs)) ev.docs = [];
      ev.meeting = Object.assign({ no: '', pwd: '', note: '', at: '' }, ev.meeting || {});
      ev.kind = ev.kind || 'league';
      ev.status = ev.status || '招募中';
      if (typeof ev.recruitOpen !== 'boolean') ev.recruitOpen = true;
      if (!ev.teamSize) ev.teamSize = 4;

      // 新赛事自带一份独立赛制
      var fmt = seedFormat(ev.id, ev.name);
      state.formats.push(fmt);
      ev.formatId = fmt.id;

      state.events.push(ev);
      save();
      return ev;
    },
    updateEvent: function (id, patch) { var e = Store.getEvent(id); if (e) { Object.assign(e, patch); save(); } return e; },
    removeEvent: function (id) {
      state.events = state.events.filter(function (e) { return e.id !== id; });
      state.formats = state.formats.filter(function (f) { return f.eventId !== id; });
      state.matches = state.matches.filter(function (m) { return m.eventId !== id; });
      state.notifications = state.notifications.filter(function (n) { return n.eventId !== id; });
      if (state.currentEventId === id) state.currentEventId = state.events[0] ? state.events[0].id : null;
      save();
    },

    // ---------- 赛程节点 ----------
    getSchedule: function (eventId) {
      var e = Store.getEvent(eventId);
      return (e && e.schedule) || [];
    },
    currentStage: function (eventId) {
      var list = Store.getSchedule(eventId);
      for (var i = 0; i < list.length; i++) {
        if (list[i].outcome === 'pending') return list[i];
      }
      return null;
    },
    stageText: function (eventId) {
      var list = Store.getSchedule(eventId);
      var cur = Store.currentStage(eventId);
      if (!cur) return list.length ? list[list.length - 1].name + ' · 已完赛' : '未排赛程';
      return cur.name + ' · 第 ' + (list.indexOf(cur) + 1) + '/' + list.length + ' 轮';
    },
    isEnded: function (eventId) {
      var e = Store.getEvent(eventId);
      if (!e) return true;
      return e.status === '已结束' || (!Store.currentStage(eventId) && (e.schedule || []).length > 0);
    },
    brief: function (eventId) {
      var e = Store.getEvent(eventId);
      if (!e) return null;
      var list = e.schedule || [];
      var cur = Store.currentStage(eventId);
      var idx = cur ? list.indexOf(cur) + 1 : list.length;
      var rec = Store.recruitStats(eventId);
      return {
        ended: e.status === '已结束',
        stageName: cur ? cur.name : (list.length ? list[list.length - 1].name : '未排赛程'),
        stageIndex: idx,
        total: list.length,
        opponent: cur ? cur.opponent : '—',
        date: cur ? cur.date : '',
        time: cur ? cur.time : '',
        dateText: cur ? ((cur.date || '时间待定') + (cur.time ? ' ' + cur.time : '')) : '—',
        recruit: rec,
        status: e.status
      };
    },
    markStage: function (eventId, stageId, outcome) {
      var e = Store.getEvent(eventId);
      if (!e) return false;
      var st = (e.schedule || []).find(function (s) { return s.id === stageId; });
      if (!st || st.outcome !== 'pending') return false;

      st.outcome = outcome;
      var next = Store.currentStage(eventId);
      if (outcome === 'eliminated') {
        e.status = '已结束';
      } else if (!next) {
        e.status = '已结束';
      } else if (e.status === '已结束') {
        e.status = '备赛中';
      }

      var msg = outcome === 'eliminated'
        ? '「' + e.name + '」' + st.name + ' 已登记：淘汰，本届赛事结束'
        : '「' + e.name + '」' + st.name + ' 已登记：晋级' +
          (next ? '，下一轮 ' + next.name + ' ' + (next.date ? next.date.slice(5) + ' ' + (next.time || '') : '时间待定') : '，赛程已全部完成');
      (e.assembled || []).forEach(function (id) {
        Store.addNotification({ to: id, type: 'stage', eventId: e.id, text: msg });
      });
      save();
      return true;
    },
    addStage: function (eventId, st) {
      var e = Store.getEvent(eventId);
      if (!e) return null;
      if (!Array.isArray(e.schedule)) e.schedule = [];
      st.id = st.id || uid('s');
      st.outcome = 'pending';
      e.schedule.push(st);
      save();
      return st;
    },
    updateStage: function (eventId, stageId, patch) {
      var e = Store.getEvent(eventId);
      if (!e) return null;
      var st = (e.schedule || []).find(function (s) { return s.id === stageId; });
      if (st) { Object.assign(st, patch); save(); }
      return st;
    },
    // 改期：直接改日期 / 时间 / 对手 / 场地，并通知集结名单
    rescheduleStage: function (eventId, stageId, patch) {
      var e = Store.getEvent(eventId);
      if (!e) return null;
      var st = (e.schedule || []).find(function (s) { return s.id === stageId; });
      if (!st) return null;
      var before = [st.date, st.time, st.opponent, st.venue].join('|');
      ['date', 'time', 'opponent', 'venue'].forEach(function (k) {
        if (patch[k] != null) st[k] = patch[k];
      });
      var after = [st.date, st.time, st.opponent, st.venue].join('|');
      if (before !== after) {
        var when = st.date ? st.date.slice(5) + (st.time ? ' ' + st.time : '') : '时间待定';
        (e.assembled || []).forEach(function (id) {
          Store.addNotification({
            to: id, type: 'stage', eventId: eventId,
            text: '赛程调整：「' + e.name + '」' + st.name + ' 改为 ' + when +
              (st.opponent && st.opponent !== '待抽签' ? '，对手 ' + st.opponent : '')
          });
        });
      }
      save();
      return st;
    },
    removeStage: function (eventId, stageId) {
      var e = Store.getEvent(eventId);
      if (!e) return;
      e.schedule = (e.schedule || []).filter(function (s) { return s.id !== stageId; });
      save();
    },
    setRecruit: function (eventId, open) {
      var e = Store.getEvent(eventId);
      if (!e) return false;
      e.recruitOpen = !!open;
      if (e.status !== '已结束') e.status = open ? '招募中' : '备赛中';
      save();
      return true;
    },
    recruitStats: function (eventId) {
      var e = Store.getEvent(eventId);
      var have = ((e && e.assembled) || []).length;
      var need = (e && e.teamSize) || 0;
      return { have: have, need: need, full: need > 0 && have >= need, open: !!(e && e.recruitOpen) };
    },

    // ---------- 比赛会议信息 ----------
    getMeeting: function (eventId) {
      var e = Store.getEvent(eventId);
      return Object.assign({ no: '', pwd: '', note: '', at: '' }, (e && e.meeting) || {});
    },
    updateMeeting: function (eventId, patch) {
      var e = Store.getEvent(eventId);
      if (!e) return false;
      var before = Store.getMeeting(eventId).no;
      e.meeting = Object.assign({ no: '', pwd: '', note: '', at: '' }, e.meeting || {}, patch, { at: stamp() });
      save();

      var after = e.meeting.no;
      if (after && after !== before) {
        state.members.forEach(function (m) {
          if (m.role === '领队') return;
          Store.addNotification({
            to: m.id, type: 'meeting', eventId: eventId,
            text: '「' + e.name + '」比赛会议信息已更新：会议号 ' + after +
              (e.meeting.pwd ? '（入会码 ' + e.meeting.pwd + '）' : '')
          });
        });
      }
      return true;
    },

    // ---------- 评委信息 ----------
    getJudges: function (eventId) {
      var e = Store.getEvent(eventId);
      return (e && e.judges) || [];
    },
    addJudge: function (eventId, judge) {
      var e = Store.getEvent(eventId);
      if (!e) return null;
      if (!Array.isArray(e.judges)) e.judges = [];
      var j = {
        id: uid('j'),
        name: judge.name || '待定',
        org: judge.org || '',
        note: judge.note || ''
      };
      e.judges.push(j);
      save();
      return j;
    },
    removeJudge: function (eventId, judgeId) {
      var e = Store.getEvent(eventId);
      if (!e) return;
      e.judges = (e.judges || []).filter(function (j) { return j.id !== judgeId; });
      save();
    },

    // ---------- 学年 / 学历（队伍筛选） ----------
    // 年级写法："26级本科生" / "24级硕士研究生" / "24级博士研究生"
    degreeOf: function (grade) {
      var g = String(grade || '');
      if (g.indexOf('博士') > -1) return '博士';
      if (g.indexOf('硕士') > -1) return '硕士';
      if (g.indexOf('研究生') > -1) return '硕士';     // 旧写法兜底
      if (g.indexOf('本科') > -1) return '本科';
      return '';
    },
    yearOf: function (grade) {
      var m = String(grade || '').match(/(\d{2})\s*级/);
      return m ? parseInt(m[1], 10) : null;
    },
    // f: { degree: '全部|本科|硕士|博士', year: '全部|25|24|23' }
    // 年级筛选只作用于本科生：硕士博士不参与级筛选（始终保留）
    memberMatchesFilter: function (m, f) {
      f = f || {};
      if (f.degree && f.degree !== '全部' && Store.degreeOf(m.grade) !== f.degree) return false;
      if (f.year && f.year !== '全部') {
        if (Store.degreeOf(m.grade) === '本科') {
          var y = Store.yearOf(m.grade);
          if (y == null || y > Number(f.year)) return false;
        }
      }
      return true;
    },
    filterMembers: function (f) {
      return state.members.filter(function (m) { return Store.memberMatchesFilter(m, f); });
    },

    // ---------- 赛制（一赛事一份） ----------
    getFormats: function () { return state.formats; },
    getFormat: function (id) { return state.formats.find(function (f) { return f.id === id; }); },
    // 取某场赛事的赛制；没有就按模板新建一份（保证任何入口都拿到独立副本）
    getEventFormat: function (eventId) {
      var ev = Store.getEvent(eventId);
      if (!ev) return null;
      var f = state.formats.find(function (x) { return x.eventId === eventId; });
      if (f) {
        ev.formatId = f.id;
        return f;
      }
      f = seedFormat(ev.id, ev.name);
      state.formats.push(f);
      ev.formatId = f.id;
      save();
      return f;
    },
    addFormat: function (fmt) { fmt.id = fmt.id || uid('fmt'); state.formats.push(fmt); save(); return fmt; },
    updateFormat: function (id, patch) { var f = Store.getFormat(id); if (f) { Object.assign(f, patch); save(); } return f; },

    // ---------- 章程解析归档 ----------
    getParseLog: function (eventId) {
      var e = Store.getEvent(eventId);
      return (e && e.parseLog) || [];
    },
    addParseLog: function (eventId, entry) {
      var e = Store.getEvent(eventId);
      if (!e) return null;
      if (!Array.isArray(e.parseLog)) e.parseLog = [];
      var rec = Object.assign({ id: uid('pl'), at: stamp() }, entry || {});
      e.parseLog.unshift(rec);
      save();
      return rec;
    },
    removeParseLog: function (eventId, id) {
      var e = Store.getEvent(eventId);
      if (!e) return;
      e.parseLog = (e.parseLog || []).filter(function (x) { return x.id !== id; });
      save();
    },

    // ---------- 赛事资料库（Word / 飞书链接） ----------
    getEventDocs: function (eventId) {
      var e = Store.getEvent(eventId);
      return (e && e.docs) || [];
    },
    // 领队任何时候可归档；辩手要在该赛事参赛名单里
    canEditDocs: function (eventId) {
      if (Store.isLeader()) return true;
      var me = Store.me();
      return !!(me && Store.isAssembled(eventId, me.id));
    },
    addEventDoc: function (eventId, doc) {
      var e = Store.getEvent(eventId);
      if (!e) return null;
      if (!Array.isArray(e.docs)) e.docs = [];
      var me = Store.me();
      var rec = {
        id: uid('dc'),
        kind: doc.kind === 'file' ? 'file' : 'link',
        title: doc.title || '未命名资料',
        url: doc.url || '',
        fileName: doc.fileName || '',
        size: doc.size || 0,
        fid: doc.fid || '',
        at: stamp(),
        byId: me ? me.id : '',
        byName: me ? me.name : ''
      };
      e.docs.unshift(rec);
      save();
      return rec;
    },
    removeEventDoc: function (eventId, docId) {
      var e = Store.getEvent(eventId);
      if (!e) return null;
      var gone = null;
      e.docs = (e.docs || []).filter(function (d) {
        if (d.id === docId) { gone = d; return false; }
        return true;
      });
      save();
      return gone;
    },

    // ---------- 队员的参赛履历 ----------
    eventsOfMember: function (memberId) {
      return state.events.filter(function (e) {
        return (e.assembled || []).indexOf(memberId) > -1;
      });
    },
    sharedEvents: function (aId, bId) {
      return state.events.filter(function (e) {
        var list = e.assembled || [];
        return list.indexOf(aId) > -1 && list.indexOf(bId) > -1;
      });
    },
    sharedEventCount: function (aId, bId) {
      return Store.sharedEvents(aId, bId).length;
    },
    canViewResume: function (viewer, target) {
      if (!viewer || !target) return false;
      if (viewer.id === target.id) return true;
      if (Store.isLeader()) return true;
      return Store.sharedEventCount(viewer.id, target.id) > 0;
    },

    // ---------- 队员 ----------
    getMembers: function () { return state.members; },
    getMember: function (id) { return state.members.find(function (m) { return m.id === id; }); },
    addMember: function (m) {
      m.id = m.id || uid('m');
      if (!m.resumeHtml) m.resumeHtml = '';
      if (!m.phone) m.phone = '';
      delete m.position;
      state.members.push(m); save(); return m;
    },
    updateMember: function (id, patch) {
      var m = Store.getMember(id);
      if (m) { delete patch.position; Object.assign(m, patch); save(); }
      return m;
    },
    removeMember: function (id) {
      state.members = state.members.filter(function (x) { return x.id !== id; });
      state.events.forEach(function (e) {
        e.assembled = (e.assembled || []).filter(function (x) { return x !== id; });
        e.applications = (e.applications || []).filter(function (a) { return a.memberId !== id; });
      });
      Store.removeAccountByMember(id);
      save();
    },

    // ---------- 云端镜像 ----------
    // 云端（PostgreSQL）是账号与名单的唯一真源；这里把云端结果铺进本地，
    // 视图层依旧同步读取，不必整体改造为异步。
    // 只在「云端登录成功」时调用，本地演示模式完全不经过这里。
    applyCloudMirror: function (mirror) {
      mirror = mirror || {};
      var first = !state.cloud;
      var prev = {};
      (state.members || []).forEach(function (m) { prev[m.id] = m; });

      state.members = (mirror.members || []).map(function (m) {
        // 以云端字段为准，同时保留本机已有的额外字段（例如空闲时段）
        return Object.assign({}, prev[m.id] || {}, {
          id: m.id,
          name: m.name,
          role: m.role || '辩手',
          grade: m.grade || '',
          phone: m.phone || '',
          note: m.note || '',
          resumeHtml: m.resumeHtml || '',
          resumeAt: m.resumeAt || '',
          joinedAt: m.joinedAt || ''
        });
      });

      // 非管理员拉回来的是 null：此时不能动本地账号表，否则管理入口会消失
      if (mirror.accounts) {
        state.accounts = mirror.accounts.map(function (a) {
          return {
            id: a.id, username: a.username, role: a.role,
            name: a.name || a.username, memberId: a.memberId || null,
            salt: '', hash: '', provider: 'cloud', createdAt: a.createdAt || ''
          };
        });
      }

      // 赛事 / 赛制 / 模辩 / 通知：云端有值就以云端为准。
      // 注意：这些数据必须真的存在于云端，否则登录后会被「空数组」清掉——
      // 因此 cloud-sync 的 pull() 必须一并拉 events 与 items。
      if (mirror.events) {
        state.events = mirror.events;
        var ids = state.events.map(function (e) { return e.id; });
        if (ids.indexOf(state.currentEventId) < 0) {
          state.currentEventId = ids[0] || null;
        }
      }
      if (mirror.formats) state.formats = mirror.formats;
      if (mirror.matches) state.matches = mirror.matches;
      if (mirror.notifications) state.notifications = mirror.notifications;
      if (mirror.freetimes) state.freetimes = mirror.freetimes;

      state.cloud = {
        syncedAt: stamp(),
        members: state.members.length,
        accounts: (state.accounts || []).length,
        events: (state.events || []).length
      };
      save();
      return state.cloud;
    },

    cloudMeta: function () { return state.cloud || null; },

    // 退出云端账号时把镜像标记清掉，回到本地演示数据的判定
    clearCloudMirror: function () { delete state.cloud; save(); },

    // ---------- 集结队伍 ----------
    getAssembled: function (eventId) {
      var e = Store.getEvent(eventId);
      return (e && e.assembled) || [];
    },
    getAssembledMembers: function (eventId) {
      return Store.getAssembled(eventId).map(function (id) { return Store.getMember(id); })
        .filter(Boolean);
    },
    isAssembled: function (eventId, memberId) {
      return Store.getAssembled(eventId).indexOf(memberId) > -1;
    },

    assembleMember: function (eventId, memberId) {
      var e = Store.getEvent(eventId);
      var m = Store.getMember(memberId);
      if (!e || !m) return false;
      if (Store.isAssembled(eventId, memberId)) return false;

      e.assembled.push(memberId);
      (e.applications || []).forEach(function (a) {
        if (a.memberId === memberId && a.status === 'pending') a.status = 'approved';
      });
      var me = Store.me();
      Store.addNotification({
        to: memberId, type: 'assemble', eventId: eventId,
        text: (me ? me.name : LEADER_NAME) + ' 把你加入了「' + e.name + '」的参赛名单'
      });
      save();
      return true;
    },

    removeFromAssembly: function (eventId, memberId) {
      var e = Store.getEvent(eventId);
      var m = Store.getMember(memberId);
      if (!e || !m) return false;
      e.assembled = e.assembled.filter(function (x) { return x !== memberId; });
      Store.addNotification({
        to: memberId, type: 'remove', eventId: eventId,
        text: '你已被移出「' + e.name + '」的参赛名单'
      });
      save();
      return true;
    },

    applyBlockReason: function (eventId, memberId) {
      var e = Store.getEvent(eventId);
      if (!e) return '赛事不存在';
      if (e.status === '已结束' || Store.isEnded(eventId)) return '赛事已结束';
      if (Store.isAssembled(eventId, memberId)) return '你已在名单里';
      var app = Store.myApplication(eventId, memberId);
      if (app && app.status === 'pending') return '报名已提交，等待领队审核';
      if (app && app.status === 'approved') return '报名已通过';
      if (!e.recruitOpen) return '报名已截止';
      if (Store.recruitStats(eventId).full) return '名额已满';
      return '';
    },
    applyToEvent: function (eventId, memberId) {
      var e = Store.getEvent(eventId);
      var m = Store.getMember(memberId);
      if (!e || !m) return false;
      if (Store.isAssembled(eventId, memberId)) return false;
      if (Store.applyBlockReason(eventId, memberId)) return false;
      var exists = (e.applications || []).some(function (a) {
        return a.memberId === memberId && a.status === 'pending';
      });
      if (exists) return false;

      e.applications = e.applications || [];
      e.applications.push({ memberId: memberId, at: stamp(), status: 'pending', note: '' });
      Store.addNotification({
        to: 'leader', type: 'apply', eventId: eventId,
        text: m.name + ' 报名参加「' + e.name + '」，等待审核'
      });
      save();
      return true;
    },

    getApplications: function (eventId) {
      var e = Store.getEvent(eventId);
      return (e && e.applications) || [];
    },
    getPendingApplications: function (eventId) {
      return Store.getApplications(eventId).filter(function (a) { return a.status === 'pending'; });
    },
    myApplication: function (eventId, memberId) {
      var list = Store.getApplications(eventId).filter(function (a) { return a.memberId === memberId; });
      return list.length ? list[list.length - 1] : null;
    },
    reviewApplication: function (eventId, memberId, approve) {
      var e = Store.getEvent(eventId);
      var m = Store.getMember(memberId);
      if (!e || !m) return false;
      (e.applications || []).forEach(function (a) {
        if (a.memberId === memberId && a.status === 'pending') a.status = approve ? 'approved' : 'rejected';
      });
      if (approve) {
        if (!Store.isAssembled(eventId, memberId)) e.assembled.push(memberId);
        Store.addNotification({
          to: memberId, type: 'approve', eventId: eventId,
          text: '你报名「' + e.name + '」已通过审核，进入参赛名单'
        });
      } else {
        Store.addNotification({
          to: memberId, type: 'reject', eventId: eventId,
          text: '你报名「' + e.name + '」未通过审核'
        });
      }
      save();
      return true;
    },

    // ---------- 通知 ----------
    getNotifications: function (to) {
      var key = to || Store.notifyTarget();
      return state.notifications
        .filter(function (n) { return n.to === key; })
        .slice()
        .reverse();
    },
    notifyTarget: function () {
      if (!session) return null;
      return session.role === 'leader' ? 'leader' : session.memberId;
    },
    unreadCount: function (to) {
      return Store.getNotifications(to).filter(function (n) { return !n.read; }).length;
    },
    addNotification: function (n) {
      state.notifications.push({
        id: uid('nt'),
        to: n.to,
        text: n.text,
        eventId: n.eventId || null,
        type: n.type || 'info',
        read: false,
        at: stamp()
      });
      save();
    },
    markRead: function (id) {
      var n = state.notifications.find(function (x) { return x.id === id; });
      if (n) { n.read = true; save(); }
    },
    markAllRead: function (to) {
      var key = to || Store.notifyTarget();
      state.notifications.forEach(function (n) { if (n.to === key) n.read = true; });
      save();
    },

    // ---------- 模辩 ----------
    getMatches: function (eventId) {
      return state.matches.filter(function (m) { return m.eventId === eventId; });
    },
    getMatch: function (id) {
      return state.matches.filter(function (m) { return m.id === id; })[0] || null;
    },
    addMatch: function (m) { m.id = m.id || uid('mt'); state.matches.push(m); save(); return m; },
    updateMatch: function (id, patch) {
      var m = state.matches.find(function (x) { return x.id === id; });
      if (m) { Object.assign(m, patch); if (patch.slots) m.time = Store.slotText(patch.slots); save(); }
      return m;
    },
    removeMatch: function (id) {
      var gone = state.matches.filter(function (x) { return x.id === id; })[0] || null;
      state.matches = state.matches.filter(function (x) { return x.id !== id; });
      save();
      return gone;
    },

    // 时段文字：「12-04 18:00–21:00」「12-05 除 18:30–22:30 外均可」
    slotText: function (slots) {
      return (slots || []).map(function (raw) {
        var s = normalizeSlot(raw);
        if (!s) return '';
        if (s.text) return s.text;
        if (!s.date) return '';
        if (s.mode === 'except') {
          var ex = (s.except || []).map(function (r) { return r.from + '–' + r.to; }).join('、');
          return s.date.slice(5) + (ex ? ' 除 ' + ex + ' 外均可' : ' 全天均可');
        }
        var rs = (s.ranges || []).map(function (r) { return r.from + '–' + r.to; }).join('、');
        return s.date.slice(5) + (rs ? ' ' + rs : ' 暂无可约');
      }).filter(Boolean).join('；');
    },
    // 卡片上位置有限：只列前 N 天，其余用「等 N 天」收口
    slotBrief: function (slots, max) {
      var all = slots || [];
      var txt = Store.slotText(all.slice(0, max || 2));
      return all.length > (max || 2) ? txt + ' 等 ' + all.length + ' 天' : txt;
    },
    // 一天的实际可用时段（负向表达会展开）
    openRangesOf: function (slot) { return openRangesOf(normalizeSlot(slot)); },
    normalizeSlot: function (slot) { return normalizeSlot(slot); },
    dayWindow: function () { return { from: DAY_FROM, to: DAY_TO }; },
    matchTimeText: function (m) {
      var t = Store.slotText(m && m.slots);
      return t || (m && m.time) || '（待定）';
    },

    // 发起模辩：对方已初步确认 → 定日期与时段 → 逐个通知报时间
    createMatch: function (eventId, data) {
      var e = Store.getEvent(eventId);
      if (!e) return null;
      var ids = (data.participants && data.participants.length)
        ? data.participants.slice()
        : Store.getAssembled(eventId).slice();
      var slots = (data.slots || []).map(normalizeSlot).filter(function (s) {
        return s && s.date && (openRangesOf(s).length);
      });

      var m = {
        id: uid('mt'),
        eventId: eventId,
        opponent: data.opponent || '未命名队伍',
        hold: data.hold || '正方',
        topic: data.topic || '（未定辩题）',
        slots: slots,
        time: Store.slotText(slots) || '（待定）',
        intent: data.intent || '已初步确认',
        status: '待报时间',
        conflict: Store.hasConflict(eventId, slots),
        participants: ids,
        availSlots: {},
        matls: [],
        syncNote: ''
      };
      state.matches.push(m);
      save();

      var whenText = Store.slotText(slots) || '时间待定';
      ids.forEach(function (id) {
        Store.addNotification({
          to: id, type: 'avail', eventId: eventId,
          text: '「对 ' + m.opponent + ' · ' + m.hold + '」模辩已排上（' + whenText + '），请确认或上报你的空闲时间'
        });
      });
      return m;
    },

    setMatchParticipants: function (matchId, ids) {
      var m = Store.getMatch(matchId);
      if (!m) return false;
      var before = m.participants || [];
      m.participants = (ids || []).slice();
      save();
      m.participants.forEach(function (id) {
        if (before.indexOf(id) > -1) return;
        Store.addNotification({
          to: id, type: 'avail', eventId: m.eventId,
          text: '你被加入「对 ' + m.opponent + '」模辩的参赛名单，请确认时间'
        });
      });
      return true;
    },

    // 某人的空闲时段（原始，可能含负向表达）
    availOf: function (matchId, memberId) {
      var m = Store.getMatch(matchId);
      if (!m || !m.availSlots) return [];
      return (m.availSlots[memberId] || []).map(normalizeSlot).filter(Boolean);
    },
    // 某人的空闲时段（已展开成具体区间）
    freeOf: function (matchId, memberId) {
      return concreteSlots(Store.availOf(matchId, memberId));
    },
    // 还没报时间的人
    unreportedParticipants: function (matchId) {
      var m = Store.getMatch(matchId);
      if (!m) return [];
      var by = m.availSlots || {};
      return (m.participants || []).filter(function (id) {
        var arr = by[id];
        return !(arr && arr.length && Store.slotText(arr));
      });
    },
    reportStats: function (matchId) {
      var m = Store.getMatch(matchId);
      if (!m) return { total: 0, reported: 0, missing: [] };
      var ids = m.participants || [];
      var missingIds = Store.unreportedParticipants(matchId);
      return {
        total: ids.length,
        reported: ids.length - missingIds.length,
        missing: missingIds.map(function (id) { return Store.getMember(id); }).filter(Boolean)
      };
    },

    // 全员共同空闲：把每人每天的空闲（含「除了…都可以」）取交集
    // 只统计已经报过时间的人；最小可约时长默认 1 小时，太短的碎片不算
    commonFree: function (matchId, opts) {
      var m = Store.getMatch(matchId);
      var minMins = (opts && opts.minMins) || 60;
      if (!m) return { slots: [], reported: 0, total: 0, missing: [], owners: [] };
      var participants = m.participants || [];
      var reporters = participants.filter(function (id) {
        var arr = (m.availSlots || {})[id];
        return !!(arr && arr.length && Store.slotText(arr));
      });
      var missing = participants.filter(function (id) { return reporters.indexOf(id) < 0; });
      if (!reporters.length) {
        return { slots: [], reported: 0, total: participants.length, missing: missing, owners: [] };
      }

      // date -> 每人一份区间集合
      var byDate = {};
      reporters.forEach(function (id) {
        var perDate = {};
        concreteSlots(m.availSlots[id]).forEach(function (s) {
          perDate[s.date] = mergeRanges((perDate[s.date] || []).concat(s.ranges));
        });
        Object.keys(perDate).forEach(function (d) {
          (byDate[d] = byDate[d] || []).push(perDate[d]);
        });
      });

      var out = [];
      Object.keys(byDate).sort().forEach(function (d) {
        var lists = byDate[d];
        if (lists.length < reporters.length) return;   // 有人这天没空 → 这天没有全场交集
        var acc = lists[0];
        for (var i = 1; i < lists.length; i++) acc = intersectRanges(acc, lists[i]);
        acc = mergeRanges(acc.map(function (r) { return { from: hhmm(r.a), to: hhmm(r.b) }; }))
          .filter(function (r) { return r.b - r.a >= minMins; });
        if (acc.length) {
          out.push({
            date: d,
            ranges: acc.map(function (r) { return { from: hhmm(r.a), to: hhmm(r.b) }; })
          });
        }
      });

      return {
        slots: out,
        reported: reporters.length,
        total: participants.length,
        missing: missing,
        owners: reporters
      };
    },

    // 从共同空闲里挑出最值得推荐的几段（按日期先后，长时段优先）
    recommendSlots: function (matchId, limit) {
      var res = Store.commonFree(matchId);
      var flat = [];
      res.slots.forEach(function (s) {
        s.ranges.forEach(function (r) {
          var a = minutes(r.from), b = minutes(r.to);
          if (a == null || b == null) return;
          flat.push({ date: s.date, from: r.from, to: r.to, mins: b - a });
        });
      });
      flat.sort(function (x, y) {
        if (x.date !== y.date) return x.date < y.date ? -1 : 1;
        return y.mins - x.mins;
      });
      return { windows: flat.slice(0, limit || 4), info: res };
    },

    reportAvail: function (matchId, memberId, slots) {
      var m = Store.getMatch(matchId);
      if (!m) return false;
      if ((m.participants || []).indexOf(memberId) < 0) return false;
      var by = Object.assign({}, m.availSlots || {});
      by[memberId] = (slots || []).map(normalizeSlot).filter(function (s) { return s && s.date; });
      m.availSlots = by;
      if (m.status === '待报时间' && Store.unreportedParticipants(matchId).length === 0) {
        m.status = '待确认';
      }
      save();
      return true;
    },

    remindUnreported: function (matchId) {
      var m = Store.getMatch(matchId);
      if (!m) return 0;
      var ids = Store.unreportedParticipants(matchId);
      ids.forEach(function (id) {
        Store.addNotification({
          to: id, type: 'avail', eventId: m.eventId,
          text: '【催报】「对 ' + m.opponent + '」模辩还差你的空闲时间，请尽快上报'
        });
      });
      return ids.length;
    },

    myAvailTasks: function (memberId) {
      return state.matches.filter(function (m) {
        if ((m.participants || []).indexOf(memberId) < 0) return false;
        if (m.status === '已完成') return false;
        var by = m.availSlots || {};
        var arr = by[memberId];
        return !(arr && arr.length && Store.slotText(arr));
      });
    },
    matchesAwaiting: function () {
      return state.matches.filter(function (m) {
        if (m.status === '已完成' || m.status === '已确认') return false;
        return true;
      });
    },

    // 冲突检测：同一赛事内，任一时段与既有模辩重叠
    hasConflict: function (eventId, slots, excludeId) {
      if (!slots || !slots.length) return false;
      return state.matches.some(function (m) {
        if (m.eventId !== eventId || m.id === excludeId) return false;
        return slotsOverlap(slots, m.slots);
      });
    },
    detectConflict: function (eventId, slots, excludeId) {
      return Store.hasConflict(eventId, slots, excludeId);
    },

    // ---------- 模辩资料（视频链接 / 文档） ----------
    getMatchMatls: function (matchId) {
      var m = Store.getMatch(matchId);
      return (m && m.matls) || [];
    },
    // 领队与「本场参赛选手」都可以上传
    canEditMatchMatls: function (matchId) {
      var m = Store.getMatch(matchId);
      if (!m) return false;
      if (Store.isLeader()) return true;
      var me = Store.me();
      return !!(me && (m.participants || []).indexOf(me.id) > -1);
    },
    addMatchMatl: function (matchId, matl) {
      var m = Store.getMatch(matchId);
      if (!m) return null;
      if (!Array.isArray(m.matls)) m.matls = [];
      var me = Store.me();
      var rec = {
        id: uid('ml'),
        kind: matl.kind === 'file' ? 'file' : 'link',
        title: matl.title || (matl.kind === 'file' ? matl.fileName : '未命名链接') || '资料',
        url: matl.url || '',
        fileName: matl.fileName || '',
        size: matl.size || 0,
        fid: matl.fid || '',
        at: stamp(),
        byId: me ? me.id : '',
        byName: me ? me.name : ''
      };
      m.matls.unshift(rec);
      save();
      return rec;
    },
    removeMatchMatl: function (matchId, matlId) {
      var m = Store.getMatch(matchId);
      if (!m) return null;
      var gone = null;
      m.matls = (m.matls || []).filter(function (x) {
        if (x.id === matlId) { gone = x; return false; }
        return true;
      });
      save();
      return gone;
    },

    // 全队日历要用的：所有赛事的模辩，展开成 { date, ranges }（负向表达已折成具体区间）
    allMatchSlots: function () {
      var out = [];
      state.matches.forEach(function (m) {
        var ev = Store.getEvent(m.eventId);
        if (!ev) return;
        (m.slots || []).forEach(function (s) {
          var slot = normalizeSlot(s);
          if (!slot || !slot.date) return;
          out.push({ match: m, ev: ev, date: slot.date, ranges: openRangesOf(slot) });
        });
      });
      return out;
    },

    reset: function () { state = defaults(); save(); },
    export: function () { return JSON.stringify(state, null, 2); },
    import: function (json) { state = migrate(JSON.parse(json)); save(); },

    // 顶栏「导出备份」用的脱敏版：只导业务数据，账号只留姓名 / 角色 / 绑定关系。
    // 为什么不留盐和哈希：本地模式下辩手口令就是学号，拿到哈希等于拿到全队口令，
    // 而顶栏这个按钮领队也能点。要连账号一起搬家，走管理后台的「完整快照」，
    // 那里有明确提示、也只有管理员能进。
    exportBusiness: function () {
      var data = clone(state);
      data.accounts = (data.accounts || []).map(function (a) {
        return { username: a.username, role: a.role, memberId: a.memberId, name: a.name };
      });
      return JSON.stringify({
        app: 'sifang-debate',
        schema: KEY,
        redacted: true,                 // 标记：这份备份不含登录凭据
        exportedAt: new Date().toISOString(),
        counts: countsOf(state),
        data: data
      }, null, 2);
    },

    // ---------- 数据迁移：快照 / 导入 / 清空 ----------
    // 为什么要有这三件事：
    //   1. 上云前得把演示数据清干净，但清完之后要能一键导回来，否则试错成本太高；
    //   2. 换环境（本地 → 云端）时，账号哈希和盐必须一起搬，否则所有人要重新设口令；
    //   3. 快照里**不含明文口令**，只有盐和哈希，导出的文件可以安全存放。

    // ---------- 空闲时段（一人一条，按 memberId 唯一） ----------
    getFreetimes: function () { return state.freetimes || []; },

    freetimeOf: function (memberId) {
      return (state.freetimes || []).filter(function (f) {
        return f && (f.memberId === memberId || f.id === memberId);
      })[0] || null;
    },

    // rec: { raw, slots, updatedAt }  —— raw 是队员原话，slots 是解析后的结构化结果
    setFreeTime: function (memberId, rec) {
      if (!memberId) return null;
      var list = state.freetimes || (state.freetimes = []);
      var i = -1;
      list.forEach(function (f, k) {
        if (f && (f.memberId === memberId || f.id === memberId)) i = k;
      });
      var row = Object.assign({ id: memberId, memberId: memberId }, rec || {});
      if (i >= 0) list[i] = row; else list.push(row);
      save();
      return row;
    },

    // 把「除了周六晚上」这类负向表达折成确定区间，供视图求交集
    concreteSlots: concreteSlots,

    counts: function () { return countsOf(state); },

    snapshot: function () {
      return {
        app: 'sifang-debate',
        schema: KEY,
        exportedAt: new Date().toISOString(),
        counts: countsOf(state),
        data: clone(state)
      };
    },

    // 只读校验：不落库，给「导入前先看清楚要覆盖什么」用
    inspectSnapshot: function (obj) {
      var p = payloadOf(obj);
      if (!p) return { ok: false, error: '这不是本应用的快照文件' };
      return {
        ok: true, counts: countsOf(p.data), exportedAt: p.meta.exportedAt || '',
        redacted: isRedactedPayload(p.meta, p.data)
      };
    },

    // needsAdmin: 由调用方传 Auth.ensureAdminAccount，保证导入后管理员不会被锁在门外
    importSnapshot: function (obj, needsAdmin) {
      var p = payloadOf(obj);
      if (!p) return { ok: false, error: '这不是本应用的快照文件' };
      var payload = p.data;
      if (!Array.isArray(payload.accounts) && !Array.isArray(payload.events) && !Array.isArray(payload.members)) {
        return { ok: false, error: '快照内容为空或结构不对，已中止（原数据未改动）' };
      }

      var redacted = isRedactedPayload(p.meta, payload);
      var curAdmin = (state.accounts || []).filter(function (a) { return a.role === 'admin'; })[0] || null;

      var next = migrate(clone(payload));
      // 快照里的当前赛事可能已不存在：指向第一个，没有就置空，否则详情页会白屏
      if (!next.events.some(function (e) { return e.id === next.currentEventId; })) {
        next.currentEventId = next.events.length ? next.events[0].id : '';
      }

      // 业务备份走合并：账号口令以本机为准，绝不清空
      var added = 0, kept = 0;
      if (redacted) {
        var m = mergeRedactedAccounts(next.accounts || [], state.accounts || []);
        next.accounts = m.accounts;
        added = m.added;
        kept = m.kept;
      }

      // 管理员：只有「快照里的凭据和本机不一样」才恢复成本机初始口令。
      // 导自己刚导出的完整快照时两者相同，口令不该被悄悄打回公开值。
      var incAdmin = (next.accounts || []).filter(function (a) { return a.role === 'admin'; })[0] || null;
      var adminReset = false;
      if (!redacted) {
        adminReset = !(curAdmin && incAdmin && incAdmin.salt && incAdmin.hash &&
          incAdmin.salt === curAdmin.salt && incAdmin.hash === curAdmin.hash);
      }

      state = next;
      save();
      // 队伍会话可能指向已被替换的队员，直接清掉，让人重新登录一次
      Store.logout();
      if (typeof needsAdmin === 'function') needsAdmin(adminReset);

      return {
        ok: true, counts: countsOf(state),
        redacted: redacted, adminReset: adminReset,
        accountsAdded: added, passwordsKept: kept
      };
    },

    // mode: 'content' 只清业务数据（账号、队员保留）；'all' 连队员一起清，只留管理员号
    wipe: function (mode) {
      var before = countsOf(state);
      if (mode === 'all') {
        state.accounts = state.accounts.filter(function (a) { return a.role === 'admin'; });
        state.members = [];
      }
      state.events = [];
      state.formats = [];
      state.matches = [];
      state.notifications = [];
      state.currentEventId = '';
      save();
      Store.logout();
      return { ok: true, before: before, after: countsOf(state) };
    }
  };

  global.Store = Store;
})(window);
