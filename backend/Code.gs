// Google Apps Script 后端（绑定 Google 表格使用）
// 部署为 Web 应用：执行身份=我，谁可以访问=任何人
// 前端用 Content-Type: text/plain;charset=utf-8 发送 JSON 字符串，避免浏览器跨域预检。

var SHEET_CONFIG = 'config';
var SHEET_DATA = 'data';
var CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
var FOUR_CELLS = [
  { cell: 'full_AB', group: 'full', groupLabel: '完整解析组', formOrder: 'AB', immediateForm: 'A', delayedForm: 'B' },
  { cell: 'full_BA', group: 'full', groupLabel: '完整解析组', formOrder: 'BA', immediateForm: 'B', delayedForm: 'A' },
  { cell: 'step_AB', group: 'step', groupLabel: '分步提示组', formOrder: 'AB', immediateForm: 'A', delayedForm: 'B' },
  { cell: 'step_BA', group: 'step', groupLabel: '分步提示组', formOrder: 'BA', immediateForm: 'B', delayedForm: 'A' },
];

var DATA_HEADERS = [
  'serverTime',
  'session',
  'anonymousCode',
  'cell',
  'group',
  'formOrder',
  'immediateForm',
  'delayedForm',
  'assignedOffline',
  'startedAt',
  'finishedAt',
  'globalJol',
  'continueChoice',
  'hideCount',
  'hiddenTotalMs',
  'baselineJson',
  'learningJson',
  'manipulationJson',
  'testJson',
  'rawPayloadJson',
];

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function getOrCreateSheet(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    if (headers && headers.length > 0) {
      sheet.appendRow(headers);
    }
  } else if (headers && headers.length > 0 && sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
  }
  return sheet;
}

function readCellCounts(configSheet) {
  var counts = { full_AB: 0, full_BA: 0, step_AB: 0, step_BA: 0 };
  var rowMap = {};
  var lastRow = configSheet.getLastRow();
  if (lastRow >= 2) {
    var vals = configSheet.getRange(2, 1, lastRow - 1, 2).getValues();
    for (var i = 0; i < vals.length; i++) {
      var key = String(vals[i][0] || '').trim();
      var num = Number(vals[i][1]);
      if (key in counts) {
        counts[key] = isNaN(num) ? 0 : num;
        rowMap[key] = i + 2;
      }
    }
  }
  return { counts: counts, rowMap: rowMap };
}

function writeCellCount(configSheet, rowMap, cell, newValue) {
  if (rowMap[cell]) {
    configSheet.getRange(rowMap[cell], 2).setValue(newValue);
  } else {
    configSheet.appendRow([cell, newValue]);
  }
}

function readExistingCodes(dataSheet, configSheet) {
  var used = {};
  var dataLast = dataSheet.getLastRow();
  if (dataLast >= 2) {
    var codes = dataSheet.getRange(2, 3, dataLast - 1, 1).getValues();
    for (var i = 0; i < codes.length; i++) {
      var c = String(codes[i][0] || '').trim().toUpperCase();
      if (c) used[c] = true;
    }
  }
  var cfgLast = configSheet.getLastRow();
  if (cfgLast >= 2) {
    var rows = configSheet.getRange(2, 1, cfgLast - 1, 2).getValues();
    for (var j = 0; j < rows.length; j++) {
      if (String(rows[j][0] || '').trim() === 'assignedCode') {
        var ac = String(rows[j][1] || '').trim().toUpperCase();
        if (ac) used[ac] = true;
      }
    }
  }
  return used;
}

function generateUniqueCode(usedMap) {
  for (var attempt = 0; attempt < 500; attempt++) {
    var code = '';
    for (var i = 0; i < 6; i++) {
      var idx = Math.floor(Math.random() * CODE_ALPHABET.length);
      code += CODE_ALPHABET.charAt(idx);
    }
    if (!usedMap[code]) return code;
  }
  throw new Error('Cannot generate unique code');
}

