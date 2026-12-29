import { CONFIG } from './config.js';
import {
  assignBalancedCell,
  createEmptyCellCounts,
  generateAnonymousCode,
  normalizeAnonymousCode,
} from './core/random.js';
import {
  computeDwellWarning,
  createInitialState,
  getNextStep,
  getStepProgressLabel,
  recordVisibilityTransition,
  restoreDraft,
  validateJol,
} from './core/flow.js';
import {
  STORAGE_KEYS,
  assignOnServer,
  checkCodeOnServer,
  clearDraft,
  getPendingQueue,
  loadDraft,
  readJson,
  retryPendingSubmissions,
  saveDraft,
  submitSession,
  writeJson,
} from './submit.js';

const root = document.getElementById('appRoot');
const appTitle = document.getElementById('appTitle');
const progressText = document.getElementById('progressText');
appTitle.textContent = CONFIG.appTitle;

const DEMO = new URLSearchParams(window.location.search).get('demo') === '1';
let state = initState();
let phaseStartedAt = Date.now();
let currentQuestionMs = 0;
let currentSelectedOption = null;
let currentDwellNotice = '';
let entryCodeInput = '';
let entryCodeError = '';
let showRepeatWarning = false;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function getStorage() {
  return window.localStorage;
}

function getOrCreateAssignment() {
  const storage = getStorage();
  const saved = readJson(storage, STORAGE_KEYS.assignment, null);
  if (saved && saved.cell && saved.group && saved.immediateForm && saved.delayedForm) {
    return saved;
  }
  const counts = readJson(storage, STORAGE_KEYS.cellCounts, createEmptyCellCounts());
  const { assignment, updatedCounts } = assignBalancedCell(counts);
  writeJson(storage, STORAGE_KEYS.assignment, assignment);
  writeJson(storage, STORAGE_KEYS.cellCounts, updatedCounts);
  return assignment;
}

function initState() {
  if (DEMO) return createInitialState(1, null);
  const storage = getStorage();
  const draft = restoreDraft(loadDraft(storage));
  if (draft && draft.step !== 's1_done' && draft.step !== 's2_done') {
    return draft;
  }
  const assignment = readJson(storage, STORAGE_KEYS.assignment, null);
  return createInitialState(1, assignment);
}

function persist() {
  saveDraft(state, getStorage());
}

function resetPhaseTimer() {
  phaseStartedAt = Date.now();
  currentDwellNotice = '';
}

function attachVisibilityTracker() {
  document.addEventListener('visibilitychange', () => {
    const isHidden = document.visibilityState === 'hidden';
    state.visibility = recordVisibilityTransition(state.visibility, isHidden, Date.now());
    persist();
  });
}

function getTestBank(formLetter) {
  return formLetter === 'B' ? CONFIG.testBankB : CONFIG.testBankA;
}

function renderBanner() {
  const badge = el('div', 'badge', DEMO ? '预览模式：示例题库已自动载入，填写内容不会提交' : CONFIG.sampleBanner);
  return badge;
}

function renderPendingRetryCard(container) {
  const pending = getPendingQueue(getStorage());
  if (!pending.length) return;
  const box = el('section', 'card card-warn');
  box.appendChild(el('h2', 'card-title', '有未上传成功的记录'));
  box.appendChild(
    el(
      'p',
      'muted',
      `本机还保留着 ${pending.length} 条记录没有提交成功，请放心不会丢失。联网后点下面按钮即可重试。`
    )
  );
  const btn = el('button', 'btn-primary', '重试提交');
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    await retryPendingSubmissions({ storage: getStorage() });
    render();
  });
  box.appendChild(btn);
  container.appendChild(box);
}

