/* =========================================================================
   🧊 아이들링 컨테이너 보고 (도구 → 엑셀정리 → 아이들링)
   - 시스템에서 받은 Customer Behavior Table(Idling Container IMP/EXP) 원본을 올리면
     Shipper + Consignee가 같은 것끼리 묶어서 상무님 보고용 표로 만들어줘요.
   - (선택) 지난 보고 파일을 같이 올리면, 같은 컨테이너의 사유(Remark)와
     직접 채워둔 Shipper / Consignee / BL 번호를 가져와요.
   - 다른 엑셀정리 기능과 상태를 공유하지 않는 별도 파일이에요.
     guide_import_convert.js의 switchExcelMode / renderExcelTool에서 불러요.
   ========================================================================= */

const IDLING_COLS = [
  { key: "shipper", label: "Shipper", width: 33.25, aliases: ["shipper"] },
  { key: "consignee", label: "Consignee", width: 37.25, aliases: ["consignee"] },
  { key: "port", label: "Port", width: 7.5, aliases: ["port"] },
  { key: "depot", label: "Depot", width: 22, aliases: ["depot"] },
  { key: "line", label: "Line", width: 6, aliases: ["line"] },
  { key: "bl", label: "BL Number", width: 18, aliases: ["blnumber", "blno", "b/lnumber"] },
  { key: "group", label: "Container group", width: 11.875, aliases: ["containergroup"] },
  { key: "cntr", label: "Container number", width: 15, aliases: ["containernumber", "containerno"] },
  { key: "days", label: "Containers Days", width: 11.625, aliases: ["containersdays", "containerdays"] }
];
// 원본에만 있는 참고용 컬럼 (화면 요약에만 씀)
const IDLING_EXTRA_COLS = [{ key: "activity", aliases: ["activity"] }];

function freshIdlingState() {
  return {
    rawFileName: null,
    rawRows: null,      // [{shipper, consignee, ..., activity, idx}]
    rawMissing: [],     // 원본에서 못 찾은 컬럼 이름
    prevFileName: null,
    prevMap: null,      // { 컨테이너번호: { remark, shipper, consignee, bl } }
    prevError: null,
    result: null
  };
}
let idlingState = freshIdlingState();
function resetIdlingState() { idlingState = freshIdlingState(); }

/* ---------- 공통 헬퍼 ---------- */

function idlingNormHeader(v) {
  return String(v == null ? "" : v).toLowerCase().replace(/[\s_.\-]/g, "");
}
function idlingText(v) {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim();
}
function idlingCntrKey(v) {
  return String(v == null ? "" : v).toUpperCase().replace(/[^A-Z0-9]/g, "");
}
function idlingIsBlankBl(v) {
  const s = idlingText(v);
  return !s || s === "#";
}

// 헤더 행을 찾고, 컬럼 이름 → 열 번호 매핑을 돌려줘요
function idlingFindHeader(aoa, colDefs) {
  for (let r = 0; r < Math.min(aoa.length, 30); r++) {
    const row = aoa[r] || [];
    const norm = row.map(idlingNormHeader);
    if (norm.indexOf("containernumber") === -1) continue;
    const idx = {};
    colDefs.forEach((c) => {
      for (const a of c.aliases) {
        const i = norm.indexOf(a);
        if (i !== -1) { idx[c.key] = i; break; }
      }
    });
    return { headerRow: r, idx };
  }
  return null;
}

// 병합된 칸은 첫 칸에만 값이 있어서, 병합 범위 전체에 같은 값을 채워줘요
function idlingFillMerges(ws, aoa) {
  // aoa는 시트 범위(!ref) 시작 칸 기준이라, 병합 주소(A1 기준)를 그만큼 당겨서 맞춰요
  const start = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]).s : { r: 0, c: 0 };
  (ws["!merges"] || []).forEach((m) => {
    const sr = m.s.r - start.r, er = m.e.r - start.r, sc = m.s.c - start.c, ec = m.e.c - start.c;
    const top = (aoa[sr] || [])[sc];
    for (let r = sr; r <= er; r++) {
      if (r < 0) continue;
      if (!aoa[r]) aoa[r] = [];
      for (let c = sc; c <= ec; c++) {
        if (c < 0 || (r === sr && c === sc)) continue;
        aoa[r][c] = top;
      }
    }
  });
}

function idlingReadWorkbook(file, cb) {
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const wb = XLSX.read(new Uint8Array(e.target.result), { type: "array" });
      cb(null, wb);
    } catch (err) { cb(err); }
  };
  reader.onerror = () => cb(new Error("파일을 읽지 못했어요."));
  reader.readAsArrayBuffer(file);
}

