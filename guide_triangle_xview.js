/* =========================================================================
   🌏 삼국간 - 화주별로 나뉘는 한 화면 (BL 한 건 = 한 줄)
   guide_triangle.js 뒤에 불러와요. 데이터(Firestore triangle_trade, BL 1건 = 문서 1개)는 그대로이고 화면만 새로 그려요.

   ■ 화주별로 먼저 나뉘어요 (색 띠) → 그 안에서 같은 배끼리 회색 띠 → BL 한 건이 한 줄
   ■ 한 줄에 화주 · 배 · BL · 온보드 · 2ND 배 · 단계 5개 · REMARK 가 전부 보여요 (모두 그 건만 따로 고쳐요)
   ■ 색이 있는 줄만 할 일: 파란 줄 = 확인중, 노란 줄 = 송금 대기 / 완료된 건은 조용한 회색 ✓
   ■ 새 건 넣기
       - 맨 위 [＋ 새 건 추가]: 화주를 고르거나 직접 쓰고 배 · BL · 2ND 배 입력 → Enter (이어서 계속 넣을 수 있어요)
       - 화주 띠의 [＋ ○○ 새 건 추가]: 그 화주로 바로 입력
       - 맨 위 [엑셀에서 붙여넣어 여러 건 추가]
   ■ 띠의 "n/N" 칸 = 그 묶음 전체를 그 단계만 한 번에 완료(O)로 (다시 누르면 비움)
   ■ 위 탭(진행중/완료/전체) · 화주 칩 · 2ND 배 · 검색으로 거르면 → 보이는 BL만 모아서 맨 위 띠에서 단계별 일괄 처리
   ■ 키보드: 방향키 / Enter 로 칸 이동, 단계 칸에서 O · X · C(확인중) · Delete(대기)
   ========================================================================= */
