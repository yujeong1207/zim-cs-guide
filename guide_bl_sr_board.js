/* =========================================================================
   📥 B/L 데스크 - 발행 요청 SR 보드
   ZRM(Dataverse)의 우리 팀 활성 SR을 Power Automate 흐름으로 5분마다 가져와서,
   제목에 발행 키워드(SWB / SUR / OBL / 서렌더 / 웨이빌 / 발행 …)가 있는 SR만 골라 보여줘요.
   - BL 번호는 제목 · Consignment · "마지막 받은 메일 본문"에서 찾아요 (ZIMUSEL / GOSUSEL + 숫자 8자리).
   - BL마다 입금현황 · 신용업체(CUCC) 여부를 같이 보여줘요.
   - 처음 보는 SR은 NEW 로 표시하고, 위쪽에 "새 SR N건" 알림을 띄워요.
   - 흐름이 아직 없거나 안 될 때는 ZRM에서 내보낸 엑셀을 올려서도 쓸 수 있어요.
   - 메일 본문은 이 브라우저 안에서만 읽고 저장하지 않아요. BL 번호만 기억해요.
   ========================================================================= */

/* ---- 발행 요청으로 볼 제목 키워드 (여기만 고치면 돼요) ----
   영어 약어(SWB/SUR/OBL)는 앞뒤에 영문자가 붙어 있으면 제외해요 (예: SURCHARGE 는 SUR 로 안 봐요).
   extra:true 는 말씀하신 키워드 외에 같이 넣어둔 것들이에요. 필요 없으면 지워도 돼요. */
const BLSR_ISSUE_RULES = [
  { label: "SWB", re: /(?<![A-Z0-9])SWB(?![A-Z])/ },
  { label: "SUR", re: /(?<![A-Z0-9])SUR(?![A-Z])/ },
  { label: "OBL", re: /(?<![A-Z0-9])OBL(?![A-Z])/ },
  { label: "서렌더", re: /서렌더/ },
  { label: "웨이빌", re: /웨이빌/ },
  { label: "발행", re: /발행/ },
  { label: "WAYBILL", re: /WAY[ -]?BILL|WAY[ -]?B\/?L/, extra: true },
  { label: "발급", re: /발급/, extra: true },
  { label: "EBL", re: /(?<![A-Z0-9])E-?BL(?![A-Z])/, extra: true },
];
/* 제목에 이런 말이 있으면 "입금 단서"로 표시 */
const BLSR_PAID_HINT = /이체증|입금|DEPOSIT|PAYMENT/;
const BLSR_EBL_HINT = /(?<![A-Z0-9])E-?BL(?![A-Z])|E-SEA/;
/* 우리 BL 번호 형식: ZIMUSEL + 숫자 8자리 / GOSUSEL + 숫자 8자리 */
const BLSR_BL_RE = /(?:ZIMU|GOSU)SEL\d{8}(?!\d)/g;
/* 회신 메일에서 "이전 대화 인용"이 시작되는 표시 (그 아래는 예전 요청일 수 있어서 자르고 읽어요) */
const BLSR_QUOTE_RE = /(^|\n)[ \t>*]*(?:-{2,}\s*(?:ORIGINAL MESSAGE|원본 메시지)|FROM:|보낸 사람:|보낸사람:|발신:|DE:|ON .{0,80} WROTE:)/i;

/* 본문에서 발행 타입을 찾는 규칙 (회신 메일은 이전 대화 인용 위쪽만 읽어요) */
const BLSR_TYPE_RULES = [
  { type: "SWB", re: /(?<![A-Z0-9])SWB(?![A-Z])|SEA\s?WAY\s?BILL|WAY\s?BILL|웨이빌/ },
  { type: "서렌더", re: /SURRENDER|(?<![A-Z0-9])SUR(?![A-Z])|서렌더|써렌더|썰렌더/ },
  { type: "OBL", re: /(?<![A-Z0-9])OBL(?![A-Z])|ORIGINAL\s*B\/?L|ORIGINAL\s*BILL|오리지널|오비엘/ },
  { type: "eBL", re: /(?<![A-Z0-9])E-?BL(?![A-Z])|ELECTRONIC\s*B\/?L/ },
];
/* 이런 말이 들어간 문장은 "지금 요청하는 타입"이 아닐 수 있어서 제외해요 */
const BLSR_TYPE_SKIP = /나중|추후|이후|이따|차후|아니|않|제외|취소|LATER|AFTER|NOT |NO NEED|INSTEAD|WITHOUT|CANCEL|WILL BE DONE/;
/* "추후/나중에 …" 처럼 미루는 문장 (타입이 같이 나오면 "추후 요청"으로 따로 표시) */
const BLSR_DEFER_RE = /나중|추후|이후|이따|차후|LATER|AFTER|WILL REQUEST|WILL BE REQUESTED/;
/* 본문에서 "BL 발행 요청"으로 볼 말 (세금계산서 발행 같은 건 안 잡히게 BL/타입 단어 근처의 발행·발급만) */
const BLSR_BODY_ISSUE_RE = /(B\/?L|비엘|SWB|웨이빌|WAY\s?BILL|서렌더|SURRENDER|OBL|EBL)[^\n]{0,20}(발행|발급|ISSU|RELEASE)|(발행|발급|ISSU|RELEASE)[^\n]{0,20}(B\/?L|비엘|SWB|웨이빌|WAY\s?BILL|서렌더|SURRENDER|OBL|EBL)/;
/* 제목 키워드 → 타입 이름 */
const BLSR_TITLE_TYPE = { "SWB": "SWB", "WAYBILL": "SWB", "웨이빌": "SWB", "SUR": "서렌더", "서렌더": "서렌더", "OBL": "OBL", "EBL": "eBL" };

const BLSR_FLOW_DOC = "srFlow";              // Firestore secrets/srFlow { url, secret } (입금현황과 같은 방식)
const BLSR_POLL_MS = 5 * 60 * 1000;          // 자동 갱신 간격
const BLSR_MAIL_CHUNK = 8;                   // 본문은 한 번에 이만큼씩만 요청

const BLSR_DONE_KEY = "blsr_done_v1";        // 완료 체크 (SR 번호만)
const BLSR_SEEN_KEY = "blsr_seen_v1";        // 이미 본 SR 번호들
const BLSR_BODY_KEY = "blsr_bodybls_v1";     // 본문에서 찾은 BL 번호 (SR번호 → {mail, bls}) — 본문 자체는 저장 안 함
const BLSR_SESSION_KEY = "blsr_items_v1";    // 엑셀로 올린 내용 (이 탭이 열려 있는 동안만)
const BLSR_OWNER_KEY = "blsr_owner_v1";
const BLSR_OPEN_KEY = "blsr_open_v1";        // 보드 펼침/접힘 상태

let blsrItems = [];            // 현재 SR 목록
let blsrSource = "";           // "flow" | "excel"
let blsrUpdatedAt = null;
let blsrOwnerFilter = "";
let blsrStatusFilter = "all";
let blsrSort = "vvl";          // "vvl" 모선별(모선 + CUCC로 묶음) | "due" 기한순
let blsrHideDone = true;
let blsrDone = {};
let blsrBodyCache = {};
let blsrNewSet = new Set();
let blsrFlowCreds = null;
let blsrBusy = false;
let blsrOpen = true;
const BLSR_VIEW_KEY = "blsr_view_v1";
let blsrView = "simple";       // "simple" 한눈에(기본) | "compact" 간단히 | "full" 자세히
let blsrTab = "ready";          // 한눈에 보기 탭: ready 발행 가능 | wait 입금 확인 | mail 메일 확인
let blsrExpanded = {};         // 간단히 보기에서 BL을 펼쳐둔 SR
let blsrCollapsed = {};        // 모선별 보기에서 접어둔 모선 (이 탭이 열려 있는 동안만 기억)
let blsrTimer = null;
let blsrBaseTitle = null;

/* 모선 일정(길라잡이에 저장된 모선 출항일)과 ZRM 모선코드 맞추기. ZRM "NI5-37-S" ↔ 모선 일정 code "NI5" + 항차 "37S" */
function blsrVesselDeparture(vvl) {
  if (!vvl || typeof VESSELS === "undefined" || !Array.isArray(VESSELS)) return null;
  const key = String(vvl).toUpperCase().replace(/[\s-]/g, "");
  if (!key) return null;
  const v = VESSELS.find((x) => x.code && x.voyage && (String(x.code) + String(x.voyage)).toUpperCase().replace(/[\s-]/g, "") === key);
  if (!v) return { found: false };
  return { found: true, date: v.departureDate || "", name: v.name || "" };
}
function blsrDepartText(d) {
  const m = String(d || "").match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}:\d{2}))?/);
  if (!m) return { text: "출항일 미입력", cls: "" };
  return { text: "출항 " + m[2] + "/" + m[3] + (m[4] ? " " + m[4] : ""), cls: "" };
}

/* ---------------- 순수 함수 (화면과 상관없는 계산) ---------------- */

function blsrStr(v) { return v == null ? "" : String(v).trim(); }

/* 엑셀 날짜(숫자)를 "화면에 적힌 그 시각" 기준 밀리초로 바꿔요 (시간대 변환 없이) */
function blsrToWallMs(v) {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Math.round((v - 25569) * 86400000);
  if (v instanceof Date) return v.getTime() - v.getTimezoneOffset() * 60000;
  const t = Date.parse(String(v));
  if (isNaN(t)) return null;
  return t - new Date(t).getTimezoneOffset() * 60000;
}

/* ZRM이 주는 UTC 시각(2026-12-01T02:00:00Z)을 이 컴퓨터의 시간(한국 시간) 기준으로 바꿔요 */
function blsrIsoToWall(iso) {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (isNaN(t)) return null;
  return t - new Date(t).getTimezoneOffset() * 60000;
}

function blsrFmtWall(ms) {
  if (ms == null) return "-";
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return p(d.getUTCMonth() + 1) + "/" + p(d.getUTCDate()) + " " + p(d.getUTCHours()) + ":" + p(d.getUTCMinutes());
}

function blsrNowWall() { return Date.now() - new Date().getTimezoneOffset() * 60000; }

/* 흐름이 돌려준 Dataverse 한 행 → 보드용 SR */
function blsrMapDataverse(r) {
  const F = "@OData.Community.Display.V1.FormattedValue";
  const acc = r.zimcrm_AccountId || null;
  return {
    sr: blsrStr(r.ticketnumber),
    vvl: blsrStr(r.zimcrm_exportvvl),
    cons: blsrStr(r.zimcrm_consignmentnumber).toUpperCase(),
    title: blsrStr(r.title),
    last: "",
    contact: "",
    cucc: blsrStr(acc && acc.zimcrm_cucccode).toUpperCase(),
    owner: blsrStr(r["_ownerid_value" + F]),
    dueWall: blsrIsoToWall(r.resolveby),
    createdWall: blsrIsoToWall(r.createdon),
    status: blsrStr(r["statuscode" + F]),
    account: blsrStr(r["_zimcrm_accountid_value" + F]),
    mailId: blsrStr(r._zimcrm_lastincomingemailid_value).toLowerCase(),
    iid: blsrStr(r.incidentid).toLowerCase(),
  };
}

/* ZRM 엑셀(2차원 배열) → SR 목록. ZRM 내보내기 형식이 아니면 null */
function blsrParseAoa(aoa) {
  if (!Array.isArray(aoa)) return null;
  const hi = aoa.findIndex((r) => Array.isArray(r) && r.some((c) => blsrStr(c) === "#SR"));
  if (hi < 0) return null;
  const head = aoa[hi].map((c) => blsrStr(c));
  const find = (name) => head.findIndex((h) => h.toLowerCase() === name.toLowerCase());
  const findStarts = (name) => head.findIndex((h) => h.toLowerCase().startsWith(name.toLowerCase()));
  const c = {
    sr: find("#SR"), vvl: find("1st Export VVL"), cons: find("Consignment Number"), title: find("Title"),
    last: find("Last Incoming Email"), contact: find("Contact"), cucc: findStarts("CUCC Code"),
    owner: find("Owner"), due: find("Due Date"), created: find("Created On"), status: find("Status Reason"),
    account: find("Account"),
  };
  if (c.sr < 0 || c.title < 0) return null;
  const get = (r, i) => (i >= 0 ? r[i] : null);
  const out = [];
  for (let i = hi + 1; i < aoa.length; i++) {
    const r = aoa[i];
    if (!Array.isArray(r)) continue;
    const sr = blsrStr(get(r, c.sr));
    if (!/^SR-/i.test(sr)) continue;
    out.push({
      sr,
      vvl: blsrStr(get(r, c.vvl)),
      cons: blsrStr(get(r, c.cons)).toUpperCase(),
      title: blsrStr(get(r, c.title)),
      last: blsrStr(get(r, c.last)),
      contact: blsrStr(get(r, c.contact)),
      cucc: blsrStr(get(r, c.cucc)).toUpperCase(),
      owner: blsrStr(get(r, c.owner)),
      dueWall: blsrToWallMs(get(r, c.due)),
      createdWall: blsrToWallMs(get(r, c.created)),
      status: blsrStr(get(r, c.status)),
      account: blsrStr(get(r, c.account)),
      mailId: "",
    });
  }
  return out;
}