function renderDemoEntry() {
  const card = el('section', 'card');
  card.appendChild(renderBanner());
  card.appendChild(el('h2', 'card-title', '流程预览（示例题库）'));
  card.appendChild(el('p', '', '示例题库已经自动载入，不用导入任何文件。选一个组别就能从头走完整个流程：基线问卷 → 6 道学习题 → 感受问卷 → 即时测验 → 生成编号。预览填写的内容不会提交、不会进数据表，可以反复走。'));
  card.appendChild(el('p', 'muted', '正式题目还没写好，现在看到的题目、解析、量表全是示例占位，正式版只换内容、流程不变。'));
  const stack = el('div', 'btn-stack');
  const fullBtn = el('button', 'btn-primary', '预览：完整解析组');
  fullBtn.addEventListener('click', () => startDemo('full'));
  const stepBtn = el('button', 'btn-primary', '预览：分步提示组');
  stepBtn.addEventListener('click', () => startDemo('step'));
  stack.appendChild(fullBtn);
  stack.appendChild(stepBtn);
  card.appendChild(stack);
  root.appendChild(card);
}

function startDemo(group) {
  const assignment = group === 'step'
    ? { cell: 'step_AB', group: 'step', groupLabel: '分步提示组', formOrder: 'AB', immediateForm: 'A', delayedForm: 'B' }
    : { cell: 'full_AB', group: 'full', groupLabel: '完整解析组', formOrder: 'AB', immediateForm: 'A', delayedForm: 'B' };
  state = createInitialState(1, assignment);
  state.anonymousCode = 'DEMO01';
  state.consentChecked = Object.fromEntries(CONFIG.consentItems.map((i) => [i.id, true]));
  state.step = getNextStep(1, 's1_entry');
  persist();
  resetPhaseTimer();
  render();
}

function renderEntry() {
  if (DEMO) return renderDemoEntry();
  const storage = getStorage();
  const completedS1 = readJson(storage, STORAGE_KEYS.completedS1, null);
  const card = el('section', 'card');
  card.appendChild(renderBanner());
  card.appendChild(el('h2', 'card-title', '研究说明'));

  for (const para of CONFIG.studyIntro) {
    card.appendChild(el('p', '', para));
  }

  if (completedS1 && completedS1.anonymousCode && !showRepeatWarning) {
    const repeatBox = el('div', 'notice-box notice-warn');
    repeatBox.appendChild(
      el(
        'div',
        '',
        `检测到这部手机已经完成过第一次（你的编号是 ${completedS1.anonymousCode}）。如果你约 5 天后来做第二次，请点下方“我是第二次来”。`
      )
    );
    card.appendChild(repeatBox);
  }

  if (showRepeatWarning) {
    const warn = el('div', 'notice-box notice-err');
    warn.appendChild(
      el(
        'div',
        '',
        '这部手机已经完成过第一次记录。如果只是本人误点，请不要重复参与；如果确实需要重新开始第一次，请再次点击“确认重新开始”。'
      )
    );
    const confirmBtn = el('button', 'btn-secondary', '确认重新开始第一次');
    confirmBtn.style.marginTop = '10px';
    confirmBtn.addEventListener('click', () => {
      showRepeatWarning = false;
      startSession1();
    });
    warn.appendChild(confirmBtn);
    card.appendChild(warn);
  }

  card.appendChild(el('h3', 'card-title', '请勾选确认以下事项'));
  for (const item of CONFIG.consentItems) {
    const row = el('label', 'consent-row');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = Boolean(state.consentChecked?.[item.id]);
    cb.addEventListener('change', () => {
      state.consentChecked = { ...state.consentChecked, [item.id]: cb.checked };
      persist();
      startBtn.disabled = !allConsentChecked();
      const h = card.querySelector('.consent-hint');
      if (h) h.textContent = allConsentChecked() ? '' : '把上面 4 项都勾上，这个按钮就能点了。';
    });
    row.appendChild(cb);
    row.appendChild(el('span', '', item.text));
    card.appendChild(row);
  }

  const startBtn = el('button', 'btn-primary', '同意并开始第一次');
  startBtn.disabled = !allConsentChecked();
  startBtn.addEventListener('click', async () => {
    if (completedS1 && completedS1.anonymousCode && !showRepeatWarning) {
      showRepeatWarning = true;
      render();
      return;
    }
    startBtn.disabled = true;
    startBtn.textContent = '正在准备，请稍等…';
    await startSession1();
  });

  const consentHint = el('p', 'muted consent-hint', allConsentChecked() ? '' : '把上面 4 项都勾上，这个按钮就能点了。');
  card.appendChild(consentHint);
  const btnStack = el('div', 'btn-stack');
  btnStack.appendChild(startBtn);
  const secondBtn = el('button', 'btn-secondary', '我是第二次来（输入匿名编号）');
  secondBtn.addEventListener('click', () => {
    state = createInitialState(2, readJson(storage, STORAGE_KEYS.assignment, null));
    entryCodeError = '';
    persist();
    resetPhaseTimer();
    render();
  });
  btnStack.appendChild(secondBtn);
  card.appendChild(btnStack);

  root.appendChild(card);
}