(function () {
  "use strict";

  const FOLD_KEY = "triangleXFold_v1";
  const SH_FOLD_KEY = "triangleXShFold_v1";
  let foldMap = {};
  try { foldMap = JSON.parse(localStorage.getItem(FOLD_KEY) || "{}") || {}; } catch (e) { foldMap = {}; }
  let shFold = {};   // 화주 띠 접기 (화주 이름 → true 면 접힘 / 각자 브라우저에만 저장)
  try { shFold = JSON.parse(localStorage.getItem(SH_FOLD_KEY) || "{}") || {}; } catch (e) { shFold = {}; }

  let tab = "open";          // open(진행중) | done(완료) | all(전체)
  let fShipper = "";         // 화주 칩
  let fSecond = "";          // 2ND 배 거르기
  let shMoreOpen = false;    // 화주 칩 줄의 [기타 ▾] 작은 창
  let topOpen = false;       // 맨 위 [새 건 추가] 칸
  let pasteOpen = false;     // 맨 위 [붙여넣기] 칸
  let addOpen = "";          // 화주 띠에서 연 [새 건 추가] (그 화주 이름)
  let tSh = "";              // 맨 위 칸에서 고른 화주
  let tNew = "";             // 맨 위 칸에서 직접 쓴 새 화주
  let dV = "", dB = "", dS = ""; // 새 건 입력 중인 배 / BL / 2ND 배
  let pasteText = "";
  let pasteDate = "";
  let addBusy = false;
  let recentIds = [];        // 방금 추가한 BL (줄에 연한 초록 표시)
  let pendingFocus = null;   // { sel, at } 저장하느라 표가 다시 그려져도 이동하려던 칸으로 가요

  // 입력 중 표시(dirty)를 풀어서, 저장 뒤 바로 다시 그릴 수 있게 해요
  function clearDirty() { const ae = document.activeElement; if (ae && ae.dataset) ae.dataset.dirty = "0"; }
  function saveShFold() { try { localStorage.setItem(SH_FOLD_KEY, JSON.stringify(shFold)); } catch (e) { /* 무시 */ } }
  function saveFold() { try { localStorage.setItem(FOLD_KEY, JSON.stringify(foldMap)); } catch (e) { /* 무시 */ } }
  const esc = (s) => escapeHtml(String(s == null ? "" : s));

  /* ---------- 화주 순서: 자주 쓰는 화주를 항상 맨 앞에, 나머지는 이름순 ---------- */
  const PIN_SHIPPERS = ["판토스", "팍트라", "유수", "금호타이어"];
  function shipperRank(name) { const i = PIN_SHIPPERS.indexOf(triangleNormText(name)); return i >= 0 ? i : 100; }
  function compareShipperNames(a, b) { return shipperRank(a) - shipperRank(b) || String(a).localeCompare(String(b), "ko"); }

  /* ---------- 화주별 색 (길라잡이 분위기의 연한 색 / 같은 화주는 항상 같은 색) ---------- */
  const PALETTES = [
    { bg: "#c6f3e2", fg: "#0f5f56", cb: "#d1fae5", cf: "#0f766e", em: "🐬" },
    { bg: "#dde2ff", fg: "#4338ca", cb: "#e0e7ff", cf: "#4338ca", em: "🦄" },
    { bg: "#fde3c4", fg: "#9a3412", cb: "#ffedd5", cf: "#9a3412", em: "🍑" },
    { bg: "#fcdbea", fg: "#9d174d", cb: "#fce7f3", cf: "#9d174d", em: "🌸" },
    { bg: "#d3e9fb", fg: "#075985", cb: "#e0f2fe", cf: "#075985", em: "🐳" },
    { bg: "#e0f5bf", fg: "#3f6212", cb: "#ecfccb", cf: "#3f6212", em: "🍀" },
  ];
  function paletteFor(name) {
    const k = triangleNormText(name);
    if (k.indexOf("판토스") >= 0 || k.indexOf("PANTOS") >= 0) return PALETTES[0];
    if (k.indexOf("팍트라") >= 0 || k.indexOf("PACTRA") >= 0) return PALETTES[1];
    if (k.indexOf("유수") >= 0) return PALETTES[2];
    let h = 0;
    for (let i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) >>> 0;
    return PALETTES[3 + (h % 3)];
  }

  /* ---------- 건별 판단 ---------- */
  function entryMatchesChip(e, chip) {
    const states = triangleEntryInfo(e).states;
    if (chip === "check") return states.some((s) => s.kind === "check");
    if (chip === "remit") return states[TRIANGLE_REMIT_IDX].kind === "wait";
    if (chip === "second") return !!String(e.secondVessel || "").trim();
    if (chip === "etd") return !!triangleEntryEtdStatus(e);
    return true;
  }
  // 줄 색: 확인중이 하나라도 있으면 파랑, 송금이 아직이면 노랑 (완료된 건은 색 없음)
  function entryNeed(e) {
    if (triangleEntryComplete(e)) return "";
    const states = triangleEntryInfo(e).states;
    if (states.some((s) => s.kind === "check")) return "check";
    if (states[TRIANGLE_REMIT_IDX].kind === "wait") return "remit";
    return "";
  }

  /* 지금 화면에 보일 줄들을 계산 (그리기와 일괄 처리가 같은 결과를 쓰도록 한 곳에서) */
  function computeView() {
    const qEl = document.getElementById("triangleFilter");
    const q = (qEl ? qEl.value : "").trim().toLowerCase();
    const bulkFiltered = !!(q || fSecond || triangleChipFilter);   // 이때는 맨 위에 "거른 건 일괄 처리" 띠가 나와요

    const pass = (e) => {
      if (q && ![e.vessel, e.shipper, e.blNumber, e.remark, e.groupRemark, triangleSecondText(e)].join(" ").toLowerCase().includes(q)) return false;
      if (fShipper && triangleNormText(e.shipper) !== triangleNormText(fShipper)) return false;
      if (fSecond) {
        if (fSecond === "__none") { if (String(e.secondVessel || "").trim()) return false; }
        else if (triangleCompact(e.secondVessel) !== triangleCompact(fSecond)) return false;
      }
      if (triangleChipFilter && (triangleEntryComplete(e) || !entryMatchesChip(e, triangleChipFilter))) return false;
      return true;
    };

    const counts = { check: 0, remit: 0, second: 0, etd: 0 };
    TRIANGLE_LIST.forEach((e) => {
      if (triangleEntryComplete(e)) return;
      Object.keys(counts).forEach((c) => { if (entryMatchesChip(e, c)) counts[c]++; });
    });

    const all = triangleBuildGroups(TRIANGLE_LIST);
    const tabCount = { open: all.filter((g) => !g.done).length, done: all.filter((g) => g.done).length, all: all.length };
    all.forEach((g) => { g.rows = g.entries.filter(pass); });
    // 검색할 때는 탭과 상관없이 전체에서 찾아요 (완료된 건도 찾을 수 있게)
    const tabOk = (g) => q || tab === "all" || (tab === "open" ? !g.done : g.done);
    const shown = all.filter((g) => g.rows.length && tabOk(g));

    // 화주별로 모으기 (화주 이름순) / 같은 화주 안에서는 최근에 등록된 배가 위로
    const byShipper = new Map();
    shown.forEach((g) => {
      const k = triangleNormText(g.shipper);
      if (!byShipper.has(k)) byShipper.set(k, { key: k, name: g.shipper, groups: [] });
      byShipper.get(k).groups.push(g);
    });
    const shipperOrder = (a, b) => compareShipperNames(a.name, b.name);
    const shippers = Array.from(byShipper.values()).sort(shipperOrder);
    shippers.forEach((s) => {
      s.groups.sort((a, b) => (b.latest || "").localeCompare(a.latest || "") || triangleCompact(a.vessel).localeCompare(triangleCompact(b.vessel)));
      s.rows = [];
      s.groups.forEach((g) => g.rows.forEach((e) => s.rows.push(e)));
    });

    const openByShipper = new Map();   // 화주 칩에 붙일 "진행중 BL 수"
    TRIANGLE_LIST.forEach((e) => { if (!triangleEntryComplete(e)) { const k = triangleNormText(e.shipper); openByShipper.set(k, (openByShipper.get(k) || 0) + 1); } });
    const rows = [];
    shippers.forEach((s) => s.rows.forEach((e) => rows.push(e)));
    return { q, bulkFiltered, shippers, shipperOrder, openByShipper, rows, counts, tabCount, totalGroups: all.length, totalDone: tabCount.done };
  }

  /* ---------- 그리기 ---------- */
  function stepCellHtml(e, idx, entryDone) {
    const step = TRIANGLE_STEPS[idx];
    let st = triangleStepState(step, e[step.key]);
    if (entryDone && st.kind === "wait") st = { kind: "na", label: "—", raw: "" };
    const label = st.kind === "done" ? "✓" : st.label;
    const tip = st.raw ? st.raw : "누르면 바뀌어요 (O · X · C · Delete 키도 돼요)";
    return '<div class="xv-c xv-stepc"><button type="button" class="xv-step" data-xnav="1" data-act="xstep" data-id="' + esc(e.id) + '" data-step="' + idx + '" title="' + esc(tip) + '" aria-label="' + esc(step.name + " " + st.label) + '">'
      + '<span class="xv-pill ' + st.kind + '">' + esc(label) + "</span></button></div>";
  }

  function inputCell(act, field, e, gk, val, ph, list, extra, style) {
    return '<div class="xv-c"><input type="text" class="tx-input xv-in' + (extra || "") + '" data-xnav="1" data-act="' + act + '" data-field="' + field + '" data-id="' + esc(e.id) + '" data-gk="' + gk + '" value="' + esc(val) + '" placeholder="' + esc(ph || "") + '" autocomplete="off" spellcheck="false"' + (list ? ' list="' + list + '"' : "") + (style ? ' style="' + style + '"' : "") + "></div>";
  }

  function bulkBtnHtml(ents, idx, scope, gk) {
    const key = TRIANGLE_STEPS[idx].key;
    const n = ents.filter((e) => String(e[key] || "").trim().toUpperCase() === "O").length;
    const all = ents.length > 0 && n === ents.length;
    return '<button type="button" class="xv-bulk" data-act="xbulk" data-scope="' + scope + '" data-gk="' + gk + '" data-step="' + idx + '" aria-label="' + esc(TRIANGLE_STEPS[idx].name + (all ? " 전체 비우기" : " 전체 완료로 바꾸기")) + '" title="' + (all ? "눌러서 이 단계를 전부 비워요" : "눌러서 이 단계를 전부 O로 바꿔요") + '">'
      + "<b>" + n + "/" + ents.length + "</b><span>" + (all ? "전체 비우기" : "전체 O") + "</span></button>";
  }

  /* 화주 칩 줄: [전체] + 자주 쓰는 화주 + [기타 ▾](나머지는 누르면 뜨는 작은 창) */
  function shipperChipsHtml(shipperOpts, openBy) {
    const cnt = (name) => '<span class="xv-chipn">' + (openBy.get(triangleNormText(name)) || 0) + "</span>";
    const chipBtn = (name) => '<button type="button" class="xv-chipbtn' + (triangleNormText(fShipper) === triangleNormText(name) ? " active" : "") + '" data-act="xshchip" data-name="' + esc(name) + '">' + esc(name) + cnt(name) + "</button>";
    const pinned = shipperOpts.filter((n) => shipperRank(n) < 100);
    const others = shipperOpts.filter((n) => shipperRank(n) >= 100);
    const inOthers = others.some((n) => triangleNormText(n) === triangleNormText(fShipper));
    let h = '<span class="xv-shchips" role="group" aria-label="화주">'
      + '<button type="button" class="xv-chipbtn' + (!fShipper ? " active" : "") + '" data-act="xshchip" data-name="">전체</button>'
      + pinned.map(chipBtn).join("");
    if (others.length) {
      h += '<button type="button" class="xv-chipbtn xv-chipmore' + (inOthers ? " active" : "") + '" data-act="xshmore" aria-expanded="' + (shMoreOpen ? "true" : "false") + '">'
        + (inOthers ? "기타: " + esc(fShipper) + " ✕" : "기타 ▾ (" + others.length + "곳)") + "</button>";
      if (shMoreOpen) h += '<div class="xv-shpop"><div class="xv-shpop-title">기타 화주 ' + others.length + "곳 · 누르면 그 화주만 보여요</div><div class=\"xv-shpop-list\">" + others.map(chipBtn).join("") + "</div></div>";
    }
    return h + "</span>";
  }

  // 맨 위 입력 칸에서 지금 선택된 화주 (직접 쓴 것 > 칩으로 고른 것 > 위 화주 칩으로 거르는 중인 화주)
  function topShipper() { return tNew.trim() || tSh || fShipper || ""; }

  /* 새 건 입력 칸 (맨 위 / 화주 띠 공용) - shipperName 이 있으면 그 화주로 바로 입력 */
  function addPanelHtml(shipperName, shipperOpts) {
    let h = '<div class="xv-addpanel' + (shipperName ? " xv-addpanel-sh" : "") + '">';
    if (!shipperName) {
      h += '<div class="xv-addrow"><b class="xv-addlabel">① 화주</b>';
      shipperOpts.filter((n) => shipperRank(n) < 100).forEach((s) => {
        const on = !tNew.trim() && triangleNormText(topShipper()) === triangleNormText(s);
        h += '<button type="button" class="xv-chipbtn' + (on ? " active" : "") + '" data-act="xaddsh" data-name="' + esc(s) + '">' + esc(s) + "</button>";
      });
      h += '<input type="text" class="tx-input xv-addin" style="width:230px" data-act="xadd" data-field="newshipper" list="txDlShipper" value="' + esc(tNew) + '" placeholder="다른 화주 · 처음 쓰는 화주는 이름을 쓰세요" aria-label="새 화주" autocomplete="off" spellcheck="false"></div>';
    }
    h += '<div class="xv-addrow"><b class="xv-addlabel">' + (shipperName ? esc(shipperName) + " 새 건" : "② 건 정보") + "</b>"
      + '<input type="text" class="tx-input xv-addin" style="width:160px" data-act="xadd" data-field="vessel" list="txDlVessel" value="' + esc(dV) + '" placeholder="배 (예: ZS3 16E)" aria-label="배" autocomplete="off" spellcheck="false">'
      + '<input type="text" class="tx-input xv-addin xv-mono" style="width:220px" data-act="xadd" data-field="bl" value="' + esc(dB) + '" placeholder="BL 번호 (여러 개면 띄어쓰기)" aria-label="BL 번호" autocomplete="off" spellcheck="false">'
      + '<input type="text" class="tx-input xv-addin" style="width:180px" data-act="xadd" data-field="second" list="txDlVessel" value="' + esc(dS) + '" placeholder="2ND 배 (없으면 비움)" aria-label="2ND 배" autocomplete="off" spellcheck="false">'
      + '<button type="button" class="btn generate-btn xv-addgo" data-act="xadd-go">추가 (Enter)</button></div>'
      + '<div class="xv-addhint">'
      + (shipperName ? "" : "선택한 화주: <b>" + esc(topShipper() || "(아직 안 골랐어요)") + "</b> · ")
      + "같은 배가 이미 있으면 그 묶음에, 없으면 새 묶음으로 들어가요 · 새 건은 단계가 전부 대기로 시작해요 · 추가해도 칸이 닫히지 않아서 이어서 넣을 수 있어요</div></div>";
    return h;
  }

  function pastePanelHtml() {
    return '<div class="xv-paste-box"><div class="xv-paste-title">📋 엑셀에서 붙여넣어 여러 건 추가</div>'
      + '<div class="hint">엑셀에서 <b>배 · 화주 · BL · 2ND 배</b> 열(2ND 배는 없으면 비워도 돼요)을 복사해서 붙여넣으면 미리보기가 떠요. 확인하고 <b>[추가]</b>를 눌러야 저장돼요. 새로 들어가는 BL은 단계가 모두 "대기"로 시작해요.</div>'
      + '<textarea class="xv-paste" rows="4" data-act="xpaste" placeholder="ACJ 18E&#9;팍트라&#9;BL번호&#9;2ND 배(없으면 비움)" spellcheck="false">' + esc(pasteText) + "</textarea>"
      + '<div id="xvPastePreview" class="xv-paste-preview">' + pasteSummaryHtml(pasteText) + "</div>"
      + '<div class="xv-paste-actions"><label>온보드 <input type="date" data-act="xpaste-date" value="' + esc(pasteDate) + '"></label>'
      + '<span class="hint" style="margin:0;">새 묶음에만 적용돼요 (이미 있는 묶음은 그 묶음의 온보드를 따라가요)</span>'
      + '<button type="button" class="btn generate-btn" data-act="xpaste-add">추가</button></div></div>';
  }

  function renderView() {
    const wrap = document.getElementById("triangleListWrap");
    if (!wrap) return;

    // 입력 중인 칸이 있으면 실시간 갱신으로 날아가지 않게 잠깐 미뤄요
    const ae = document.activeElement;
    if (ae && wrap.contains(ae) && ae.dataset && ae.dataset.dirty === "1") { triangleRenderPending = true; return; }
    triangleRenderPending = false;
    const focusToken = gridCaptureFocus(wrap);

    const v = computeView();
    const shipperOpts = triangleShipperOptions().slice().sort(compareShipperNames);
    const chip = (cls, key, label, n) =>
      '<button type="button" class="tri-chip ' + cls + (triangleChipFilter === key ? " active" : "") + '" onclick="setTriangleChipFilter(\'' + key + '\')">' + label + '<span class="n">' + n + "</span></button>";
    const hasFilter = !!(v.q || fShipper || fSecond || triangleChipFilter);

    let html = '<div id="triangleStatus" class="tx-status ' + esc(triangleStatus.kind) + '">' + esc(triangleStatus.text) + "</div>";

    // ① 탭 · 화주 칩 · 2ND 배 · 새 건 추가 버튼들
    const secondSet = new Map();
    TRIANGLE_LIST.forEach((e) => { const s = String(e.secondVessel || "").trim(); if (s) secondSet.set(triangleCompact(s), s); });
    const secondOpts = Array.from(secondSet.values()).sort((a, b) => a.localeCompare(b, "ko"));
    const opt = (val, label, cur) => '<option value="' + esc(val) + '"' + (val === cur ? " selected" : "") + ">" + esc(label) + "</option>";
    const tabBtn = (key, label) => '<button type="button" class="xv-tab' + (tab === key ? " active" : "") + '" data-act="xtab" data-tab="' + key + '">' + label + " " + v.tabCount[key] + "</button>";
    html += '<div class="xv-toolbar">'
      + '<span class="xv-tabs" role="group" aria-label="보기 범위">' + tabBtn("open", "진행중") + tabBtn("done", "완료") + tabBtn("all", "전체") + "</span>"
      + shipperChipsHtml(shipperOpts, v.openByShipper)
      + '<label class="xv-second">2ND 배 <select class="xv-sel" data-act="xfilter" data-field="second">' + opt("", "전체", fSecond) + opt("__none", "2ND 배 없음", fSecond) + secondOpts.map((s) => opt(s, s, fSecond)).join("") + "</select></label>"
      + (hasFilter ? '<button type="button" class="btn secondary-btn tx-mini" data-act="xfilter-clear">거르기 해제</button>' : "")
      + '<span class="xv-toolbar-right">'
      + '<button type="button" class="xv-addbtn' + (topOpen ? " open" : "") + '" data-act="xtop-toggle">' + (topOpen ? "✕ 새 건 입력 닫기" : "＋ 새 건 추가") + "</button>"
      + '<button type="button" class="xv-pastebtn' + (pasteOpen ? " open" : "") + '" data-act="xpaste-toggle">' + (pasteOpen ? "✕ 붙여넣기 닫기" : "📋 엑셀에서 붙여넣어 여러 건 추가") + "</button>"
      + "</span></div>";

    if (topOpen) html += addPanelHtml("", shipperOpts);
    if (pasteOpen) html += pastePanelHtml();

    html += '<div class="tri-bar">'
      + chip("check", "check", "💬 확인중", v.counts.check)
      + chip("remit", "remit", "💸 송금 대기", v.counts.remit)
      + chip("second", "second", "2ND 배 있음", v.counts.second)
      + chip("etd", "etd", "🚢 2ND 출항함 (오늘 포함)", v.counts.etd)
      + '<span class="xv-legendtip">줄 색: <b class="xv-lg-check">파랑 = 확인중</b> · <b class="xv-lg-remit">노랑 = 송금 대기</b> · 단계 칸은 그 건만, 회색 띠의 n/N 칸은 그 배 전체 · 화주 띠의 ＋는 그 화주로 바로 입력</span>'
      + "</div>";

    if (TRIANGLE_LIST.length === 0) {
      html += '<div class="empty-state">아직 등록된 삼국간 건이 없어요. 위 "＋ 새 건 추가"나 "엑셀에서 붙여넣어 여러 건 추가"를 써보세요.</div>';
    } else if (!v.shippers.length && !addOpen) {
      html += '<div class="empty-state">' + (hasFilter ? "조건에 맞는 BL이 없어요." : tab === "open" ? "진행중인 건이 없어요 🎉 (위 탭에서 완료·전체를 볼 수 있어요)" : "표시할 줄이 없어요.") + "</div>";
    }

    html += '<datalist id="txDlVessel">' + triangleVesselOptions().map((x) => '<option value="' + esc(x) + '">').join("") + "</datalist>"
      + '<datalist id="txDlShipper">' + shipperOpts.map((x) => '<option value="' + esc(x) + '">').join("") + "</datalist>";

    html += '<div class="xv-scroll"><div class="xv-inner">'
      + '<div class="xv-grid xv-head"><div>화주</div><div>배(VSL)</div><div>BL</div><div>온보드</div><div>2ND 배</div>'
      + '<div class="xv-hc">POP CHARGE</div><div class="xv-hc">MFST CLOSE</div><div class="xv-hc">인보이스</div><div class="xv-hc">송금 완료</div><div class="xv-hc">POL/POD</div><div>REMARK</div><div></div></div>';

    // 거르는 중이면 맨 위에 "보이는 BL 전체" 일괄 처리 띠
    if (v.bulkFiltered && v.rows.length) {
      const desc = [fShipper ? "화주 " + fShipper : "", fSecond ? "2ND 배 " + (fSecond === "__none" ? "없음" : fSecond) : "", triangleChipFilter ? "위 칩으로 거름" : "", v.q ? '검색 "' + v.q + '"' : ""].filter(Boolean).join(" · ");
      html += '<div class="xv-grid xv-band xv-bulkbar"><div class="xv-bandmain"><b>🔎 거른 ' + v.rows.length + "건 일괄 처리</b><span>" + esc(desc) + "</span></div>"
        + [0, 1, 2, 3, 4].map((i) => bulkBtnHtml(v.rows, i, "filter", "")).join("") + "<div></div><div></div></div>";
    }

    // 화주 띠에서 [새 건 추가]를 열었는데 지금 그 화주가 화면에 없으면(예: 완료 탭) 그 띠만 따로 보여줘요
    const list = v.shippers.slice();
    if (addOpen && !list.some((s) => triangleNormText(s.name) === triangleNormText(addOpen))) {
      list.push({ key: triangleNormText(addOpen), name: addOpen, groups: [], rows: [] });
      list.sort(v.shipperOrder);
    }

    const recent = new Set(recentIds);
    list.forEach((s) => {
      const pal = paletteFor(s.name);
      const adding = triangleNormText(addOpen) === triangleNormText(s.name);
      const nOpen = s.rows.filter((e) => !triangleEntryComplete(e)).length;
      const nCheck = s.rows.filter((e) => entryNeed(e) === "check").length, nRemit = s.rows.filter((e) => entryNeed(e) === "remit").length;
      // 거르는 중이거나 새 건을 넣는 중이면 접혀 있어도 펼쳐서 보여줘요
      const shOpen = v.bulkFiltered || adding || !shFold[s.key];
      html += '<div class="xv-shhead" style="background:' + pal.bg + ";color:" + pal.fg + '"><button type="button" class="xv-shfold" style="color:' + pal.fg + '" data-act="xshfold" data-key="' + esc(s.key) + '" aria-expanded="' + (shOpen ? "true" : "false") + '" title="' + (shOpen ? "이 화주 접기" : "이 화주 펼치기") + '"><span class="xv-caret">' + (shOpen ? "▾" : "▸") + "</span>" + pal.em + " " + esc(s.name || "화주 미입력") + "</button>"
        + "<span>BL " + s.rows.length + "건 · 진행 " + nOpen + " · 완료 " + (s.rows.length - nOpen) + "</span>"
        + (nCheck ? '<span class="xv-shbadge">💬 확인중 ' + nCheck + "</span>" : "") + (nRemit ? '<span class="xv-shbadge">💸 송금 대기 ' + nRemit + "</span>" : "")
        + (!shOpen ? '<span class="xv-shnote">접혀 있어요 (화주 이름을 누르면 펼쳐요)</span>' : "")
        + '<button type="button" class="xv-shadd" style="color:' + pal.fg + '" data-act="xsh-add" data-name="' + esc(s.name) + '">' + (adding ? "✕ 닫기" : "＋ " + esc(s.name) + " 새 건 추가") + "</button></div>";
      if (adding) html += addPanelHtml(s.name, shipperOpts);

      if (!shOpen) return;
      s.groups.forEach((g) => {
        const gk = esc(g.key);
        const ov = foldMap[g.key];
        const open = v.bulkFiltered ? true : (ov !== undefined ? !!ov : !g.done);
        const remitKey = TRIANGLE_STEPS[TRIANGLE_REMIT_IDX].key;
        const remitDone = g.entries.filter((e) => { const k = triangleStepState(TRIANGLE_STEPS[TRIANGLE_REMIT_IDX], e[remitKey]).kind; return k === "done" || k === "na"; }).length;
        const etd = triangleSecondEtdStatus(g);
        const label = esc(g.vessel || "배 미입력") + (g.onboard ? " · 온보드 " + esc(gridFmtDate(g.onboard)) : "");
        html += '<div class="xv-grid xv-band' + (g.done ? " xv-banddone" : "") + '"><div class="xv-bandmain">'
          + (v.bulkFiltered
            ? '<b class="xv-bandname">' + label + "</b>"
            : '<button type="button" class="xv-fold" data-act="xfold" data-gk="' + gk + '" aria-expanded="' + (open ? "true" : "false") + '"><span class="xv-caret">' + (open ? "▾" : "▸") + "</span>" + label + "</button>")
          + "<span>BL " + g.entries.length + "건</span>"
          + "<span>" + (g.done ? "✅ 전부 완료" + (open ? "" : " · 접혀 있어요 (배 이름을 누르면 펼쳐요)") : "송금 완료 " + remitDone + "/" + g.entries.length) + "</span>"
          + (etd ? '<span class="tx-etd ' + etd.cls + '" title="' + esc(etd.tip) + '">' + esc(etd.text) + "</span>" : "")
          + '<input type="text" class="tx-input xv-bremark" data-act="field" data-field="remark" data-gk="' + gk + '" value="' + esc(g.remark) + '" placeholder="묶음 메모" autocomplete="off" spellcheck="false" title="이 묶음 전체에 붙는 메모예요">'
          + "</div>"
          + (v.bulkFiltered ? "<div></div><div></div><div></div><div></div><div></div>" : [0, 1, 2, 3, 4].map((i) => bulkBtnHtml(g.entries, i, "group", gk)).join(""))
          + '<div></div><div class="xv-trash' + (triangleArmedDelete === g.key ? " armed" : "") + '" data-act="del-group" data-gk="' + gk + '" title="이 묶음 전체 삭제 (두 번 누르면 삭제돼요)">🗑</div></div>';
        if (!open) return;
        g.rows.forEach((e) => {
          const done = triangleEntryComplete(e);
          const need = entryNeed(e);
          const etdE = triangleEntryEtdStatus(e);
          const hit = v.q && String(e.blNumber || "").toLowerCase().includes(v.q);
          html += '<div class="xv-grid xv-row' + (done ? " xv-done" : "") + (need ? " xv-need-" + need : "") + (hit ? " xv-hit" : "") + (recent.has(e.id) ? " xv-new" : "") + (etdE ? (etdE.n < 0 ? " xv-etd-late" : " xv-etd-today") : "") + '" data-id="' + esc(e.id) + '">'
            + inputCell("xfield", "shipper", e, gk, e.shipper, "화주 미입력", "txDlShipper", " xv-shchip", "background:" + pal.cb + ";color:" + pal.cf)
            + inputCell("xfield", "vessel", e, gk, e.vessel, "배 미입력", "txDlVessel", " xv-bold")
            + inputCell("bl-field", "bl", e, gk, e.blNumber, "BL", "", " xv-mono")
            + inputCell("xfield", "onboard", e, gk, e.onboardDate ? gridFmtDate(e.onboardDate) : "", "미입력")
            + '<div class="xv-c xv-sec"><input type="text" class="tx-input xv-in" data-xnav="1" data-act="bl-field" data-field="second" data-id="' + esc(e.id) + '" data-gk="' + gk + '" list="txDlVessel" value="' + esc(triangleSecondText(e)) + '" placeholder="없음" autocomplete="off" spellcheck="false" title="2ND 배 이름 뒤에 괄호로 메모를 같이 쓸 수 있어요 (예: ZE5 15E (VNHAI ETD 11/4))">' + triangleEtdBadgeHtml(etdE) + "</div>"
            + [0, 1, 2, 3, 4].map((i) => stepCellHtml(e, i, done)).join("")
            + inputCell("xfield", "xremark", e, gk, e.remark, "-")
            + '<div class="xv-c"><button type="button" class="tx-del" data-act="del-bl" data-id="' + esc(e.id) + '" title="이 BL 삭제" aria-label="' + esc(e.blNumber) + ' 삭제">✕</button></div>'
            + "</div>";
        });
      });
    });

    html += "</div></div>"
      + '<div class="hint" style="margin-top:8px;">✅ BL ' + v.rows.length + "건 표시됨 · 묶음 " + v.shippers.reduce((n, s) => n + s.groups.length, 0) + "개 (전체 " + v.totalGroups + " · 완료 " + v.totalDone + ")</div>";

    wrap.innerHTML = html;
    gridRestoreFocus(wrap, focusToken);
    if (pendingFocus && Date.now() - pendingFocus.at < 2500) {
      const t = wrap.querySelector(pendingFocus.sel);
      if (t) { try { t.focus({ preventScroll: false }); } catch (err) { t.focus(); } }
      pendingFocus = null;
    }
  }

  window.renderTriangleList = function () { renderView(); };

  // 통합검색에서 BL을 눌러 들어왔을 때: 그 BL이 있는 묶음을 펼치고, 탭·화주 칩에 가려지지 않게 해요
  const origReveal = window.triangleRevealEntry;
  window.triangleRevealEntry = function (id) {
    if (typeof origReveal === "function") origReveal(id);
    const t = TRIANGLE_LIST.find((x) => x.id === id);
    if (t) {
      foldMap[triangleGroupKey(t.vessel, t.shipper)] = true; saveFold();
      tab = "all"; fShipper = ""; fSecond = "";
      const sk = triangleNormText(t.shipper);
      if (shFold[sk]) { delete shFold[sk]; saveShFold(); }
    }
  };

  /* ---------- 붙여넣기 읽기 ---------- */
  function parsePaste(text) {
    const items = [], bad = [], dups = [];
    const existing = new Map(TRIANGLE_LIST.map((t) => [triangleBlKey(t.blNumber), t]));
    const seen = new Set();
    let first = true;
    String(text || "").replace(/\r/g, "").split("\n").forEach((raw) => {
      if (!raw.trim()) return;
      const cells = (raw.indexOf("\t") >= 0 ? raw.split("\t") : raw.split(",")).map((x) => x.trim());
      const isFirst = first; first = false;
      const bl = (cells[2] || "").toUpperCase();
      if (!/^[A-Z]+\d+$/.test(bl)) {
        if (isFirst && cells.length >= 3 && !/\d/.test(cells[2] || "")) return; // 머리글 줄 (배 / 화주 / BL ...)
        bad.push(raw.trim() + " → 3번째 칸이 BL 번호가 아니에요");
        return;
      }
      const vr = triangleCheckVessel(cells[0], false);
      if (vr.error) { bad.push(raw.trim() + " → " + vr.error); return; }
      const sr = triangleCheckShipper(cells[1]);
      if (sr.error) { bad.push(raw.trim() + " → " + sr.error); return; }
      const sec = cells[3] ? triangleCheckSecond(cells[3]) : { vessel: "", note: "" };
      if (sec.error) { bad.push(raw.trim() + " → 2ND 배: " + sec.error); return; }
      if (existing.has(bl) || seen.has(bl)) { dups.push(bl); return; }
      seen.add(bl);
      items.push({ vessel: vr.value, shipper: sr.value, bl: bl, second: sec.vessel || "", secondNote: sec.note || "" });
    });
    const keys = new Set(items.map((it) => triangleGroupKey(it.vessel, it.shipper)));
    let addToOld = 0, newGroups = 0;
    keys.forEach((k) => { if (triangleEntriesOfGroup(k).length) addToOld++; else newGroups++; });
    return { items, bad, dups, addToOld, newGroups };
  }

  function pasteSummaryHtml(text) {
    if (!String(text || "").trim()) return "";
    const r = parsePaste(text);
    let h = '<div class="xv-paste-sum"><b class="tx-ok">' + r.items.length + "건 추가 가능</b>"
      + (r.items.length ? " · 기존 묶음에 추가 " + r.addToOld + "개 · 새 묶음 " + r.newGroups + "개" : "")
      + (r.dups.length ? " · 이미 있는 BL " + r.dups.length + "건은 제외" : "")
      + (r.bad.length ? ' · <span class="tx-bad">읽지 못한 줄 ' + r.bad.length + "개</span>" : "") + "</div>";
    if (r.items.length) {
      h += '<div class="xv-paste-list">' + r.items.slice(0, 12).map((it) => esc(it.vessel) + " · " + esc(it.shipper) + " · " + esc(it.bl) + (it.second ? " · 2ND " + esc(it.second) : "")).join("<br>")
        + (r.items.length > 12 ? "<br>… 외 " + (r.items.length - 12) + "건" : "") + "</div>";
    }
    if (r.dups.length) h += '<div class="tx-sub">이미 있는 BL: ' + r.dups.slice(0, 8).map(esc).join(", ") + (r.dups.length > 8 ? " …" : "") + "</div>";
    if (r.bad.length) h += '<div class="tx-sub tx-bad">' + r.bad.slice(0, 4).map(esc).join("<br>") + (r.bad.length > 4 ? "<br>…" : "") + "</div>";
    return h;
  }

  /* 새 BL 문서들을 저장 (붙여넣기와 한 건 입력이 같이 써요). 새 BL은 단계가 모두 비어 있어요(대기) */
  async function commitItems(items, date) {
    await window.fbReady;
    const nowIso = new Date().toISOString();
    const byGroup = new Map();
    items.forEach((it) => {
      const k = triangleGroupKey(it.vessel, it.shipper);
      if (!byGroup.has(k)) byGroup.set(k, []);
      byGroup.get(k).push(it);
    });
    let ops = 0;
    const ids = [];
    const batch = window.fbDb.batch();
    byGroup.forEach((its, k) => {
      const entries = triangleEntriesOfGroup(k);
      const pick = (f) => ((entries.find((e) => String(e[f] || "").trim()) || {})[f] || "");
      const tpl = { vessel: its[0].vessel, shipper: its[0].shipper, onboardDate: entries.length ? pick("onboardDate") : (date || ""), groupRemark: pick("groupRemark") };
      its.forEach((it) => {
        const data = triangleNewDocData(it.bl, tpl, nowIso);
        data.secondVessel = it.second || "";
        data.secondNote = it.secondNote || "";
        const ref = window.fbDb.collection(TRIANGLE_COLLECTION).doc();
        batch.set(ref, data);
        if (ref && ref.id) ids.push(ref.id);
        ops++;
      });
      foldMap[k] = true;   // 새 건이 들어간 묶음은 펼쳐서 보여줘요
    });
    if (ops > 450) throw new Error("한 번에 넣을 수 있는 양(약 450건)을 넘었어요. 나눠서 넣어 주세요.");
    await batch.commit();
    saveFold();
    recentIds = ids.concat(recentIds).slice(0, 40);
    return ops;
  }

  async function submitPaste() {
    if (addBusy) return;
    const r = parsePaste(pasteText);
    if (!r.items.length) {
      triangleSay(r.bad.length ? "읽지 못한 줄이 있어요: " + r.bad[0] : (r.dups.length ? "이미 있는 BL이에요: " + r.dups.slice(0, 3).join(", ") : "붙여넣은 내용이 없어요"), "bad");
      return;
    }
    addBusy = true;
    try {
      const ops = await commitItems(r.items, pasteDate);
      pasteText = "";
      triangleSay("BL " + ops + "건 추가했어요 (화주별 묶음에 들어갔어요)" + (r.dups.length ? " · 이미 있는 BL " + r.dups.length + "건 제외" : "") + (r.bad.length ? " · 읽지 못한 줄 " + r.bad.length + "개는 빠졌어요" : ""), (r.dups.length || r.bad.length) ? "warn" : "ok");
      clearDirty();
      renderTriangleList();
    } catch (err) {
      console.error("삼국간 붙여넣기 추가 실패:", err);
      triangleSay("저장에 실패했어요: " + (err && err.message ? err.message : err), "bad");
    } finally {
      addBusy = false;
    }
  }

  /* 한 건(또는 같은 배·화주의 BL 여러 개) 입력해서 추가 */
  async function submitAdd() {
    if (addBusy) return;
    const shRaw = addOpen ? addOpen : topShipper();
    const sr = triangleCheckShipper(shRaw);
    if (sr.error) { triangleSay(addOpen ? sr.error : "① 화주를 골라 주세요 (목록에 없으면 옆 칸에 직접 써요)", "bad"); return; }
    const vr = triangleCheckVessel(dV, false);
    if (vr.error) { triangleSay(vr.error, "bad"); return; }
    const bls = triangleParseBls(dB);
    if (!bls.length) { triangleSay("BL 번호를 써 주세요", "bad"); return; }
    const badBl = bls.filter((b) => !/^[A-Z]+\d+$/.test(b));
    if (badBl.length) { triangleSay("BL 번호 형식이 아니에요: " + badBl.slice(0, 3).join(", ") + " (예: ZIMUSHA10000001)", "bad"); return; }
    const sec = dS.trim() ? triangleCheckSecond(dS) : { vessel: "", note: "" };
    if (sec.error) { triangleSay("2ND 배: " + sec.error, "bad"); return; }
    const existing = new Set(TRIANGLE_LIST.map((t) => triangleBlKey(t.blNumber)));
    const dups = bls.filter((b) => existing.has(b));
    const fresh = bls.filter((b) => !existing.has(b));
    if (!fresh.length) { triangleSay("이미 있는 BL이에요: " + dups.slice(0, 3).join(", "), "bad"); return; }

    addBusy = true;
    try {
      const joined = triangleEntriesOfGroup(triangleGroupKey(vr.value, sr.value)).length > 0;
      await commitItems(fresh.map((b) => ({ vessel: vr.value, shipper: sr.value, bl: b, second: sec.vessel || "", secondNote: sec.note || "" })), "");
      dB = ""; dS = "";
      triangleSay("✅ " + sr.value + " · " + vr.value + " 에 BL " + fresh.length + "건 추가했어요 (" + (joined ? "기존 묶음에 들어갔어요" : "새 묶음이 생겼어요") + ")"
        + (sr.isNew ? " · 처음 쓰는 화주예요" : "") + (vr.isNew ? " · 새 배로 저장됐어요" : "") + (dups.length ? " · 이미 있는 BL " + dups.length + "건은 뺐어요" : ""), (dups.length || sr.isNew || vr.isNew) ? "warn" : "ok");
      pendingFocus = { sel: '[data-act="xadd"][data-field="bl"]', at: Date.now() };
      clearDirty();
      renderTriangleList();
    } catch (err) {
      console.error("삼국간 새 건 추가 실패:", err);
      triangleSay("저장에 실패했어요: " + (err && err.message ? err.message : err), "bad");
    } finally {
      addBusy = false;
    }
  }

  /* ---------- 단계 바꾸기 ---------- */
  async function setStep(id, idx, value) {
    const patch = {}; patch[TRIANGLE_STEPS[idx].key] = value;
    const r = await triangleBatchUpdate([id], patch);
    if (!r.ok) triangleSay("저장에 실패했어요: " + r.error, "bad");
  }
  function cycleStep(id, idx) {
    const e = TRIANGLE_LIST.find((x) => x.id === id);
    if (!e) return;
    const st = triangleStepState(TRIANGLE_STEPS[idx], e[TRIANGLE_STEPS[idx].key]);
    return setStep(id, idx, triangleNextStepValue(idx, st));
  }

  async function doBulk(scope, gk, idx) {
    const ents = scope === "filter" ? computeView().rows : triangleEntriesOfGroup(gk);
    if (!ents.length) return;
    const key = TRIANGLE_STEPS[idx].key;
    const all = ents.every((e) => String(e[key] || "").trim().toUpperCase() === "O");
    const value = all ? "" : "O";
    if (scope === "filter" && ents.length > 1 && !confirm("거른 " + ents.length + "건의 \"" + TRIANGLE_STEPS[idx].name + "\"을(를) " + (all ? "모두 비울까요?" : "모두 완료(O)로 바꿀까요?"))) return;
    const patch = {}; patch[key] = value;
    const r = await triangleBatchUpdate(ents.map((e) => e.id), patch);
    triangleSay(r.ok ? TRIANGLE_STEPS[idx].name + " " + ents.length + "건을 " + (all ? "비웠어요" : "완료로 바꿨어요") : "저장에 실패했어요: " + r.error, r.ok ? "ok" : "bad");
  }

  /* ---------- 칸 고치기 (BL 한 건 기준) ---------- */
  async function commitCell(el) {
    el.dataset.dirty = "0";
    const id = el.dataset.id, field = el.dataset.field;
    const t = TRIANGLE_LIST.find((x) => x.id === id);
    if (!t) return;
    let patch = null, note = "";
    if (field === "vessel") {
      const r = triangleCheckVessel(el.value, false); if (r.error) return triangleFail(r.error);
      if (triangleNormText(r.value) === triangleNormText(t.vessel)) return;
      patch = { vessel: r.value };
      note = r.isNew ? "새 배로 저장됐어요: " + r.value : "";
      if (triangleGroupKey(r.value, t.shipper) !== triangleGroupKey(t.vessel, t.shipper)) note = (note ? note + " · " : "") + "이 BL만 " + r.value + " 묶음으로 옮겨졌어요";
    } else if (field === "shipper") {
      const r = triangleCheckShipper(el.value); if (r.error) return triangleFail(r.error);
      if (triangleNormText(r.value) === triangleNormText(t.shipper)) return;
      patch = { shipper: r.value };
      note = r.isNew ? "처음 쓰는 화주예요: " + r.value + " (새 화주로 저장됐어요)" : "";
      note = (note ? note + " · " : "") + "이 BL만 " + r.value + " 화주로 옮겨졌어요";
    } else if (field === "onboard") {
      const d = gridParseDate(el.value);
      if (d === null) return triangleFail('온보드: "' + el.value.trim() + '" 날짜를 읽지 못했어요 (예: 10/17 또는 1017)');
      if (d === (t.onboardDate || "")) return;
      patch = { onboardDate: d };
    } else if (field === "xremark") {
      if (el.value.trim() === (t.remark || "")) return;
      patch = { remark: el.value.trim() };
    }
    if (!patch) return;
    const res = await triangleBatchUpdate([id], patch);
    if (!res.ok) triangleSay("저장에 실패했어요: " + res.error, "bad");
    else triangleSay(note || "저장됐어요", note ? "warn" : "ok");
  }

  /* ---------- 키보드 이동 ---------- */
  function cellSelector(el) {
    let s = '[data-act="' + el.dataset.act + '"][data-id="' + el.dataset.id + '"]';
    if (el.dataset.field) s += '[data-field="' + el.dataset.field + '"]';
    if (el.dataset.step) s += '[data-step="' + el.dataset.step + '"]';
    return s;
  }
  function moveFocus(wrap, el, dc, dr) {
    const rowEl = el.closest(".xv-row");
    if (!rowEl) return;
    const rows = Array.from(wrap.querySelectorAll(".xv-row"));
    const ri = rows.indexOf(rowEl);
    const cells = Array.from(rowEl.querySelectorAll("[data-xnav]"));
    const ci = cells.indexOf(el);
    let target = null;
    if (dr) { const r2 = rows[ri + dr]; if (r2) target = r2.querySelectorAll("[data-xnav]")[ci] || null; }
    else target = cells[ci + dc] || null;
    if (!target) return;
    const sel = cellSelector(target);
    pendingFocus = { sel, at: Date.now() };
    if (el.tagName === "INPUT") el.blur();            // 값이 바뀌었으면 여기서 저장(change)돼요
    const t2 = wrap.querySelector(sel);                // 다시 그려지지 않았으면 바로 이동
    if (t2) { t2.focus(); pendingFocus = null; }
  }

  function bind() {
    const wrap = document.getElementById("triangleListWrap");
    if (!wrap || wrap.dataset.xvBound === "1") return;
    wrap.dataset.xvBound = "1";

    wrap.addEventListener("click", (e) => {
      // [기타 ▾] 작은 창 밖을 누르면 닫아요
      if (shMoreOpen && !e.target.closest(".xv-shpop") && !e.target.closest('[data-act="xshmore"]') && !e.target.closest('[data-act="xshchip"]')) { shMoreOpen = false; renderTriangleList(); }
      const el = e.target.closest("[data-act]");
      if (!el || !wrap.contains(el)) return;
      const act = el.dataset.act;
      if (act === "xstep") cycleStep(el.dataset.id, Number(el.dataset.step));
      else if (act === "xbulk") doBulk(el.dataset.scope, el.dataset.gk, Number(el.dataset.step));
      else if (act === "xfold") {
        const k = el.dataset.gk;
        const g = triangleBuildGroups(triangleEntriesOfGroup(k))[0];
        const cur = foldMap[k] !== undefined ? !!foldMap[k] : !(g && g.done);
        foldMap[k] = !cur; saveFold();
        renderTriangleList();
      }
      else if (act === "xshfold") {
        const k = el.dataset.key;
        if (shFold[k]) delete shFold[k]; else shFold[k] = true;
        saveShFold(); renderTriangleList();
      }
      else if (act === "xtab") { tab = el.dataset.tab; renderTriangleList(); }
      else if (act === "xshchip") { fShipper = el.dataset.name || ""; shMoreOpen = false; renderTriangleList(); }
      else if (act === "xshmore") {
        const inOthers = !!fShipper && shipperRank(fShipper) >= 100;
        if (inOthers) { fShipper = ""; shMoreOpen = false; } else shMoreOpen = !shMoreOpen;
        renderTriangleList();
      }
      else if (act === "xfilter-clear") { fShipper = ""; fSecond = ""; triangleChipFilter = null; const q = document.getElementById("triangleFilter"); if (q) q.value = ""; renderTriangleList(); }
      else if (act === "xtop-toggle") {
        topOpen = !topOpen; if (topOpen) { pasteOpen = false; addOpen = ""; }
        if (topOpen) pendingFocus = { sel: '[data-act="xadd"][data-field="' + (dV ? "bl" : "vessel") + '"]', at: Date.now() };
        renderTriangleList();
      }
      else if (act === "xpaste-toggle") {
        pasteOpen = !pasteOpen; if (pasteOpen) { topOpen = false; addOpen = ""; }
        if (pasteOpen) pendingFocus = { sel: '[data-act="xpaste"]', at: Date.now() };
        renderTriangleList();
      }
      else if (act === "xsh-add") {
        const n = el.dataset.name;
        addOpen = triangleNormText(addOpen) === triangleNormText(n) ? "" : n;
        if (addOpen) { topOpen = false; pasteOpen = false; pendingFocus = { sel: '[data-act="xadd"][data-field="' + (dV ? "bl" : "vessel") + '"]', at: Date.now() }; }
        renderTriangleList();
      }
      else if (act === "xaddsh") { tSh = el.dataset.name; tNew = ""; renderTriangleList(); }
      else if (act === "xadd-go") submitAdd();
      else if (act === "xpaste-add") submitPaste();
    });

    wrap.addEventListener("change", (e) => {
      const el = e.target;
      if (!el.dataset) return;
      if (el.dataset.act === "xfield") commitCell(el);
      else if (el.dataset.act === "xfilter") { fSecond = el.value; renderTriangleList(); }
      else if (el.dataset.act === "xpaste-date") pasteDate = el.value;
    });

    wrap.addEventListener("input", (e) => {
      const el = e.target;
      if (!el.dataset) return;
      if (el.dataset.act === "xpaste") {
        el.dataset.dirty = "1";
        pasteText = el.value;
        const box = document.getElementById("xvPastePreview");
        if (box) box.innerHTML = pasteSummaryHtml(pasteText);
      } else if (el.dataset.act === "xadd") {
        el.dataset.dirty = "1";
        const f = el.dataset.field;
        if (f === "vessel") dV = el.value; else if (f === "bl") dB = el.value; else if (f === "second") dS = el.value;
        else if (f === "newshipper") tNew = el.value;
      }
    });

    // BL 칸에 여러 줄을 붙여넣으면 띄어쓰기로 이어 붙여요
    wrap.addEventListener("paste", (e) => {
      const el = e.target;
      if (!el.dataset || el.dataset.act !== "xadd" || el.dataset.field !== "bl") return;
      const txt = (e.clipboardData || window.clipboardData).getData("text");
      if (!/\s/.test(txt.trim())) return;
      e.preventDefault();
      el.value = triangleParseBls(txt).join(" ");
      dB = el.value;
      el.dataset.dirty = "1";
    });

    // 묶음 보기의 키 처리보다 먼저 (capture) - 이 화면 안의 칸만 직접 처리해요
    wrap.addEventListener("keydown", (e) => {
      const el = e.target;
      if (!el.dataset) return;
      // 새 건 입력 칸: Enter = 추가
      if (el.dataset.act === "xadd") {
        if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); submitAdd(); }
        else if (e.key === "Escape") { e.stopPropagation(); }
        return;
      }
      if (!el.dataset.xnav) return;
      const isInput = el.tagName === "INPUT";
      const k = e.key;
      if (isInput && k === "Escape") {
        el.value = el.dataset.orig != null ? el.dataset.orig : el.value; el.dataset.dirty = "0";
        e.stopPropagation(); return;
      }
      if (isInput && k === "Enter") { e.preventDefault(); e.stopPropagation(); moveFocus(wrap, el, 0, e.shiftKey ? -1 : 1); return; }
      if (k === "ArrowDown" || k === "ArrowUp") { e.preventDefault(); e.stopPropagation(); moveFocus(wrap, el, 0, k === "ArrowDown" ? 1 : -1); return; }
      if (k === "ArrowLeft" || k === "ArrowRight") {
        if (isInput) {
          const allSel = el.selectionStart === 0 && el.selectionEnd === el.value.length;
          const edge = el.selectionStart === el.selectionEnd && (k === "ArrowLeft" ? el.selectionStart === 0 : el.selectionStart === el.value.length);
          if (!allSel && !edge) return;
        }
        e.preventDefault(); e.stopPropagation(); moveFocus(wrap, el, k === "ArrowRight" ? 1 : -1, 0); return;
      }
      if (!isInput && el.dataset.act === "xstep") {
        const id = el.dataset.id, idx = Number(el.dataset.step);
        const map = { o: "O", x: "X", c: "CHECKING", Delete: "", Backspace: "" };
        const key = k.length === 1 ? k.toLowerCase() : k;
        if (Object.prototype.hasOwnProperty.call(map, key)) { e.preventDefault(); e.stopPropagation(); setStep(id, idx, map[key]); }
      }
    }, true);

  }

  bind();
  if (typeof loadTriangleTab === "function") {
    const origLoad = window.loadTriangleTab;
    window.loadTriangleTab = function () { bind(); return origLoad.apply(this, arguments); };
  }
})();
