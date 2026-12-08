// 장려금 지급 전 확인 — 서버.
const express = require("express");
const { loadSource } = require("./lib/data");
const rules = require("./lib/rules");
const defaultAi = require("./lib/ai");
const { createStore } = require("./lib/store");
const { createWorkflow, FlowError } = require("./lib/workflow");
const views = require("./lib/views");

// 앱을 만든다. 시험에서는 메모리 저장소와 가짜 AI 를 넣어 격리해서 띄울 수 있다.
function createApp(deps = {}) {
const source = deps.source || loadSource();
const store = deps.store || createStore();
const ai = deps.ai || defaultAi;
const flow = createWorkflow({ store, source, ai, limits: deps.limits });

const app = express();
app.disable("x-powered-by");
app.use(express.urlencoded({ extended: false, limit: "100kb" }));

// 상태 확인용. 로그인도 DB도 쓰지 않고 바로 답한다.
app.get("/healthz", (req, res) => res.type("text/plain").send("ok"));

function readCookie(req, name) {
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

// 시연용 역할 선택. 로그인 대신 "지금 보는 사람"을 쿠키에 담는다.
app.use((req, res, next) => {
  const role = readCookie(req, "role");
  req.role = rules.ROLES.includes(role) ? role : rules.ROLE_SUPPORT;
  next();
});

function send(res, role, page, flash) {
  res.type("html").send(views.layout({ ...page, role, flash, aiOn: ai.isEnabled() }));
}
function flashFrom(req) {
  if (req.query.ok) return { kind: "ok", text: String(req.query.ok) };
  if (req.query.err) return { kind: "err", text: String(req.query.err) };
  return null;
}
const wrap = (handler) => (req, res, next) => handler(req, res).catch(next);

app.post("/role", (req, res) => {
  const role = rules.ROLES.includes(req.body.role) ? req.body.role : rules.ROLE_SUPPORT;
  res.setHeader("Set-Cookie", `role=${encodeURIComponent(role)}; Path=/; SameSite=Lax; Max-Age=2592000`);
  res.redirect(303, req.get("referer") || "/");
});

app.get(
  "/",
  wrap(async (req, res) => {
    const { state, units } = await flow.view();
    send(res, req.role, views.homePage({ state, units, role: req.role }), flashFrom(req));
  }),
);

app.get(
  "/case",
  wrap(async (req, res) => {
    const { state, units } = await flow.view();
    const page = views.casePage({ state, units, id: String(req.query.id || ""), role: req.role });
    if (!page) return res.redirect(303, `/?err=${encodeURIComponent("요청을 찾을 수 없어요.")}`);
    send(res, req.role, page, flashFrom(req));
  }),
);

const DONE_TEXT = {
  intake: "접수했어요. 회계팀에 받을 계좌 확인을 넘겼어요.",
  acct: "계좌 확인 결과를 입력했어요.",
  askFinance: "재무팀에 의견을 요청했어요.",
  finance: "재무 의견을 보냈어요. 승인할 사람에게 넘어갔어요.",
  approve: "승인했어요.",
  reject: "거절했어요. 영업지원팀에 할 일을 만들었어요.",
  resubmit: "다시 올렸어요.",
  requestInfo: "자료 요청을 기록했어요. 영업지원팀이 거래처 답변을 받아 넣으면 다시 검토해요.",
  reply: "답변을 입력했어요. 요청한 쪽으로 다시 넘어갔어요.",
  plan: "회수 계획을 입력했어요. 회계팀이 지급을 준비해요.",
  pay: "지급 결과를 입력했어요.",
};

app.post(
  "/case/do",
  wrap(async (req, res) => {
    const id = String(req.body.id || "");
    const action = String(req.body.action || "");
    const role = req.role;
    const back = (key, text) => res.redirect(303, `/case?id=${encodeURIComponent(id)}&${key}=${encodeURIComponent(text)}`);
    try {
      if (action === "draft") {
        // 질문 초안은 저장하지 않고 화면에만 채워 준다. 보낼지는 사람이 정한다.
        const concern = String(req.body.concern || "");
        const drafted = await flow.draftQuestions(id, concern);
        const { state, units } = await flow.view();
        const page = views.casePage({ state, units, id, role, draft: { ...drafted, concern } });
        return send(res, role, page, { kind: "ok", text: "질문 초안을 만들었어요. 아래에서 고친 뒤 \"자료 요청하기\"를 눌러 주세요." });
      }
      if (action === "adopt") {
        // AI 가 낸 다시 물을 질문을 입력 칸에만 채운다. 상태는 그대로다. 보낼지는 사람이 정한다.
        const adopted = await flow.adoptFollowUps(id, role);
        const { state, units } = await flow.view();
        const page = views.casePage({ state, units, id, role, draft: { ...adopted, concern: "" } });
        return send(res, role, page, { kind: "ok", text: "AI 가 낸 질문을 입력 칸에 넣었어요. 고친 뒤 \"자료 요청하기\"를 눌러야 보내져요." });
      }
      if (action === "reply") {
        const result = await flow.recordReply(id, role, req.body.reply);
        if (!result.applied) return back("err", result.message);
        return back("ok", DONE_TEXT.reply);
      }
      if (action === "intake") await flow.intake(id, role);
      else if (action === "acct") await flow.accountCheck(id, role, req.body.result, req.body.evidence, req.body.note);
      else if (action === "askFinance") await flow.askFinance(id, role);
      else if (action === "finance") await flow.financeOpinion(id, role, req.body.opinion, req.body.note);
      else if (action === "approve") await flow.approve(id, role, req.body.note);
      else if (action === "reject") await flow.reject(id, role, req.body.reason);
      else if (action === "resubmit") await flow.resubmit(id, role, req.body.note);
      else if (action === "requestInfo") await flow.requestInfo(id, role, req.body.questions, req.body.draftedBy);
      else if (action === "plan") await flow.planReceived(id, role, req.body.plan);
      else if (action === "pay") await flow.paymentResult(id, role, req.body.result, req.body.note);
      else throw new FlowError("알 수 없는 요청이에요.");
      return back("ok", DONE_TEXT[action]);
    } catch (error) {
      if (error instanceof FlowError) return back("err", error.message);
      throw error;
    }
  }),
);

app.get(
  "/tasks",
  wrap(async (req, res) => {
    const { state } = await flow.view();
    send(res, req.role, views.tasksPage({ state, role: req.role }), flashFrom(req));
  }),
);

app.get(
  "/log",
  wrap(async (req, res) => {
    const { state } = await flow.view();
    send(res, req.role, views.logPage({ state }), flashFrom(req));
  }),
);

app.get(
  "/correct",
  wrap(async (req, res) => {
    const { state } = await flow.view();
    send(res, req.role, views.correctPage({ state, source, role: req.role }), flashFrom(req));
  }),
);

app.post(
  "/correct",
  wrap(async (req, res) => {
    try {
      const { created } = await flow.addCorrection(req.role, req.body.agency_id, req.body.field, req.body.new_value, req.body.reason);
      if (created.length) {
        return res.redirect(303, `/case?id=${encodeURIComponent(created[0])}&ok=${encodeURIComponent("정정했어요. 묶음이 바뀌어 이 요청으로 다시 심사해요.")}`);
      }
      return res.redirect(303, `/correct?ok=${encodeURIComponent("정정했어요. 묶음은 그대로예요.")}`);
    } catch (error) {
      if (error instanceof FlowError) return res.redirect(303, `/correct?err=${encodeURIComponent(error.message)}`);
      throw error;
    }
  }),
);

app.get("/about", (req, res) => {
  send(res, req.role, views.aboutPage({ storeKind: store.kind, aiOn: ai.isEnabled(), aiModel: ai.MODEL }), flashFrom(req));
});

app.post(
  "/reset",
  wrap(async (req, res) => {
    await flow.reset();
    res.redirect(303, `/?ok=${encodeURIComponent("처음 상태로 되돌렸어요.")}`);
  }),
);

app.use((req, res) => res.redirect(303, "/"));

// 오류가 나도 내부 내용은 화면에 내보내지 않는다.
app.use((error, req, res, next) => {
  console.error(error);
  res
    .status(500)
    .type("html")
    .send(
      views.layout({
        title: "문제가 생겼어요",
        active: "",
        role: req.role || rules.ROLE_SUPPORT,
        aiOn: ai.isEnabled(),
        body: `<div class="card"><h3>문제가 생겼어요</h3><p>잠시 뒤 다시 해 주세요. 계속되면 <a href="/about">이 앱 설명</a>에서 처음 상태로 되돌릴 수 있어요.</p></div>`,
      }),
    );
});

return { app, store, ai };
}

// 직접 실행했을 때만 포트를 연다. 시험에서 불러올 때는 열지 않는다.
if (require.main === module) {
  const port = Number(process.env.PORT) || 8080;
  const host = process.env.HOST || "0.0.0.0";
  const { app, store, ai } = createApp();
  app.listen(port, host, () => console.log(`listening on ${host}:${port} · 저장: ${store.kind} · AI: ${ai.isEnabled() ? ai.MODEL : "연결 안 됨"}`));
}

module.exports = { createApp: (deps) => createApp(deps).app };
