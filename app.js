const STORAGE_KEY = "vcb_exam_studio_v1";
const IS_LOCAL_HOST = ["127.0.0.1", "localhost"].includes(window.location.hostname);

const state = {
  data: null,
  aiStatus: { online: false, hasGemma4: false, model: "gemma4:12b" },
  currentExamId: null,
  viewMode: "single", // "single" | "all"
  sectionFilter: "ALL",
  statusFilter: "all",
  currentQuestionId: null,
  progress: loadProgress(),
  aiCache: {}, // { [questionId]: { loading, reply, error } }
};

function loadProgress() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveProgress() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.progress));
  } catch {
    // Ignore storage quota errors
  }
}

function getExamProgress(examId) {
  if (!state.progress[examId]) {
    state.progress[examId] = { answers: {}, bookmarks: {} };
  }
  return state.progress[examId];
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// DOM refs
const homeView = document.getElementById("homeView");
const quizView = document.getElementById("quizView");
const btnBackHome = document.getElementById("btnBackHome");
const btnHomeLogo = document.getElementById("btnHomeLogo");
const aiStatusPill = document.getElementById("aiStatusPill");
const aiStatusText = document.getElementById("aiStatusText");
const examGrid = document.getElementById("examGrid");
const globalStats = document.getElementById("globalStats");
const totalQuestionsBadge = document.getElementById("totalQuestionsBadge");
const globalSearchInput = document.getElementById("globalSearchInput");
const btnClearSearch = document.getElementById("btnClearSearch");
const searchResultsPanel = document.getElementById("searchResultsPanel");

const quizExamMeta = document.getElementById("quizExamMeta");
const quizExamTitle = document.getElementById("quizExamTitle");
const quizScorePill = document.getElementById("quizScorePill");
const sectionFilter = document.getElementById("sectionFilter");
const statusFilter = document.getElementById("statusFilter");
const btnModeSingle = document.getElementById("btnModeSingle");
const btnModeAll = document.getElementById("btnModeAll");
const btnRetryWrong = document.getElementById("btnRetryWrong");
const btnResetExam = document.getElementById("btnResetExam");
const questionsContainer = document.getElementById("questionsContainer");
const singleNav = document.getElementById("singleNav");
const btnPrevQ = document.getElementById("btnPrevQ");
const btnNextQ = document.getElementById("btnNextQ");
const questionGrid = document.getElementById("questionGrid");
const sectionBreakdown = document.getElementById("sectionBreakdown");
const btnToggleNav = document.getElementById("btnToggleNav");

async function init() {
  const [examsResp] = await Promise.all([
    fetch("./data/exams.json"),
    refreshAiStatus(),
  ]);
  state.data = await examsResp.json();
  totalQuestionsBadge.textContent = state.data.totalQuestions;
  renderHome();
  bindEvents();
}

async function refreshAiStatus() {
  if (!IS_LOCAL_HOST) {
    aiStatusPill.classList.add("hidden");
    return;
  }
  try {
    const resp = await fetch("/api/ai/status");
    state.aiStatus = await resp.json();
  } catch {
    state.aiStatus = { online: false, hasGemma4: false, model: "gemma4:12b" };
  }
  aiStatusPill.classList.toggle("online", state.aiStatus.online && state.aiStatus.hasGemma4);
  aiStatusPill.classList.toggle("offline", !(state.aiStatus.online && state.aiStatus.hasGemma4));
  if (state.aiStatus.online && state.aiStatus.hasGemma4) {
    aiStatusText.textContent = "Gemma 4 12B Local: Sẵn sàng";
  } else if (state.aiStatus.online) {
    aiStatusText.textContent = "Ollama online (chưa thấy gemma4:12b)";
  } else {
    aiStatusText.textContent = "Gemma 4 12B Local: Offline";
  }
}

function bindEvents() {
  btnBackHome.addEventListener("click", goHome);
  btnHomeLogo.addEventListener("click", goHome);

  globalSearchInput.addEventListener("input", () => {
    const q = globalSearchInput.value.trim();
    btnClearSearch.classList.toggle("hidden", !q);
    renderSearchResults(q);
  });

  btnClearSearch.addEventListener("click", () => {
    globalSearchInput.value = "";
    btnClearSearch.classList.add("hidden");
    searchResultsPanel.classList.add("hidden");
  });

  sectionFilter.addEventListener("change", () => {
    state.sectionFilter = sectionFilter.value;
    syncCurrentQuestionToFilter();
    renderQuiz();
  });

  statusFilter.addEventListener("change", () => {
    state.statusFilter = statusFilter.value;
    syncCurrentQuestionToFilter();
    renderQuiz();
  });

  btnModeSingle.addEventListener("click", () => {
    state.viewMode = "single";
    renderQuiz();
  });

  btnModeAll.addEventListener("click", () => {
    state.viewMode = "all";
    renderQuiz();
  });

  btnPrevQ.addEventListener("click", () => moveQuestion(-1));
  btnNextQ.addEventListener("click", () => moveQuestion(1));

  btnRetryWrong.addEventListener("click", () => {
    const exam = getCurrentExam();
    const prog = getExamProgress(exam.id);
    const wrongIds = exam.questions
      .filter((q) => prog.answers[q.id] && prog.answers[q.id] !== q.answer)
      .map((q) => q.id);
    if (!wrongIds.length) {
      alert("Bạn chưa có câu làm sai nào trong đề này!");
      return;
    }
    wrongIds.forEach((id) => delete prog.answers[id]);
    saveProgress();
    state.sectionFilter = "ALL";
    state.statusFilter = "unanswered";
    sectionFilter.value = "ALL";
    statusFilter.value = "unanswered";
    state.currentQuestionId = wrongIds[0];
    renderQuiz();
  });

  btnResetExam.addEventListener("click", () => {
    const exam = getCurrentExam();
    if (!confirm(`Làm lại toàn bộ ${exam.questionCount} câu của "${exam.shortTitle}"?`)) return;
    state.progress[exam.id] = { answers: {}, bookmarks: getExamProgress(exam.id).bookmarks };
    saveProgress();
    state.statusFilter = "all";
    statusFilter.value = "all";
    state.currentQuestionId = exam.questions[0]?.id || null;
    renderQuiz();
  });

  btnToggleNav?.addEventListener("click", () => {
    const isHidden = questionGrid.classList.toggle("hidden");
    btnToggleNav.textContent = isHidden ? "Mở rộng" : "Thu gọn";
  });

  document.addEventListener("keydown", (e) => {
    if (!state.currentExamId || state.viewMode !== "single") return;
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    const filtered = getFilteredQuestions();
    const cur = filtered.find((q) => q.id === state.currentQuestionId);
    if (!cur) return;

    const keyUpper = e.key.toUpperCase();
    const numMap = { "1": "A", "2": "B", "3": "C", "4": "D", "5": "E", "6": "F", "7": "G" };
    const chosen = cur.options[keyUpper] ? keyUpper : numMap[e.key];
    if (chosen && cur.options[chosen]) {
      e.preventDefault();
      selectAnswer(cur.id, chosen);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      moveQuestion(-1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      moveQuestion(1);
    }
  });
}

function goHome() {
  state.currentExamId = null;
  quizView.classList.add("hidden");
  homeView.classList.remove("hidden");
  btnBackHome.classList.add("hidden");
  renderHome();
}

function openExam(examId, targetQuestionId = null) {
  state.currentExamId = examId;
  state.sectionFilter = "ALL";
  state.statusFilter = "all";
  const exam = getCurrentExam();

  sectionFilter.innerHTML =
    `<option value="ALL">Tất cả phần (${exam.questionCount} câu)</option>` +
    exam.sections
      .map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`)
      .join("");
  statusFilter.value = "all";

  if (targetQuestionId) {
    state.currentQuestionId = targetQuestionId;
  } else {
    const prog = getExamProgress(exam.id);
    const firstUnanswered = exam.questions.find((q) => !prog.answers[q.id]);
    state.currentQuestionId = (firstUnanswered || exam.questions[0])?.id || null;
  }

  homeView.classList.add("hidden");
  quizView.classList.remove("hidden");
  btnBackHome.classList.remove("hidden");
  renderQuiz();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function getCurrentExam() {
  return state.data.exams.find((e) => e.id === state.currentExamId);
}

function renderHome() {
  let totalDone = 0;
  let totalCorrect = 0;

  for (const ex of state.data.exams) {
    const prog = getExamProgress(ex.id);
    for (const q of ex.questions) {
      const ans = prog.answers[q.id];
      if (ans) {
        totalDone++;
        if (ans === q.answer) totalCorrect++;
      }
    }
  }

  const acc = totalDone ? Math.round((totalCorrect / totalDone) * 100) : 0;
  globalStats.innerHTML = `
    <div class="stat-box"><strong>${state.data.totalExams}</strong><span>Bộ đề thi</span></div>
    <div class="stat-box"><strong>${totalDone}/${state.data.totalQuestions}</strong><span>Câu đã làm</span></div>
    <div class="stat-box"><strong>${acc}%</strong><span>Độ chính xác</span></div>
  `;

  examGrid.innerHTML = state.data.exams
    .map((ex) => {
      const prog = getExamProgress(ex.id);
      let done = 0;
      let correct = 0;
      for (const q of ex.questions) {
        if (prog.answers[q.id]) {
          done++;
          if (prog.answers[q.id] === q.answer) correct++;
        }
      }
      const pct = Math.round((done / ex.questionCount) * 100);
      const chips = ex.sections
        .map((s) => `<span class="chip">${escapeHtml(s.split(":")[0])}</span>`)
        .join("");

      return `
        <article class="card exam-card">
          <div class="exam-card-head">
            <h2>${escapeHtml(ex.title)}</h2>
            <span class="exam-badge">${escapeHtml(ex.badge)}</span>
          </div>
          ${ex.summary ? `<p class="exam-summary">${escapeHtml(ex.summary)}</p>` : ""}
          ${ex.tip ? `<p class="exam-tip">💡 <strong>Mẹo ôn thi:</strong> ${escapeHtml(ex.tip)}</p>` : ""}
          <div class="section-chips">${chips}</div>
          <div class="progress-wrap">
            <div class="progress-labels">
              <span>Tiến độ: <strong>${done}/${ex.questionCount}</strong> (${pct}%)</span>
              <span>Đúng: <strong>${correct}</strong>${done ? ` (${Math.round((correct / done) * 100)}%)` : ""}</span>
            </div>
            <div class="progress-bar">
              <div class="progress-fill" style="width: ${pct}%"></div>
            </div>
          </div>
          <div class="exam-card-actions">
            <button type="button" class="btn btn-primary" data-open-exam="${ex.id}">
              ${done > 0 && done < ex.questionCount ? "Tiếp tục làm bài →" : done === ex.questionCount ? "Xem lại đề →" : "Bắt đầu làm bài →"}
            </button>
            ${done > 0 ? `<button type="button" class="btn btn-outline" data-reset-exam="${ex.id}">Làm lại</button>` : ""}
          </div>
        </article>
      `;
    })
    .join("");

  examGrid.querySelectorAll("[data-open-exam]").forEach((btn) => {
    btn.addEventListener("click", () => openExam(btn.dataset.openExam));
  });
  examGrid.querySelectorAll("[data-reset-exam]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const ex = state.data.exams.find((e) => e.id === btn.dataset.resetExam);
      if (!confirm(`Xóa kết quả đã lưu của "${ex.shortTitle}"?`)) return;
      state.progress[ex.id] = { answers: {}, bookmarks: getExamProgress(ex.id).bookmarks };
      saveProgress();
      renderHome();
    });
  });
}

function renderSearchResults(query) {
  if (!query || query.length < 2) {
    searchResultsPanel.classList.add("hidden");
    searchResultsPanel.innerHTML = "";
    return;
  }
  const needle = query.toLowerCase();
  const matches = [];
  for (const ex of state.data.exams) {
    for (const q of ex.questions) {
      const hay = `${q.question} ${Object.values(q.options).join(" ")} ${q.explanation}`.toLowerCase();
      if (hay.includes(needle)) {
        matches.push({ exam: ex, q });
        if (matches.length >= 25) break;
      }
    }
    if (matches.length >= 25) break;
  }

  searchResultsPanel.classList.remove("hidden");
  if (!matches.length) {
    searchResultsPanel.innerHTML = `<div class="search-item">Không tìm thấy câu hỏi nào khớp với "${escapeHtml(query)}".</div>`;
    return;
  }
  searchResultsPanel.innerHTML = matches
    .map(
      ({ exam, q }) => `
      <div class="search-item" data-jump-exam="${exam.id}" data-jump-q="${q.id}">
        <div>
          <div class="search-item-title">Câu ${q.index}: ${escapeHtml(q.question.slice(0, 140))}${q.question.length > 140 ? "..." : ""}</div>
          <div class="search-item-meta">${escapeHtml(exam.shortTitle)} • ${escapeHtml(q.section)}</div>
        </div>
        <span class="exam-badge">Mở</span>
      </div>
    `
    )
    .join("");

  searchResultsPanel.querySelectorAll("[data-jump-exam]").forEach((el) => {
    el.addEventListener("click", () => {
      openExam(el.dataset.jumpExam, el.dataset.jumpQ);
    });
  });
}

function getFilteredQuestions() {
  const exam = getCurrentExam();
  const prog = getExamProgress(exam.id);
  return exam.questions.filter((q) => {
    if (state.sectionFilter !== "ALL" && q.section !== state.sectionFilter) return false;
    const ans = prog.answers[q.id];
    if (state.statusFilter === "unanswered" && ans) return false;
    if (state.statusFilter === "correct" && ans !== q.answer) return false;
    if (state.statusFilter === "wrong" && (!ans || ans === q.answer)) return false;
    if (state.statusFilter === "bookmarked" && !prog.bookmarks[q.id]) return false;
    return true;
  });
}

function syncCurrentQuestionToFilter() {
  const filtered = getFilteredQuestions();
  if (!filtered.some((q) => q.id === state.currentQuestionId)) {
    state.currentQuestionId = filtered[0]?.id || null;
  }
}

function moveQuestion(delta) {
  const filtered = getFilteredQuestions();
  if (!filtered.length) return;
  const idx = filtered.findIndex((q) => q.id === state.currentQuestionId);
  const nextIdx = Math.max(0, Math.min(filtered.length - 1, idx + delta));
  state.currentQuestionId = filtered[nextIdx].id;
  renderQuiz();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function selectAnswer(questionId, choice) {
  const exam = getCurrentExam();
  const prog = getExamProgress(exam.id);
  if (prog.answers[questionId]) return; // Instant grading locks once answered
  prog.answers[questionId] = choice;
  saveProgress();
  renderQuiz();
}

function toggleBookmark(questionId) {
  const exam = getCurrentExam();
  const prog = getExamProgress(exam.id);
  if (prog.bookmarks[questionId]) {
    delete prog.bookmarks[questionId];
  } else {
    prog.bookmarks[questionId] = true;
  }
  saveProgress();
  renderQuiz();
}

async function askGemmaExplain(questionId, followUp = "") {
  const exam = getCurrentExam();
  const q = exam.questions.find((item) => item.id === questionId);
  if (!q) return;
  const prog = getExamProgress(exam.id);

  state.aiCache[questionId] = { loading: true, reply: "", error: "" };
  renderQuiz();

  try {
    const resp = await fetch("/api/ai/explain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question: q.question,
        options: q.options,
        correctAnswer: q.answer,
        userAnswer: prog.answers[q.id] || null,
        existingExplanation: q.explanation,
        followUp: followUp.trim(),
      }),
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) {
      state.aiCache[questionId] = {
        loading: false,
        reply: "",
        error: data.error || "Không thể gọi Gemma 4 12B.",
      };
    } else {
      state.aiCache[questionId] = { loading: false, reply: data.reply, error: "" };
    }
  } catch (err) {
    state.aiCache[questionId] = {
      loading: false,
      reply: "",
      error: `Lỗi kết nối: ${err.message}`,
    };
  }
  renderQuiz();
}

function renderQuestionCard(q, prog) {
  const userAns = prog.answers[q.id];
  const isAnswered = Boolean(userAns);
  const isCorrect = isAnswered && userAns === q.answer;
  const isBookmarked = Boolean(prog.bookmarks[q.id]);
  const aiState = state.aiCache[q.id];

  // Split "Lưu ý:" out of explanation if present for visual highlight
  let mainExp = q.explanation || "";
  let noteExp = "";
  const noteIdx = mainExp.indexOf("Lưu ý:");
  if (noteIdx !== -1) {
    noteExp = mainExp.slice(noteIdx).trim();
    mainExp = mainExp.slice(0, noteIdx).trim();
  }

  const optionsHtml = Object.entries(q.options)
    .map(([key, text]) => {
      let cls = "option-btn";
      if (isAnswered) {
        if (key === q.answer) cls += " is-correct";
        else if (key === userAns) cls += " is-wrong";
      }
      return `
        <button type="button" class="${cls}" data-q="${q.id}" data-opt="${key}" ${isAnswered ? "disabled" : ""}>
          <span class="option-key">${key}</span>
          <span>${escapeHtml(text)}</span>
        </button>
      `;
    })
    .join("");

  const feedbackHtml = isAnswered
    ? `
      <div class="feedback-box">
        <div class="feedback-banner ${isCorrect ? "correct" : "wrong"}">
          <span>${isCorrect ? "✓ Chính xác!" : `✗ Chưa chính xác — Đáp án đúng là ${q.answer}`}</span>
          <span>Bạn chọn: ${userAns}</span>
        </div>
        <div class="explanation-body">
          <div class="explanation-label">Giải thích chi tiết</div>
          <p class="explanation-text">${escapeHtml(mainExp || "Chưa có giải thích.")}</p>
          ${noteExp ? `<div class="note-callout">${escapeHtml(noteExp)}</div>` : ""}
          ${
            IS_LOCAL_HOST
              ? `<div class="ai-assist">
            <div class="ai-assist-controls">
              <button type="button" class="btn btn-outline btn-sm" data-ai-explain="${q.id}" ${aiState?.loading ? "disabled" : ""}>
                ✨ ${aiState?.loading ? "Gemma 4 12B đang phân tích..." : "Hỏi Gemma 4 12B Local giải thích sâu hơn"}
              </button>
              <input
                type="text"
                class="ai-followup-input"
                data-ai-input="${q.id}"
                placeholder="Hoặc nhập câu hỏi thêm cho Gemma 4..."
              />
              <button type="button" class="btn btn-primary btn-sm" data-ai-send="${q.id}" ${aiState?.loading ? "disabled" : ""}>
                Gửi
              </button>
            </div>
            ${
              aiState?.error
                ? `<div class="note-callout">${escapeHtml(aiState.error)}</div>`
                : aiState?.reply
                ? `<div class="ai-reply-box"><div class="ai-reply-head">🤖 Trợ lý Gemma 4 12B Local</div>${escapeHtml(aiState.reply)}</div>`
                : ""
            }
          </div>`
              : ""
          }
        </div>
      </div>
    `
    : "";

  return `
    <article class="card question-card" id="card-${q.id}">
      <div class="question-head">
        <div class="question-badges">
          <span class="q-num-badge">Câu ${q.index}</span>
          <span class="q-sec-badge">${escapeHtml(q.subsection || q.section)}</span>
        </div>
        <button type="button" class="bookmark-btn ${isBookmarked ? "active" : ""}" data-bookmark="${q.id}" title="Đánh dấu câu hỏi">
          ${isBookmarked ? "★" : "☆"}
        </button>
      </div>
      <p class="question-text">${escapeHtml(q.question)}</p>
      <div class="options-list">${optionsHtml}</div>
      ${feedbackHtml}
    </article>
  `;
}

function renderQuiz() {
  const exam = getCurrentExam();
  const prog = getExamProgress(exam.id);
  const filtered = getFilteredQuestions();

  btnModeSingle.classList.toggle("active", state.viewMode === "single");
  btnModeAll.classList.toggle("active", state.viewMode === "all");

  let done = 0;
  let correct = 0;
  for (const q of exam.questions) {
    if (prog.answers[q.id]) {
      done++;
      if (prog.answers[q.id] === q.answer) correct++;
    }
  }

  quizExamMeta.textContent = `${exam.sourceFile} • ${exam.questionCount} câu`;
  quizExamTitle.textContent = exam.title;
  quizScorePill.textContent = `Đúng ${correct} / Đã làm ${done} / ${exam.questionCount} câu`;

  if (!filtered.length) {
    questionsContainer.innerHTML = `<div class="card empty-state">Không có câu hỏi nào phù hợp với bộ lọc hiện tại.</div>`;
    singleNav.classList.add("hidden");
  } else if (state.viewMode === "single") {
    syncCurrentQuestionToFilter();
    const idx = filtered.findIndex((q) => q.id === state.currentQuestionId);
    const cur = filtered[idx];
    questionsContainer.innerHTML = renderQuestionCard(cur, prog);
    singleNav.classList.remove("hidden");
    btnPrevQ.disabled = idx <= 0;
    btnNextQ.disabled = idx >= filtered.length - 1;
  } else {
    questionsContainer.innerHTML = filtered.map((q) => renderQuestionCard(q, prog)).join("");
    singleNav.classList.add("hidden");
  }

  // Bind question card events
  questionsContainer.querySelectorAll("[data-opt]").forEach((btn) => {
    btn.addEventListener("click", () => selectAnswer(btn.dataset.q, btn.dataset.opt));
  });
  questionsContainer.querySelectorAll("[data-bookmark]").forEach((btn) => {
    btn.addEventListener("click", () => toggleBookmark(btn.dataset.bookmark));
  });
  questionsContainer.querySelectorAll("[data-ai-explain]").forEach((btn) => {
    btn.addEventListener("click", () => askGemmaExplain(btn.dataset.aiExplain));
  });
  questionsContainer.querySelectorAll("[data-ai-send]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const qid = btn.dataset.aiSend;
      const input = questionsContainer.querySelector(`[data-ai-input="${qid}"]`);
      askGemmaExplain(qid, input?.value || "");
    });
  });

  // Render Navigator Grid
  questionGrid.innerHTML = exam.questions
    .map((q) => {
      const ans = prog.answers[q.id];
      const cls = ["q-grid-btn"];
      if (q.id === state.currentQuestionId) cls.push("current");
      if (ans) cls.push(ans === q.answer ? "correct" : "wrong");
      if (prog.bookmarks[q.id]) cls.push("bookmarked");
      return `<button type="button" class="${cls.join(" ")}" data-nav-q="${q.id}">${q.index}</button>`;
    })
    .join("");

  questionGrid.querySelectorAll("[data-nav-q]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const qid = btn.dataset.navQ;
      state.sectionFilter = "ALL";
      state.statusFilter = "all";
      sectionFilter.value = "ALL";
      statusFilter.value = "all";
      state.currentQuestionId = qid;
      renderQuiz();
      if (state.viewMode === "all") {
        document.getElementById(`card-${qid}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
      } else {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });
  });

  // Render Section Breakdown
  sectionBreakdown.innerHTML = exam.sections
    .map((sec) => {
      const qs = exam.questions.filter((q) => q.section === sec);
      const secDone = qs.filter((q) => prog.answers[q.id]).length;
      const secCorrect = qs.filter((q) => prog.answers[q.id] === q.answer).length;
      const pct = qs.length ? Math.round((secCorrect / qs.length) * 100) : 0;
      return `
        <div class="sec-row">
          <div class="sec-row-top">
            <span class="sec-row-name" title="${escapeHtml(sec)}">${escapeHtml(sec)}</span>
            <span class="sec-row-score">${secCorrect}/${secDone} (${qs.length})</span>
          </div>
          <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
        </div>
      `;
    })
    .join("");
}

init();