function allConsentChecked() {
  return CONFIG.consentItems.every((item) => Boolean(state.consentChecked?.[item.id]));
}

async function startSession1() {
  const storage = getStorage();
  const saved = readJson(storage, STORAGE_KEYS.assignment, null);
  let assignment = saved && saved.cell ? saved : null;
  let preCode = state.anonymousCode || '';
  if (!assignment) {
    const res = await assignOnServer({ storage });
    assignment = res.assignment;
    preCode = res.anonymousCode || '';
  }
  state = createInitialState(1, assignment);
  state.anonymousCode = preCode;
  state.consentChecked = Object.fromEntries(CONFIG.consentItems.map((i) => [i.id, true]));
  state.step = getNextStep(1, 's1_entry');
  persist();
  resetPhaseTimer();
  render();
}

function renderBaseline() {
  const card = el('section', 'card');
  card.appendChild(renderBanner());
  card.appendChild(el('h2', 'card-title', '基线小问卷（共 3 题）'));
  card.appendChild(el('p', 'muted', '没有对错，按你平时的情况选即可。'));

  for (const item of CONFIG.baselineItems) {
    const qBox = el('div', 'step-box');
    qBox.appendChild(el('div', 'step-box-label', item.prompt));
    const list = el('div', 'option-list');
    item.options.forEach((optText, idx) => {
      const btn = el('button', 'option-btn', optText);
      if (state.baselineAnswers?.[item.id] === idx) btn.classList.add('is-selected');
      btn.addEventListener('click', () => {
        state.baselineAnswers = { ...state.baselineAnswers, [item.id]: idx };
        persist();
        render();
      });
      list.appendChild(btn);
    });
    qBox.appendChild(list);
    card.appendChild(qBox);
  }

  const allAnswered = CONFIG.baselineItems.every(
    (item) => typeof state.baselineAnswers?.[item.id] === 'number'
  );
  const nextBtn = el('button', 'btn-primary', '进入学习题');
  nextBtn.disabled = !allAnswered;
  nextBtn.addEventListener('click', () => {
    state.step = getNextStep(1, 's1_baseline');
    state.learningIndex = 0;
    state.learningPhase = 'answer';
    state.learningStepShown = 1;
    currentSelectedOption = null;
    persist();
    resetPhaseTimer();
    render();
  });
  if (!allAnswered) card.appendChild(el('p', 'muted', '3 题都选完，这个按钮就能点了。'));
  card.appendChild(nextBtn);
  root.appendChild(card);
}

