// ============================================================
// 资料归档组件
// 赛事资料（Word / 飞书链接）与模辩资料（视频链接 / 文档）共用
// 二进制存 IndexedDB，元数据留在业务数据里；一个资料块 = 列表 + 上传 + 删除
// ============================================================
(function (global) {
  'use strict';
  var UI = global.UI, Store = global.Store;

  var FS = global.FileStore;

  function sizeText(n) {
    if (FS && FS.sizeText) return FS.sizeText(n);
    return (Number(n) || 0) + ' B';
  }

  function kindIcon(kind) {
    return kind === 'file'
      ? '<span class="doc-ico" aria-hidden="true">▤</span>'
      : '<span class="doc-ico is-link" aria-hidden="true">↗</span>';
  }

  function isUrl(u) {
    return /^https?:\/\/\S+/i.test(String(u || '').trim());
  }

  // 列表 HTML
  // opts: { key, items, canEdit, emptyText, addText }
  function list(opts) {
    var items = opts.items || [];
    var rows = items.length === 0
      ? '<div class="doc-empty">' + UI.esc(opts.emptyText || '还没有资料。') + '</div>'
      : '<div class="doc-list">' + items.map(function (d) {
          var meta = [];
          if (d.byName) meta.push(d.byName + ' 归档');
          if (d.at) meta.push(d.at);
          if (d.kind === 'file' && d.size) meta.push(sizeText(d.size));
          var href = d.kind === 'link' ? String(d.url || '') : '';
          return '<div class="doc-row">' +
            kindIcon(d.kind) +
            '<div class="doc-main">' +
              '<div class="doc-name">' + UI.esc(d.title || d.fileName || '未命名资料') +
                (d.kind === 'link' ? ' <span class="chip">链接</span>' : ' <span class="chip">文件</span>') + '</div>' +
              '<div class="doc-meta">' + UI.esc(meta.join(' · ')) + '</div>' +
            '</div>' +
            '<div class="doc-ops">' +
              (href
                ? '<a class="btn btn-sm" href="' + UI.esc(href) + '" target="_blank" rel="noopener">打开</a>'
                : '<button class="btn btn-sm" data-doc-open="' + d.id + '">下载</button>') +
              (opts.canEdit ? '<button class="asg-x" data-doc-del="' + d.id + '" title="删除">×</button>' : '') +
            '</div>' +
          '</div>';
        }).join('') + '</div>';

    return '<div class="doc-block" data-doclist="' + UI.esc(opts.key) + '">' + rows +
      (opts.canEdit
        ? '<div class="doc-actions"><button class="btn btn-sm" data-doc-add="' + UI.esc(opts.key) + '">+ ' +
          UI.esc(opts.addText || '归档资料') + '</button></div>'
        : '') +
    '</div>';
  }

  // 绑定：opts = { key, canEdit, onAdd(doc), onRemove(doc) }
  function bind(root, opts) {
    var box = UI.$('[data-doclist="' + opts.key + '"]', root);
    if (!box) return;

    var addBtn = UI.$('[data-doc-add]', box);
    if (addBtn && opts.canEdit) {
      addBtn.addEventListener('click', function () {
        openAddModal({
          title: opts.addTitle || '归档资料',
          hint: opts.addHint || '',
          accept: opts.accept || '',
          onSave: function (doc) { opts.onAdd(doc); }
        });
      });
    }

    UI.$$('[data-doc-del]', box).forEach(function (b) {
      b.addEventListener('click', function () {
        var item = (opts.items || []).filter(function (x) { return x.id === b.dataset.docDel; })[0];
        if (!item) return;
        if (!confirm('删除「' + (item.title || item.fileName || '这份资料') + '」？')) return;
        opts.onRemove(item);
      });
    });

    UI.$$('[data-doc-open]', box).forEach(function (b) {
      b.addEventListener('click', function () {
        var item = (opts.items || []).filter(function (x) { return x.id === b.dataset.docOpen; })[0];
        if (!item) return;
        if (!FS) { UI.toast('文件组件未加载', true); return; }
        FS.download(item.fid, item.fileName || item.title).catch(function (e) {
          UI.toast(e.message || '下载失败', true);
        });
      });
    });
  }

  // 新增资料弹窗：既能填链接，也能选文件
  function openAddModal(opts) {
    var accept = opts.accept || '.doc,.docx,.pdf,.txt,.md,.ppt,.pptx,.xls,.xlsx,.png,.jpg,.jpeg,.webp';
    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.innerHTML = '<div class="modal">' +
      '<h2>' + UI.esc(opts.title || '归档资料') + '</h2>' +
      (opts.hint ? '<div class="list-sub" style="margin:-14px 0 16px;">' + UI.esc(opts.hint) + '</div>' : '') +
      '<div class="doc-tabs">' +
        '<button class="doc-tab on" data-mode="link">链接（飞书文档 / 视频）</button>' +
        '<button class="doc-tab" data-mode="file">上传文件</button>' +
      '</div>' +
      '<div class="doc-pane" data-pane="link">' +
        '<div class="form-row"><label>资料名称</label><input type="text" id="dm-title" placeholder="如：联赛章程 / 模辩录像"></div>' +
        '<div class="form-row"><label>链接地址</label><input type="text" id="dm-url" placeholder="https://xxx.feishu.cn/docx/… 或视频链接"></div>' +
      '</div>' +
      '<div class="doc-pane" data-pane="file" style="display:none;">' +
        '<div class="form-row"><label>选择文件</label>' +
          '<input type="file" id="dm-file" accept="' + UI.esc(accept) + '"></div>' +
        '<div class="list-sub" id="dm-file-hint">文件保存在这台设备的浏览器里（IndexedDB），换设备或清缓存后需要重新上传。单个建议不超过 20MB。</div>' +
      '</div>' +
      '<div class="modal-ops">' +
        '<button class="btn" id="dm-cancel">取消</button>' +
        '<button class="btn btn-primary" id="dm-save">归档</button>' +
      '</div>' +
    '</div>';
    document.body.appendChild(mask);
    function close() { mask.remove(); }

    var mode = 'link';
    UI.$$('.doc-tab', mask).forEach(function (t) {
      t.addEventListener('click', function () {
        mode = t.dataset.mode;
        UI.$$('.doc-tab', mask).forEach(function (x) { x.classList.toggle('on', x === t); });
        UI.$$('.doc-pane', mask).forEach(function (p) {
          p.style.display = p.dataset.pane === mode ? '' : 'none';
        });
      });
    });

    UI.$('#dm-cancel', mask).addEventListener('click', close);
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });

    UI.$('#dm-save', mask).addEventListener('click', function () {
      if (mode === 'link') {
        var title = UI.$('#dm-title', mask).value.trim();
        var url = UI.$('#dm-url', mask).value.trim();
        if (!isUrl(url)) { UI.toast('请填一个完整的链接（http 或 https 开头）', true); return; }
        close();
        opts.onSave({ kind: 'link', title: title || url, url: url });
        return;
      }

      var file = UI.$('#dm-file', mask).files && UI.$('#dm-file', mask).files[0];
      if (!file) { UI.toast('先选一个文件', true); return; }
      if (file.size > 20 * 1024 * 1024) {
        UI.toast('文件超过 20MB，建议改成飞书 / 网盘链接再归档', true);
        return;
      }
      if (!FS) { UI.toast('文件组件未加载', true); return; }

      var btn = UI.$('#dm-save', mask);
      btn.disabled = true;
      btn.textContent = '保存中…';
      FS.put(file).then(function (fid) {
        close();
        opts.onSave({
          kind: 'file',
          title: file.name,
          fileName: file.name,
          size: file.size,
          fid: fid,
          url: ''
        });
      }).catch(function (e) {
        btn.disabled = false;
        btn.textContent = '归档';
        UI.toast('保存失败：' + (e.message || '未知错误'), true);
      });
    });
  }

  global.DocLib = { list: list, bind: bind, openAddModal: openAddModal, sizeText: sizeText };
})(window);
