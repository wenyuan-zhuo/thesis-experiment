import { CONFIG } from './config.js';
import { buildCsv, computeStats } from './core/admin.js';
import { fetchRecordsForAdmin, getPendingQueue, isLocalMode } from './submit.js';

const root = document.getElementById('adminRoot');
const modeText = document.getElementById('adminModeText');

let unlocked = false;
let adminToken = '';
let passcodeError = '';
let cachedRecords = [];
let loadNotice = '';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function downloadCsv(csvContent) {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const d = new Date();
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
  a.href = url;
  a.download = `experiment-data-${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function refreshData() {
  const res = await fetchRecordsForAdmin({ storage: window.localStorage, adminToken });
  cachedRecords = res.records || [];
  loadNotice = res.error || '';
  modeText.textContent = res.mode === 'remote' ? '表格模式' : '本机模拟';
  render();
}

function renderGate() {
  const card = el('section', 'card');
  card.appendChild(el('h2', 'card-title', '请输入管理口令'));
  card.appendChild(el('p', 'muted', '口令由部署后端时设定，不写在网页里。'));

  const input = document.createElement('input');
  input.type = 'password';
  input.placeholder = '输入口令';
  card.appendChild(input);

  if (passcodeError) {
    card.appendChild(el('div', 'notice-box notice-err', passcodeError));
  }

  const btn = el('button', 'btn-primary', '进入管理页');
  btn.style.marginTop = '12px';
  btn.addEventListener('click', async () => {
    adminToken = input.value.trim();
    if (!adminToken) { passcodeError = '请输入口令'; render(); return; }
    unlocked = true;
    passcodeError = '';
    await refreshData();
    if (loadNotice) { unlocked = false; passcodeError = '口令不对或后端连不上'; render(); }
  });
  card.appendChild(btn);
  root.appendChild(card);
}

function renderDashboard() {
  const pendingCount = getPendingQueue(window.localStorage).length;
  const stats = computeStats(cachedRecords, pendingCount);

  if (loadNotice) {
    root.appendChild(el('section', 'card card-warn', loadNotice));
  }

  const summary = el('section', 'card');
  summary.appendChild(el('h2', 'card-title', '当前回收统计'));

  const rows = [
    ['已完成第一次人数', String(stats.session1Count)],
    ['已完成第二次人数', String(stats.session2Count)],
    ['总记录行数', String(stats.totalRows)],
    ['本机待重试队列', String(stats.pendingCount)],
  ];
  for (const [label, val] of rows) {
    const box = el('div', 'step-box');
    box.appendChild(el('div', 'step-box-label', label));
    box.appendChild(el('div', '', val));
    summary.appendChild(box);
  }
  root.appendChild(summary);

  const cells = el('section', 'card');
  cells.appendChild(el('h2', 'card-title', '四格分布（按第一次完成人数）'));
  const cellDefs = [
    ['full_AB', '完整解析组 · 先 A 后 B'],
    ['full_BA', '完整解析组 · 先 B 后 A'],
    ['step_AB', '分步提示组 · 先 A 后 B'],
    ['step_BA', '分步提示组 · 先 B 后 A'],
  ];
  for (const [key, label] of cellDefs) {
    const box = el('div', 'step-box');
    box.appendChild(el('div', 'step-box-label', label));
    box.appendChild(el('div', '', `${stats.cellCounts[key] || 0} 人`));
    cells.appendChild(box);
  }
  root.appendChild(cells);

  const actions = el('section', 'card');
  actions.appendChild(el('h2', 'card-title', '操作'));
  const stack = el('div', 'btn-stack');

  const refreshBtn = el('button', 'btn-secondary', '刷新统计');
  refreshBtn.addEventListener('click', () => refreshData());
  stack.appendChild(refreshBtn);

  const exportBtn = el('button', 'btn-primary', '导出 CSV');
  exportBtn.addEventListener('click', () => {
    downloadCsv(buildCsv(cachedRecords));
  });
  stack.appendChild(exportBtn);

  const backBtn = el('button', 'btn-secondary', '返回实验首页');
  backBtn.addEventListener('click', () => {
    window.location.href = './index.html';
  });
  stack.appendChild(backBtn);

  actions.appendChild(stack);
  root.appendChild(actions);
}

function render() {
  while (root.firstChild) root.removeChild(root.firstChild);
  modeText.textContent = isLocalMode() ? '本机模拟' : '表格模式';
  if (!unlocked) renderGate();
  else renderDashboard();
}

render();