function renderLearning() {
  const item = CONFIG.learningItems[state.learningIndex];
  if (!item) {
    state.step = getNextStep(1, 's1_learning');
    persist();
    resetPhaseTimer();
    render();
    return;
  }

  const card = el('section', 'card');
  card.appendChild(renderBanner());
  card.appendChild(
    el('div', 'badge badge-info', `学习题 ${state.learningIndex + 1} / ${CONFIG.learningItems.length}`)
  );
  card.appendChild(el('h2', 'card-title', item.prompt));

  if (state.learningPhase === 'answer') {
    const list = el('div', 'option-list');
    item.options.forEach((optText, idx) => {
      const btn = el('button', 'option-btn', optText);
      if (currentSelectedOption === idx) btn.classList.add('is-selected');
      btn.addEventListener('click', () => {
        currentSelectedOption = idx;
        render();
      });
      list.appendChild(btn);
    });
    card.appendChild(list);

    if (currentDwellNotice) {
      card.appendChild(el('div', 'notice-box notice-warn', currentDwellNotice));
    }

    const submitBtn = el('button', 'btn-primary', '提交这题');
    submitBtn.disabled = currentSelectedOption === null;
    submitBtn.addEventListener('click', () => {
      const elapsed = Date.now() - phaseStartedAt;
      const warn = computeDwellWarning(elapsed, DEMO ? 0 : CONFIG.minDwellSeconds);
      if (warn.tooFast && !currentDwellNotice) {
        currentDwellNotice = warn.message;
        render();
        return;
      }
      currentQuestionMs = elapsed;
      state.learningPhase = 'explanation';
      state.learningStepShown = 1;
      persist();
      resetPhaseTimer();
      render();
    });
    card.appendChild(submitBtn);
  } else if (state.learningPhase === 'explanation') {
    const isStepGroup = state.assignment?.group === 'step';
    card.appendChild(el('p', 'muted', '请先看看这题的讲解：'));

    if (!isStepGroup) {
      const box = el('div', 'step-box');
      box.appendChild(el('div', 'step-box-label', '完整讲解'));
      box.appendChild(el('div', '', item.fullExplanation));
      card.appendChild(box);
      const goJolBtn = el('button', 'btn-primary', '我看完了，继续');
      goJolBtn.addEventListener('click', () => {
        finishExplanationPhase();
      });
      card.appendChild(goJolBtn);
    } else {
      const totalSteps = item.stepExplanation.length;
      const shownCount = Math.min(totalSteps, Math.max(1, state.learningStepShown || 1));
      for (let i = 0; i < shownCount; i += 1) {
        const box = el('div', 'step-box');
        box.appendChild(el('div', 'step-box-label', `第 ${i + 1} 步`));
        box.appendChild(el('div', '', item.stepExplanation[i]));
        card.appendChild(box);
      }
      if (shownCount < totalSteps) {
        const nextStepBtn = el('button', 'btn-primary', '下一步');
        nextStepBtn.addEventListener('click', () => {
          state.learningStepShown = shownCount + 1;
          persist();
          render();
        });
        card.appendChild(nextStepBtn);
      } else {
        const goJolBtn = el('button', 'btn-primary', '步骤看完了，继续');
        goJolBtn.addEventListener('click', () => {
          finishExplanationPhase();
        });
        card.appendChild(goJolBtn);
      }
    }
  } else if (state.learningPhase === 'jol') {
    renderSliderBlock(
      card,
      '如果等会儿考一道差不多的题，你觉得自己有多大把握做对？',
      '0（完全没把握）',
      '100（非常有把握）',
      '确认并进入下一题',
      (val) => {
        const existing = state.learningRecords.findIndex((r) => r.itemId === item.id);
        const rec = {
          itemId: item.id,
          answerIndex: currentSelectedOption,
          questionMs: currentQuestionMs,
          explanationMs: state._lastExplanationMs || 0,
          jol: val,
        };
        if (existing >= 0) state.learningRecords[existing] = rec;
        else state.learningRecords.push(rec);
        currentSelectedOption = null;
        currentQuestionMs = 0;
        delete state._lastExplanationMs;
        if (state.learningIndex + 1 < CONFIG.learningItems.length) {
          state.learningIndex += 1;
          state.learningPhase = 'answer';
          state.learningStepShown = 1;
        } else {
          state.step = getNextStep(1, 's1_learning');
        }
        persist();
        resetPhaseTimer();
        render();
      }
    );
  }

  root.appendChild(card);
}

