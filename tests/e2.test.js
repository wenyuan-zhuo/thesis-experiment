import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CSV_HEADERS,
  buildCsv,
  checkCodeAgainstRecords,
  computeStats,
  hasSubmittedSession,
} from '../js/core/admin.js';
import {
  assignOnServer,
  checkCodeOnServer,
  fetchRecordsForAdmin,
  getPendingQueue,
  getSubmissions,
  isLocalMode,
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

test('19. BACKEND_URL 为空时自动进入本地模拟模式', () => {
  assert.equal(isLocalMode({ backendUrl: '' }), true);
  assert.equal(isLocalMode({ backendUrl: '   ' }), true);
  assert.equal(isLocalMode({ backendUrl: 'https://script.google.com/macros/s/demo/exec' }), false);
});

test('20. 重复提交判定：同编号同次返回已存在，不同次允许', () => {
  const recs = [{ session: 1, anonymousCode: 'AB23CD' }];
  assert.equal(hasSubmittedSession(recs, 'ab23cd', 1), true);
  assert.equal(hasSubmittedSession(recs, 'AB23CD', 2), false);
  assert.equal(hasSubmittedSession(recs, 'ZZ99YY', 1), false);
});

test('21. checkCode：编号不存在时拒绝', () => {
  const res = checkCodeAgainstRecords([], 'AB23CD');
  assert.equal(res.valid, false);
  assert.equal(res.reason, 'not_found');
});

test('22. checkCode：存在第一次且未做第二次时通过并返回延迟卷别', () => {
  const recs = [
    {
      session: 1,
      anonymousCode: 'AB23CD',
      assignment: { cell: 'full_BA', group: 'full', formOrder: 'BA', immediateForm: 'B', delayedForm: 'A' },
    },
  ];
  const res = checkCodeAgainstRecords(recs, 'ab23cd');
  assert.equal(res.valid, true);
  assert.equal(res.delayedForm, 'A');
});

test('23. checkCode：已完成第二次时拒绝重复作答', () => {
  const recs = [
    { session: 1, anonymousCode: 'AB23CD', assignment: { cell: 'full_AB', delayedForm: 'B' } },
    { session: 2, anonymousCode: 'AB23CD', assignment: { cell: 'full_AB', delayedForm: 'B' } },
  ];
  const res = checkCodeAgainstRecords(recs, 'AB23CD');
  assert.equal(res.valid, false);
  assert.equal(res.reason, 'already_completed');
});

test('24. computeStats 正确统计第一次人数、第二次人数与四格分布（去重）', () => {
  const recs = [
    { session: 1, anonymousCode: 'AAA111', assignment: { cell: 'full_AB' } },
    { session: 1, anonymousCode: 'AAA111', assignment: { cell: 'full_AB' } }, // 重复行不重复计
    { session: 1, anonymousCode: 'BBB222', assignment: { cell: 'step_BA' } },
    { session: 2, anonymousCode: 'AAA111', assignment: { cell: 'full_AB' } },
  ];
  const stats = computeStats(recs, 3);
  assert.equal(stats.session1Count, 2);
  assert.equal(stats.session2Count, 1);
  assert.deepEqual(stats.cellCounts, { full_AB: 1, full_BA: 0, step_AB: 0, step_BA: 1 });
  assert.equal(stats.pendingCount, 3);
});

test('25. buildCsv 带 UTF-8 BOM、表头齐全并正确转义逗号与引号', () => {
  const csv = buildCsv([
    {
      session: 1,
      anonymousCode: 'AB23CD',
      assignment: { cell: 'full_AB', group: 'full', formOrder: 'AB', immediateForm: 'A', delayedForm: 'B' },
      globalJol: 72,
      continueChoice: 'self_review',
      visibility: { hideCount: 1, hiddenTotalMs: 2500 },
      note: '含,逗号和"引号"',
    },
  ]);
  assert.ok(csv.startsWith('\uFEFF'));
  const firstLine = csv.slice(1).split('\r\n')[0];
  assert.equal(firstLine, CSV_HEADERS.join(','));
  assert.ok(csv.includes('\\""引号\\""'));
});

test('26. 本地模拟模式下重复 submit1 只保留首次记录', async () => {
  const storage = createMemoryStorage();
  const r1 = await submitSession(
    { session: 1, anonymousCode: 'CD45EF', assignment: { cell: 'full_AB' }, globalJol: 50 },
    { storage, backendUrl: '' }
  );
  const r2 = await submitSession(
    { session: 1, anonymousCode: 'CD45EF', assignment: { cell: 'full_AB' }, globalJol: 99 },
    { storage, backendUrl: '' }
  );
  assert.equal(r1.ok, true);
  assert.equal(r1.duplicate, false);
  assert.equal(r2.ok, true);
  assert.equal(r2.duplicate, true);
  const saved = getSubmissions(storage);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].globalJol, 50);
});