/* ---------- ① 원본 파일 ---------- */

function handleIdlingRawFile(event) {
  const f = event.target.files && event.target.files[0];
  if (f) processIdlingRawFile(f);
}

function processIdlingRawFile(file) {
  idlingReadWorkbook(file, (err, wb) => {
    if (err) { alert("원본 파일을 읽지 못했어요: " + err.message); return; }
    let found = null, aoa = null;
    for (const name of wb.SheetNames) {
      const ws = wb.Sheets[name];
      const a = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });
      const h = idlingFindHeader(a, IDLING_COLS.concat(IDLING_EXTRA_COLS));
      if (h) { found = h; aoa = a; break; }
    }
    if (!found) {
      alert("'Container number' 컬럼이 있는 시트를 찾지 못했어요. 시스템에서 받은 아이들링 원본 파일이 맞는지 확인해주세요.");
      return;
    }
    const rows = [];
    for (let r = found.headerRow + 1; r < aoa.length; r++) {
      const row = aoa[r] || [];
      const get = (k) => (found.idx[k] === undefined ? null : row[found.idx[k]]);
      const cntr = idlingText(get("cntr"));
      if (!cntr) continue;
      const days = get("days");
      rows.push({
        shipper: idlingText(get("shipper")),
        consignee: idlingText(get("consignee")),
        port: idlingText(get("port")),
        depot: idlingText(get("depot")),
        line: idlingText(get("line")),
        bl: idlingText(get("bl")),
        group: idlingText(get("group")),
        cntr,
        days: days === null || days === "" || isNaN(Number(days)) ? days : Number(days),
        activity: idlingText(get("activity")),
        idx: rows.length
      });
    }
    idlingState.rawFileName = file.name;
    idlingState.rawRows = rows;
    idlingState.rawMissing = IDLING_COLS.filter((c) => found.idx[c.key] === undefined).map((c) => c.label);
    idlingState.result = computeIdlingResult();
    renderExcelTool();
  });
}

function clearIdlingRawFile() {
  idlingState.rawFileName = null;
  idlingState.rawRows = null;
  idlingState.rawMissing = [];
  idlingState.result = null;
  renderExcelTool();
}

/* ---------- ② (선택) 지난 보고 파일 ---------- */

function handleIdlingPrevFile(event) {
  const f = event.target.files && event.target.files[0];
  if (f) processIdlingPrevFile(f);
}

function processIdlingPrevFile(file) {
  idlingReadWorkbook(file, (err, wb) => {
    idlingState.prevError = null;
    if (err) { idlingState.prevError = "파일을 읽지 못했어요: " + err.message; renderExcelTool(); return; }
    const prevCols = IDLING_COLS.concat([{ key: "remark", aliases: ["remark", "remarks", "사유", "비고"] }]);
    let map = null;
    for (const name of wb.SheetNames) {
      const ws = wb.Sheets[name];
      const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true, blankrows: true });
      const h = idlingFindHeader(aoa, prevCols);
      if (!h) continue;
      idlingFillMerges(ws, aoa);
      map = {};
      for (let r = h.headerRow + 1; r < aoa.length; r++) {
        const row = aoa[r] || [];
        const get = (k) => (h.idx[k] === undefined ? "" : row[h.idx[k]]);
        const key = idlingCntrKey(get("cntr"));
        if (!key) continue;
        map[key] = {
          remark: String(get("remark") == null ? "" : get("remark")).trim(),
          shipper: idlingText(get("shipper")),
          consignee: idlingText(get("consignee")),
          bl: idlingText(get("bl"))
        };
      }
      break;
    }
    if (!map) {
      idlingState.prevError = "'Container number' 컬럼이 있는 표를 찾지 못했어요. 지난번 보고용으로 만든 파일이 맞는지 확인해주세요.";
      idlingState.prevFileName = null;
      idlingState.prevMap = null;
    } else {
      idlingState.prevFileName = file.name;
      idlingState.prevMap = map;
    }
    idlingState.result = computeIdlingResult();
    renderExcelTool();
  });
}

function clearIdlingPrevFile() {
  idlingState.prevFileName = null;
  idlingState.prevMap = null;
  idlingState.prevError = null;
  idlingState.result = computeIdlingResult();
  renderExcelTool();
}

/* ---------- 묶기 ---------- */

