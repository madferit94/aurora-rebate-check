// 원본 사본(data/source)을 읽는다. 원본은 고치지 않는다.
const fs = require("fs");
const path = require("path");

const SOURCE_DIR = path.join(__dirname, "..", "..", "data", "source");

// 파이프(|) 구분 CSV. 첫 줄은 제목. 줄 번호를 함께 남겨 원본까지 추적할 수 있게 한다.
function readCsv(fileName) {
  const text = fs.readFileSync(path.join(SOURCE_DIR, fileName), "utf8").replace(/^﻿/, "");
  const lines = text.split(/\r?\n/).filter((line) => line.length > 0);
  const header = lines[0].split("|");
  return lines.slice(1).map((line, index) => {
    const cells = line.split("|");
    const row = { _file: fileName, _line: index + 2 };
    header.forEach((name, i) => {
      row[name] = cells[i];
    });
    return row;
  });
}

function loadSource() {
  return {
    agencies: readCsv("m_agency_cv.csv"),
    rebates: readCsv("sales_rebate_payment_cv.csv").map((r) => ({
      ...r,
      sales_performance_krw: Number(r.sales_performance_krw),
      rebate_amount_krw: Number(r.rebate_amount_krw),
    })),
    deposits: readCsv("fin_collection_history_cv.csv").map((d) => ({
      ...d,
      amount_krw: Number(d.amount_krw),
    })),
    receivables: readCsv("fin_ar_aging_cv.csv").map((x) => ({
      ...x,
      amount_krw: Number(x.amount_krw),
      outstanding_krw: Number(x.outstanding_krw),
    })),
  };
}

module.exports = { loadSource, readCsv };
