// 数据提交层：E1 本步只做本机模拟（保存 + 控制台打印），预留 submitSession(payload) 供下一步接后端。
// 断网或提交失败时会把待提交记录留在草稿队列，支持稍后重试，不丢数据。

export const STORAGE_KEYS = {
  draft: 'e1_draft_v1',
  assignment: 'e1_assignment_v1',
  cellCounts: 'e1_cell_counts_v1',
  submissions: 'e1_submissions_v1',
  pendingQueue: 'e1_pending_queue_v1',
  completedS1: 'e1_completed_s1_v1',
  usedCodes: 'e1_used_codes_v1',
};

function getDefaultStorage() {
  if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
    return globalThis.localStorage;
  }
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

export function readJson(storage, key, fallback) {
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function writeJson(storage, key, value) {
  storage.setItem(key, JSON.stringify(value));
}

export function loadDraft(storage = getDefaultStorage()) {
  return readJson(storage, STORAGE_KEYS.draft, null);
}

export function saveDraft(state, storage = getDefaultStorage()) {
  writeJson(storage, STORAGE_KEYS.draft, { ...state, updatedAt: Date.now() });
}

export function clearDraft(storage = getDefaultStorage()) {
  storage.removeItem(STORAGE_KEYS.draft);
}

export function getPendingQueue(storage = getDefaultStorage()) {
  const q = readJson(storage, STORAGE_KEYS.pendingQueue, []);
  return Array.isArray(q) ? q : [];
}

export function getSubmissions(storage = getDefaultStorage()) {
  const list = readJson(storage, STORAGE_KEYS.submissions, []);
  return Array.isArray(list) ? list : [];
}

export async function submitSession(payload, options = {}) {
  const storage = options.storage || getDefaultStorage();
  const isOffline =
    options.simulateOffline === true ||
    (typeof navigator !== 'undefined' && navigator && navigator.onLine === false);
  const recordId = payload.recordId || `rec_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const envelope = {
    recordId,
    savedAt: new Date().toISOString(),
    ...payload,
  };

  if (options.simulateFailure === true || isOffline) {
    const queue = getPendingQueue(storage);
    const exists = queue.some((item) => item.recordId === recordId);
    if (!exists) {
      queue.push(envelope);
      writeJson(storage, STORAGE_KEYS.pendingQueue, queue);
    }
    return {
      ok: false,
      queued: true,
      mode: 'local',
      recordId,
      error: isOffline ? '当前没有网络，记录已保存在本机，联网后可点“重试提交”。' : '提交没有成功，记录已保存在本机，可以点“重试提交”。',
    };
  }

  // 若配置了远端地址且提供 fetch，可在下一步切换真实后端；当前 E1 默认本地模拟。
  const submissions = getSubmissions(storage);
  submissions.push(envelope);
  writeJson(storage, STORAGE_KEYS.submissions, submissions);

  // 若该记录原本在待重试队列中，提交成功后移除
  const queue = getPendingQueue(storage).filter((item) => item.recordId !== recordId);
  writeJson(storage, STORAGE_KEYS.pendingQueue, queue);

  if (typeof console !== 'undefined' && typeof console.info === 'function') {
    console.info('[E1 submitSession local]', envelope);
  }
  return {
    ok: true,
    queued: false,
    mode: 'local',
    recordId,
  };
}

export async function retryPendingSubmissions(options = {}) {
  const storage = options.storage || getDefaultStorage();
  const queue = getPendingQueue(storage);
  const results = [];
  for (const item of queue) {
    const res = await submitSession(item, { ...options, storage });
    results.push(res);
  }
  return results;
}
