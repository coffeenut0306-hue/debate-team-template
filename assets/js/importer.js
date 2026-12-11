// ============================================================
// 批量导入解析器
// 把 Excel / CSV / Word 里的名单读成结构化行：{ name, sid, grade, phone }
// 只负责「读 + 猜」，是否入库由管理后台逐行确认后才做
// 依赖都在项目内：xlsx.full.min.js（表格）、mammoth（Word），按需加载
// ============================================================
(function (global) {
  'use strict';

  // 表头别名：真实表格里「学号」常写成「学籍号 / 学生证号」之类
  var ALIASES = {
    name: ['姓名', '名字', '队员', '队员姓名', '学生姓名', '名称', 'name'],
    sid: ['学号', '学籍号', '学生证号', '学号工号', 'id', 'sid', 'studentid', 'studentno'],
    grade: ['年级', '学历', '入学年份', '年级学历', '届别', '年级专业', 'grade', 'year'],
    phone: ['手机', '手机号', '手机号码', '电话', '联系电话', '联系方式', 'phone', 'mobile', 'tel']
  };

  function normKey(s) {
    return String(s == null ? '' : s)
      .replace(/\s+/g, '')
      .replace(/[（）()【】\[\]:：*]/g, '')
      .toLowerCase();
  }

  function matchHeader(cell) {
    var k = normKey(cell);
    if (!k) return null;
    var keys = Object.keys(ALIASES);
    for (var i = 0; i < keys.length; i++) {
      var list = ALIASES[keys[i]];
      for (var j = 0; j < list.length; j++) {
        var a = normKey(list[j]);
        if (k === a) return keys[i];
      }
    }
    // 退一步：包含关系（「队员姓名（必填）」这类）
    for (var m = 0; m < keys.length; m++) {
      var l2 = ALIASES[keys[m]];
      for (var n = 0; n < l2.length; n++) {
        if (k.indexOf(normKey(l2[n])) > -1) return keys[m];
      }
    }
    return null;
  }

  // 年级归一：25级 / 2025级 / 25级本科 / 硕士研究生 → 「25级本科生」
  function normalizeGrade(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s) return '';

    var degree = '';
    if (/博士/.test(s)) degree = '博士研究生';
    else if (/硕士|研究生/.test(s)) degree = '硕士研究生';
    else if (/本科|学士|大本/.test(s)) degree = '本科生';

    var year = '';
    var m = s.match(/(\d{2})\s*级/);
    if (m) {
      year = m[1];
    } else {
      m = s.match(/(20)?(\d{2})\s*(?:年)?\s*(?:入学|届)/);
      if (m) year = m[2];
      else {
        m = s.match(/^(20)?(\d{2})$/);
        if (m) year = m[2];
      }
    }

    // 只写了「25级」没写学历：按本科推断，界面上会提示核对
    if (!degree && year) degree = '本科生';
    if (!year) return '';
    return year + '级' + degree;
  }

  function cleanSid(v) {
    var s = String(v == null ? '' : v).trim();
    if (!s) return '';
    // Excel 会把长学号读成数字：9.9e+11 这种已经救不回来了，交给下面的校验拦
    if (/^\d+(\.\d+)?e\+\d+$/i.test(s)) return s;
    return s.replace(/[\s\-_]/g, '');
  }

  function cleanPhone(v) {
    var s = String(v == null ? '' : v).replace(/[^\d]/g, '');
    return s;
  }

  // 一行单元格 → 一条记录
  function rowFromCells(cells, map) {
    var rec = { name: '', sid: '', grade: '', phone: '' };
    Object.keys(map).forEach(function (k) {
      var idx = map[k];
      if (idx == null || idx < 0) return;
      rec[k] = cells[idx] == null ? '' : cells[idx];
    });
    rec.name = String(rec.name || '').replace(/\s+/g, '').trim();
    rec.sid = cleanSid(rec.sid);
    rec.phone = cleanPhone(rec.phone);
    var rawGrade = String(rec.grade == null ? '' : rec.grade).trim();
    rec.grade = normalizeGrade(rawGrade);
    // 只写了「25级」没写学历时，是按本科猜的，界面上要提示核对
    rec.gradeGuess = !!rec.grade && !!rawGrade && !/(本科|硕士|博士|研究生|学士)/.test(rawGrade);
    rec.gradeRaw = rawGrade;
    return rec;
  }

  function isEmptyRow(cells) {
    return !cells || cells.every(function (c) { return String(c == null ? '' : c).trim() === ''; });
  }

  // 二维表 → 记录数组。前 5 行里找表头，找不到就按「姓名 / 学号 / 年级 / 手机」列序
  function fromMatrix(matrix, opts) {
    opts = opts || {};
    var rows = (matrix || []).filter(function (r) { return !isEmptyRow(r); });
    if (!rows.length) return { rows: [], headerFound: false, map: null };

    var headerRow = -1, map = null, best = 0;
    var scan = Math.min(5, rows.length);
    for (var i = 0; i < scan; i++) {
      var m = {}, score = 0;
      rows[i].forEach(function (cell, idx) {
        var key = matchHeader(cell);
        if (key && m[key] == null) { m[key] = idx; score++; }
      });
      if (score > best) { best = score; headerRow = i; map = m; }
    }

    var headerFound = best >= 2;
    if (!headerFound) {
      map = { name: 0, sid: 1, grade: 2, phone: 3 };
      headerRow = -1;
    }

    var out = [];
    for (var r = headerRow + 1; r < rows.length; r++) {
      var rec = rowFromCells(rows[r], map);
      if (!rec.name && !rec.sid) continue;
      rec.line = r + 1;
      out.push(rec);
    }
    return { rows: out, headerFound: headerFound, map: map };
  }

  // 纯文本（Word 里没有表格、或从聊天记录里粘）→ 一行一人
  function fromPlainText(text) {
    var lines = String(text || '').replace(/\r/g, '\n').split('\n');
    var out = [];
    lines.forEach(function (line, i) {
      var s = line.replace(/\s+/g, ' ').trim();
      if (!s) return;
      if (matchHeader(s.split(' ')[0]) || /^姓名/.test(s)) return;   // 表头行

      var cells = s.split(/[\s,;，；|\t]+/).filter(Boolean);
      if (cells.length < 2) return;

      var rec = { name: '', sid: '', grade: '', phone: '', line: i + 1 };
      cells.forEach(function (c) {
        if (!rec.sid && /^\d{6,16}$/.test(c)) { rec.sid = c; return; }
        if (!rec.phone && /^1[3-9]\d{9}$/.test(c)) { rec.phone = c; return; }
        if (!rec.grade && /(\d{2}\s*级|本科|硕士|博士|研究生)/.test(c)) { rec.grade = normalizeGrade(c); return; }
        if (!rec.name && /^[\u4e00-\u9fa5·]{2,8}$/.test(c)) { rec.name = c; return; }
      });
      if (rec.name || rec.sid) out.push(rec);
    });
    return { rows: out, headerFound: true, map: null };
  }

  // ---------- 库加载（按需，本地自带，不走 CDN）----------
  var loading = {};
  function loadScript(src) {
    if (loading[src]) return loading[src];
    loading[src] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = function () { resolve(true); };
      s.onerror = function () { reject(new Error('加载失败：' + src)); };
      document.head.appendChild(s);
    });
    return loading[src];
  }

  function ensureXlsx() {
    if (global.XLSX) return Promise.resolve(global.XLSX);
    return loadScript('assets/vendor/xlsx/xlsx.full.min.js?v=12').then(function () {
      if (!global.XLSX) throw new Error('表格解析库未就绪');
      return global.XLSX;
    });
  }

  function ensureMammoth() {
    if (global.mammoth && global.mammoth.convertToHtml) return Promise.resolve(global.mammoth);
    return loadScript('assets/vendor/mammoth/mammoth.browser.min.js?v=12').then(function () {
      if (!global.mammoth) throw new Error('Word 解析库未就绪');
      return global.mammoth;
    });
  }

  function readArrayBuffer(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = function () { reject(new Error('文件读取失败')); };
      fr.readAsArrayBuffer(file);
    });
  }

  function readText(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result || '')); };
      fr.onerror = function () { reject(new Error('文件读取失败')); };
      fr.readAsText(file, 'utf-8');
    });
  }

  function extOf(name) {
    var m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
    return m ? m[1] : '';
  }

  // Excel / CSV / Word → 行数组
  function parseFile(file) {
    var ext = extOf(file && file.name);

    if (ext === 'docx' || ext === 'doc') {
      return ensureMammoth().then(function (mm) {
        if (ext === 'doc') throw new Error('旧版 .doc 解析不了，请另存为 .docx');
        return readArrayBuffer(file).then(function (buf) {
          return mm.convertToHtml({ arrayBuffer: buf }).then(function (r) {
            var html = r.value || '';
            var doc = new global.DOMParser().parseFromString(html, 'text/html');
            var tables = doc.querySelectorAll('table');
            if (tables.length) {
              var matrix = [];
              Array.prototype.forEach.call(tables, function (t) {
                Array.prototype.forEach.call(t.querySelectorAll('tr'), function (tr) {
                  var cells = Array.prototype.map.call(tr.querySelectorAll('th,td'), function (td) {
                    return (td.textContent || '').trim();
                  });
                  if (cells.length) matrix.push(cells);
                });
              });
              var res = fromMatrix(matrix);
              res.source = 'word';
              return res;
            }
            // Word 里没表格：整段文字按行拆
            var plain = fromPlainText(doc.body ? doc.body.textContent : (r.value || ''));
            plain.source = 'word';
            plain.warnings = ['Word 里没有表格，按每行「姓名 学号 年级」识别，请逐行核对'];
            return plain;
          });
        });
      });
    }

    if (ext === 'xlsx' || ext === 'xls' || ext === 'csv' || ext === 'txt') {
      return ensureXlsx().then(function (XLSX) {
        var reader = (ext === 'csv' || ext === 'txt') ? readArrayBuffer(file) : readArrayBuffer(file);
        return reader.then(function (buf) {
          var wb;
          try {
            wb = XLSX.read(buf, { type: 'array', cellDates: false, raw: false });
          } catch (e) {
            // CSV 编码异常时退一步按文本读
            return readText(file).then(function (txt) {
              var wb2 = XLSX.read(txt, { type: 'string' });
              var m2 = XLSX.utils.sheet_to_json(wb2.Sheets[wb2.SheetNames[0]], { header: 1, blankrows: false, defval: '' });
              var r2 = fromMatrix(m2);
              r2.source = ext;
              return r2;
            });
          }
          var sheetName = wb.SheetNames[0];
          var matrix = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, blankrows: false, defval: '' });
          var res = fromMatrix(matrix);
          res.source = ext;
          res.sheet = sheetName;
          res.sheetCount = wb.SheetNames.length;
          return res;
        });
      });
    }

    return Promise.reject(new Error('不支持的文件类型，请用 .xlsx / .xls / .csv / .docx'));
  }

  global.Importer = {
    parseFile: parseFile,
    fromMatrix: fromMatrix,
    fromPlainText: fromPlainText,
    normalizeGrade: normalizeGrade,
    matchHeader: matchHeader,
    extOf: extOf
  };
})(window);
