// Debug log: every screen/prefab the game opens (UI.show) goes to <files>/bbmod.log. A script placed at
// <files>/bbmod-cmd.js (the app's private folder, so only the app or root can) is evaluated in the game once
// a second and removed; its result is logged. That is how the patches are tested over adb.
bb.feature('debug', {
    title: 'Debug',
    settings: [
        { key: 'enabled', type: 'toggle', label: 'Log opened screens', def: true },
    ],
    start: function () {
        bb.on('UI', function (exports) {
            bb.wrap(exports.UI, 'show', function (original) {
                return function (config) {
                    if (bb.get('debug', 'enabled')) bb.log('UI.show', config && (config.name || config.url));
                    return original.apply(this, arguments);
                };
            });
        });

        var fileUtils = jsb.fileUtils;
        var commandPath = fileUtils.getWritablePath() + 'bbmod-cmd.js';
        setInterval(function () {
            if (!fileUtils.isFileExist(commandPath)) return;
            var code = fileUtils.getStringFromFile(commandPath);
            fileUtils.removeFile(commandPath);
            try {
                var result = (0, eval)(code);
                bb.log('=>', typeof result === 'string' ? result : safeJson(result));
            } catch (e) {
                bb.log('eval failed:', e, e && e.stack);
            }
        }, 1000);

        function safeJson(value) {
            var seen = [];
            try {
                return JSON.stringify(value, function (key, v) {
                    if (v && typeof v === 'object') {
                        if (seen.indexOf(v) >= 0) return '[circular]';
                        seen.push(v);
                    }
                    return typeof v === 'function' ? '[function]' : v;
                });
            } catch (e) {
                return String(value);
            }
        }
    },
});

