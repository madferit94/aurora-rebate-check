// 업무 흐름. 누가 무엇을 할 수 있는지와 상태가 어떻게 바뀌는지를 여기서 정한다.
// 권한·금액·승인 대상은 화면이 아니라 여기(서버)에서 다시 확인한다.
//
// 큰 흐름은 네 단계다.
//   1 접수·합산 → 2 필요한 자료 확인 → 3 승인 결정 → 4 지급·기록
const rules = require("./rules");

const S = {
  NEW: "접수 대기",
  RECHECK: "다시 접수 필요",
  ACCT_WAIT: "받을 계좌 확인 대기",
  INFO_WAIT: "거래처 답변 대기",
  APPROVAL_WAIT: "승인 대기",
  FIN_WAIT: "재무 의견 대기",
  REJECTED: "거절됨",
  PAY_HOLD: "지급 보류 (회수 계획 대기)",
  PAY_READY: "지급 준비",
  PAID: "지급 완료",
  SUPERSEDED: "묶음이 바뀌어 종료",
};
// 더 진행되지 않는 상태. 지급 완료 기록은 지우거나 되돌리지 않는다.
const TERMINAL = [S.PAID, S.SUPERSEDED];

const STEP_OF = {
  [S.NEW]: 1,
  [S.RECHECK]: 1,
  [S.ACCT_WAIT]: 2,
  [S.INFO_WAIT]: 2,
  [S.APPROVAL_WAIT]: 3,
  [S.FIN_WAIT]: 3,
  [S.REJECTED]: 3,
  [S.PAY_HOLD]: 4,
  [S.PAY_READY]: 4,
  [S.PAID]: 4,
};
const STEPS = ["접수·합산", "필요한 자료 확인", "승인 결정", "지급·기록"];

class FlowError extends Error {}

function nextId(state, prefix) {
  state.seq += 1;
  return `${prefix}-${String(state.seq).padStart(4, "0")}`;
}

// kind: 실제(앱이 직접 처리) / 모의(가상의 외부 회신·집행) / 가정(우리가 넣은 정보·규칙)
function addLog(state, caseId, actor, kind, text) {
  state.log.push({ id: nextId(state, "L"), at: new Date().toISOString(), caseId, actor, kind, text });
}

function addTask(state, caseId, dept, title) {
  const task = { id: nextId(state, "T"), caseId, dept, title, status: "열림", createdAt: new Date().toISOString() };
  state.tasks.push(task);
  addLog(state, caseId, "시스템", "실제", `${dept}에 할 일을 만들었어요: ${title}`);
  return task;
}

function closeTasks(state, caseId, dept, status = "완료") {
  for (const task of state.tasks) {
    if (task.caseId === caseId && task.status === "열림" && (!dept || task.dept === dept)) {
      task.status = status;
      task.closedAt = new Date().toISOString();
    }
  }
}

function newCaseId(state, unit) {
  const base = `${unit.period}/${unit.key}`;
  if (!state.cases[base]) return base;
  let n = 2;
  while (state.cases[`${base}#${n}`]) n += 1;
  return `${base}#${n}`;
}

// 진행 중인 요청을 처음 단계로 돌린다. 지급 전의 승인과 계좌 확인은 더 쓸 수 없게 지운다.
function sendBackToIntake(state, record, reason) {
  closeTasks(state, record.id, null, "취소");
  const hadApproval = Boolean(record.approval && record.approval.decision === "승인");
  record.approval = null;
  record.accountCheck = null;
  record.finance = null;
  record.state = S.RECHECK;
  addLog(
    state,
    record.id,
    "시스템",
    "실제",
    `${reason} 다시 접수해야 해요.` + (hadApproval ? " 이전 승인은 바뀐 정보에 그대로 쓸 수 없어 취소했어요." : ""),
  );
  addTask(state, record.id, rules.ROLE_SUPPORT, "정보가 바뀐 요청을 다시 접수하기");
}