function computeIdlingResult() {
  if (!idlingState.rawRows) return null;
  const prev = idlingState.prevMap || {};
  const carried = { remark: 0, party: 0, bl: 0 };

  // 1) 지난 보고 값 가져오기
  const rows = idlingState.rawRows.map((r) => {
    const out = Object.assign({}, r, { remark: "", remarkCarried: false, partyCarried: false, blCarried: false });
    const p = prev[idlingCntrKey(r.cntr)];
    if (!p) return out;
    if (p.remark) { out.remark = p.remark; out.remarkCarried = true; carried.remark++; }
    if (!r.shipper && !r.consignee && (p.shipper || p.consignee)) {
      out.shipper = p.shipper; out.consignee = p.consignee; out.partyCarried = true; carried.party++;
    }
    if (idlingIsBlankBl(r.bl) && !idlingIsBlankBl(p.bl)) {
      out.bl = p.bl; out.blCarried = true; carried.bl++;
    }
    return out;
  });

  // 2) Shipper + Consignee 같은 것끼리 묶기 (원본에 처음 나온 순서 유지)
  const groupOrder = [];
  const groups = {};
  rows.forEach((r) => {
    const key = r.shipper.toUpperCase() + "||" + r.consignee.toUpperCase();
    if (!groups[key]) { groups[key] = { shipper: r.shipper, consignee: r.consignee, rows: [] }; groupOrder.push(key); }
    groups[key].rows.push(r);
  });

  // 3) 그룹 안에서는 BL끼리, 같은 BL 안에서는 같은 사유끼리 붙여놓기
  const list = groupOrder.map((key) => {
    const g = groups[key];
    const blRank = {}, remarkRank = {};
    g.rows.forEach((r) => {
      if (blRank[r.bl] === undefined) blRank[r.bl] = Object.keys(blRank).length;
      const rk = r.bl + "||" + r.remark;
      if (remarkRank[rk] === undefined) remarkRank[rk] = Object.keys(remarkRank).length;
    });
    g.rows.sort((a, b) =>
      (blRank[a.bl] - blRank[b.bl]) ||
      (remarkRank[a.bl + "||" + a.remark] - remarkRank[b.bl + "||" + b.remark]) ||
      (a.idx - b.idx));
    const bls = new Set(g.rows.filter((r) => !idlingIsBlankBl(r.bl)).map((r) => r.bl));
    const acts = Array.from(new Set(g.rows.map((r) => r.activity).filter(Boolean)));
    const daysList = g.rows.map((r) => Number(r.days)).filter((d) => !isNaN(d));
    return {
      shipper: g.shipper,
      consignee: g.consignee,
      // Shipper / Consignee가 둘 다 비어있으면 같은 화주인지 알 수 없어서 병합하지 않고 한 줄씩 둬요
      noParty: !g.shipper && !g.consignee,
      rows: g.rows,
      blCount: bls.size,
      noBlCount: g.rows.filter((r) => idlingIsBlankBl(r.bl)).length,
      activities: acts,
      maxDays: daysList.length ? Math.max.apply(null, daysList) : null
    };
  });

  return {
    groups: list,
    totalCntr: rows.length,
    carried
  };
}

/* ---------- 엑셀 다운로드 (ExcelJS) ---------- */

