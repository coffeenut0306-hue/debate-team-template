// ============================================================
// 文件存储
// 文档（Word / PDF / 图片）不进 localStorage（5MB 一塞就爆），
// 统一放 IndexedDB，localStorage 里只留「文件名 + 大小」这些元数据。
// 浏览器不支持 IndexedDB 时退化成内存 Map：当次会话可用，刷新后失效。
// ============================================================
(function (global) {
  'use strict';

  var DB_NAME = 'sifang-files';
  var DB_VER = 1;
  var STORE = 'blobs';
  var dbPromise = null;
  var memory = {};          // 降级用：id -> Blob
  var useMemory = false;

  function hasIDB() {
    try { return typeof indexedDB !== 'undefined' && !!indexedDB; } catch (e) { return false; }
  }

  function openDB() {
    if (!hasIDB()) return Promise.reject(new Error('当前浏览器不支持 IndexedDB'));
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('IndexedDB 打开失败')); };
    });
    return dbPromise;
  }

  function tx(mode, fn) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(STORE, mode);
        var store = t.objectStore(STORE);
        var out;
        try { out = fn(store); } catch (e) { reject(e); return; }
        t.oncomplete = function () { resolve(out && out.result !== undefined ? out.result : out); };
        t.onerror = function () { reject(t.error || new Error('文件写入失败')); };
      });
    });
  }

  function newId() {
    return 'f-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  var FileStore = {
    available: hasIDB,

    // 存一个 Blob，返回文件 id
    put: function (blob) {
      var id = newId();
      if (!hasIDB()) {
        useMemory = true;
        memory[id] = blob;
        return Promise.resolve(id);
      }
      return tx('readwrite', function (store) { store.put(blob, id); return { result: id }; })
        .catch(function () { useMemory = true; memory[id] = blob; return id; });
    },

    // 取回 Blob（不存在返回 null）
    get: function (id) {
      if (!id) return Promise.resolve(null);
      if (useMemory || !hasIDB()) return Promise.resolve(memory[id] || null);
      return openDB().then(function (db) {
        return new Promise(function (resolve, reject) {
          var t = db.transaction(STORE, 'readonly');
          var req = t.objectStore(STORE).get(id);
          req.onsuccess = function () { resolve(req.result || null); };
          req.onerror = function () { reject(req.error); };
        });
      }).catch(function () { return memory[id] || null; });
    },

    remove: function (id) {
      if (!id) return Promise.resolve(false);
      delete memory[id];
      if (!hasIDB()) return Promise.resolve(true);
      return tx('readwrite', function (store) { store.delete(id); return { result: true }; })
        .catch(function () { return false; });
    },

    // 下载 / 预览：取回 Blob 后触发一个临时链接
    download: function (id, fileName) {
      return FileStore.get(id).then(function (blob) {
        if (!blob) {
          throw new Error('文件已不在本地缓存里（可能是换了浏览器或清理过存储），请让上传的同学重新发一份');
        }
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = fileName || 'download';
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
        return true;
      });
    },

    // 新窗口打开（图片、PDF 这类直接看更合适）
    open: function (id) {
      return FileStore.get(id).then(function (blob) {
        if (!blob) throw new Error('文件已不在本地缓存里');
        var url = URL.createObjectURL(blob);
        var w = window.open(url, '_blank');
        setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
        return !!w;
      });
    },

    // 可读的大小文案
    sizeText: function (n) {
      var b = Number(n) || 0;
      if (b < 1024) return b + ' B';
      if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
      return (b / 1024 / 1024).toFixed(1) + ' MB';
    }
  };

  global.FileStore = FileStore;
})(window);
