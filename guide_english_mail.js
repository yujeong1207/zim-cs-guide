/* =========================================================================
   🌐 영문 메일 작성 - 한국어로 요청을 쓰면 해외 에이전트에게 보낼 간결한 영문 메일로,
   Copilot 등으로 쓴 장황한 영문 초안은 간결하게 줄여줘요.
   -------------------------------------------------------------------------
   - 서버(Apps Script, english_mail_apps_script.gs)가 Claude API를 호출해요.
     API 키는 서버에만 있고 이 파일에는 없어요.
   - 규칙/용어집/예시는 구글시트(규칙·용어집·예시 탭)에서 고치면 바로 반영돼요.
   - 입력한 내용은 저장하지 않아요 (서버 로그에는 글자수만 남아요).
   - 팀 코드는 처음 한 번만 입력하면 이 브라우저에 기억해요 (코드에는 들어있지 않아요).
   ========================================================================= */

/* 배포한 Apps Script 웹앱 주소(…/exec)를 여기에 넣으세요. 비어있으면 안내 문구가 떠요. */
const ENGLISH_MAIL_API_URL = "https://script.google.com/macros/s/AKfycbze7VYG9rxU7M2KA7CQIbWyPeC-cZxqIPmS2uLF0L-vFnamd70Rv2940ob4g3K30eZs/exec";

const EM_CODE_KEY = "englishMailTeamCode";
let emMode = "compose";      // "compose" | "review"
let emBusy = false;
let emLastInput = null;      // "더 짧게" 다시 요청할 때 쓰려고 마지막 입력을 기억 (이 화면 안에서만)

/* 새 탭이 "업무가이드" 묶음에 들어가도록 등록 (guide_desks_portschedule.js 가 먼저 로드돼요) */
if (typeof TAB_GROUPS !== "undefined" && TAB_GROUPS.work && TAB_GROUPS.work.indexOf("englishMail") === -1) {
  TAB_GROUPS.work.push("englishMail");
}

function emEsc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/* **굵게** / ==하이라이트== 표기를 메일용 HTML로 바꿔요 (먼저 전부 이스케이프하고 그 위에 서식만 입혀요) */
function emMarkupToHtml(text) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  return lines.map((line) => {
    if (!line.trim()) return "<div><br></div>";
    let h = emEsc(line);
    h = h.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
    h = h.replace(/==(.+?)==/g, '<span style="background-color:#ffff00;">$1</span>');
    return "<div>" + h + "</div>";
  }).join("");
}