function blsrMatchIssue(title) {
  const t = String(title || "").toUpperCase();
  return BLSR_ISSUE_RULES.filter((r) => r.re.test(t)).map((r) => r.label);
}

/* "ZIMUSEL 1234 5678", "ZIMU-SEL-12345678"처럼 띄어 쓰거나 끊어 쓴 번호도 붙여서 읽어요 */
function blsrNormBlText(txt) {
  return String(txt || "").toUpperCase().replace(/(ZIMU|GOSU)[\s\-_.]*SEL[\s\-_.]*(\d{4})[\s\-]?(\d{4})(?!\d)/g, "$1SEL$2$3");
}
/* 우리 형식은 아닌데 BL 번호처럼 보이는 것 (접두어 빠짐, 자릿수 틀림, "B/L NO: 12345678"처럼 숫자만) → 사람이 봐야 해요 */
function blsrOddBls(text, found) {
  const t = blsrNormBlText(text);
  const digits = new Set(found.map((b) => b.slice(-8)));
  const out = [];
  const add = (v) => { v = v.replace(/\s+/g, " ").trim(); if (!out.includes(v)) out.push(v); };
  (t.match(/(?:ZIMU|GOSU)SEL\d{7}(?!\d)|(?:ZIMU|GOSU)SEL\d{9,12}/g) || []).forEach(add);                       // 자릿수 틀림
  (t.match(/(?<![A-Z0-9])(?:ZIM|GOS|ZIMUS|GOSUS)?SEL\d{8}(?!\d)/g) || []).forEach((v) => { if (!digits.has(v.slice(-8))) add(v); });   // 접두어 빠짐
  let m; const re = /(?:B\/?L|비엘)\s*(?:NO\.?|NUMBER|번호)?[\s:#.\-]*(\d{8})(?!\d)/g;                      // "B/L NO: 12345678"
  while ((m = re.exec(t))) { if (!digits.has(m[1])) add(m[0]); }
  return out;
}
function blsrExtractBls(...texts) {
  const seen = [];
  texts.forEach((txt) => {
    const m = blsrNormBlText(txt).match(BLSR_BL_RE) || [];
    m.forEach((b) => { if (!seen.includes(b)) seen.push(b); });
  });
  return seen;
}

/* 메일 본문(HTML)을 글자만 남겨요 */
function blsrHtmlToText(html) {
  let s = String(html || "");
  s = s.replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ").replace(/<\/(td|th)>/gi, " ").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|tr|li|h\d)>/gi, "\n");
  try {
    const d = new DOMParser().parseFromString(s, "text/html");
    s = d.body ? d.body.textContent : s;
  } catch (e) {
    s = s.replace(/<[^>]+>/g, " ");
  }
  return s.replace(/ /g, " ");
}

/* 메일 본문에서 BL 번호 찾기. 회신이면 "이전 대화 인용" 위쪽에서 먼저 찾고, 거기 없으면 전체에서 찾아요 (전달 메일 대비) */
/* 본문에서 BL마다 타입 붙이기.
   - 한 줄에 BL과 타입이 같이 있으면 그 줄의 BL은 그 타입 ("ZIMUSEL… SWB")
   - "SWB 건" 처럼 타입만 있는 줄 다음에 BL만 있는 줄들이 오면 그 타입으로 봐요 */
function blsrBlTypeMap(area) {
  const map = {};
  let cur = null;
  area.split(/\n+/).forEach((line) => {
    if (!line.trim()) return;
    if (BLSR_TYPE_SKIP.test(line) || BLSR_DEFER_RE.test(line)) { cur = null; return; }
    const bls = blsrExtractBls(line);
    const types = BLSR_TYPE_RULES.filter((r) => r.re.test(line)).map((r) => r.type);
    if (bls.length && types.length === 1) { bls.forEach((b) => { if (!map[b]) map[b] = types[0]; }); }
    else if (bls.length && !types.length && cur) { bls.forEach((b) => { if (!map[b]) map[b] = cur; }); }
    else if (!bls.length && types.length) { cur = types.length === 1 ? types[0] : null; }
    else if (!bls.length && !types.length && line.length > 40) { cur = null; }
  });
  return map;
}

function blsrBodyScan(html) {
  const text = blsrHtmlToText(html).toUpperCase();
  const m = text.match(BLSR_QUOTE_RE);
  let area = text;
  let bls = null;
  if (m && m.index > 0) {
    const head = text.slice(0, m.index);
    const hb = blsrExtractBls(head);
    if (hb.length) { bls = hb; area = head; }
  }
  if (!bls) bls = blsrExtractBls(text);
  /* "서렌더는 나중에 할게요", "OBL 말고 SWB로"처럼 미루거나 부정하는 문장은 타입 찾기에서 뺍니다 */
  const sentences = area.split(/[.!?。\n]+/)
    .map((x) => (/말고|아니라|아니고|INSTEAD OF/.test(x) ? x.split(/말고|아니라|아니고|INSTEAD OF/).pop() : x))   // "OBL 말고 SWB로" → "SWB로"
    .filter((x) => x.trim() && !BLSR_TYPE_SKIP.test(x));
  const typeArea = sentences.join("\n");
  const types = BLSR_TYPE_RULES.filter((r) => r.re.test(typeArea)).map((r) => r.type);
  const deferArea = area.split(/[.!?。\n]+/).filter((x) => BLSR_DEFER_RE.test(x)).join("\n");
  const defer = BLSR_TYPE_RULES.filter((r) => r.re.test(deferArea)).map((r) => r.type);
  const issue = types.length > 0 || BLSR_BODY_ISSUE_RE.test(typeArea);
  const odd = blsrOddBls(area, bls);
  return { bls, types, defer, blTypes: blsrBlTypeMap(area), issue, odd };
}
function blsrBodyBls(html) { return blsrBodyScan(html).bls; }

function blsrCreditName(cucc) {
  if (!cucc || typeof CREDIT_COMPANIES === "undefined") return "";
  const u = cucc.toUpperCase();
  const c = CREDIT_COMPANIES.find((x) => String(x.cucc || "").toUpperCase() === u);
  return c ? (c.name || "") : "";
}
function blsrIsCredit(cucc) { return !!blsrCreditName(cucc) || (!!cucc && typeof CREDIT_COMPANIES !== "undefined" && CREDIT_COMPANIES.some((c) => String(c.cucc || "").toUpperCase() === cucc.toUpperCase())); }

/* 입금일 표시용: 2026-12-03 / 2026/12/03 / 2026.12.03 → 12/03, 그 외 형식은 그대로 */
function blsrShortDate(v) {
  const t = String(v == null ? "" : v).trim();
  if (!t) return "";
  const m = t.match(/^(\d{4})[-/.]\s*(\d{1,2})[-/.]\s*(\d{1,2})/);
  return m ? String(m[2]).padStart(2, "0") + "/" + String(m[3]).padStart(2, "0") : t;
}

/* BL 한 건의 상태: paid(입금) / credit(신용) / unpaid(미입금) / unknown(입금현황에 없음) / nodata(데이터 미갱신) */
function blsrBlStatus(bl, cucc, payCache) {
  const credit = () => ({ code: "credit", text: "신용 · " + cucc, detail: blsrCreditName(cucc) });
  if (payCache) {
    const d = payCache[bl];
    if (d && String(d.issued || "").toUpperCase() === "O") return { code: "paid", dep: String(d.depositDate || "").trim(), text: "입금 완료" + (d.depositDate ? " " + blsrShortDate(d.depositDate) : "") };
    if (blsrIsCredit(cucc)) return credit();
    if (d) return { code: "unpaid", dep: String(d.depositDate || "").trim(), text: "입금 대기" + (d.depositDate ? " (입금일 " + blsrShortDate(d.depositDate) + ")" : "") };
    return { code: "unknown", text: "입금현황에 없음" };
  }
  if (blsrIsCredit(cucc)) return credit();
  return { code: "nodata", text: "입금현황 갱신 필요" };
}

/* SR 한 건의 종합 상태 */
function blsrSrStatus(bls) {
  if (!bls.length) return "nobl";
  if (bls.every((b) => b.st.code === "paid" || b.st.code === "credit")) return "ready";
  if (bls.some((b) => b.st.code === "nodata")) return "nodata";
  return "check";
}

/* 전체 SR → 발행 요청 / 그 외로 나누고 BL 상태까지 붙여요 */
function blsrBuild(items, payCache) {
  const blIndex = {};
  const rows = items.map((it) => {
    const keys = blsrMatchIssue(it.title);
    const base = blsrExtractBls(it.cons, it.title, it.last);
    const bodyOnly = (it.bodyBls || []).filter((b) => !base.includes(b));
    const bt = it.bodyBlTypes || {};
    const bls = base.map((bl) => ({ bl, src: "title", type: bt[bl] || "", st: blsrBlStatus(bl, it.cucc, payCache) }))
      .concat(bodyOnly.map((bl) => ({ bl, src: "body", type: bt[bl] || "", st: blsrBlStatus(bl, it.cucc, payCache) })));
    bls.forEach((b) => { (blIndex[b.bl] = blIndex[b.bl] || []).push(it.sr); });
    const t = it.title.toUpperCase();
    return Object.assign({}, it, {
      keys, bls,
      isIssue: keys.length > 0 || !!it.bodyIssue,
      bodyIssueOnly: !keys.length && !!it.bodyIssue,   // 제목엔 없고 본문에서만 발행 요청으로 잡힌 SR
      srStatus: blsrSrStatus(bls),
      paidHint: BLSR_PAID_HINT.test(t),
      eblHint: BLSR_EBL_HINT.test(t),
      titleTypes: Array.from(new Set(keys.map((k) => BLSR_TITLE_TYPE[k]).filter(Boolean))),
      bodyTypes: it.bodyTypes || [],
      deferTypes: it.bodyDefer || [],
      odd: it.bodyOdd || [],
      holdNeeded: (it.bodyDefer || []).includes("SWB"),
    });
  });
  rows.forEach((r) => {
    const rel = new Set();
    r.bls.forEach((b) => (blIndex[b.bl] || []).forEach((sr) => { if (sr !== r.sr) rel.add(sr); }));
    r.related = Array.from(rel);
  });
  const byDue = (a, b) => (a.dueWall == null ? 1e18 : a.dueWall) - (b.dueWall == null ? 1e18 : b.dueWall);
  return {
    issue: rows.filter((r) => r.isIssue).sort(byDue),
    others: rows.filter((r) => !r.isIssue).sort(byDue),
  };
}

/* ---------------- 저장소 (브라우저 안에만) ---------------- */

function blsrLoadDone() {
  try {
    const d = JSON.parse(localStorage.getItem(BLSR_DONE_KEY) || "{}");
    const cut = Date.now() - 14 * 86400000;
    blsrDone = {};
    Object.keys(d).forEach((k) => { if (d[k] > cut) blsrDone[k] = d[k]; });
  } catch (e) { blsrDone = {}; }
}
function blsrSaveDone() { try { localStorage.setItem(BLSR_DONE_KEY, JSON.stringify(blsrDone)); } catch (e) { /* 무시 */ } }

function blsrLoadBodyCache() {
  try { blsrBodyCache = JSON.parse(localStorage.getItem(BLSR_BODY_KEY) || "{}") || {}; } catch (e) { blsrBodyCache = {}; }
}
function blsrSaveBodyCache() {
  try {
    const keep = {};
    blsrItems.forEach((i) => { if (blsrBodyCache[i.sr]) keep[i.sr] = blsrBodyCache[i.sr]; });
    blsrBodyCache = keep;
    localStorage.setItem(BLSR_BODY_KEY, JSON.stringify(keep));
  } catch (e) { /* 무시 */ }
}
function blsrApplyBodies() {
  blsrItems.forEach((i) => {
    const c = blsrBodyCache[i.sr];
    i.bodyBls = c && c.mail === i.mailId ? (c.bls || []) : [];
    i.bodyTypes = c && c.mail === i.mailId ? (c.types || []) : [];
    i.bodyDefer = c && c.mail === i.mailId ? (c.defer || []) : [];
    i.bodyBlTypes = c && c.mail === i.mailId ? (c.blTypes || {}) : {};
    i.bodyIssue = !!(c && c.mail === i.mailId && c.issue);
    i.bodyOdd = c && c.mail === i.mailId ? (c.odd || []) : [];
  });
}

function blsrSaveSession() {
  try { sessionStorage.setItem(BLSR_SESSION_KEY, JSON.stringify({ at: blsrUpdatedAt, items: blsrItems })); } catch (e) { /* 무시 */ }
}
function blsrLoadSession() {
  try {
    const s = JSON.parse(sessionStorage.getItem(BLSR_SESSION_KEY) || "null");
    if (s && Array.isArray(s.items)) { blsrItems = s.items; blsrUpdatedAt = s.at || null; blsrSource = "excel"; }
  } catch (e) { /* 무시 */ }
}

/* 새 SR 감지: 이전에 본 SR 번호들과 비교해요. 처음 실행할 땐 지금 있는 SR을 전부 "본 것"으로 처리해요. */
function blsrLoadSeen() {
  try { return new Set(JSON.parse(localStorage.getItem(BLSR_SEEN_KEY) || "null") || []); } catch (e) { return new Set(); }
}
function blsrSaveSeen(set) {
  try { localStorage.setItem(BLSR_SEEN_KEY, JSON.stringify(Array.from(set).slice(-1500))); } catch (e) { /* 무시 */ }
}
function blsrDetectNew(items) {
  const seen = blsrLoadSeen();
  const cur = items.map((i) => i.sr);
  if (seen.size === 0) { blsrSaveSeen(new Set(cur)); blsrNewSet = new Set(); return; }
  blsrNewSet = new Set(cur.filter((sr) => !seen.has(sr)));
}
function blsrAckNew() {
  const seen = blsrLoadSeen();
  blsrItems.forEach((i) => seen.add(i.sr));
  blsrSaveSeen(seen);
  blsrNewSet = new Set();
  blsrUpdateTitle();
}
function blsrUpdateTitle() {
  try {
    if (blsrBaseTitle == null) blsrBaseTitle = document.title.replace(/^\(\d+\)\s*/, "");
    const n = blsrNewSet.size;
    document.title = (n ? "(" + n + ") " : "") + blsrBaseTitle;
  } catch (e) { /* 무시 */ }
}

/* ---------------- 흐름(Power Automate) 호출 ---------------- */

async function blsrFlowCredsGet() {
  if (blsrFlowCreds) return blsrFlowCreds;
  try {
    await window.fbReady;
    const doc = await window.fbDb.collection("secrets").doc(BLSR_FLOW_DOC).get();
    if (!doc.exists) return null;
    const d = doc.data();
    if (!d.url || !d.secret) return null;
    blsrFlowCreds = { url: d.url, secret: d.secret, replyUrl: d.replyUrl || "" };
    return blsrFlowCreds;
  } catch (err) {
    console.error("SR 흐름 연동 정보 불러오기 실패:", err);
    return null;
  }
}

async function blsrCallFlow(body) {
  const c = await blsrFlowCredsGet();
  if (!c) throw new Error("no-creds");
  const res = await fetch(c.url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(Object.assign({ secret: c.secret }, body)),
  });
  if (!res.ok) throw new Error("서버 응답 오류 (" + res.status + ")");
  const data = await res.json();
  return Array.isArray(data) ? data : (data && Array.isArray(data.value) ? data.value : []);
}