function finishExplanationPhase() {
  state._lastExplanationMs = Date.now() - phaseStartedAt;
  state.learningPhase = 'jol';
  persist();
  resetPhaseTimer();
  render();
}

function renderSliderBlock(container, questionText, leftLabel, rightLabel, buttonLabel, onSubmit) {
  let sliderVal = 50;
  let touched = false;

  container.appendChild(el('p', '', questionText));
  const wrap = el('div', 'slider-wrap');
  const valDisplay = el('div', 'slider-value', '请拖动滑杆');
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '0';
  slider.max = '100';
  slider.step = '1';
  slider.value = String(sliderVal);
  slider.addEventListener('input', () => {
    touched = true;
    sliderVal = Number(slider.value);
    valDisplay.textContent = `${sliderVal}`;
    errBox.textContent = '';
  });

  const ends = el('div', 'slider-ends');
  ends.appendChild(el('span', '', leftLabel));
  ends.appendChild(el('span', '', rightLabel));

  wrap.appendChild(valDisplay);
  wrap.appendChild(slider);
  wrap.appendChild(ends);
  container.appendChild(wrap);

  const errBox = el('div', 'muted');
  container.appendChild(errBox);

  const nextBtn = el('button', 'btn-primary', buttonLabel);
  nextBtn.addEventListener('click', () => {
    const check = validateJol(touched ? sliderVal : null);
    if (!check.valid) {
      errBox.textContent = check.message;
      return;
    }
    onSubmit(check.value);
  });
  container.appendChild(nextBtn);
}

function renderGlobalJol(isSession2) {
  const card = el('section', 'card');
  card.appendChild(renderBanner());
  card.appendChild(el('h2', 'card-title', '整体把握度评价'));
  renderSliderBlock(
    card,
    isSession2
      ? '回顾刚才做的延迟测验，你整体觉得自己答对了多少？'
      : '如果接下来让你做一套类似的新题，你整体觉得自己能答对多少？',
    '0（完全答不对）',
    '100（全都能答对）',
    '提交并继续',
    async (val) => {
      if (isSession2) {
        state.delayedGlobalJol = val;
        state.step = getNextStep(2, 's2_global_jol');
        persist();
        await submitCurrentSession(2);
      } else {
        state.globalJol = val;
        state.step = getNextStep(1, 's1_global_jol');
        persist();
        resetPhaseTimer();
        render();
      }
    }
  );
  root.appendChild(card);
}

function renderManipulationCheck() {
  const card = el('section', 'card');
  card.appendChild(renderBanner());
  card.appendChild(el('h2', 'card-title', '学习感受小问卷（共 10 题）'));
  card.appendChild(el('p', 'muted', '1 = 非常不同意，7 = 非常同意。请每题点选一个数字。'));

  for (const item of CONFIG.manipulationCheckItems) {
    const qBox = el('div', 'step-box');
    qBox.appendChild(el('div', '', item.text));
    const row = el('div', 'likert-row');
    for (let n = 1; n <= 7; n += 1) {
      const btn = el('button', 'likert-btn', String(n));
      if (state.manipulationAnswers?.[item.id] === n) btn.classList.add('is-selected');
      btn.addEventListener('click', () => {
        state.manipulationAnswers = { ...state.manipulationAnswers, [item.id]: n };
        persist();
        render();
      });
      row.appendChild(btn);
    }
    qBox.appendChild(row);
    card.appendChild(qBox);
  }

  const allDone = CONFIG.manipulationCheckItems.every(
    (item) => Number.isInteger(state.manipulationAnswers?.[item.id])
  );
  const nextBtn = el('button', 'btn-primary', '进入即时测验');
  nextBtn.disabled = !allDone;
  nextBtn.addEventListener('click', () => {
    state.step = getNextStep(1, 's1_manipulation');
    state.immediateIndex = 0;
    currentSelectedOption = null;
    persist();
    resetPhaseTimer();
    render();
  });
  if (!allDone) card.appendChild(el('p', 'muted', '10 题每题都点一个数字，这个按钮就能点了。'));
  card.appendChild(nextBtn);
  root.appendChild(card);
}

