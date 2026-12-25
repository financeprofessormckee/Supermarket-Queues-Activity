'use strict';
const assert = require('node:assert/strict');
const M = require('../js/model.js');
const A = require('../js/analysis.js');
let checks = 0;
function equal(actual, expected) { assert.deepEqual(actual, expected); checks++; }
function close(actual, expected) { assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`); checks++; }
function drain(params) {
  let state = M.start(params);
  const limit = params.horizon + 38 + 33 * state.shoppers.length;
  while (!M.finished(state) && state.tick < limit) state = M.advanceMany(state, 200);
  assert.ok(M.finished(state)); return state;
}

// Hand-calculated ledger deliberately uses different completion orders in the stores.
function shopper(id, arrival, items, searchTime, travel, start, search) {
  return { id, arrival, items, source: 0, lane: 0, search, searchTime, travel,
    join: arrival + searchTime + travel, start, end: start + items + 3 };
}
const manual = M.start(M.initial()); manual.tick = 599;
manual.baseline.completed = [shopper(4, 3, 2, 0, 3, 16, false), shopper(3, 2, 30, 0, 3, 9, false),
  shopper(1, 0, 1, 0, 3, 3, false), shopper(2, 1, 10, 0, 3, 6, false)];
manual.experiment.completed = [shopper(2, 1, 10, 0, 4, 10, false), shopper(1, 0, 1, 2, 3, 5, true),
  shopper(4, 3, 2, 0, 3, 6, false), shopper(3, 2, 30, 4, 3, 9, true)];
manual.baseline.admitted = manual.experiment.admitted = 4;
const original = JSON.stringify(manual), result = A.result(manual);
equal(A.pairs(manual).map(r => [r.id, r.delta]), [[1, 2], [2, 4], [3, 0], [4, -10]]);
equal(result.baseline, { count: 4, mean: 20.75, median: 18, p90: 40, max: 40 });
equal(result.experiment, { count: 4, mean: 19.75, median: 15.5, p90: 40, max: 40 });
equal([result.faster, result.same, result.slower], [1, 1, 2]);
equal(result.delta, { search: 1.5, travel: .25, wait: -2.75, service: 0, total: -1 });
equal(A.result(manual, 'search').baseline.mean, 23.5);
equal(A.result(manual, 'search').experiment.mean, 24.5);
equal(A.result(manual, 'nonsearch').delta.total, -3);
equal(A.result(manual, 'eligible').count, 3);
equal(A.result(manual, 'ineligible').count, 1);
equal(JSON.stringify(manual), original);
equal(A.result(M.start(M.initial())), null);
assert.throws(() => A.trial(M.start(M.initial())), /Drain/); checks++;
assert.throws(() => A.comparisonCSV(M.start(M.initial())), /Finish/); checks++;
equal(A.distribution([]), { count: 0, mean: null, median: null, p90: null, max: null });
equal(A.distribution([10, 2, 8, 4, 6]).median, 6);
equal(A.distribution(Array.from({ length: 10 }, (_, i) => i + 1)).p90, 9);
equal(A.seedFor(2147483647, 0), 2147483647);
equal(A.seedFor(2147483647, 1), 1);
equal(A.seedFor(1, 11), 12);
assert.throws(() => A.seedFor(0, 1), RangeError); checks++;
assert.throws(() => A.seedFor(1, -1), RangeError); checks++;
const mixed = [{ seed: 1, count: 1, delta: -2 }, { seed: 2, count: 999, delta: 4 }, { seed: 3, count: 0, delta: null }];
equal(A.trialsSummary(mixed), { count: 2, empty: 1, mean: 1, min: -2, max: 4, faster: 1, same: 0, slower: 1 });
equal(A.trialsSummary([]).mean, null);
const empty = drain({ ...M.initial(), arrival: 0 });
equal(A.result(empty).count, 0);
equal(A.result(empty).delta.total, null);
equal(A.trial(empty).delta, null);

// Check exact CSV values by parsing its quoted numeric/boolean fields.
function parseCSV(text) { return text.trim().split('\r\n').map(line => line.split(',').map(cell => cell.slice(1, -1).replace(/""/g, '"'))); }
let csv = parseCSV(A.comparisonCSV(manual));
equal(csv.length, 5);
const columns = csv[0], first = csv[1];
equal(first[columns.indexOf('shopper_id')], '1');
equal(first[columns.indexOf('baseline_total')], '7');
equal(first[columns.indexOf('experiment_total')], '9');
equal(first[columns.indexOf('experiment_minus_baseline')], '2');
equal(first[columns.indexOf('seed')], String(manual.params.seed));
equal(parseCSV(A.comparisonCSV(empty)).length, 1);
csv = parseCSV(A.trialsCSV(manual.params, [A.trial(manual), A.trial(empty)]));
equal(csv.length, 3); equal(csv[2].slice(-3), ['', '', '']);

// Verify matched means against a separate ID lookup and scalar arithmetic.
const trialRows = [];
for (let i = 0; i < 12; i++) {
  const state = drain({ ...M.initial(), seed: A.seedFor(M.initial().seed, i) });
  const rows = A.pairs(state), summary = A.result(state);
  let sum = 0;
  for (const e of state.experiment.completed) {
    const b = state.baseline.completed.find(s => s.id === e.id);
    sum += (e.end - e.arrival) - (b.end - b.arrival);
  }
  close(summary.delta.total, sum / state.shoppers.length);
  close(summary.delta.total, summary.delta.search + summary.delta.travel + summary.delta.wait + summary.delta.service);
  equal(summary.delta.service, 0);
  equal(summary.faster + summary.same + summary.slower, rows.length);
  equal(A.result(state, 'search').count + A.result(state, 'nonsearch').count, rows.length);
  equal(A.result(state, 'eligible').count + A.result(state, 'ineligible').count, rows.length);
  trialRows.push(A.trial(state));
}
close(A.trialsSummary(trialRows).mean, trialRows.reduce((sum, r) => sum + r.delta, 0) / 12);
const balance = drain(M.preset('balance'));
equal(A.result(balance).delta.total, 0);
equal(A.result(balance).same, balance.shoppers.length);
equal(A.result(balance).faster, 0);
equal(A.result(balance).slower, 0);
// Search-share comparison, recomputed from the completed shoppers in each drained run.
function shareRuns(params) { return A.SHARES.map(share => drain(Object.assign({}, params, { share }))); }
for (const id of ['cheap', 'costly', 'express']) {
  const runs = shareRuns(M.preset(id)), study = A.shareSeed(runs), pooled = A.shareSummary([study]);
  const maps = runs.map(s => new Map(s.experiment.completed.map(x => [x.id, x])));
  equal(study.levels[0].searchers, 0);
  equal(study.levels[4].searchers, runs[4].shoppers.length);
  study.steps.forEach((step, i) => {
    let switched = 0, switchedCount = 0, others = 0, dropped = 0;
    for (const [key, now] of maps[i + 1]) {
      const was = maps[i].get(key), change = (now.end - now.arrival) - (was.end - was.arrival);
      if (was.search && !now.search) dropped++;
      if (!was.search && now.search) { switched += change; switchedCount++; } else others += change;
    }
    equal(dropped, 0);
    equal(step.switched, { count: switchedCount, sum: switched });
    equal(step.others, { count: maps[i].size - switchedCount, sum: others });
    close(pooled.steps[i].all.mean, pooled.levels[i + 1].mean - pooled.levels[i].mean);
  });
  assert.throws(() => A.shareSeed(runs.slice(0, 4))); checks++;
  assert.throws(() => A.shareSeed(runs.slice().reverse())); checks++;
}
const shareParams = M.preset('cheap'), mixedStreams = shareRuns(shareParams);
mixedStreams[2] = drain(Object.assign({}, shareParams, { share: 50, seed: 7 }));
assert.throws(() => A.shareSeed(mixedStreams)); checks++;
assert.throws(() => A.shareSeed(A.SHARES.map(share => M.start(Object.assign({}, shareParams, { share }))))); checks++;
const noShoppers = A.shareSummary([A.shareSeed(shareRuns(Object.assign({}, shareParams, { arrival: 0 })))]);
equal(noShoppers.count, 0);
equal(noShoppers.best, []);
equal(noShoppers.levels[0].mean, null);
// Unequal seeds are pooled by shopper, not averaged seed by seed.
const handSeed = (count, sum) => ({ levels: A.SHARES.map(share => ({ share, count, searchers: 0, sum })),
  steps: A.SHARES.slice(1).map(() => ({ switched: { count: 1, sum: -4 }, others: { count: count - 1, sum: 2 } })) });
const handPooled = A.shareSummary([handSeed(2, 20), handSeed(6, 100)]);
equal(handPooled.levels[0].mean, 15);
equal(handPooled.best, A.SHARES);
equal(handPooled.steps[0].switched.mean, -4);
close(handPooled.steps[0].others.mean, 4 / 6);
equal(handPooled.steps[0].all.mean, -0.5);
console.log(JSON.stringify({ checks, failures: 0, paired_ledger: 'pass', seed_trials: trialRows.length, csv: 'pass' }));