/* 새 메일이 온(마지막 받은 메일이 바뀐) SR의 본문만 요청해서 BL 번호만 기억해요 */
async function blsrFetchBodies() {
  const need = blsrItems.filter((i) => i.mailId && !(blsrBodyCache[i.sr] && blsrBodyCache[i.sr].mail === i.mailId && blsrBodyCache[i.sr].defer && blsrBodyCache[i.sr].blTypes && blsrBodyCache[i.sr].issue !== undefined && blsrBodyCache[i.sr].odd !== undefined));
  if (!need.length) return;
  const ids = Array.from(new Set(need.map((i) => i.mailId)));
  for (let k = 0; k < ids.length; k += BLSR_MAIL_CHUNK) {
    const chunk = ids.slice(k, k + BLSR_MAIL_CHUNK);
    let rows = [];
    try { rows = await blsrCallFlow({ mode: "mail", ids: chunk }); }
    catch (err) { console.error("메일 본문 가져오기 실패:", err); break; }
    const byId = {};
    rows.forEach((r) => { if (r && r.activityid) byId[String(r.activityid).toLowerCase()] = blsrBodyScan(r.description); });
    need.forEach((i) => {
      if (!chunk.includes(i.mailId)) return;
      const sc = byId[i.mailId] || { bls: [], types: [], defer: [], blTypes: {}, issue: false, odd: [] };
      blsrBodyCache[i.sr] = { mail: i.mailId, bls: sc.bls, types: sc.types, defer: sc.defer, blTypes: sc.blTypes, issue: !!sc.issue, odd: sc.odd || [] };
    });
    blsrSaveBodyCache();
    blsrApplyBodies();
    renderBlSrBody();
  }
}

async function blsrRefreshFlow() {
  if (blsrBusy) return;
  blsrBusy = true;
  blsrSay("⏳ ZRM에서 가져오는 중...");
  try {
    const rows = await blsrCallFlow({ mode: "list" });
    const items = rows.map(blsrMapDataverse).filter((r) => r.sr);
    blsrItems = items;
    blsrSource = "flow";
    blsrUpdatedAt = Date.now();
    blsrLoadBodyCache();
    blsrApplyBodies();
    blsrDetectNew(items);
    await blsrLoadReplied();
    blsrUpdateTitle();
    blsrSay("✅ " + items.length + "건을 가져왔어요", "ok");
    renderBlSrBody();
    await blsrFetchBodies();
  } catch (err) {
    if (err && err.message === "no-creds") {
      blsrSay("SR 연동 정보(Firestore secrets/srFlow)가 아직 없어요. 지금은 ZRM 엑셀을 올려서 써주세요.");
    } else {
      console.error("SR 목록 가져오기 실패:", err);
      blsrSay("❌ 가져오기 실패: " + ((err && err.message) || err) + " (엑셀로 올려서 쓸 수도 있어요)", "bad");
    }
  } finally {
    blsrBusy = false;
  }
}

function blsrStartAuto() {
  if (blsrTimer) return;
  blsrTimer = setInterval(() => {
    if (!document.getElementById("blSrBoardWrap")) { clearInterval(blsrTimer); blsrTimer = null; return; }
    if (document.hidden) return;
    blsrRefreshFlow();
  }, BLSR_POLL_MS);
}

/* ---------------- 화면 ---------------- */

function blsrEsc(s) { return (typeof escapeHtml === "function") ? escapeHtml(String(s == null ? "" : s)) : String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

const BLSR_STATUS_LABEL = {
  ready: "✅ 발행 가능",
  check: "⏳ 입금 확인 필요",
  nobl: "❓ BL 번호 없음",
  nodata: "🔄 입금현황 갱신 필요",
};
const BLSR_BL_ICON = { paid: "✅", credit: "🏦", unpaid: "⏳", unknown: "⚠️", nodata: "🔄" };

function renderBlSrBoard() {
  const wrap = document.getElementById("blSrBoardWrap");
  if (!wrap) return;
  blsrLoadDone();
  blsrLoadBodyCache();
  try { blsrOwnerFilter = localStorage.getItem(BLSR_OWNER_KEY) || ""; } catch (e) { blsrOwnerFilter = ""; }

  wrap.innerHTML = `
    <div class="blsr-box">
      <div class="blsr-head"><button type="button" class="blsr-toggle" data-blsr="toggle" id="blsrToggle" aria-expanded="true">▾ <b>📥 발행 요청 SR 보드</b></button>
        <span id="blsrHeadInfo" class="blsr-headinfo"></span>
        <span class="hint blsr-desc" style="margin:0;">ZRM의 우리 팀 SR을 5분마다 자동으로 가져와서, 제목이나 메일 본문에 SWB·SUR·OBL·서렌더·웨이빌·BL 발행 요청이 있는 SR만 모아 BL마다 입금/신용 상태를 보여줘요. 메일 본문은 이 화면 안에서만 읽고 저장하지 않아요.</span>
      </div>
      <div id="blsrInner">
      <div class="blsr-bar">
        <button type="button" class="btn generate-btn" data-blsr="refreshFlow">🔄 지금 갱신</button>
        <button type="button" class="btn secondary-btn" data-blsr="refreshPay">💰 입금현황 갱신</button>
        <label class="btn secondary-btn blsr-upload">📂 엑셀로 올리기(예비)
          <input type="file" id="blsrFile" accept=".xlsx,.xls" style="display:none;">
        </label>
        <span id="blsrMsg" class="hint" style="margin:0;"></span>
      </div>
      <div id="blsrBody"></div>
      </div>
    </div>`;
  try { blsrOpen = localStorage.getItem(BLSR_OPEN_KEY) !== "0"; } catch (e) { blsrOpen = true; }
  blsrView = "simple";   // 한눈에 보기만 써요
  blsrApplyOpen();
  blsrBind(wrap);

  if (blsrItems.length) { blsrApplyBodies(); renderBlSrBody(); } else { blsrLoadSession(); renderBlSrBody(); }
  blsrInitData();
}

async function blsrInitData() {
  const c = await blsrFlowCredsGet();
  if (!c) { blsrSay(blsrItems.length ? "" : "SR 연동 정보가 아직 없어요. 지금은 ZRM 엑셀을 올려서 써주세요."); return; }
  blsrStartAuto();
  blsrRefreshFlow();
}

function blsrApplyOpen() {
  const inner = document.getElementById("blsrInner"), btn = document.getElementById("blsrToggle");
  if (inner) inner.style.display = blsrOpen ? "" : "none";
  if (btn) { btn.setAttribute("aria-expanded", blsrOpen ? "true" : "false"); btn.firstChild.nodeValue = blsrOpen ? "▾ " : "▸ "; }
  const d = document.querySelector("#blSrBoardWrap .blsr-desc");
  if (d) d.style.display = blsrOpen ? "" : "none";
}

/* 접어둬도 머리줄에 건수는 보이게 */
function blsrUpdateHeadInfo(issueN, readyN, newN, holdN) {
  const el = document.getElementById("blsrHeadInfo");
  if (!el) return;
  el.innerHTML = blsrItems.length
    ? "발행 요청 <b>" + issueN + "건</b> · 발행 가능 <b>" + readyN + "건</b>" + (newN ? ' · <span class="blsr-newtxt">🆕 새 SR ' + newN + "건</span>" : "") + (holdN ? ' · <span class="blsr-holdtxt">🚫 홀딩 불가 안내 ' + holdN + "건</span>" : "")
    : "";
}

function blsrBind(wrap) {
  const file = document.getElementById("blsrFile");
  if (file) file.addEventListener("change", blsrOnFile);
  if (wrap.dataset.blsrBound === "1") return;
  wrap.dataset.blsrBound = "1";
  wrap.addEventListener("click", blsrOnClick);
  wrap.addEventListener("input", (e) => {
    const t = e.target;
    if (!t || t.dataset.blsr !== "q") return;
    blsrQuery = t.value;
    const pos = t.selectionStart;
    renderBlSrBody();
    const n = document.getElementById("blsrQ");
    if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (err) {} }
  });
  wrap.addEventListener("change", (e) => {
    const t = e.target;
    if (!t || !t.dataset) return;
    if (t.dataset.blsr === "replySig") {
      if (blsrReply) { blsrReply.sig = t.value; renderBlSrBody(); }
    } else if (t.dataset.blsr === "sel") {
      if (t.checked) blsrSel.add(t.dataset.sr); else blsrSel.delete(t.dataset.sr);
      renderBlSrBody();
    } else if (t.dataset.blsr === "selGroup") {
      (t.dataset.srs || "").split(",").filter(Boolean).forEach((sr) => { if (t.checked) blsrSel.add(sr); else blsrSel.delete(sr); });
      renderBlSrBody();
    } else if (t.dataset.blsr === "done") {
      if (t.checked) blsrDone[t.dataset.sr] = Date.now(); else delete blsrDone[t.dataset.sr];
      blsrSaveDone(); renderBlSrBody();
    } else if (t.dataset.blsr === "owner") {
      blsrOwnerFilter = t.value;
      try { localStorage.setItem(BLSR_OWNER_KEY, blsrOwnerFilter); } catch (err) { /* 무시 */ }
      renderBlSrBody();
    } else if (t.dataset.blsr === "hideDone") {
      blsrHideDone = !!t.checked; renderBlSrBody();
    }
  });
}

function blsrSay(text, kind) {
  const el = document.getElementById("blsrMsg");
  if (!el) return;
  el.textContent = text || "";
  el.style.color = kind === "bad" ? "#b91c1c" : kind === "ok" ? "#15803d" : "";
}