test('27. assignOnServer 远端成功时使用 text/plain POST 并保存服务端分组', async () => {
  const storage = createMemoryStorage();
  let captured = null;
  const mockFetch = async (url, opts) => {
    captured = { url, opts };
    return {
      ok: true,
      json: async () => ({
        ok: true,
        anonymousCode: 'SR23VP',
        cell: 'step_AB',
        group: 'step',
        groupLabel: '分步提示组',
        formOrder: 'AB',
        immediateForm: 'A',
        delayedForm: 'B',
      }),
    };
  };
  const res = await assignOnServer({
    storage,
    backendUrl: 'https://script.google.com/macros/s/demo/exec',
    fetchFn: mockFetch,
  });
  assert.equal(res.mode, 'remote');
  assert.equal(res.anonymousCode, 'SR23VP');
  assert.equal(res.assignment.assignedOffline, false);
  assert.equal(captured.opts.headers['Content-Type'], 'text/plain;charset=utf-8');
});

test('28. assignOnServer 远端失败时回退本地随机并标记 assignedOffline=true', async () => {
  const storage = createMemoryStorage();
  const res = await assignOnServer({
    storage,
    backendUrl: 'https://script.google.com/macros/s/demo/exec',
    fetchFn: async () => {
      throw new Error('network down');
    },
  });
  assert.equal(res.ok, true);
  assert.equal(res.mode, 'local');
  assert.equal(res.fallback, true);
  assert.equal(res.assignment.assignedOffline, true);
  assert.match(res.anonymousCode, /^[A-Z0-9]{6}$/);
});

test('29. submitSession 远端失败时保留本机待重试队列不丢数据', async () => {
  const storage = createMemoryStorage();
  const res = await submitSession(
    { session: 2, anonymousCode: 'SR23VP', delayedGlobalJol: 61 },
    {
      storage,
      backendUrl: 'https://script.google.com/macros/s/demo/exec',
      fetchFn: async () => {
        throw new Error('timeout');
      },
    }
  );
  assert.equal(res.ok, false);
  assert.equal(res.queued, true);
  assert.equal(getPendingQueue(storage).length, 1);
});

test('30. checkCodeOnServer 与 fetchRecordsForAdmin 在本地模式下正常工作', async () => {
  const storage = createMemoryStorage();
  await submitSession(
    { session: 1, anonymousCode: 'MN56PQ', assignment: { cell: 'full_BA', delayedForm: 'A' } },
    { storage, backendUrl: '' }
  );
  const check = await checkCodeOnServer('mn56pq', { storage, backendUrl: '' });
  assert.equal(check.valid, true);
  assert.equal(check.delayedForm, 'A');

  const statsRes = await fetchRecordsForAdmin({ storage, backendUrl: '' });
  assert.equal(statsRes.ok, true);
  assert.equal(statsRes.mode, 'local');
  assert.equal(statsRes.records.length, 1);
});