function readAllDataRows(dataSheet) {
  var lastRow = dataSheet.getLastRow();
  if (lastRow < 2) return [];
  var values = dataSheet.getRange(2, 1, lastRow - 1, DATA_HEADERS.length).getValues();
  var out = [];
  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    out.push({
      serverTime: row[0],
      session: Number(row[1]),
      anonymousCode: String(row[2] || '').trim().toUpperCase(),
      cell: String(row[3] || ''),
      group: String(row[4] || ''),
      formOrder: String(row[5] || ''),
      immediateForm: String(row[6] || ''),
      delayedForm: String(row[7] || ''),
      assignedOffline: row[8] === true || String(row[8]) === 'true',
      startedAt: row[9],
      finishedAt: row[10],
      globalJol: row[11],
      continueChoice: row[12],
      hideCount: Number(row[13]) || 0,
      hiddenTotalMs: Number(row[14]) || 0,
      rawPayloadJson: String(row[19] || ''),
    });
  }
  return out;
}

function handleAssign(ss) {
  var configSheet = getOrCreateSheet(ss, SHEET_CONFIG, ['key', 'value']);
  var dataSheet = getOrCreateSheet(ss, SHEET_DATA, DATA_HEADERS);
  var info = readCellCounts(configSheet);
  var counts = info.counts;

  var minVal = Infinity;
  for (var i = 0; i < FOUR_CELLS.length; i++) {
    var c = counts[FOUR_CELLS[i].cell] || 0;
    if (c < minVal) minVal = c;
  }
  var candidates = [];
  for (var j = 0; j < FOUR_CELLS.length; j++) {
    var def = FOUR_CELLS[j];
    if ((counts[def.cell] || 0) === minVal) candidates.push(def);
  }
  var chosen = candidates[Math.floor(Math.random() * candidates.length)];
  var nextCount = (counts[chosen.cell] || 0) + 1;
  writeCellCount(configSheet, info.rowMap, chosen.cell, nextCount);

  var usedMap = readExistingCodes(dataSheet, configSheet);
  var code = generateUniqueCode(usedMap);
  configSheet.appendRow(['assignedCode', code]);

  return {
    ok: true,
    action: 'assign',
    anonymousCode: code,
    cell: chosen.cell,
    group: chosen.group,
    groupLabel: chosen.groupLabel,
    formOrder: chosen.formOrder,
    immediateForm: chosen.immediateForm,
    delayedForm: chosen.delayedForm,
  };
}

function handleSubmit(ss, sessionNum, payload) {
  var dataSheet = getOrCreateSheet(ss, SHEET_DATA, DATA_HEADERS);
  var code = String(payload.anonymousCode || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    return { ok: false, error: 'invalid_code', message: '匿名编号格式不对' };
  }

  var existingRows = readAllDataRows(dataSheet);
  for (var i = 0; i < existingRows.length; i++) {
    if (existingRows[i].anonymousCode === code && existingRows[i].session === sessionNum) {
      return {
        ok: true,
        duplicate: true,
        status: 'already_submitted',
        message: '已提交，保留首次记录',
        anonymousCode: code,
        session: sessionNum,
      };
    }
  }

  var assignment = payload.assignment || {};
  var vis = payload.visibility || {};
  var testPayload = sessionNum === 1 ? payload.immediateAnswers || [] : payload.delayedAnswers || [];
  var globalJol = sessionNum === 1 ? payload.globalJol : payload.delayedGlobalJol;

  dataSheet.appendRow([
    new Date().toISOString(),
    sessionNum,
    code,
    assignment.cell || '',
    assignment.group || '',
    assignment.formOrder || '',
    assignment.immediateForm || '',
    assignment.delayedForm || '',
    assignment.assignedOffline ? 'true' : 'false',
    payload.startedAt || '',
    payload.finishedAt || '',
    globalJol === undefined || globalJol === null ? '' : globalJol,
    sessionNum === 1 ? payload.continueChoice || '' : '',
    vis.hideCount || 0,
    vis.hiddenTotalMs || 0,
    sessionNum === 1 ? JSON.stringify(payload.baselineAnswers || {}) : '',
    sessionNum === 1 ? JSON.stringify(payload.learningRecords || []) : '',
    sessionNum === 1 ? JSON.stringify(payload.manipulationAnswers || {}) : '',
    JSON.stringify(testPayload),
    JSON.stringify(payload),
  ]);

  return {
    ok: true,
    duplicate: false,
    status: 'saved',
    anonymousCode: code,
    session: sessionNum,
  };
}