// 원본·정정 입력·지급 원장으로 이번 달 심사 건을 다시 계산하고, 저장된 요청과 맞춘다.
// 옛 요청은 지우거나 덮어쓰지 않는다. 지급 원장(rebate 번호별)도 그대로 둔다.
function syncCases(state, source) {
  state.payments = state.payments || {};
  const units = rules.buildReviewUnits(source, state.corrections, new Set(Object.keys(state.payments)));
  const unitByCase = new Map();
  const open = Object.values(state.cases).filter((c) => !TERMINAL.includes(c.state));

  for (const unit of units) {
    const active = open.find((c) => c.key === unit.key && c.state !== S.SUPERSEDED);
    if (active) {
      unitByCase.set(active.id, unit);
      continue;
    }
    if (unit.payableRows.length === 0) {
      // 남은 지급액이 없다. 같은 묶음으로 지급을 끝낸 요청이 있으면 그 요청에 연결해 보여 준다.
      const paid = Object.values(state.cases)
        .filter((c) => c.key === unit.key && c.state === S.PAID)
        .pop();
      if (paid) {
        unitByCase.set(paid.id, unit);
      } else if (unit.isGroup && unit.totalKrw > rules.LIMIT_KRW) {
        const title = `이미 지급된 관련 거래처 사후 확인하기 (${unit.key}, 합계 ${unit.totalKrw.toLocaleString("ko-KR")}원)`;
        if (!state.tasks.some((t) => t.title === title && t.status === "열림")) addTask(state, null, rules.ROLE_SUPPORT, title);
      }
      continue;
    }
    const overlapping = open.filter((c) => c.state !== S.SUPERSEDED && c.agencyIds.some((a) => unit.agencyIds.includes(a)));
    const fresh = {
      id: newCaseId(state, unit),
      key: unit.key,
      period: unit.period,
      agencyIds: unit.agencyIds,
      state: S.NEW,
      createdAt: new Date().toISOString(),
      replaces: overlapping.map((c) => c.id),
    };
    state.cases[fresh.id] = fresh;
    open.push(fresh);
    unitByCase.set(fresh.id, unit);
    for (const old of overlapping) {
      if (old.state !== S.NEW) fresh.state = S.RECHECK;
      const hadApproval = Boolean(old.approval && old.approval.decision === "승인");
      closeTasks(state, old.id, null, "취소");
      addLog(
        state,
        old.id,
        "시스템",
        "실제",
        `등록 정보가 바뀌어 묶음이 달라졌어요. 이 요청은 종료하고 ${fresh.id} 로 다시 심사해요.` +
          (hadApproval ? " 이전 승인은 새 묶음에 그대로 쓸 수 없어 취소했어요." : ""),
      );
      old.previousState = old.state;
      old.state = S.SUPERSEDED;
      old.supersededBy = fresh.id;
    }
    if (unit.paidRows.length) fresh.state = S.RECHECK;
    if (overlapping.length || unit.paidRows.length) {
      addLog(
        state,
        fresh.id,
        "시스템",
        "실제",
        `묶음이 바뀌어 새로 만든 요청이에요. 한도와 비교할 합계 ${unit.totalKrw.toLocaleString("ko-KR")}원, 승인자 ${unit.approverRole}, 아직 지급하지 않은 금액 ${unit.payableKrw.toLocaleString("ko-KR")}원.`,
      );
      if (unit.paidRows.length) {
        addLog(
          state,
          fresh.id,
          "시스템",
          "실제",
          `이미 지급된 건(${unit.paidRows.map((r) => r.rebate_id).join(", ")})은 다시 지급하지 않아요. 합계에는 넣어서 한도를 봐요.`,
        );
        addTask(state, fresh.id, rules.ROLE_SUPPORT, `묶이기 전에 지급된 건(${unit.paidRows.map((r) => r.agency_id).join(", ")}) 사후 확인하기`);
      }
      if (fresh.state === S.RECHECK) addTask(state, fresh.id, rules.ROLE_SUPPORT, "묶음이 바뀐 요청을 다시 접수하기");
    }
  }

  // 지금 묶음 기준에 더는 맞지 않는 진행 중 요청은 종료한다.
  for (const record of open) {
    if (record.state === S.SUPERSEDED || unitByCase.has(record.id)) continue;
    closeTasks(state, record.id, null, "취소");
    addLog(state, record.id, "시스템", "실제", "등록 정보가 바뀌어 묶음이 달라졌고, 남은 지급액이 없어 이 요청은 종료해요.");
    record.previousState = record.state;
    record.state = S.SUPERSEDED;
    record.supersededBy = null;
  }
  return unitByCase;
}

function factsFor(unit, record) {
  const financeLabel = record && record.finance
    ? record.finance.opinion === "ok"
      ? `지급에 다른 의견 없음. ${record.finance.note || ""}`
      : `회수 계획을 먼저 받은 뒤 지급하자는 의견. ${record.finance.note || ""}`
    : null;
  return {
    period: unit.period,
    agencies: unit.agencies.map((a) => ({ id: a.agency_id })),
    totalKrw: unit.totalKrw,
    payableKrw: unit.payableKrw,
    limitKrw: rules.LIMIT_KRW,
    approverRole: unit.approverRole,
    links: unit.links.map((l) => ({ a: l.a, b: l.b, matches: l.matches.map((m) => `${m.label} 같음(${m.basis})`) })),
    accountSignals: unit.accountSignals.map((s) => ({ agency_id: s.agency_id, kind: s.kind })),
    overdue: { totalKrw: unit.overdue.totalKrw, maxDays: unit.overdue.maxDays },
    financeOpinion: financeLabel,
  };
}

