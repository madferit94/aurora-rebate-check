// 모델에 보내기 전 가림. 줄이는 수단이지 개인 정보가 전혀 나가지 않는다는 보장이 아니다.
// - 그 요청 거래처의 등록 값(대표자, 주소, 계좌, 사업자번호)과 글자가 똑같은 부분을 가린다.
// - 계좌·사업자번호·전화·주민번호 꼴의 숫자열을 가린다.
// - 가린 뒤에도 긴 숫자열이 남으면 보내지 않는다.
// 등록 정보에 없는 이름, 자유롭게 쓴 주소, 표기가 다른 값은 잡지 못한다.

function isBlank(value) {
  return value === undefined || value === null || value === "" || value === "NONE";
}

function lastFour(value) {
  const digits = String(value).replace(/\D/g, "");
  return digits.slice(-4);
}

// 등록 값에서 찾을 글자와 바꿀 표시를 만든다.
function knownValueRules(agencies) {
  const rules = [];
  for (const a of agencies || []) {
    if (!isBlank(a.representative_name)) rules.push({ value: a.representative_name, label: "[대표자]" });
    if (!isBlank(a.address)) rules.push({ value: a.address, label: "[주소]" });
    if (!isBlank(a.business_reg_no)) rules.push({ value: a.business_reg_no, label: "[사업자번호]" });
    if (!isBlank(a.bank_account_no)) {
      const label = `[계좌 끝 ${lastFour(a.bank_account_no)}]`;
      rules.push({ value: a.bank_account_no, label });
      // "은행 번호" 꼴이면 번호 부분만 적은 경우도 잡는다.
      const numberOnly = String(a.bank_account_no).split(/\s+/).pop();
      if (numberOnly && numberOnly !== a.bank_account_no && /\d/.test(numberOnly)) rules.push({ value: numberOnly, label });
    }
  }
  // 긴 값부터 찾아야 짧은 값이 긴 값의 일부를 먼저 먹지 않는다.
  return rules.filter((r) => String(r.value).length >= 2).sort((p, q) => String(q.value).length - String(p.value).length);
}

const PATTERN_RULES = [
  { re: /\d{6}-\d{7}/g, label: () => "[주민번호]" },
  { re: /\d{3}-\d{2}-\d{5}/g, label: () => "[사업자번호]" },
  { re: /0\d{1,2}-\d{3,4}-\d{4}/g, label: () => "[전화번호]" },
  { re: /\d{2,6}-\d{2,6}-\d{2,8}(?:-\d{1,6})?/g, label: (m) => `[계좌 끝 ${lastFour(m)}]` },
];

// 가린 뒤에도 남으면 안 되는 꼴: 숫자가 9개 이상 이어진 것(사이에 하이픈 허용).
const RESIDUAL = /\d(?:-?\d){8,}/;

function overlaps(spans, start, end) {
  return spans.some((s) => start < s.end && end > s.start);
}

function maskText(text, agencies) {
  const original = String(text === undefined || text === null ? "" : text);
  try {
    const spans = [];
    for (const rule of knownValueRules(agencies)) {
      const value = String(rule.value);
      let from = 0;
      for (;;) {
        const at = original.indexOf(value, from);
        if (at === -1) break;
        if (!overlaps(spans, at, at + value.length)) spans.push({ start: at, end: at + value.length, label: rule.label });
        from = at + value.length;
      }
    }
    for (const rule of PATTERN_RULES) {
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(original)) !== null) {
        const start = m.index;
        const end = start + m[0].length;
        if (!overlaps(spans, start, end)) spans.push({ start, end, label: rule.label(m[0]) });
      }
    }
    spans.sort((p, q) => p.start - q.start);

    let sent = "";
    let cursor = 0;
    const replacements = [];
    for (const span of spans) {
      sent += original.slice(cursor, span.start);
      const sentStart = sent.length;
      sent += span.label;
      replacements.push({ originalStart: span.start, originalEnd: span.end, sentStart, sentEnd: sent.length, label: span.label });
      cursor = span.end;
    }
    sent += original.slice(cursor);

    if (RESIDUAL.test(sent)) {
      return { ok: false, sent: null, replacements: [], original, reason: "개인 정보로 보이는 글이 남아 AI 에 보내지 않았어요" };
    }
    return { ok: true, sent, replacements, original };
  } catch (error) {
    return { ok: false, sent: null, replacements: [], original, reason: "가림 처리에 실패해 AI 에 보내지 않았어요" };
  }
}

// 전송본의 위치를 원문의 위치로 옮긴다.
function toOriginalOffset(sentOffset, replacements, atEnd) {
  let delta = 0;
  for (const r of replacements) {
    if (sentOffset >= r.sentEnd) {
      delta = r.originalEnd - r.sentEnd;
    } else if (sentOffset > r.sentStart) {
      // 가린 표시 한가운데면 그 값의 경계로 붙인다.
      return atEnd ? r.originalEnd : r.originalStart;
    } else {
      break;
    }
  }
  return sentOffset + delta;
}

// 전송본에서 찾은 인용이 원문의 어디인지 돌려준다. 못 찾으면 null.
function locateInOriginal(quote, masked) {
  if (!masked || !masked.ok || !quote) return null;
  const at = masked.sent.indexOf(quote);
  if (at === -1) return null;
  const start = toOriginalOffset(at, masked.replacements, false);
  const end = toOriginalOffset(at + quote.length, masked.replacements, true);
  if (end < start) return null;
  return { start, end, originalText: masked.original.slice(start, end) };
}

module.exports = { maskText, locateInOriginal };