function loadEnglishMailTab() {
  const root = document.getElementById("englishMailRoot");
  if (!root) return;
  if (root.dataset.built === "1") return; // 한 번만 그려요 (입력 중이던 내용 유지)
  root.dataset.built = "1";

  root.innerHTML = `
    <div class="tone-intro">
      <div class="tone-intro-title">🌐 영문 메일 작성을 만든 이유</div>
      <div class="tone-intro-text">영어로 메일을 쓰다 보면 우리 마음은 한 줄인데 문장이 자꾸 길어지고, 정작 <b>무엇을 해달라는 건지</b>가 뒤로 밀리기 쉬워요. 그래서 한국어로 <b>상황과 요청만</b> 편하게 적으면, 그 뜻을 더 정확하게 살려서 <b>짧고 읽기 쉬운 영어 메일(제목 포함)</b>로 만들어주는 도우미를 만들었어요. 지금 쓰시는 번역·작성 도구 대신, 혹은 함께 쓰실 수 있어요 🙂</div>
      <div class="tone-intro-pills">
        <span>🔒 입력한 내용은 저장되지 않아요</span>
        <span>🔍 BL#·날짜·항차·포트코드는 자동으로 한 번 더 확인해요</span>
        <span>✏️ 결과는 바로 고친 뒤 복사할 수 있어요</span>
      </div>
    </div>

    <div id="emCodeBox" style="display:none;margin-bottom:12px;padding:12px 14px;border:1px solid #fde68a;background:#fffbeb;border-radius:10px;">
      <div style="font-size:13px;margin-bottom:6px;">🔑 처음 한 번만 <b>팀 코드</b>를 입력해주세요 (팀 공지 참고)</div>
      <div style="display:flex;gap:8px;">
        <input id="emCodeInput" type="password" class="tone-input" style="padding:8px 12px;" placeholder="팀 코드">
        <button class="btn" onclick="emSaveCode()">저장</button>
      </div>
    </div>

    <div style="display:flex;gap:6px;margin-bottom:8px;">
      <button id="emModeCompose" class="btn tone-soft-btn" onclick="emSetMode('compose')">한국어 → 영어</button>
      <button id="emModeReview" class="btn secondary-btn tone-soft-btn" onclick="emSetMode('review')">영문 다듬기</button>
    </div>

    <textarea id="emText" class="tone-input" rows="6"></textarea>

    <div id="emMore" style="margin-top:12px;">
      <div style="font-size:13px;font-weight:700;color:#4b4f6b;">📌 알고 있는 정보가 있으면 적어주세요 <span style="font-weight:400;color:#7a7f9a;">(없으면 비워도 돼요)</span></div>
      <div style="font-size:12px;color:#7a7f9a;margin-top:2px;">BL#, 컨테이너 번호, 모선명, 포트 정보를 적으면 제목과 본문에 정확하게 들어가요.</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
        <input id="emBl" class="tone-input" style="padding:8px 12px;flex:2;min-width:200px;" placeholder="BL# (여러 개는 쉼표로)">
        <input id="emCntr" class="tone-input" style="padding:8px 12px;flex:1;min-width:140px;" placeholder="컨테이너 #">
        <input id="emVsl" class="tone-input" style="padding:8px 12px;flex:1;min-width:140px;" placeholder="모선명 / 항차">
        <input id="emPol" class="tone-input" style="padding:8px 12px;flex:1;min-width:100px;" placeholder="POL">
        <input id="emPod" class="tone-input" style="padding:8px 12px;flex:1;min-width:100px;" placeholder="POD">
      </div>
    </div>

    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:12px;">
      <label class="hint" style="display:flex;gap:6px;align-items:center;white-space:nowrap;">긴급도
        <select id="emUrgency" class="tone-input" style="width:auto;padding:6px 10px;font-size:13px;">
          <option value="">보통</option>
          <option value="URGENT">[URGENT]</option>
          <option value="TOP URGENT">[TOP URGENT]</option>
        </select>
      </label>
      <button id="emRunBtn" class="btn" onclick="emRun(false)">영어로 바꾸기</button>
      <button class="btn secondary-btn tone-soft-btn" onclick="emClear()">🧹 비우기</button>
      <span id="emStatus" class="hint"></span>
    </div>

    <div id="emResult" style="margin-top:16px;"></div>
  `;

  emSetMode("compose");
  emUpdateCodeBox();
}

function emSetMode(mode) {
  emMode = mode;
  const c = document.getElementById("emModeCompose");
  const r = document.getElementById("emModeReview");
  if (c) c.className = "btn tone-soft-btn" + (mode === "compose" ? "" : " secondary-btn");
  if (r) r.className = "btn tone-soft-btn" + (mode === "review" ? "" : " secondary-btn");
  const ta = document.getElementById("emText");
  if (ta) ta.placeholder = mode === "compose"
    ? "한국어로 상황과 요청을 편하게 적어주세요"
    : "다듬고 싶은 영문 메일을 붙여넣어 주세요";
  const btn = document.getElementById("emRunBtn");
  if (btn) btn.textContent = mode === "compose" ? "영어로 바꾸기" : "다듬기";
  const res = document.getElementById("emResult");
  if (res) res.innerHTML = "";
}

function emClear() {
  ["emText", "emBl", "emCntr", "emVsl", "emPol", "emPod", "emUrgency"].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ""; });
  const res = document.getElementById("emResult"); if (res) res.innerHTML = "";
  emLastInput = null;
}

/* ---------- 팀 코드 ---------- */
function emGetCode() { try { return localStorage.getItem(EM_CODE_KEY) || ""; } catch (e) { return ""; } }
function emUpdateCodeBox() {
  const box = document.getElementById("emCodeBox");
  if (box) box.style.display = emGetCode() ? "none" : "block";
}
function emSaveCode() {
  const v = (document.getElementById("emCodeInput").value || "").trim();
  if (!v) return;
  try { localStorage.setItem(EM_CODE_KEY, v); } catch (e) {}
  document.getElementById("emCodeInput").value = "";
  emUpdateCodeBox();
}

