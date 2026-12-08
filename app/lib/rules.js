// 계산 규칙. AI를 쓰지 않는다. 같은 입력이면 항상 같은 결과가 나온다.

// 원본 규정: 거래처별 월 200만 원 이하는 영업지원팀, 초과는 영업임원. 관련 거래처는 합산.
const LIMIT_KRW = 2000000;
// 가상 회사의 오늘.
const AS_OF = "2026-07-01";
// 이번에 심사하는 실적 월.
const PERIOD = "2026-06";
// 참고 표시 기준(교육용 가정): 기한을 이 날수 이상 넘긴 미수금은 화면에 따로 표시한다. 지급을 막지는 않는다.
const OVERDUE_DAYS_RULE = 120;
// 규칙 판. 묶기·합계·승인자 규칙이 바뀌면 올린다. AI 결과가 어느 규칙에서 나온 것인지 대조하는 데 쓴다.
const RULES_VERSION = "w07-rules-2";

const ROLE_SUPPORT = "영업지원팀";
const ROLE_EXEC = "영업임원";
const ROLE_FINANCE = "재무팀";
const ROLE_ACCOUNTING = "회계팀";
const ROLES = [ROLE_SUPPORT, ROLE_EXEC, ROLE_FINANCE, ROLE_ACCOUNTING];

const MATCH_FIELDS = [
  { field: "representative_name", label: "대표자" },
  { field: "address", label: "주소" },
  { field: "bank_account_no", label: "계좌" },
];

function isBlank(value) {
  return value === undefined || value === null || value === "" || value === "NONE";
}

function daysBetween(fromIso, toIso) {
  return Math.floor((Date.parse(toIso) - Date.parse(fromIso)) / 86400000);
}

// 원본 등록 정보 위에 정정 입력을 덮어쓴 "현재 등록 정보"를 만든다. 원본은 그대로 둔다.
function currentAgencies(sourceAgencies, corrections) {
  const byId = new Map();
  for (const a of sourceAgencies) byId.set(a.agency_id, { ...a, _corrected: {} });
  for (const c of corrections || []) {
    const a = byId.get(c.agency_id);
    if (!a) continue;
    a._corrected[c.field] = { from: a[c.field], to: c.new_value, correction_id: c.id };
    a[c.field] = c.new_value;
  }
  return byId;
}

// 거래처가 실제로 돈을 보낸 계좌 목록.
function depositAccountsByAgency(deposits) {
  const map = new Map();
  for (const d of deposits) {
    if (isBlank(d.bank_account_no)) continue;
    if (!map.has(d.agency_id)) map.set(d.agency_id, []);
    map.get(d.agency_id).push(d);
  }
  return map;
}

// 두 거래처의 등록 정보(대표자·주소·정산계좌)에서 같은 것을 찾는다.
// 실제 입금 계좌는 여기서 세지 않는다. 규정이 말하는 것은 등록된 정산계좌이기 때문이다.
function compareAgencies(a, b) {
  const matches = [];
  for (const { field, label } of MATCH_FIELDS) {
    if (isBlank(a[field]) || isBlank(b[field])) continue;
    if (a[field] === b[field]) {
      const corrected = a._corrected[field] || b._corrected[field];
      matches.push({
        field,
        label,
        value: a[field],
        basis: corrected ? "정정 입력" : "등록 정보",
        source: corrected ? "가정" : "원본",
      });
    }
  }
  return matches;
}

