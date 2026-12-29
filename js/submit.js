// 数据提交与后端对接层（E2）
// 当 BACKEND_URL 为空时，自动走本机模拟模式，方便离线测试。
// 对接 Google Apps Script 时，前端用 text/plain 内容类型发 JSON 字符串，避免跨域预检。

import { CONFIG } from './config.js';
import { assignBalancedCell, createEmptyCellCounts, generateAnonymousCode } from './core/random.js';
import { checkCodeAgainstRecords, hasSubmittedSession } from './core/admin.js';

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

function getBackendUrl(options = {}) {
  const url = options.backendUrl !== undefined ? options.backendUrl : CONFIG.BACKEND_URL;
  return String(url || '').trim();
}

export function isLocalMode(options = {}) {
  return !getBackendUrl(options);
}

async function postToBackend(bodyObj, options = {}) {
  const url = getBackendUrl(options);
  const fetchFn = options.fetchFn || (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) {
    throw new Error('当前环境不支持网络请求');
  }
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), options.timeoutMs || 8000) : null;
  let res;
  try {
    res = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(bodyObj),
      ...(ctrl ? { signal: ctrl.signal } : {}),
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return await res.json();
}

function queuePayload(storage, envelope) {
  const queue = getPendingQueue(storage);
  const exists = queue.some((item) => item.recordId === envelope.recordId);
  if (!exists) {
    queue.push(envelope);
    writeJson(storage, STORAGE_KEYS.pendingQueue, queue);
  }
}

function dequeuePayload(storage, recordId) {
  const queue = getPendingQueue(storage).filter((item) => item.recordId !== recordId);
  writeJson(storage, STORAGE_KEYS.pendingQueue, queue);
}

export async function assignOnServer(options = {}) {
  const storage = options.storage || getDefaultStorage();

  // 若配置了真实后端，优先向服务端请求四格平衡分组与唯一编号
  if (!isLocalMode(options) && !options.simulateOffline) {
    try {
      const data = await postToBackend({ action: 'assign' }, options);
      if (data && data.ok && data.anonymousCode && data.cell) {
        const assignment = {
          cell: data.cell,
          group: data.group,
          groupLabel: data.groupLabel || (data.group === 'step' ? '分步提示组' : '完整解析组'),
          formOrder: data.formOrder,
          immediateForm: data.immediateForm,
          delayedForm: data.delayedForm,
          assignedOffline: false,
        };
        writeJson(storage, STORAGE_KEYS.assignment, assignment);
        return { ok: true, mode: 'remote', assignment, anonymousCode: data.anonymousCode };
      }
    } catch {
      // 请求失败时回退到本地随机，并明确标记 assignedOffline
    }
  }

  const counts = readJson(storage, STORAGE_KEYS.cellCounts, createEmptyCellCounts());
  const usedCodes = readJson(storage, STORAGE_KEYS.usedCodes, []);
  const { assignment: rawAssignment, updatedCounts } = assignBalancedCell(counts);
  const anonymousCode = generateAnonymousCode(usedCodes);
  const assignment = {
    ...rawAssignment,
    assignedOffline: !isLocalMode(options),
  };
  usedCodes.push(anonymousCode);
  writeJson(storage, STORAGE_KEYS.usedCodes, usedCodes);
  writeJson(storage, STORAGE_KEYS.cellCounts, updatedCounts);
  writeJson(storage, STORAGE_KEYS.assignment, assignment);

  return {
    ok: true,
    mode: 'local',
    fallback: !isLocalMode(options),
    assignment,
    anonymousCode,
  };
}

export async function checkCodeOnServer(rawCode, options = {}) {
  const storage = options.storage || getDefaultStorage();
  const code = String(rawCode || '').trim().toUpperCase();

  if (isLocalMode(options)) {
    const records = getSubmissions(storage);
    const localCheck = checkCodeAgainstRecords(records, code);
    return { mode: 'local', ...localCheck };
  }

  if (options.simulateOffline || (typeof navigator !== 'undefined' && navigator && navigator.onLine === false)) {
    return {
      mode: 'remote',
      valid: false,
      reason: 'offline',
      message: '当前没有网络，暂时无法校验编号，请联网后再试。',
    };
  }

  try {
    const data = await postToBackend({ action: 'checkCode', anonymousCode: code }, options);
    return { mode: 'remote', ...data };
  } catch {
    return {
      mode: 'remote',
      valid: false,
      reason: 'network_error',
      message: '暂时连不上表格后端，请稍后再试。',
    };
  }
}