function renderTestQuestion(isSession2) {
  const formLetter = isSession2
    ? state.assignment?.delayedForm || 'B'
    : state.assignment?.immediateForm || 'A';
  const bank = getTestBank(formLetter);
  const idx = isSession2 ? state.delayedIndex : state.immediateIndex;
  const item = bank[idx];
  if (!item) {
    state.step = getNextStep(isSession2 ? 2 : 1, isSession2 ? 's2_delayed_test' : 's1_immediate_test');
    persist();
    resetPhaseTimer();
    render();
    return;
  }

  const card = el('section', 'card');
  card.appendChild(renderBanner());
  card.appendChild(
    el(
      'div',
      'badge badge-info',
      `${isSession2 ? '延迟测验' : '即时测验'}（示例 ${formLetter} 卷） ${idx + 1} / ${bank.length}`
    )
  );
  card.appendChild(el('h2', 'card-title', item.prompt));
  card.appendChild(el('p', 'muted', '本测验不显示对错反馈，选好点下一题即可。'));

  const list = el('div', 'option-list');
  item.options.forEach((optText, optIdx) => {
    const btn = el('button', 'option-btn', optText);
    if (currentSelectedOption === optIdx) btn.classList.add('is-selected');
    btn.addEventListener('click', () => {
      currentSelectedOption = optIdx;
      render();
    });
    list.appendChild(btn);
  });
  card.appendChild(list);

  if (currentDwellNotice) {
    card.appendChild(el('div', 'notice-box notice-warn', currentDwellNotice));
  }

  const nextBtn = el('button', 'btn-primary', idx + 1 < bank.length ? '下一题' : '完成测验');
  nextBtn.disabled = currentSelectedOption === null;
  nextBtn.addEventListener('click', () => {
    const elapsed = Date.now() - phaseStartedAt;
    const warn = computeDwellWarning(elapsed, DEMO ? 0 : CONFIG.minDwellSeconds);
    if (warn.tooFast && !currentDwellNotice) {
      currentDwellNotice = warn.message;
      render();
      return;
    }
    const rec = { itemId: item.id, form: formLetter, answerIndex: currentSelectedOption, questionMs: elapsed };
    if (isSession2) {
      state.delayedAnswers[idx] = rec;
      if (idx + 1 < bank.length) state.delayedIndex = idx + 1;
      else state.step = getNextStep(2, 's2_delayed_test');
    } else {
      state.immediateAnswers[idx] = rec;
      if (idx + 1 < bank.length) state.immediateIndex = idx + 1;
      else state.step = getNextStep(1, 's1_immediate_test');
    }
    currentSelectedOption = null;
    persist();
    resetPhaseTimer();
    render();
  });
  card.appendChild(nextBtn);
  root.appendChild(card);
}

function renderContinueChoice() {
  const card = el('section', 'card');
  card.appendChild(renderBanner());
  card.appendChild(el('h2', 'card-title', '如果接下来还要继续练习，你更想怎么做？'));
  card.appendChild(el('p', 'muted', '这里只记录你的选择，不会真的再出新题。'));

  const list = el('div', 'option-list');
  for (const choice of CONFIG.continueChoices) {
    const btn = el('button', 'option-btn', choice.label);
    if (state.continueChoice === choice.id) btn.classList.add('is-selected');
    btn.addEventListener('click', () => {
      state.continueChoice = choice.id;
      persist();
      render();
    });
    list.appendChild(btn);
  }
  card.appendChild(list);

  const finishBtn = el('button', 'btn-primary', '提交并生成匿名编号');
  finishBtn.disabled = !state.continueChoice;
  finishBtn.addEventListener('click', async () => {
    const storage = getStorage();
    if (!state.anonymousCode) {
      const usedCodes = readJson(storage, STORAGE_KEYS.usedCodes, []);
      const code = generateAnonymousCode(usedCodes);
      state.anonymousCode = code;
      usedCodes.push(code);
      writeJson(storage, STORAGE_KEYS.usedCodes, usedCodes);
    }
    state.step = getNextStep(1, 's1_continue_choice');
    persist();
    await submitCurrentSession(1);
  });
  card.appendChild(finishBtn);
  root.appendChild(card);
}

