import test from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../js/config.js';
import {
  FOUR_CELLS,
  assignBalancedCell,
  createEmptyCellCounts,
  generateAnonymousCode,
  normalizeAnonymousCode,
} from '../js/core/random.js';
import {
  S1_STEPS,
  S2_STEPS,
  computeDwellWarning,
  createInitialState,
  getNextStep,
  getStepProgressLabel,
  recordVisibilityTransition,
  restoreDraft,
  serializeDraft,
  validateJol,
} from '../js/core/flow.js';
import {
  getPendingQueue,
  getSubmissions,
  retryPendingSubmissions,
  submitSession,
} from '../js/submit.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test('1. 四格定义完整且即时/延迟卷互斥', () => {
  assert.equal(FOUR_CELLS.length, 4);
  for (const c of FOUR_CELLS) {
    assert.notEqual(c.immediateForm, c.delayedForm);
    assert.ok(['full', 'step'].includes(c.group));
    assert.ok(['AB', 'BA'].includes(c.formOrder));
  }
});

test('2. 四格平衡随机分配连续 40 次后四格人数完全相等', () => {
  let counts = createEmptyCellCounts();
  let seed = 0.13;
  const rng = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  for (let i = 0; i < 40; i += 1) {
    const res = assignBalancedCell(counts, rng);
    counts = res.updatedCounts;
  }
  assert.deepEqual(counts, { full_AB: 10, full_BA: 10, step_AB: 10, step_BA: 10 });
});

test('3. 四格平衡随机优先补齐人数最少的格子', () => {
  const res = assignBalancedCell({ full_AB: 3, full_BA: 3, step_AB: 3, step_BA: 2 }, () => 0);
  assert.equal(res.cell, 'step_BA');
  assert.equal(res.updatedCounts.step_BA, 3);
});

test('4. 匿名编号生成为 6 位字母数字且不含易混淆字符', () => {
  const code = generateAnonymousCode([], () => 0.42);
  assert.match(code, /^[A-Z0-9]{6}$/);
  assert.equal(/[01OI]/.test(code), false);
});

test('5. 匿名编号生成避开已有编号保持唯一性', () => {
  const existing = [];
  for (let i = 0; i < 100; i += 1) {
    const code = generateAnonymousCode(existing);
    assert.equal(existing.includes(code), false);
    existing.push(code);
  }
  assert.equal(new Set(existing).size, 100);
});

test('6. 匿名编号格式校验与大小写归一', () => {
  const ok = normalizeAnonymousCode(' ab23cd ');
  assert.equal(ok.valid, true);
  assert.equal(ok.code, 'AB23CD');
  assert.equal(normalizeAnonymousCode('123').valid, false);
  assert.equal(normalizeAnonymousCode('AB-123').valid, false);
});

test('7. 第一次流程状态机顺序正确', () => {
  assert.deepEqual(S1_STEPS, [
    's1_entry',
    's1_baseline',
    's1_learning',
    's1_global_jol',
    's1_manipulation',
    's1_immediate_test',
    's1_continue_choice',
    's1_done',
  ]);
  assert.equal(getNextStep(1, 's1_entry'), 's1_baseline');
  assert.equal(getNextStep(1, 's1_learning'), 's1_global_jol');
  assert.equal(getNextStep(1, 's1_done'), 's1_done');
});

test('8. 第二次流程状态机顺序正确', () => {
  assert.deepEqual(S2_STEPS, ['s2_code', 's2_delayed_test', 's2_global_jol', 's2_done']);
  assert.equal(getNextStep(2, 's2_code'), 's2_delayed_test');
  assert.equal(getNextStep(2, 's2_delayed_test'), 's2_global_jol');
  assert.equal(getNextStep(2, 's2_global_jol'), 's2_done');
});

test('9. 进度标签显示正确', () => {
  const s1 = createInitialState(1);
  assert.equal(getStepProgressLabel(s1), '第一次 1/8');
  const s2 = createInitialState(2);
  assert.equal(getStepProgressLabel(s2), '第二次 1/4');
});

