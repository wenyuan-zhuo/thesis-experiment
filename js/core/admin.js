// 管理页与后端共用的纯函数：重复提交判定、编号校验、四格统计与 CSV 导出

import { createEmptyCellCounts } from './random.js';

export function hasSubmittedSession(records = [], anonymousCode, sessionNum) {
  const code = String(anonymousCode || '').trim().toUpperCase();
  if (!code) return false;
  return records.some(
    (r) =>
      String(r?.anonymousCode || '').trim().toUpperCase() === code &&
      Number(r?.session) === Number(sessionNum)
  );
}

export function checkCodeAgainstRecords(records = [], rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    return { valid: false, reason: 'invalid_format', message: '请输入 6 位字母或数字组成的匿名编号。' };
  }
  const s1 = records.find(
    (r) =>
      String(r?.anonymousCode || '').trim().toUpperCase() === code &&
      Number(r?.session) === 1
  );
  if (!s1) {
    return { valid: false, reason: 'not_found', message: '没查到这个编号的第一次记录，请检查有没有输错。' };
  }
  const hasS2 = hasSubmittedSession(records, code, 2);
  if (hasS2) {
    return { valid: false, reason: 'already_completed', message: '这个编号已经完成过第二次了。' };
  }
  const assignment = s1.assignment || {};
  return {
    valid: true,
    anonymousCode: code,
    delayedForm: assignment.delayedForm || 'B',
    assignment,
  };
}

export function computeStats(records = [], pendingCount = 0) {
  const s1Codes = new Set();
  const s2Codes = new Set();
  const cellCounts = createEmptyCellCounts();

  for (const r of records) {
    const code = String(r?.anonymousCode || '').trim().toUpperCase();
    if (!code) continue;
    if (Number(r?.session) === 1 && !s1Codes.has(code)) {
      s1Codes.add(code);
      const cell = r?.assignment?.cell;
      if (cell && cell in cellCounts) {
        cellCounts[cell] += 1;
      }
    } else if (Number(r?.session) === 2 && !s2Codes.has(code)) {
      s2Codes.add(code);
    }
  }

  return {
    session1Count: s1Codes.size,
    session2Count: s2Codes.size,
    cellCounts,
    totalRows: records.length,
    pendingCount: Number(pendingCount) || 0,
  };
}

function escapeCsvCell(value) {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export const CSV_HEADERS = [
  'session',
  'anonymousCode',
  'cell',
  'group',
  'formOrder',
  'immediateForm',
  'delayedForm',
  'assignedOffline',
  'globalJol',
  'continueChoice',
  'hideCount',
  'hiddenTotalMs',
  'finishedAt',
  'rawPayloadJson',
];

export function buildCsv(records = []) {
  const lines = [CSV_HEADERS.join(',')];
  for (const r of records) {
    const assignment = r?.assignment || {};
    const vis = r?.visibility || {};
    const globalJol = Number(r?.session) === 2 ? r?.delayedGlobalJol : r?.globalJol;
    const row = [
      r?.session ?? '',
      r?.anonymousCode ?? '',
      assignment.cell ?? '',
      assignment.group ?? '',
      assignment.formOrder ?? '',
      assignment.immediateForm ?? '',
      assignment.delayedForm ?? '',
      assignment.assignedOffline ? 'true' : 'false',
      globalJol ?? '',
      Number(r?.session) === 1 ? r?.continueChoice ?? '' : '',
      vis.hideCount ?? 0,
      vis.hiddenTotalMs ?? 0,
      r?.finishedAt ?? '',
      JSON.stringify(r || {}),
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }
  // 带 UTF-8 BOM，方便 Excel 直接双击打开不乱码
  return `\uFEFF${lines.join('\r\n')}`;
}