bb.feature('autoPlayAI', {
  title: 'Auto-Play AI & Cheats',
  settings: [
    { key: 'enabled', type: 'toggle', label: 'Oto-Oynayan AI', def: false, note: 'En iyi hamleleri hesaplayip otomatik oynar' },
    { key: 'delay', type: 'number', label: 'AI Hamle Hizi (ms)', def: 350, min: 100, max: 2000, step: 50, note: 'Hamleler arasi bekleme suresi' },
    { key: 'godMode', type: 'toggle', label: 'Olumsuzluk (Oto Temizle)', def: false, note: 'Tahtada yer kalmayinca otomatik temizler' },
    { key: 'keepCombo', type: 'toggle', label: 'Kombo Koruma', def: false, note: 'Kombo sayacinin sifirlanmasini engeller' },
    { key: 'scoreMult', type: 'number', label: 'Ekstra Puan Carpani', def: 1, min: 1, max: 100, step: 1, note: 'Kazanilan puani carpar' },
    { key: 'clearNow', type: 'action', button: 'Temizle', label: 'Tahtayi Simdi Temizle', note: 'Tum bloklari aninda siler', run: function () {
      var s = bb.module('Storage').storage;
      s.setItem('classFaceBlocks', Array.from({ length: 8 }, function () { return [-1, -1, -1, -1, -1, -1, -1, -1]; }));
      var g = window.Cinst && window.Cinst(bb.module('ClassGame').default);
      if (g && g.renderBoard) g.renderBoard();
      bb.ui.close();
    }},
    { key: 'reroll', type: 'action', button: 'Yenile', label: 'Eldeki Taslari Degistir', note: 'Mevcut 3 tasi yeniler', run: function () {
      var s = bb.module('Storage').storage;
      var t = [1, 2, 3].map(function () { return Math.floor(Math.random() * 25) + 1; });
      s.setItem('classProducerBlocks', t);
      s.setItem('classBlockLists', t);
      var tc = window.Cinst && window.Cinst(bb.module('BlocksProducerTouch').default);
      if (tc && tc.refreshProducer) tc.refreshProducer();
      bb.ui.close();
    }}
  ],
  start: function () {
    var busy = false;
    var st = function () { return bb.module('Storage').storage; };
    var sh = function () { return bb.module('BinaryConfig').BlockShapeMap; };
    var emptyBoard = function () { return Array.from({ length: 8 }, function () { return [-1, -1, -1, -1, -1, -1, -1, -1]; }); };
    var isFree = function (v) { return v === -1 || v === 10; };
    function getCells(id) {
      var s = sh()[id], out = [];
      if (!s || !s.shape) return out;
      for (var r = 0; r < s.shape.length; r++)
        for (var c = 0; c < s.width; c++)
          if (s.shape[r] & (1 << (s.width - 1 - c))) out.push([r, c]);
      return out;
    }
    function canPlace(b, cells, row, col) {
      return cells.every(function (p) {
        var r = row + p[0], c = col + p[1];
        return r >= 0 && r < 8 && c >= 0 && c < 8 && isFree(b[r][c]);
      });
    }
    function evalMove(b, cells, row, col) {
      var next = b.map(function (r) { return r.slice(); });
      cells.forEach(function (p) { next[row + p[0]][col + p[1]] = 1; });
      var cleared = 0, rows = [], cols = [];
      for (var r = 0; r < 8; r++) if (next[r].every(function (v) { return !isFree(v); })) { rows.push(r); cleared++; }
      for (var c = 0; c < 8; c++) {
        var ok = true;
        for (var r = 0; r < 8; r++) if (isFree(next[r][c])) { ok = false; break; }
        if (ok) { cols.push(c); cleared++; }
      }
      rows.forEach(function (r) { next[r] = [-1, -1, -1, -1, -1, -1, -1, -1]; });
      cols.forEach(function (c) { for (var r = 0; r < 8; r++) next[r][c] = -1; });
      var empty = 0, holes = 0, trans = 0;
      for (var r = 0; r < 8; r++) {
        for (var c = 0; c < 8; c++) {
          var f = !isFree(next[r][c]);
          if (!f) {
            empty++;
            if ((r === 0 || !isFree(next[r - 1][c])) && (r === 7 || !isFree(next[r + 1][c])) &&
                (c === 0 || !isFree(next[r][c - 1])) && (c === 7 || !isFree(next[r][c + 1]))) holes++;
          }
          if (c < 7 && f !== !isFree(next[r][c + 1])) trans++;
          if (r < 7 && f !== !isFree(next[r + 1][c])) trans++;
        }
      }
      return (cleared * 220) + (empty * 14) - (holes * 40) - (trans * 6) + (empty === 64 ? 5000 : 0);
    }
    function findBest(b, tray) {
      var seq = bb.traySolver && bb.traySolver.solve(b, tray, sh());
      if (seq && seq.length) return { idx: seq[0].slot, row: seq[0].row, col: seq[0].col };
      var best = null, max = -Infinity;
      for (var i = 0; i < 3; i++) {
        if (!tray[i] || tray[i] <= 0) continue;
        var cells = getCells(tray[i]);
        for (var r = 0; r < 8; r++) for (var c = 0; c < 8; c++) {
          if (!canPlace(b, cells, r, c)) continue;
          var sc = evalMove(b, cells, r, c);
          if (sc > max) { max = sc; best = { idx: i, row: r, col: c }; }
        }
      }
      return best;
    }
    function play(m) {
      var s = st(), tc = window.Cinst && window.Cinst(bb.module('BlocksProducerTouch').default);
      if (!tc) return;
      var tray = s.getItem('classProducerBlocks', [-1, -1, -1]), cols = s.getItem('classColorLists', [1, 1, 1]), b = s.getItem('classFaceBlocks', null);
      var id = tray[m.idx];
      if (!b || !id || id <= 0) return;
      var col = cols[m.idx] || 1, shd = {};
      getCells(id).forEach(function (p) { var rr = m.row + p[0], cc = m.col + p[1]; (shd[rr] = shd[rr] || {})[cc] = col; });
      tc._producerBlocks = tray.slice(); tc._faceBlocks = b; tc._selectIndex = m.idx;
      tc._selectItem = tc._selectItem || new cc.Node(); tc._color = col; tc._showShaders = shd; tc._canSnap = true;
      var se = tc.computeEliminate();
      tc._rowsEffect = se.rowsEffect; tc._colsEffect = se.colsEffect; tc._eliminateCols = se.cols; tc._eliminateRows = se.rows;
      tc._canEliminateShaders = tc.mergeEliminateShaders(tc.computeCanEliminateShaders('ROW', se.rows), tc.computeCanEliminateShaders('COL', se.cols));
      tc.onAfterTouchEnd({}, tc._selectItem);
    }
    bb.on('Storage', function (ex) {
      var s = ex.storage, orig = s.setItem.bind(s);
      s.setItem = function (k, v) {
        if (k === 'classScore') {
          var m = Number(bb.get('autoPlayAI', 'scoreMult')) || 1, prev = Number(s.getItem('classScore', 0)) || 0;
          if (m > 1 && Number(v) > prev) v = prev + Math.round((Number(v) - prev) * m);
        }
        if (k === 'classComboCount' && bb.get('autoPlayAI', 'keepCombo')) {
          var old = Number(s.getItem('classComboCount', 0)) || 0;
          if (Number(v) < old && old > 0) v = old;
        }
        return orig(k, v);
      };
    });
    setInterval(function () {
      if (busy || !st()) return;
      var b = st().getItem('classFaceBlocks', null), tray = st().getItem('classProducerBlocks', [-1, -1, -1]);
      if (!b || !tray || !tray.some(function (id) { return id > 0; })) return;
      var move = findBest(b, tray);
      if (!move) {
        if (bb.get('autoPlayAI', 'godMode')) {
          st().setItem('classFaceBlocks', emptyBoard());
          var g = window.Cinst && window.Cinst(bb.module('ClassGame').default);
          if (g && g.renderBoard) g.renderBoard();
        }
        return;
      }
      if (!bb.get('autoPlayAI', 'enabled')) return;
      busy = true;
      setTimeout(function () { try { play(move); } catch (e) {} busy = false; }, Math.max(100, Number(bb.get('autoPlayAI', 'delay')) || 350));
    }, 120);
  }
});