test('10. JOL 滑杆范围校验（0 和 100 边界通过）', () => {
  assert.deepEqual(validateJol(0), { valid: true, value: 0, message: '' });
  assert.deepEqual(validateJol(55.4), { valid: true, value: 55, message: '' });
  assert.deepEqual(validateJol(100), { valid: true, value: 100, message: '' });
});

test('11. JOL 滑杆越界或空值被拒绝', () => {
  assert.equal(validateJol(null).valid, false);
  assert.equal(validateJol('').valid, false);
  assert.equal(validateJol(-1).valid, false);
  assert.equal(validateJol(101).valid, false);
  assert.equal(validateJol(NaN).valid, false);
});

test('12. 最短停留提示：过快提醒但不强制拦截', () => {
  const fast = computeDwellWarning(1800, 5);
  assert.equal(fast.tooFast, true);
  assert.equal(fast.remainingSeconds, 4);
  const ok = computeDwellWarning(5000, 5);
  assert.equal(ok.tooFast, false);
});

test('13. 切后台/切标签次数与总时长统计准确', () => {
  let vis = { hideCount: 0, hiddenTotalMs: 0, lastHiddenAt: null };
  vis = recordVisibilityTransition(vis, true, 1000);
  vis = recordVisibilityTransition(vis, false, 4500);
  vis = recordVisibilityTransition(vis, true, 10000);
  vis = recordVisibilityTransition(vis, false, 12000);
  assert.equal(vis.hideCount, 2);
  assert.equal(vis.hiddenTotalMs, 5500);
  assert.equal(vis.lastHiddenAt, null);
});

test('14. 草稿序列化与恢复保持进度和分组不变', () => {
  const assignment = {
    cell: 'step_BA',
    group: 'step',
    formOrder: 'BA',
    immediateForm: 'B',
    delayedForm: 'A',
  };
  const s = createInitialState(1, assignment);
  s.step = 's1_learning';
  s.learningIndex = 3;
  s.learningPhase = 'explanation';
  s.learningStepShown = 2;
  const restored = restoreDraft(serializeDraft(s));
  assert.equal(restored.step, 's1_learning');
  assert.equal(restored.learningIndex, 3);
  assert.equal(restored.learningStepShown, 2);
  assert.equal(restored.assignment.cell, 'step_BA');
});

test('15. 损坏草稿安全回退为 null', () => {
  assert.equal(restoreDraft('{bad json'), null);
  assert.equal(restoreDraft({ session: 9, step: 'unknown' }), null);
});

test('16. 本地提交成功写入记录列表', async () => {
  const storage = createMemoryStorage();
  const res = await submitSession(
    { session: 1, anonymousCode: 'AB23CD', globalJol: 66 },
    { storage }
  );
  assert.equal(res.ok, true);
  assert.equal(res.queued, false);
  assert.equal(getSubmissions(storage).length, 1);
  assert.equal(getPendingQueue(storage).length, 0);
});

test('17. 断网或提交失败保留本机待重试队列，不丢数据，重试后清空队列', async () => {
  const storage = createMemoryStorage();
  const failRes = await submitSession(
    { session: 1, anonymousCode: 'XY78KL', globalJol: 80 },
    { storage, simulateOffline: true }
  );
  assert.equal(failRes.ok, false);
  assert.equal(failRes.queued, true);
  assert.equal(getPendingQueue(storage).length, 1);
  assert.equal(getSubmissions(storage).length, 0);

  const retries = await retryPendingSubmissions({ storage });
  assert.equal(retries.length, 1);
  assert.equal(retries[0].ok, true);
  assert.equal(getPendingQueue(storage).length, 0);
  assert.equal(getSubmissions(storage).length, 1);
});

test('18. 示例材料配置齐全：基线3、学习6、操纵检查10、A/B卷各10、续学三选一', () => {
  assert.equal(CONFIG.baselineItems.length, 3);
  assert.equal(CONFIG.learningItems.length, 6);
  assert.equal(CONFIG.manipulationCheckItems.length, 10);
  assert.equal(CONFIG.testBankA.length, 10);
  assert.equal(CONFIG.testBankB.length, 10);
  assert.equal(CONFIG.continueChoices.length, 3);
});
