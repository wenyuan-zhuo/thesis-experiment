// 实验流程状态机、JOL 校验、草稿序列化与防作弊停留/切后台计算

export const S1_STEPS = [
  's1_entry',
  's1_baseline',
  's1_learning',
  's1_global_jol',
  's1_manipulation',
  's1_immediate_test',
  's1_continue_choice',
  's1_done',
];

export const S2_STEPS = [
  's2_code',
  's2_delayed_test',
  's2_global_jol',
  's2_done',
];

export function createInitialState(session = 1, assignment = null) {
  if (session === 2) {
    return {
      version: 1,
      session: 2,
      step: 's2_code',
      anonymousCode: '',
      assignment: assignment ? { ...assignment } : null,
      delayedIndex: 0,
      delayedAnswers: [],
      delayedGlobalJol: null,
      visibility: { hideCount: 0, hiddenTotalMs: 0, lastHiddenAt: null },
      startedAt: Date.now(),
      updatedAt: Date.now(),
      submitted: false,
      submitError: '',
    };
  }
  return {
    version: 1,
    session: 1,
    step: 's1_entry',
    consentChecked: {},
    assignment: assignment ? { ...assignment } : null,
    baselineAnswers: {},
    learningIndex: 0,
    learningPhase: 'answer', // answer | explanation | jol
    learningStepShown: 1, // 分步提示组当前已展开段数
    learningRecords: [], // { itemId, answerIndex, questionMs, explanationMs, jol }
    globalJol: null,
    manipulationAnswers: {},
    immediateIndex: 0,
    immediateAnswers: [],
    continueChoice: '',
    anonymousCode: '',
    visibility: { hideCount: 0, hiddenTotalMs: 0, lastHiddenAt: null },
    startedAt: Date.now(),
    updatedAt: Date.now(),
    submitted: false,
    submitError: '',
  };
}

export function getNextStep(session, currentStep) {
  const list = session === 2 ? S2_STEPS : S1_STEPS;
  const idx = list.indexOf(currentStep);
  if (idx < 0) return null;
  if (idx >= list.length - 1) return currentStep;
  return list[idx + 1];
}

export function getStepProgressLabel(state) {
  if (!state) return '';
  if (state.session === 2) {
    const idx = S2_STEPS.indexOf(state.step);
    return idx >= 0 ? `第二次 ${idx + 1}/${S2_STEPS.length}` : '第二次';
  }
  const idx = S1_STEPS.indexOf(state.step);
  return idx >= 0 ? `第一次 ${idx + 1}/${S1_STEPS.length}` : '第一次';
}

export function validateJol(value) {
  if (value === null || value === undefined || value === '') {
    return { valid: false, value: null, message: '请先拖动滑杆选择一个 0 到 100 的数值。' };
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    return { valid: false, value: null, message: '数值必须在 0 到 100 之间。' };
  }
  return { valid: true, value: Math.round(num), message: '' };
}

export function computeDwellWarning(elapsedMs, minSeconds = 5) {
  const safeElapsed = Math.max(0, Number(elapsedMs) || 0);
  const thresholdMs = Math.max(0, Number(minSeconds) || 0) * 1000;
  if (safeElapsed < thresholdMs) {
    const remaining = Math.ceil((thresholdMs - safeElapsed) / 1000);
    return {
      tooFast: true,
      remainingSeconds: remaining,
      message: `作答有点快，建议再仔细看看题目（大约再停留 ${remaining} 秒），也可以直接继续。`,
    };
  }
  return { tooFast: false, remainingSeconds: 0, message: '' };
}

export function recordVisibilityTransition(visibility, isHidden, nowMs = Date.now()) {
  const prev = visibility || { hideCount: 0, hiddenTotalMs: 0, lastHiddenAt: null };
  if (isHidden) {
    if (prev.lastHiddenAt !== null) return { ...prev };
    return {
      hideCount: (prev.hideCount || 0) + 1,
      hiddenTotalMs: prev.hiddenTotalMs || 0,
      lastHiddenAt: nowMs,
    };
  }
  if (prev.lastHiddenAt === null) return { ...prev };
  const delta = Math.max(0, nowMs - prev.lastHiddenAt);
  return {
    hideCount: prev.hideCount || 0,
    hiddenTotalMs: (prev.hiddenTotalMs || 0) + delta,
    lastHiddenAt: null,
  };
}

export function serializeDraft(state) {
  return JSON.stringify({ ...state, updatedAt: Date.now() });
}

export function restoreDraft(raw) {
  if (!raw) return null;
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  if (parsed.session !== 1 && parsed.session !== 2) return null;
  const validSteps = parsed.session === 2 ? S2_STEPS : S1_STEPS;
  if (!validSteps.includes(parsed.step)) return null;
  return {
    ...createInitialState(parsed.session, parsed.assignment || null),
    ...parsed,
    visibility: {
      hideCount: Number(parsed.visibility?.hideCount) || 0,
      hiddenTotalMs: Number(parsed.visibility?.hiddenTotalMs) || 0,
      lastHiddenAt: parsed.visibility?.lastHiddenAt ?? null,
    },
  };
}