async function submitCurrentSession(sessionNum) {
  const payload = {
    session: sessionNum,
    anonymousCode: state.anonymousCode,
    assignment: state.assignment,
    visibility: state.visibility,
    startedAt: state.startedAt,
    finishedAt: Date.now(),
    ...(sessionNum === 1
      ? {
          baselineAnswers: state.baselineAnswers,
          learningRecords: state.learningRecords,
          globalJol: state.globalJol,
          manipulationAnswers: state.manipulationAnswers,
          immediateAnswers: state.immediateAnswers,
          continueChoice: state.continueChoice,
        }
      : {
          delayedAnswers: state.delayedAnswers,
          delayedGlobalJol: state.delayedGlobalJol,
        }),
  };

  const res = DEMO ? { ok: true } : await submitSession(payload, { storage: getStorage() });
  if (res.ok) {
    state.submitted = true;
    state.submitError = '';
    if (sessionNum === 1 && !DEMO) {
      writeJson(getStorage(), STORAGE_KEYS.completedS1, {
        anonymousCode: state.anonymousCode,
        assignment: state.assignment,
        finishedAt: Date.now(),
      });
    }
    clearDraft(getStorage());
  } else {
    state.submitted = false;
    state.submitError = res.error || '提交未成功，已保留在本机，请稍后重试。';
    persist();
  }
  render();
}

function renderS1Done() {
  const card = el('section', 'card card-ok');
  card.appendChild(el('h2', 'card-title', '第一次已完成，谢谢你的参与！'));
  card.appendChild(el('p', '', '下面是你的匿名编号，请截图保存。大约 5 天后打开同一个链接，点“我是第二次来”输入这个编号：'));
  card.appendChild(el('div', 'code-display', state.anonymousCode || '------'));
  card.appendChild(el('p', 'muted', '提示：此步骤只做本机模拟保存，不会上传到任何服务器。'));

  if (state.submitError) {
    const err = el('div', 'notice-box notice-err', state.submitError);
    card.appendChild(err);
    const retryBtn = el('button', 'btn-primary', '重试提交');
    retryBtn.style.marginTop = '10px';
    retryBtn.addEventListener('click', () => submitCurrentSession(1));
    card.appendChild(retryBtn);
  }

  const backBtn = el('button', 'btn-secondary', '返回首页');
  backBtn.style.marginTop = '12px';
  backBtn.addEventListener('click', () => {
    state = createInitialState(1, state.assignment);
    render();
  });
  card.appendChild(backBtn);
  root.appendChild(card);
}