// 저장된 답변 분석이 지금의 등록 정보·정정 상태에서 만든 것인지 확인한다.
function isReadingCurrent(reading, unit, state) {
  const b = reading && reading.binding;
  return Boolean(b && unit && b.infoStamp === unit.infoStamp && b.corrections === (state.corrections || []).length);
}

// 실제 날짜(한국 시각). 하루 호출 상한을 세는 데만 쓴다. 업무 기준일과는 다른 값이다.
function todayKst() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

// 상한은 설계값이다. 실제 요금을 모르므로 비용을 보장하지 않는다.
const DEFAULT_LIMITS = { dailyCalls: 200, draftsPerCase: 5 };

function createWorkflow({ store, source, ai, limits: limitOverrides }) {
  const limits = { ...DEFAULT_LIMITS, ...(limitOverrides || {}) };
  const inFlightReplies = new Set();

  // 모델을 실제로 부를 때마다 하루 횟수를 하나 쓴다. 상한을 넘으면 부르지 않는다.
  // 이 횟수는 초기화(reset)로 지워지지 않는다.
  async function budget() {
    return store.update((state) => {
      const day = todayKst();
      if (!state.aiUsage || state.aiUsage.day !== day) state.aiUsage = { day, count: 0 };
      if (state.aiUsage.count >= limits.dailyCalls) return false;
      state.aiUsage.count += 1;
      return true;
    });
  }

  function getOpen(state, units, caseId, allowedStates) {
    const record = state.cases[caseId];
    const unit = units.get(caseId);
    if (!record || !unit) throw new FlowError("요청을 찾을 수 없어요.");
    if (!allowedStates.includes(record.state)) {
      throw new FlowError(`지금 상태(${record.state})에서는 할 수 없는 일이에요.`);
    }
    return { record, unit };
  }

  function requireRole(role, allowed, what) {
    if (!allowed.includes(role)) throw new FlowError(`${what}: ${allowed.join(" 또는 ")}만 할 수 있어요. 지금은 ${role}으로 보고 있어요.`);
  }

  // 접수 때 본 내용(묶음·합계·승인자·남은 지급액·등록 정보)이 지금과 같은지 확인한다. 다르면 막는다.
  function assertSnapshotCurrent(record, unit) {
    const snap = record.snapshot;
    const same =
      snap &&
      snap.key === unit.key &&
      snap.totalKrw === unit.totalKrw &&
      snap.approverRole === unit.approverRole &&
      snap.payableKrw === unit.payableKrw &&
      snap.infoStamp === unit.infoStamp;
    if (!same) throw new FlowError("접수한 뒤에 정보가 바뀌었어요. 다시 접수한 뒤 진행해 주세요.");
  }

  async function view() {
    // 읽기만 할 때도 원본·정정 입력·지급 원장과 저장된 요청을 맞춘다.
    return store.update((state) => {
      const units = syncCases(state, source);
      return { state: JSON.parse(JSON.stringify(state)), units };
    });
  }

  // 1단계 접수: 묶음·합계·승인자를 확정하고 회계팀에 계좌 확인을 넘긴다.
  async function intake(caseId, role) {
    requireRole(role, [rules.ROLE_SUPPORT], "접수");
    // 설명은 저장 잠금 밖에서 만든다(AI 응답이 늦어도 다른 처리가 멈추지 않게).
    const before = await view();
    const unitBefore = before.units.get(caseId);
    if (!unitBefore) throw new FlowError("요청을 찾을 수 없어요.");
    const explain = await ai.explainCase(factsFor(unitBefore, null), { maskAgencies: unitBefore.agencies, budget });
    return store.update((state) => {
      const units = syncCases(state, source);
      const { record, unit } = getOpen(state, units, caseId, [S.NEW, S.RECHECK]);
      closeTasks(state, caseId);
      record.snapshot = {
        key: unit.key,
        agencyIds: unit.agencyIds,
        totalKrw: unit.totalKrw,
        payableKrw: unit.payableKrw,
        payableRebateIds: unit.payableRows.map((r) => r.rebate_id),
        approverRole: unit.approverRole,
        infoStamp: unit.infoStamp,
        takenAt: new Date().toISOString(),
      };
      // 설명을 만드는 사이에 정보가 바뀌었으면 그 설명은 붙이지 않는다.
      const explainStillValid = unitBefore.infoStamp === unit.infoStamp && unitBefore.totalKrw === unit.totalKrw && unitBefore.key === unit.key;
      record.explain = explainStillValid ? { ...explain, at: new Date().toISOString() } : null;
      record.approval = null;
      record.accountCheck = null;
      record.finance = null;
      record.state = S.ACCT_WAIT;
      addLog(
        state,
        caseId,
        role,
        "실제",
        `접수했어요. 한도와 비교할 합계 ${unit.totalKrw.toLocaleString("ko-KR")}원, 승인자는 ${unit.approverRole}.` +
          (unit.isGroup ? ` 관련 거래처 ${unit.agencyIds.length}곳을 합쳐서 계산했어요.` : ""),
      );
      if (record.explain) addLog(state, caseId, explain.by === "AI" ? "AI" : "시스템", "실제", `설명을 만들었어요 (${explain.by}).`);
      addTask(
        state,
        caseId,
        rules.ROLE_ACCOUNTING,
        unit.accountSignals.length ? "받을 계좌 확인하기 (확인 신호 있음: 증빙을 꼭 남겨 주세요)" : "받을 계좌 확인하기",
      );
    });
  }

  // 2단계 계좌 확인(추가 규칙): 지급 전에 회계팀이 장려금을 받을 계좌를 확인한다.
  async function accountCheck(caseId, role, result, evidence, note) {
    requireRole(role, [rules.ROLE_ACCOUNTING], "받을 계좌 확인");
    if (!["ok", "need"].includes(result)) throw new FlowError("확인 결과를 골라 주세요.");
    return store.update((state) => {
      const units = syncCases(state, source);
      const { record, unit } = getOpen(state, units, caseId, [S.ACCT_WAIT]);
      assertSnapshotCurrent(record, unit);
      const hasSignal = unit.accountSignals.length > 0;
      closeTasks(state, caseId);
      if (result === "ok") {
        if (hasSignal && (!note || !note.trim())) {
          throw new FlowError("확인 신호가 있는 거래처예요. 무엇을 보고 확인했는지 메모를 적어 주세요.");
        }
        record.accountCheck = {
          result: "확인됨",
          evidence: evidence || "통장 사본",
          note: (note || "").trim(),
          at: new Date().toISOString(),
          infoStamp: unit.infoStamp,
        };
        record.state = S.APPROVAL_WAIT;
        addLog(state, caseId, role, "모의", `받을 계좌를 확인했어요. 증빙: ${record.accountCheck.evidence}. ${record.accountCheck.note}`);
        addTask(state, caseId, unit.approverRole, "승인 검토하기");
      } else {
        const questions = ["장려금을 받으실 계좌의 통장 사본(예금주 이름이 보이는 면)을 보내 주세요."];
        if (hasSignal) questions.push("입금하실 때 쓰신 계좌나 등록 계좌가 달라진 이유를 알려 주세요.");
        record.info = [
          ...(record.info || []),
          { questions, draftedBy: "기본 문구", askedBy: role, askedAt: new Date().toISOString(), returnTo: S.ACCT_WAIT },
        ];
        record.state = S.INFO_WAIT;
        addLog(state, caseId, role, "실제", `받을 계좌를 확인하지 못했어요. 거래처에 증빙을 요청해요. ${(note || "").trim()}`);
        addTask(state, caseId, rules.ROLE_SUPPORT, "거래처에서 계좌 증빙을 받아 입력하기");
      }
    });
  }

  // 선택 절차(추가 확장): 승인자가 원하면 재무팀에 밀린 미수금에 대한 의견을 물을 수 있다.
  async function askFinance(caseId, role) {
    return store.update((state) => {
      const units = syncCases(state, source);
      const { record, unit } = getOpen(state, units, caseId, [S.APPROVAL_WAIT]);
      requireRole(role, [unit.approverRole], "재무 의견 요청");
      closeTasks(state, caseId);
      record.state = S.FIN_WAIT;
      addLog(state, caseId, role, "가정", "밀린 미수금이 있어 재무팀 의견을 먼저 듣기로 했어요 (원본 규정에 없는 선택 절차).");
      addTask(state, caseId, rules.ROLE_FINANCE, "밀린 미수금을 보고 지급 의견 주기");
    });
  }

  async function financeOpinion(caseId, role, opinion, note) {
    requireRole(role, [rules.ROLE_FINANCE], "재무 의견");
    if (!["ok", "plan_first"].includes(opinion)) throw new FlowError("의견을 골라 주세요.");
    return store.update((state) => {
      const units = syncCases(state, source);
      const { record, unit } = getOpen(state, units, caseId, [S.FIN_WAIT]);
      record.finance = { opinion, note: (note || "").trim(), at: new Date().toISOString() };
      closeTasks(state, caseId);
      record.state = S.APPROVAL_WAIT;
      addLog(
        state,
        caseId,
        role,
        "모의",
        opinion === "ok" ? `지급에 다른 의견 없음. ${record.finance.note}` : `회수 계획을 먼저 받은 뒤 지급하자는 의견. ${record.finance.note}`,
      );
      addTask(state, caseId, unit.approverRole, "재무 의견을 보고 승인 검토하기");
    });
  }

  // 3단계 결정.
  async function approve(caseId, role, note) {
    return store.update((state) => {
      const units = syncCases(state, source);
      const { record, unit } = getOpen(state, units, caseId, [S.APPROVAL_WAIT]);
      requireRole(role, [unit.approverRole], "이 요청의 승인");
      assertSnapshotCurrent(record, unit);
      if (!record.accountCheck || record.accountCheck.infoStamp !== unit.infoStamp) {
        throw new FlowError("받을 계좌 확인이 끝나지 않았어요.");
      }
      record.approval = {
        decision: "승인",
        by: role,
        note: (note || "").trim(),
        at: new Date().toISOString(),
        totalKrw: unit.totalKrw,
        infoStamp: unit.infoStamp,
      };
      closeTasks(state, caseId);
      addLog(state, caseId, role, "실제", `승인했어요. ${record.approval.note}`);
      if (record.finance && record.finance.opinion === "plan_first") {
        record.state = S.PAY_HOLD;
        addLog(state, caseId, "시스템", "가정", "재무팀 의견에 따라, 거래처의 회수 계획을 받을 때까지 지급을 미뤄요 (선택 절차).");
        addTask(state, caseId, rules.ROLE_SUPPORT, "거래처에서 미수금 회수 계획 받기");
      } else {
        record.state = S.PAY_READY;
        addTask(state, caseId, rules.ROLE_ACCOUNTING, "지급하고 결과 입력하기");
      }
    });
  }

  async function reject(caseId, role, reason) {
    if (!reason || !reason.trim()) throw new FlowError("거절하는 이유를 적어 주세요.");
    return store.update((state) => {
      const units = syncCases(state, source);
      const { record, unit } = getOpen(state, units, caseId, [S.APPROVAL_WAIT]);
      requireRole(role, [unit.approverRole], "이 요청의 거절");
      record.approval = { decision: "거절", by: role, note: reason.trim(), at: new Date().toISOString(), totalKrw: unit.totalKrw };
      record.state = S.REJECTED;
      closeTasks(state, caseId);
      addLog(state, caseId, role, "실제", `거절했어요. 이유: ${reason.trim()}`);
      addTask(state, caseId, rules.ROLE_SUPPORT, "거절 이유를 확인하고 보완해서 다시 올릴지 정하기");
    });
  }

  async function resubmit(caseId, role, note) {
    requireRole(role, [rules.ROLE_SUPPORT], "다시 올리기");
    if (!note || !note.trim()) throw new FlowError("무엇을 보완했는지 적어 주세요.");
    return store.update((state) => {
      const units = syncCases(state, source);
      const { record, unit } = getOpen(state, units, caseId, [S.REJECTED]);
      record.resubmits = [...(record.resubmits || []), { note: note.trim(), at: new Date().toISOString() }];
      record.approval = null;
      record.state = S.APPROVAL_WAIT;
      closeTasks(state, caseId);
      addLog(state, caseId, role, "실제", `보완해서 다시 올렸어요. ${note.trim()}`);
      addTask(state, caseId, unit.approverRole, "다시 올라온 요청 승인 검토하기");
    });
  }

  // 질문 초안. 요청 하나당 정해진 횟수까지만 모델을 부른다. 초안은 저장하지 않고 화면에만 채운다.
  async function draftQuestions(caseId, concern) {
    const allowed = await store.update((state) => {
      const units = syncCases(state, source);
      const record = state.cases[caseId];
      if (!record || !units.get(caseId)) throw new FlowError("요청을 찾을 수 없어요.");
      if ((record.aiDrafts || 0) >= limits.draftsPerCase) return false;
      record.aiDrafts = (record.aiDrafts || 0) + 1;
      return true;
    });
    const { state, units } = await view();
    const unit = units.get(caseId);
    if (!unit) throw new FlowError("요청을 찾을 수 없어요.");
    return ai.draftQuestions(factsFor(unit, state.cases[caseId]), concern, {
      maskAgencies: unit.agencies,
      budget: allowed ? budget : async () => false,
    });
  }

  // 승인자 경로에서만: 가장 최근 답변 분석의 "다시 물을 질문"을 자료 요청 입력 칸에 넣을 수 있게 돌려준다.
  // 상태를 바꾸지 않는다. 보내려면 사람이 기존 "자료 요청하기"를 눌러야 한다.
  async function adoptFollowUps(caseId, role) {
    const { state, units } = await view();
    const record = state.cases[caseId];
    const unit = units.get(caseId);
    if (!record || !unit) throw new FlowError("요청을 찾을 수 없어요.");
    if (record.state !== S.APPROVAL_WAIT) throw new FlowError(`지금 상태(${record.state})에서는 할 수 없는 일이에요.`);
    requireRole(role, [unit.approverRole, rules.ROLE_SUPPORT], "다시 물을 질문 넣기");
    const rounds = record.info || [];
    const last = rounds[rounds.length - 1];
    if (!last || !last.reply || !last.reading || last.returnTo !== S.APPROVAL_WAIT) throw new FlowError("넣을 수 있는 질문이 없어요.");
    if (last.reading.by !== "AI" || !last.reading.followUps || !last.reading.followUps.length) throw new FlowError("AI 가 낸 다시 물을 질문이 없어요.");
    if (!isReadingCurrent(last.reading, unit, state)) throw new FlowError("정보가 바뀌기 전의 분석이라 넣지 않았어요. 답변을 직접 읽고 질문을 적어 주세요.");
    return { questions: last.reading.followUps, by: "AI", model: last.reading.model };
  }

  async function requestInfo(caseId, role, questionsText, draftedBy) {
    const questions = String(questionsText || "")
      .split(/\n+/)
      .map((q) => q.trim())
      .filter(Boolean);
    if (!questions.length) throw new FlowError("거래처에 물어볼 내용을 적어 주세요.");
    return store.update((state) => {
      const units = syncCases(state, source);
      const { record, unit } = getOpen(state, units, caseId, [S.APPROVAL_WAIT]);
      requireRole(role, [unit.approverRole, rules.ROLE_SUPPORT], "자료 요청");
      record.info = [
        ...(record.info || []),
        { questions, draftedBy: draftedBy === "AI" ? "AI" : draftedBy === "기본 문구" ? "기본 문구" : "사람", askedBy: role, askedAt: new Date().toISOString(), returnTo: S.APPROVAL_WAIT },
      ];
      record.state = S.INFO_WAIT;
      closeTasks(state, caseId);
      addLog(state, caseId, role, "실제", `자료가 부족해 거래처에 확인을 요청하기로 했어요. 질문 ${questions.length}개.`);
      addTask(state, caseId, rules.ROLE_SUPPORT, "거래처 답변을 받아 입력하기");
    });
  }

  // 거래처 답변 입력. 답변 저장과 상태 복귀는 호출 전과 같은 요청·같은 회차일 때만 한다.
  // 하나라도 다르면 이 제출 전체를 반영하지 않는다(답변도 분석도 붙이지 않고 상태도 그대로).
  async function recordReply(caseId, role, reply) {
    requireRole(role, [rules.ROLE_SUPPORT], "거래처 답변 입력");
    if (!reply || !reply.trim()) throw new FlowError("거래처 답변을 적어 주세요.");
    const before = await view();
    const unitBefore = before.units.get(caseId);
    const recordBefore = before.state.cases[caseId];
    if (!unitBefore || !recordBefore || recordBefore.state !== S.INFO_WAIT) throw new FlowError("지금은 답변을 입력할 수 없어요.");
    const round = recordBefore.info.length - 1;
    const target = recordBefore.info[round];
    if (target.reply) throw new FlowError("이 질문에는 이미 답변이 입력돼 있어요.");
    const bound = { caseId, round, askedAt: target.askedAt, infoStamp: unitBefore.infoStamp, corrections: before.state.corrections.length };

    const flightKey = `${caseId}#${round}`;
    if (inFlightReplies.has(flightKey)) throw new FlowError("이 답변을 이미 처리하고 있어요. 잠시 뒤 화면을 다시 열어 주세요.");
    inFlightReplies.add(flightKey);
    try {
      const reading = await ai.analyzeReply({
        facts: factsFor(unitBefore, recordBefore),
        questions: target.questions,
        reply: reply.trim(),
        maskAgencies: unitBefore.agencies,
        budget,
      });
      return await store.update((state) => {
        const units = syncCases(state, source);
        const record = state.cases[caseId];
        const unit = units.get(caseId);
        const current = record && record.info ? record.info[round] : null;
        const stillValid =
          record &&
          unit &&
          record.state === S.INFO_WAIT &&
          record.info.length - 1 === bound.round &&
          current &&
          current.askedAt === bound.askedAt &&
          !current.reply &&
          unit.infoStamp === bound.infoStamp &&
          state.corrections.length === bound.corrections;
        if (!stillValid) {
          // 답변 글은 기록에 담지 않는다. 새 보관을 만들지 않는다.
          addLog(state, caseId, "시스템", "실제", "늦게 도착한 답변 제출을 반영하지 않았어요. 입력하는 사이 요청이 바뀌었어요.");
          return { applied: false, message: "이 답변은 반영되지 않았어요. 입력하는 사이 요청이 바뀌었어요. 지금 질문을 확인하고 다시 입력해 주세요." };
        }
        current.reply = reply.trim();
        current.repliedAt = new Date().toISOString();
        current.reading = {
          ...reading,
          binding: {
            ...bound,
            rulesVersion: rules.RULES_VERSION,
            promptVersion: reading.promptVersion,
            model: reading.model,
            sentHash: reading.sentHash,
          },
        };
        closeTasks(state, caseId);
        addLog(state, caseId, role, "모의", "거래처 답변을 입력했어요.");
        const unknownCount = reading.perQuestion.filter((q) => q.status === "판단 못함").length;
        addLog(
          state,
          caseId,
          reading.by === "AI" ? "AI" : "시스템",
          "실제",
          reading.by === "AI"
            ? `답변을 질문별로 읽었어요: ${reading.overall}.${unknownCount ? ` 판단하지 못한 질문 ${unknownCount}개.` : ""}`
            : `AI 가 답변을 읽지 못했어요 (${reading.failure || "실패"}). 답변 원문을 직접 읽어 주세요.`,
        );
        if (current.returnTo === S.ACCT_WAIT) {
          record.state = S.ACCT_WAIT;
          addTask(state, caseId, rules.ROLE_ACCOUNTING, `거래처 답변을 보고 받을 계좌 다시 확인하기 (${reading.overall})`);
        } else {
          record.state = S.APPROVAL_WAIT;
          addTask(state, caseId, unit.approverRole, `거래처 답변을 보고 다시 검토하기 (${reading.overall})`);
        }
        return { applied: true };
      });
    } finally {
      inFlightReplies.delete(flightKey);
    }
  }

  async function planReceived(caseId, role, plan) {
    requireRole(role, [rules.ROLE_SUPPORT], "회수 계획 입력");
    if (!plan || !plan.trim()) throw new FlowError("거래처가 보낸 회수 계획을 적어 주세요.");
    return store.update((state) => {
      const units = syncCases(state, source);
      const { record } = getOpen(state, units, caseId, [S.PAY_HOLD]);
      record.collectionPlan = { text: plan.trim(), at: new Date().toISOString() };
      record.state = S.PAY_READY;
      closeTasks(state, caseId);
      addLog(state, caseId, role, "모의", `거래처 회수 계획을 받았어요: ${plan.trim()}`);
      addTask(state, caseId, rules.ROLE_FINANCE, "회수 계획대로 돈이 들어오는지 확인하기");
      addTask(state, caseId, rules.ROLE_ACCOUNTING, "지급하고 결과 입력하기");
    });
  }

  // 4단계 지급. 지급 직전에 승인·계좌 확인·남은 지급액을 한 번 더 확인하고, 지급한 건은 원장에 남긴다.
  async function paymentResult(caseId, role, result, note) {
    requireRole(role, [rules.ROLE_ACCOUNTING], "지급 결과 입력");
    if (!["ok", "retry", "account"].includes(result)) throw new FlowError("지급 결과를 골라 주세요.");
    return store.update((state) => {
      const units = syncCases(state, source);
      const { record, unit } = getOpen(state, units, caseId, [S.PAY_READY]);
      if (!record.approval || record.approval.decision !== "승인" || record.approval.infoStamp !== unit.infoStamp) {
        throw new FlowError("지금 정보에 대한 승인이 없어요. 다시 접수해 주세요.");
      }
      if (!record.accountCheck || record.accountCheck.infoStamp !== unit.infoStamp) {
        throw new FlowError("받을 계좌 확인이 끝나지 않았어요.");
      }
      assertSnapshotCurrent(record, unit);
      if (!unit.payableRows.length) throw new FlowError("남은 지급액이 없어요. 이미 모두 지급됐어요.");
      const memo = (note || "").trim();
      if (result === "ok") {
        for (const row of unit.payableRows) {
          if (state.payments[row.rebate_id]) throw new FlowError(`${row.rebate_id} 은 이미 지급됐어요.`);
        }
        for (const row of unit.payableRows) {
          state.payments[row.rebate_id] = {
            rebate_id: row.rebate_id,
            agency_id: row.agency_id,
            amount_krw: row.rebate_amount_krw,
            caseId,
            at: new Date().toISOString(),
          };
        }
        closeTasks(state, caseId, rules.ROLE_ACCOUNTING);
        record.state = S.PAID;
        record.payment = {
          result: "완료",
          note: memo,
          at: new Date().toISOString(),
          amountKrw: unit.payableKrw,
          rebateIds: unit.payableRows.map((r) => r.rebate_id),
        };
        addLog(state, caseId, role, "모의", `은행 지급이 끝났다고 입력했어요. ${unit.payableKrw.toLocaleString("ko-KR")}원 (${record.payment.rebateIds.join(", ")}). ${memo}`);
      } else if (result === "retry") {
        addLog(state, caseId, role, "모의", `은행 전송이 실패했다고 입력했어요. 같은 계좌로 다시 보내요. ${memo}`);
      } else {
        // 계좌 문제면 2단계로 돌아간다. 계좌를 다시 확인한 뒤 승인도 다시 받는다.
        closeTasks(state, caseId);
        record.accountCheck = null;
        record.approval = null;
        record.state = S.ACCT_WAIT;
        addLog(state, caseId, role, "모의", `계좌 문제로 지급이 실패했다고 입력했어요. 받을 계좌를 다시 확인하고 승인도 다시 받아요. ${memo}`);
        addTask(state, caseId, rules.ROLE_ACCOUNTING, "받을 계좌 다시 확인하기 (지급 실패)");
      }
    });
  }

  // 조건 변경: 거래처 등록 정보 정정. 묶음을 다시 계산하고, 영향받는 요청의 지급 전 승인을 무효로 한다.
  async function addCorrection(role, agencyId, field, newValue, reason) {
    requireRole(role, [rules.ROLE_SUPPORT], "등록 정보 정정");
    const known = rules.MATCH_FIELDS.find((f) => f.field === field);
    if (!known) throw new FlowError("정정할 항목을 골라 주세요.");
    if (!newValue || !newValue.trim()) throw new FlowError("새 값을 적어 주세요.");
    if (!reason || !reason.trim()) throw new FlowError("정정하는 이유를 적어 주세요.");
    return store.update((state) => {
      const before = syncCases(state, source);
      const current = rules.currentAgencies(source.agencies, state.corrections).get(agencyId);
      if (!current) throw new FlowError("거래처를 찾을 수 없어요.");
      if (current[field] === newValue.trim()) throw new FlowError("지금 값과 같아요.");
      const correction = {
        id: nextId(state, "CR"),
        agency_id: agencyId,
        field,
        label: known.label,
        old_value: current[field],
        new_value: newValue.trim(),
        reason: reason.trim(),
        at: new Date().toISOString(),
        by: role,
      };
      state.corrections.push(correction);
      const beforeIds = new Set(before.keys());
      const after = syncCases(state, source);
      const created = [...after.keys()].filter((id) => !beforeIds.has(id));
      const text = `${agencyId} ${known.label} 정정: "${correction.old_value}" → "${correction.new_value}". 이유: ${correction.reason}`;
      addLog(state, created[0] || null, role, "가정", text + (created.length ? ` → 묶음이 바뀌어 ${created.join(", ")} 로 다시 심사해요.` : " → 묶음은 그대로예요."));

      // 묶음이 그대로여도, 이 거래처가 들어 있는 요청은 예전에 본 정보와 달라졌다.
      const reopened = [];
      for (const record of Object.values(state.cases)) {
        if (!record.agencyIds.includes(agencyId) || created.includes(record.id)) continue;
        if (record.state === S.PAID) {
          addLog(state, record.id, "시스템", "실제", `지급이 끝난 뒤에 ${agencyId} ${known.label}이 정정됐어요. 지급 기록은 그대로 두고 사후 확인만 해요.`);
          addTask(state, record.id, rules.ROLE_SUPPORT, `지급 뒤 정정된 정보(${agencyId} ${known.label}) 사후 확인하기`);
        } else if (![S.NEW, S.RECHECK, S.SUPERSEDED].includes(record.state)) {
          sendBackToIntake(state, record, `${agencyId} ${known.label}이 정정됐어요.`);
          reopened.push(record.id);
        }
      }
      return { correction, created, reopened };
    });
  }

  async function reset() {
    return store.update((state) => {
      state.seq = 0;
      state.corrections = [];
      state.cases = {};
      state.tasks = [];
      state.log = [];
      state.payments = {};
      // state.aiUsage(하루 AI 호출 횟수)는 일부러 지우지 않는다.
      syncCases(state, source);
    });
  }

  return {
    view,
    intake,
    accountCheck,
    askFinance,
    financeOpinion,
    approve,
    reject,
    resubmit,
    draftQuestions,
    adoptFollowUps,
    requestInfo,
    recordReply,
    planReceived,
    paymentResult,
    addCorrection,
    reset,
  };
}

module.exports = { createWorkflow, S, STEPS, STEP_OF, TERMINAL, FlowError, factsFor, isReadingCurrent };