async function downloadIdlingExcel() {
  const result = idlingState.result;
  if (!result) { alert("원본 파일을 먼저 올려주세요."); return; }

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sheet1");

  const FONT = { name: "Tahoma", size: 10, color: { argb: "FF000000" } };
  const CARRIED_FONT = { name: "Tahoma", size: 10, color: { argb: "FF1F4E9E" } }; // 지난 보고에서 가져온 사유
  const HEADER_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCE9F7" } };
  const THIN = { style: "thin", color: { argb: "FF000000" } };
  const BORDER = { top: THIN, bottom: THIN, left: THIN, right: THIN };
  const NUM_FMT = "#,##0_);(#,##0)";

  const START_COL = 2; // B열부터
  const HEADER_ROW = 2;
  const headers = IDLING_COLS.map((c) => c.label).concat(["Remark"]);
  const widths = IDLING_COLS.map((c) => c.width).concat([41.5]);

  ws.getColumn(1).width = 3;
  widths.forEach((w, i) => { ws.getColumn(START_COL + i).width = w; });

  headers.forEach((h, i) => {
    const cell = ws.getCell(HEADER_ROW, START_COL + i);
    cell.value = h;
    cell.font = Object.assign({}, FONT, { bold: true });
    cell.fill = HEADER_FILL;
    cell.border = BORDER;
    cell.alignment = { horizontal: "center", vertical: "middle" };
  });

  const REMARK_COL = START_COL + headers.length - 1;
  const DAYS_COL = START_COL + IDLING_COLS.findIndex((c) => c.key === "days");
  let r = HEADER_ROW + 1;

  result.groups.forEach((g) => {
    const first = r;
    g.rows.forEach((row) => {
      IDLING_COLS.forEach((c, i) => {
        const cell = ws.getCell(r, START_COL + i);
        cell.value = row[c.key] === "" ? null : row[c.key];
        cell.font = FONT;
        cell.border = BORDER;
        cell.alignment = { horizontal: "left", vertical: "top" };
      });
      ws.getCell(r, DAYS_COL).numFmt = NUM_FMT;
      ws.getCell(r, DAYS_COL).alignment = { horizontal: "left", vertical: "middle" };

      const rc = ws.getCell(r, REMARK_COL);
      rc.value = row.remark || null;
      rc.font = row.remarkCarried ? CARRIED_FONT : FONT;
      rc.border = BORDER;
      rc.alignment = { horizontal: "left", vertical: "middle", wrapText: true };
      r++;
    });
    const last = r - 1;

    // 화주를 모르는 묶음은 병합하지 않고 한 줄씩 그대로 둬요
    if (g.noParty) return;

    // Shipper / Consignee는 그룹 전체 병합
    if (last > first) {
      ws.mergeCells(first, START_COL, last, START_COL);
      ws.mergeCells(first, START_COL + 1, last, START_COL + 1);
    }
    [START_COL, START_COL + 1].forEach((c) => {
      ws.getCell(first, c).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    });

    // Remark는 그룹 안에서 같은 사유가 이어지는 칸끼리 병합 (빈 칸끼리도 병합 → 한 번만 쓰면 됨)
    let runStart = first;
    for (let i = 1; i <= g.rows.length; i++) {
      const prevRow = g.rows[i - 1];
      const cur = g.rows[i];
      if (!cur || cur.remark !== prevRow.remark) {
        const runEnd = first + i - 1;
        if (runEnd > runStart) ws.mergeCells(runStart, REMARK_COL, runEnd, REMARK_COL);
        runStart = first + i;
      }
    }
  });

  ws.views = [{ state: "frozen", ySplit: HEADER_ROW, showGridLines: false }];

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const d = new Date();
  const mmdd = String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0");
  a.href = url;
  a.download = "아이들링_보고_" + mmdd + ".xlsx";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/* ---------- 화면 ---------- */

function buildIdlingHtml() {
  let html = `<div class="hint" style="margin-bottom:14px;">
    시스템에서 받은 아이들링 원본(Customer Behavior Table)을 올리면 <b>Shipper + Consignee가 같은 것끼리</b> 묶어서 보고용 표로 만들어줘요.
    Shipper / Consignee 칸은 묶음별로 병합되고 (둘 다 비어있는 건 묶지 않아요), 사유(Remark) 칸은 비워둬요. 같은 묶음 안에서 사유가 같은 칸끼리 병합돼요.
    <br>지난번 보고 파일도 같이 올리면, 이번에도 남아있는 컨테이너는 지난 사유를 <span style="color:#1F4E9E;font-weight:bold;">파란 글씨</span>로 미리 채워줘요. 지난번에 직접 채운 Shipper / BL 번호도 가져와요.
  </div>`;

  html += `<div style="display:flex; gap:14px; flex-wrap:wrap;">`;
  html += `<div style="flex:1; min-width:240px;">
    <div style="font-size:13px;font-weight:bold;color:#4b5563;margin-bottom:6px;">① 아이들링 원본 (필수)</div>
    <label class="excel-upload-box" id="idlingRawUploadBox" style="padding:22px 14px;">
      <input type="file" id="idlingRawFileInput" accept=".xlsx,.xls" onchange="handleIdlingRawFile(event)">
      <div class="excel-upload-icon">📄</div>
      <div class="excel-upload-label">시스템 원본 올리기</div>
      <div class="excel-upload-sub">Customer Behavior Table - Idling Container (.xlsx), 아무것도 안 건드린 파일</div>
    </label>
    ${idlingState.rawFileName ? `<div class="excel-file-chip">📎 ${escapeHtml(idlingState.rawFileName)} <button onclick="clearIdlingRawFile()">✕</button></div>` : ""}
  </div>`;
  html += `<div style="flex:1; min-width:240px;">
    <div style="font-size:13px;font-weight:bold;color:#4b5563;margin-bottom:6px;">② 지난 보고 파일 (선택)</div>
    <label class="excel-upload-box" id="idlingPrevUploadBox" style="padding:22px 14px;">
      <input type="file" id="idlingPrevFileInput" accept=".xlsx,.xls" onchange="handleIdlingPrevFile(event)">
      <div class="excel-upload-icon">🗂️</div>
      <div class="excel-upload-label">지난번 보고 표 올리기</div>
      <div class="excel-upload-sub">Remark 칸이 있는 지난 보고 파일 — 사유 이어받기용</div>
    </label>
    ${idlingState.prevFileName ? `<div class="excel-file-chip">📎 ${escapeHtml(idlingState.prevFileName)} <button onclick="clearIdlingPrevFile()">✕</button></div>` : ""}
  </div>`;
  html += `</div>`;

  if (idlingState.prevError) {
    html += `<div class="excel-warning-box" style="margin-top:14px;"><div class="excel-warning-title">⚠️ 지난 보고 파일</div>${escapeHtml(idlingState.prevError)}</div>`;
  }
  if (idlingState.rawMissing.length) {
    html += `<div class="excel-warning-box" style="margin-top:14px;">
      <div class="excel-warning-title">⚠️ 원본에서 못 찾은 컬럼이 있어요</div>
      ${idlingState.rawMissing.map(escapeHtml).join(", ")} — 이 칸은 비워서 만들어요. 원본 양식이 바뀌었는지 확인해주세요.
    </div>`;
  }

  const result = idlingState.result;
  if (!result) return html;

  const c = result.carried;
  html += `<div class="excel-result-summary" style="margin-top:16px;">
    <div class="excel-result-stat">컨테이너 <b>${result.totalCntr}</b>개</div>
    <div class="excel-result-stat">묶음 <b>${result.groups.length}</b>개</div>
    ${idlingState.prevMap ? `<div class="excel-result-stat">지난 사유 이어받음 <b>${c.remark}</b>개</div>` : ""}
    ${idlingState.prevMap && (c.party || c.bl) ? `<div class="excel-result-stat">Shipper 채움 <b>${c.party}</b> · BL 채움 <b>${c.bl}</b></div>` : ""}
  </div>`;

  html += `<div class="excel-result-table-wrap" style="margin-top:12px;">
    <table class="excel-result-table">
      <thead><tr><th>#</th><th>Shipper</th><th>Consignee</th><th>구분</th><th>BL</th><th>컨테이너</th><th>최장 일수</th></tr></thead>
      <tbody>${result.groups.map((g, i) => `<tr>
        <td>${i + 1}</td>
        <td>${g.noParty ? '<span style="color:#b45309;">(공란 · 묶지 않음)</span>' : (g.shipper ? escapeHtml(g.shipper) : '<span style="color:#9ca3af;">(공란)</span>')}</td>
        <td>${g.consignee ? escapeHtml(g.consignee) : '<span style="color:#9ca3af;">(공란)</span>'}</td>
        <td>${escapeHtml(g.activities.join(", "))}</td>
        <td>${g.blCount}${g.noBlCount ? ` <span style="color:#b45309;">(BL 없음 ${g.noBlCount})</span>` : ""}</td>
        <td>${g.rows.length}</td>
        <td>${g.maxDays == null ? "" : g.maxDays + "일"}</td>
      </tr>`).join("")}</tbody>
    </table>
  </div>`;

  const blankGroup = result.groups.find((g) => !g.shipper && !g.consignee);
  if (blankGroup) {
    html += `<div class="hint" style="margin-top:10px;">Shipper / Consignee가 둘 다 비어있는 ${blankGroup.rows.length}개는 같은 화주인지 알 수 없어서 <b>묶지 않고</b> 한 줄씩 그대로 뒀어요 (병합 없음). 시스템에서 화주를 찾아 채워주세요. 다음 보고 때 이 파일을 ②에 올리면 채운 화주·BL·사유를 이어받아서 그때는 같은 화주끼리 묶여요.</div>`;
  }

  html += `<button class="btn generate-btn full" style="margin-top:16px;" onclick="downloadIdlingExcel()">⬇ 보고용 엑셀 다운로드</button>`;
  return html;
}

function attachIdlingHandlers() {
  [["idlingRawUploadBox", processIdlingRawFile], ["idlingPrevUploadBox", processIdlingPrevFile]].forEach(([id, handler]) => {
    const box = document.getElementById(id);
    if (!box) return;
    box.addEventListener("dragover", (e) => { e.preventDefault(); box.classList.add("dragover"); });
    box.addEventListener("dragleave", () => box.classList.remove("dragover"));
    box.addEventListener("drop", (e) => {
      e.preventDefault();
      box.classList.remove("dragover");
      if (e.dataTransfer.files && e.dataTransfer.files[0]) handler(e.dataTransfer.files[0]);
    });
  });
}