function blsrOnFile(ev) {
  const f = ev.target.files && ev.target.files[0];
  if (!f) return;
  if (typeof XLSX === "undefined") { blsrSay("엑셀 읽기 도구를 불러오지 못했어요. 새로고침 후 다시 해주세요.", "bad"); return; }
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const wb = XLSX.read(new Uint8Array(reader.result), { type: "array" });
      let parsed = null;
      for (const name of wb.SheetNames) {
        const aoa = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: null, raw: true });
        parsed = blsrParseAoa(aoa);
        if (parsed && parsed.length) break;
      }
      if (!parsed) { blsrSay("ZRM에서 내보낸 SR 목록 파일이 아닌 것 같아요 (#SR, Title 열이 필요해요).", "bad"); return; }
      blsrItems = parsed;
      blsrSource = "excel";
      blsrUpdatedAt = Date.now();
      blsrNewSet = new Set();
      blsrUpdateTitle();
      blsrSaveSession();
      blsrSay("✅ " + parsed.length + "건 읽었어요", "ok");
      renderBlSrBody();
    } catch (err) {
      console.error("SR 엑셀 읽기 실패:", err);
      blsrSay("파일을 읽지 못했어요: " + (err.message || err), "bad");
    } finally {
      ev.target.value = "";
    }
  };
  reader.onerror = () => blsrSay("파일을 읽을 수 없어요.", "bad");
  reader.readAsArrayBuffer(f);
}

async function blsrCopy(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch (e) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch (e2) { return false; }
  }
}

function blsrOnClick(e) {
  const t = e.target.closest ? e.target.closest("[data-blsr]") : null;
  if (!t) return;
  const act = t.dataset.blsr;
  if (act === "toggle") {
    blsrOpen = !blsrOpen;
    try { localStorage.setItem(BLSR_OPEN_KEY, blsrOpen ? "1" : "0"); } catch (err) { /* 무시 */ }
    blsrApplyOpen();
  } else if (act === "refreshFlow") {
    blsrRefreshFlow();
  } else if (act === "refreshPay") {
    if (typeof refreshPaymentData !== "function") return;
    blsrSay("⏳ 입금현황 가져오는 중...");
    Promise.resolve(refreshPaymentData()).then(() => { blsrSay(""); renderBlSrBody(); });
  } else if (act === "status") {
    blsrStatusFilter = t.dataset.v; renderBlSrBody();
  } else if (act === "sort") {
    blsrSort = t.dataset.v; renderBlSrBody();
  } else if (act === "view") {
    blsrView = "simple";
    try { localStorage.setItem(BLSR_VIEW_KEY, blsrView); } catch (err) { /* 무시 */ }
    renderBlSrBody();
  } else if (act === "qClear") {
    blsrQuery = ""; renderBlSrBody();
    const n = document.getElementById("blsrQ"); if (n) n.focus();
  } else if (act === "sentView") {
    const sr = t.dataset.sr;
    if (blsrSentView[sr]) delete blsrSentView[sr]; else blsrSentView[sr] = 1;
    renderBlSrBody();
  } else if (act === "replyOpen") {
    const srs = Array.from(blsrSel);
    if (!Object.keys(window.BLSR_REPLY_TEMPLATES || {}).length) { blsrSay("회신 템플릿 파일(guide_bl_reply_templates.js)이 아직 안 올라왔어요.", "bad"); return; }
    blsrReply = { kind: "SWB", sig: blsrReplyDefaultSig(srs), status: {}, sending: false };
    renderBlSrBody();
  } else if (act === "replyKind") {
    if (blsrReply && !blsrReply.sending) { blsrReply.kind = t.dataset.v; renderBlSrBody(); }
  } else if (act === "replyClose") {
    if (blsrReply && !blsrReply.sending) { blsrReply = null; renderBlSrBody(); }
  } else if (act === "replySend") {
    blsrReplySend();
  } else if (act === "doneSel") {
    const now = Date.now();
    blsrSel.forEach((sr) => { blsrDone[sr] = now; });
    const n = blsrSel.size; blsrSel = new Set();
    blsrSaveDone(); renderBlSrBody();
    blsrSay("✅ " + n + "건 완료 처리했어요", "ok");
  } else if (act === "clearSel") {
    blsrSel = new Set(); renderBlSrBody();
  } else if (act === "undoDone") {
    delete blsrDone[t.dataset.sr]; blsrSaveDone(); renderBlSrBody();
  } else if (act === "mail") {
    blsrOpenMail(t.dataset.sr);
  } else if (act === "tab") {
    blsrTab = t.dataset.v; renderBlSrBody();
  } else if (act === "expand") {
    const k = t.dataset.sr;
    if (blsrExpanded[k]) delete blsrExpanded[k]; else blsrExpanded[k] = true;
    renderBlSrBody();
  } else if (act === "gtoggle") {
    const k = t.dataset.k;
    if (blsrCollapsed[k]) delete blsrCollapsed[k]; else blsrCollapsed[k] = true;
    renderBlSrBody();
  } else if (act === "goto") {
    blsrGoto(t.dataset.sr);
  } else if (act === "ackNew") {
    blsrAckNew(); renderBlSrBody();
  } else if (act === "copyBl") {
    blsrCopy(t.dataset.bl).then((ok) => blsrSay(ok ? "📋 " + t.dataset.bl + " 복사했어요" : "복사에 실패했어요", ok ? "ok" : "bad"));
  } else if (act === "copyGroup" || act === "copySr") {
    const list = (t.dataset.bls || "").split(",").filter(Boolean);
    blsrCopy(list.join("\n")).then((ok) => blsrSay(ok ? "📋 BL " + list.length + "건 복사했어요 (줄바꿈으로 구분)" : "복사에 실패했어요", ok ? "ok" : "bad"));
  }
}

function blsrDepartBadge(vvl) {
  const d = blsrVesselDeparture(vvl);
  if (!d) return "";
  if (!d.found) return '<span class="blsr-depart none" title="길라잡이 모선 일정에 이 모선이 없어요">🚩 출항일 미등록</span>';
  const t = blsrDepartText(d.date);
  return '<span class="blsr-depart' + t.cls + '" title="' + blsrEsc(d.name) + '">🚩 ' + blsrEsc(t.text) + "</span>";
}

/* BL 칩 묶음 (자세히 보기 · 간단히 보기에서 펼쳤을 때 같이 써요) */
function blsrBlsBlock(r) {
  const blTypeSet = new Set(r.bls.map((b) => b.type).filter(Boolean));
  const showBlType = blTypeSet.size >= 2 || (blTypeSet.size === 1 && (r.titleTypes.length + r.bodyTypes.length > 0) && new Set(r.titleTypes.concat(r.bodyTypes)).size >= 2);
  const typeCounts = showBlType ? Array.from(blTypeSet).map((t) => t + " " + r.bls.filter((b) => b.type === t).length + "건").join(" · ") : "";
  const bls = r.bls.map((b) =>
    '<button type="button" class="blsr-bl st-' + b.st.code + (b.src === "body" ? " from-body" : "") + '" data-blsr="copyBl" data-bl="' + blsrEsc(b.bl) + '" title="'
    + blsrEsc((b.src === "body" ? "메일 본문에서 찾은 BL · " : "") + (b.st.detail ? b.st.detail + " · " : "") + "클릭하면 BL 번호가 복사돼요") + '">'
    + (b.src === "body" ? "📄 " : "") + BLSR_BL_ICON[b.st.code] + " " + blsrEsc(b.bl) + (showBlType && b.type ? ' <span class="blsr-bl-type">' + blsrEsc(b.type) + "</span>" : "") + ' <span class="blsr-bl-st">' + blsrEsc(b.st.text) + "</span></button>").join("");
  const nTitle = r.bls.filter((b) => b.src === "title").length, nBody = r.bls.length - nTitle;
  const typeNote = typeCounts ? '<span class="blsr-typecount">' + blsrEsc(typeCounts) + (r.bls.some((b) => !b.type) ? " · 구분 안 된 BL은 메일 확인" : "") + "</span>" : "";
  const countNote = typeNote + (nBody ? '<span class="hint" style="margin:0;">제목 ' + nTitle + "건 + 본문 " + nBody + "건</span>" : "");
  const copyAll = r.bls.length > 1
    ? '<button type="button" class="blsr-mini" data-blsr="copySr" data-bls="' + blsrEsc(r.bls.map((b) => b.bl).join(",")) + '">BL ' + r.bls.length + "건 복사</button>" : "";
  return '<div class="blsr-bls">' + (bls || '<span class="hint" style="margin:0;">제목/Consignment/본문에서 BL 번호를 못 찾았어요 → 메일을 직접 확인해주세요</span>') + copyAll + countNote + "</div>";
}

/* 입금일 요약: 한 건이면 "입금 12/02", 여러 건이면 "입금 12/01~12/02", 일부만 입금이면 "(2/3건)" */
function blsrDepKey(v) {
  const m = String(v || "").match(/^(\d{4})[-/.]\s*(\d{1,2})[-/.]\s*(\d{1,2})/);
  return m ? Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]) : null;
}
function blsrDepositSummary(bls) {
  if (!bls.length) return "";
  const pay = bls.filter((b) => b.st.code !== "credit");
  if (!pay.length) return "신용";
  const deps = pay.filter((b) => b.st.dep);
  if (!deps.length) return "";
  const withKey = deps.filter((b) => blsrDepKey(b.st.dep) != null).sort((a, b) => blsrDepKey(a.st.dep) - blsrDepKey(b.st.dep));
  let t;
  if (withKey.length === deps.length) {
    const lo = blsrShortDate(withKey[0].st.dep), hi = blsrShortDate(withKey[withKey.length - 1].st.dep);
    t = lo === hi ? lo : lo + "~" + hi;
  } else {
    t = blsrShortDate(deps[0].st.dep);
  }
  return "입금 " + t + (deps.length < pay.length ? " (" + deps.length + "/" + pay.length + "건)" : "");
}

/* 간단히 보기: 한 줄 + 제목 한 줄. 문제 있는 SR만 색으로 눈에 띄게 */
function blsrRowCompact(r) {
  const done = !!blsrDone[r.sr];
  const isNew = blsrNewSet.has(r.sr);
  const over = r.dueWall != null && r.dueWall < blsrNowWall() && !done;
  const mismatch = r.titleTypes.length && r.bodyTypes.length && !r.bodyTypes.some((t) => r.titleTypes.includes(t));
  const tone = (r.holdNeeded || mismatch) ? " tone-danger" : (r.srStatus !== "ready" ? " tone-warn" : "");
  const tags = [];
  if (isNew) tags.push('<span class="blsr-ctag is-new">NEW</span>');
  if (r.bodyIssueOnly) tags.push('<span class="blsr-ctag" title="제목에는 발행 키워드가 없고 메일 본문에서 찾았어요">📄 본문</span>');
  const blTypeSet = new Set(r.bls.map((b) => b.type).filter(Boolean));
  const types = Array.from(new Set(r.titleTypes.concat(r.bodyTypes)));
  const showCount = blTypeSet.size >= 2;
  types.forEach((t) => tags.push('<span class="blsr-ctag type">' + blsrEsc(t) + (showCount ? " " + r.bls.filter((b) => b.type === t).length : "") + "</span>"));
  r.deferTypes.filter((t) => t !== "SWB").forEach((t) => tags.push('<span class="blsr-ctag">' + blsrEsc(t) + " 추후</span>"));
  if (r.eblHint) tags.push('<span class="blsr-ctag">eBL?</span>');
  if (r.paidHint) tags.push('<span class="blsr-ctag">입금/이체증</span>');
  let stat;
  if (r.holdNeeded) stat = '<span class="blsr-cpill danger">SWB 홀딩 불가 안내</span>';
  else if (mismatch) stat = '<span class="blsr-cpill danger">타입 불일치</span>';
  else if (r.srStatus === "ready") stat = '<span class="blsr-cok">발행 가능</span>';
  else if (r.srStatus === "check") stat = '<span class="blsr-cpill warn">입금 확인 필요</span>';
  else if (r.srStatus === "nobl") stat = '<span class="blsr-cpill warn">BL 번호 없음</span>';
  else stat = '<span class="blsr-cpill warn">입금현황 갱신 필요</span>';
  const dep = blsrDepositSummary(r.bls);
  const open = !!blsrExpanded[r.sr];
  const first = (r.owner || "-").split(" ")[0];
  const pre = blsrSort === "due" ? [r.vvl, r.cucc].filter(Boolean).map(blsrEsc).join(" · ") + (r.vvl || r.cucc ? " · " : "") : "";
  return '<div class="blsr-crow' + tone + (done ? " is-done" : "") + (isNew ? " is-new" : "") + '" id="blsr-row-' + blsrEsc(r.sr) + '">'
    + '<div class="blsr-cl1"><input type="checkbox" class="blsr-check" data-blsr="done" data-sr="' + blsrEsc(r.sr) + '"' + (done ? " checked" : "") + ' title="처리 완료 체크">'
    + '<b class="blsr-sr">' + blsrEsc(r.sr) + '</b><span class="blsr-cown">' + blsrEsc(first) + "</span>"
    + '<span class="blsr-cdue' + (over ? " over" : "") + '">' + blsrFmtWall(r.dueWall) + "</span>"
    + tags.join("") + stat
    + (dep ? '<span class="blsr-cdep">' + blsrEsc(dep) + "</span>" : "")
    + '<button type="button" class="blsr-bltoggle" data-blsr="expand" data-sr="' + blsrEsc(r.sr) + '">BL ' + r.bls.length + "건 " + (open ? "▴" : "▾") + "</button></div>"
    + '<div class="blsr-csub">' + pre + blsrEsc(r.title) + "</div>"
    + (open ? '<div class="blsr-cbls">' + blsrBlsBlock(r) + (r.related && r.related.length ? '<div class="blsr-related">같은 BL의 다른 SR: ' + r.related.map(blsrEsc).join(", ") + "</div>" : "") + "</div>" : "")
    + "</div>";
}
function blsrRow(r) { return blsrView === "full" ? blsrRowHtml(r) : blsrRowCompact(r); }

