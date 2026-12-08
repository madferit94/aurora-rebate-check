// 화면. 문장은 쉬운 말로 쓴다. 숫자와 사실은 모두 rules/workflow 가 계산한 값을 그대로 보여 준다.
const rules = require("./rules");
const { S, STEPS, STEP_OF, isReadingCurrent } = require("./workflow");
const { OVERALL_OK, STATUS_UNKNOWN, MAX_REPLY_CHARS, MAX_QUESTIONS } = require("./replyAnalysis");

const esc = (value) =>
  String(value === undefined || value === null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const won = (n) => `${Number(n).toLocaleString("ko-KR")}원`;
const when = (iso) =>
  new Date(iso).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const caseUrl = (id) => `/case?id=${encodeURIComponent(id)}`;

const TAG_HELP = {
  원본: "공개 데모용 합성 데이터 또는 시연 규칙에 있는 내용",
  계산: "원본을 가지고 앱이 계산한 값",
  가정: "원본에 없어 우리가 추가한 규칙이나 입력",
  모의: "실제 회사·은행 대신 화면에서 넣은 가상 입력",
  실제: "앱이 직접 처리한 일",
  AI: "AI가 쓴 글",
};
const tag = (kind) => `<span class="tag tag-${esc(kind)}" title="${esc(TAG_HELP[kind] || "")}">${esc(kind)}</span>`;

const STATE_TONE = {
  [S.NEW]: "idle",
  [S.RECHECK]: "warn",
  [S.ACCT_WAIT]: "wait",
  [S.INFO_WAIT]: "wait",
  [S.APPROVAL_WAIT]: "wait",
  [S.FIN_WAIT]: "wait",
  [S.REJECTED]: "stop",
  [S.PAY_HOLD]: "warn",
  [S.PAY_READY]: "go",
  [S.PAID]: "done",
  [S.SUPERSEDED]: "idle",
};
const stateBadge = (state) => `<span class="state state-${STATE_TONE[state] || "idle"}">${esc(state)}</span>`;

// 지금 상태에서 다음에 움직여야 하는 부서.
function nextActor(record, unit) {
  switch (record.state) {
    case S.NEW:
    case S.RECHECK:
    case S.INFO_WAIT:
    case S.REJECTED:
    case S.PAY_HOLD:
      return rules.ROLE_SUPPORT;
    case S.ACCT_WAIT:
    case S.PAY_READY:
      return rules.ROLE_ACCOUNTING;
    case S.FIN_WAIT:
      return rules.ROLE_FINANCE;
    case S.APPROVAL_WAIT:
      return unit ? unit.approverRole : null;
    default:
      return null;
  }
}

// 상태마다 "다음에 무슨 일이 일어나야 하는지"를 한 문장으로 말한다.
const NEXT_TEXT = {
  [S.NEW]: "영업지원팀이 접수하면 앱이 묶음·합계·승인자를 확정해요.",
  [S.RECHECK]: "정보가 바뀌었어요. 영업지원팀이 다시 접수해야 해요.",
  [S.ACCT_WAIT]: "회계팀이 장려금을 받을 계좌를 확인할 차례예요.",
  [S.INFO_WAIT]: "영업지원팀이 거래처 답변을 받아 넣을 차례예요.",
  [S.APPROVAL_WAIT]: "승인하는 사람이 승인·거절·자료 요청 중 하나를 정할 차례예요.",
  [S.FIN_WAIT]: "재무팀이 미수금을 보고 의견을 낼 차례예요.",
  [S.REJECTED]: "거절됐어요. 영업지원팀이 보완해서 다시 올릴 수 있어요.",
  [S.PAY_HOLD]: "지급을 잠시 미뤘어요. 영업지원팀이 거래처 회수 계획을 넣을 차례예요.",
  [S.PAY_READY]: "회계팀이 지급 결과를 넣을 차례예요.",
  [S.PAID]: "지급까지 끝났어요. 더 할 일이 없어요.",
};

// 네 단계 중 어디까지 왔는지 보여 준다.
function stepper(state) {
  const now = STEP_OF[state] || 0;
  const done = state === S.PAID;
  return `<ol class="stepper">${STEPS.map((label, i) => {
    const n = i + 1;
    const cls = done || n < now ? "past" : n === now ? "now" : "";
    return `<li class="${cls}"><b>${n}</b> ${esc(label)}</li>`;
  }).join("")}</ol>`;
}

const CSS = `
:root { --ink:#1c1f23; --sub:#5b6470; --line:#e3e6ea; --bg:#f6f7f9; --card:#fff; --accent:#2457d6; }
* { box-sizing: border-box; }
body { margin:0; word-break:keep-all; overflow-wrap:break-word; font-family:-apple-system,"Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",sans-serif; background:var(--bg); color:var(--ink); line-height:1.55; font-size:15px; }
a { color:var(--accent); text-decoration:none; } a:hover { text-decoration:underline; }
header.top { background:#fff; border-bottom:1px solid var(--line); }
.wrap { max-width:1080px; margin:0 auto; padding:0 20px; }
.brand { display:flex; align-items:baseline; gap:12px; padding:14px 0 6px; flex-wrap:wrap; }
.brand h1 { font-size:1.15rem; margin:0; } .brand span { color:var(--sub); font-size:.85rem; }
nav.main { display:flex; gap:4px; flex-wrap:wrap; padding-bottom:8px; }
nav.main a { padding:6px 10px; border-radius:6px; color:var(--ink); font-size:.92rem; }
nav.main a.on { background:#eaf0fd; color:var(--accent); font-weight:600; }
.rolebar { background:#fbfbfc; border-bottom:1px solid var(--line); padding:8px 0; font-size:.9rem; }
.rolebar form { display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
.rolebar button { border:1px solid var(--line); background:#fff; border-radius:999px; padding:4px 12px; cursor:pointer; font:inherit; font-size:.88rem; }
.rolebar button.on { background:var(--ink); color:#fff; border-color:var(--ink); }
main { padding:20px 0 60px; }
h2 { font-size:1.2rem; margin:0 0 4px; } h3 { font-size:1rem; margin:0 0 10px; }
p.lead { color:var(--sub); margin:0 0 16px; }
.card { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:16px 18px; margin-bottom:14px; }
.grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(170px,1fr)); gap:10px; margin-bottom:14px; }
.stat { background:#fff; border:1px solid var(--line); border-radius:10px; padding:12px 14px; }
.stat b { display:block; font-size:1.35rem; } .stat span { color:var(--sub); font-size:.85rem; }
table { width:100%; border-collapse:collapse; font-size:.9rem; }
th, td { text-align:left; padding:8px 8px; border-bottom:1px solid var(--line); vertical-align:top; }
th { color:var(--sub); font-weight:600; font-size:.82rem; white-space:nowrap; }
td.num, th.num { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
tr.mine { background:#f3f7ff; }
.tablewrap { overflow-x:auto; }
.tag { display:inline-block; font-size:.72rem; padding:1px 7px; border-radius:999px; border:1px solid; margin-left:4px; white-space:nowrap; vertical-align:middle; }
.tag-원본 { color:#31566b; border-color:#b9cfdb; background:#eef5f8; }
.tag-계산 { color:#22663a; border-color:#b5d9c0; background:#eef8f1; }
.tag-가정 { color:#8a5a00; border-color:#ecd49a; background:#fdf6e3; }
.tag-모의 { color:#5b3d91; border-color:#cdbdea; background:#f4effb; }
.tag-실제 { color:#22663a; border-color:#b5d9c0; background:#eef8f1; }
.tag-AI { color:#1d4fb8; border-color:#b7c9f1; background:#edf2fd; }
.state { display:inline-block; padding:2px 9px; border-radius:6px; font-size:.82rem; font-weight:600; white-space:nowrap; }
.state-idle { background:#eceff2; color:#4a525c; } .state-wait { background:#e8effd; color:#1d4fb8; }
.state-warn { background:#fdf1d8; color:#8a5a00; } .state-stop { background:#fde8e6; color:#a52a1f; }
.state-go { background:#e3f4e8; color:#22663a; } .state-done { background:#d9efe0; color:#1b5230; }
.note { background:#fdf6e3; border:1px solid #ecd49a; border-radius:8px; padding:10px 12px; font-size:.9rem; margin:10px 0; }
.info { background:#eef5f8; border:1px solid #b9cfdb; border-radius:8px; padding:10px 12px; font-size:.9rem; margin:10px 0; }
.flash { border-radius:8px; padding:10px 14px; margin-bottom:14px; font-weight:600; }
.flash.ok { background:#e3f4e8; color:#1b5230; } .flash.err { background:#fde8e6; color:#a52a1f; }
.bar { height:10px; background:#eceff2; border-radius:999px; position:relative; margin:8px 0 4px; }
.bar i { position:absolute; left:0; top:0; bottom:0; border-radius:999px; background:#2457d6; }
.bar i.over { background:#c0392b; } .bar u { position:absolute; top:-4px; bottom:-4px; width:2px; background:#1c1f23; }
form.act { border-top:1px dashed var(--line); padding-top:12px; margin-top:12px; }
form.act:first-of-type { border-top:0; padding-top:0; margin-top:0; }
label { display:block; font-size:.86rem; color:var(--sub); margin:8px 0 4px; }
input[type=text], textarea, select { width:100%; padding:8px 10px; border:1px solid #cfd4da; border-radius:7px; font:inherit; background:#fff; }
textarea { min-height:84px; }
button.btn { margin-top:10px; padding:8px 14px; border-radius:7px; border:1px solid var(--accent); background:var(--accent); color:#fff; font:inherit; font-weight:600; cursor:pointer; }
button.btn.ghost { background:#fff; color:var(--accent); } button.btn.danger { background:#fff; color:#a52a1f; border-color:#e2a8a2; }
.row { display:flex; gap:8px; flex-wrap:wrap; }
ul.timeline { list-style:none; padding:0; margin:0; } ul.timeline li { padding:8px 0; border-bottom:1px solid var(--line); font-size:.9rem; }
ul.timeline time { color:var(--sub); font-size:.8rem; margin-right:6px; }
.muted { color:var(--sub); } .small { font-size:.85rem; }
ol.steps { padding-left:20px; margin:6px 0; } ol.steps li { margin-bottom:6px; }
ol.stepper { list-style:none; display:flex; gap:6px; padding:0; margin:0 0 14px; flex-wrap:wrap; }
ol.stepper li { flex:1 1 150px; background:#fff; border:1px solid var(--line); border-radius:8px; padding:8px 10px; font-size:.88rem; color:var(--sub); }
ol.stepper li b { display:inline-block; width:20px; height:20px; line-height:20px; text-align:center; border-radius:50%; background:#eceff2; color:#4a525c; font-size:.78rem; margin-right:4px; }
ol.stepper li.past { color:#22663a; border-color:#b5d9c0; background:#f3faf5; } ol.stepper li.past b { background:#22663a; color:#fff; }
ol.stepper li.now { color:var(--ink); border-color:var(--accent); font-weight:600; } ol.stepper li.now b { background:var(--accent); color:#fff; }
.overall { display:inline-block; padding:3px 10px; border-radius:6px; font-weight:600; font-size:.9rem; margin:6px 0; }
.overall-ok { background:#e3f4e8; color:#1b5230; } .overall-more { background:#fdf1d8; color:#8a5a00; }
.reading { border:1px solid var(--line); border-radius:8px; padding:10px 12px; margin:8px 0; background:#fbfbfc; }
.reading table td { font-size:.88rem; } .reading blockquote { margin:0; padding-left:8px; border-left:3px solid #b7c9f1; }
.reading pre { white-space:pre-wrap; word-break:break-word; font:inherit; font-size:.85rem; background:#fff; border:1px solid var(--line); border-radius:6px; padding:8px; margin:6px 0 0; }
details > summary { cursor:pointer; color:var(--sub); font-size:.88rem; margin:6px 0; }
footer { color:var(--sub); font-size:.8rem; padding:20px 0; border-top:1px solid var(--line); }
:focus-visible { outline:3px solid #1b3fa0; outline-offset:2px; }
.nowrap { white-space:nowrap; }
.demo-tag { display:inline-block; font-size:.78rem; font-weight:600; padding:2px 8px; border-radius:6px; background:#fdf6e3; border:1px solid #ecd49a; color:#8a5a00; white-space:nowrap; }
.now-strip { background:#fff; border:1px solid var(--accent); border-left-width:5px; border-radius:10px; padding:12px 16px; margin-bottom:14px; }
.now-strip p { margin:4px 0 0; }
.now-strip .who { font-weight:600; }
.summary-line { display:flex; gap:6px 18px; flex-wrap:wrap; margin:0 0 6px; padding:0; list-style:none; }
.summary-line li b { font-size:1.05rem; }
.mine-line { background:#f3f7ff; border:1px solid #c9d8f7; border-radius:10px; padding:10px 14px; margin-bottom:12px; }
.mine-line b { font-size:1.05rem; }
.flow-line { color:var(--sub); font-size:.88rem; margin:0 0 12px; }
a.open-link { display:inline-block; padding:2px 10px; border:1px solid var(--accent); border-radius:7px; font-weight:600; white-space:nowrap; color:var(--accent); background:#fff; }
a.open-link:hover { background:#eaf0fd; text-decoration:none; }
.decide { display:grid; grid-template-columns:1fr 1fr; gap:14px; align-items:end; }
.decide form.act { border-top:0; padding-top:0; margin-top:0; }
.asked { background:#f3f7ff; border:1px solid #c9d8f7; border-radius:8px; padding:10px 12px; margin:8px 0; }
.asked ol { margin:4px 0 0; padding-left:20px; }
details.fold { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:10px 18px; margin-bottom:14px; }
details.fold > summary { color:var(--ink); font-size:1rem; font-weight:600; margin:0; padding:4px 0; }
details.fold > summary span { color:var(--sub); font-weight:400; font-size:.85rem; }
details.fold[open] > summary { margin-bottom:10px; }
.scroll-hint { display:none; color:var(--sub); font-size:.78rem; margin:0 0 4px; }
@media (max-width:700px) {
  .wrap { padding:0 14px; }
  .brand { padding:10px 0 4px; gap:4px 10px; } .brand span { font-size:.78rem; }
  .role-hint { display:none; }
  .rolebar button, nav.main a { padding:8px 12px; }
  button.btn { min-height:44px; width:100%; }
  .decide { grid-template-columns:1fr; }
  .card, details.fold { padding:12px 12px; }
  .tablewrap table { min-width:560px; }
  .scroll-hint { display:block; }
  table.list thead { display:none; }
  table.list, table.list tbody, table.list tr, table.list td { display:block; width:100%; }
  table.list tr { display:grid; grid-template-columns:1fr 1fr; gap:6px 12px; border:1px solid var(--line); border-radius:10px; padding:10px 12px; margin-bottom:10px; background:#fff; }
  table.list tr.mine { background:#f3f7ff; border-color:#c9d8f7; }
  table.list td { border:0; padding:0; text-align:left; }
  table.list td.num { text-align:left; white-space:normal; }
  table.list td::before { content:attr(data-label); display:block; color:var(--sub); font-size:.78rem; }
  table.list td.name, table.list td.open { grid-column:1 / -1; } table.list td.name { font-weight:600; }
  table.list td.name::before, table.list td.open::before { content:none; }
  table.list a.open-link { display:flex; align-items:center; justify-content:center; min-height:44px; padding:9px 12px; }
}
`;

function layout({ title, active, role, flash, body, aiOn }) {
  const nav = [
    ["/", "할 일 목록", "home"],
    ["/tasks", "부서별 할 일", "tasks"],
    ["/log", "처리 기록", "log"],
    ["/correct", "거래처 정보 정정", "correct"],
    ["/about", "이 앱 설명", "about"],
  ]
    .map(([href, label, key]) => `<a href="${href}" class="${active === key ? "on" : ""}">${label}</a>`)
    .join("");
  const roleButtons = rules.ROLES.map(
    (r) => `<button name="role" value="${esc(r)}" class="${r === role ? "on" : ""}">${esc(r)}</button>`,
  ).join("");
  const flashHtml = flash && flash.text ? `<div class="flash ${flash.kind}">${esc(flash.text)}</div>` : "";
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · 장려금 지급 전 확인</title><style>${CSS}</style></head>
<body>
<header class="top"><div class="wrap">
  <div class="brand"><h1>장려금 지급 전 확인</h1><span>Corevia 영업지원 · 가상 회사의 오늘은 ${rules.AS_OF} · 심사 대상은 ${rules.PERIOD} 실적분</span></div>
  <nav class="main">${nav}</nav>
</div></header>
<div class="rolebar"><div class="wrap"><form method="post" action="/role">
  <span class="demo-tag">시연용 역할</span><span>지금 보는 사람:</span>${roleButtons}
  <span class="demo-tag">가상 데이터 · 앱 안 AI ${aiOn ? "연결됨" : "연결 안 됨"}</span>
  <span class="role-hint muted small">역할을 바꾸면 그 사람이 할 수 있는 일이 열려요. 시연용이라 로그인은 없어요.</span>
</form></div></div>
<main><div class="wrap">${flashHtml}${body}</div></main>
<footer><div class="wrap">가상 회사 Aurora 그룹의 가상 데이터예요. 실제 회사·거래처·계좌가 아니에요. ·
표시 뜻: ${["원본", "계산", "가정", "모의"].map((k) => `${tag(k)} ${TAG_HELP[k]}`).join(" · ")} ·
앱 안 AI: ${aiOn ? "연결됨" : "연결 안 됨(기본 문구로 대신해요)"}</div></footer>
</body></html>`;
}

function homePage({ state, units, role }) {
  const rows = [...units.entries()].map(([id, unit]) => {
    const record = state.cases[id];
    return { unit, record, actor: nextActor(record, unit) };
  });
  const mine = rows.filter((r) => r.actor === role);
  const count = (fn) => rows.filter(fn).length;
  rows.sort((p, q) => Number(q.actor === role) - Number(p.actor === role) || Number(q.unit.isGroup) - Number(p.unit.isGroup) || p.unit.key.localeCompare(q.unit.key));
  const body = `
<h2>이번 달 장려금 요청</h2>
<p class="lead">${rules.PERIOD} 실적에 대한 판매장려금 중 아직 지급하지 않은 요청이에요. 규정상 함께 심사해야 하는 관련 거래처는 한 건으로 합쳐서 봐요.</p>
<div class="mine-line"><b>${esc(role)}이 지금 처리할 차례: ${mine.length}건</b>${mine.length ? " — 아래 목록 맨 위에 파란 바탕으로 모아 뒀어요." : " — 다른 역할로 바꾸면 그 사람의 차례를 볼 수 있어요."}</div>
<p class="flow-line">일의 순서: ${STEPS.map(esc).join(" → ")}</p>
<p class="small muted" style="margin:0 0 12px">이번 달 요청 ${rows.length}건 ${tag("계산")} · 관련 거래처를 합친 요청 ${count((r) => r.unit.isGroup)}건 · 한도(${won(rules.LIMIT_KRW)})를 넘어 임원 승인이 필요한 요청 ${count((r) => r.unit.approverRole === rules.ROLE_EXEC)}건 · 지급 완료 ${count((r) => r.record.state === S.PAID)}건 ${tag("모의")}</p>
<div class="card"><table class="list">
<thead><tr><th>거래처</th><th class="num">이번 달 합계</th><th>승인해야 하는 사람</th><th>계좌 확인 신호</th><th>상태</th><th>다음에 할 사람</th><th></th></tr></thead>
<tbody>${rows
    .map(({ unit, record, actor }) => {
      const names = unit.agencies.map((a) => `${esc(a.agency_id)} ${esc(a.agency_name)}`).join("<br>");
      const signal = unit.accountSignals.length
        ? `<span class="state state-warn">있음</span> <span class="muted small">${esc([...new Set(unit.accountSignals.map((x) => x.agency_id))].join(", "))}</span>`
        : `<span class="muted">없음</span>`;
      return `<tr class="${actor === role ? "mine" : ""}">
<td class="name" data-label="거래처">${names}${unit.isGroup ? `<br><span class="state state-warn">관련 거래처 ${unit.agencyIds.length}곳 합침</span>` : ""}</td>
<td class="num" data-label="이번 달 합계"><span class="v">${won(unit.totalKrw)}${unit.totalKrw > rules.LIMIT_KRW ? ` <span class="small nowrap" style="color:#a52a1f">한도 초과</span>` : ""}</span></td>
<td data-label="승인해야 하는 사람"><span class="v nowrap">${esc(unit.approverRole)}</span></td><td data-label="계좌 확인 신호"><span class="v">${signal}</span></td>
<td data-label="상태"><span class="v">${stateBadge(record.state)} <span class="muted small nowrap">${STEP_OF[record.state] || "-"}/4 단계</span></span></td><td data-label="다음에 할 사람"><span class="v nowrap">${actor ? esc(actor) : `<span class="muted">없음</span>`}</span></td>
<td class="open"><a class="open-link" href="${caseUrl(record.id)}" aria-label="${esc(unit.agencyIds.join(", "))} 요청 열기">열기</a></td></tr>`;
    })
    .join("")}</tbody></table></div>
<p class="muted small">파란 바탕은 지금 보는 사람(${esc(role)})이 처리할 차례인 요청이에요.</p>`;
  return { title: "할 일 목록", active: "home", body };
}

function actionForms({ record, unit, role, draft, adoptable, pendingRound }) {
  const id = esc(record.id);
  const hidden = `<input type="hidden" name="id" value="${id}">`;
  const actor = nextActor(record, unit);
  const forms = [];
  const need = (who) => `<p class="muted">이 일은 <b>${esc(who)}</b>이 할 수 있어요. 위에서 "지금 보는 사람"을 바꿔 보세요.</p>`;

  if (record.state === S.NEW || record.state === S.RECHECK) {
    forms.push(
      role === rules.ROLE_SUPPORT
        ? `<form class="act" method="post" action="/case/do">${hidden}
<p>접수하면 앱이 관련 거래처·합계·승인자를 확정하고, 회계팀에 "받을 계좌 확인" 할 일을 만들어요.</p>
<button class="btn" name="action" value="intake">${record.state === S.RECHECK ? "다시 접수하기" : "접수하기"}</button></form>`
        : need(rules.ROLE_SUPPORT),
    );
  }
  if (record.state === S.ACCT_WAIT) {
    forms.push(
      role === rules.ROLE_ACCOUNTING
        ? `<form class="act" method="post" action="/case/do">${hidden}
<p>장려금을 받을 계좌가 그 거래처 것이 맞는지 확인해 주세요. 실제 서류 대신 화면에서 넣는 가상 입력이에요. ${tag("모의")}</p>
${unit.accountSignals.length ? `<div class="note"><b>확인 신호가 있어요.</b> 아래 "받을 계좌 확인" 칸의 내용을 보고, 무엇으로 확인했는지 메모를 꼭 남겨 주세요.</div>` : ""}
<label for="f-acct-result">확인 결과</label>
<select id="f-acct-result" name="result"><option value="ok">받을 계좌를 확인했어요</option><option value="need">확인하지 못했어요 (거래처에 증빙 요청)</option></select>
<label for="f-acct-evidence">확인한 증빙</label>
<select id="f-acct-evidence" name="evidence"><option>통장 사본</option><option>계좌 개설 확인서</option><option>사업자등록증과 예금주 대조</option></select>
<label for="f-acct-note">메모 ${unit.accountSignals.length ? "(꼭 적어 주세요)" : "(선택)"}</label><input type="text" id="f-acct-note" name="note" placeholder="예: 세 곳의 통장 사본을 받아 예금주가 각 거래처임을 확인했어요">
<button class="btn" name="action" value="acct">확인 결과 입력하기</button></form>`
        : need(rules.ROLE_ACCOUNTING),
    );
  }
  if (record.state === S.FIN_WAIT) {
    forms.push(
      role === rules.ROLE_FINANCE
        ? `<form class="act" method="post" action="/case/do">${hidden}
<p>아래에 펼쳐 둔 미수금 표를 보고 의견을 골라 주세요. ${tag("모의")}</p>
<label for="f-fin-opinion">재무팀 의견</label>
<select id="f-fin-opinion" name="opinion"><option value="ok">지급해도 괜찮아요</option><option value="plan_first">미수금 회수 계획을 먼저 받고 지급해요</option></select>
<label for="f-fin-note">덧붙일 말 (선택)</label><input type="text" id="f-fin-note" name="note" placeholder="예: 170일 넘은 건이 있어 회수 일정 확인이 필요해요">
<button class="btn" name="action" value="finance">의견 보내기</button></form>`
        : need(rules.ROLE_FINANCE),
    );
  }
  if (record.state === S.APPROVAL_WAIT) {
    if (role === unit.approverRole) {
      forms.push(`<div class="decide"><form class="act" method="post" action="/case/do">${hidden}
<label for="f-approve-note">승인하며 남길 말 (선택)</label><input type="text" id="f-approve-note" name="note">
<button class="btn" name="action" value="approve">승인하기</button></form>
<form class="act" method="post" action="/case/do">${hidden}
<label for="f-reject-reason">거절하는 이유 (꼭 적어 주세요)</label><input type="text" id="f-reject-reason" name="reason" placeholder="예: 세 거래처가 따로 영업한다는 자료가 없어요">
<button class="btn danger" name="action" value="reject">거절하기</button></form></div>`);
      if (unit.overdue.totalKrw > 0 && !record.finance) {
        forms.push(`<form class="act" method="post" action="/case/do">${hidden}
<p><b>선택:</b> 기한을 넘긴 미수금이 ${won(unit.overdue.totalKrw)} 있어요. 결정하기 전에 재무팀 의견을 들을 수 있어요. ${tag("가정")}</p>
<button class="btn ghost" name="action" value="askFinance">재무팀 의견 먼저 듣기</button></form>`);
      }
    } else {
      forms.push(`<p class="muted">승인·거절은 <b>${esc(unit.approverRole)}</b>만 할 수 있어요.</p>`);
    }
    if (role === unit.approverRole || role === rules.ROLE_SUPPORT) {
      const drafted = draft ? draft.questions.join("\n") : "";
      if (adoptable) {
        forms.push(`<form class="act" method="post" action="/case/do">${hidden}
<p>가장 최근 거래처 답변을 읽고 AI 가 다시 물을 질문을 냈어요. 아래 입력 칸에 넣은 뒤 고쳐서 보낼 수 있어요. 넣기만 해서는 보내지지 않아요. ${tag("AI")}</p>
<button class="btn ghost" name="action" value="adopt">AI 가 낸 질문 넣기</button></form>`);
      }
      forms.push(`<form class="act" method="post" action="/case/do">${hidden}
<p><b>자료가 부족하면</b> 거래처에 물어볼 질문을 만들어 보낼 수 있어요.</p>
<label for="f-concern">무엇이 궁금한가요? (AI가 질문을 쓸 때 참고해요, 선택)</label>
<input type="text" id="f-concern" name="concern" value="${esc(draft ? draft.concern : "")}" placeholder="예: 세 곳이 정말 따로 영업하는지">
<button class="btn ghost" name="action" value="draft">질문 초안 만들기</button>
${draft ? `<p class="small muted">초안을 만든 곳: ${draft.by === "AI" ? `${tag("AI")} ${esc(draft.model || "")}` : `기본 문구 (${esc(draft.reason || "")})`} · 고쳐서 써도 돼요.</p>` : ""}
<label for="f-questions">거래처에 보낼 질문 (한 줄에 하나씩)</label>
<textarea name="questions" id="f-questions" placeholder="질문 초안을 만들거나 직접 적어 주세요">${esc(drafted)}</textarea>
<input type="hidden" name="draftedBy" value="${esc(draft ? draft.by : "사람")}">
<button class="btn" name="action" value="requestInfo">자료 요청하기</button></form>`);
    }
  }
  if (record.state === S.INFO_WAIT) {
    forms.push(
      role === rules.ROLE_SUPPORT
        ? `<form class="act" method="post" action="/case/do">${hidden}
${
  pendingRound
    ? `<div class="asked"><b>이번에 답변을 받아야 하는 질문</b> <span class="muted small">${esc(pendingRound.askedBy)} · ${when(pendingRound.askedAt)} · 질문 초안: ${pendingRound.draftedBy === "AI" ? tag("AI") : esc(pendingRound.draftedBy)}</span>
<ol>${pendingRound.questions.map((q) => `<li>${esc(q)}</li>`).join("")}</ol></div>`
    : ""
}
<p>거래처가 보낸 답변을 넣어 주세요. 실제 거래처 대신 여기에 직접 적는 가상 입력이에요. ${tag("모의")}</p>
<label for="f-reply">거래처 답변</label><textarea id="f-reply" name="reply" placeholder="예: 세 회사는 가족이 운영하는 별도 법인입니다. 사업자등록증은 보냈고 임대차 계약서는 아직 없습니다."></textarea>
<p class="small muted">이 글은 AI 에 보내져요. 필요 없는 개인 정보는 적지 마세요. 등록된 대표자·주소·계좌와 같은 글자, 번호 꼴의 숫자는 가려서 보내지만 모두 잡지는 못해요. 입력하는 사이 요청이 바뀌면 이 답변은 반영되지 않고 다시 입력해야 해요.</p>
<button class="btn" name="action" value="reply">답변 입력하고 다시 검토 올리기</button></form>`
        : need(rules.ROLE_SUPPORT),
    );
  }
  if (record.state === S.REJECTED) {
    forms.push(
      role === rules.ROLE_SUPPORT
        ? `<form class="act" method="post" action="/case/do">${hidden}
<label for="f-resubmit-note">무엇을 보완했나요?</label><input type="text" id="f-resubmit-note" name="note" placeholder="예: 거래처에서 사업자등록증과 임대차 계약서를 받았어요">
<button class="btn" name="action" value="resubmit">보완해서 다시 올리기</button></form>`
        : need(rules.ROLE_SUPPORT),
    );
  }
  if (record.state === S.PAY_HOLD) {
    forms.push(
      role === rules.ROLE_SUPPORT
        ? `<form class="act" method="post" action="/case/do">${hidden}
<p>재무팀 의견에 따라 지급을 잠시 미뤘어요. 거래처가 보낸 미수금 회수 계획을 넣어 주세요. ${tag("모의")}</p>
<label for="f-plan">거래처 회수 계획</label><input type="text" id="f-plan" name="plan" placeholder="예: 7월 31일까지 절반, 8월 31일까지 나머지를 입금">
<button class="btn" name="action" value="plan">회수 계획 입력하기</button></form>`
        : need(rules.ROLE_SUPPORT),
    );
  }
  if (record.state === S.PAY_READY) {
    forms.push(
      role === rules.ROLE_ACCOUNTING
        ? `<form class="act" method="post" action="/case/do">${hidden}
<p>이번에 지급할 금액은 <b>${won(unit.payableKrw)}</b>이에요. 실제 송금은 하지 않고, 은행 처리 결과를 직접 골라 넣어요. ${tag("모의")}</p>
<label for="f-pay-result">은행 지급 결과</label>
<select id="f-pay-result" name="result"><option value="ok">지급 완료</option><option value="retry">전송 실패 (같은 계좌로 다시 보내기)</option><option value="account">계좌 문제로 실패 (계좌 확인부터 다시)</option></select>
<label for="f-pay-note">덧붙일 말 (선택)</label><input type="text" id="f-pay-note" name="note">
<button class="btn" name="action" value="pay">지급 결과 입력하기</button></form>`
        : need(rules.ROLE_ACCOUNTING),
    );
  }
  if (record.state === S.PAID) forms.push(`<p>지급까지 끝난 요청이에요. 더 할 일이 없어요.</p>`);
  if (!forms.length) forms.push(`<p class="muted">지금은 할 수 있는 일이 없어요.</p>`);
  return `<div class="card"><h3>지금 할 수 있는 일 <span class="muted small">— 다음 차례: ${actor ? esc(actor) : "없음"}</span></h3>${forms.join("")}</div>`;
}

// 거래처 답변을 질문별로 읽은 결과. AI 의견과 사람의 결정을 섞지 않는다.
// current: 지금의 등록 정보에서 만든 분석인가. viaAccounting: 회계팀이 요청한 회차인가.
function readingBlock(round, { current, viaAccounting }) {
  const reading = round.reading;
  if (!reading) return "";
  const madeBy =
    reading.by === "AI"
      ? `${tag("AI")} <span class="muted small">${esc(reading.model || "")}</span>`
      : `<span class="muted small">기본 문구 — ${esc(reading.reason || "AI 연결 안 됨")}</span>`;

  // 예전 형식으로 저장된 결과는 요약만 보여 준다.
  if (!Array.isArray(reading.perQuestion)) {
    return `<div class="reading"><b>답변을 읽은 결과</b> ${madeBy}<br>${esc(reading.summary || "")}</div>`;
  }

  const input = reading.input || {};
  const failed = reading.by !== "AI";
  // 실제로 AI 에 보낸 글이 있을 때만 "보냈다"고 말한다. 부르지 않았으면 보낸 글도 없다.
  const wasSent = reading.sentToModel !== false && reading.sentText !== null && reading.sentText !== undefined;
  const rows = reading.perQuestion
    .map((q) => {
      const quote = q.quote
        ? `<blockquote>${esc(q.quote)}</blockquote>${q.originalQuote && q.originalQuote !== q.quote ? `<span class="muted small">답변 원문에서는: ${esc(q.originalQuote)}</span>` : ""}`
        : `<span class="muted">없음</span>`;
      const status = q.status === STATUS_UNKNOWN ? `<b>${esc(q.status)}</b><br><span class="muted small">${esc(q.reason || "")}</span>` : `<b>${esc(q.status)}</b>`;
      return `<tr><td>${esc(q.question)}</td><td>${status}</td><td>${quote}</td><td>${q.note ? `${esc(q.note)} <span class="muted small">(AI 참고)</span>` : ""}</td></tr>`;
    })
    .join("");
  const notices = [
    input.replyTruncated
      ? `<div class="note">AI 는 답변의 앞 ${MAX_REPLY_CHARS.toLocaleString("ko-KR")}자만 읽었어요(전체 ${Number(input.replyOriginalChars || input.replyFullChars || 0).toLocaleString("ko-KR")}자). 뒷부분은 직접 읽어 주세요.</div>`
      : "",
    input.questionsTruncated ? `<div class="note">질문이 많아 앞의 ${MAX_QUESTIONS}개만 AI 에 보냈어요. 나머지 질문은 직접 확인해 주세요.</div>` : "",
    failed
      ? `<div class="note"><b>AI 가 답변을 읽지 못했어요.</b> ${wasSent ? "AI 에 보냈지만 결과를 쓰지 못했어요." : "이 답변은 AI 에 보내지 않았어요."} 아래 표의 "판단 못함"은 AI 가 읽은 결과가 아니에요. 답변 원문을 직접 읽고 판단해 주세요.</div>`
      : "",
  ].join("");
  const followUps =
    reading.followUps && reading.followUps.length
      ? `<p style="margin:8px 0 4px"><b>AI 가 낸 다시 물을 질문</b> ${tag("AI")} <span class="muted small">(참고)</span></p>
<ol class="steps">${reading.followUps.map((q) => `<li>${esc(q)}</li>`).join("")}</ol>
${
  viaAccounting
    ? `<p class="small muted">회계팀이 요청한 확인에서는 이 질문이 자동으로 넘어가지 않아요. 다시 물으려면 계좌 확인에서 "확인하지 못했어요"를 고르고, 필요하면 메모 칸에 옮겨 적어 주세요.</p>`
    : `<p class="small muted">보내려면 승인하는 사람이 "AI 가 낸 질문 넣기"를 누르고, 고친 뒤 "자료 요청하기"를 눌러야 해요.</p>`
}`
      : "";
  const sent = !wasSent
    ? failed
      ? ""
      : `<p class="small muted">AI 에 보낸 글이 기록돼 있지 않아요.</p>`
    : `<details><summary>AI 에 보낸 글 보기 (개인 정보로 보이는 부분은 가려서 보냈어요)</summary><pre>${esc(reading.sentText)}</pre>
<p class="small muted">가림은 등록된 대표자·주소·계좌와 글자가 같거나 번호 꼴인 부분만 잡아요. 등록 정보에 없는 이름 같은 것은 그대로 나갈 수 있어요.</p></details>`;
  const body = `<b>답변을 질문별로 읽은 결과</b> ${madeBy}
${current ? `<br><span class="overall ${reading.overall === OVERALL_OK ? "overall-ok" : "overall-more"}">${esc(reading.overall)}</span>` : ""}
${notices}
<p class="scroll-hint">← 표를 옆으로 밀어서 볼 수 있어요 →</p>
<div class="tablewrap"><table><thead><tr><th>우리가 보낸 질문</th><th>${failed ? "판정" : "AI 판정"}</th><th>답변에서 찾은 문장</th><th>${failed ? "메모" : "AI 메모"}</th></tr></thead><tbody>${rows}</tbody></table></div>
${failed ? "" : `<p class="small" style="margin:8px 0 0"><b>AI 는 답변 글만 읽었어요. 인용이 질문에 맞는 답인지는 직접 확인해 주세요. 서류나 계좌·예금주를 확인한 것이 아니에요.</b></p>`}
${current ? followUps : ""}
${sent}`;
  if (!current) {
    return `<div class="reading"><details><summary><b>정보가 바뀌기 전의 분석이에요.</b> 지금 판단에 쓰지 말아 주세요. (눌러서 보기)</summary>${body}</details></div>`;
  }
  return `<div class="reading">${body}</div>`;
}

function casePage({ state, units, id, role, draft }) {
  const record = state.cases[id];
  if (!record) return null;
  const logs = state.log.filter((l) => l.caseId === id);
  const timelineBody = logs.length
    ? `<ul class="timeline">${logs.map((l) => `<li><time>${when(l.at)}</time><b>${esc(l.actor)}</b> ${tag(l.kind)} ${esc(l.text)}</li>`).join("")}</ul>`
    : `<p class="muted">아직 기록이 없어요.</p>`;
  const timeline = `<div class="card"><h3>이 요청의 처리 기록</h3>${timelineBody}</div>`;
  const timelineFold = `<details class="fold"><summary>이 요청의 처리 기록 <span>${logs.length}건 · 눌러서 펼치기</span></summary>${timelineBody}</details>`;

  if (record.state === S.SUPERSEDED || !units.get(id)) {
    const ended = record.state === S.SUPERSEDED;
    const body = `<p><a href="/">← 할 일 목록</a></p>
<h2>${esc(record.agencyIds.join(", "))} ${stateBadge(record.state)}</h2>
${
  ended
    ? `<div class="note">거래처 등록 정보가 바뀌어 묶음이 달라졌어요. 이 요청은 끝났어요. ${
        record.supersededBy ? `대신 <a href="${caseUrl(record.supersededBy)}">${esc(record.supersededBy)}</a> 에서 다시 심사해요.` : "남은 지급액이 없어 새 요청은 만들지 않았어요."
      } 바뀌기 전 상태는 "${esc(record.previousState || "")}"였어요.</div>`
    : `<div class="info">지급이 끝난 요청의 기록이에요. 그 뒤 등록 정보가 바뀌어 지금의 묶음과는 달라요. 지급 기록은 지우지 않고 그대로 둬요.</div>`
}
${record.payment ? `<div class="card"><h3>지급 기록 ${tag("모의")}</h3><p style="margin:0">${won(record.payment.amountKrw || 0)} · ${esc((record.payment.rebateIds || []).join(", "))} · ${when(record.payment.at)}</p></div>` : ""}
${timeline}`;
    return { title: record.agencyIds.join(", "), active: "home", body };
  }

  const unit = units.get(id);
  const actor = nextActor(record, unit);
  const rounds = record.info || [];
  const lastRound = rounds[rounds.length - 1];
  const adoptable = Boolean(
    record.state === S.APPROVAL_WAIT &&
      lastRound &&
      lastRound.reply &&
      lastRound.returnTo === S.APPROVAL_WAIT &&
      lastRound.reading &&
      lastRound.reading.by === "AI" &&
      lastRound.reading.followUps &&
      lastRound.reading.followUps.length &&
      isReadingCurrent(lastRound.reading, unit, state),
  );
  const paidElsewhere = unit.paidRows.filter((r) => (state.payments[r.rebate_id] || {}).caseId !== id);
  const pct = Math.min(100, Math.round((unit.totalKrw / (rules.LIMIT_KRW * 2)) * 100));
  const over = unit.totalKrw > rules.LIMIT_KRW;
  const summary = `<div class="card">
<h3>한눈에 보기</h3>
<ul class="summary-line">
  <li>이번 달 합계 <b class="nowrap">${won(unit.totalKrw)}</b> ${tag("계산")}</li>
  <li>승인해야 하는 사람 <b class="nowrap">${esc(unit.approverRole)}</b> ${tag("계산")}</li>
  <li>받을 계좌 확인 신호 <b>${unit.accountSignals.length ? "있음" : "없음"}</b> ${tag("계산")}</li>
  <li>회계팀 계좌 확인 <b>${record.accountCheck ? esc(record.accountCheck.result) : "아직"}</b> ${tag("모의")}</li>
  ${unit.overdue.totalKrw > 0 ? `<li>기한을 넘긴 미수금 <b class="nowrap">${won(unit.overdue.totalKrw)}</b> <span class="muted small">(참고)</span></li>` : ""}
</ul>
<div class="bar"><i class="${over ? "over" : ""}" style="width:${pct}%"></i><u style="left:50%"></u></div>
<p class="small muted">세로선이 한도 ${won(rules.LIMIT_KRW)}이에요. 한도 이하는 영업지원팀이, 넘으면 영업임원이 승인해요. 관련 거래처는 합쳐서 한도와 비교해요. ${tag("원본")}</p>
${record.replaces && record.replaces.length ? `<div class="note">등록 정보가 정정되어 새로 묶인 요청이에요. 이전 요청(${record.replaces.map((r) => `<a href="${caseUrl(r)}">${esc(r)}</a>`).join(", ")})의 승인은 그대로 쓸 수 없어 다시 접수해야 해요.</div>` : ""}
${record.state === S.RECHECK ? `<div class="note">정보가 바뀌어 처음 단계로 돌아왔어요. 지급 전의 승인과 계좌 확인은 취소됐고, 다시 접수해야 해요.</div>` : ""}
${paidElsewhere.length ? `<div class="note">다른 요청에서 이미 지급된 건이 있어요: ${esc(paidElsewhere.map((r) => `${r.agency_id} ${won(r.rebate_amount_krw)}`).join(", "))}. 한도는 이 금액까지 합쳐서 보고, 이 요청에서는 ${record.payment ? `<b>${won(record.payment.amountKrw)}</b>만 지급했어요` : `남은 <b>${won(unit.payableKrw)}</b>만 지급해요`}. 같은 건을 두 번 지급하지 않아요.</div>` : ""}
${record.state === S.PAID && record.payment ? `<div class="info">이 요청으로 <b>${won(record.payment.amountKrw)}</b>을 지급했어요 ${tag("모의")} (${esc(record.payment.rebateIds.join(", "))}).</div>` : ""}
</div>`;

  const explain = record.explain
    ? `<div class="card"><h3>쉬운 설명 ${record.explain.by === "AI" ? `${tag("AI")} <span class="muted small">${esc(record.explain.model || "")}</span>` : `<span class="muted small">기본 문구 — ${esc(record.explain.reason || "AI 연결 안 됨")}</span>`}</h3>
<p style="margin:0;white-space:pre-line">${esc(record.explain.text)}</p>
<p class="small muted" style="margin:8px 0 0">숫자와 승인자는 AI가 아니라 코드가 계산했어요. AI는 그 결과를 풀어 쓰기만 해요. 결정은 사람이 해요.</p></div>`
    : "";

  const agenciesTable = `<div class="tablewrap"><table><thead><tr><th>거래처</th><th>대표자</th><th>주소</th><th>등록 계좌</th></tr></thead><tbody>${unit.agencies
    .map((a) => {
      const cell = (field) =>
        `${esc(a[field])}${a._corrected[field] ? ` ${tag("가정")}<br><span class="muted small">정정 전: ${esc(a._corrected[field].from)}</span>` : ""}`;
      return `<tr><td>${esc(a.agency_id)} ${esc(a.agency_name)}<br><span class="muted small">m_agency_cv.csv ${a._line}번째 줄</span></td><td>${cell("representative_name")}</td><td>${cell("address")}</td><td>${cell("bank_account_no")}</td></tr>`;
    })
    .join("")}</tbody></table></div>`;
  const linksBlock = unit.isGroup
    ? `<p>등록된 <b>대표자·주소·계좌 중 두 가지 이상이 같은</b> 거래처끼리 이었어요. A와 B가 이어지고 A와 C가 이어지면 A·B·C를 한 묶음으로 봐요. ${tag("원본")}</p>
<p class="scroll-hint">← 표를 옆으로 밀어서 볼 수 있어요 →</p><div class="tablewrap"><table><thead><tr><th>이어진 두 곳</th><th>같은 정보</th><th>근거</th></tr></thead><tbody>${unit.links
        .map(
          (l) =>
            `<tr><td>${esc(l.a)} ↔ ${esc(l.b)}</td><td>${l.matches.map((m) => `${esc(m.label)}: ${esc(m.value)}`).join("<br>")}</td><td>${l.matches.map((m) => `${esc(m.basis)} ${tag(m.source)}`).join("<br>")}</td></tr>`,
        )
        .join("")}</tbody></table></div>
<div class="info">같은 정보가 있으면 규정상 <b>합쳐서 한도와 비교</b>해야 해요. 잘못이 있다고 정해진 것은 아니에요. 가족 회사나 같은 건물처럼 정당한 이유가 있을 수 있어요.</div>`
    : `<p>다른 거래처와 같은 정보가 두 가지 미만이라 <b>단독</b>으로 심사해요.</p>`;
  const near = unit.nearPairs.length
    ? `<p class="small muted">한 가지만 같은 거래처: ${unit.nearPairs.map((p) => `${esc(p.a)} ↔ ${esc(p.b)} (${p.matches.map((m) => esc(m.label)).join(", ")})`).join(" · ")}. 한 가지만 같으면 묶지 않아요.</p>`
    : "";
  const groupCard = `<div class="card"><h3>누구의 요청인가, 왜 이렇게 묶였나</h3>${linksBlock}${agenciesTable}${near}</div>`;

  const accountCard = `<div class="card"><h3>받을 계좌 확인 <span class="muted small">2단계 · 회계팀</span></h3>
<div class="note"><b>우리가 추가한 규칙</b> ${tag("가정")} 지급 전에 회계팀이 장려금을 받을 계좌를 확인해요. 원본 규정에는 없는 절차예요.
원본에는 "실제로 장려금을 보낸 계좌"와 "은행 처리 결과" 자료가 없어서, 이 확인을 화면 입력으로 대신해요.</div>
${
  unit.accountSignals.length
    ? `<p><b>확인 신호</b> — 더 꼼꼼히 보라는 표시예요. 잘못이 있다는 뜻이 아니에요.</p>
<table><tbody>${unit.accountSignals.map((x) => `<tr><td>${esc(x.agency_id)}</td><td><b>${esc(x.kind)}</b> ${tag(x.source)}<br>${esc(x.detail)}</td></tr>`).join("")}</tbody></table>
<p class="small muted">입금 계좌는 거래처가 우리에게 돈을 보낸 계좌예요. 장려금을 받을 계좌라고 보지 않고, 이 계좌로 지급하지도 않아요. 다른 사람이 대신 낸 것일 수도 있어요.</p>`
    : `<p class="muted">확인 신호가 없어요. 그래도 지급 전 계좌 확인은 똑같이 거쳐요.</p>`
}
${
  record.accountCheck
    ? `<p><b>회계팀 확인</b> ${tag("모의")} ${esc(record.accountCheck.result)} · 증빙: ${esc(record.accountCheck.evidence)} ${esc(record.accountCheck.note)} <span class="muted small">${when(record.accountCheck.at)}</span></p>`
    : `<p class="muted">아직 확인 전이에요.</p>`
}</div>`;

  const thisMonth = `<div class="card"><h3>이번 달 장려금 내역 ${tag("원본")}</h3>
<p class="scroll-hint">← 표를 옆으로 밀어서 볼 수 있어요 →</p><div class="tablewrap"><table><thead><tr><th>번호</th><th>거래처</th><th class="num">판매 실적</th><th class="num">장려금</th><th>원본 상태</th><th>이 앱에서</th><th>원본 위치</th></tr></thead><tbody>${unit.rebateRows
    .map(
      (r) =>
        `<tr><td>${esc(r.rebate_id)}</td><td>${esc(r.agency_id)}</td><td class="num">${won(r.sales_performance_krw)}</td><td class="num">${won(r.rebate_amount_krw)}</td><td>${esc(r.approval_status)}</td><td>${unit.paidRows.includes(r) ? `지급 완료 ${tag("모의")}` : "지급 전"}</td><td class="muted small">sales_rebate_payment_cv.csv ${r._line}번째 줄</td></tr>`,
    )
    .join("")}
<tr><td colspan="3"><b>한도와 비교할 합계</b> ${tag("계산")}</td><td class="num"><b>${won(unit.totalKrw)}</b></td><td colspan="3"></td></tr>
<tr><td colspan="3"><b>이번에 지급할 금액</b> ${tag("계산")}</td><td class="num"><b>${won(unit.payableKrw)}</b></td><td colspan="3"></td></tr></tbody></table></div></div>`;

  const past = unit.history.filter((m) => m.period !== unit.period);
  const mismatch = past.some((m) => m.requiredApprover === rules.ROLE_EXEC && !m.recordedApprovers.includes(rules.ROLE_EXEC));
  const historyCard = `<details class="fold"><summary>지난 달 기록 <span>${past.length}개월 · ${mismatch ? "확인이 필요한 정황이 있어요 · " : ""}눌러서 펼치기</span></summary>
<p class="scroll-hint">← 표를 옆으로 밀어서 볼 수 있어요 →</p>
<div class="tablewrap"><table><thead><tr><th>실적 월</th><th class="num">합계 ${tag("계산")}</th><th>지금 등록 정보로 보면 필요한 승인자 ${tag("계산")}</th><th>그때 기록된 승인자 ${tag("원본")}</th></tr></thead><tbody>${past
    .map(
      (m) =>
        `<tr><td>${esc(m.period)}</td><td class="num">${won(m.totalKrw)}</td><td>${esc(m.requiredApprover)}</td><td>${m.recordedApprovers.length ? esc(m.recordedApprovers.join(", ")) : `<span class="muted">기록 없음</span>`}</td></tr>`,
    )
    .join("")}</tbody></table></div>
${mismatch ? `<div class="note">지금 등록 정보로 합쳐 보면 한도를 넘는 달이 있는데, 그때는 영업지원팀 승인으로 기록돼 있어요. 다만 <b>그 당시의 등록 정보는 원본에 없어서</b> 그때 규정을 어겼다고 단정할 수 없어요. 확인이 필요한 정황으로만 봐 주세요.</div>` : ""}</details>`;

  const overdueOpen = record.state === S.FIN_WAIT || record.state === S.PAY_HOLD;
  const financeCard =
    record.finance || record.collectionPlan
      ? `<div class="card"><h3>재무팀 의견과 회수 계획</h3>
${record.finance ? `<p><b>재무팀 의견</b> ${tag("모의")} ${record.finance.opinion === "ok" ? "지급해도 괜찮아요." : "미수금 회수 계획을 먼저 받고 지급해요."} ${esc(record.finance.note)} <span class="muted small">${when(record.finance.at)}</span></p>` : ""}
${record.collectionPlan ? `<p><b>거래처 회수 계획</b> ${tag("모의")} ${esc(record.collectionPlan.text)}</p>` : ""}</div>`
      : "";
  const overdueCard = `<details class="fold"${overdueOpen ? " open" : ""}><summary>참고: 기한을 넘긴 미수금 <span>${unit.overdue.rows.length ? `${unit.overdue.rows.length}건 · ${won(unit.overdue.totalKrw)}` : "없음"} · 눌러서 ${overdueOpen ? "접기" : "펼치기"}</span></summary>
<p class="small muted" style="margin:0 0 6px">${tag("원본")} 미수금 자료에서 가져왔어요.</p>
${
  unit.overdue.rows.length
    ? `<p class="scroll-hint">← 표를 옆으로 밀어서 볼 수 있어요 →</p><div class="tablewrap"><table><thead><tr><th>미수금 번호</th><th>거래처</th><th>내야 했던 날</th><th class="num">아직 못 받은 돈</th><th class="num">지난 날수 ${tag("계산")}</th></tr></thead><tbody>${unit.overdue.rows
        .map(
          (x) =>
            `<tr><td>${esc(x.ar_id)}</td><td>${esc(x.agency_id)}</td><td>${esc(x.due_date)}</td><td class="num">${won(x.outstanding_krw)}</td><td class="num">${x.days_overdue}일${x.days_overdue >= rules.OVERDUE_DAYS_RULE ? " ⚑" : ""}</td></tr>`,
        )
        .join("")}</tbody></table></div>`
    : `<p class="muted">기한을 넘긴 미수금이 없어요.</p>`
}
<div class="info"><b>참고 정보예요.</b> 이 숫자만으로 지급을 막지 않아요. ⚑ 는 기한을 ${rules.OVERDUE_DAYS_RULE}일 이상 넘긴 건이에요 ${tag("가정")}.
승인하는 사람이 원하면 결정 전에 재무팀 의견을 들을 수 있어요(선택 절차, 원본 규정에 없음).</div></details>`;

  // 영업지원팀이 답변을 넣을 차례면, 답해야 하는 질문은 입력 칸 바로 위에 보여 준다.
  const pendingRound = record.state === S.INFO_WAIT && role === rules.ROLE_SUPPORT && lastRound && !lastRound.reply ? lastRound : null;
  const roundHtml = (round, i) => `<p><b>${i + 1}번째 요청</b> <span class="muted small">${esc(round.askedBy)} · ${when(round.askedAt)} · 질문 초안: ${round.draftedBy === "AI" ? tag("AI") : esc(round.draftedBy)}</span></p>
<ol class="steps">${round.questions.map((q) => `<li>${esc(q)}</li>`).join("")}</ol>
${
  round.reply
    ? `<p><b>거래처 답변 원문</b> ${tag("모의")}<br>${esc(round.reply)}</p>
${readingBlock(round, { current: isReadingCurrent(round.reading, unit, state), viaAccounting: round.returnTo === S.ACCT_WAIT })}`
    : `<p class="muted">아직 답변이 없어요.</p>`
}`;
  const shownRounds = rounds.map((round, i) => ({ round, i })).filter((x) => x.round !== pendingRound);
  const newest = shownRounds[shownRounds.length - 1];
  const older = shownRounds.slice(0, -1);
  const infoCard = !shownRounds.length
    ? ""
    : pendingRound
      ? `<details class="fold"><summary>이전 요청 ${shownRounds.length}건 보기 <span>거래처에 물어본 것과 답변</span></summary>${shownRounds.map((x) => roundHtml(x.round, x.i)).join("")}</details>`
      : `<div class="card"><h3>거래처에 물어본 것과 답변 <span class="muted small">가장 최근 요청</span></h3>${roundHtml(newest.round, newest.i)}
${older.length ? `<details><summary>이전 요청 ${older.length}건 보기</summary>${older.map((x) => roundHtml(x.round, x.i)).join("")}</details>` : ""}</div>`;

  const decision = record.approval
    ? `<div class="card"><h3>결정</h3><p style="margin:0"><b>${esc(record.approval.by)}</b>이 <b>${esc(record.approval.decision)}</b>했어요 <span class="muted small">${when(record.approval.at)} · 그때 합계 ${won(record.approval.totalKrw)}</span><br>${esc(record.approval.note)}</p>
${record.payment ? `<p style="margin:8px 0 0"><b>은행 지급 결과</b> ${tag("모의")} ${esc(record.payment.result)} ${esc(record.payment.note)}</p>` : ""}</div>`
    : "";

  const body = `<p><a href="/">← 할 일 목록</a></p>
<h2>${unit.agencies.map((a) => `${esc(a.agency_id)} ${esc(a.agency_name)}`).join(" · ")} ${stateBadge(record.state)}</h2>
<p class="lead">${esc(unit.period)} 실적분 판매장려금 요청${unit.isGroup ? ` · 관련 거래처 ${unit.agencyIds.length}곳을 합친 요청` : ""}</p>
<div class="now-strip">${stateBadge(record.state)} <span class="who">다음 차례: ${actor ? esc(actor) : "없음"}</span> <span class="muted small nowrap">${STEP_OF[record.state] || "-"}/4 단계</span>
<p>${esc(NEXT_TEXT[record.state] || "")}${actor && actor !== role ? ` 지금 보는 사람(${esc(role)})의 차례가 아니에요.` : ""}</p></div>
${stepper(record.state)}${summary}${pendingRound ? "" : infoCard}${financeCard}${actionForms({ record, unit, role, draft, adoptable, pendingRound })}${pendingRound ? infoCard : ""}${explain}${decision}${accountCard}${groupCard}${thisMonth}${historyCard}${overdueCard}${timelineFold}`;
  return { title: unit.agencyIds.join(", "), active: "home", body };
}

function tasksPage({ state, role }) {
  const sections = rules.ROLES.map((dept) => {
    const open = state.tasks.filter((t) => t.dept === dept && t.status === "열림");
    return `<div class="card"><h3>${esc(dept)} ${dept === role ? `<span class="state state-wait">지금 보는 사람</span>` : ""} <span class="muted small">열린 일 ${open.length}개</span></h3>
${
  open.length
    ? `<table><tbody>${open.map((t) => `<tr><td>${esc(t.title)}</td><td class="muted small">${esc(t.caseId || "")}</td><td class="muted small">${when(t.createdAt)}</td><td class="nowrap">${t.caseId ? `<a class="open-link" href="${caseUrl(t.caseId)}">열기</a>` : ""}</td></tr>`).join("")}</tbody></table>`
    : `<p class="muted" style="margin:0">열린 일이 없어요.</p>`
}</div>`;
  }).join("");
  const closed = state.tasks.filter((t) => t.status !== "열림");
  const body = `<h2>부서별 할 일</h2>
<p class="lead">요청이 진행되면 앱이 다음 부서에 할 일을 자동으로 만들어요. 일이 끝나거나 요청이 바뀌면 닫아요.</p>
${sections}
<div class="card"><h3>끝난 일 <span class="muted small">${closed.length}개</span></h3>${
    closed.length
      ? `<table><tbody>${closed
          .slice(-30)
          .reverse()
          .map((t) => `<tr><td>${esc(t.dept)}</td><td>${esc(t.title)}</td><td class="muted small">${esc(t.caseId || "")}</td><td>${esc(t.status)}</td></tr>`)
          .join("")}</tbody></table>`
      : `<p class="muted" style="margin:0">아직 없어요.</p>`
  }</div>`;
  return { title: "부서별 할 일", active: "tasks", body };
}

function logPage({ state }) {
  const logs = [...state.log].reverse();
  const body = `<h2>처리 기록</h2>
<p class="lead">누가 언제 무엇을 했는지 전부 남아요. 앱이 직접 처리한 일은 ${tag("실제")}, 가상으로 넣은 회신은 ${tag("모의")}, 우리가 추가한 규칙·입력은 ${tag("가정")}으로 표시해요.</p>
<div class="card">${
    logs.length
      ? `<ul class="timeline">${logs
          .map((l) => `<li><time>${when(l.at)}</time><b>${esc(l.actor)}</b> ${tag(l.kind)} ${l.caseId ? `<a href="${caseUrl(l.caseId)}">${esc(l.caseId)}</a> ` : ""}${esc(l.text)}</li>`)
          .join("")}</ul>`
      : `<p class="muted" style="margin:0">아직 기록이 없어요. 할 일 목록에서 요청을 접수해 보세요.</p>`
  }</div>`;
  return { title: "처리 기록", active: "log", body };
}

function correctPage({ state, source, role }) {
  const current = rules.currentAgencies(source.agencies, state.corrections);
  const options = [...current.values()].map((a) => `<option value="${esc(a.agency_id)}">${esc(a.agency_id)} ${esc(a.agency_name)} — ${esc(a.representative_name)} / ${esc(a.address)}</option>`).join("");
  const exampleAgency = current.get("DEMO-03");
  const body = `<h2>거래처 정보 정정</h2>
<p class="lead">거래처의 대표자·주소·계좌가 바뀌었거나 잘못 등록돼 있었을 때 넣어요. 정정하면 앱이 묶음을 다시 계산해요. 그 거래처가 들어 있는 요청은 지급 전이면 승인과 계좌 확인을 취소하고 처음 단계로 돌려요. 이미 지급한 기록은 지우지 않고 사후 확인 할 일만 만들어요.</p>
<div class="note">여기에 넣는 정정은 가상 입력이에요 ${tag("가정")}. 원본 파일은 바뀌지 않고, 정정 내용은 따로 저장돼요.</div>
<div class="card"><h3>정정 입력</h3>
${
  role === rules.ROLE_SUPPORT
    ? `<form method="post" action="/correct">
<label for="f-agency">거래처</label><select id="f-agency" name="agency_id">${options}</select>
<label for="f-field">바꿀 항목</label><select id="f-field" name="field">${rules.MATCH_FIELDS.map((f) => `<option value="${f.field}">${f.label}</option>`).join("")}</select>
<label for="f-new-value">새 값</label><input type="text" id="f-new-value" name="new_value" placeholder="예: ${esc(exampleAgency ? exampleAgency.address : "")}">
<label for="f-reason">정정하는 이유</label><input type="text" id="f-reason" name="reason" placeholder="예: 거래처가 사업장 이전을 신고했어요">
<button class="btn">정정하고 다시 계산하기</button></form>
<p class="small muted">해 볼 만한 예: DEMO-04의 주소를 DEMO-03와 같은 주소(${esc(exampleAgency ? exampleAgency.address : "")})로 바꿔 보세요. 두 곳은 지금 대표자만 같아서 따로 심사하는데, 주소까지 같아지면 한 묶음이 되고 합계가 한도를 넘어요.</p>`
    : `<p class="muted">정정은 <b>${rules.ROLE_SUPPORT}</b>이 할 수 있어요. 위에서 "지금 보는 사람"을 바꿔 보세요.</p>`
}</div>
<div class="card"><h3>지금까지 넣은 정정</h3>${
    state.corrections.length
      ? `<p class="scroll-hint">← 표를 옆으로 밀어서 볼 수 있어요 →</p><div class="tablewrap"><table><thead><tr><th>언제</th><th>거래처</th><th>항목</th><th>정정 전</th><th>정정 후</th><th>이유</th></tr></thead><tbody>${state.corrections
          .map((c) => `<tr><td>${when(c.at)}</td><td>${esc(c.agency_id)}</td><td>${esc(c.label)}</td><td>${esc(c.old_value)}</td><td>${esc(c.new_value)}</td><td>${esc(c.reason)}</td></tr>`)
          .join("")}</tbody></table></div>`
      : `<p class="muted" style="margin:0">아직 없어요.</p>`
  }</div>`;
  return { title: "거래처 정보 정정", active: "correct", body };
}

function aboutPage({ storeKind, aiOn, aiModel }) {
  const body = `<h2>이 앱 설명</h2>
<p class="lead">판매장려금을 주기 전에, 이름이 다른 거래처 중 규정상 함께 심사해야 하는 곳을 찾아 합쳐서 계산하고, 알맞은 사람의 승인과 계좌 확인을 거쳐 지급하도록 돕는 앱이에요.</p>
<div class="card"><h3>무슨 문제를 푸나요</h3>
<p>회사는 거래처에 달마다 판매장려금을 줘요. 한 거래처에 한 달 ${won(rules.LIMIT_KRW)}까지는 영업지원팀이 승인하고, 넘으면 영업임원이 승인해야 해요.</p>
<p>그런데 대표자·주소·계좌가 겹치는 거래처를 따로따로 심사하면, 한 곳씩은 한도 이하라서 임원 승인 없이 지나갈 수 있어요. 이 앱은 지급 전에 그런 거래처를 찾아 합쳐서 계산하고, 승인받을 사람을 바르게 정해요.</p></div>
<div class="card"><h3>일이 흘러가는 순서</h3>
<ol class="steps">
<li><b>접수·합산</b> (영업지원팀) — 앱이 관련 거래처를 묶고, 합계와 승인자를 계산해요.</li>
<li><b>필요한 자료 확인</b> (회계팀) — 장려금을 받을 계좌를 확인해요. 확인이 안 되면 거래처에 증빙을 요청해요. ${tag("가정")}</li>
<li><b>승인 결정</b> (합계가 ${won(rules.LIMIT_KRW)} 이하면 영업지원팀, 넘으면 영업임원) — 승인, 거절, 자료 요청 중 하나를 골라요.</li>
<li><b>지급·기록</b> (회계팀) — 지급 직전에 승인·계좌 확인·남은 금액을 다시 확인하고, 은행 결과를 넣어요. ${tag("모의")}</li>
</ol>
<p class="small muted">자료가 부족하면 2단계로, 거절되면 보완해서 3단계로 돌아가요. 거래처 정보가 정정되면 1단계로 돌아가고 지급 전의 승인은 취소돼요. 이미 지급한 기록은 지우지 않아요.</p></div>
<div class="card"><h3>누가 무엇을 하나요</h3>
<table><tbody>
<tr><td class="nowrap"><b>코드</b></td><td>거래처 묶기, 합계, 승인자 정하기, 권한 확인, 상태 바꾸기, 할 일 만들기. 틀리면 안 되는 부분이라 AI에게 맡기지 않아요.</td></tr>
<tr><td class="nowrap"><b>AI</b></td><td>계산 결과를 쉬운 말로 풀어 쓰기, 거래처에 보낼 질문 초안 쓰기, 거래처 답변을 질문별로 읽고 답변의 어느 문장이 근거인지 붙이기. AI 는 답변 글만 읽고, 서류나 계좌를 확인하지 않아요. AI 로 나가는 글은 등록된 대표자·주소·계좌와 같은 글자, 번호 꼴의 숫자를 가려서 보내요(모두 잡지는 못해요).</td></tr>
<tr><td class="nowrap"><b>사람</b></td><td>승인·거절·자료 요청을 정하기. AI는 승인이나 거절을 권하지 않아요.</td></tr>
</tbody></table>
<p class="small muted">앱 안 AI: ${aiOn ? `연결됨 (${esc(aiModel)})` : "연결 안 됨. 이때는 AI가 쓴 것처럼 꾸미지 않고 \"기본 문구\"라고 표시해요."}</p></div>
<div class="card"><h3>어디까지가 진짜인가요</h3>
<table><tbody>
<tr><td>${tag("실제")}</td><td>앱이 직접 계산하고 처리해요: 묶음, 합계, 승인자, 권한 확인, 상태 변경, 할 일 생성, 처리 기록.</td></tr>
<tr><td>${tag("모의")}</td><td>실제 회사·은행 대신 화면에서 넣어요: 회계팀의 계좌 확인, 거래처 답변, 재무팀 의견, 회수 계획, 은행 지급 결과. 역할 선택도 시연용이라 실제 로그인·권한 확인이 아니에요.</td></tr>
<tr><td>${tag("가정")}</td><td>원본에 없어서 우리가 추가했어요: 지급 전 받을 계좌 확인 규칙, 재무팀 의견 듣기(선택), 거래처 정보 정정 입력.</td></tr>
<tr><td>${tag("원본")}</td><td>공개 데모용으로 만든 합성 데이터예요. 거래처, 판매장려금, 입금, 미수금 CSV를 사용해요.</td></tr>
</tbody></table></div>
<div class="card"><h3>알아 둘 한계</h3>
<ul>
<li>과거 시점의 거래처 등록 정보는 원본에 없어요. 그래서 지난 달 승인이 그때 규정에 맞았는지는 판단하지 않아요.</li>
<li>거래처가 돈을 보낸 계좌(입금 계좌)는 관련 거래처를 묶는 데는 쓰지 않고, 등록 계좌와 다를 때 확인 신호로만 보여 줘요. 장려금을 보낼 계좌라고 보지 않아요.</li>
<li>겹치는 정보가 있다는 것은 확인이 필요하다는 뜻이지, 잘못이 있다는 뜻이 아니에요.</li>
<li>기록은 ${esc(storeKind)}에 저장돼요. 서버 한 대에서 순서대로 처리하는 시연용 구성이에요.</li>
<li>"처음 상태로 되돌리기"는 누구나 누를 수 있어요. 시연을 다시 하기 위한 기능이에요.</li>
</ul></div>
<div class="card"><h3>처음 상태로 되돌리기</h3>
<p>시연을 다시 하려면 진행 상태·정정·기록을 모두 지우고 처음으로 돌려요. 원본 데이터는 그대로예요.</p>
<form method="post" action="/reset" onsubmit="return confirm('진행 상태와 기록을 모두 지우고 처음으로 돌릴까요?')"><button class="btn danger">처음 상태로 되돌리기</button></form></div>`;
  return { title: "이 앱 설명", active: "about", body };
}

module.exports = { layout, homePage, casePage, tasksPage, logPage, correctPage, aboutPage };