function handleCheckCode(ss, body) {
  var dataSheet = getOrCreateSheet(ss, SHEET_DATA, DATA_HEADERS);
  var code = String(body.anonymousCode || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    return { ok: true, valid: false, reason: 'invalid_format', message: '请输入 6 位字母或数字编号' };
  }
  var rows = readAllDataRows(dataSheet);
  var s1Row = null;
  var hasS2 = false;
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].anonymousCode === code) {
      if (rows[i].session === 1 && !s1Row) s1Row = rows[i];
      if (rows[i].session === 2) hasS2 = true;
    }
  }
  if (!s1Row) {
    return { ok: true, valid: false, reason: 'not_found', message: '没查到这个编号的第一次记录，请检查有没有输错' };
  }
  if (hasS2) {
    return { ok: true, valid: false, reason: 'already_completed', message: '这个编号已经完成过第二次了' };
  }
  return {
    ok: true,
    valid: true,
    anonymousCode: code,
    delayedForm: s1Row.delayedForm || 'B',
    assignment: {
      cell: s1Row.cell,
      group: s1Row.group,
      formOrder: s1Row.formOrder,
      immediateForm: s1Row.immediateForm,
      delayedForm: s1Row.delayedForm,
    },
  };
}

var ADMIN_TOKEN = 'CHANGE_ME_AT_DEPLOY';

function handleStats(ss, body) {
  if (!body || body.adminToken !== ADMIN_TOKEN) {
    return { ok: false, error: 'unauthorized', message: '口令不对' };
  }
  var dataSheet = getOrCreateSheet(ss, SHEET_DATA, DATA_HEADERS);
  var rows = readAllDataRows(dataSheet);
  var records = [];
  for (var i = 0; i < rows.length; i++) {
    try {
      records.push(JSON.parse(rows[i].rawPayloadJson));
    } catch (e) {
      records.push({
        session: rows[i].session,
        anonymousCode: rows[i].anonymousCode,
        assignment: { cell: rows[i].cell, group: rows[i].group, formOrder: rows[i].formOrder },
        finishedAt: rows[i].finishedAt,
      });
    }
  }
  return { ok: true, records: records };
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var body = JSON.parse(raw);
    var action = String(body.action || '').trim();
    var ss = SpreadsheetApp.getActiveSpreadsheet();

    if (action === 'assign') {
      return jsonOut(handleAssign(ss));
    }
    if (action === 'submit1') {
      return jsonOut(handleSubmit(ss, 1, body.payload || body));
    }
    if (action === 'submit2') {
      return jsonOut(handleSubmit(ss, 2, body.payload || body));
    }
    if (action === 'checkCode') {
      return jsonOut(handleCheckCode(ss, body));
    }
    if (action === 'stats') {
      return jsonOut(handleStats(ss, body));
    }
    return jsonOut({ ok: false, error: 'unknown_action', message: '不支持的操作：' + action });
  } catch (err) {
    return jsonOut({ ok: false, error: 'server_error', message: String(err && err.message ? err.message : err) });
  } finally {
    try {
      lock.releaseLock();
    } catch (ignore) {}
  }
}

function doGet() {
  return jsonOut({ ok: true, message: 'E2 backend is running' });
}