/* 새 SR 번호를 누르면 그 줄로 이동 (접힌 모선이면 펼치고, "그 외" 목록이면 그걸 열어요) */
function blsrGoto(sr) {
  const find = () => document.getElementById("blsr-row-" + sr);
  let el = find();
  if (!el) {
    const it = blsrItems.find((i) => i.sr === sr);
    if (it && blsrCollapsed[it.vvl || "(모선 없음)"]) { delete blsrCollapsed[it.vvl || "(모선 없음)"]; renderBlSrBody(); el = find(); }
  }
  if (!el) {
    const others = document.querySelector(".blsr-others");
    if (others) { others.open = true; el = Array.from(others.querySelectorAll(".blsr-other")).find((e) => e.textContent.indexOf(sr) >= 0) || others; }
  }
  if (el && el.scrollIntoView) { el.scrollIntoView({ behavior: "smooth", block: "center" }); el.classList.add("blsr-flash"); setTimeout(() => el.classList.remove("blsr-flash"), 2000); }
}

/* 모선 안에서 CUCC끼리 이어서 보여줘요. CUCC가 바뀌는 곳마다 얇은 제목줄 + 그 CUCC의 BL 복사 버튼 */
function blsrRowsByCucc(list) {
  const key = (r) => r.cucc || "~CUCC 없음";
  const sorted = list.slice().sort((a, b) => key(a).localeCompare(key(b)) || (a.dueWall == null ? 1e18 : a.dueWall) - (b.dueWall == null ? 1e18 : b.dueWall));
  let out = "", cur = null;
  const counts = {};
  sorted.forEach((r) => { counts[key(r)] = (counts[key(r)] || 0) + 1; });
  sorted.forEach((r) => {
    const k = key(r);
    if (k !== cur) {
      cur = k;
      const bls = [];
      sorted.filter((x) => key(x) === k).forEach((x) => x.bls.forEach((b) => { if (!bls.includes(b.bl)) bls.push(b.bl); }));
      out += '<div class="blsr-cucc-head"><span class="blsr-cucc">' + blsrEsc(r.cucc || "CUCC 없음") + "</span> · " + counts[k] + "건"
        + (bls.length ? ' <button type="button" class="blsr-mini" data-blsr="copyGroup" data-bls="' + blsrEsc(bls.join(",")) + '">BL ' + bls.length + "건 복사</button>" : "") + "</div>";
    }
    out += blsrRow(r);
  });
  return out;
}

function blsrRowHtml(r) {
  const done = !!blsrDone[r.sr];
  const isNew = blsrNewSet.has(r.sr);
  const nowWall = blsrNowWall();
  const over = r.dueWall != null && r.dueWall < nowWall && !done;
  const badges = [];
  if (isNew) badges.push('<span class="blsr-badge is-new-badge">🆕 NEW</span>');
  if (r.bodyIssueOnly) badges.push('<span class="blsr-badge blsr-type from-body" title="제목에는 발행 키워드가 없고 메일 본문에서 찾았어요">📄 본문에서 발행 요청</span>');
  r.titleTypes.forEach((t) => badges.push('<span class="blsr-badge blsr-type">' + blsrEsc(t) + "</span>"));
  const bodyOnlyTypes = r.bodyTypes.filter((t) => !r.titleTypes.includes(t));
  bodyOnlyTypes.forEach((t) => badges.push('<span class="blsr-badge blsr-type from-body" title="메일 본문에서 찾은 타입">📄 ' + blsrEsc(t) + "</span>"));
  r.deferTypes.forEach((t) => badges.push(t === "SWB"
    ? '<span class="blsr-badge blsr-hold">🚫 SWB 추후 요청 · 홀딩 불가 안내 필요</span>'
    : '<span class="blsr-badge blsr-defer">⏸ ' + blsrEsc(t) + " 추후 요청 · 지금 발행 아님</span>"));
  if (r.titleTypes.length && r.bodyTypes.length && !r.bodyTypes.some((t) => r.titleTypes.includes(t))) {
    badges.push('<span class="blsr-badge blsr-typewarn">⚠️ 제목과 본문 타입이 달라요 — 메일 확인</span>');
  }
  badges.push('<span class="blsr-badge st-' + r.srStatus + '">' + BLSR_STATUS_LABEL[r.srStatus] + "</span>");
  if (r.paidHint) badges.push('<span class="blsr-badge hint-paid">💬 제목에 입금/이체증</span>');
  if (r.eblHint) badges.push('<span class="blsr-badge hint-ebl">eBL 요청?</span>');
  const blsBlock = blsrBlsBlock(r);
  const related = r.related && r.related.length
    ? '<div class="blsr-related">🔗 같은 BL의 다른 SR: ' + r.related.map(blsrEsc).join(", ") + "</div>" : "";
  return '<div class="blsr-row' + (done ? " is-done" : "") + (isNew ? " is-new" : "") + '" id="blsr-row-' + blsrEsc(r.sr) + '">'
    + '<input type="checkbox" class="blsr-check" data-blsr="done" data-sr="' + blsrEsc(r.sr) + '"' + (done ? " checked" : "") + ' title="처리 완료 체크">'
    + '<div class="blsr-main">'
    + '<div class="blsr-line1"><b class="blsr-sr">' + blsrEsc(r.sr) + "</b>"
    + '<span class="blsr-owner">' + blsrEsc(r.owner || "-") + "</span>"
    + '<span class="blsr-due' + (over ? " over" : "") + '">기한 ' + blsrFmtWall(r.dueWall) + (over ? " ⚠️ 지남" : "") + "</span>"
    + (r.vvl ? '<span class="blsr-vvl">🚢 ' + blsrEsc(r.vvl) + "</span>" + (blsrSort === "due" ? blsrDepartBadge(r.vvl) : "") : "")
    + '<span class="blsr-cucc">' + blsrEsc(r.cucc || "CUCC 없음") + "</span>" + badges.join("") + "</div>"
    + '<div class="blsr-title">' + blsrEsc(r.title) + "</div>"
    + blsBlock
    + related + "</div></div>";
}

/* ---------------- 한눈에 보기 (기본) ----------------
   "지금 뭘 하면 되는지"만 보여줘요.
   ✅ 발행 가능: 모선별로 묶고 BL 번호를 바로 보여줘요 → 모선 단위로 복사해서 업무 프로그램에서 한 번에 처리
   ⏳ 입금 확인: 어떤 BL이 아직인지만
   ⚠️ 메일 확인: BL 번호 없음 · SWB 홀딩 불가 안내 · 제목/본문 타입 다름 */
async function blsrLoadReplied() {
  let local = {};
  try { local = JSON.parse(localStorage.getItem("blsr_replied_local_v1") || "{}"); } catch (e) { local = {}; }
  const out = Object.assign({}, local);
  try {
    await window.fbReady;
    const snap = await window.fbDb.collection(BLSR_REPLIED_COL).get();
    snap.forEach((d) => { out[d.id] = d.data(); });
  } catch (err) { console.warn("회신 기록 불러오기 실패:", err); }
  blsrReplied = out;
}
async function blsrMarkReplied(sr, rec) {
  blsrReplied[sr] = rec;
  try {
    await window.fbReady;
    await window.fbDb.collection(BLSR_REPLIED_COL).doc(sr).set(rec);
  } catch (err) {
    // 서버에 못 남기면 이 PC에라도 남겨요
    console.warn("회신 기록 저장 실패(이 PC에만 저장):", err);
    try { const l = JSON.parse(localStorage.getItem("blsr_replied_local_v1") || "{}"); l[sr] = rec; localStorage.setItem("blsr_replied_local_v1", JSON.stringify(l)); } catch (e) {}
  }
}
function blsrReplyHtml(kind, sigName) {
  const t = (window.BLSR_REPLY_TEMPLATES || {})[kind];
  const sig = (window.BLSR_SIGNATURES || {})[sigName] || "";
  return (t ? t.html : "") + sig + '<div style="clear:both;"></div>';
}
function blsrReplyDefaultSig(srs) {
  const sigs = Object.keys(window.BLSR_SIGNATURES || {});
  const owners = Array.from(new Set(srs.map((sr) => (blsrItems.find((i) => i.sr === sr) || {}).owner).filter(Boolean)));
  if (owners.length === 1 && sigs.includes(owners[0])) return owners[0];
  let saved = ""; try { saved = localStorage.getItem(BLSR_SIG_KEY) || ""; } catch (e) {}
  return sigs.includes(saved) ? saved : (sigs[0] || "");
}
function blsrReplyPanel(issue) {
  if (!blsrReply) return "";
  const R = blsrReply;
  const srs = Array.from(new Set(Array.from(blsrSel).concat(Object.keys(R.status))));
  const rows = srs.map((sr) => issue.find((r) => r.sr === sr) || { sr, owner: "", title: "", bls: [] });
  const sigs = Object.keys(window.BLSR_SIGNATURES || {});
  const tpls = window.BLSR_REPLY_TEMPLATES || {};
  const pending = rows.filter((r) => !(R.status[r.sr] && R.status[r.sr].st === "ok"));
  let h = '<div class="bls-reply"><div class="bls-reply-h"><b>✉️ 회신 보내기</b><span class="bls-sub">보낸 사람: ZIM Korea Customer Service · 받는 사람: 각 SR의 원래 메일 보낸 사람 (FHR 잡힘)</span></div>';
  h += '<div class="bls-reply-opts"><span>종류</span>' + Object.keys(tpls).map((k) => '<button type="button" class="blsr-chip' + (R.kind === k ? " on" : "") + '" data-blsr="replyKind" data-v="' + k + '"' + (R.sending ? " disabled" : "") + ">" + blsrEsc(tpls[k].label) + "</button>").join("")
    + '<span style="margin-left:12px;">서명</span><select data-blsr="replySig"' + (R.sending ? " disabled" : "") + ">" + sigs.map((n) => '<option value="' + blsrEsc(n) + '"' + (n === R.sig ? " selected" : "") + ">" + blsrEsc(n) + "</option>").join("") + "</select></div>";
  h += '<div class="bls-reply-list">' + rows.map((r) => {
    const st = R.status[r.sr];
    const done = blsrReplied[r.sr];
    const stTxt = st ? (st.st === "sending" ? "⏳ 보내는 중" : st.st === "ok" ? "✅ 보냄" : "❌ " + blsrEsc(st.msg || "실패")) : (done ? '<span style="color:#b45309;">⚠️ 이미 ' + blsrEsc(done.kind) + " 회신 보냄 (" + blsrEsc(new Date(done.at).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })) + ")</span>" : "");
    return '<div class="bls-reply-row"><b>' + blsrEsc(r.sr.replace(/^SR-/, "")) + "</b><span>" + blsrEsc((r.owner || "-").split(" ")[0]) + '</span><span class="bls-sub">' + blsrEsc((r.bls || []).map((x) => x.bl).join(", ") || r.title || "") + '</span><span class="bls-reply-st">' + stTxt + "</span></div>";
  }).join("") + "</div>";
  h += '<details class="bls-reply-prev"><summary>본문 미리보기</summary><div class="bls-reply-body">' + blsrReplyHtml(R.kind, R.sig) + '<div class="bls-sub" style="margin-top:6px;">── 이 아래에 원래 메일(Original Message)이 자동으로 붙어요 ──</div></div></details>';
  h += '<div class="bls-reply-btns">'
    + (pending.length ? '<button type="button" class="bls-donebtn" data-blsr="replySend"' + (R.sending ? " disabled" : "") + ">" + (R.sending ? "보내는 중…" : "✉️ " + pending.length + "건 보내기") + "</button>" : "")
    + '<button type="button" class="bls-link" data-blsr="replyClose"' + (R.sending ? " disabled" : "") + ">닫기</button></div></div>";
  return h;
}
async function blsrReplySend() {
  const R = blsrReply;
  if (!R || R.sending) return;
  const c = await blsrFlowCredsGet();
  if (!c || !c.replyUrl) { blsrSay("회신 흐름 주소(Firestore secrets/srFlow의 replyUrl)가 없어요.", "bad"); return; }
  const list = Array.from(blsrSel).filter((sr) => !(R.status[sr] && R.status[sr].st === "ok"));
  if (!list.length) return;
  try { localStorage.setItem(BLSR_SIG_KEY, R.sig); } catch (e) {}
  const html = blsrReplyHtml(R.kind, R.sig);
  const label = ((window.BLSR_REPLY_TEMPLATES || {})[R.kind] || {}).label || R.kind;
  R.sending = true;
  let okN = 0;
  for (const sr of list) {
    R.status[sr] = { st: "sending" }; renderBlSrBody();
    try {
      const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 120000);
      const res = await fetch(c.replyUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ secret: c.secret, sr, html }), signal: ctl.signal });
      clearTimeout(tm);
      let j = null; try { j = await res.json(); } catch (e) {}
      if (res.ok && j && j.ok) {
        R.status[sr] = { st: "ok" }; okN++;
        await blsrMarkReplied(sr, { kind: label, by: R.sig, at: Date.now(), emailId: (j && j.emailId) || "", html });
        blsrSel.delete(sr);
      } else {
        R.status[sr] = { st: "err", msg: (j && j.error) ? "흐름 오류: " + j.error : "흐름 실패 (" + res.status + ")" };
      }
    } catch (err) {
      R.status[sr] = { st: "err", msg: err && err.name === "AbortError" ? "응답 없음 (Power Automate 실행 기록 확인)" : "연결 실패" };
    }
  }
  R.sending = false;
  renderBlSrBody();
  blsrSay(okN === list.length ? "✅ " + okN + "건 회신 보냈어요. 📮 Resolve 필요에서 확인하세요" : "⚠️ " + okN + "/" + list.length + "건만 보냈어요. ❌ 표시를 확인해 주세요", okN === list.length ? "ok" : "bad");
}

