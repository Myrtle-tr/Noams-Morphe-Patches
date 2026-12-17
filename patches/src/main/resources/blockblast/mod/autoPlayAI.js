function st() {
    var storage = bb.module('Storage');
    return storage && storage.storage;
}

function touch() {
    var mod = bb.module('BlocksProducerTouch');
    return window.Cinst && mod && mod.default ? window.Cinst(mod.default) : null;
}

function emptyBoard() {
    return Array.from({ length: 8 }, function () { return [-1, -1, -1, -1, -1, -1, -1, -1]; });
}

function setBoard(board) {
    var storage = st(), mod = bb.module('Board');
    var component = window.Cinst && mod && mod.default && window.Cinst(mod.default);
    if (!bb.isClassic() || !storage || !component) throw new Error('Classic board is not active');
    storage.setItem('classFaceBlocks', board);
    component.setState({ boards: board, isFirstRender: false });
}

bb.feature('autoPlayAI', {
    title: 'Auto-Play AI & Cheats',
    settings: [
        { key: 'enabled', type: 'toggle', label: 'Oto-Oynayan AI', def: false, note: 'En iyi hamleleri hesaplayip otomatik oynar' },
        { key: 'delay', type: 'number', label: 'AI Hamle Hizi (ms)', def: 350, min: 100, max: 2000, step: 50, note: 'Hamleler arasi bekleme suresi' },
        { key: 'godMode', type: 'toggle', label: 'Olumsuzluk (Oto Temizle)', def: false, note: 'Tahtada yer kalmayinca otomatik temizler' },
        { key: 'keepCombo', type: 'toggle', label: 'Kombo Koruma', def: false, note: 'Kombo sayacinin sifirlanmasini engeller' },
        { key: 'scoreMult', type: 'number', label: 'Ekstra Puan Carpani', def: 1, min: 1, max: 100, step: 1, note: 'Kazanilan puani carpar' },
        { key: 'clearNow', type: 'action', button: 'Temizle', label: 'Tahtayi Simdi Temizle', note: 'Tum bloklari aninda siler', run: function () {
            setBoard(emptyBoard());
            bb.ui.close();
        }},
        { key: 'reroll', type: 'action', button: 'Yenile', label: 'Eldeki Taslari Degistir', note: 'Mevcut 3 tasi yeniler', run: function () {
            var t = [1, 2, 3].map(function () { return Math.floor(Math.random() * 25) + 1; });
            var s = st();
            if (!bb.isClassic() || !s) throw new Error('Classic game is not active');
            var colors = s.getItem('classColorLists', [1, 4, 2]);
            s.setItem('classProducerBlocks', t);
            s.setItem('classBlockLists', t);
            var tc = touch(), mod = bb.module('BlocksProducer'), item = tc && tc.blocksProducerContainer &&
                mod && mod.default && tc.blocksProducerContainer.getComponentInChildren(mod.default);
            if (!item) throw new Error('BlocksProducer component is not active');
            item.setState({ producerBlocks: t, colors: colors, itemsColors: undefined });
            bb.ui.close();
        }}
    ],
    start: function () {
        var busy = false;
        var sh = function () {
            var config = bb.module('BinaryConfig');
            return config && config.BlockShapeMap;
        };
        var isFree = function (v) { return v === -1 || v === 10; };
        function getCells(id) {
            var shapes = sh(), s = shapes && shapes[id], out = [];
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
            var shapes = sh();
            if (!shapes) return null;
            var seq = bb.traySolver && bb.traySolver.solve(b, tray, shapes);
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
            var s = st(), tc = touch();
            if (!s || !tc) throw new Error('Classic producer is not active');
            var tray = s.getItem('classProducerBlocks', [-1, -1, -1]);
            var b = s.getItem('classFaceBlocks', null);
            var id = tray[m.idx];
            if (!b || !id || id <= 0) return;
            var producerMod = bb.module('BlocksProducer');
            var itemMod = bb.module('BlocksProducerItem');
            var producer = tc.blocksProducerContainer && producerMod && producerMod.default &&
                tc.blocksProducerContainer.getComponentInChildren(producerMod.default);
            if (!producer || !itemMod || !itemMod.default) throw new Error('Classic producer items are not ready');
            var item = null, itemComponent = null;
            producer.blocksContainer.children.some(function (child) {
                var component = child.getComponent(itemMod.default);
                if (component && component.state && component.state.index === m.idx && component.state.id === id && child.opacity !== 0) {
                    item = child;
                    itemComponent = component;
                    return true;
                }
                return false;
            });
            if (!item || !itemComponent) throw new Error('Could not find the selected tray piece');
            var rendererMod = bb.module('BoardRendererInfo');
            var boardInfoMod = bb.module('BoardInfo');
            var renderer = rendererMod && rendererMod.boardRendererInfo;
            var boardInfo = boardInfoMod && boardInfoMod.boardInfo;
            if (!renderer || !boardInfo || !renderer.blocks || !renderer.shaderBlockSprites) {
                throw new Error('Classic board renderer is not ready');
            }
            tc.resetTouchData();
            tc._faceBlocks = boardInfo.faceBlocks;
            tc._blocks = renderer.blocks;
            tc._transposeBlocks = renderer.transposeBlocks;
            tc._shaders = renderer.shaderBlockSprites;
            tc._producerBlocks = tray.slice();
            tc._selectIndex = m.idx;
            tc._selectItem = item;
            tc._color = itemComponent.state.color;
            tc._touchStartTime = Date.now();
            tc._canSnap = true;
            var col = tc._color || 1, shd = {};
            getCells(id).forEach(function (p) { var rr = m.row + p[0], cc = m.col + p[1]; (shd[rr] = shd[rr] || {})[cc] = col; });
            tc._showShaders = shd;
            var se = tc.computeEliminate();
            tc._rowsEffect = se.rowsEffect; tc._colsEffect = se.colsEffect; tc._eliminateCols = se.cols; tc._eliminateRows = se.rows;
            tc._canEliminateShaders = tc.mergeEliminateShaders(tc.computeCanEliminateShaders('ROW', se.rows), tc.computeCanEliminateShaders('COL', se.cols));
            tc.onAfterTouchEnd({}, item);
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
            if (busy || !st() || !bb.isClassic()) return;
            var b = st().getItem('classFaceBlocks', null), tray = st().getItem('classProducerBlocks', [-1, -1, -1]);
            if (!b || !Array.isArray(tray) || tray.length !== 3 || !tray.some(function (id) { return id > 0; })) return;
            var move = findBest(b, tray);
            if (!move) {
                if (bb.get('autoPlayAI', 'godMode')) {
                    try {
                        setBoard(emptyBoard());
                    } catch (e) {
                        bb.log('autoPlayAI board clear failed:', e, e && e.stack);
                    }
                }
                return;
            }
            if (!bb.get('autoPlayAI', 'enabled')) return;
            busy = true;
            setTimeout(function () {
                try {
                    play(move);
                } catch (e) {
                    bb.log('autoPlayAI move failed:', e, e && e.stack);
                }
                busy = false;
            }, Math.max(100, Number(bb.get('autoPlayAI', 'delay')) || 350));
        }, 120);
    }
});
