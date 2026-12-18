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
        { key: 'enabled', type: 'toggle', label: 'Oto-Oynayan AI', def: false, note: 'Uc tasi birlikte planlar; hamleleri ve tas dagilimini cihazda ogrenir' },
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
        var busy = false, awaitingState = false, beforeMoveKey = '', responseDeadline = 0, retryAfter = 0;
        var cachedKey = '', cachedMove = null, pendingLearning = null;
        var modelKey = 'autoPlayAILearningV1';
        var baseWeights = [70, 55, -80, 18, 14];
        var model = { adjustments: [0, 0, 0, 0, 0], games: 0, samples: 0, pieces: Array(52).fill(0) };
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
        function parseModel(value) {
            if (typeof value === 'string') {
                try { value = JSON.parse(value); } catch (e) { return; }
            }
            if (!value || !Array.isArray(value.adjustments) || value.adjustments.length !== 5 ||
                    !Array.isArray(value.pieces) || value.pieces.length !== 52) return;
            model = {
                adjustments: value.adjustments.map(function (n) { return Math.max(-25, Math.min(25, Number(n) || 0)); }),
                games: Math.max(0, Number(value.games) || 0),
                samples: Math.max(0, Number(value.samples) || 0),
                pieces: value.pieces.map(function (n) { return Math.max(0, Math.min(100000, Math.floor(Number(n) || 0))); }),
            };
        }
        function saveModel(storage) {
            try { storage.setItem(modelKey, model); }
            catch (e) { bb.log('autoPlayAI learning save failed:', e); }
        }
        function valueOf(features) {
            if (!features) return 0;
            return features.reduce(function (sum, feature, i) {
                return sum + feature * (baseWeights[i] + model.adjustments[i]);
            }, 0);
        }
        function learn(features, reward, nextFeatures, terminal, storage) {
            if (!features) return;
            var delta = Math.max(-100, Math.min(100, reward + (terminal ? 0 : 0.75 * valueOf(nextFeatures)) - valueOf(features)));
            for (var i = 0; i < model.adjustments.length; i++) {
                model.adjustments[i] = Math.max(-25, Math.min(25, model.adjustments[i] + 0.015 * delta * features[i]));
            }
            saveModel(storage);
        }
        function frequencyTable() {
            var result = [];
            for (var id = 1; id <= 51; id++) result.push({ id: id, count: model.pieces[id] + 2 });
            return result;
        }
        function stateKey(board, tray) {
            return board.map(function (row) { return row.join(','); }).join(';') + '|' + tray.join(',');
        }
        function recordTray(value, storage) {
            if (!Array.isArray(value) || value.length !== 3 || !value.every(function (id) {
                return Number.isInteger(id) && id > 0 && id <= 51;
            })) {
                recordTray.lastSignature = '';
                cachedKey = '';
                return;
            }
            var signature = value.join(',');
            if (signature === recordTray.lastSignature) return;
            recordTray.lastSignature = signature;
            value.forEach(function (id) { model.pieces[id] = Math.min(100000, model.pieces[id] + 1); });
            model.samples++;
            saveModel(storage);
            cachedKey = '';
        }
        function findBest(b, tray) {
            var shapes = sh();
            if (!shapes || !bb.traySolver || !bb.traySolver.plan) return null;
            var key = stateKey(b, tray) + '|' + model.adjustments.join(',') + '|' + model.samples;
            if (key === cachedKey) return cachedMove;
            var weights = baseWeights.map(function (weight, i) { return weight + model.adjustments[i]; });
            var result = bb.traySolver.plan(b, tray, shapes, weights, frequencyTable(), 32);
            cachedKey = key;
            cachedMove = result && result.moves.length ? {
                idx: result.moves[0].slot,
                row: result.moves[0].row,
                col: result.moves[0].col,
                depth: result.depth,
            } : null;
            return cachedMove;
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
            parseModel(s.getItem(modelKey, null));
            s.setItem = function (k, v) {
                if (k === 'classProducerBlocks') recordTray(v, s);
                if (k === 'classScore') {
                    var rawScore = Number(v), prev = Number(s.getItem('classScore', 0)) || 0;
                    if (pendingLearning && rawScore >= pendingLearning.score) {
                        var nextFeatures = bb.traySolver && bb.traySolver.features(s.getItem('classFaceBlocks', null));
                        learn(pendingLearning.features, (rawScore - pendingLearning.score) / 5, nextFeatures, false, s);
                        pendingLearning = null;
                    }
                    var m = Number(bb.get('autoPlayAI', 'scoreMult')) || 1;
                    if (m > 1 && rawScore > prev) v = prev + Math.round((rawScore - prev) * m);
                }
                if (k === 'classLastScore') {
                    if (pendingLearning) {
                        var finalScore = Number(v) || 0;
                        learn(pendingLearning.features, (finalScore - pendingLearning.score) / 5, null, true, s);
                        pendingLearning = null;
                    }
                    model.games++;
                    saveModel(s);
                }
                if (k === 'classComboCount' && bb.get('autoPlayAI', 'keepCombo')) {
                    var old = Number(s.getItem('classComboCount', 0)) || 0;
                    if (Number(v) < old && old > 0) v = old;
                }
                return orig(k, v);
            };
        });
        setInterval(function () {
            if (!st() || !bb.isClassic()) return;
            if (busy && awaitingState) {
                var currentBoard = st().getItem('classFaceBlocks', null);
                var currentTray = st().getItem('classProducerBlocks', [-1, -1, -1]);
                if (currentBoard && Array.isArray(currentTray) && stateKey(currentBoard, currentTray) !== beforeMoveKey) {
                    busy = false;
                    awaitingState = false;
                    cachedKey = '';
                } else if (Date.now() >= responseDeadline) {
                    busy = false;
                    awaitingState = false;
                    pendingLearning = null;
                    retryAfter = Date.now() + 500;
                    bb.log('autoPlayAI move timed out waiting for board/tray update');
                }
            }
            if (busy || Date.now() < retryAfter) return;
            if (!bb.get('autoPlayAI', 'enabled') && !bb.get('autoPlayAI', 'godMode')) return;
            var b = st().getItem('classFaceBlocks', null), tray = st().getItem('classProducerBlocks', [-1, -1, -1]);
            if (!b || !Array.isArray(tray) || tray.length !== 3 ||
                    !tray.some(function (id) { return id > 0; }) ||
                    !tray.every(function (id) { return id <= 0 || (Number.isInteger(id) && sh() && sh()[id]); })) return;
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
            var plannedKey = stateKey(b, tray);
            busy = true;
            setTimeout(function () {
                try {
                    var latestBoard = st().getItem('classFaceBlocks', null);
                    var latestTray = st().getItem('classProducerBlocks', [-1, -1, -1]);
                    if (!latestBoard || !Array.isArray(latestTray) || stateKey(latestBoard, latestTray) !== plannedKey) {
                        busy = false;
                        return;
                    }
                    pendingLearning = {
                        features: bb.traySolver && bb.traySolver.features(b),
                        score: Number(st().getItem('classScore', 0)) || 0,
                    };
                    play(move);
                    beforeMoveKey = plannedKey;
                    awaitingState = true;
                    responseDeadline = Date.now() + 4000;
                } catch (e) {
                    pendingLearning = null;
                    busy = false;
                    awaitingState = false;
                    retryAfter = Date.now() + 500;
                    bb.log('autoPlayAI move failed:', e, e && e.stack);
                }
            }, Math.max(100, Number(bb.get('autoPlayAI', 'delay')) || 350));
        }, 120);
    }
});
