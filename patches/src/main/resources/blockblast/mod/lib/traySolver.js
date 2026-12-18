// Three-piece Classic solver. BinaryConfig row masks use the leftmost cell as the high bit.
// Placements clear all completed rows and columns simultaneously, just like BlocksProducerTouch.
// solve() returns a feasibility witness; plan() scores full tray sequences.
(function () {
    function boardRows(board) {
        if (!Array.isArray(board) || board.length !== 8) return null;
        var rows = [];
        for (var r = 0; r < 8; r++) {
            if (!Array.isArray(board[r]) || board[r].length !== 8) return null;
            var bits = 0;
            for (var c = 0; c < 8; c++) {
                if (typeof board[r][c] !== 'number' || !isFinite(board[r][c])) return null;
                if (board[r][c] !== -1 && board[r][c] !== 10) bits |= 1 << (7 - c);
            }
            rows.push(bits);
        }
        return rows;
    }

    function placements(shape) {
        var result = [];
        if (!shape || !shape.shape || !(shape.width > 0 && shape.width <= 8 && shape.height > 0 && shape.height <= 8)) return result;
        for (var r = 0; r <= 8 - shape.height; r++) for (var c = 0; c <= 8 - shape.width; c++) {
            result.push({ row: r, col: c, bits: shape.shape.map(function (bits) { return bits << (8 - shape.width - c); }) });
        }
        return result;
    }

    function put(rows, p) {
        for (var r = 0; r < p.bits.length; r++) if (rows[p.row + r] & p.bits[r]) return null;
        var next = rows.slice(), cols = 255;
        for (r = 0; r < p.bits.length; r++) next[p.row + r] |= p.bits[r];
        for (r = 0; r < 8; r++) cols &= next[r];
        for (r = 0; r < 8; r++) next[r] = next[r] === 255 ? 0 : next[r] & ~cols;
        return next;
    }

    function apply(rows, p) {
        for (var r = 0; r < p.bits.length; r++) if (rows[p.row + r] & p.bits[r]) return null;
        var next = rows.slice(), cols = 255, cleared = 0;
        for (r = 0; r < p.bits.length; r++) next[p.row + r] |= p.bits[r];
        for (r = 0; r < 8; r++) {
            if (next[r] === 255) cleared++;
            cols &= next[r];
        }
        for (r = 0; r < 8; r++) {
            if (next[r] === 255) next[r] = 0;
            else next[r] &= ~cols;
        }
        for (var c = 0; c < 8; c++) if (cols & (1 << c)) cleared++;
        return { rows: next, cleared: cleared };
    }

    function boardFeatures(rows) {
        var empty = 0, holes = 0, largest = 0, visited = [];
        for (var r = 0; r < 8; r++) {
            visited[r] = [];
            for (var c = 0; c < 8; c++) {
                if (!(rows[r] & (1 << c))) {
                    empty++;
                    if (r > 0 && r < 7 && c > 0 && c < 7 &&
                            (rows[r - 1] & (1 << c)) && (rows[r + 1] & (1 << c)) &&
                            (rows[r] & (1 << (c - 1))) && (rows[r] & (1 << (c + 1)))) holes++;
                }
            }
        }
        for (r = 0; r < 8; r++) for (c = 0; c < 8; c++) {
            if ((rows[r] & (1 << c)) || visited[r][c]) continue;
            var size = 0, stack = [[r, c]];
            visited[r][c] = true;
            while (stack.length) {
                var cell = stack.pop(), cr = cell[0], cc = cell[1];
                size++;
                var neighbors = [[cr - 1, cc], [cr + 1, cc], [cr, cc - 1], [cr, cc + 1]];
                for (var n = 0; n < neighbors.length; n++) {
                    var nr = neighbors[n][0], nc = neighbors[n][1];
                    if (nr < 0 || nr >= 8 || nc < 0 || nc >= 8 || visited[nr][nc] || (rows[nr] & (1 << nc))) continue;
                    visited[nr][nc] = true;
                    stack.push([nr, nc]);
                }
            }
            if (size > largest) largest = size;
        }
        var nearLines = 0, roughness = 0;
        for (r = 0; r < 8; r++) {
            var rowCount = popcount(rows[r]);
            if (rowCount >= 5 && rowCount < 8) nearLines += (rowCount - 4) / 4;
            if (r < 7) roughness += Math.abs(rowCount - popcount(rows[r + 1])) / 8;
            var colCount = 0;
            for (var rr = 0; rr < 8; rr++) if (rows[rr] & (1 << r)) colCount++;
            if (colCount >= 5 && colCount < 8) nearLines += (colCount - 4) / 4;
        }
        return [
            empty / 64,
            largest / 64,
            holes / 16,
            nearLines / 16,
            1 - roughness / 7,
        ];
    }

    function popcount(value) {
        value = value - ((value >>> 1) & 0x55);
        value = (value & 0x33) + ((value >>> 2) & 0x33);
        return (value + (value >>> 4)) & 0x0f;
    }

    function pieceMobility(rows, placementsById) {
        var count = 0, total = 0;
        Object.keys(placementsById).forEach(function (id) {
            var options = placementsById[id], fits = 0;
            for (var i = 0; i < options.length; i++) {
                var p = options[i], valid = true;
                for (var r = 0; r < p.bits.length; r++) {
                    if (rows[p.row + r] & p.bits[r]) { valid = false; break; }
                }
                if (valid) fits++;
            }
            total += Math.min(fits, 8) / 8;
            count++;
        });
        return count ? total / count : 0;
    }

    function plan(rows, tray, shapes, weights, frequencies, beamWidth) {
        weights = weights || [70, 55, -80, 18, 14];
        beamWidth = Math.max(8, Math.min(64, Number(beamWidth) || 32));
        var placementsById = Object.create(null);
        function options(id) {
            if (!placementsById[id]) placementsById[id] = placements(shapes[id]);
            return placementsById[id];
        }
        var initialSlots = [];
        tray.forEach(function (id, slot) {
            if (id > 0) {
                if (typeof id !== 'number' || id % 1 !== 0 || !shapes[id]) return;
                initialSlots.push(slot);
                options(id);
            }
        });
        if (!initialSlots.length) return null;
        var mobilityIds = [];
        if (frequencies && frequencies.length) {
            frequencies.forEach(function (entry) {
                if (entry && entry.id > 0 && entry.count > 0 && shapes[entry.id] && mobilityIds.indexOf(entry.id) < 0) {
                    mobilityIds.push(entry.id);
                    options(entry.id);
                }
            });
        }
        if (!mobilityIds.length) {
            Object.keys(shapes).forEach(function (id) {
                if (+id >= 1 && +id <= 51) {
                    mobilityIds.push(+id);
                    options(+id);
                }
            });
        }
        function evaluate(board, cleared, remaining, terminal) {
            var features = boardFeatures(board), value = cleared * 32;
            for (var i = 0; i < features.length; i++) value += features[i] * (Number(weights[i]) || 0);
            if (terminal && mobilityIds.length) {
                var mobility = pieceMobility(board, placementsById);
                if (frequencies && frequencies.length) {
                    var weighted = 0, total = 0;
                    frequencies.forEach(function (entry) {
                        if (!entry || !placementsById[entry.id] || !(entry.count > 0)) return;
                        var fit = 0, opts = placementsById[entry.id];
                        for (var j = 0; j < opts.length; j++) {
                            var p = opts[j], valid = true;
                            for (var r = 0; r < p.bits.length; r++) if (board[p.row + r] & p.bits[r]) { valid = false; break; }
                            if (valid) fit++;
                        }
                        weighted += Math.min(fit, 8) / 8 * entry.count;
                        total += entry.count;
                    });
                    if (total) mobility = weighted / total;
                }
                value += mobility * 28;
            } else if (remaining.length) {
                value += pieceMobility(board, remaining.reduce(function (map, slot) {
                    map[tray[slot]] = placementsById[tray[slot]];
                    return map;
                }, Object.create(null))) * 12;
            }
            return { value: value, features: features };
        }

        var beam = [{ rows: rows, remaining: initialSlots, moves: [], cleared: 0 }];
        var best = null;
        for (var depth = 0; depth < 3; depth++) {
            var nextBeam = [], seen = Object.create(null);
            beam.forEach(function (node) {
                var seenIds = Object.create(null);
                node.remaining.forEach(function (slot) {
                    var id = tray[slot];
                    if (seenIds[id]) return;
                    seenIds[id] = true;
                    var opts = options(id), remaining = node.remaining.filter(function (other) { return other !== slot; });
                    for (var i = 0; i < opts.length; i++) {
                        var applied = apply(node.rows, opts[i]);
                        if (!applied) continue;
                        var child = {
                            rows: applied.rows,
                            remaining: remaining,
                            moves: node.moves.concat([{ slot: slot, row: opts[i].row, col: opts[i].col }]),
                            cleared: node.cleared + applied.cleared,
                        };
                        var result = evaluate(child.rows, child.cleared, remaining, remaining.length === 0);
                        child.value = result.value;
                        child.features = result.features;
                        var key = child.rows.join(',') + '|' + remaining.map(function (s) { return tray[s]; }).sort().join(',');
                        if (seen[key]) {
                            if (seen[key].value < child.value) seen[key] = child;
                        } else seen[key] = child;
                    }
                });
            });
            nextBeam = Object.keys(seen).map(function (key) { return seen[key]; });
            nextBeam.sort(function (a, b) { return b.value - a.value; });
            if (!nextBeam.length) break;
            beam = nextBeam.slice(0, beamWidth);
            if (!best || beam[0].moves.length > best.moves.length ||
                    (beam[0].moves.length === best.moves.length && beam[0].value > best.value)) best = beam[0];
            if (beam[0].remaining.length === 0) best = beam[0];
        }
        return best && {
            moves: best.moves,
            value: best.value,
            features: best.features,
            cleared: best.cleared,
            depth: best.moves.length,
        };
    }

    function search(rows, tray, shapes) {
        var options = tray.map(function (id) { return placements(shapes[id]); });
        var failed = Object.create(null);
        function visit(board, remaining) {
            if (!remaining.length) return [];
            var key = board.join(',') + '|' + remaining.map(function (i) { return tray[i]; }).sort().join(',');
            if (failed[key]) return null;
            var seen = {};
            for (var i = 0; i < remaining.length; i++) {
                var slot = remaining[i], id = tray[slot];
                if (seen[id]) continue;
                seen[id] = true;
                var rest = remaining.slice();
                rest.splice(i, 1);
                for (var j = 0; j < options[slot].length; j++) {
                    var p = options[slot][j], next = put(board, p);
                    if (!next) continue;
                    var tail = visit(next, rest);
                    if (tail) return [{ slot: slot, row: p.row, col: p.col }].concat(tail);
                }
            }
            failed[key] = true;
            return null;
        }
        return visit(rows, [0, 1, 2]);
    }

    function full(tray) {
        return Array.isArray(tray) && tray.length === 3 && tray.every(function (id) { return typeof id === 'number' && id > 0 && id % 1 === 0; });
    }

    bb.traySolver = {
        features: function (board) {
            var rows = boardRows(board);
            return rows ? boardFeatures(rows) : null;
        },
        plan: function (board, tray, shapes, weights, frequencies, beamWidth) {
            var rows = boardRows(board);
            return rows && Array.isArray(tray) && tray.length === 3 && tray.every(function (id) {
                return typeof id === 'number' && (id <= 0 || (id % 1 === 0 && shapes[id]));
            }) ? plan(rows, tray, shapes, weights, frequencies, beamWidth) : null;
        },
        solve: function (board, tray, shapes) {
            var rows = boardRows(board);
            return rows && full(tray) ? search(rows, tray, shapes) : null;
        },
        repair: function (board, tray, shapes, random) {
            var rows = boardRows(board);
            if (!rows || !full(tray)) return null;
            var moves = search(rows, tray, shapes);
            if (moves) return { tray: tray.slice(), moves: moves, changed: false };

            // Construct a legal sequence, retaining original pieces where possible. Single cells belong to
            // the normal pool too: whenever any space remains they guarantee a next move. This is bounded
            // (three slots x the 51 normal shapes x at most 64 positions), never an unbounded random retry.
            random = random || Math.random;
            var pool = Object.keys(shapes).map(Number).filter(function (id) { return id >= 1 && id <= 51; });
            var result = [];
            moves = [];
            for (var slot = 0; slot < 3; slot++) {
                var candidates = pool.slice();
                for (var i = candidates.length - 1; i > 0; i--) {
                    var j = Math.floor(random() * (i + 1)), tmp = candidates[i];
                    candidates[i] = candidates[j]; candidates[j] = tmp;
                }
                candidates.unshift(tray[slot]);
                var found = false;
                for (i = 0; i < candidates.length && !found; i++) {
                    var options = placements(shapes[candidates[i]]), offset = Math.floor(random() * options.length);
                    for (j = 0; j < options.length; j++) {
                        var p = options[(j + offset) % options.length], next = put(rows, p);
                        if (!next) continue;
                        result.push(candidates[i]);
                        moves.push({ slot: slot, row: p.row, col: p.col });
                        rows = next;
                        found = true;
                        break;
                    }
                }
                if (!found) return null; // no physical placement exists; leave game-over handling to the game
            }
            return { tray: result, moves: moves, changed: true };
        },
    };
})();