function renderS2Code() {
  const storage = getStorage();
  const completedS1 = readJson(storage, STORAGE_KEYS.completedS1, null);
  const card = el('section', 'card');
  card.appendChild(renderBanner());
  card.appendChild(el('h2', 'card-title', '欢迎回来参加第二次'));
  card.appendChild(el('p', '', '请输入第一次完成后保存的 6 位匿名编号：'));

  const input = document.createElement('input');
  input.type = 'text';
  input.maxLength = 6;
  input.placeholder = '例如 A7K3M9';
  input.value = entryCodeInput || completedS1?.anonymousCode || '';
  entryCodeInput = input.value;
  input.addEventListener('input', () => {
    entryCodeInput = input.value.toUpperCase();
    input.value = entryCodeInput;
    entryCodeError = '';
  });
  card.appendChild(input);

  if (entryCodeError) {
    card.appendChild(el('div', 'notice-box notice-err', entryCodeError));
  }

  const stack = el('div', 'btn-stack');
  const goBtn = el('button', 'btn-primary', '开始第二次测验');
  goBtn.addEventListener('click', async () => {
    const fmt = normalizeAnonymousCode(entryCodeInput);
    if (!fmt.valid) {
      entryCodeError = fmt.message;
      render();
      return;
    }
    goBtn.disabled = true;
    const serverCheck = await checkCodeOnServer(fmt.code, { storage });
    if (!serverCheck.valid) {
      entryCodeError = serverCheck.message || '编号校验未通过，请确认后重试。';
      render();
      return;
    }
    state.anonymousCode = serverCheck.anonymousCode || fmt.code;
    state.assignment = serverCheck.assignment?.cell
      ? serverCheck.assignment
      : state.assignment || getOrCreateAssignment();
    if (serverCheck.delayedForm) {
      state.assignment = { ...state.assignment, delayedForm: serverCheck.delayedForm };
    }
    state.delayedIndex = 0;
    state.delayedAnswers = [];
    state.step = getNextStep(2, 's2_code');
    currentSelectedOption = null;
    persist();
    resetPhaseTimer();
    render();
  });
  stack.appendChild(goBtn);

  const cancelBtn = el('button', 'btn-secondary', '返回首页');
  cancelBtn.addEventListener('click', () => {
    state = createInitialState(1, readJson(storage, STORAGE_KEYS.assignment, null));
    persist();
    render();
  });
  stack.appendChild(cancelBtn);
  card.appendChild(stack);
  root.appendChild(card);
}

function renderS2Done() {
  const card = el('section', 'card card-ok');
  card.appendChild(el('h2', 'card-title', '两次都已完成，非常感谢！'));
  card.appendChild(el('p', '', `匿名编号：${state.anonymousCode}`));
  card.appendChild(el('p', 'muted', '当前为示例流程演示，数据仅保存在本机。'));

  if (state.submitError) {
    card.appendChild(el('div', 'notice-box notice-err', state.submitError));
    const retryBtn = el('button', 'btn-primary', '重试提交');
    retryBtn.style.marginTop = '10px';
    retryBtn.addEventListener('click', () => submitCurrentSession(2));
    card.appendChild(retryBtn);
  }

  const homeBtn = el('button', 'btn-secondary', '返回首页');
  homeBtn.style.marginTop = '12px';
  homeBtn.addEventListener('click', () => {
    state = createInitialState(1, state.assignment);
    render();
  });
  card.appendChild(homeBtn);
  root.appendChild(card);
}

function render() {
  while (root.firstChild) root.removeChild(root.firstChild);
  progressText.textContent = getStepProgressLabel(state);
  renderPendingRetryCard(root);

  switch (state.step) {
    case 's1_entry':
      renderEntry();
      break;
    case 's1_baseline':
      renderBaseline();
      break;
    case 's1_learning':
      renderLearning();
      break;
    case 's1_global_jol':
      renderGlobalJol(false);
      break;
    case 's1_manipulation':
      renderManipulationCheck();
      break;
    case 's1_immediate_test':
      renderTestQuestion(false);
      break;
    case 's1_continue_choice':
      renderContinueChoice();
      break;
    case 's1_done':
      renderS1Done();
      break;
    case 's2_code':
      renderS2Code();
      break;
    case 's2_delayed_test':
      renderTestQuestion(true);
      break;
    case 's2_global_jol':
      renderGlobalJol(true);
      break;
    case 's2_done':
      renderS2Done();
      break;
    default:
      state = createInitialState(1, state.assignment);
      renderEntry();
      break;
  }
}

attachVisibilityTracker();
render();
