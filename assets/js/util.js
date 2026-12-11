// ============================================================
// 通用工具
// ============================================================
(function (global) {
  'use strict';

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  // 履历允许粘贴 HTML，渲染前先过一遍：去脚本/样式/内嵌框架，去 on* 事件与 javascript: 链接
  function sanitizeHtml(html) {
    var box = document.createElement('div');
    box.innerHTML = String(html == null ? '' : html);
    ['script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'form', 'input', 'button'].forEach(function (tag) {
      Array.prototype.slice.call(box.querySelectorAll(tag)).forEach(function (n) { n.remove(); });
    });
    Array.prototype.slice.call(box.querySelectorAll('*')).forEach(function (n) {
      Array.prototype.slice.call(n.attributes).forEach(function (a) {
        var name = a.name.toLowerCase();
        var val = String(a.value || '').toLowerCase().replace(/\s/g, '');
        if (name.indexOf('on') === 0 || name === 'srcdoc') n.removeAttribute(a.name);
        if ((name === 'href' || name === 'src') && val.indexOf('javascript:') === 0) n.removeAttribute(a.name);
      });
    });
    return box.innerHTML;
  }

  // 持方/状态配色：一律引用 CSS 变量，白天/黑夜切换时自动跟随
  var SIDE_COLOR = { '正': 'var(--primary)', '反': 'var(--blue)', '双': 'var(--ink-2)' };
  var STATUS_COLOR = {
    '待报时间': 'var(--status-pending)',
    '待确认': 'var(--status-pending)',
    '已确认': 'var(--green)',
    '已完成': 'var(--ink-2)'
  };

  // Toast
  function toast(msg, isErr) {
    var box = $('#toast-box');
    if (!box) return;
    var t = document.createElement('div');
    t.className = 'toast' + (isErr ? ' err' : '');
    t.textContent = msg;
    box.appendChild(t);
    setTimeout(function () {
      t.style.opacity = '0';
      t.style.transition = 'opacity 0.3s';
      setTimeout(function () { t.remove(); }, 320);
    }, 2200);
  }

  // 时间格式化
  function today() {
    var d = new Date();
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  global.UI = { $: $, $$: $$, esc: esc, sanitizeHtml: sanitizeHtml, SIDE_COLOR: SIDE_COLOR, STATUS_COLOR: STATUS_COLOR, toast: toast, today: today };
})(window);