/* 📨 일반 문의 (발행 요청이 아닌 SR): 발행에 빠져서 밀리지 않게 카드로 늘 보여줘요 */
function blsrDueLeft(due) {
  if (due == null) return { txt: "기한 없음", lv: 0, ms: 1e18 };
  const ms = due - blsrNowWall(), m = Math.round(Math.abs(ms) / 60000);
  const span = m < 60 ? m + "분" : m < 1440 ? Math.floor(m / 60) + "시간" + (m % 60 >= 10 && m < 600 ? " " + (m % 60) + "분" : "") : Math.floor(m / 1440) + "일";
  if (ms < 0) return { txt: span + " 지남", lv: 3, ms };
  // 일반 문의는 2시간 안에 처리 → 1시간 남으면 노랑, 30분 남으면 빨강
  return { txt: span + " 남음", lv: ms <= 30 * 60000 ? 2 : ms <= 60 * 60000 ? 1 : 0, ms };
}
/* 일반 문의 기한: ZRM 기한(Due)이 있으면 그걸, 없으면 받은 시각 + 2시간 */
function blsrGDue(r) { return r.dueWall != null ? r.dueWall : (r.createdWall != null ? r.createdWall + 2 * 3600000 : null); }
function blsrSearchHtml(issue, others) {
  const q = blsrQuery.trim().toUpperCase().replace(/\s+/g, "");
  const digits = /^\d{3,}$/.test(q);
  const hit = (r) => {
    const bls = (r.bls || []).map((x) => x.bl).concat([r.cons || ""]);
    if (bls.some((b) => b && (digits ? b.replace(/\D/g, "").includes(q) : b.includes(q)))) return true;
    const hay = [r.sr, r.title, r.account, r.cucc, r.vvl, r.owner].join(" ").toUpperCase().replace(/\s+/g, "");
    return hay.includes(q);
  };
  const tabName = { ready: "✅ 발행 가능", wait: "⏳ 입금 확인", mail: "⚠️ 메일 확인", resolve: "📮 Resolve 필요" };
  const iss = issue.filter(hit), oth = others.filter(hit);
  let h = '<div class="bls-sres">🔍 <b>' + blsrEsc(blsrQuery.trim()) + "</b> 검색 결과 " + (iss.length + oth.length) + "건</div>";
  if (!iss.length && !oth.length) return h + '<div class="bls-empty">지금 열려 있는 우리 팀 SR에는 없어요.<br><span class="bls-sub">이미 Resolve됐거나, 다른 팀 담당이거나, 메일에만 있고 SR에 아직 안 붙었을 수 있어요.</span></div>';
  if (iss.length) {
    h += '<div class="bls-vsl">' + iss.map((r) => {
      const k = blsrSimpleBucket(r);
      return '<div class="bls-stag">' + tabName[k] + (blsrDone[r.sr] ? " · 완료 체크함" : "") + "</div>" + blsrSimpleRow(r, k);
    }).join("") + "</div>";
  }
  if (oth.length) h += '<div class="bls-sres" style="margin-top:8px;">📨 일반 문의 SR</div>' + blsrGeneralList(oth);
  return h;
}
function blsrVslTag(vvl) {
  if (!vvl) return "";
  const c = blsrVslColor(vvl);
  return '<span class="bls-vtag" style="color:' + c[0] + ";background:" + c[1] + ';">' + blsrEsc(vvl) + "</span>" + blsrDepartBadge(vvl);
}
function blsrZrmLink(r) {
  return r.iid ? '<a class="bls-zrm" href="' + BLSR_ZRM_URL + encodeURIComponent(r.iid) + '" target="zimZrmSr" title="ZRM에서 이 SR 열기 (항상 같은 ZRM 탭 하나에서 열려요)">ZRM↗</a>' : "";
}
function blsrGeneralCard(others) {
  const sorted = others.slice().sort((a, c) => (blsrGDue(a) == null ? 1e18 : blsrGDue(a)) - (blsrGDue(c) == null ? 1e18 : blsrGDue(c)));
  const overN = sorted.filter((r) => blsrDueLeft(blsrGDue(r)).lv === 3).length;
  const top = sorted[0] ? blsrDueLeft(blsrGDue(sorted[0])) : null;
  const lv = overN ? 3 : top ? top.lv : 0;
  const sub = !sorted.length ? "없어요 👍" : overN ? "⏰ 기한 지남 " + overN + "건" : "가장 급한 건 " + top.txt;
  return '<button type="button" class="bls-card k-general lv' + lv + (blsrTab === "general" ? " on" : "") + '" data-blsr="tab" data-v="general">'
    + '<span class="bls-num">' + others.length + '</span><span class="bls-lab">📨 일반 문의 SR</span><span class="bls-due-sub">' + sub + "</span></button>";
}
function blsrGeneralList(others) {
  if (!others.length) return '<div class="bls-empty">일반 문의 SR이 없어요 👍</div>';
  const rows = others.slice().sort((a, c) => (blsrGDue(a) == null ? 1e18 : blsrGDue(a)) - (blsrGDue(c) == null ? 1e18 : blsrGDue(c)));
  return '<div class="bls-vsl">' + rows.map((r) => {
    const d = blsrDueLeft(blsrGDue(r));
    return '<div class="bls-row bls-grow">'
      + '<span class="bls-dueleft lv' + d.lv + '">' + blsrEsc(d.txt) + "</span>"
      + '<span class="bls-sr">' + blsrEsc(r.sr.replace(/^SR-/, "")) + (blsrNewSet.has(r.sr) ? " <em>NEW</em>" : "") + " " + blsrZrmLink(r) + "</span>"
      + '<span class="bls-own">' + blsrEsc((r.owner || "-").split(" ")[0]) + "</span>"
      + '<span class="bls-gtitle" title="' + blsrEsc(r.title) + '">' + blsrVslTag(r.vvl) + " " + blsrEsc(r.title || "(제목 없음)") + "</span>"
      + '<span class="bls-due">' + blsrEsc(blsrFmtWall(blsrGDue(r))) + "</span>"
      + '<button type="button" class="bls-mailbtn' + (blsrMailView[r.sr] ? " on" : "") + '" data-blsr="mail" data-sr="' + blsrEsc(r.sr) + '">📧 메일</button>'
      + "</div>" + blsrMailPanel(r);
  }).join("") + "</div>";
}

