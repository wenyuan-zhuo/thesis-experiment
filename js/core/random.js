// 随机分组（四格平衡随机）与 6 位匿名编号生成

export const FOUR_CELLS = [
  { cell: 'full_AB', group: 'full', groupLabel: '完整解析组', formOrder: 'AB', immediateForm: 'A', delayedForm: 'B' },
  { cell: 'full_BA', group: 'full', groupLabel: '完整解析组', formOrder: 'BA', immediateForm: 'B', delayedForm: 'A' },
  { cell: 'step_AB', group: 'step', groupLabel: '分步提示组', formOrder: 'AB', immediateForm: 'A', delayedForm: 'B' },
  { cell: 'step_BA', group: 'step', groupLabel: '分步提示组', formOrder: 'BA', immediateForm: 'B', delayedForm: 'A' },
];

// 去掉易混淆字符（0/O/1/I），便于手机截图后五天后手输
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function createEmptyCellCounts() {
  return { full_AB: 0, full_BA: 0, step_AB: 0, step_BA: 0 };
}

export function assignBalancedCell(cellCounts = {}, rng = Math.random) {
  const counts = { ...createEmptyCellCounts(), ...cellCounts };
  let minCount = Infinity;
  for (const def of FOUR_CELLS) {
    const c = Number.isFinite(counts[def.cell]) ? counts[def.cell] : 0;
    if (c < minCount) minCount = c;
  }
  const candidates = FOUR_CELLS.filter((def) => {
    const c = Number.isFinite(counts[def.cell]) ? counts[def.cell] : 0;
    return c === minCount;
  });
  const pickIdx = Math.min(candidates.length - 1, Math.floor(rng() * candidates.length));
  const chosen = candidates[pickIdx];
  const updatedCounts = { ...counts, [chosen.cell]: (counts[chosen.cell] || 0) + 1 };
  return {
    cell: chosen.cell,
    assignment: { ...chosen },
    updatedCounts,
  };
}

export function generateAnonymousCode(existingCodes = [], rng = Math.random, maxAttempts = 500) {
  const used = new Set(Array.from(existingCodes, (c) => String(c || '').trim().toUpperCase()));
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let code = '';
    for (let i = 0; i < 6; i += 1) {
      const idx = Math.min(CODE_ALPHABET.length - 1, Math.floor(rng() * CODE_ALPHABET.length));
      code += CODE_ALPHABET[idx];
    }
    if (!used.has(code)) {
      return code;
    }
  }
  throw new Error('无法生成不重复的 6 位匿名编号，请重试');
}

export function normalizeAnonymousCode(raw) {
  const cleaned = String(raw || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(cleaned)) {
    return { valid: false, code: cleaned, message: '请输入 6 位字母或数字组成的匿名编号。' };
  }
  return { valid: true, code: cleaned, message: '' };
}