/* ---------- 실행 ---------- */
async function emRun(shorter) {
  if (emBusy) return;
  const status = document.getElementById("emStatus");
  const res = document.getElementById("emResult");

  if (!ENGLISH_MAIL_API_URL) {
    res.innerHTML = '<div class="empty-state">연동 주소가 아직 설정되지 않았어요. (관리자: guide_english_mail.js 의 ENGLISH_MAIL_API_URL)</div>';
    return;
  }
  if (!emGetCode()) { emUpdateCodeBox(); status.textContent = "팀 코드를 먼저 입력해주세요."; return; }

  let input;
  if (shorter && emLastInput) {
    input = Object.assign({}, emLastInput, { shorter: true });
  } else {
    const text = (document.getElementById("emText").value || "").trim();
    if (!text) { status.textContent = "내용을 입력해주세요."; return; }
    const extra = [];
    const bl = (document.getElementById("emBl").value || "").trim();
    const cn = (document.getElementById("emCntr").value || "").trim();
    const vs = (document.getElementById("emVsl").value || "").trim();
    if (bl) extra.push("BL#: " + bl);
    if (cn) extra.push("Container: " + cn);
    if (vs) extra.push("VSL: " + vs);
    const pol = (document.getElementById("emPol").value || "").trim();
    const pod = (document.getElementById("emPod").value || "").trim();
    if (pol) extra.push("POL: " + pol);
    if (pod) extra.push("POD: " + pod);
    input = { mode: emMode, text: text, recipient: "", bl: extra.join("\n"), urgency: document.getElementById("emUrgency").value };
    emLastInput = input;
  }

  emBusy = true;
  const btn = document.getElementById("emRunBtn");
  btn.disabled = true;
  const waits = ["✍️ 쓱쓱 쓰는 중...", "🐳 번역 고래가 헤엄치는 중..."];
  status.textContent = waits[Math.floor(Math.random() * waits.length)];
  res.innerHTML = "";

  try {
    const t0 = performance.now();
    const r = await fetch(ENGLISH_MAIL_API_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" }, // 사전 요청(preflight) 없이 보내려고 text/plain 사용
      body: JSON.stringify(Object.assign({ code: emGetCode() }, input))
    });
    const data = await r.json();
    data.clientMs = Math.round(performance.now() - t0);
    if (!data.ok) {
      if (data.code === "bad_code") {
        try { localStorage.removeItem(EM_CODE_KEY); } catch (e) {}
        emUpdateCodeBox();
      }
      throw new Error(data.error || "만들지 못했어요.");
    }
    status.textContent = "";
    emRenderResult(data);
  } catch (err) {
    status.textContent = "";
    res.innerHTML = '<div style="padding:12px 14px;border-radius:10px;background:#fef2f2;color:#b91c1c;font-size:13px;">⚠️ ' + emEsc(err.message || err) + "</div>";
  } finally {
    emBusy = false;
    btn.disabled = false;
  }
}

/* ---------- 결과 표시 ---------- */
let emCurrentBody = "";
let emCurrentSubject = "";