// 계좌 확인 신호. 묶음을 만들지는 않고, 지급 전에 받을 계좌를 더 꼼꼼히 확인하라는 표시로만 쓴다.
// - 실제로 돈을 보낸 계좌가 등록 계좌와 다름(원본 입금 기록)
// - 등록 계좌가 정정됨(정정 입력)
// 입금 계좌는 거래처가 돈을 보낸 계좌일 뿐이다. 장려금을 받을 계좌라고 보지 않는다.
function accountSignalsFor(agencyIds, agencyMap, deposits) {
  const depositMap = depositAccountsByAgency(deposits);
  const signals = [];
  for (const id of agencyIds) {
    const agency = agencyMap.get(id);
    const seen = new Set();
    for (const d of depositMap.get(id) || []) {
      if (d.bank_account_no === agency.bank_account_no || seen.has(d.bank_account_no)) continue;
      seen.add(d.bank_account_no);
      const sameIds = (depositMap.get(id) || []).filter((x) => x.bank_account_no === d.bank_account_no).map((x) => x.deposit_id);
      const alsoRegisteredBy = [...agencyMap.values()].filter((o) => o.agency_id !== id && o.bank_account_no === d.bank_account_no).map((o) => o.agency_id);
      signals.push({
        agency_id: id,
        kind: "입금 계좌가 등록 계좌와 다름",
        detail: `등록 계좌는 ${agency.bank_account_no}인데, 입금 기록 ${sameIds.join(", ")}은 ${d.bank_account_no}에서 들어왔어요.` +
          (alsoRegisteredBy.length ? ` 이 계좌는 ${alsoRegisteredBy.join(", ")}의 등록 계좌예요.` : ""),
        source: "원본",
      });
    }
    if (agency._corrected.bank_account_no) {
      signals.push({
        agency_id: id,
        kind: "등록 계좌가 정정됨",
        detail: `${agency._corrected.bank_account_no.from} → ${agency._corrected.bank_account_no.to}`,
        source: "가정",
      });
    }
  }
  return signals;
}

// 두 가지 이상 같은 거래처끼리 잇고, 이어진 것은 한 묶음으로 본다(A-B, A-C가 이어지면 A·B·C가 한 묶음).
function buildGroups(agencyMap) {
  const ids = [...agencyMap.keys()].sort();
  const parent = new Map(ids.map((id) => [id, id]));
  const find = (x) => {
    while (parent.get(x) !== x) x = parent.get(x);
    return x;
  };
  const links = [];
  const nearPairs = [];
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      const matches = compareAgencies(agencyMap.get(ids[i]), agencyMap.get(ids[j]));
      if (matches.length >= 2) {
        links.push({ a: ids[i], b: ids[j], matches });
        parent.set(find(ids[i]), find(ids[j]));
      } else if (matches.length === 1) {
        nearPairs.push({ a: ids[i], b: ids[j], matches });
      }
    }
  }
  const members = new Map();
  for (const id of ids) {
    const root = find(id);
    if (!members.has(root)) members.set(root, []);
    members.get(root).push(id);
  }
  const groupOf = new Map();
  const groups = new Map();
  for (const list of members.values()) {
    const key = list.join("+");
    const set = new Set(list);
    groups.set(key, {
      key,
      agencyIds: list,
      links: links.filter((l) => set.has(l.a) && set.has(l.b)),
      nearPairs: nearPairs.filter((p) => set.has(p.a) || set.has(p.b)),
    });
    for (const id of list) groupOf.set(id, key);
  }
  return { groupOf, groups, links, nearPairs };
}

function approverFor(totalKrw) {
  return totalKrw > LIMIT_KRW ? ROLE_EXEC : ROLE_SUPPORT;
}

// 기한을 넘긴 미수금. 기준일까지 며칠 지났는지는 납부 기한(due_date)에서 직접 센다.
function overdueFor(agencyIds, receivables, asOf = AS_OF) {
  const set = new Set(agencyIds);
  const rows = receivables
    .filter((x) => set.has(x.agency_id) && x.outstanding_krw > 0)
    .map((x) => ({ ...x, days_overdue: daysBetween(x.due_date, asOf) }))
    .filter((x) => x.days_overdue > 0)
    .sort((p, q) => q.days_overdue - p.days_overdue);
  return {
    rows,
    totalKrw: rows.reduce((sum, x) => sum + x.outstanding_krw, 0),
    maxDays: rows.length ? rows[0].days_overdue : 0,
    hasLongOverdue: rows.some((x) => x.days_overdue >= OVERDUE_DAYS_RULE),
  };
}

