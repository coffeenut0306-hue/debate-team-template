// ============================================================
// 视图：章程解析
// 规则：先有赛事才能解析，解析结果按「赛事」归档 —— 多份章程互不覆盖
// 支持：PDF / Word(.docx) / txt / 微信截图（本地 OCR） / 直接粘贴
// 每场赛事的赛制与辩位可视化各存一份，绝不混在一起
// ============================================================
(function (global) {
  'use strict';
  var UI = global.UI, Store = global.Store;

  var pdfjsLib = (typeof window !== 'undefined' && window.pdfjsLib) ? window.pdfjsLib : null;
  if (pdfjsLib && pdfjsLib.GlobalWorkerOptions) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'assets/vendor/pdfjs/pdf.worker.min.js';
  }

  // 选中的持方与辩位（辩位可视化用）
  var selSide = '正';
  var selPos = '一辩';

  var SIDES = [
    { key: '正', label: '正方', cls: 'zheng' },
    { key: '反', label: '反方', cls: 'fan' }
  ];

  var VIA_LABEL = { pdf: 'PDF', word: 'Word', image: '截图 OCR', txt: '纯文字', paste: '粘贴' };

  // ---- 按需加载重型解析库（Word / OCR 各几百 KB 到几 MB，不用就不下载）----
  var loading = {};
  // 最近一次成功读入的文件（归档时写文件名与来源）
  var lastImport = { name: '', via: '' };
  function loadScriptOnce(key, src) {
    if (loading[key]) return loading[key];
    loading[key] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('组件加载失败：' + src)); };
      document.head.appendChild(s);
    });
    return loading[key];
  }
  function vendorBase() {
    try { return new URL('assets/vendor/', document.baseURI).href; }
    catch (e) { return 'assets/vendor/'; }
  }

  function segsOfSide(fmt, side) {
    return (fmt.segments || []).filter(function (s) {
      return s.side === side || s.side === '双';
    });
  }

  function scoringBox(fmt) {
    var rule = fmt && fmt.scoringRule ? String(fmt.scoringRule) : '';
    if (!rule || rule.indexOf('未检出') === 0) {
      return '<div class="alert-box"><b>评分规则未检出</b> —— 请向主办方再次确认。</div>';
    }
    return '<div class="alert-box ok"><b>评分规则已记录</b> —— ' + UI.esc(rule) + '</div>';
  }

  // ---------- 渲染 ----------
  function render() {
    var events = Store.getEvents();
    var current = Store.getCurrentEvent();

    var head = '<div class="page-head"><div><h1>章程解析</h1>' +
      '<div class="sub">先选定赛事再导入：章程文件放左边（PDF / Word / txt），' +
      '会议号、改期这类补充信息放右边截图识别。结果只落在选中的这一场赛事下，多份章程不会互相覆盖</div></div></div>';

    // 没有任何赛事：必须先建
    if (!events.length) {
      return head +
        '<div class="empty">还没有赛事，章程没有地方归档。<br>先建一场赛事，再把章程解析进去。' +
        '<div class="actions"><button class="btn btn-primary" id="ev-new">+ 新建赛事</button></div></div>';
    }

    var fmt = current ? Store.getEventFormat(current.id) : null;
    var schedule = current ? Store.getSchedule(current.id) : [];
    var logs = current ? Store.getParseLog(current.id) : [];

    // ---- 1 / 赛事标签 ----
    var tagBar = '<div class="tagbar">' + events.map(function (e) {
      var n = Store.getParseLog(e.id).length;
      return '<button class="tag-chip' + (current && e.id === current.id ? ' on' : '') + '" data-ev="' + e.id + '">' +
        UI.esc(e.name) + (n ? '<em>' + n + '</em>' : '') + '</button>';
    }).join('') +
      '<button class="tag-chip is-add" id="ev-new">+ 新建赛事</button>' +
    '</div>';

    var tagCard = '<div class="card">' +
      '<div class="card-title">1 / 解析到哪场赛事 <span class="chip">按赛事归档</span></div>' +
      tagBar +
      '<div class="list-sub" style="margin-top:10px;">一场赛事一份赛制。切换标签后，下面的赛程、赛制表、辩位可视化都会跟着换成这一场自己的。</div>' +
    '</div>';

    // ---- 2 / 导入：两个窗口（章程文件 / 补充截图）----
    var importCard = '<div class="card">' +
      '<div class="card-title">2 / 导入材料 <span class="chip">' + UI.esc(current ? current.name : '') + '</span></div>' +
      '<div class="list-sub" style="margin:-4px 0 14px;">' +
        '正式章程用左边文件解析；会议号、评委、临时改期这类补充信息常常只在微信截图里，放右边。两边都会参与解析。' +
      '</div>' +
      '<div class="import-duo">' +
        '<div class="import-pane">' +
          '<div class="ip-head"><span class="ip-no">A</span>章程文件' +
            '<span class="chip">PDF / Word / txt</span></div>' +
          '<div class="ip-desc">主办方发的正式章程，用来拆赛程、环节表、评分规则。</div>' +
          '<input type="file" id="ch-file" accept=".pdf,.docx,.txt,.md" style="display:none;">' +
          '<button class="btn btn-primary" id="ch-upload-btn">选择章程文件</button>' +
          '<div class="ip-status" id="ch-file-status">还没选文件</div>' +
        '</div>' +
        '<div class="import-pane">' +
          '<div class="ip-head"><span class="ip-no">B</span>补充截图' +
            '<span class="chip">可多张</span></div>' +
          '<div class="ip-desc">微信聊天里的时间、会议号、评委名单。本地识别，不上传。</div>' +
          '<input type="file" id="ch-shot" accept="image/*" multiple style="display:none;">' +
          '<button class="btn" id="ch-shot-btn">选择截图（可多张）</button>' +
          '<div class="ip-status" id="ch-shot-status">还没选截图</div>' +
        '</div>' +
      '</div>' +
      '<div class="import-status" id="ch-status">文件不上传任何服务器，全部在浏览器本地解析。</div>' +
      '<div class="import-or"><span>或者直接粘贴 / 核对文字</span></div>' +
      '<div class="import-col"><label class="import-k">章程正文</label>' +
        '<textarea id="chapter-input" class="chapter-input" placeholder="把章程文字粘到这里，例如：&#10;小组赛：2026年11月28日 14:00 对阵 中国人民大学辩论队&#10;1、正方一辩立论 3分钟……"></textarea>' +
      '</div>' +
      '<div class="import-col"><label class="import-k">补充信息（截图识别结果会填到这里）</label>' +
        '<textarea id="extra-input" class="chapter-input is-extra" placeholder="会议号、评委、临时改期……有就填，没有可以空着"></textarea>' +
      '</div>' +
      '<div class="import-actions" style="margin-top:12px;">' +
        '<button class="btn btn-primary" id="parse-btn">解析并写入这场赛事</button>' +
        '<span class="import-hint" id="parse-hint">' +
          (schedule.length ? '这场赛事当前有 ' + schedule.length + ' 个赛程节点' : '这场赛事还没有赛程节点') +
        '</span>' +
      '</div>' +
    '</div>';

    // ---- 3 / 归档记录 ----
    var logRows = logs.length === 0
      ? '<div class="list-sub" style="padding:6px 0;">还没有解析记录。导入一次章程，这里会留下一条归档。</div>'
      : '<div class="log-list">' + logs.map(function (l) {
          var via = VIA_LABEL[l.via] || '文字';
          return '<div class="log-row">' +
            '<span class="log-via">' + UI.esc(via) + '</span>' +
            '<div class="log-main">' +
              '<div class="log-name">' + UI.esc(l.fileName || '粘贴的文字') +
                (l.extra ? ' <span class="chip prac">+ ' + l.extra + ' 张截图</span>' : '') + '</div>' +
              '<div class="log-meta">' + UI.esc(l.at || '') +
                ' · 赛程 ' + (l.nodes || 0) + ' 个节点' +
                ' · 环节 ' + (l.segments || 0) + ' 个' +
                ' · 评分规则' + (l.scoring ? '已检出' : '未检出') +
                (l.meeting ? ' · 会议号已记录' : '') + '</div>' +
            '</div>' +
            '<button class="btn btn-sm btn-danger" data-log-del="' + l.id + '">删除</button>' +
          '</div>';
        }).join('') + '</div>';

    var logCard = '<div class="card">' +
      '<div class="card-title">3 / 这场赛事的解析归档 <span class="chip">' + logs.length + ' 份</span></div>' +
      logRows +
    '</div>';

    // ---- 4 / 赛程节点 ----
    var nodeRows = schedule.length === 0
      ? '<div class="list-sub">这场赛事还没有赛程节点。导入章程后会自动写入赛历。</div>'
      : '<div class="table-wrap"><table class="format-table"><tr><th>轮次</th><th>日期</th><th>时间</th><th>本轮对手</th></tr>' +
        schedule.map(function (s) {
          var oc = s.outcome === 'advanced' ? ' <span class="chip green">已晋级</span>'
            : s.outcome === 'eliminated' ? ' <span class="chip" style="color:var(--danger);border-color:var(--danger);">已淘汰</span>' : '';
          return '<tr><td>' + UI.esc(s.name) + oc + '</td>' +
            '<td>' + UI.esc(s.date || '待定') + '</td>' +
            '<td>' + UI.esc(s.time || '待定') + '</td>' +
            '<td>' + UI.esc(s.opponent || '待定') + '</td></tr>';
        }).join('') + '</table></div>';

    var nodeCard = '<div class="card">' +
      '<div class="card-title">4 / 赛程节点 <span class="chip">已写入赛历</span></div>' +
      '<div class="list-sub" style="margin-bottom:10px;">每一轮由领队在赛历里登记「晋级 / 淘汰」，赛事会自动推进到下一轮。</div>' +
      nodeRows +
      '<div class="ev-actions"><button class="btn btn-sm" id="goto-calendar">去赛历查看 →</button></div>' +
    '</div>';

    // ---- 5 / 赛制表 + 辩位可视化（这一场自己的）----
    var segRows = '';
    if (fmt && fmt.segments && fmt.segments.length) {
      segRows = fmt.segments.map(function (s) {
        var c = UI.SIDE_COLOR[s.side] || 'var(--ink-2)';
        return '<tr><td class="no">' + s.no + '</td>' +
          '<td>' + UI.esc(s.seg) + '</td>' +
          '<td><span class="chip" style="color:' + c + ';border-color:' + c + ';">' + s.side + '</span></td>' +
          '<td>' + UI.esc(s.pos) + '</td>' +
          '<td>' + UI.esc(s.dur) + '</td>' +
          '<td>' + UI.esc(s.type) + '</td></tr>';
      }).join('');
    }

    var formatCard = '<div class="card" id="format-card">' +
      '<div class="card-title">5 / ' + UI.esc(fmt ? fmt.name : '赛制表') +
        ' <span class="chip">' + (fmt && fmt.source === '内置样例' ? '模板环节' : '来自章程') + '</span></div>' +
      (segRows
        ? '<div class="table-wrap"><table class="format-table"><tr><th class="no">#</th><th>环节</th><th>持方</th><th>辩位</th><th>时长</th><th>类型</th></tr>' + segRows + '</table></div>'
        : '<div class="list-sub">这场赛事的赛制还没解析出来。</div>') +
      '<div class="list-sub" style="margin-top:10px;">' +
        (fmt && fmt.source === '内置样例'
          ? '当前是内置模板环节。导入含「正方一辩立论 3 分钟」这类表述的章程后，会自动换成这场赛事自己的环节表。'
          : '环节表由这场赛事的章程解析而来；换一场赛事看，显示的是它自己的。') +
      '</div>' +
      scoringBox(fmt) +
    '</div>';

    var posCard = '<div class="card">' +
      '<div class="card-title">6 / 辩位可视化 <span class="chip">' + UI.esc(current ? current.name : '') + '</span></div>' +
      '<div class="list-sub" style="margin:-4px 0 12px;">先选正方 / 反方，再点辩位看这一场的环节与前后衔接</div>' +
      '<div class="side-tabs" id="side-tabs"></div>' +
      '<div class="pos-grid" id="pos-grid"></div>' +
      '<div class="pos-detail" id="pos-detail"></div>' +
    '</div>';

    return head + tagCard + importCard + logCard + nodeCard + formatCard + posCard;
  }

  function renderPosGrid(fmt) {
    var grid = UI.$('#pos-grid');
    var tabs = UI.$('#side-tabs');
    if (!grid) return;
    if (!fmt || !fmt.segments || !fmt.segments.length) {
      grid.innerHTML = '<div class="list-sub">这场赛事还没有环节表。</div>';
      var d0 = UI.$('#pos-detail');
      if (d0) d0.innerHTML = '';
      if (tabs) tabs.innerHTML = '';
      return;
    }

    if (tabs) {
      tabs.innerHTML = SIDES.map(function (s) {
        var n = segsOfSide(fmt, s.key).length;
        return '<button class="side-tab ' + s.cls + (s.key === selSide ? ' on' : '') + '" data-side="' + s.key + '">' +
          '<span class="side-tab-name">' + s.label + '</span>' +
          '<em>' + n + ' 个环节</em>' +
        '</button>';
      }).join('');
      UI.$$('.side-tab', tabs).forEach(function (b) {
        b.addEventListener('click', function () {
          selSide = b.dataset.side;
          renderPosGrid(fmt);
        });
      });
    }

    var sideSegs = segsOfSide(fmt, selSide);
    var positions = ['一辩', '二辩', '三辩', '四辩'];
    grid.innerHTML = positions.map(function (p) {
      var cnt = sideSegs.filter(function (s) { return s.pos === p || s.pos === '全员'; }).length;
      var on = p === selPos;
      return '<div class="pos-card ' + (on ? 'on' : '') + '" data-pos="' + p + '">' +
        '<div class="pos-name">' + p + '</div>' +
        '<div class="pos-cnt">' + cnt + ' 个环节</div>' +
      '</div>';
    }).join('');
    UI.$$('.pos-card', grid).forEach(function (c) {
      c.addEventListener('click', function () {
        selPos = c.dataset.pos;
        UI.$$('.pos-card', grid).forEach(function (x) { x.classList.toggle('on', x.dataset.pos === selPos); });
        renderPosDetail(fmt, sideSegs);
      });
    });
    renderPosDetail(fmt, sideSegs);
  }

  function renderPosDetail(fmt, sideSegs) {
    var detail = UI.$('#pos-detail');
    if (!detail || !fmt || !fmt.segments) return;
    var segs = (sideSegs || segsOfSide(fmt, selSide)).filter(function (s) {
      return s.pos === selPos || s.pos === '全员';
    });
    var sideText = selSide === '正' ? '正方' : '反方';
    if (segs.length === 0) {
      detail.innerHTML = '<div class="list-sub">' + sideText + ' ' + selPos + ' 在这份赛制下暂无独立环节。</div>';
      return;
    }
    detail.innerHTML = '<div class="pos-detail-title">' + sideText + ' · ' + selPos +
        '（共 ' + segs.length + ' 个环节）</div>' +
      segs.map(function (s) {
        var idx = fmt.segments.indexOf(s);
        var prev = idx > 0 ? fmt.segments[idx - 1] : null;
        var next = idx < fmt.segments.length - 1 ? fmt.segments[idx + 1] : null;
        var c = UI.SIDE_COLOR[s.side] || 'var(--ink-2)';
        return '<div class="seg-block">' +
          '<div class="seg-name">' + UI.esc(s.seg) +
            ' <span class="chip" style="color:' + c + ';border-color:' + c + ';font-size:11px;">' + s.side + ' · ' + UI.esc(s.dur) + '</span></div>' +
          '<span class="seg-arrow">⬅ 前一环节：' + (prev ? UI.esc(prev.seg) : '无') + '</span>' +
          '<span class="seg-arrow">➡ 后一环节：' + (next ? UI.esc(next.seg) : '无（全场最后）') + '</span>' +
        '</div>';
      }).join('');
  }

  // 把解析结果写进这场的赛程。
  // 按名字合并，不做整体替换：同名轮次就地更新（只覆盖这次解析到的新值，
  // 已登记的晋级 / 淘汰结果保留）；本次没解析到的轮次原样留着。
  // 所以补一份「决赛改到 12/20」的章程，只会动决赛，不会把小组赛和复赛删掉。
  // 老版本把「小组赛第一轮」拆成了「小组赛」，新版本叫「小组赛第 1 轮」。
  // 不认别名的话，升级后再解析一次就会并存两条（一条老的空日期、一条新的）。
  // 只把「容器名 + 第 1 轮」折回容器名；第 2 轮及以后本来就是独立节点。
  function canonStage(name) {
    var s = String(name || '').replace(/\s+/g, '');
    var m = s.match(/^(小组赛|复赛|初赛)第1轮$/);
    return m ? m[1] : s;
  }

  function applyStages(ev, nodes) {
    var list = (ev.schedule || []).map(function (s) { return Object.assign({}, s); });
    var byName = {};
    list.forEach(function (s) { byName[canonStage(s.name)] = s; });
    var order = {};
    list.forEach(function (s, i) { order[s.id] = i; });

    var added = 0, updated = 0;
    nodes.forEach(function (n) {
      var prev = byName[canonStage(n.name)];
      if (prev) {
        // 老节点名更笼统时顺手换成新的具体名（小组赛 → 小组赛第 1 轮）
        if (n.name && n.name !== prev.name && canonStage(n.name) === canonStage(prev.name)) prev.name = n.name;
        // 解析不到就不要覆盖：改期、对手、场地都可能比章程更准
        prev.date = n.date || prev.date || '';
        prev.time = n.time || prev.time || '';
        if (n.opponent && n.opponent !== '待定') prev.opponent = n.opponent;
        prev.venue = n.venue || prev.venue || '';
        updated++;
        return;
      }
      var row = {
        id: 's-' + Date.now().toString(36) + '-' + list.length,
        name: n.name,
        date: n.date || '',
        time: n.time || '',
        opponent: n.opponent || '待定',
        venue: n.venue || '',
        outcome: 'pending'
      };
      byName[canonStage(n.name)] = row;
      list.push(row);
      added++;
    });

    // 有日期的按日期排前面，没日期的按原有相对顺序跟在后面
    list.sort(function (a, b) {
      if (a.date && b.date && a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.date && !b.date) return -1;
      if (!a.date && b.date) return 1;
      var oa = order[a.id] == null ? 999 : order[a.id];
      var ob = order[b.id] == null ? 999 : order[b.id];
      return oa - ob;
    });

    Store.updateEvent(ev.id, { schedule: list });
    return { added: added, updated: updated, total: list.length };
  }

  // ---------- 文件解析 ----------
  function readAsText(file) { return file.text ? file.text() : Promise.reject(new Error('当前浏览器不支持读取文件')); }

  function readDocx(file) {
    return loadScriptOnce('mammoth', 'assets/vendor/mammoth/mammoth.browser.min.js').then(function () {
      var M = global.mammoth;
      if (!M) throw new Error('Word 解析组件未加载');
      return file.arrayBuffer().then(function (buf) {
        return M.extractRawText({ arrayBuffer: buf });
      }).then(function (r) {
        return String((r && r.value) || '').trim();
      });
    });
  }

  function readPdf(file, onStatus) {
    if (!pdfjsLib) return Promise.reject(new Error('PDF 解析组件未加载'));
    return file.arrayBuffer().then(function (buf) {
      return pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
    }).then(function (pdf) {
      var pages = [];
      var chain = Promise.resolve();
      for (var p = 1; p <= pdf.numPages; p++) {
        (function (n) {
          chain = chain.then(function () {
            if (onStatus) onStatus(n, pdf.numPages);
            return pdf.getPage(n).then(function (page) {
              return page.getTextContent().then(function (tc) {
                pages[n - 1] = tc.items.map(function (it) { return it.str; }).join('');
              });
            });
          });
        })(p);
      }
      return chain.then(function () {
        return { text: pages.join('\n').trim(), pages: pdf.numPages };
      });
    });
  }

  // 微信截图识别：tesseract.js 本地跑，语言包也放在项目里，不走外网
  function readImage(file, onProgress) {
    return loadScriptOnce('tesseract', 'assets/vendor/tesseract/tesseract.min.js').then(function () {
      var T = global.Tesseract;
      if (!T) throw new Error('截图识别组件未加载');
      var base = vendorBase();
      return T.createWorker('chi_sim', 1, {
        workerPath: base + 'tesseract/worker.min.js',
        corePath: base + 'tesseract/core',
        langPath: base + 'tessdata',
        logger: function (m) { if (onProgress) onProgress(m); },
        errorHandler: function () { /* OCR 内部告警不打断流程 */ }
      }).then(function (w) {
        return w.recognize(file).then(function (res) {
          var text = String((res && res.data && res.data.text) || '').trim();
          return w.terminate().then(function () { return text; });
        }, function (err) {
          try { w.terminate(); } catch (e) { /* ignore */ }
          throw err;
        });
      });
    });
  }

  function detectVia(file) {
    var n = String(file.name || '').toLowerCase();
    if (/\.pdf$/.test(n)) return 'pdf';
    if (/\.docx$/.test(n)) return 'word';
    if (/\.doc$/.test(n)) return 'doc-legacy';
    if (/\.(png|jpe?g|webp|bmp)$/.test(n)) return 'image';
    if (/\.(txt|md|markdown)$/.test(n)) return 'txt';
    return '';
  }

  // ---------- 交互 ----------
  function bind(root) {
    // 赛事标签切换
    UI.$$('[data-ev]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        Store.setCurrentEvent(b.dataset.ev);
        selSide = '正';
        selPos = '一辩';
        global.Router.refresh();
      });
    });

    var newBtns = UI.$$('#ev-new', root);
    newBtns.forEach(function (b) { b.addEventListener('click', openNewEvent); });

    var current = Store.getCurrentEvent();
    if (current) renderPosGrid(Store.getEventFormat(current.id));

    var calBtn = UI.$('#goto-calendar', root);
    if (calBtn) calBtn.addEventListener('click', function () { location.hash = '#/calendar'; });

    // 归档删除
    UI.$$('[data-log-del]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        var ev = Store.getCurrentEvent();
        if (!ev) return;
        if (!confirm('删除这条解析归档？（只删记录，已写入赛历的节点不受影响）')) return;
        Store.removeParseLog(ev.id, b.dataset.logDel);
        UI.toast('已删除归档记录');
        global.Router.refresh();
      });
    });

    var fileInput = UI.$('#ch-file', root);
    var shotInput = UI.$('#ch-shot', root);
    var status = UI.$('#ch-status', root);
    var chapterInput = UI.$('#chapter-input', root);
    var extraInput = UI.$('#extra-input', root);
    var uploadBtn = UI.$('#ch-upload-btn', root);
    var shotBtn = UI.$('#ch-shot-btn', root);
    if (uploadBtn && fileInput) uploadBtn.addEventListener('click', function () { fileInput.click(); });
    if (shotBtn && shotInput) shotBtn.addEventListener('click', function () { shotInput.click(); });

    // 手工改过正文，就不再算「从某个文件读进来的」，归档时如实写「粘贴的文字」
    if (chapterInput) {
      chapterInput.addEventListener('input', function () {
        lastImport = { name: '', via: '' };
      });
    }

    function setStatus(msg, tone) {
      if (!status) return;
      status.textContent = msg;
      status.className = 'import-status' + (tone ? ' tone-' + tone : '');
    }
    function setPane(sel, msg, tone) {
      var el = UI.$(sel, root);
      if (!el) return;
      el.textContent = msg;
      el.className = 'ip-status' + (tone ? ' tone-' + tone : '');
    }

    // ---- A 窗口：章程文件（PDF / Word / txt）----
    if (fileInput) {
      fileInput.addEventListener('change', function () {
        var file = fileInput.files && fileInput.files[0];
        if (!file) return;
        var via = detectVia(file);

        if (via === 'doc-legacy') {
          setPane('#ch-file-status', '旧版 .doc 解析不了，请另存为 .docx', 'err');
          setStatus('这是旧版 .doc 格式，浏览器解析不了。用 Word 另存为 .docx，或直接粘贴文字。', 'err');
          fileInput.value = '';
          return;
        }
        if (via === 'image') {
          setPane('#ch-file-status', '截图请放到右边 B 窗口', 'err');
          setStatus('截图请放右边「补充截图」窗口，那边支持多张一起识别。', 'err');
          fileInput.value = '';
          return;
        }
        if (!via) {
          setPane('#ch-file-status', '不认识的文件类型', 'err');
          setStatus('不认识的文件类型。A 窗口支持 PDF / docx / txt / md。', 'err');
          fileInput.value = '';
          return;
        }

        var name = file.name;
        lastImport = { name: name, via: via };
        setPane('#ch-file-status', name);

        if (via === 'pdf') {
          setStatus('正在读取 PDF（' + FileStoreText(file.size) + '）…');
          readPdf(file, function (n, total) { setStatus('正在读取 PDF 第 ' + n + '/' + total + ' 页…'); })
            .then(function (r) {
              if (!r.text) {
                setStatus('这个 PDF 没有文字层（可能是拍照/扫描件）。把页面截图放到右边 B 窗口识别。', 'err');
                return;
              }
              chapterInput.value = r.text;
              setPane('#ch-file-status', '已读取 ' + r.pages + ' 页', 'ok');
              setStatus('已读取 ' + r.pages + ' 页，点下面「解析并写入这场赛事」', 'ok');
              UI.toast('PDF 读取完成，共 ' + r.pages + ' 页');
            })
            .catch(function (e) { setStatus('PDF 解析失败：' + (e.message || '未知错误'), 'err'); });
        } else if (via === 'word') {
          setStatus('正在读取 Word…');
          readDocx(file)
            .then(function (text) {
              if (!text) { setStatus('这个 Word 里没有可提取的文字（可能是整页图片）。可以截图走识别。', 'err'); return; }
              chapterInput.value = text;
              setPane('#ch-file-status', '已读取 Word', 'ok');
              setStatus('已读取 Word 文字，点下面「解析并写入这场赛事」', 'ok');
              UI.toast('Word 读取完成');
            })
            .catch(function (e) { setStatus('Word 解析失败：' + (e.message || '未知错误'), 'err'); });
        } else {
          readAsText(file).then(function (text) {
            chapterInput.value = String(text || '');
            if (!String(text || '').trim()) { setStatus('文件是空的', 'err'); return; }
            setPane('#ch-file-status', '已读取文字', 'ok');
            setStatus('已读取文字，点下面「解析并写入这场赛事」', 'ok');
          }).catch(function (e) { setStatus('读取失败：' + (e.message || '未知错误'), 'err'); });
        }
        fileInput.value = '';
      });
    }

    // ---- B 窗口：补充截图（可多张，逐张识别后追加到「补充信息」）----
    var shots = [];
    if (shotInput) {
      shotInput.addEventListener('change', function () {
        var files = Array.prototype.slice.call(shotInput.files || []);
        if (!files.length) return;
        shotInput.value = '';

        var ok = 0;
        var chain = Promise.resolve();
        files.forEach(function (f, i) {
          chain = chain.then(function () {
            setPane('#ch-shot-status', '正在识别第 ' + (i + 1) + '/' + files.length + ' 张…');
            return readImage(f, function (m) {
              if (!m) return;
              if (m.status === 'recognizing text') {
                setPane('#ch-shot-status', '第 ' + (i + 1) + '/' + files.length + ' 张：识别中 ' +
                  Math.round((m.progress || 0) * 100) + '%');
              } else if (m.status === 'loading language traineddata') {
                setPane('#ch-shot-status', '正在加载中文语言包… ' + Math.round((m.progress || 0) * 100) + '%');
              }
            }).then(function (text) {
              var t = String(text || '').trim();
              if (t) {
                shots.push({ name: f.name, text: t });
                ok++;
                if (extraInput) {
                  extraInput.value = shots.map(function (s) {
                    return '【' + s.name + '】\n' + s.text;
                  }).join('\n\n');
                }
                setPane('#ch-shot-status', '已识别 ' + (i + 1) + '/' + files.length + ' 张');
              } else {
                setPane('#ch-shot-status', '第 ' + (i + 1) + ' 张没认出文字', 'err');
              }
            }).catch(function (e) {
              setPane('#ch-shot-status', '第 ' + (i + 1) + ' 张识别失败：' + (e.message || '未知错误'), 'err');
            });
          });
        });
        chain.then(function () {
          if (!ok) {
            setStatus('截图没识别出文字。换张清晰点的，或直接把文字粘到「补充信息」。', 'err');
            return;
          }
          setPane('#ch-shot-status', '已识别 ' + ok + ' 张，文字在下方', 'ok');
          setStatus('截图识别完成（' + ok + ' 张），核对后点「解析并写入这场赛事」', 'ok');
          UI.toast('已识别 ' + ok + ' 张截图');
        });
      });
    }

    // 解析按钮
    var parseBtn = UI.$('#parse-btn', root);
    if (parseBtn) {
      parseBtn.addEventListener('click', function () {
        var ev = Store.getCurrentEvent();
        if (!ev) { UI.toast('先选一场赛事', true); return; }
        var main = chapterInput ? chapterInput.value.trim() : '';
        var extra = extraInput ? extraInput.value.trim() : '';
        if (!main && !extra) { UI.toast('请先上传文件、截图，或粘贴文字', true); return; }
        if (!global.SfParser) { UI.toast('解析器未加载', true); return; }

        // 正文与补充信息一起解析：正文管赛程与环节，补充管会议号这类细节
        var txt = (main + '\n' + extra).trim();
        var hint = UI.$('#parse-hint', root);
        if (hint) hint.textContent = '解析中…';

        setTimeout(function () {
          var nodes = global.SfParser.extractStages(txt);
          var scoring = global.SfParser.extractScoring(txt);
          var segs = global.SfParser.extractSegments ? global.SfParser.extractSegments(txt) : [];
          var meet = global.SfParser.extractMeeting ? global.SfParser.extractMeeting(txt) : null;

          var applied = null;
          if (nodes.length) applied = applyStages(ev, nodes);

          // 只改这一场自己的赛制
          var f = Store.getEventFormat(ev.id);
          var d = new Date();
          if (f) {
            var patch = {
              source: '用户上传',
              scoringRule: scoring || '未检出（需向主办方确认）',
              parsedAt: (d.getMonth() + 1) + '月' + d.getDate() + '日'
            };
            if (segs.length) {
              patch.segments = segs;
              patch.name = ev.name + ' · 章程赛制';
            }
            Store.updateFormat(f.id, patch);
          }

          // 补充截图里识别到的会议号 / 密码 / 地点，直接写进赛事详情
          var meetUpdated = false;
          if (meet && (meet.no || meet.pwd)) {
            var before = Store.getMeeting(ev.id);
            if (!before.no || before.no !== meet.no || (meet.pwd && before.pwd !== meet.pwd)) {
              Store.updateMeeting(ev.id, {
                no: meet.no || before.no,
                pwd: meet.pwd || before.pwd,
                note: meet.note || before.note,
                at: (d.getMonth() + 1) + '-' + d.getDate() + ' ' + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes()
              });
              meetUpdated = true;
            }
          }

          // 归档：这条记录挂在这场比赛下面
          var meta = lastImport.name ? lastImport : { name: '粘贴的文字', via: 'paste' };
          Store.addParseLog(ev.id, {
            fileName: meta.name,
            via: meta.via,
            extra: shots.length,
            nodes: nodes.length,
            segments: segs.length,
            scoring: !!scoring,
            scoringRule: scoring || '',
            meeting: meetUpdated
          });

          if (!nodes.length) {
            if (hint) hint.textContent = '没识别到赛程节点';
            UI.toast(meetUpdated ? '已记录会议号；但没找到明确的轮次 / 日期，可在赛历里手动加节点'
              : '没找到明确的轮次 / 日期，可在赛历里手动加节点', true);
          } else {
            var firstDated = nodes.filter(function (n) { return n.date; })[0];
            if (firstDated && global.Views.calendar && global.Views.calendar.focusTo) {
              global.Views.calendar.focusTo(firstDated.date);
            }
            if (hint) hint.textContent = '已写入 ' + nodes.length + ' 个赛程节点' +
              (applied ? '（新增 ' + applied.added + '，更新同名 ' + applied.updated + '；其他轮次保持不变）' : '');
            UI.toast('已解析出 ' + nodes.length + ' 个赛程节点' +
              (segs.length ? '、' + segs.length + ' 个环节' : '') +
              (scoring ? '，评分规则已记录' : '，评分规则未检出') +
              (meetUpdated ? '，会议号已更新' : ''));
          }
          global.Router.refresh();
        }, 260);
      });
    }
  }

  function FileStoreText(n) {
    var b = Number(n) || 0;
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    return (b / 1024 / 1024).toFixed(1) + ' MB';
  }

  // ---------- 新建赛事 ----------
  function openNewEvent() {
    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.innerHTML = '<div class="modal">' +
      '<h2>新建赛事</h2>' +
      '<div class="list-sub" style="margin:-14px 0 18px;">每场赛事有独立的赛制与赛程，章程解析会归档到对应赛事下</div>' +
      '<div class="form-grid">' +
        '<div class="form-row" style="grid-column:1/-1;"><label>赛事名称</label>' +
          '<input type="text" id="ne-name" placeholder="如：2026 首都高校辩论联赛"></div>' +
        '<div class="form-row"><label>首个轮次</label>' +
          '<input type="text" id="ne-stage" value="小组赛" placeholder="小组赛 / 初赛"></div>' +
        '<div class="form-row"><label>本轮日期</label><input type="date" id="ne-date"></div>' +
        '<div class="form-row"><label>正赛时间</label><input type="text" id="ne-time" placeholder="14:00"></div>' +
        '<div class="form-row"><label>本轮对手</label><input type="text" id="ne-opp" placeholder="待抽签"></div>' +
      '</div>' +
      '<div class="modal-ops"><button class="btn" id="ne-cancel">取消</button>' +
      '<button class="btn btn-primary" id="ne-save">创建并选中</button></div>' +
    '</div>';
    document.body.appendChild(mask);
    function close() { mask.remove(); }
    UI.$('#ne-cancel', mask).addEventListener('click', close);
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });
    var dateEl = UI.$('#ne-date', mask);
    if (dateEl) dateEl.value = UI.today();

    UI.$('#ne-save', mask).addEventListener('click', function () {
      var name = UI.$('#ne-name', mask).value.trim();
      if (!name) { UI.toast('请填赛事名称', true); return; }
      var ev = Store.addEvent({
        name: name,
        status: '招募中',
        recruitOpen: true,
        teamSize: 4,
        schedule: [{
          name: UI.$('#ne-stage', mask).value.trim() || '小组赛',
          date: UI.$('#ne-date', mask).value,
          time: UI.$('#ne-time', mask).value.trim(),
          opponent: UI.$('#ne-opp', mask).value.trim() || '待抽签',
          venue: '',
          outcome: 'pending'
        }]
      });
      Store.setCurrentEvent(ev.id);
      close();
      UI.toast('已创建「' + name + '」，可以导入章程了');
      global.Router.refresh();
    });
  }

  global.Views = global.Views || {};
  global.Views.parse = { render: render, bind: bind };
})(window);