export async function submitSession(payload, options = {}) {
  const storage = options.storage || getDefaultStorage();
  const sessionNum = Number(payload.session) === 2 ? 2 : 1;
  const action = sessionNum === 2 ? 'submit2' : 'submit1';
  const isOffline =
    options.simulateOffline === true ||
    (typeof navigator !== 'undefined' && navigator && navigator.onLine === false);
  const recordId = payload.recordId || `rec_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const envelope = {
    recordId,
    savedAt: new Date().toISOString(),
    ...payload,
    session: sessionNum,
  };

  if (options.simulateFailure === true || isOffline) {
    queuePayload(storage, envelope);
    return {
      ok: false,
      queued: true,
      mode: isLocalMode(options) ? 'local' : 'remote',
      recordId,
      error: isOffline
        ? '当前没有网络，记录已保存在本机，联网后可点“重试提交”。'
        : '提交没有成功，记录已保存在本机，可以点“重试提交”。',
    };
  }

  // 本地模拟模式（BACKEND_URL 为空）
  if (isLocalMode(options)) {
    const submissions = getSubmissions(storage);
    if (hasSubmittedSession(submissions, envelope.anonymousCode, sessionNum)) {
      dequeuePayload(storage, recordId);
      return {
        ok: true,
        duplicate: true,
        queued: false,
        mode: 'local',
        recordId,
        message: '已提交过，保留首次记录。',
      };
    }
    submissions.push(envelope);
    writeJson(storage, STORAGE_KEYS.submissions, submissions);
    dequeuePayload(storage, recordId);
    if (typeof console !== 'undefined' && typeof console.info === 'function') {
      console.info('[E2 submitSession local]', envelope);
    }
    return { ok: true, duplicate: false, queued: false, mode: 'local', recordId };
  }

  // 真实 Google Apps Script 后端模式
  try {
    const data = await postToBackend({ action, payload: envelope }, options);
    if (data && data.ok) {
      // 同时在本地留一份成功副本，方便本机离线回查
      const submissions = getSubmissions(storage);
      if (!hasSubmittedSession(submissions, envelope.anonymousCode, sessionNum)) {
        submissions.push(envelope);
        writeJson(storage, STORAGE_KEYS.submissions, submissions);
      }
      dequeuePayload(storage, recordId);
      return {
        ok: true,
        duplicate: Boolean(data.duplicate),
        queued: false,
        mode: 'remote',
        recordId,
        message: data.message || '',
      };
    }
    queuePayload(storage, envelope);
    return {
      ok: false,
      queued: true,
      mode: 'remote',
      recordId,
      error: data?.message || '服务端返回异常，记录已保留在本机，请稍后重试。',
    };
  } catch {
    queuePayload(storage, envelope);
    return {
      ok: false,
      queued: true,
      mode: 'remote',
      recordId,
      error: '连不上后端，记录已保留在本机，稍后点“重试提交”即可。',
    };
  }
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

export async function fetchRecordsForAdmin(options = {}) {
  const storage = options.storage || getDefaultStorage();
  if (isLocalMode(options)) {
    return { ok: true, mode: 'local', records: getSubmissions(storage) };
  }
  try {
    const data = await postToBackend({ action: 'stats', adminToken: options.adminToken || '' }, options);
    if (data && data.ok && Array.isArray(data.records)) {
      return { ok: true, mode: 'remote', records: data.records };
    }
    return { ok: false, mode: 'remote', error: '拉取统计失败，当前改为显示本机已存记录。', records: getSubmissions(storage) };
  } catch {
    return { ok: false, mode: 'remote', error: '暂时连不上后端，当前显示本机已存记录。', records: getSubmissions(storage) };
  }
}