// 묶음의 달별 합계와 그때 누가 승인했는지. 반려된 건은 합계에서 뺀다.
function monthlyHistory(agencyIds, rebates) {
  const set = new Set(agencyIds);
  const byMonth = new Map();
  for (const r of rebates) {
    if (!set.has(r.agency_id)) continue;
    if (!byMonth.has(r.period_ym)) byMonth.set(r.period_ym, { period: r.period_ym, rows: [], totalKrw: 0 });
    const month = byMonth.get(r.period_ym);
    month.rows.push(r);
    if (r.approval_status !== "반려") month.totalKrw += r.rebate_amount_krw;
  }
  return [...byMonth.values()]
    .sort((p, q) => p.period.localeCompare(q.period))
    .map((month) => ({
      ...month,
      requiredApprover: approverFor(month.totalKrw),
      recordedApprovers: [...new Set(month.rows.map((r) => r.approver).filter((v) => !isBlank(v)))],
    }));
}

// 이번 달 심사 단위. 관련 거래처는 한 건으로 합쳐서 심사한다.
// 한도 비교에는 이번 달 합계 전체(이미 지급한 건 포함)를 쓰고, 지급은 아직 지급하지 않은 건만 한다.
function buildReviewUnits(source, corrections, paidRebateIds = new Set(), period = PERIOD) {
  const agencyMap = currentAgencies(source.agencies, corrections);
  const grouping = buildGroups(agencyMap);
  const units = new Map();
  for (const r of source.rebates) {
    if (r.period_ym !== period || r.approval_status !== "미지급") continue;
    const key = grouping.groupOf.get(r.agency_id);
    if (!units.has(key)) {
      const group = grouping.groups.get(key);
      units.set(key, { key, period, agencyIds: group.agencyIds, links: group.links, nearPairs: group.nearPairs, rebateRows: [] });
    }
    units.get(key).rebateRows.push(r);
  }
  const result = [];
  for (const unit of units.values()) {
    const history = monthlyHistory(unit.agencyIds, source.rebates);
    const thisMonth = history.find((m) => m.period === period);
    const totalKrw = thisMonth ? thisMonth.totalKrw : 0;
    const payableRows = unit.rebateRows.filter((r) => !paidRebateIds.has(r.rebate_id));
    const paidRows = unit.rebateRows.filter((r) => paidRebateIds.has(r.rebate_id));
    const agencies = unit.agencyIds.map((id) => agencyMap.get(id));
    result.push({
      ...unit,
      agencies,
      totalKrw,
      payableRows,
      paidRows,
      payableKrw: payableRows.reduce((sum, r) => sum + r.rebate_amount_krw, 0),
      approverRole: approverFor(totalKrw),
      isGroup: unit.agencyIds.length > 1,
      accountSignals: accountSignalsFor(unit.agencyIds, agencyMap, source.deposits),
      overdue: overdueFor(unit.agencyIds, source.receivables),
      history,
      // 승인·계좌 확인이 어떤 등록 정보를 보고 이뤄졌는지 비교하기 위한 표시.
      infoStamp: agencies.map((x) => [x.agency_id, x.representative_name, x.address, x.bank_account_no].join("|")).join(";"),
    });
  }
  return result.sort((p, q) => p.key.localeCompare(q.key));
}

module.exports = {
  LIMIT_KRW,
  AS_OF,
  PERIOD,
  OVERDUE_DAYS_RULE,
  RULES_VERSION,
  ROLE_SUPPORT,
  ROLE_EXEC,
  ROLE_FINANCE,
  ROLE_ACCOUNTING,
  ROLES,
  MATCH_FIELDS,
  isBlank,
  currentAgencies,
  buildGroups,
  compareAgencies,
  accountSignalsFor,
  approverFor,
  overdueFor,
  monthlyHistory,
  buildReviewUnits,
};