function blsrMailReason(r) {
  if (r.holdNeeded) return "SWB 추후 요청 → 홀딩 불가 안내";
  if (r.titleTypes.length && r.bodyTypes.length && !r.bodyTypes.some((t) => r.titleTypes.includes(t))) return "제목과 본문 타입이 달라요";
  if (r.odd && r.odd.length) return "BL 같은데 형식이 다른 번호: " + r.odd.slice(0, 3).join(", ") + (r.odd.length > 3 ? " 외" : "");
  if (r.srStatus === "nobl") return "BL 번호를 못 찾았어요";
  return "";
}
function blsrSimpleBucket(r) {
  if (blsrReplied[r.sr]) return "resolve";
  if (blsrMailReason(r)) return "mail";
  return r.srStatus === "ready" ? "ready" : "wait";
}
/* 모선마다 색을 정해요. 같은 모선은 언제 봐도 같은 색 (이름으로 정해서 새로고침해도 안 바뀌어요) */
const BLSR_VSL_COLORS = [
  ["#2563eb", "#eff6ff"], ["#16a34a", "#f0fdf4"], ["#d97706", "#fffbeb"], ["#9333ea", "#faf5ff"],
  ["#db2777", "#fdf2f8"], ["#0891b2", "#ecfeff"], ["#65a30d", "#f7fee7"], ["#0369a1", "#f0f9ff"],
  ["#4f46e5", "#eef2ff"], ["#0d9488", "#f0fdfa"],
];
function blsrVslColor(name) {
  let h = 0;
  String(name || "").split("").forEach((c) => { h = (h * 31 + c.charCodeAt(0)) >>> 0; });
  return BLSR_VSL_COLORS[h % BLSR_VSL_COLORS.length];
}
function blsrSimpleHtml(issue, others, payCache) {
  /* 완료 체크한 SR도 숨기지 않고 회색으로 맨 아래에 남겨요 (잘못 눌러도 바로 되돌릴 수 있게). 숫자 카드에는 안 세요 */
  const b = { ready: [], wait: [], mail: [], resolve: [] }, bAll = { ready: [], wait: [], mail: [], resolve: [] };
  issue.forEach((r) => { const k = blsrSimpleBucket(r); bAll[k].push(r); if (!blsrDone[r.sr]) b[k].push(r); });
  if (!b[blsrTab] && blsrTab !== "general") blsrTab = "ready";

  const when = blsrUpdatedAt ? new Date(blsrUpdatedAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" }) : "";
  const owners = Array.from(new Set(blsrItems.map((r) => r.owner).filter(Boolean))).sort();
  let h = '<div class="bls-search"><input type="search" id="blsrQ" data-blsr="q" placeholder="🔍 BL 번호(뒷자리만도 돼요) · SR 번호 · 고객 · 모선 검색" value="' + blsrEsc(blsrQuery) + '" autocomplete="off">'
    + (blsrQuery ? '<button type="button" class="bls-link" data-blsr="qClear">지우기</button>' : "") + "</div>";
  h += '<div class="bls-top"><span class="bls-when">' + (blsrSource === "excel" ? "엑셀 " : "갱신 ") + blsrEsc(when) + "</span>"
    + '<select class="bls-owner" data-blsr="owner" title="담당자"><option value="">담당 전체</option>'
    + owners.map((o) => '<option value="' + blsrEsc(o) + '"' + (o === blsrOwnerFilter ? " selected" : "") + ">" + blsrEsc(o.split(" ")[0]) + "</option>").join("")
    + "</select>"
    + '<button type="button" class="bls-link" data-blsr="refreshFlow">🔄 갱신</button>'
    + '<button type="button" class="bls-link" data-blsr="refreshPay">💰 입금현황</button></div>';

  if (!payCache) h += '<div class="blsr-warn">입금현황이 아직 없어요. <button type="button" class="bls-link" data-blsr="refreshPay">💰 입금현황 불러오기</button></div>';
  if (blsrNewSet.size) h += '<div class="bls-newbar">🆕 새 SR ' + blsrNewSet.size + '건이 들어왔어요 (목록에 NEW 표시) <button type="button" class="bls-link" data-blsr="ackNew">확인</button></div>';

  if (blsrQuery.trim()) return h + blsrSearchHtml(issue, others);
  const card = (k, icon, label) => '<button type="button" class="bls-card k-' + k + (blsrTab === k ? " on" : "") + '" data-blsr="tab" data-v="' + k + '">'
    + '<span class="bls-num">' + b[k].length + '</span><span class="bls-lab">' + icon + " " + label + "</span></button>";
  h += '<div class="bls-cards">' + card("ready", "✅", "지금 발행 가능") + card("wait", "⏳", "입금 확인 필요") + card("mail", "⚠️", "메일 확인 필요") + card("resolve", "📮", "회신 완료 · Resolve 필요") + blsrGeneralCard(others) + "</div>";
  // 없어진 SR(다른 데서 종료됨)은 선택에서 빼요
  Array.from(blsrSel).forEach((sr) => { if (!issue.some((r) => r.sr === sr && !blsrDone[r.sr])) blsrSel.delete(sr); });
  h += '<div class="bls-actbar' + (blsrSel.size ? " on" : "") + '">'
    + (blsrSel.size
      ? "<b>" + blsrSel.size + '건 선택</b><button type="button" class="bls-replybtn" data-blsr="replyOpen">✉️ 회신 보내기</button><button type="button" class="bls-donebtn" data-blsr="doneSel">✅ 완료 처리</button><button type="button" class="bls-link" data-blsr="clearSel">선택 해제</button>'
      : '<span>처리한 SR을 체크한 뒤 <b>✉️ 회신 보내기</b>나 <b>완료 처리</b>를 누르세요. 모선 이름 옆 체크로 그 모선을 한 번에 고를 수 있어요.</span>')
    + "</div>" + blsrReplyPanel(issue);

  const doneLast = (a, c) => (blsrDone[a.sr] ? 1 : 0) - (blsrDone[c.sr] ? 1 : 0);
  if (blsrTab === "general") return h + blsrGeneralList(others);
  const list = bAll[blsrTab];
  if (!list.length) {
    h += '<div class="bls-empty">' + (blsrTab === "ready" ? "지금 발행할 건이 없어요 👍" : blsrTab === "resolve" ? "Resolve할 건이 없어요 👍" : "없어요 👍") + "</div>";
  } else if (blsrTab === "ready") {
    // 모선별 묶음. 출항이 빠른/기한이 급한 모선부터
    const g = {};
    list.forEach((r) => { const k = r.vvl || "(모선 없음)"; (g[k] = g[k] || []).push(r); });
    const minDue = (l) => Math.min.apply(null, l.map((r) => (r.dueWall == null ? 1e18 : r.dueWall)));
    const allDone = (k) => g[k].every((r) => blsrDone[r.sr]) ? 1 : 0;
    Object.keys(g).sort((a, c) => allDone(a) - allDone(c) || minDue(g[a]) - minDue(g[c])).forEach((k) => {
      const rows = g[k].slice().sort((a, c) => doneLast(a, c) || (a.cucc || "").localeCompare(c.cucc || ""));
      const bls = [];
      rows.filter((r) => !blsrDone[r.sr]).forEach((r) => r.bls.forEach((x) => { if (!bls.includes(x.bl)) bls.push(x.bl); }));
      const dep = rows[0].vvl ? blsrDepartBadge(rows[0].vvl) : "";
      const col = blsrVslColor(k);
      const liveSrs = rows.filter((r) => !blsrDone[r.sr]).map((r) => r.sr);
      const allSel = liveSrs.length && liveSrs.every((sr) => blsrSel.has(sr));
      h += '<div class="bls-vsl" style="border-color:' + col[0] + '55;border-left:5px solid ' + col[0] + ';"><div class="bls-vhead" style="background:' + col[1] + ';">'
        + (liveSrs.length ? '<input type="checkbox" class="blsr-check" data-blsr="selGroup" data-srs="' + blsrEsc(liveSrs.join(",")) + '"' + (allSel ? " checked" : "") + ' title="이 모선 SR 모두 고르기">' : "")
        + '<b style="color:' + col[0] + ';">🚢 ' + blsrEsc(k) + "</b>" + dep
        + '<span class="bls-vcnt">BL ' + bls.length + "건 · SR " + rows.filter((r) => !blsrDone[r.sr]).length + "건" + (rows.some((r) => blsrDone[r.sr]) ? " (완료 " + rows.filter((r) => blsrDone[r.sr]).length + "건)" : "") + "</span>"
        + (bls.length ? '<button type="button" class="bls-copy" data-blsr="copyGroup" data-bls="' + blsrEsc(bls.join(",")) + '">📋 BL ' + bls.length + "건 복사</button>" : "") + "</div>"
        + rows.map((r) => blsrSimpleRow(r, "ready")).join("") + "</div>";
    });
  } else {
    h += '<div class="bls-vsl">' + list.slice().sort((a, c) => doneLast(a, c) || (a.dueWall == null ? 1e18 : a.dueWall) - (c.dueWall == null ? 1e18 : c.dueWall)).map((r) => blsrSimpleRow(r, blsrTab)).join("") + "</div>";
  }
  if (issue.some((r) => blsrDone[r.sr])) h += '<div class="bls-foot">완료 처리한 건은 회색으로 남고 ↩를 누르면 되돌아가요. 완료 표시는 이 PC에만 보여요.</div>';
  return h;
}
/* 📧 메일 보기: 그 SR의 마지막 메일을 그 자리에서 열어요. 잡은 BL은 초록, 형식이 다른 번호는 노랑으로 칠해요.
   본문은 화면에만 띄우고 저장하지 않아요 (새로고침하면 사라져요) */
let blsrMailView = {};
let blsrSel = new Set();
/* ✉️ 회신 보내기: Power Automate "SR 회신 보내기" 흐름(secrets/srFlow.replyUrl)을 SR 1건씩 불러요.
   보낸 기록은 Firestore blsrReplied/{SR번호}에 남겨서 팀 전체 보드에 "📮 Resolve 필요"로 보여요. */
const BLSR_REPLIED_COL = "blsrReplied";
const BLSR_SIG_KEY = "blsr_reply_sig_v1";
let blsrReplied = {};          // SR번호 → { kind, by, at }
let blsrReply = null;
let blsrSentView = {};
let blsrQuery = "";            // 🔍 BL·SR·고객·모선 검색어
const BLSR_ZRM_URL = "https://zim-crm.crm4.dynamics.com/main.aspx?pagetype=entityrecord&etn=incident&id=";         // Resolve 필요 탭에서 "보낸 내용" 펼친 SR          // 열려 있으면 { kind, sig, status: {sr: {st, msg}}, sending }   // 한눈에 보기에서 체크한 SR (고르기만, 완료는 위의 "완료 처리" 버튼으로)   // sr → { loading, text, err }
async function blsrOpenMail(sr) {
  if (blsrMailView[sr]) { delete blsrMailView[sr]; renderBlSrBody(); return; }
  const it = blsrItems.find((i) => i.sr === sr);
  if (!it || !it.mailId) { blsrMailView[sr] = { err: "이 SR에 연결된 메일이 없어요." }; renderBlSrBody(); return; }
  blsrMailView[sr] = { loading: true }; renderBlSrBody();
  try {
    const rows = await blsrCallFlow({ mode: "mail", ids: [it.mailId] });
    const r = rows.find((x) => x && String(x.activityid || "").toLowerCase() === it.mailId) || rows[0];
    if (!blsrMailView[sr]) return;
    blsrMailView[sr] = r ? { text: blsrHtmlToText(r.description).replace(/\n{3,}/g, "\n\n").trim() } : { err: "메일을 못 가져왔어요." };
  } catch (err) {
    if (blsrMailView[sr]) blsrMailView[sr] = { err: "메일을 못 가져왔어요: " + (err.message || err) };
  }
  renderBlSrBody();
}
function blsrMailPanel(r) {
  const v = blsrMailView[r.sr];
  if (!v) return "";
  if (v.loading) return '<div class="bls-mail">메일 불러오는 중…</div>';
  if (v.err) return '<div class="bls-mail">' + blsrEsc(v.err) + "</div>";
  let text = v.text.length > 6000 ? v.text.slice(0, 6000) + "\n…(이하 생략)" : v.text;
  const qm = text.toUpperCase().match(BLSR_QUOTE_RE);
  let html = blsrEsc(text);
  if (qm && qm.index > 0) {
    const head = blsrEsc(text.slice(0, qm.index)), tail = blsrEsc(text.slice(qm.index));
    html = head + '<div class="bls-mail-quote">── 여기부터 이전 메일 인용 ──' + tail + "</div>";
  }
  // 잡은 BL (띄어 쓴 것 포함) → 초록 / 형식이 다른 번호 → 노랑
  html = html.replace(/(ZIMU|GOSU)[\s\-_.]*SEL[\s\-_.]*\d{4}[\s\-]?\d{4}(?!\d)/gi, (m) => '<mark class="ok">' + m + "</mark>");
  (r.odd || []).forEach((o) => {
    const core = o.match(/\d{7,12}/); if (!core) return;
    html = html.replace(new RegExp("(?<![0-9>])" + core[0] + "(?![0-9])", "g"), (m) => '<mark class="odd">' + m + "</mark>");
  });
  const n = r.bls.length;
  return '<div class="bls-mail"><div class="bls-mail-sum">보드가 잡은 BL <b>' + n + "건</b>은 초록색" + (r.odd && r.odd.length ? ', <b style="color:#92400e;">형식이 다른 번호</b>는 노란색' : "") + "이에요. 색칠 안 된 BL 번호가 없으면 확인 끝이에요."
    + ' <button type="button" class="bls-link" data-blsr="mail" data-sr="' + blsrEsc(r.sr) + '">닫기</button></div><pre>' + html + "</pre></div>";
}
function blsrSentPanel(r) {
  if (!blsrSentView[r.sr]) return "";
  const rp = blsrReplied[r.sr] || {};
  const body = rp.html
    ? rp.html + '<div class="bls-sub" style="clear:both;margin-top:6px;">── 이 아래에 고객 원래 메일(Original Message)이 붙어서 나갔어요 ──</div>'
    : '<div class="bls-sub">보낸 내용이 저장돼 있지 않아요 (이 기능 전에 보낸 건이에요). ZRM 타임라인에서 확인해 주세요.</div>';
  return '<div class="bls-mail"><div class="bls-mail-sum">📤 <b>' + blsrEsc(rp.kind || "회신") + "</b> · " + blsrEsc(rp.by || "") + " · "
    + blsrEsc(rp.at ? new Date(rp.at).toLocaleString("ko-KR") : "")
    + ' <button type="button" class="bls-link" data-blsr="sentView" data-sr="' + blsrEsc(r.sr) + '">접기</button></div><div class="bls-reply-body">' + body + "</div></div>";
}
function blsrSimpleRow(r, tab) {
  const isNew = blsrNewSet.has(r.sr);
  const over = r.dueWall != null && r.dueWall < blsrNowWall();
  const types = Array.from(new Set(r.titleTypes.concat(r.bodyTypes)));
  // 모선별로 묶이지 않는 화면(입금 확인·메일 확인·Resolve·검색)에서는 줄마다 모선과 출항일을 같이 보여줘요
  const vtag = (tab !== "ready" || blsrQuery.trim()) ? blsrVslTag(r.vvl) : "";
  let what;
  if (tab === "ready") {
    what = r.bls.map((x) => '<button type="button" class="bls-bl" data-blsr="copyBl" data-bl="' + blsrEsc(x.bl) + '" title="클릭하면 복사">' + blsrEsc(x.bl) + (x.st.code === "credit" ? ' <i>신용</i>' : "") + "</button>").join("");
  } else if (tab === "wait") {
    const notYet = r.bls.filter((x) => x.st.code !== "paid" && x.st.code !== "credit");
    const ok = r.bls.length - notYet.length;
    what = vtag + notYet.map((x) => '<button type="button" class="bls-bl wait" data-blsr="copyBl" data-bl="' + blsrEsc(x.bl) + '" title="' + blsrEsc(x.st.text) + '">' + blsrEsc(x.bl) + "</button>").join("")
      + (ok ? '<span class="bls-sub">나머지 ' + ok + "건은 발행 가능</span>" : "")
      + (r.paidHint ? '<span class="bls-sub">💬 제목에 이체증/입금</span>' : "");
  } else if (tab === "resolve") {
    const rp = blsrReplied[r.sr] || {};
    what = vtag + '<span class="bls-resolved">📮 ' + blsrEsc(rp.kind || "회신") + " 보냄 · " + blsrEsc(rp.at ? new Date(rp.at).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "") + (rp.by ? " · " + blsrEsc(String(rp.by).split(" ")[0]) : "") + '</span><span class="bls-sub">ZRM에서 카테고리2 CARGO RELEASE 지정 후 Resolve</span>';
  } else {
    what = vtag + '<span class="bls-reason">' + blsrEsc(blsrMailReason(r)) + "</span>";
  }
  const done = !!blsrDone[r.sr];
  return '<div class="bls-row' + (isNew ? " is-new" : "") + (done ? " is-done" : "") + (blsrSel.has(r.sr) ? " is-sel" : "") + '" id="blsr-row-' + blsrEsc(r.sr) + '">'
    + (done
      ? '<button type="button" class="bls-undo" data-blsr="undoDone" data-sr="' + blsrEsc(r.sr) + '" title="완료 취소">↩</button>'
      : '<input type="checkbox" class="blsr-check" data-blsr="sel" data-sr="' + blsrEsc(r.sr) + '"' + (blsrSel.has(r.sr) ? " checked" : "") + ' title="고르기">')
    + '<span class="bls-sr">' + blsrEsc(r.sr.replace(/^SR-/, "")) + (isNew ? ' <em>NEW</em>' : "") + (r.bodyIssueOnly ? ' <small title="제목엔 없고 메일 본문에서 발행 요청을 찾았어요">📄</small>' : "") + " " + blsrZrmLink(r) + "</span>"
    + '<span class="bls-own">' + blsrEsc((r.owner || "-").split(" ")[0]) + "</span>"
    + (types.length ? '<span class="bls-type">' + blsrEsc(types.join("/")) + "</span>" : '<span class="bls-type"></span>')
    + '<span class="bls-what">' + what + "</span>"
    + '<span class="bls-due' + (over ? " over" : "") + '" title="' + blsrEsc(r.title) + '">' + (over ? "기한 지남" : blsrFmtWall(r.dueWall)) + "</span>"
    + (tab === "resolve"
      ? '<button type="button" class="bls-mailbtn' + (blsrSentView[r.sr] ? " on" : "") + '" data-blsr="sentView" data-sr="' + blsrEsc(r.sr) + '" title="내가 보낸 회신 내용 보기">📤 보낸 내용</button>'
      : '<button type="button" class="bls-mailbtn' + (blsrMailView[r.sr] ? " on" : "") + '" data-blsr="mail" data-sr="' + blsrEsc(r.sr) + '" title="메일 본문을 여기서 바로 보고 BL을 확인해요">📧 메일</button>')
    + "</div>" + (tab === "resolve" ? blsrSentPanel(r) : blsrMailPanel(r));
}

function renderBlSrBody() {
  const body = document.getElementById("blsrBody");
  if (!body) return;
  if (!blsrItems.length) {
    blsrUpdateHeadInfo(0, 0, 0);
    body.innerHTML = '<div class="hint" style="margin-top:10px;">아직 불러온 SR이 없어요. "🔄 지금 갱신"을 눌러보거나, ZRM "CS TEAM ASSIGNED SR" 뷰를 Excel로 내보낸 파일을 올려주세요.</div>';
    return;
  }
  const payCache = (typeof paymentDataCache !== "undefined") ? paymentDataCache : null;
  const all = blsrBuild(blsrItems, payCache);
  const owners = Array.from(new Set(blsrItems.map((r) => r.owner).filter(Boolean))).sort();
  const ownerOk = (r) => !blsrOwnerFilter || r.owner === blsrOwnerFilter;

  const issue = all.issue.filter(ownerOk);
  const others = all.others.filter(ownerOk);
  const cnt = { ready: 0, check: 0, nobl: 0, nodata: 0, hold: 0 };
  issue.forEach((r) => { if (!blsrDone[r.sr]) { cnt[r.srStatus]++; if (r.holdNeeded) cnt.hold++; } });
  const doneN = issue.filter((r) => blsrDone[r.sr]).length;
  const newIssueN = issue.filter((r) => blsrNewSet.has(r.sr)).length;

  blsrUpdateHeadInfo(issue.length - doneN, cnt.ready, blsrNewSet.size, cnt.hold);
  const box = document.querySelector("#blSrBoardWrap .blsr-box");
  if (box) box.classList.toggle("is-simple", blsrView === "simple");
  if (blsrView === "simple") { body.innerHTML = blsrSimpleHtml(issue, others, payCache); return; }

  let shown = issue;
  if (blsrHideDone) shown = shown.filter((r) => !blsrDone[r.sr]);
  if (blsrStatusFilter === "hold") shown = shown.filter((r) => r.holdNeeded);
  else if (blsrStatusFilter !== "all") shown = shown.filter((r) => r.srStatus === blsrStatusFilter);

  const chip = (v, label) => '<button type="button" class="blsr-chip' + (blsrStatusFilter === v ? " on" : "") + '" data-blsr="status" data-v="' + v + '">' + label + "</button>";
  const sortChip = (v, label) => '<button type="button" class="blsr-chip' + (blsrSort === v ? " on" : "") + '" data-blsr="sort" data-v="' + v + '">' + label + "</button>";
  const payNote = payCache ? "" : '<div class="blsr-warn">⚠️ 입금현황 데이터가 아직 없어요. 위의 "💰 입금현황 갱신"을 먼저 눌러주세요 (신용업체는 갱신 없이도 표시돼요).</div>';
  const when = blsrUpdatedAt ? new Date(blsrUpdatedAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" }) : "";
  const srcNote = blsrSource === "flow" ? "마지막 갱신 " + when + " · 5분마다 자동 갱신" : blsrSource === "excel" ? "엑셀 올린 시각 " + when + " (자동 갱신 아님)" : "";

  let html = payNote;
  if (blsrNewSet.size) {
    const newRows = blsrItems.filter((i) => blsrNewSet.has(i.sr));
    const show = newRows.slice(0, 8);
    html += '<div class="blsr-new"><div>🆕 <b>새로 들어온 SR ' + blsrNewSet.size + "건</b>" + (newIssueN ? " (발행 요청 " + newIssueN + "건)" : "")
      + ' <button type="button" class="blsr-mini" data-blsr="ackNew">확인했어요</button></div>'
      + show.map((i) => '<div class="blsr-newitem"><button type="button" class="blsr-mini" data-blsr="goto" data-sr="' + blsrEsc(i.sr) + '">' + blsrEsc(i.sr) + "</button> "
        + blsrEsc(i.owner || "-") + " · " + blsrEsc(i.title.length > 60 ? i.title.slice(0, 60) + "…" : i.title) + (blsrMatchIssue(i.title).length || i.bodyIssue ? "" : " <span class=\"hint\" style=\"margin:0;\">(발행 키워드 없음)</span>") + "</div>").join("")
      + (newRows.length > show.length ? '<div class="hint" style="margin:0;">외 ' + (newRows.length - show.length) + "건</div>" : "")
      + "</div>";
  }
  html += '<div class="blsr-summary">총 ' + blsrItems.length + "건 중 <b>발행 요청 " + issue.length + "건</b>"
    + (srcNote ? ' <span class="hint" style="margin:0;">(' + blsrEsc(srcNote) + ")</span>" : "") + "</div>"
    + '<div class="blsr-filters">'
    + '<label>담당자 <select data-blsr="owner"><option value="">전체</option>'
    + owners.map((o) => '<option value="' + blsrEsc(o) + '"' + (o === blsrOwnerFilter ? " selected" : "") + ">" + blsrEsc(o) + "</option>").join("")
    + "</select></label>"
    + chip("all", "전체 " + (issue.length - doneN))
    + chip("ready", "✅ 발행 가능 " + cnt.ready)
    + chip("check", "⏳ 입금 확인 필요 " + cnt.check)
    + chip("nobl", "❓ BL 번호 없음 " + cnt.nobl)
    + (cnt.hold ? chip("hold", "🚫 홀딩 불가 안내 필요 " + cnt.hold) : "")
    + (cnt.nodata ? chip("nodata", "🔄 갱신 필요 " + cnt.nodata) : "")
    + '<label class="blsr-hide"><input type="checkbox" data-blsr="hideDone"' + (blsrHideDone ? " checked" : "") + "> 완료 숨기기 (" + doneN + "건)</label>"
    + "</div>"
    + '<div class="blsr-filters">정렬 ' + sortChip("vvl", "🚢 모선별 (안에서 CUCC순)") + sortChip("due", "⏱ 기한순") + ' <span style="margin-left:10px;">보기</span> '
    + '<button type="button" class="blsr-chip' + (blsrView === "compact" ? " on" : "") + '" data-blsr="view" data-v="compact">간단히</button>'
    + '<button type="button" class="blsr-chip' + (blsrView === "full" ? " on" : "") + '" data-blsr="view" data-v="full">자세히</button>'
    + '<button type="button" class="blsr-chip" data-blsr="view" data-v="simple">↩ 한눈에 보기</button></div>';

  if (!shown.length) {
    html += '<div class="hint" style="margin-top:10px;">조건에 맞는 SR이 없어요.</div>';
  } else if (blsrSort === "due") {
    const allBls = [];
    shown.forEach((r) => r.bls.forEach((b) => { if (!allBls.includes(b.bl)) allBls.push(b.bl); }));
    html += '<div class="blsr-group"><div class="blsr-group-head">⏱ <b>기한 빠른 순</b> · ' + shown.length + "건"
      + (allBls.length ? ' <button type="button" class="blsr-mini" data-blsr="copyGroup" data-bls="' + blsrEsc(allBls.join(",")) + '">BL ' + allBls.length + "건 복사</button>" : "")
      + "</div>" + shown.map(blsrRow).join("") + "</div>";
  } else {
    const groups = {};
    const byVc = false;   // 큰 묶음은 모선 하나. CUCC는 그 안에서 이어서 정렬해요   // 모선 + CUCC로 묶기 (전송은 보통 모선별 CUCC별로 하니까)
    const vOf = (r) => r.vvl || "(모선 없음)";
    shown.forEach((r) => { const k = byVc ? vOf(r) + "||" + (r.cucc || "CUCC 없음") : vOf(r); (groups[k] = groups[k] || []).push(r); });
    const minDue = (list) => Math.min.apply(null, list.map((r) => (r.dueWall == null ? 1e18 : r.dueWall)));
    const vesselDue = {};
    shown.forEach((r) => { const v = vOf(r); vesselDue[v] = Math.min(vesselDue[v] == null ? 1e18 : vesselDue[v], r.dueWall == null ? 1e18 : r.dueWall); });
    const keys = Object.keys(groups).sort((a, b) => {
      if (byVc) {
        const va = a.split("||")[0], vb = b.split("||")[0];
        if (va !== vb) return vesselDue[va] - vesselDue[vb] || va.localeCompare(vb);   // 모선은 가장 급한 기한 순
        return minDue(groups[a]) - minDue(groups[b]) || a.localeCompare(b);              // 같은 모선 안에서는 CUCC별로
      }
      return minDue(groups[a]) - minDue(groups[b]);
    });
    keys.forEach((k) => {
      const list = groups[k];
      const allBls = [];
      list.forEach((r) => r.bls.forEach((b) => { if (!allBls.includes(b.bl)) allBls.push(b.bl); }));
      const closed = !!blsrCollapsed[k];
      const gNew = list.filter((r) => blsrNewSet.has(r.sr)).length;
      html += '<div class="blsr-group"><div class="blsr-group-head"><button type="button" class="blsr-toggle blsr-gtoggle" data-blsr="gtoggle" data-k="' + blsrEsc(k) + '">' + (closed ? "▸" : "▾") + " 🚢 <b>" + blsrEsc(byVc ? k.split("||")[0] : k) + "</b>" + (byVc ? ' <span class="blsr-cucc">' + blsrEsc(k.split("||")[1]) + "</span>" : "") + "</button>" + (list[0].vvl ? blsrDepartBadge(list[0].vvl) : "") + " · " + list.length + "건" + (gNew ? ' <span class="blsr-newtxt">🆕 ' + gNew + "</span>" : "")
        + (allBls.length ? ' <button type="button" class="blsr-mini" data-blsr="copyGroup" data-bls="' + blsrEsc(allBls.join(",")) + '">' + (byVc ? "이 묶음" : "이 모선") + " BL " + allBls.length + "건 복사</button>" : "")
        + "</div>" + (closed ? "" : blsrRowsByCucc(list)) + "</div>";
    });
  }

  if (others.length) {
    html += '<details class="blsr-others"><summary>발행 키워드가 없는 SR ' + others.length + "건 (놓친 게 없는지 확인용)</summary>"
      + others.map((r) => '<div class="blsr-other"><b>' + blsrEsc(r.sr) + "</b> · " + blsrEsc(r.owner || "-") + (blsrNewSet.has(r.sr) ? " · 🆕" : "") + " · " + blsrEsc(r.title)
        + (r.related && r.related.length ? ' <span class="blsr-related">🔗 ' + r.related.map(blsrEsc).join(", ") + "</span>" : "") + "</div>").join("")
      + "</details>";
  }
  body.innerHTML = html;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { blsrDepositSummary, blsrVesselDeparture, blsrDepartText, blsrBlTypeMap, blsrParseAoa, blsrMatchIssue, blsrExtractBls, blsrBuild, blsrBlStatus, blsrFmtWall, blsrToWallMs, blsrMapDataverse, blsrBodyBls, blsrBodyScan, blsrHtmlToText, BLSR_ISSUE_RULES };
}
