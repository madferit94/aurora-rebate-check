// 답변 분석의 입력 준비와 출력 검증. 모델을 부르지 않는 순수 코드다.
// 종합 표시는 여기서 코드가 정한다. 모델이 내지 않는다.
// 글자 인용이 맞는다는 것은 "그 문장이 보낸 글에 있다"까지만 보장한다.
// 인용이 질문에 맞는 답인지, 서류가 실제로 왔는지는 사람이 본다.

const MAX_QUESTIONS = 5;
const MAX_REPLY_CHARS = 2000;
const MIN_QUOTE_CHARS = 8;
const MAX_NOTE_CHARS = 80;
const MAX_FOLLOW_UPS = 3;
const MAX_FOLLOW_UP_CHARS = 200;

const STATUS_ANSWERED = "답함";
const STATUS_PARTIAL = "일부만";
const STATUS_NONE = "답 없음";
const STATUS_UNKNOWN = "판단 못함"; // 코드만 붙이는 값
const MODEL_STATUSES = [STATUS_ANSWERED, STATUS_PARTIAL, STATUS_NONE];

const OVERALL_OK = "질문마다 답변 문장을 찾았어요";
const OVERALL_MORE = "더 확인이 필요해요";

// 보조 수단: 흔한 표현만 잡는다. 돌려 말한 표현은 놓친다.
const BLOCKED_WORDS = ["%", "확률", "점수", "등급", "위험도", "부정", "사기", "횡령", "위반 확정", "확실히", "승인하세요", "거절하세요"];

function hasBlockedWord(text) {
  return BLOCKED_WORDS.some((w) => text.includes(w));
}

// 질문에 순서대로 번호를 붙이고, 보낼 범위를 정한다. sentReply 는 가림을 거친 글이어야 한다.
function prepareInput(questions, maskedReply) {
  const all = (questions || []).map((text, i) => ({ qid: `Q${i + 1}`, text: String(text) }));
  const reply = String(maskedReply === undefined || maskedReply === null ? "" : maskedReply);
  return {
    allQuestions: all,
    sentQuestions: all.slice(0, MAX_QUESTIONS),
    questionsTruncated: all.length > MAX_QUESTIONS,
    sentReply: reply.slice(0, MAX_REPLY_CHARS),
    replyTruncated: reply.length > MAX_REPLY_CHARS,
    replyFullChars: reply.length,
  };
}

function unknown(question, reason) {
  return { qid: question.qid, question: question.text, status: STATUS_UNKNOWN, quote: "", note: "", reason };
}

function quoteIsValid(quote, sentReply) {
  return typeof quote === "string" && quote.length >= MIN_QUOTE_CHARS && sentReply.includes(quote);
}

function validateAnalysis(raw, input) {
  const sentIds = new Set(input.sentQuestions.map((q) => q.qid));
  const items = raw && typeof raw === "object" && Array.isArray(raw.per_question) ? raw.per_question : null;
  let discarded = 0;

  // 번호별로 모은다. 모르는 번호는 버린다.
  const byQid = new Map();
  if (items) {
    for (const entry of items) {
      const qid = entry && typeof entry === "object" ? entry.qid : undefined;
      if (typeof qid !== "string" || !sentIds.has(qid)) {
        discarded += 1;
        continue;
      }
      if (!byQid.has(qid)) byQid.set(qid, []);
      byQid.get(qid).push(entry);
    }
  }

  const perQuestion = input.allQuestions.map((question) => {
    if (!sentIds.has(question.qid)) return unknown(question, "AI 가 읽지 않음 (질문이 많아 보내지 않았어요)");
    if (!items) return unknown(question, "AI 출력을 읽지 못함");
    const entries = byQid.get(question.qid) || [];
    if (entries.length === 0) return unknown(question, "AI 가 이 질문에 대해 내지 않음");
    if (entries.length > 1) {
      discarded += entries.length;
      return unknown(question, "같은 질문에 대한 판정이 여러 개라 쓰지 않음");
    }
    const entry = entries[0];
    const status = entry.status;
    const note = entry.note === undefined || entry.note === null ? "" : entry.note;
    let quote = entry.quote === undefined || entry.quote === null ? "" : entry.quote;
    if (!MODEL_STATUSES.includes(status)) return unknown(question, "형식 오류 (모르는 판정)");
    if (typeof note !== "string" || note.length > MAX_NOTE_CHARS || /\d/.test(note) || hasBlockedWord(note)) {
      return unknown(question, "형식 오류 (메모)");
    }
    if (status === STATUS_ANSWERED || status === STATUS_PARTIAL) {
      if (!quoteIsValid(quote, input.sentReply)) return unknown(question, "인용 확인 실패 (AI 가 낸 인용이 보낸 글에 없어요)");
    } else if (!quoteIsValid(quote, input.sentReply)) {
      quote = "";
    }
    return { qid: question.qid, question: question.text, status, quote, note, reason: "" };
  });

  const followUpsRaw = raw && typeof raw === "object" && Array.isArray(raw.follow_up_questions) ? raw.follow_up_questions : [];
  const followUps = [];
  for (const text of followUpsRaw) {
    const ok = typeof text === "string" && text.trim().length > 0 && text.length <= MAX_FOLLOW_UP_CHARS && !/\d/.test(text) && !hasBlockedWord(text);
    if (!ok) {
      discarded += 1;
      continue;
    }
    if (followUps.length < MAX_FOLLOW_UPS) followUps.push(text.trim());
  }

  const allAnswered = perQuestion.length > 0 && perQuestion.every((q) => q.status === STATUS_ANSWERED);
  const overall = allAnswered && !input.questionsTruncated && !input.replyTruncated ? OVERALL_OK : OVERALL_MORE;
  return { perQuestion, followUps, overall, discarded };
}

// AI 를 쓰지 못했을 때: 모든 질문을 판단 못함으로 둔다.
function fallbackAnalysis(input, reason) {
  return {
    perQuestion: input.allQuestions.map((q) => unknown(q, reason)),
    followUps: [],
    overall: OVERALL_MORE,
    discarded: 0,
  };
}

module.exports = {
  MAX_QUESTIONS,
  MAX_REPLY_CHARS,
  MIN_QUOTE_CHARS,
  MAX_NOTE_CHARS,
  STATUS_ANSWERED,
  STATUS_PARTIAL,
  STATUS_NONE,
  STATUS_UNKNOWN,
  OVERALL_OK,
  OVERALL_MORE,
  prepareInput,
  validateAnalysis,
  fallbackAnalysis,
};