function emRenderResult(d) {
  emCurrentBody = d.body || "";
  emCurrentSubject = d.subject || "";
  const res = document.getElementById("emResult");
  let h = '<div style="font-size:15px;font-weight:700;margin-bottom:8px;">' + (d.mode === "review" ? "짠! 깔끔하게 다듬었어요 ✨" : "짠! 완성됐어요 ✨") + "</div>";

  if (d.warnings && d.warnings.length) {
    h += '<div style="margin-bottom:10px;padding:10px 14px;border-radius:10px;background:#fffbeb;border:1px solid #fde68a;font-size:13px;line-height:1.7;">'
      + '<b>🔍 보내기 전에 확인해주세요</b><br>' + d.warnings.map(emEsc).join("<br>") + "</div>";
  } else {
    h += '<div style="margin-bottom:10px;font-size:12.5px;color:#059669;">✅ BL#·항차·날짜·포트코드가 입력과 일치해요</div>';
  }
  if (d.understood && d.understood.length) {
    h += '<div style="margin-bottom:10px;padding:10px 14px;border-radius:10px;background:#ecfdf5;border:1px solid #a7f3d0;font-size:13px;line-height:1.8;">'
      + '<b>🔎 영어로는 이렇게 전달돼요</b> <span style="color:#6b7280;">(원하신 뜻과 같은지 확인해주세요)</span><br>'
      + d.understood.map(emEsc).join("<br>") + "</div>";
  }
  if (d.missing && d.missing.length) {
    h += '<div style="margin-bottom:10px;padding:10px 14px;border-radius:10px;background:#eef2ff;border:1px solid #c7d2fe;font-size:13px;line-height:1.7;">'
      + '<b>💡 빠진 정보</b><br>' + d.missing.map(emEsc).join("<br>") + "</div>";
  }
  if (d.changes && d.changes.length) {
    h += '<div style="margin-bottom:10px;padding:10px 14px;border-radius:10px;background:#f3f4f6;font-size:13px;line-height:1.7;">'
      + '<b>✂️ 줄인 내용</b><br>' + d.changes.map(emEsc).join("<br>") + "</div>";
  }

  if (d.subject) {
    h += '<div class="hint" style="margin-top:6px;">제목 추천 (답장하는 메일이면 기존 제목을 그대로 두세요)</div>'
      + '<div style="display:flex;gap:8px;align-items:center;margin-bottom:10px;">'
      + '<div style="flex:1;padding:8px 12px;border:1px solid #e5e7eb;border-radius:10px;background:#fff;font-size:14px;">' + emEsc(d.subject) + "</div>"
      + '<button class="btn secondary-btn tone-soft-btn" onclick="emCopySubject(this)">📋 제목</button></div>';
  }

  h += '<div class="hint">본문 — 칸을 눌러 바로 고칠 수 있어요</div>'
    + '<div id="emBodyBox" contenteditable="true" style="padding:14px 16px;border:1px solid #e5e7eb;border-radius:12px;background:#fff;font-family:Calibri,Arial,sans-serif;font-size:11pt;line-height:1.6;">'
    + emMarkupToHtml(d.body) + "</div>"
    + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">'
    + '<button id="emCopyBodyBtn" class="btn" onclick="emCopyBody()">📋 본문 복사 (서식 유지)</button>'
    + '<button class="btn secondary-btn tone-soft-btn" onclick="emRun(true)">✂️ 더 짧게</button>'
    + "</div>"
    + (d.clientMs ? '<div class="hint" style="margin-top:8px;">⏱ 전체 ' + (d.clientMs / 1000).toFixed(1) + "초"
      + (d.timing ? " (서버 " + (d.timing.total / 1000).toFixed(1) + "초 = 준비 " + ((d.timing.prep || 0) / 1000).toFixed(1)
        + " + AI " + (d.timing.ai / 1000).toFixed(1) + " + 마무리 " + ((d.timing.post || 0) / 1000).toFixed(1) + ")" : "") + "</div>" : "");

  res.innerHTML = h;
}

function emFlash(btn, doneText, origText) {
  if (!btn) return;
  btn.textContent = doneText;
  setTimeout(() => { btn.textContent = origText; }, 1500);
}

function emCopyBody() {
  const el = document.getElementById("emBodyBox");
  if (!el) return;
  const inner = el.innerHTML;
  const html = typeof wrapEmailHtmlFont === "function" ? wrapEmailHtmlFont(inner) : inner;
  const plain = el.innerText;
  const btn = document.getElementById("emCopyBodyBtn");
  const done = () => emFlash(btn, "✅ 복사했어요!", "📋 본문 복사 (서식 유지)");

  if (typeof copyHtmlViaSelection === "function" && copyHtmlViaSelection(html)) { done(); return; }
  if (navigator.clipboard && window.ClipboardItem) {
    const item = new ClipboardItem({
      "text/html": new Blob([html], { type: "text/html" }),
      "text/plain": new Blob([plain], { type: "text/plain" })
    });
    navigator.clipboard.write([item]).then(done).catch(() => { if (typeof legacyCopy === "function") legacyCopy(plain); done(); });
  } else if (typeof legacyCopy === "function") {
    legacyCopy(plain); done();
  }
}

function emCopySubject(btn) {
  const text = emCurrentSubject;
  const done = () => emFlash(btn, "✅ 복사했어요!", "📋 제목");
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => { if (typeof legacyCopy === "function") legacyCopy(text); done(); });
  } else if (typeof legacyCopy === "function") {
    legacyCopy(text); done();
  }
}
