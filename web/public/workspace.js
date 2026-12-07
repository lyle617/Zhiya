let knowledgeGraphLoading;
window.loadKnowledgeGraph=()=>knowledgeGraphLoading ||= (async()=>{
  for(const src of ['/vendor/cn-math-taxonomy/assets/vendor/cytoscape.min.js','/vendor/cn-math-taxonomy/assets/vendor/dagre.min.js','/vendor/cn-math-taxonomy/assets/vendor/cytoscape-dagre.js'])await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=src;script.onload=resolve;script.onerror=()=>reject(new Error('图谱资源暂不可用，仍可查看文字先修关系'));document.head.append(script);});
})().catch(error=>{knowledgeGraphLoading=null;throw error;});
window.__exam2pdfBootComplete = false;
    function reportBootError(reason) {
      if (window.__exam2pdfBootComplete) return;
      const detail = document.getElementById("renderFatalDetail");
      const panel = document.getElementById("renderFatal");
      if (!detail || !panel) return;
      console.error(reason);
      detail.textContent = String(reason || "页面加载未完成，请刷新重试").split("\n")[0].slice(0, 240);
      panel.hidden = false;
    }
    window.addEventListener("error", (event) => {
      if (event.target === window) reportBootError(event.error?.stack || event.message);
    });
    window.addEventListener("unhandledrejection", (event) => {
      const reason = event.reason;
      reportBootError(reason?.stack || reason?.message || reason);
    });
    const $ = (selector, root = document) => root.querySelector(selector);
    const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
    const screenInfo = {
      sHome: ["今天", ""],
      s0b: ["试卷", ""],
      s0c: ["试卷详情", "预览页面、拖动排序并打印试卷。"],
      s1b: ["拍照批阅", ""],
      s3: ["AI 批阅与核对", "核对作答图片、逐题标记并确认；确认后才会进入错题本与学情统计。"],
      s4: ["批阅报告", "查看确认后的逐题结果。"],
      s5: ["错题", ""],
      s6: ["练习", ""],
      s7: ["练习详情", ""],
      sGrowth: ["学情", ""],
      sSettings: ["设置", ""]
    };
    const navForScreen = { s0c: "s0b", s3: "s1b", s4: "s1b", s7: "s6" };
    // 顶部标签：试卷库归在「拍照批阅」下；孩子的练习从「今天」进入。
    const navHighlight = id => ({ s0b: "s1b", s0c: "s1b" })[id] || (id === "s7" && document.documentElement.dataset.lanRole === "child" ? "sHome" : navForScreen[id] || id);
    const SUBJECTS = ["数学", "语文", "英语", "物理", "化学", "生物", "历史", "地理", "政治", "科学"];
    const PAGE_SIZE = 10;
    function paginate(items, page) {
      const pageCount = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
      const safePage = Math.min(Math.max(1, page), pageCount);
      return { slice: items.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE), page: safePage, pageCount };
    }
    function paginationHtml(target, page, pageCount) {
      if (pageCount <= 1) return "";
      const go = (label, targetPage, disabled) => '<button class="btn small-btn" type="button" data-page-go="' + target + '" data-page="' + targetPage + '"' + (disabled ? " disabled" : "") + ">" + label + "</button>";
      const windowStart = Math.max(1, Math.min(page - 3, pageCount - 6));
      const windowEnd = Math.min(pageCount, windowStart + 6);
      const numbered = [];
      for (let p = windowStart; p <= windowEnd; p++) {
        numbered.push('<button class="btn small-btn' + (p === page ? " primary" : "") + '" type="button" data-page-go="' + target + '" data-page="' + p + '">' + p + "</button>");
      }
      return '<nav class="pager" aria-label="分页">' + go("«", 1, page === 1) + go("‹", page - 1, page === 1) + numbered.join("") + go("›", page + 1, page === pageCount) + go("»", pageCount, page === pageCount) + '<span class="muted small pager-info">第 ' + page + " / " + pageCount + ' 页</span></nav>';
    }
    function subjectOptions(selected) {
      const values = [...SUBJECTS];
      if (selected && !values.includes(selected)) values.unshift(selected);
      return '<option value="">未分类</option>' + values.map((s) => '<option' + (s === selected ? " selected" : "") + ">" + escapeHtml(s) + "</option>").join("");
    }
    function studentById(id) {
      return state.students.find((student) => student.id === id) || null;
    }
    // 作答记录优先显示名册姓名，其次是手机上传时填写的自由文本
    function answerStudentDisplay(answer) {
      const student = studentById(answer.studentId);
      return (student ? student.name : "") || answer.studentName || "";
    }
    const desktop = window.exam2pdfDesktop;
    if(!desktop?.isWeb)throw new Error("工作台加载未完成，请刷新页面重试");
    const studentFocus = new StudentFocus();
    const state = {
      posts: [],
      gradePages: [],
      answers: [],
      learningStats: null,
      trainingHistory: [],
      practiceHistoryLoaded: false,
      trainingAnswersViewed: false,
      currentAnswerId: null,
      currentAnswer: null,
      reviewDraft: [],
      reviewPreviewMode: false,
      reviewFilter: "all",
      reportFilter: "all",
      mistakeSelection: new Set(),
      visibleMistakeIds: [],
      postPage: 1,
      answerPage: 1,
      mistakePage: 1,
      reportPage: 1,
      trainingPage: 1,
      training: null,
      practiceDiagnosis: null,
      mistakeTopic: null,
      mistakes: [],
      aiSettings: null,
      students: [],
      activeStudentId: null,
      studentReady: false,
      currentPostId: null,
      toastTimer: null
    };
    const toastEl = $("#toast");
    function toast(message) {
      toastEl.textContent = message;
      toastEl.classList.add("show");
      clearTimeout(state.toastTimer);
      state.toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2400);
    }
    function escapeHtml(value) {
      return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]);
    }
    // 详情页嵌在列表页里：当前页面取最内层处于 active 的那个。
    function currentScreen() {
      const active = $$(".screen.active");
      return active[active.length - 1]?.id;
    }
    // 宽屏时列表和详情并排，列表里标出正在打开的那一条。
    function markOpenRecords() {
      const isOn = (id) => $("#" + id)?.classList.contains("active");
      const open = {
        answerList: isOn("s3") || isOn("s4") ? state.currentAnswerId : null,
        trainingHistory: isOn("s7") ? state.training?.id : null,
        postList: isOn("s0c") ? state.currentPostId : null
      };
      for (const [list, id] of Object.entries(open)) {
        $$("#" + list + " .post-card").forEach((card) => card.classList.toggle("is-open", Boolean(id) && Boolean(card.querySelector('[data-id="' + CSS.escape(String(id)) + '"]'))));
      }
    }
    function switchScreen(id, { focus = true } = {}) {
      if (!screenInfo[id]) return;
      if (["sSettings","s0b","s0c"].includes(id) && document.documentElement.dataset.lanRole !== "parent") id = "sHome";
      const notice = $("#lanConnection");
      if (notice.dataset.state === "download") {
        notice.hidden = true;
        notice.replaceChildren();
        delete notice.dataset.state;
      }
      if (id === "sGrowth") void window.CoachingWorkbench.loadGrowth();
      if (id === "s5" && !$("#mistakeTopicsPane").hidden) setTimeout(() => { void window.KnowledgeWorkspace.load(); }, 0);
      if (id === "s0c" && !activePost()) id = "s0b";
      if (["s3", "s4"].includes(id) && (!state.currentAnswer || state.currentAnswer.studentId !== state.activeStudentId)) id = "s1b";
      if (id === "s7" && (!state.training || state.training.studentId !== state.activeStudentId)) id = "s6";
      if (id === "s6" && document.documentElement.dataset.lanRole !== "parent") id = "sHome";
      if (id !== currentScreen()) {
        practiceNavigationVersion++;
        if(id!=="s6")practiceRecoverySource=null;
      }
      const parentId = navForScreen[id] || null;
      $$(".screen").forEach((screen) => {
        screen.classList.toggle("active", screen.id === id || screen.id === parentId);
        screen.toggleAttribute("data-detail-open", screen.id === parentId);
      });
      markOpenRecords();
      if (id === "s1b" || parentId === "s1b") void refreshAnswerStatuses();
      if (id === "s7") showDraftAnswers();
      const navId = navHighlight(id);
      $$(".nav-item").forEach((item) => {
        const active = item.dataset.screen === navId;
        item.classList.toggle("active", active);
        if (active) item.setAttribute("aria-current", "page"); else item.removeAttribute("aria-current");
      });
      const [title, description] = screenInfo[id];
      const childSubmission = document.documentElement.dataset.lanRole === "child" && ["s1b", "s3"].includes(id);
      const childRole = document.documentElement.dataset.lanRole === "child";
      $("#pageTitle").textContent = childSubmission ? "我的作答" : childRole && id === "sGrowth" ? "我的成长" : childRole && id === "s5" ? "错题再练" : title;
      $("#pageSubtitle").textContent = description;
      $("#pageSubtitle").hidden = !description;
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
      if (focus) {
        const heading = $(id === "s7" ? "#trainingDetailTitle" : "#pageTitle");
        heading.focus({ preventScroll: true });
        heading.scrollIntoView({ block: matchMedia("(max-width: 55rem)").matches ? "start" : "nearest", behavior: "instant" });
      }
    }
    function setPressed(group, key, value) {
      $$("[data-" + group + "]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset[key] === value)));
    }
    function setMistakeView(view) {
      setPressed("mistake-view", "mistakeView", view);
      $("#mistakeTopicsPane").hidden = view !== "topics";
      $("#mistakeQuestionsPane").hidden = view !== "questions";
      if (view === "topics") void window.KnowledgeWorkspace.load();
    }
    function setWorkflowStep(name, step) {
      const workflow = $('[data-pi-workflow="' + name + '"]');
      workflow.dataset.step = step;
      $$("li", workflow).forEach((item, index) => {
        if (index + 1 === step) item.setAttribute("aria-current", "step");
        else item.removeAttribute("aria-current");
      });
    }
    function matchesReviewFilter(result, filter) {
      if (filter === "pending") return result === "待核对";
      if (filter === "mistake") return ["部分正确","错误","未作答"].includes(result);
      return true;
    }
    function applyReviewFilter() {
      setPressed("review-filter", "reviewFilter", state.reviewFilter);
      let match = false;
      $$("#reviewQuestionList article[data-index]").forEach(card => {
        const savedResult = state.reviewDraft[Number(card.dataset.index)]?.result;
        const result = state.reviewPreviewMode ? savedResult : $('[data-field="result"]', card)?.value || savedResult;
        card.hidden = !matchesReviewFilter(result, state.reviewFilter);
        match ||= !card.hidden;
      });
      $("#reviewFilterEmpty").hidden = state.reviewFilter === "all" || match;
    }
    function showDialog(title, body) {
      $("#dialogTitle").textContent = title;
      $("#dialogBody").textContent = body;
      $("#genericDialog").showModal();
    }
    // 文本输入对话框：Electron 不支持 window.prompt，重命名统一走应用内弹窗
    function promptText(title, value, placeholder = "") {
      return new Promise((resolve) => {
        const dialog = $("#renameDialog");
        const input = $("#renameInput");
        $("#renameTitle").textContent = title;
        input.value = value || "";
        input.placeholder = placeholder;
        dialog.returnValue = "";
        $("#renameOk").onclick = () => dialog.close("ok");
        $("#renameCancel").onclick = () => dialog.close("cancel");
        input.onkeydown = (event) => {
          if (event.key === "Enter") { event.preventDefault(); dialog.close("ok"); }
        };
        dialog.onclose = () => {
          input.onkeydown = null;
          resolve(dialog.returnValue === "ok" ? input.value.trim() : null);
        };
        dialog.showModal();
        requestAnimationFrame(() => { input.focus(); input.select(); });
      });
    }
    function renderPosts() {
      const list = $("#postList");
      const query = $("#postSearch").value.trim().toLowerCase();
      const subjectValues = [...new Set(state.posts.map((post) => post.subject || "未分类"))].sort((a, b) => a.localeCompare(b, "zh-CN"));
      updateFilterOptions($("#postSubjectFilter"), "全部科目", subjectValues);
      const subjectFilter = $("#postSubjectFilter").value;
      const filteredPosts = state.posts.filter((post) => post.studentId === state.activeStudentId).filter((post) => {
        const matchesQuery = !query || (post.title + " " + (post.author || "") + " " + post.source).toLowerCase().includes(query);
        const matchesSubject = subjectFilter === "all" || (post.subject || "未分类") === subjectFilter;
        return matchesQuery && matchesSubject;
      });
      const paged = paginate(filteredPosts, state.postPage);
      $("#postPager").innerHTML = paginationHtml("post", paged.page, paged.pageCount);
      list.innerHTML = paged.slice.map((post) => {
        const cover = post.pageOrder?.[0];
        return (
        '<article class="surface post-card" data-post-id="' + escapeHtml(post.id) + '">' +
          '<div class="post-head">' +
            '<button class="post-open" type="button" data-action="open-post" data-id="' + escapeHtml(post.id) + '">' +
              (cover ? '<span class="paper-thumbnail"><img' + rotationStyle(postImageRotation(post, cover)) + ' src="' + escapeHtml(postImageUrl(post, cover)) + '" alt="" loading="lazy" decoding="async"></span>' : '') +
              '<span class="paper-identity"><strong>' + escapeHtml(post.title) + '</strong>' +
            '<span class="post-meta">' +  '<span class="pill">' + escapeHtml(post.subject || "未分类") + '</span><span>' + Number(post.pages || (post.pageOrder || []).length) + ' 张图</span>' + (post.missingImages ? '<span class="missing-count">原帖图片已采集 ' + Number(post.sourcePageCount == null ? (post.pages || 0) : post.sourcePageCount) + '/' + Number(post.expectedImages || 0) + ' 张，还缺 ' + post.missingImages + ' 张，可重试采集</span>' : '') + (post.supplementalImages ? '<span>另补充 ' + post.supplementalImages + ' 张本地图片</span>' : '') + '<span>' + escapeHtml(post.author || "") + '</span><span>' + escapeHtml(formatPostDate(post)) + '</span><span>来源：' + escapeHtml(post.source) + '</span></span>' +
            '</span></button>' +
            (document.documentElement.dataset.lanRole === "parent" ? '<div class="post-ops"><button class="btn small-btn" type="button" data-action="print-post" data-id="' + escapeHtml(post.id) + '">打印</button><button class="btn small-btn" type="button" data-action="rename-post" data-id="' + escapeHtml(post.id) + '">编辑</button><button class="btn danger small-btn" type="button" data-action="delete-post" data-id="' + escapeHtml(post.id) + '">删除</button></div>' : '') +
          '</div>' +
        '</article>'
        );
      }).join("");
      $("#postEmpty").hidden = filteredPosts.length > 0;
      if (!filteredPosts.length) {
        $("#postEmpty").innerHTML = state.posts.length
          ? "<strong>没有匹配的试卷</strong>换个关键词再试试。"
          : document.documentElement.dataset.lanRole === "child"
            ? "<strong>还没有试卷</strong>"
            : "<strong>还没有试卷</strong>选择「导入试卷」添加照片或 PDF。";
      }
      renderGradeLinkedPost();
    }
    function formatPostDate(post) {
      const raw = post.collectedAt || post.date;
      const date = new Date(raw || "");
      return Number.isNaN(date.getTime()) ? (raw || "") : date.toLocaleString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    }
    function postImageUrl(post, file) {
      return desktop.mediaUrl(post.id, file);
    }
    function postImageRotation(post, file) {
      const image = (post.images || []).find((item) => item.file === file);
      return (image && image.rotation) || 0;
    }
    function rotationStyle(deg) {
      const rot = ((Number(deg) || 0) % 360 + 360) % 360;
      return rot ? ' style="transform:rotate(' + rot + 'deg)"' : "";
    }
    function postPageItems(post) {
      return post.pageOrder.map((file, index) => ({ src: postImageUrl(post, file), label: post.title + " · 原卷第 " + (index + 1) + " 页", rotation: postImageRotation(post, file) }));
    }
    // 预览器旋转写回：试卷库页持久化为元数据（打印/导出按 rotation 转正），暂存页改内存、保存时烘焙
    function postRotateContext(post) {
      if (document.documentElement.dataset.lanRole === "child") return null;
      return { onRotate: (index, deg) => {
        const file = post.pageOrder[index];
        if (!file || typeof desktop?.rotatePostPage !== "function") return;
        void desktop.rotatePostPage(post.id, file, deg).then((saved) => {
          Object.assign(post, saved);
          if (state.currentPostId === post.id) renderPostDetail();
          renderPosts();
        }).catch((error) => toast("旋转保存失败：" + (error.message || "请重试")));
      } };
    }
    function gradeRotateContext() {
      return { onRotate: (index, deg) => {
        if (state.gradePages[index]) { state.gradePages[index].rotation = deg; renderPageGrid("grade"); }
      } };
    }
    function answerPageItems(answer) {
      return answer.pageOrder.map((file, index) => ({ src: postImageUrl(answer, file), label: answer.title + " · 作答第 " + (index + 1) + " 页" }));
    }
    function linkedPostOf(answer) {
      if (!answer || !answer.linkedPostId) return null;
      return state.posts.find((post) => post.id === answer.linkedPostId) || null;
    }
    // 原卷关联行：报告和批阅页共用；未关联时可直接选择试卷库中的原卷
    function renderLinkedPostRow(answer, containerId) {
      const row = $(containerId);
      if (!row || !answer) return;
      const post = linkedPostOf(answer);
      const editable = document.documentElement.dataset.lanRole === "parent";
      if (!editable && !post) { row.hidden = true; return; }
      const options = state.posts.filter((item) => (item.studentId || null) === (answer.studentId || null));
      let html = '<span class="muted small">原卷：</span>';
      if (post) {
        html += '<button class="btn small-btn" type="button" data-action="open-post-pages" data-id="' + escapeHtml(post.id) + '">查看「' + escapeHtml(post.title) + '」</button>' +
          (editable ? '<button class="btn ghost small-btn" type="button" data-action="unlink-post">取消关联</button>' : '');
      } else if (answer.linkedPostId) {
        html += '<span class="muted small">关联的原卷已被删除</span><button class="btn ghost small-btn" type="button" data-action="unlink-post">移除关联</button>';
      } else if (!options.length) {
        html += '<span class="muted small">可先将原卷导入试卷库。</span>';
      } else {
        html += '<select class="field select-post" aria-label="关联原卷">' +
          '<option value="">选择试卷库中的原卷…</option>' +
          options.map((item) => '<option value="' + escapeHtml(item.id) + '">' + escapeHtml(item.title) + '</option>').join("") +
          '</select><button class="btn small-btn" type="button" data-action="link-post">关联原卷</button>' +
          '<span class="muted small">关联后可在报告和错题本查看原始题目</span>';
      }
      row.innerHTML = html;
      row.hidden = false;
    }
    async function refreshCurrentAnswerViews() {
      if (!state.currentAnswerId || !desktop) return;
      state.currentAnswer = await desktop.getAnswer(state.currentAnswerId);
      if ($("#s3").classList.contains("active")) renderLinkedPostRow(state.currentAnswer, "#answerLinkRow");
      if ($("#s4").classList.contains("active")) renderReport(state.currentAnswer);
    }
    function activePost() {
      return state.posts.find((post) => post.id === state.currentPostId && post.studentId === state.activeStudentId);
    }
    function renderPostDetail() {
      const post = activePost();
      if (!post) return;
      const editable = document.documentElement.dataset.lanRole === "parent";
      desktop?.pinRecord?.("posts",post);
      if (!post.pageOrder) post.pageOrder = Array.from({ length: post.pages }, (_, index) => index + 1);
      post.pages = post.pageOrder.length;
      $("#postDetailTitle").textContent = post.title;
      $("#postDetailMeta").textContent = [
        post.author ? "作者：" + post.author : "",
        post.sourceUrl ? "来源：小红书" : "来源：" + (post.source || "本地导入"),
        post.missingImages ? "小红书图片已采集 " + Number(post.sourcePageCount == null ? post.pages : post.sourcePageCount) + "/" + post.expectedImages + " 张，还缺 " + post.missingImages + " 张" : "",
        post.removedImages > 0 ? "已移除 " + post.removedImages + " 页（原文件保留，可恢复）" : "",
        post.supplementalImages ? "另补充 " + post.supplementalImages + " 张本地图片" : "",
        formatPostDate(post),
        editable ? "用前移、后移按钮调整页序" : ""
      ].filter(Boolean).join(" · ");
      $("#postPageCount").textContent = post.pages + " 页";
      const subjectSelect = $("#postSubject");
      if (subjectSelect) {
        subjectSelect.innerHTML = subjectOptions(post.subject || "");
        subjectSelect.value = post.subject || "";
      }
      const resetOrderBtn = $("#resetPostOrderBtn");
      if (resetOrderBtn) {
        resetOrderBtn.hidden = !(editable && post.images && post.removedImages > 0);
        resetOrderBtn.textContent = "恢复已移除的 " + post.removedImages + " 页";
      }
      $("#postPages").innerHTML = post.pageOrder.length ? post.pageOrder.map((page, index) => (
        '<div class="page-item">' +
          '<article class="page-tile" draggable="' + editable + '" data-index="' + index + '" aria-label="第 ' + (index + 1) + ' 页">' +
            '<span class="page-drag-hint" data-reorder-handle aria-hidden="true" title="按住并拖动调整顺序">⠿</span>' +
            (editable ? '<button class="page-tile-remove" type="button" data-action="delete-post-page" data-index="' + index + '" aria-label="移除第 ' + (index + 1) + ' 页" title="移除本页">✕</button>' : '') +
            '<button class="page-preview" type="button" data-action="preview-page" data-index="' + index + '">' +
              (typeof page === "string" && post.images ? '<img' + rotationStyle(postImageRotation(post, page)) + ' src="' + escapeHtml(postImageUrl(post, page)) + '" alt="试卷第 ' + (index + 1) + ' 页" loading="lazy">' : '试卷页面 ' + page) +
            '</button>' +
          '</article>' +
          '<div class="page-caption"><strong>' + (index + 1) + '</strong></div>' +
        '</div>'
      )).join("") : '<div class="empty"><strong>这份帖子没有可打印的图片</strong>可重新采集，或移除空记录。</div>';
    }
    function renderPageGrid(kind) {
      const pages = state[kind + "Pages"];
      const target = $("#" + kind + "Pages");
      const count = $("#" + kind + "PageCount");
      if (count) count.textContent = pages.length + " 页";
      target.innerHTML = pages.map((page, index) => (
        '<div class="page-item">' +
          '<article class="page-tile" data-index="' + index + '">' +
            '<span class="page-drag-hint" aria-hidden="true">⠿</span>' +
            '<button class="page-tile-remove" type="button" data-action="delete-page" data-kind="' + kind + '" data-index="' + index + '" aria-label="移除第 ' + (index + 1) + ' 页" title="移除本页">✕</button>' +
            '<button class="page-preview" type="button" data-action="preview-page" data-kind="' + kind + '" data-index="' + index + '">' +
              (kind === "grade" && page && page.base64 ? '<img' + rotationStyle(page.rotation) + ' src="data:' + escapeHtml(page.mime) + ';base64,' + page.base64 + '" alt="学生作答第 ' + (index + 1) + ' 页" loading="lazy">' : '页面 ' + (page && page.name ? escapeHtml(page.name) : page)) +
            '</button>' +
          '</article>' +
          '<div class="page-caption"><strong>' + (index + 1) + '</strong></div>' +
        '</div>'
      )).join("");
      if (kind === "grade") updateGradeImportVisibility();
    }
    function updateGradeImportVisibility() {
      const hasPages = state.gradePages.length > 0;
      const importArea = $("#gradeImportArea");
      const editorArea = $("#gradeEditorArea");
      if (importArea) importArea.hidden = hasPages;
      if (editorArea) editorArea.hidden = !hasPages;
    }
    function moveItem(items, index, direction) {
      const next = index + direction;
      if (next < 0 || next >= items.length) return false;
      [items[index], items[next]] = [items[next], items[index]];
      return true;
    }
    function reorderPostPages(from, to) {
      const post = activePost();
      if (!post) return;
      const order = post.pageOrder || (post.pageOrder = Array.from({ length: post.pages }, (_, i) => i + 1));
      if (!window.exam2pdfPageReorder.moveArrayItem(order, from, to)) return;
      renderPostDetail();
      persistPostOrder(post);
      toast("页面顺序已调整");
    }
    function reorderAnswerPages(from, to) {
      if (!state.currentAnswer) return;
      const order = state.currentAnswer.pageOrder.slice();
      if (!window.exam2pdfPageReorder.moveArrayItem(order, from, to)) return;
      void persistAnswerOrder(order);
    }
    function childPhotoStatus(answer) {
      return ({processing:"AI 正在看作答",awaiting_parent:"等家长确认",needs_parent:"等家长处理",confirmed:"家长已确认",submitted:"照片已交，等家长批阅"})[answer?.childReviewState] || "照片已交，等家长批阅";
    }
    function renderAnswers() {
      const list = $("#answerList");
      const subjectValues = [...new Set(state.answers.map((answer) => answer.subject || "未分类"))].sort((a, b) => a.localeCompare(b, "zh-CN"));
      updateFilterOptions($("#answerSubjectFilter"), "全部科目", subjectValues);
      const subjectFilter = $("#answerSubjectFilter").value;
      const filtered = state.answers.filter((answer) => answer.studentId === state.activeStudentId).filter((answer) => subjectFilter === "all" || (answer.subject || "未分类") === subjectFilter);
      const paged = paginate(filtered, state.answerPage);
      $("#answerPager").innerHTML = paginationHtml("answer", paged.page, paged.pageCount);
      list.innerHTML = paged.slice.map((answer) => {
        const action = answer.reviewStatus === "confirmed" ? "open-answer-report" : "open-answer-review";
        const parent = document.documentElement.dataset.lanRole === "parent";
        const reviewButton = parent
          ? '<button class="btn small-btn ' + (answer.reviewStatus === "confirmed" ? "" : "primary") + '" type="button" data-action="' + action + '-shortcut" data-id="' + escapeHtml(answer.id) + '"' + (answer.reviewStatus === "confirmed" ? "" : ' data-answer-review-state data-default-label="' + (answer.reviewStatus === "draft" ? "继续核对" : "去批阅") + '"') + '>' + (answer.reviewStatus === "confirmed" ? "查看报告" : answer.reviewStatus === "draft" ? "继续核对" : "去批阅") + '</button>'
          : '<span class="pill ' + (answer.reviewStatus === "confirmed" ? "green" : "amber") + '">' + childPhotoStatus(answer) + '</span>';
        return '<article class="surface post-card"><div class="post-head"><button class="post-open" type="button" data-action="' + action + '" data-id="' + escapeHtml(answer.id) + '"><strong>' + escapeHtml(answer.title) + '</strong><span class="post-meta">' + '<span class="pill">' + escapeHtml(answer.subject || "未分类") + '</span><span>' + answer.pages + ' 张作答</span>' + (linkedPostOf(answer) ? '<span>原卷：' + escapeHtml(linkedPostOf(answer).title) + '</span>' : '') + '<span>' + escapeHtml(formatPostDate(answer)) + '</span></span></button><div class="post-ops">' + reviewButton + '<button class="btn small-btn" type="button" data-action="rename-answer" data-id="' + escapeHtml(answer.id) + '">编辑</button><button class="btn danger small-btn" type="button" data-action="delete-answer" data-id="' + escapeHtml(answer.id) + '">删除</button></div></div></article>';
      }).join("");
      $("#answerEmpty").hidden = filtered.length > 0;
      markOpenRecords();
      renderGradeLinkedPost();
      void refreshAnswerStatuses();
    }
    let refreshingAnswerStatuses = false;
    async function refreshAnswerStatuses() {
      if (refreshingAnswerStatuses || document.hidden || !$("#s1b").classList.contains("active")) return;
      const buttons = $$("#answerList [data-answer-review-state]");
      if (!buttons.length) return;
      const ticket = studentFocus.ticket();
      refreshingAnswerStatuses = true;
      try {
        const statuses = await desktop.getAnswerReviewStatuses(buttons.map(button => button.dataset.id));
        if (!studentFocus.accepts(ticket)) return;
        const labels = { pending: "AI 批阅中", complete: "查看 AI 草稿", failed: "查看批阅状态" };
        for (const button of buttons) {
          if (!button.isConnected) continue;
          const label = labels[statuses[button.dataset.id]] || button.dataset.defaultLabel;
          if (button.textContent !== label) button.textContent = label;
        }
      } catch {
        // A connection interruption does not prevent opening the record.
      } finally { refreshingAnswerStatuses = false; }
    }
    setInterval(refreshAnswerStatuses, 3000);
    document.addEventListener("visibilitychange", refreshAnswerStatuses);
    async function loadAnswers() {
      const ticket = studentFocus.ticket();
      if (!desktop) { renderAnswers(); return; }
      try {
        const [answers, stats] = await Promise.all([desktop.listAnswers(), desktop.getLearningStats()]);
        if (!studentFocus.accepts(ticket)) return;
        state.answers = answers.filter(record => record.studentId === state.activeStudentId);
        state.learningStats = stats;
        state.mistakes = state.learningStats.mistakes;
        pruneMistakeSelection();
        renderAnswers();
        renderMistakes();
        renderTrainingHistory();
      } catch (error) {
        console.error("Unable to load answer records:", error);
        toast("读取作答记录失败：" + (error.message || "请重试"));
      } finally {
        renderHome();
      }
    }
    function renderReviewPages(answer) {
      const editable = document.documentElement.dataset.lanRole === "parent";
      const resetBtn = $("#resetAnswerOrderBtn");
      if (resetBtn) {
        resetBtn.hidden = !(editable && answer.removedImages > 0);
        resetBtn.textContent = answer.removedImages > 0 ? "恢复已移除的 " + answer.removedImages + " 页" : "";
      }
      const pages = $("#reviewPages");
      pages.innerHTML = answer.pageOrder.map((file, index) => (
        '<div class="page-item">' +
          '<article class="page-tile answer-page-tile" draggable="' + editable + '" data-index="' + index + '">' +
            '<span class="page-drag-hint" data-reorder-handle aria-hidden="true" title="按住并拖动调整顺序">⠿</span>' +
            (editable ? '<button class="page-tile-remove" type="button" data-action="remove-answer-page" data-index="' + index + '" aria-label="移除第 ' + (index + 1) + ' 页" title="移除本页">✕</button>' : '') +
            '<button class="page-preview" type="button" data-action="preview-answer-page" data-index="' + index + '"><img src="' + escapeHtml(postImageUrl(answer, file)) + '" alt="学生作答第 ' + (index + 1) + ' 页" loading="lazy"></button>' +
          '</article>' +
          '<div class="page-caption"><strong>' + (index + 1) + '</strong></div>' +
        '</div>'
      )).join("") || '<div class="empty"><strong>作答记录中没有图片</strong>返回作答页重新导入。</div>';
    }
    function updateReviewPendingCount() {
      const pending=state.reviewDraft.filter(question=>question.result==="待核对").length;
      const notice=$("#reviewPendingCount");
      notice.hidden=!pending;
      notice.textContent=pending?pending+" 题待核对，暂不计入学情":"";
    }
    function renderReviewQuestions() {
      updateReviewPendingCount();
      setWorkflowStep("review", state.reviewDraft.length ? 2 : 1);
      $("#aiReviewButton").textContent = state.reviewDraft.length ? "重新批阅" : "AI 批阅";
      if (state.reviewPreviewMode && state.reviewDraft.length) { renderReviewPreview(); return; }
      const results = ["正确", "部分正确", "错误", "未作答", "待核对"];
      const errors = ["概念", "计算", "审题", "方法", "其他"];
      $("#reviewQuestionList").innerHTML = state.reviewDraft.map((question, index) => (
        '<article class="review-question" data-index="' + index + '"><div class="review-question-header"><strong>题目 ' + (index + 1) + '</strong><button class="btn ghost small-btn" type="button" data-action="remove-review-question" data-index="' + index + '">移除题目</button></div><div class="review-fields">' +
          '<label>题号<input class="field" data-field="questionNo" value="' + escapeHtml(question.questionNo || String(index + 1)) + '"></label>' +
          '<label>判定结果<select data-field="result">' + results.map((result) => '<option' + (question.result === result ? ' selected' : '') + '>' + result + '</option>').join("") + '</select></label>' +
          '<label>错因<select data-field="errorType">' + errors.map((error) => '<option' + (question.errorType === error ? ' selected' : '') + '>' + error + '</option>').join("") + '</select></label>' +
          '<label class="wide">知识点（逗号分隔）<input class="field" data-field="knowledgePoints" value="' + escapeHtml((question.knowledgePoints || []).join("，")) + '"></label>' +
          '<label class="wide">原始题干<textarea data-field="questionText" maxlength="3000">' + escapeHtml(question.questionText || "") + '</textarea></label>' +
          '<label class="wide">学生作答摘要<textarea data-field="studentAnswer">' + escapeHtml(question.studentAnswer || "") + '</textarea></label>' +
          '<label class="wide">正确答案<textarea data-field="correctAnswer">' + escapeHtml(question.correctAnswer || "") + '</textarea></label>' +
          '<label class="wide">解题说明<textarea data-field="solutionSummary">' + escapeHtml(question.solutionSummary || "") + '</textarea></label>' +
        '</div>' + reviewTextbookLinks(question) + '</article>'
      )).join("");
      applyReviewFilter();
    }
    function setReviewPreviewMode(mode) {
      state.reviewPreviewMode = mode;
      $("#reviewPreviewToggle").textContent = mode ? "返回编辑" : "预览公式";
    }
    function reviewStem(question) {
      return question.questionText ? '<p><span class="muted small">原始题干：</span><span class="review-stem-text">' +
        renderHighlight(question.questionText) + '</span></p>' : '';
    }
    function reportOriginalAnswer(question) {
      if (question.result === "待核对") return "";
      const original = question.studentAnswer?.trim();
      const fallback = question.result === "未作答" ? "未作答" : "未记录，可查看作答原页";
      return '<p><span class="muted small">原始作答：</span>' +
        (original ? renderHighlight(original) : '<span class="muted">' + fallback + '</span>') + '</p>';
    }
    function reviewTextbookLinks(question) {
      if (document.documentElement.dataset.lanRole === "child" || !Array.isArray(question.textbookRefs)) return "";
      const labels = {source:"作答原题页", answer:"同版参考答案页", related:"相关学习页"};
      const links = question.textbookRefs.filter(ref => ref && Object.hasOwn(labels, ref.relation) &&
        /^[a-f0-9]{64}$/.test(ref.bookId) && Number.isSafeInteger(ref.pdfPage) && ref.pdfPage > 0).map(ref => {
        const description = [ref.title, ref.unit, ref.printedPage ? "印刷第 " + ref.printedPage + " 页" : "", "PDF 第 " + ref.pdfPage + " 页", ref.itemNo ? "第 " + ref.itemNo + " 题" : ""].filter(Boolean).join(" · ");
        const label = ref.relation === 'source' && ref.via === 'linked' ? '关联原卷题页' : labels[ref.relation];
        const usage = ref.grading === 'used' ? ' · 本次评分已参考' :
          ref.grading === 'unused' ? ' · 本次评分未参考配套答案' : '';
        return '<p class="small"><span class="muted">' + label + '　</span><a href="/api/textbooks/' + ref.bookId +
          '/pages/' + ref.pdfPage + '" target="_blank" rel="noopener">' + escapeHtml(description) + '</a>' + usage + '</p>';
      });
      return links.join("") || '<p class="muted small">暂无匹配的教材页</p>';
    }
    function pendingReviewEditor(question,index) {
      const fieldLabel=(label,field)=>'<span id="review-'+index+'-'+field+'">'+label+'</span>';
      const attrs=field=>' data-field="'+field+'" aria-labelledby="review-'+index+'-'+field+'"';
      const input=(label,field,value,limit)=>'<label>'+fieldLabel(label,field)+'<textarea'+attrs(field)+
        ' maxlength="'+limit+'" rows="2">'+escapeHtml(value||"")+'</textarea></label>';
      const page=Number(question.questionNo?.match(/^(\d+)[-–—]/)?.[1]);
      const pageCount=state.currentAnswer?.pageOrder?.length||0;
      const sourcePage=page>=1&&page<=pageCount?page:pageCount===1?1:0;
      const source=pageCount?'<div class="toolbar"><button type="button" class="btn small-btn" data-action="open-answer-pages" data-index="'+
        Math.max(0,sourcePage-1)+'">'+(sourcePage?'查看作答原页 · 第 '+sourcePage+' 页':'查看作答原页')+'</button></div>':'';
      return '<details class="review-resolution"><summary>核对本题</summary><div class="review-resolution-fields">'+source+
        '<label>'+fieldLabel("判定","result")+'<select'+attrs("result")+'><option value="">请选择</option>'+
        ["正确","部分正确","错误","未作答"].map(result=>'<option>'+result+'</option>').join("")+'</select></label>'+
        '<label>'+fieldLabel("错因","errorType")+'<select'+attrs("errorType")+'>'+["概念","计算","审题","方法","其他"].map(error=>
          '<option'+(error===(question.errorType||"其他")?' selected':'')+'>'+error+'</option>').join("")+'</select></label>'+
        input("原始题干","questionText",question.questionText,3000)+
        input("学生作答","studentAnswer",question.studentAnswer,1000)+
        input("正确答案","correctAnswer",question.correctAnswer,1000)+
        input("解题说明（选填）","solutionSummary","",2000)+
        '<p class="review-resolution-status muted small" role="status" hidden></p>'+
        '<div class="toolbar"><button class="btn primary small-btn" type="button" data-action="resolve-review">应用判定</button></div></div></details>';
    }
    function reviewPreviewCard(question,index) {
      return (
        '<article class="review-question" data-index="' + index + '"><div class="review-question-header"><strong tabindex="-1">题目 ' + escapeHtml(question.questionNo || String(index + 1)) + '</strong><span class="pill ' + (question.result === "正确" ? "green" : "amber") + '">' + escapeHtml(question.result) + '</span></div>' +
          '<div class="review-preview-body">' +
            (reviewStem(question) || '<p class="muted small">未记录原始题干</p>') +
            reviewTextbookLinks(question) +
            '<p><span class="muted small">学生作答：</span>' + (renderHighlight(question.studentAnswer) || '<span class="muted">（空）</span>') + '</p>' +
            '<p><span class="muted small">正确答案：</span>' + (renderHighlight(question.correctAnswer) || '<span class="muted">（空）</span>') + '</p>' +
            '<p><span class="muted small solution-caption">解题说明</span>' + (renderSolution(question.solutionSummary) || '<span class="muted">（空）</span>') + '</p>' +
            ((question.knowledgePoints || []).length ? '<div class="tag-list">' + question.knowledgePoints.map((tag) => '<span class="tag">' + escapeHtml(tag) + '</span>').join("") + '</div>' : '') +
          '</div>'+(question.result==="待核对"?pendingReviewEditor(question,index):'')+'</article>'
      );
    }
    function renderReviewPreview() {
      $("#reviewQuestionList").innerHTML = state.reviewDraft.map(reviewPreviewCard).join("") ||
        '<div class="empty"><strong>还没有题目</strong>点「返回编辑」添加题目。</div>';
      renderMathIn($("#reviewQuestionList"));
      applyReviewFilter();
    }
    function resolvePendingReview(button) {
      const card=button.closest(".review-question"),index=Number(card.dataset.index),previous=state.reviewDraft[index];
      if(!previous||previous.result!=="待核对")return;
      const input=field=>$('[data-field="'+field+'"]',card);
      const result=input("result").value,correctAnswer=input("correctAnswer").value.trim();
      const status=$(".review-resolution-status",card);
      if(!result||!correctAnswer){
        status.textContent=result?"请填写正确答案":"请选择判定";
        status.hidden=false;
        input(result?"correctAnswer":"result").focus();
        return;
      }
      state.reviewDraft[index]={...previous,result,correctAnswer,errorType:input("errorType").value,
        questionText:input("questionText").value.trim(),studentAnswer:input("studentAnswer").value.trim(),
        solutionSummary:input("solutionSummary").value.trim()};
      if (window.KnowledgeRender.normalizedStem(state.reviewDraft[index].questionText) !== window.KnowledgeRender.normalizedStem(previous.questionText)) delete state.reviewDraft[index].textbookRefs;
      card.outerHTML=reviewPreviewCard(state.reviewDraft[index],index);
      applyReviewFilter();
      updateReviewPendingCount();
      const updated=$('#reviewQuestionList [data-index="'+index+'"]');
      renderMathIn(updated);
      $(".review-question-header strong",updated)?.focus({preventScroll:true});
    }
    let reviewOpenVersion = 0;
    let reviewWatcher = null;
    let reviewCandidate = null;
    let unconfirmedReviewRequest = null;
    function reviewAnswerIsOpen(answer) {
      return currentScreen() === "s3" && state.currentAnswerId === answer.id &&
        state.currentAnswer?._snapshot === answer._snapshot && state.activeStudentId === answer.studentId;
    }
    function reviewEditSnapshot() {
      if(!state.reviewPreviewMode)return JSON.stringify(collectReviewQuestions());
      const inlineValues=$$("#reviewQuestionList .review-resolution [data-field]").map(field=>field.value);
      return JSON.stringify([state.reviewDraft,inlineValues]);
    }
    function clearReviewRecovery() {
      reviewWatcher = null;
      reviewCandidate = null;
      $("#loadAiReviewDraft").hidden = true;
      $("#aiReviewButton").disabled = false;
      window.PiWorkspace?.clear("review");
    }
    function applyAiReviewDraft(draft) {
      const previousMastery = new Map((state.reviewDraft || []).map(item => [item.questionNo, Boolean(item.mastered)]));
      state.reviewDraft = draft.review.map(item => ({ ...item, mastered: previousMastery.get(item.questionNo) || false }));
      setReviewPreviewMode(true);
      renderReviewQuestions();
      reviewCandidate = null;
      $("#loadAiReviewDraft").hidden = true;
    }
    function showReviewJobError(answer, error) {
      window.PiWorkspace.paintReviewJob({ state:"failed", message:error.message }, answer.pages);
      $("#aiReviewButton").disabled = false;
      $("#aiReviewButton").textContent = state.reviewDraft.length ? "重新批阅" : "AI 批阅";
    }
    async function watchAnswerReview(answer, { requestId, replace = false, editSnapshot = reviewEditSnapshot(), initialJob } = {}) {
      if (!desktop?.getAnswerReviewJob || document.documentElement.dataset.lanRole !== "parent") return;
      const watch = {};
      reviewWatcher = watch;
      const button = $("#aiReviewButton");
      let observedJob = initialJob;
      const isCurrent = () => reviewWatcher === watch && reviewAnswerIsOpen(answer);
      while (isCurrent()) {
        try {
          const { answerSnapshot, job, draft } = await desktop.getAnswerReviewJob(answer.id, requestId);
          if (!isCurrent()) return;
          if (answerSnapshot !== answer._snapshot || (!job && observedJob)) {
            showReviewJobError(answer, new Error("作答或关联原卷已更新，请重新打开。"));
            return;
          }
          if (!job) {
            if (requestId) showReviewJobError(answer, new Error("尚未收到批阅请求，请重新发起。"));
            return;
          }
          observedJob = job;
          if (unconfirmedReviewRequest?.requestId === requestId) unconfirmedReviewRequest = null;
          window.PiWorkspace.paintReviewJob(job, answer.pages, draft);
          if (job.state !== "pending") {
            if (draft) {
              const canApply = replace ? job.state === "complete" : !answer.review?.length;
              if (canApply && reviewEditSnapshot() === editSnapshot) applyAiReviewDraft(draft);
              else {
                reviewCandidate = { answer, draft };
                $("#loadAiReviewDraft").hidden = false;
              }
            }
            button.disabled = false;
            button.textContent = state.reviewDraft.length || draft ? "重新批阅" : "AI 批阅";
            return;
          }
          button.disabled = true;
          button.textContent = "AI 批阅中";
        } catch (error) {
          if (!isCurrent()) return;
          if (error.status || (!observedJob && !requestId)) {
            if (observedJob || requestId) showReviewJobError(answer, error);
            return;
          }
          window.PiWorkspace.paintReviewJob({ ...observedJob, state:"pending", message:"正在重新连接，确认批阅进度" }, answer.pages);
        }
        await new Promise(resolve => setTimeout(resolve, document.hidden ? 5000 : 1500));
      }
    }
    async function openAnswer(id) {
      clearReviewRecovery();
      if (!desktop) { toast("操作暂不可用，请刷新后重试"); return; }
      const openVersion = ++reviewOpenVersion, ticket = studentFocus.ticket();
      try {
        await loadTrainingHistory();
        const answer = await desktop.getAnswer(id);
        if (openVersion !== reviewOpenVersion || !studentFocus.accepts(ticket) || answer.studentId !== state.activeStudentId) return;
        state.currentAnswerId = answer.id;
        state.currentAnswer = answer;
        desktop?.pinRecord?.("answers",answer);
        state.reviewDraft = answer.review || [];
        state.reviewFilter = "all";
        setReviewPreviewMode(state.reviewDraft.length > 0);
        $("#answerSubject").innerHTML = subjectOptions(answer.subject || "");
        $("#answerSubject").value = answer.subject || "";
        $("#reviewAnswerTitle").textContent = answer.title;
        $("#childSubmissionStatus").textContent = window.ChildHome.status(answer);
        $("#reviewAnswerMeta").textContent = [answerStudentDisplay(answer) ? "学生：" + answerStudentDisplay(answer) : "", answer.pages + " 张作答", formatPostDate(answer)].filter(Boolean).join(" · ");
        renderLinkedPostRow(answer, "#answerLinkRow");
        const trainingSelect = $("#answerTraining");
        trainingSelect.innerHTML = '<option value="">不关联训练</option>' + state.trainingHistory.filter((training) => training.status === "approved").map((training) => '<option value="' + escapeHtml(training.id) + '">' + escapeHtml(training.topic) + ' · ' + escapeHtml(formatPostDate({ collectedAt: training.createdAt })) + '</option>').join("");
        trainingSelect.value = answer.trainingId || "";
        renderReviewPages(answer);
        renderReviewQuestions();
        switchScreen("s3");
        void watchAnswerReview(answer);
      } catch (error) { toast("打开作答记录失败：" + (error.message || "请重试")); }
    }
    async function openAnswerReport(id, questionNo, citedPrompt, questionKey) {
      if (!desktop) { toast("操作暂不可用，请刷新后重试"); return; }
      const openVersion = ++reviewOpenVersion;
      try {
        await loadTrainingHistory();
        const answer = await desktop.getAnswer(id);
        if (openVersion !== reviewOpenVersion) return;
        if (answer.reviewStatus !== "confirmed") { if (questionNo) toast("这道题正在重新批阅"); else await openAnswer(id); return; }
        if (answer.studentId !== state.activeStudentId) return;
        const index = questionNo ? answer.review.findIndex(q => {
          const follow = q.childCorrection?.followUp;
          const prompt = follow && follow.key === questionKey ? follow.prompt : q.questionText || q.prompt || q.question || "";
          return q.questionNo === questionNo && (!citedPrompt || prompt.slice(0,100) === citedPrompt);
        }) : -1;
        if (questionNo && index < 0) { toast("这道题的批阅已变化，请在周报中核对原记录"); return; }
        state.currentAnswerId = answer.id;
        state.currentAnswer = answer;
        desktop?.pinRecord?.("answers",answer);
        state.reportPage = index < 0 ? 1 : Math.floor(index / PAGE_SIZE) + 1;
        state.reportFilter = "all";
        renderReport(answer);
        switchScreen("s4");
        if (index >= 0) $("#reportQuestions").children[index % PAGE_SIZE]?.focus();
      } catch (error) { toast("读取批阅报告失败：" + (error.message || "请重试")); }
    }
    function renderReport(answer) {
      if (!answer || answer.studentId !== state.activeStudentId) return;
      state.currentAnswerId = answer.id;
      if (answer.studentId !== state.activeStudentId) return;
      state.currentAnswer = answer;
      const review = Array.isArray(answer.review) ? answer.review : [];
      const linkedTraining = state.trainingHistory.find((training) => training.id === answer.trainingId);
      const filtered = review.filter(question => matchesReviewFilter(question.result, state.reportFilter));
      const paged = paginate(filtered, state.reportPage);
      setPressed("report-filter", "reportFilter", state.reportFilter);
      setWorkflowStep("report", 3);
      state.reportPage = paged.page;
      const counts = { "正确": 0, "部分正确": 0, "错误": 0, "未作答": 0 };
      review.forEach((question) => { if (Object.hasOwn(counts, question.result)) counts[question.result]++; });
      const pending = review.filter(question => question.result === "待核对").length;
      const mistakes = counts["部分正确"] + counts["错误"] + counts["未作答"];
      $("#reportTitle").textContent = answer.title + " · 批阅报告";
      $("#reportMeta").textContent = [answerStudentDisplay(answer) ? "学生：" + answerStudentDisplay(answer) : "", answer.autoFeedback ? "逐题反馈" : "已由家长确认", linkedTraining ? "关联训练：" + linkedTraining.topic : "", formatPostDate(answer)].filter(Boolean).join(" · ");
      renderLinkedPostRow(answer, "#reportLinkRow");
      $("#reportSummary").textContent = "正确 " + counts["正确"] + " 题 · 部分正确 " + counts["部分正确"] + " 题 · 错误 " + counts["错误"] + " 题 · 未作答 " + counts["未作答"] + " 题" + (pending ? " · 待核对 " + pending + " 题" : "");
      $("#reportNotice").hidden = !pending && !mistakes;
      $("#reportNotice").textContent = pending ? "待核对题暂不计入错题和学情。" : "错题已进入错题本。";
      $("#reportPager").hidden = paged.pageCount <= 1;
      $("#reportPager").innerHTML = paginationHtml("report", paged.page, paged.pageCount);
      $("#reportQuestions").innerHTML = paged.slice.map((question) => (
        '<article class="mistake-row report-question-row" tabindex="-1"><div><strong>第 ' + escapeHtml(question.questionNo) + ' 题</strong><p>' + escapeHtml(question.result === "待核对" ? question.feedbackDecision?.reason || "请家长对照作答原页核对。" : [question.errorType, ...(question.knowledgePoints || [])].filter(Boolean).join(" · ") || "") + '</p>' +
        reviewStem(question) + reportOriginalAnswer(question) + reviewTextbookLinks(question) +
        (question.solutionSummary && !(document.documentElement.dataset.lanRole === "child" && window.ChildHome.needsCorrection(question) && (!question.childCorrection || question.childCorrection.stage === 'retry')) ? '<p class="solution-text">' + renderSolution(question.solutionSummary) + '</p>' : '') +
        window.ChildHome.reportAction(answer,review.indexOf(question)) + window.QuestionFeedback.reportButton(answer,review.indexOf(question)) +
        (["部分正确","错误","未作答"].includes(question.result) ? knowledgeButtons(answer.id, question) : '') + '</div><span class="pill report-question-status ' + (question.result === "正确" ? "green" : "amber") + '">' + (question.mastered ? "已掌握" : question.result) + '</span></article>'
      )).join("") || '<div class="empty">当前筛选没有题目。</div>';
      renderMathIn($("#reportQuestions"));
    }
    function renderHighlight(text) {
      // 清理模型混进 $...$ 内部的 \( \) 分隔符（KaTeX 会报错），再转重点高亮；
      // 配对错位残留的孤零 \( \) 也在显示层兜底还原为普通括号
      const escaped = escapeHtml(String(text || ""));
      const cleaned = escaped
        .replace(/\$([^$]*)\$/g, (match, inner) => "$" + normalizeMathText(inner) + "$")
        .replace(/\\\(/g, "(").replace(/\\\)/g, ")");
      return cleaned.replace(/【重点：([^】]*)】/g, '<mark class="key-point">$1</mark>');
    }
    // AI 常把运算符和坐标多包一层括号（(=)、(x(=)2)、((x,y))、C((3,2))），显示前统一还原
    function normalizeMathText(inner) {
      return inner
        .replace(/\\\(/g, "(").replace(/\\\)/g, ")")
        .replace(/\(=\s*\)/g, "=")
        .replace(/\(\s*\(([^()]*)\)\s*\)/g, "($1)")
        .replace(/\(([A-Za-z]+\([^()]*\))\)/g, "$1")
        .replace(/\(([^()]*=[^()]*)\)/g, "$1");
    }
    // 解题说明按“①依据 / ②计算 / ③判定 / ④重点”分段时，让 ②③④ 各自另起一行
    function renderSolution(text) {
      return renderHighlight(text).replace(/(?=[②-⑳])/g, "<br>");
    }
    function renderMathIn(element) {
      if (typeof window.renderMathInElement !== "function" || !element) return;
      try {
        window.renderMathInElement(element, {
          delimiters: [
            { left: "$$", right: "$$", display: true },
            { left: "\\[", right: "\\]", display: true },
            { left: "\\(", right: "\\)", display: false },
            { left: "$", right: "$", display: false }
          ],
          throwOnError: false
        });
      } catch {}
    }
    function collectReviewQuestions() {
      return $$(".review-question", $("#reviewQuestionList")).map((row, index) => ({
        topicRefs: state.reviewDraft[index]?.topicRefs || [],
        textbookRefs: window.KnowledgeRender.normalizedStem(state.reviewDraft[index]?.questionText) === window.KnowledgeRender.normalizedStem($('[data-field="questionText"]', row).value)
          ? state.reviewDraft[index].textbookRefs : undefined,
        questionType: state.reviewDraft[index]?.questionType,
        questionText: $('[data-field="questionText"]', row).value.trim(),
        questionNo: $(`[data-field="questionNo"]`, row).value.trim(),
        result: $(`[data-field="result"]`, row).value,
        errorType: $(`[data-field="errorType"]`, row).value,
        knowledgePoints: $(`[data-field="knowledgePoints"]`, row).value.split(/[，,]/).map((point) => point.trim()).filter(Boolean),
        studentAnswer: $(`[data-field="studentAnswer"]`, row).value,
        correctAnswer: $(`[data-field="correctAnswer"]`, row).value,
        solutionSummary: $(`[data-field="solutionSummary"]`, row).value,
        mastered: Boolean(state.currentAnswer?.review?.find((saved) => saved.questionNo === $(`[data-field="questionNo"]`, row).value.trim())?.mastered)
      }));
    }
    async function saveReview(confirmed) {
      if (!desktop || !state.currentAnswerId) { toast("请先打开一份作答记录"); return; }
      const questions = state.reviewPreviewMode ? state.reviewDraft : collectReviewQuestions();
      if (!questions.length) { toast("请先添加至少一道题目"); return; }
      if (questions.some((question) => !question.questionNo)) { toast("请填写每道题的题号"); return; }
      if (new Set(questions.map((question) => question.questionNo)).size !== questions.length) { toast("题号不能重复"); return; }
      const answerId = state.currentAnswerId;
      try {
        desktop.pinRecord?.("answers",state.currentAnswer);
        const saved = await desktop.saveAnswerReview(answerId, questions, confirmed, $("#answerTraining").value);
        if (state.currentAnswerId !== answerId || currentScreen() !== "s3") { await loadAnswers(); return; }
        clearReviewRecovery();
        state.currentAnswer = saved;
        state.reviewDraft = saved.review;
        await loadAnswers();
        await loadTrainingHistory();
        if (confirmed) {
          state.reportPage = 1;
          state.reportFilter = "all";
          renderReport(saved);
          switchScreen("s4");
          toast(saved.review.some(question => question.result === "待核对") ? "报告已归档，待核对题已暂挂" : "批阅已确认，错题和学情统计已更新");
        } else {
          toast("批阅草稿已保存在服务器");
        }
      } catch (error) { toast("保存批阅失败：" + (error.message || "请重试")); }
    }
    function renderAiSettings(value) {
      state.aiSettings = value;
      $("#aiState").textContent = value.hasKey ? "已配置 · 待检测" : "服务未就绪";
      updatePracticeRequest();
    }
    async function testAiConnection() {
      const button = $("#piCheckConnection");
      button.disabled = true;
      try {
        state.aiSettings = await desktop.getAiSettings();
        const result=await window.PiWorkspace.run('connection',()=>desktop.testAiConnection(),{
          pending:'正在检测文本连接与图片输入',
          success:r=>r.vision===true?'文本和图片输入检测通过。':r.vision===false?'文本连接正常，但当前模型不支持图片批阅。':'文本连接正常，图片能力未确认：'+r.visionDetail
        });
        $("#aiState").textContent=result.vision===true?'连接正常':'连接正常 · 图片待核验';
        $("#aiState").className='pill '+(result.vision===true?'green':'amber');
        $("#aiVisionMetric").textContent=result.vision===true?'支持图片':result.vision===false?'不支持图片':'未确认';
        $("#piConnectionTime").textContent='最近检测 '+new Date().toLocaleTimeString('zh-CN');
      } catch(error) {$("#aiState").textContent='连接失败';$("#aiState").className='pill amber';$("#aiVisionMetric").textContent='未确认';}
      finally {button.disabled=false;}
    }
    async function requestAiAnswerReview({ preconfirmed = false } = {}) {
      if (!desktop || typeof desktop.requestAiAnswerReview !== "function" || !state.currentAnswerId) { toast("请先打开一份作答记录"); return; }
      const pageCount = state.currentAnswer?.pageOrder?.length || 0;
      const answerId = state.currentAnswerId;
      const openVersion = reviewOpenVersion;
      let settings;
      try { settings = await desktop.getAiSettings(); }
      catch (error) { toast(error.message || "无法读取 AI 状态，请重试"); return; }
      if (state.currentAnswerId !== answerId || openVersion !== reviewOpenVersion) return;
      if (!settings.hasKey) { toast("AI 服务尚未就绪，请联系服务管理员"); return; }
      const destination = settings.model ? "AI / " + settings.model : "AI";
      const replaceNotice = state.reviewDraft.length ? "\n当前页面未保存的逐题判定会被新草稿替换。" : "";
      const confirmed = preconfirmed || await confirmAction("请 AI 批阅这份作答", "将把这份作答记录的 " + pageCount + " 张图片发送到「" + destination + "」生成批阅草稿。有疑点的题可能由另一款托管模型独立核验。" + replaceNotice, "发送");
      if (!confirmed || state.currentAnswerId !== answerId || openVersion !== reviewOpenVersion || currentScreen() !== "s3") return;
      const button = $("#aiReviewButton");
      button.disabled = true;
      button.textContent = "正在生成草稿…";
      if (desktop.startAnswerReviewJob) {
        const answer = state.currentAnswer;
        const editSnapshot = reviewEditSnapshot();
        reviewWatcher = null;
        const requestId = unconfirmedReviewRequest?.answerId === answerId && unconfirmedReviewRequest.snapshot === answer._snapshot
          ? unconfirmedReviewRequest.requestId
          : Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte, index) => {
              if (index === 6) byte = (byte & 15) | 64;
              if (index === 8) byte = (byte & 63) | 128;
              return ([4,6,8,10].includes(index) ? "-" : "") + byte.toString(16).padStart(2,"0");
            }).join("");
        const input = { answerId, snapshot:answer._snapshot, requestId };
        unconfirmedReviewRequest = input;
        let initialJob;
        try { initialJob = (await desktop.startAnswerReviewJob(input)).job; }
        catch (error) {
          if (error.status) {
            unconfirmedReviewRequest = null;
            if (reviewAnswerIsOpen(answer) && openVersion === reviewOpenVersion) showReviewJobError(answer,error);
            return;
          }
        }
        if (!reviewAnswerIsOpen(answer) || openVersion !== reviewOpenVersion) return;
        if (initialJob?.state === "pending") window.PiWorkspace.paintReviewJob(initialJob,pageCount);
        void watchAnswerReview(answer, { requestId, replace:true, editSnapshot, initialJob });
        return;
      }
      try {
        const result = await window.PiWorkspace.run('review', update=>desktop.requestAiAnswerReview(answerId,progress=>{
          if (progress.phase === 'textbooks') {
            update('正在核对教材出处和配套答案 · 已处理 '+progress.completed+' / '+progress.requested+' 题',{checked:progress.completed,total:progress.requested});
            return;
          }
          const activity='已接收 '+progress.received+' 字的模型进度';
          update(progress.phase==='verify'?'正在核验 '+progress.requested+' 道疑难题 · '+activity:'正在分析 '+pageCount+' 页 · '+activity);
        }),{
          pending:'AI 正在分析 '+pageCount+' 页作答',
          success:r=>{
            const pending=r.review.filter(row=>row.result==='待核对').length;
            return '已生成 '+r.review.length+' 题草稿。'+(pending?'其中 '+pending+' 题待核对。':'')+
              (r.topicMapping?'已匹配 '+r.topicMapping.matched+' 题的标准知识点。':'')+'请核对后保存或确认。';
          }
        });
        applyAiReviewDraft(result);
        toast("AI 草稿已生成");
      } catch (error) {
        if(error.code==="PI_STALE")return;
        toast("AI 批阅失败：" + (error.message || "请重试"));
      } finally {
        button.textContent = state.reviewDraft.length ? "重新批阅" : "AI 批阅";
        button.disabled = false;
      }
    }
    function trainingProgress(trainingId) {
      const saved = state.trainingHistory.find((training) => training.id === trainingId);
      return saved?.progress || (state.training?.id === trainingId && state.training.progress) || {};
    }
    function progressLabel(progress) {
      return ({ready:"待开始",in_progress:"继续练习",awaiting_photo:"待拍照交作业",awaiting_review:"已交照片，等家长批阅",complete:"已完成",draft:"待家长审核"})[progress.status] || "正在读取进度";
    }
    function progressDetail(progress) {
      const parts = [];
      if (progress.onlineCount && !progress.wholePaper) parts.push("在线 " + progress.solved + "/" + progress.onlineCount + " 题做对", "独立 " + progress.independent + " 题", "提示后 " + progress.assisted + " 题");
      if (progress.skipped) parts.push(progress.skipped + " 题已跳过");
      if (progress.paperStatus) parts.push(({needed:"纸上题待交照片",submitted:"照片待批阅",graded:"纸上作答已批阅"})[progress.paperStatus]);
      return parts.join(" · ");
    }
    let itemJobs = [], loadingItemJobs = false, itemJobsVersion = 0;
    function jobsForTraining(record) {
      if (!record || record.status !== "draft") return [];
      return itemJobs.filter(job => job.trainingId === record.id && (job.resultSnapshot || job.snapshot) === record._snapshot);
    }
    function paintPracticeItemJobs() {
      for (const label of $$('[data-training-job]')) {
        const record = state.trainingHistory.find(row => row.id === label.dataset.trainingJob);
        const jobs = jobsForTraining(record), job = jobs.find(row => row.state === "pending") || jobs[0];
        const index = record?.questions.findIndex(q => q.itemId === job?.itemId);
        const status = job?.state === "rejected" && job.action === "recheck" ? "原题复核未通过" : window.PiWorkspace.labels[job?.state];
        const text = job && index >= 0 ? `第 ${index + 1} 题 · ${status}` : "";
        label.hidden = !text;
        if (label.textContent !== text) label.textContent = text;
      }
      window.PracticeWorkbench.paintItemJobs();
    }
    function rememberItemJob(job) {
      itemJobsVersion++;
      itemJobs = [job, ...itemJobs.filter(row => row.id !== job.id && !(row.trainingId === job.trainingId && row.itemId === job.itemId && (row.resultSnapshot || row.snapshot) === job.snapshot))];
      paintPracticeItemJobs();
    }
    async function refreshPracticeItemJobs() {
      if (loadingItemJobs || !desktop?.listPracticeItemJobs || document.documentElement.dataset.lanRole !== "parent" || !state.activeStudentId) return;
      const ticket = studentFocus.ticket(), version = itemJobsVersion;
      loadingItemJobs = true;
      try {
        const rows = await desktop.listPracticeItemJobs();
        if (!studentFocus.accepts(ticket) || version !== itemJobsVersion) return;
        itemJobs = rows;
        const open = state.training;
        const advanced = record => record && rows.some(job => job.trainingId === record.id && job.snapshot === record._snapshot && job.resultSnapshot && job.resultSnapshot !== record._snapshot);
        const openAdvanced = currentScreen() === "s7" && advanced(open);
        if (openAdvanced || state.trainingHistory.some(advanced)) {
          await loadTrainingHistory();
          const latest = openAdvanced && state.trainingHistory.find(row => row.id === open.id);
          if (studentFocus.accepts(ticket) && currentScreen() === "s7" && state.training === open && latest && latest._snapshot !== open._snapshot) {
            const expanded = $$('[data-item-job]').filter(panel => panel.previousElementSibling.open).map(panel => panel.dataset.itemJob);
            renderTrainingRecord(latest);
            for (const panel of $$('[data-item-job]')) if (expanded.includes(panel.dataset.itemJob)) panel.previousElementSibling.open = true;
          }
        }
        paintPracticeItemJobs();
      } catch (error) {
        if (error.status === 401 && studentFocus.accepts(ticket)) void desktop.getAccountContext().catch(()=>{});
      } finally { loadingItemJobs = false; }
    }
    function trainingJobLabel(id) {
      return '<span class="training-job-status" data-training-job="'+escapeHtml(id)+'" hidden></span>';
    }
    function renderTrainingHistory() {
      const picker = $("#gradeTraining");
      const selectedTraining = picker.value;
      const available = state.trainingHistory.filter(row => row.studentId === state.activeStudentId && row.status === "approved");
      picker.replaceChildren(new Option("不关联短练", ""), ...available.map(row => new Option(row.topic, row.id)));
      if (available.some(row => row.id === selectedTraining)) picker.value = selectedTraining;
      const paged = paginate(state.trainingHistory.filter(record => record.studentId === state.activeStudentId), state.trainingPage);
      $("#trainingPager").innerHTML = paginationHtml("training", paged.page, paged.pageCount);
      $("#trainingHistory").innerHTML = paged.slice.map((training) => {
        const progress = trainingProgress(training.id);
        const label = progressLabel(progress);
        const detail = training.status === "approved" ? progressDetail(progress) : "";
        let action = "open-training", id = training.id, title = progress.complete ? "查看结果" : training.status === "draft" ? "核对题目" : "查看练习";
        if (document.documentElement.dataset.lanRole === "parent" && progress.pendingAnswerId) {
          action = "open-answer-review"; id = progress.pendingAnswerId; title = "批阅作答";
        } else if (progress.reportId) {
          action = "open-answer-report"; id = progress.reportId; title = "查看报告";
        }
        return '<article class="surface post-card"><div class="post-head"><button class="post-open" type="button" data-action="open-training" data-id="' + escapeHtml(training.id) + '"><strong>' + escapeHtml(training.topic) + ' · ' + training.questions.length + ' 道</strong><span class="post-meta"><span>' + escapeHtml(formatPostDate({ collectedAt: training.createdAt })) + '</span><span>' + escapeHtml(label) + '</span>' + trainingJobLabel(training.id) + '</span>' + (detail ? '<span class="post-meta">' + escapeHtml(detail) + '</span>' : '') + '</button><div class="post-ops"><button class="btn small-btn" type="button" data-action="' + action + '" data-id="' + escapeHtml(id) + '">' + title + '</button></div></div></article>';
      }).join("");
      $("#trainingHistoryEmpty").hidden = state.trainingHistory.length > 0;
      markOpenRecords();
      paintPracticeItemJobs();
    }
    async function loadTrainingHistory() {
      const ticket = studentFocus.ticket();
      if (!desktop || typeof desktop.listTrainings !== "function") return;
      try {
        const rows = await desktop.listTrainings();
        if (!studentFocus.accepts(ticket)) return;
        state.trainingHistory = rows.filter(record => record.studentId === state.activeStudentId);
        if (!state.practiceHistoryLoaded && document.documentElement.dataset.lanRole === "parent") {
          state.practiceHistoryLoaded = true;
          const last = state.trainingHistory.find(record => record.context?.topic?.id);
          void window.PracticeWorkbench.refreshTopics({fallbackTopic:last?.context.topic.id});
        }
        renderTrainingHistory();
        if (!loadingItemJobs) void refreshPracticeItemJobs();
      } catch (error) { toast("读取训练历史失败：" + (error.message || "请重试")); }
      renderHome();
    }
    function showDraftAnswers() {
      if (document.documentElement.dataset.lanRole !== "parent" || state.training?.status !== "draft") return;
      $("#trainingAnswerDetails").open = true;
      state.trainingAnswersViewed = true;
      window.PracticeWorkbench.updateApproval();
    }
    function renderTrainingRecord(training) {
      desktop?.pinRecord?.("training",training);
      if (!training || training.studentId !== state.activeStudentId) return;
      state.training = training;
      state.trainingAnswersViewed = false;
      $("#practicePublishFeedback").hidden = true;
      const approved = training.status === "approved";
      const progress = trainingProgress(training.id);
      const isParent=document.documentElement.dataset.lanRole==='parent';
      $('[data-pi-workflow="practice"]').classList.toggle("child-workflow", !isParent);
      setWorkflowStep("practice", approved ? 3 : 2);
      $("#trainingAnswerDetails").hidden = !isParent;
      $("#trainingDetailTitle").textContent = training.topic + " · " + training.questions.length + " 题";
      $("#trainingAnswerDetails").open = false;
      $("#trainingAnswerDetails summary").textContent = "显示参考答案";
      $("#practicePublishActions").hidden = approved || !isParent;
      $("#practiceDownloadActions").hidden = !approved || !isParent;
      $("#knowledgeEditTraining").hidden = !isParent || approved;
      $("#trainingStatusBadge").textContent = approved ? progressLabel(progress) : "待家长审核";
      $("#trainingStatusBadge").className = "pill " + (approved ? "green" : "amber");
      $("#practiceChildNext").hidden = isParent || !approved || progress.paperStatus !== "needed";
      window.PracticeWorkbench.renderQuality(training);
      if ($("#s7").classList.contains("active")) showDraftAnswers();
      void window.CoachingWorkbench.renderPractice(training);
      $$('[data-action="print-training"]').forEach((button) => { button.disabled = !approved; });
      $("#knowledgeExportQuestions").disabled = !approved;
      $("#knowledgeExportAnswers").disabled = !approved;
    }
    let preparingTraining = false;
    let practiceNavigationVersion = 0;
    let practiceRecoverySource = null;
    function updatePracticeRequest() {
      const source = $("#practiceSource").value;
      const presentation = $("#practicePresentation").selectedOptions[0].textContent;
      $("#practiceSettingsSummary").textContent = $("#practiceCount").value + " 题 · " + presentation + " · " + (source === "ai" ? "AI 原创" : "题库优先");
      let reason = "";
      try { window.PracticeWorkbench.request(source); }
      catch (error) { reason = error.message; }
      if (!reason && source === "ai" && !state.aiSettings?.hasKey) reason = "AI 服务尚未就绪，请联系服务管理员。";
      $("#generateTrainingButton").disabled = preparingTraining || Boolean(reason);
      $("#practiceRequestStatus").textContent = preparingTraining ? "正在生成练习草稿…" : reason || "审核后即可发布给孩子。";
    }
    async function generateTraining() {
      if (!desktop?.prepareCheckedTraining) { toast('请刷新到支持题目检查的工作台版本'); return; }
      if (preparingTraining) return;
      if (currentScreen() === "s7") switchScreen("s6");
      const version = practiceNavigationVersion;
      preparingTraining = true;
      updatePracticeRequest();
      try {
        const request=window.PracticeWorkbench.request($("#practiceSource").value);
        if (state.practiceDiagnosis?.topicId === request.topicId && state.practiceDiagnosis.id) request.diagnosisId = state.practiceDiagnosis.id;
        const source=practiceRecoverySource;
        const reuse=desktop.recoverTraining&&source?.studentId===state.activeStudentId&&source.context?.topic?.id===request.topicId;
        const record=await window.PiWorkspace.run('practice',progress=>{
          const onProgress=event=>{const message=window.PiWorkspace.practicePhase[event.phase];if(message)progress(message);};
          return reuse?desktop.recoverTraining({trainingId:source.id,snapshot:source._snapshot,fill:true,request},onProgress):desktop.prepareCheckedTraining(request,onProgress);
        },{pending:reuse?'正在检查可保留的题并补缺':'正在按掌握标准准备题目',success:r=>r.status==='approved'?'练习已通过检查，已自动发布。':'已保存 '+r.actualCount+' 道草稿。'+window.PracticeWorkbench.qualityLabel(r)+'。'});
        if (currentScreen() === "s6" && practiceNavigationVersion === version && record.studentId === state.activeStudentId) {
          renderTrainingRecord(record);
          switchScreen("s7");
        }
        await loadTrainingHistory();
        toast(record.status==="approved"?"已通过检查，练习已发布":"练习草稿已保存");
      } catch(error) {if(error.code!=='PI_STALE')toast('准备练习未完成：'+error.message);}
      finally {preparingTraining = false;updatePracticeRequest();}
    }
    function setPracticeOptions(request = {}) {
      $("#practiceCount").value = String(request.count ?? 5);
      $("#practicePresentation").value = request.presentation || "auto";
      $("#practiceSource").value = request.mode || "bank";
      $("#practiceIncludeZero").checked = Boolean(request.includeZero);
      $("#practiceMatchMistake").checked = Boolean(request.matchMistakeType);
      $$('[name="practiceType"]').forEach(input => {input.checked = Boolean(request.questionTypes?.includes(input.value));});
    }
    async function adjustPracticeRequest(record) {
      if (record.studentId !== state.activeStudentId || document.documentElement.dataset.lanRole !== "parent") return;
      const context = record.context || {};
      const request = context.request || context;
      const topicId = request.topicId || context.topic?.id || "";
      const ticket = studentFocus.ticket();
      $("#practiceTopicSearch").value = "";
      await window.PracticeWorkbench.refreshTopics({topicId});
      if (!studentFocus.accepts(ticket)) return;
      state.practiceDiagnosis = request.diagnosisId ? {topicId,id:request.diagnosisId} : null;
      setPracticeOptions({...request,count:request.count || record.requestedCount || 5});
      window.PracticeWorkbench.setCauseRefs(topicId, request.causeRefs || context.causes?.map(cause=>cause.sourceRef).filter(Boolean));
      if (request.review) window.PracticeWorkbench.setReviewTopic(topicId, request.reportEvidence);
      $("#practiceDetails").open = true;
      switchScreen("s6");
      practiceRecoverySource=record;
      toast("已带入原出题设置。符合新要求的题可带入新草稿。");
    }
    async function recoverPracticeDraft(record,fill){
      if(state.training!==record||jobsForTraining(record).some(job=>job.state==="pending"))return;
      if(!await confirmAction(fill?"保留合格题并补缺？":"将合格题另存为较短的草稿？","原草稿保留，新草稿仍需检查和确认。",fill?"开始补缺":"另存并检查"))return;
      if(state.training!==record)return;
      const ticket=studentFocus.ticket();
      const buttons=$$('[data-recover-training]');buttons.forEach(button=>button.disabled=true);
      const feedback=$("#practicePublishFeedback");feedback.textContent=fill?"正在保留合格题并补缺…":"正在检查保留的题…";feedback.hidden=false;
      try{
        const next=await desktop.recoverTraining({trainingId:record.id,snapshot:record._snapshot,fill},event=>{
          const stage=window.PiWorkspace.practicePhase[event.phase];if(stage&&state.training===record)feedback.textContent=stage;
        });
        if(!studentFocus.accepts(ticket))return;
        if(state.training===record&&currentScreen()==="s7")renderTrainingRecord(next);
        await loadTrainingHistory();toast(next.status==="approved"?"已通过检查，练习已发布":"新草稿已保存，请核对后发布。");
      }catch(error){if(state.training===record){feedback.textContent=error.message;feedback.hidden=false;}}
      finally{buttons.forEach(button=>button.disabled=false);}
    }
    function editPracticeItem(record,itemId){
      if(state.training!==record||jobsForTraining(record).some(job=>job.state==="pending"))return;
      window.KnowledgeWorkspace.editTraining(record,{itemId,onSaved:async next=>{
        if(state.training?.id!==next.id)return;
        const job=await desktop.submitPracticeItemJob({trainingId:next.id,itemId,snapshot:next._snapshot,action:"recheck"});
        if(state.training?.id!==next.id)return;
        rememberItemJob(job);void refreshPracticeItemJobs();
      }});
    }
    function bufferToBase64(buffer) {
      const bytes = new Uint8Array(buffer);
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode.apply(null, bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
      }
      return btoa(binary);
    }
    async function importImage(file, options = {}) {
      const kind = options.kind || "post";
      const bitmap = await createImageBitmap(file);
      const width = bitmap.width;
      const height = bitmap.height;
      const supported = ["image/jpeg", "image/png", "image/webp"].includes(file.type);
      const overLimit = file.size > 16 * 1024 * 1024;
      // 作答照片入库即压缩：长边 ≤2200px + JPEG 85（约 7MB/页 → 400KB/页），
      // 批阅清晰度足够且批阅页加载不再走几十 MB 原图；试卷库仍保留原图
      const answerMode = kind === "answer";
      const maxSide = answerMode ? 2200 : 3600;
      const needsWork = answerMode
        ? (Math.max(width, height) > maxSide || file.size > 1500 * 1024)
        : (!supported || overLimit || Math.max(width, height) > maxSide);
      if (supported && !overLimit && !needsWork) {
        const base64 = bufferToBase64(await file.arrayBuffer());
        if (bitmap.close) bitmap.close();
        return { mime: file.type, base64, width, height };
      }
      if (width === 0) throw new Error(file.name + " 无法读取图片尺寸");
      const scale = Math.min(1, maxSide / Math.max(width, height));
      const outputWidth = Math.max(1, Math.round(width * scale));
      const outputHeight = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = outputWidth;
      canvas.height = outputHeight;
      const context = canvas.getContext("2d", { alpha: false });
      context.fillStyle = "#fff";
      context.fillRect(0, 0, outputWidth, outputHeight);
      try { context.drawImage(bitmap, 0, 0, outputWidth, outputHeight); }
      finally { if (bitmap.close) bitmap.close(); }
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", answerMode ? 0.85 : 0.9));
      canvas.width = 1;
      canvas.height = 1;
      if (!blob || blob.size > 16 * 1024 * 1024) throw new Error(file.name + " 转换后仍超过 16 MB");
      return { mime: "image/jpeg", base64: bufferToBase64(await blob.arrayBuffer()), width: outputWidth, height: outputHeight };
    }
    async function addImportedFiles(fileList) {
      const selected = Array.from(fileList || []);
      if (!selected.length) return;
      const ticket=studentFocus.ticket();
      const files = selected.filter((file) => /^image\//.test(file.type) || file.type === "application/pdf" || /\.pdf$/i.test(file.name)).sort((a, b) => {
        const aName = a.webkitRelativePath || a.name;
        const bName = b.webkitRelativePath || b.name;
        return aName.localeCompare(bName, "zh-CN", { numeric: true, sensitivity: "base" });
      });
      if (!files.length) { toast("请选择图片或 PDF 试卷"); return; }
      if (files.length > 24) { toast("一次最多导入 24 页"); return; }
      try {
        const total = files.reduce((sum, file) => sum + file.size, 0);
        if (total > 120 * 1024 * 1024) throw new Error("所选原图总大小超过 120 MB，请分批导入");
        const images = [];
        let normalizedTotal = 0;
        for (let index = 0; index < files.length; index++) {
          toast("正在处理图片 " + (index + 1) + "/" + files.length);
          const file=files[index];let converted;
          if(file.type === "application/pdf" || /\.pdf$/i.test(file.name)){
            if(file.size>50*1024*1024)throw new Error("单个 PDF 最多50 MB，请拆分后导入");
            converted=(await desktop.importAnswerPdf({base64:bufferToBase64(await file.arrayBuffer()),name:file.name})).pages;
          }else converted=[await importImage(file)];
          for(const image of converted){normalizedTotal+=Math.ceil(image.base64.length*3/4);if(normalizedTotal>80*1024*1024||images.length>=24)throw new Error("一份试卷最多24页、80 MB，请拆分后导入");images.push(image);}
        }
        const first = files[0];
        const relative = first.webkitRelativePath || first.name;
        const title = files.some((file) => file.webkitRelativePath)
          ? relative.split("/")[0]
          : first.name.replace(/\.[^.]+$/, "");
        if(!studentFocus.accepts(ticket))return;
        const result = await submitPhotoRecord("createPost",{title:title||"导入的试卷",images});
        await loadPosts();
        if(studentFocus.accepts(ticket))openPost(result.post.id);
        if(result.receipt)clearPhotoUpload(result.receipt.key,result.receipt.uploadId);
        toast("已导入 " + result.post.pages + " 张图片，可拖动排序并打印");
      } catch (error) {
        toast("导入失败：" + (error && error.message ? error.message : "图片读取出错"));
      }
    }
    async function addImagesToActivePost(fileList) {
      const post = activePost();
      const selected = Array.from(fileList || []).filter((file) => /^image\//.test(file.type)).sort((a, b) => {
        const aName = a.webkitRelativePath || a.name;
        const bName = b.webkitRelativePath || b.name;
        return aName.localeCompare(bName, "zh-CN", { numeric: true, sensitivity: "base" });
      });
      if (!post || !desktop || !post.images) { toast("请先打开一份本地帖子或已采集试卷"); return; }
      if (!selected.length) { toast("请选择 JPG、PNG 或 WebP 图片"); return; }
      if (post.pages + selected.length > 24) { toast("一份试卷最多保存 24 张图片"); return; }
      if (selected.reduce((sum, file) => sum + file.size, 0) > 120 * 1024 * 1024) { toast("所选原图总大小超过 120 MB，请分批补充"); return; }
      try {
        const images = [];
        let normalizedTotal = 0;
        for (let index = 0; index < selected.length; index++) {
          toast("正在处理补充图片 " + (index + 1) + "/" + selected.length);
          const image = await importImage(selected[index]);
          normalizedTotal += Math.ceil(image.base64.length * 3 / 4);
          if (normalizedTotal > 80 * 1024 * 1024) throw new Error("补充图片总大小超过 80 MB，请分批导入");
          images.push(image);
        }
        const saved = await desktop.appendPostImages(post.id, images);
        Object.assign(post, saved);
        await loadPosts(false);
        renderPosts();
        renderPostDetail();
        toast("已补充 " + selected.length + " 张图片，可继续排序或打印");
      } catch (error) { toast("补充图片失败：" + (error.message || "请重试")); }
    }
    async function addPages(kind, fileList) {
      const selected = Array.from(fileList || []);
      const pages = state[kind + "Pages"];
      if (kind === "grade") {
        const supported = selected.filter((file) => /^image\//.test(file.type) || file.type === "application/pdf" || /\.pdf$/i.test(file.name));
        if (!supported.length) { toast("请选择 JPG、PNG、WebP 图片或 PDF 文件"); return; }
        if (pages.length + supported.length > 24) { toast("一份记录最多保存 24 页"); return; }
        try {
          let total = pages.reduce((sum, page) => sum + Math.ceil(page.base64.length * 3 / 4), 0);
          const additions = [];
          for (let index = 0; index < supported.length; index++) {
            const file = supported[index];
            if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
              if (file.size > 50 * 1024 * 1024) throw new Error(file.name + " 超过 50 MB，请先压缩或拆分");
              toast("正在转换 PDF " + (index + 1) + "/" + supported.length);
              const converted = await desktop.importAnswerPdf({ base64: bufferToBase64(await file.arrayBuffer()), name: file.name });
              for (const page of converted.pages) {
                if (pages.length + additions.length >= 24) throw new Error("一份记录最多保存 24 页，请拆分 PDF 或分批导入");
                total += Math.ceil(page.base64.length * 3 / 4);
                if (total > 80 * 1024 * 1024) throw new Error("图片总大小超过 80 MB，请分批导入");
                additions.push(page);
              }
            } else {
              toast("正在处理作答照片 " + (index + 1) + "/" + supported.length);
              const page = await importImage(file, { kind: "answer" });
              total += Math.ceil(page.base64.length * 3 / 4);
              if (total > 80 * 1024 * 1024) throw new Error("图片总大小超过 80 MB，请分批导入");
              additions.push({ ...page, name: file.name });
            }
          }
          pages.push(...additions);
          renderPageGrid(kind);
          toast("已加入 " + additions.length + " 页作答内容");
        } catch (error) { toast("读取作答图片失败：" + (error.message || "请重试")); }
      }
    }
    // 保存前把暂存页的旋转烘焙进图片字节（画布转正），入库后的作答不再需要旋转元数据
    async function bakePageRotation(item) {
      const rot = ((item.rotation || 0) % 360 + 360) % 360;
      if (!rot) return item;
      const binary = atob(item.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const bitmap = await createImageBitmap(new Blob([bytes], { type: item.mime }));
      const swap = rot === 90 || rot === 270;
      const canvas = document.createElement("canvas");
      canvas.width = swap ? bitmap.height : bitmap.width;
      canvas.height = swap ? bitmap.width : bitmap.height;
      const context = canvas.getContext("2d", { alpha: false });
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.translate(canvas.width / 2, canvas.height / 2);
      context.rotate(rot * Math.PI / 180);
      context.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
      if (bitmap.close) bitmap.close();
      const outW = canvas.width;
      const outH = canvas.height;
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
      canvas.width = 1;
      canvas.height = 1;
      return { ...item, mime: "image/jpeg", base64: bufferToBase64(await blob.arrayBuffer()), width: outW, height: outH, rotation: 0 };
    }
    let photoAccountId;
    const pendingPhotoSubmissions = new Map();
    const photoUploadKey = method => photoAccountId && state.activeStudentId
      ? ["sun.photoUpload",photoAccountId,state.activeStudentId,method].join(".") : null;
    function clearPhotoUpload(key,uploadId){
      if(!key)return;
      if(pendingPhotoSubmissions.get(key)?.uploadId===uploadId)pendingPhotoSubmissions.delete(key);
      try{if(JSON.parse(sessionStorage.getItem(key))?.uploadId===uploadId)sessionStorage.removeItem(key);}catch{}
    }
    function photoUploadId(){
      const bytes=crypto.getRandomValues(new Uint8Array(16));
      bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
      return Array.from(bytes,(byte,index)=>([4,6,8,10].includes(index)?"-":"")+byte.toString(16).padStart(2,"0")).join("");
    }
    function photoUploadUncertain(error){
      return !error.status||error.status>=500||error.status===401;
    }
    async function submitPhotoRecord(method,input,{autoReview=false}={}){
      if(!desktop.isWeb)return desktop[method](input);
      const scope=state.activeStudentId,key=photoUploadKey(method),signature=JSON.stringify(input);
      const previous=pendingPhotoSubmissions.get(key);
      const uploadId=previous?.signature===signature?previous.uploadId:photoUploadId();
      pendingPhotoSubmissions.set(key,{signature,uploadId});
      try{if(key)sessionStorage.setItem(key,JSON.stringify({uploadId,autoReview}));}catch{}
      try{
        let result;
        try{result=await desktop[method]({...input,uploadId});}
        catch(error){
          if(!photoUploadUncertain(error)||error.status===401||state.activeStudentId!==scope)throw error;
          result=await desktop[method]({...input,uploadId});
        }
        pendingPhotoSubmissions.delete(key);
        return {...result,receipt:{key,uploadId}};
      }catch(error){if(!photoUploadUncertain(error))clearPhotoUpload(key,uploadId);throw error;}
    }
    async function openUploadedAnswer(post,autoReview,existing){
      await openAnswer(post.id);
      if(!autoReview||document.documentElement.dataset.lanRole!=="parent"||state.currentAnswerId!==post.id)return;
      if(existing&&desktop.getAnswerReviewJob){
        const saved=await desktop.getAnswerReviewJob(post.id).catch(()=>null);
        if(!saved||saved.job||saved.draft||state.currentAnswerId!==post.id||state.currentAnswer?.review?.length)return;
      }
      await requestAiAnswerReview({preconfirmed:true});
    }
    async function recoverPhotoSubmissions(){
      if(!desktop?.getPhotoUploadReceipt)return;
      const ticket=studentFocus.ticket(),screen=currentScreen();
      for(const method of ["createPost","createAnswer"]){
        const key=photoUploadKey(method);
        if(!key||pendingPhotoSubmissions.has(key))continue;
        let pending;
        try{pending=JSON.parse(sessionStorage.getItem(key));}catch{}
        if(!pending?.uploadId)continue;
        const receipt=await desktop.getPhotoUploadReceipt(method,pending.uploadId).catch(()=>null);
        if(!studentFocus.accepts(ticket)||!receipt)continue;
        if(receipt.post){
          if(currentScreen()===screen&&!hasStudentDraft()){
            if(method==="createAnswer")await openUploadedAnswer(receipt.post,pending.autoReview,true);
            else openPost(receipt.post.id);
          }
          toast(method==="createAnswer"?"已找回保存的作答":"已找回导入的试卷");
        }else toast("上一次上传没有找到保存记录，请重新选择文件提交");
        clearPhotoUpload(key,pending.uploadId);
      }
    }
    async function saveAnswerRecord() {
      if (!desktop) { toast("操作暂不可用，请刷新后重试"); return; }
      if (!state.gradePages.length) { toast("请先上传学生作答照片"); return; }
      const save = $('[data-action="save-answer"]');
      if (save.disabled) return;
      save.disabled = true;
      const title = $("#gradeTitle").value.trim() || "学生作答";
      const studentId = state.activeStudentId;
      const studentName = studentById(studentId)?.name || "";
      const subject = $("#gradeSubject").value;
      const linkedPostId = $("#gradeLinkedPost") ? $("#gradeLinkedPost").value : "";
      const trainingId = $("#gradeTraining").value || null;
      // 勾选「保存后马上请 AI 批阅」即视为同意发送这些照片，不再弹第二次确认。
      const autoReview = document.documentElement.dataset.lanRole === "parent" && Boolean($("#gradeAutoReview")?.checked);
      try {
        const images = await Promise.all(state.gradePages.map(bakePageRotation));
        if(studentId!==state.activeStudentId)return;
        const result = await submitPhotoRecord("createAnswer",{title,studentName,studentId,subject,linkedPostId:linkedPostId||null,trainingId,images},{autoReview});
        state.gradePages = [];
        $("#gradeTraining").value = "";
        $("#gradeTitle").value = "";
        renderPageGrid("grade");
        await loadAnswers();
        if (trainingId) await loadTrainingHistory();
        toast(document.documentElement.dataset.lanRole === "child" ? childPhotoStatus(result.post) : "作答已保存");
        await openUploadedAnswer(result.post,autoReview,result.duplicate);
        if(result.receipt)clearPhotoUpload(result.receipt.key,result.receipt.uploadId);
      } catch (error) { toast("保存作答记录失败：" + (error.message || "请重试")); }
      finally { save.disabled = false; }
    }
    // 保存作答时可选择关联试卷库中的原卷；随学生工作区变化重新填充
    function renderGradeLinkedPost() {
      const select = $("#gradeLinkedPost");
      if (!select) return;
      const current = select.value;
      const posts = state.posts.filter((item) => (item.studentId || null) === (state.activeStudentId || null));
      select.innerHTML = '<option value="">不关联原卷</option>' + posts.map((item) => '<option value="' + escapeHtml(item.id) + '">' + escapeHtml(item.title) + '</option>').join("");
      if (posts.some((item) => item.id === current)) select.value = current;
    }
    function updateFilterOptions(select, label, values) {
      const current = select.value;
      select.innerHTML = '<option value="all">' + label + '</option>' + values.map((value) => '<option value="' + escapeHtml(value) + '">' + escapeHtml(value) + '</option>').join("");
      if (values.includes(current)) select.value = current;
    }
    function renderMistakes() {
      const query = $("#mistakeSearch").value.trim().toLowerCase();
      const filter = $("#mistakeFilter").value;
      const dateFilter = Number($("#mistakeDateFilter").value) || 0;
      const subjectValues = [...new Set(state.mistakes.map((item) => item.subject).filter(Boolean))].sort((a, b) => a.localeCompare(b, "zh-CN"));
      updateFilterOptions($("#mistakeSubjectFilter"), "全部科目", subjectValues);
      const mistakeSubjectFilter = $("#mistakeSubjectFilter").value;
      updateFilterOptions($("#mistakeTopicFilter"), "全部知识点", [...new Set(state.mistakes.flatMap((item) => item.knowledgePoints || []))].sort((a, b) => a.localeCompare(b, "zh-CN")));
      updateFilterOptions($("#mistakeErrorFilter"), "全部错因", [...new Set(state.mistakes.map((item) => item.errorType).filter(Boolean))].sort((a, b) => a.localeCompare(b, "zh-CN")));
      const topicFilter = $("#mistakeTopicFilter").value;
      const errorFilter = $("#mistakeErrorFilter").value;
      // 折叠起来的筛选在标题上显示已选几项，避免收起后忘了还在筛选。
      const foldedActive = [mistakeSubjectFilter, $("#mistakeDateFilter").value, topicFilter, errorFilter].filter((value) => value && value !== "all").length;
      $("#mistakeMoreSummary").textContent = foldedActive ? "更多筛选（已选 " + foldedActive + " 项）" : "更多筛选";
      const cutoff = dateFilter ? Date.now() - dateFilter * 24 * 60 * 60 * 1000 : 0;
      const picked = new Set(state.mistakeTopic ? topicMistakes(state.mistakeTopic) : []);
      const filtered = state.mistakes.filter((item) => {
        const matches = (item.title + " " + item.source + " " + item.topic + " " + (item.errorType || "")).toLowerCase().includes(query);
        const time = new Date(item.collectedAt || "").getTime();
        const withinDate = !cutoff || (Number.isFinite(time) && time >= cutoff);
        const matchesTopic = topicFilter === "all" || (item.knowledgePoints || []).includes(topicFilter);
        const matchesError = errorFilter === "all" || item.errorType === errorFilter;
        const matchesSubject = mistakeSubjectFilter === "all" || item.subject === mistakeSubjectFilter;
        return matches && withinDate && matchesTopic && matchesError && matchesSubject && (filter === "all" || item.status === filter);
      }).filter((item) => !state.mistakeTopic || picked.has(item));
      $("#mistakeTopicChip").hidden = !state.mistakeTopic;
      $("#mistakeTopicChip").textContent = state.mistakeTopic ? "只看：" + state.mistakeTopic.name + " ✕" : "";
      state.visibleMistakeIds = filtered.map((item) => item.id);
      updateMistakeSelectionCount();
      const paged = paginate(filtered, state.mistakePage);
      $("#mistakePager").innerHTML = paginationHtml("mistake", paged.page, paged.pageCount);
      $("#mistakeCount").textContent = state.mistakes.length + " 条错题";
      $("#mistakeList").innerHTML = paged.slice.map((item) => (
        '<article class="mistake-row' + (state.mistakeSelection.has(item.id) ? " mistake-selected" : "") + '">' +
          '<input type="checkbox" class="mistake-check" data-mistake-id="' + escapeHtml(item.id) + '" aria-label="勾选第 ' + (filtered.indexOf(item) + 1) + ' 题"' + (state.mistakeSelection.has(item.id) ? " checked" : "") + '>' +
          '<button class="mistake-open" type="button" data-action="open-mistake-detail" data-id="' + escapeHtml(item.id) + '"><strong>' + escapeHtml(item.title) + '</strong><span>' + escapeHtml([item.studentId ? (studentById(item.studentId) || {}).name : "", item.subject, item.studentName, item.topic, item.errorType, formatPostDate({ collectedAt: item.collectedAt })].filter(Boolean).join(" · ")) + '</span></button>' +
          knowledgeButtons(item.answerId, { questionNo: item.questionNo, topicRefs: item.topicRefs }) +
          '<button class="btn small-btn" type="button" data-action="toggle-mastery" data-id="' + escapeHtml(item.id) + '">' + (item.status === "mastered" ? "重新复习" : "标记已掌握") + '</button></article>'
      )).join("");
      $("#mistakeEmpty").hidden = filtered.length > 0;
      $("#mistakeList").hidden = filtered.length === 0;
    }
    function updateMistakeSelectionCount() {
      $("#mistakeSelectedCount").textContent = "已选 " + state.mistakeSelection.size + " 题";
    }
    function mistakeItemsFrom(list) {
      return list.map((item) => {
        const answer = state.answers.find((candidate) => candidate.id === item.answerId);
        const question = answer && Array.isArray(answer.review) ? answer.review[item.questionIndex] : null;
        return { ...item, studentAnswer: question?.studentAnswer || "", correctAnswer: question?.correctAnswer || "", solutionSummary: question?.solutionSummary || "" };
      });
    }
    function selectedMistakeItems() {
      return mistakeItemsFrom(state.mistakes.filter((item) => state.mistakeSelection.has(item.id)));
    }
    // 导出/打印：勾选了就用勾选项；没勾选则直接作用于当前筛选结果，避免点了“没反应”
    function mistakeActionItems(label) {
      const selected = selectedMistakeItems();
      if (selected.length) return selected;
      const visible = mistakeItemsFrom(state.mistakes.filter((item) => state.visibleMistakeIds.includes(item.id)));
      toast(visible.length
        ? "未勾选，将" + label + "当前筛选的全部 " + visible.length + " 道错题"
        : "当前筛选没有可" + label + "的错题");
      return visible;
    }
    function pruneMistakeSelection() {
      state.mistakeSelection = new Set([...state.mistakeSelection].filter((id) => state.mistakes.some((item) => item.id === id)));
      updateMistakeSelectionCount();
    }
    $("#mistakeList").addEventListener("change", (event) => {
      const box = event.target.closest('input[data-mistake-id]');
      if (!box) return;
      if (box.checked) state.mistakeSelection.add(box.dataset.mistakeId);
      else state.mistakeSelection.delete(box.dataset.mistakeId);
      box.closest(".mistake-row")?.classList.toggle("mistake-selected", box.checked);
      updateMistakeSelectionCount();
    });
    const previewState = { items: [], index: 0, rotation: 0, ctx: null };
    const imageZoom = { scale: 1 };
    function clampScale(value) { return Math.min(8, Math.max(1, value)); }
    // Windows 查看器 + 滚动条模型：100% = 整页适应窗口；普通滚轮滚动页面，
    // Ctrl/⌘+滚轮缩放；放大后出现滚动条，也可拖拽平移。
    function applyImageZoom() {
      const stage = $("#imageStage");
      const img = $("#imagePreview");
      const natW = img.naturalWidth || 0;
      const natH = img.naturalHeight || 0;
      const rot = previewState.rotation || 0;
      const swap = rot === 90 || rot === 270;
      const effW = swap ? natH : natW;
      const effH = swap ? natW : natH;
      let fitW = stage.clientWidth;
      if (natW && natH) {
        // 旋转页按可视尺寸适配舞台：布局盒保持旋转前宽高，缩放后视觉正好放满
        const fitScale = Math.min(1, stage.clientWidth / effW, stage.clientHeight / effH);
        fitW = (swap ? natH : natW) * fitScale;
      }
      img.style.width = Math.max(1, Math.round(fitW * imageZoom.scale)) + "px";
      img.style.transform = rot ? "rotate(" + rot + "deg)" : "";
      $("#imageZoomLevel").textContent = Math.round(imageZoom.scale * 100) + "%";
    }
    function resetImageZoom() {
      imageZoom.scale = 1;
      applyImageZoom();
      $("#imageStage").scrollLeft = 0;
      $("#imageStage").scrollTop = 0;
    }
    function zoomImageAt(clientX, clientY, factor) {
      const stage = $("#imageStage");
      const img = $("#imagePreview");
      const imgRect = img.getBoundingClientRect();
      const fx = imgRect.width ? (clientX - imgRect.left) / imgRect.width : 0.5;
      const fy = imgRect.height ? (clientY - imgRect.top) / imgRect.height : 0.5;
      const stageRect = stage.getBoundingClientRect();
      const anchorX = Math.min(Math.max(clientX, stageRect.left), stageRect.right);
      const anchorY = Math.min(Math.max(clientY, stageRect.top), stageRect.bottom);
      imageZoom.scale = clampScale(imageZoom.scale * factor);
      applyImageZoom();
      const newRect = img.getBoundingClientRect();
      stage.scrollLeft += stageRect.left + fx * newRect.width - anchorX;
      stage.scrollTop += stageRect.top + fy * newRect.height - anchorY;
      if (imageZoom.scale === 1) { stage.scrollLeft = 0; stage.scrollTop = 0; }
    }
    function showPreviewAt(index) {
      if (!previewState.items.length) return;
      previewState.index = Math.min(Math.max(index, 0), previewState.items.length - 1);
      const item = previewState.items[previewState.index];
      previewState.rotation = ((Number(item.rotation) || 0) % 360 + 360) % 360;
      $("#previewRotateLeft").hidden = !previewState.ctx;
      $("#previewRotateRight").hidden = !previewState.ctx;
      $("#imagePreviewError").hidden=true;
      $("#imagePreview").hidden=false;
      $("#imagePreview").src = item.src;
      $("#imagePreviewTitle").textContent = item.label;
      $("#imagePreviewMeta").textContent = item.meta || "";
      $("#imagePreviewMeta").hidden = !item.meta;
      $("#imagePreviewIndex").textContent = (previewState.index + 1) + " / " + previewState.items.length;
      $('[data-action="preview-prev"]').disabled = previewState.index === 0;
      $('[data-action="preview-next"]').disabled = previewState.index === previewState.items.length - 1;
      resetImageZoom();
    }
    let textbookSearchSequence = 0;
    let textbookSearchFilters;
    async function showTextbooks(pageOffset) {
      const seq = ++textbookSearchSequence;
      if (pageOffset === undefined) {
        textbookSearchFilters={q:$("#textbookQuery").value,subject:$("#textbookSubject").value,grade:$("#textbookGrade").value};
        pageOffset=0;
      }
      const query = new URLSearchParams({...textbookSearchFilters,pageOffset});
      $("#textbookStatus").textContent = "正在查找…";
      try {
        const response = await fetch("/api/textbooks?" + query);
        if (!response.ok) throw new Error("教材读取失败，请重试。");
        const {books,pages,stats,nextPageOffset} = await response.json();
        if (seq !== textbookSearchSequence) return;
        const item = (ref,page) => {
          const edition=[ref.edition,'文件版本 '+ref.bookId.slice(0,10)].filter(Boolean).join(' · ');
          const detail=edition+' · '+(ref.pdfPage?'PDF 第 '+page+' 页':ref.pageCount+' 页');
          const original = ref.pdfPage ? '' : '<a class="btn ghost" target="_blank" rel="noopener" href="/api/textbooks/'+encodeURIComponent(ref.bookId)+'/original.pdf">打开原版 PDF</a>';
          return '<li><button class="btn ghost textbook-result" type="button" data-action="open-book-page" data-book="'+escapeHtml(ref.bookId)+'" data-page="'+page+'" data-count="'+ref.pageCount+'" data-label="'+escapeHtml(ref.title)+'" data-edition="'+escapeHtml(edition)+'"><strong>'+escapeHtml(ref.title)+'</strong><small>'+escapeHtml(detail)+'</small></button>'+original+'</li>';
        };
        const turnPage=(offset,label)=>'<button class="btn ghost" type="button" data-action="textbook-page-results" data-offset="'+offset+'">'+label+'</button>';
        const previous=pageOffset?turnPage(Math.max(0,pageOffset-30),'上一页匹配结果'):'';
        const next=Number.isInteger(nextPageOffset)?turnPage(nextPageOffset,'下一页匹配结果'):'';
        $("#textbookMatches").innerHTML = (books.length?'<h3>书目</h3><ul>'+books.map(row=>item(row,1)).join("")+'</ul>':'')+
          (pages.length?'<h3>匹配页</h3><ul>'+pages.map(row=>item(row,row.pdfPage)).join("")+'</ul>':'')+
          (previous||next?'<nav aria-label="匹配页翻页">'+previous+next+'</nav>':'');
        $("#textbookStatus").textContent = "已入库 "+stats.books+" 册 · "+stats.pages+" 页。"+(books.length||pages.length?"找到 "+books.length+" 册"+(pages.length?"，显示第 "+(pageOffset+1)+" 至 "+(pageOffset+pages.length)+" 个匹配页":"")+"。":"没有找到符合条件的教材。");
      } catch (error) { if(seq===textbookSearchSequence){$("#textbookStatus").textContent=error.message+($("#textbookMatches").children.length?' 已保留上次结果。':'');} }
    }
    $("#openTextbookLibrary").onclick=()=>{$("#textbookLibrary").showModal();void showTextbooks();};
    $("#textbookSearch").onsubmit=event=>{event.preventDefault();void showTextbooks();};
    function openPreview(items, index, ctx) {
      previewState.items = items;
      previewState.ctx = ctx && typeof ctx.onRotate === "function" ? ctx : null;
      $("#imageDialog").showModal();
      showPreviewAt(index);
    }
    (function bindImageStage() {
      const stage = $("#imageStage");
      const img = $("#imagePreview");
      stage.addEventListener("wheel", (event) => {
        if (!(event.ctrlKey || event.metaKey)) return;
        event.preventDefault();
        zoomImageAt(event.clientX, event.clientY, event.deltaY < 0 ? 1.2 : 1 / 1.2);
      }, { passive: false });
      let panning = null;
      stage.addEventListener("pointerdown", (event) => {
        if (event.button !== 0 || event.pointerType !== "mouse") return;
        panning = { id: event.pointerId, x: event.clientX, y: event.clientY, sl: stage.scrollLeft, st: stage.scrollTop };
        try { stage.setPointerCapture(event.pointerId); } catch {}
        stage.classList.add("grabbing");
      });
      stage.addEventListener("pointermove", (event) => {
        if (!panning || event.pointerId !== panning.id) return;
        stage.scrollLeft = panning.sl - (event.clientX - panning.x);
        stage.scrollTop = panning.st - (event.clientY - panning.y);
      });
      const endPan = (event) => {
        if (!panning || event.pointerId !== panning.id) return;
        panning = null;
        stage.classList.remove("grabbing");
      };
      stage.addEventListener("pointerup", endPan);
      stage.addEventListener("pointercancel", endPan);
      stage.addEventListener("dblclick", (event) => {
        if (imageZoom.scale > 1) resetImageZoom();
        else zoomImageAt(event.clientX, event.clientY, 2);
      });
      img.addEventListener("load", () => { if ($("#imageDialog").open) applyImageZoom(); });
      img.addEventListener("error",()=>{if($("#imageDialog").open){img.hidden=true;$("#imagePreviewError").hidden=false;}});
      $("#imageDialog").addEventListener("close", () => {
        previewState.items = [];
        previewState.index = 0;
        previewState.rotation = 0;
        previewState.ctx = null;
        img.removeAttribute("src");
        resetImageZoom();
      });
      document.addEventListener("keydown", (event) => {
        if (!$("#imageDialog").open) return;
        if (event.key === "ArrowLeft") showPreviewAt(previewState.index - 1);
        if (event.key === "ArrowRight") showPreviewAt(previewState.index + 1);
      });
    })();
    function openPost(id) {
      const post = state.posts.find((item) => item.id === id);
      if (!post) return;
      state.currentPostId = id;
      renderPostDetail();
      switchScreen("s0c");
    }
    // 错题详情：点击错题行弹出完整题干信息（公式渲染 + 重点标注）
    let currentMistake = null;
    function openMistakeDetail(mistakeId) {
      const item = state.mistakes.find((mistake) => mistake.id === mistakeId);
      if (!item) return;
      const answer = state.answers.find((candidate) => candidate.id === item.answerId);
      const question = answer && Array.isArray(answer.review) ? answer.review[item.questionIndex] : null;
      currentMistake = item;
      $("#mistakeDetailTitle").textContent = "第 " + item.questionNo + " 题 · " + (item.source || "作答记录");
      $("#mistakeDetailBody").innerHTML = [
        '<p class="muted small">' + escapeHtml([item.studentId ? (studentById(item.studentId) || {}).name : "", item.subject, item.studentName, item.errorType, formatPostDate({ collectedAt: item.collectedAt })].filter(Boolean).join(" · ")) + '</p>',
        '<p><span class="muted small">判定结果：</span><span class="pill ' + (item.result === "正确" ? "green" : "amber") + '">' + escapeHtml(item.result) + '</span></p>',
        question ? reviewStem(question) + reviewTextbookLinks(question) : "",
        question ? '<p><span class="muted small">学生作答：</span>' + (renderHighlight(question.studentAnswer) || '<span class="muted">（空）</span>') + '</p>' : "",
        question ? '<p><span class="muted small">正确答案：</span>' + (renderHighlight(question.correctAnswer) || '<span class="muted">（空）</span>') + '</p>' : "",
        question ? '<p><span class="muted small solution-caption">解题说明</span>' + (renderSolution(question.solutionSummary) || '<span class="muted">（空）</span>') + '</p>' : "",
        (item.knowledgePoints || []).length ? '<div class="tag-list">' + item.knowledgePoints.map((tag) => '<span class="tag">' + escapeHtml(tag) + '</span>').join("") + '</div>' : "",
        '<div class="toolbar" style="margin-top:12px">' +
          (answer && answer.pageOrder.length ? '<button class="btn small-btn" type="button" data-action="open-mistake-answer-pages" data-answer-id="' + escapeHtml(answer.id) + '">查看作答原页（' + answer.pages + ' 张）</button>' : '') +
          (linkedPostOf(answer) ? '<button class="btn small-btn" type="button" data-action="open-mistake-post-pages" data-post-id="' + escapeHtml(linkedPostOf(answer).id) + '">查看原卷</button>' : '') +
        '</div>'
      ].join("");
      renderMathIn($("#mistakeDetailBody"));
      $("#mistakeMasteryBtn").textContent = item.status === "mastered" ? "重新复习" : "标记已掌握";
      $("#mistakeMasteryBtn").disabled = !answer || !question;
      $("#mistakeReportBtn").disabled = !answer;
      $("#mistakeDialog").showModal();
    }
    $("#mistakeMasteryBtn").addEventListener("click", async () => {
      if (!currentMistake) return;
      const answer = state.answers.find((candidate) => candidate.id === currentMistake.answerId);
      if (!answer) return;
      try {
        const review = answer.review.map((question, index) => index === currentMistake.questionIndex ? { ...question, mastered: !question.mastered } : question);
        await desktop.saveAnswerReview(answer.id, review, true);
        currentMistake = null;
        $("#mistakeDialog").close();
        await loadAnswers();
        toast("掌握状态已更新");
      } catch (error) { toast("更新掌握状态失败：" + (error.message || "请重试")); }
    });
    $("#mistakeReportBtn").addEventListener("click", () => {
      if (!currentMistake) return;
      const answerId = currentMistake.answerId;
      currentMistake = null;
      $("#mistakeDialog").close();
      openAnswerReport(answerId);
    });
    // 右键图片菜单：预览 / 前移 / 后移 / 移除（帖子、待保存作答、批阅三处通用）
    const tileMenuState = { kind: null, index: -1 };
    function closeTileMenu() {
      $("#tileContextMenu").hidden = true;
    }
    async function performTileAction(action) {
      const { kind, index } = tileMenuState;
      if (kind === "post") {
        const post = activePost();
        if (!post) return;
        if (action === "preview" && post.images && index >= 0 && index < post.pageOrder.length) {
          openPreview(post.pageOrder.map((file, pageAt) => ({ src: postImageUrl(post, file), label: post.title + " · 第 " + (pageAt + 1) + " 页", rotation: postImageRotation(post, file) })), index, postRotateContext(post));
        }
        if (action === "move-up" || action === "move-down") {
          reorderPostPages(index, action === "move-up" ? index - 1 : index + 1);
        }
        if (action === "remove") {
          const file = post.pageOrder[index];
          if (desktop && post.images && typeof file === "string") {
            try {
              const saved = await desktop.removePostPage(post.id, file);
              Object.assign(post, saved);
              renderPostDetail();
              renderPosts();
              toast("已从打印移除第 " + (index + 1) + " 页；可点「恢复已移除的 " + post.removedImages + " 页」还原");
            } catch (error) { toast("移除图片失败：" + (error.message || "请重试")); }
          } else {
            post.pageOrder.splice(index, 1);
            post.pages = post.pageOrder.length;
            renderPostDetail();
          }
        }
      } else if (kind === "grade") {
        if (action === "preview") {
          const page = state.gradePages[index];
          if (page) {
            openPreview(state.gradePages.map((item, pageAt) => ({ src: "data:" + item.mime + ";base64," + item.base64, label: "学生作答 · 第 " + (pageAt + 1) + " 页", rotation: item.rotation || 0 })), index, gradeRotateContext());
          }
        }
        if (action === "move-up" || action === "move-down") {
          const moved = moveItem(state.gradePages, index, action === "move-up" ? -1 : 1);
          toast(moved ? "页面顺序已调整" : "已经到最前或最后");
          renderPageGrid("grade");
        }
        if (action === "remove") {
          state.gradePages.splice(index, 1);
          renderPageGrid("grade");
        }
      } else if (kind === "answer") {
        const answer = state.currentAnswer;
        if (!answer) return;
        if (action === "preview" && index >= 0 && index < answer.pageOrder.length) {
          openPreview(answer.pageOrder.map((file, pageAt) => ({ src: postImageUrl(answer, file), label: answer.title + " · 作答第 " + (pageAt + 1) + " 页" })), index);
        }
        if (action === "move-up" || action === "move-down") {
          reorderAnswerPages(index, action === "move-up" ? index - 1 : index + 1);
        }
        if (action === "remove") {
          if (answer.pageOrder.length <= 1) { toast("至少保留一张作答图片"); return; }
          try {
            const saved = await desktop.removeAnswerPage(answer.id, answer.pageOrder[index]);
            state.currentAnswer = { ...answer, ...saved };
            renderReviewPages(state.currentAnswer);
            toast("已移除第 " + (index + 1) + " 张作答图片；可点「恢复已移除的 " + answer.removedImages + " 页」还原");
          } catch (error) { toast("移除作答图片失败：" + (error.message || "请重试")); }
        }
      }
    }
    document.addEventListener("contextmenu", (event) => {
      const tile = event.target.closest(".page-tile");
      const container = tile && tile.closest("#postPages, #gradePages, #reviewPages");
      if (!container) { closeTileMenu(); return; }
      if (container.id !== "gradePages" && document.documentElement.dataset.lanRole !== "parent") { closeTileMenu(); return; }
      event.preventDefault();
      tileMenuState.kind = container.id === "postPages" ? "post" : container.id === "gradePages" ? "grade" : "answer";
      tileMenuState.index = Number(tile.dataset.index);
      const menu = $("#tileContextMenu");
      menu.hidden = false;
      menu.style.left = Math.min(event.clientX, window.innerWidth - menu.offsetWidth - 8) + "px";
      menu.style.top = Math.min(event.clientY, window.innerHeight - menu.offsetHeight - 8) + "px";
    });
    document.addEventListener("click", (event) => {
      const item = event.target.closest("[data-menu-action]");
      if (item) {
        const action = item.dataset.menuAction;
        closeTileMenu();
        performTileAction(action);
        return;
      }
      if (!event.target.closest("#tileContextMenu")) closeTileMenu();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeTileMenu();
    });
    window.addEventListener("blur", closeTileMenu);
    window.addEventListener("resize", closeTileMenu);
    async function loadPosts(shouldRender = true) {
      const ticket = studentFocus.ticket();
      if (!desktop) { if (shouldRender) renderPosts(); return; }
      try {
        const rows = await desktop.listPosts();
        if (!studentFocus.accepts(ticket)) return;
        state.posts = rows.filter(record => record.studentId === state.activeStudentId);
        if (shouldRender) renderPosts();
      } catch (error) {
        console.error("Unable to load local posts:", error);
        if (shouldRender) toast("读取本地试卷库失败：" + (error.message || "请重试"));
      }
    }
    async function persistPostOrder(post) {
      if (!desktop || !post.images) return;
      try {
        const saved = await desktop.reorderPost(post.id, post.pageOrder);
        Object.assign(post, saved);
      } catch (error) {
        await loadPosts(false);
        renderPostDetail();
        toast("保存页面顺序失败：" + (error.message || "请重试"));
      }
    }
    async function persistAnswerOrder(order) {
      if (!desktop || !state.currentAnswerId) return;
      try {
        const saved = await desktop.reorderAnswer(state.currentAnswerId, order);
        state.currentAnswer = { ...state.currentAnswer, ...saved };
        renderReviewPages(state.currentAnswer);
      } catch (error) {
        await openAnswer(state.currentAnswerId);
        toast("保存作答页顺序失败：" + (error.message || "请重试"));
      }
    }
    function renderHome() {
      if(document.documentElement.dataset.lanRole==='parent'){
        const papers=state.answers.filter(answer=>answer.autoFeedback);
        const rows=papers.flatMap(answer=>answer.review||[]);
        const released=rows.filter(q=>q.feedbackDecision?.initialStatus==='released');
        const changed=released.filter(q=>q.feedbackDecision.source==='parent'&&q.result!==q.feedbackDecision.initialResult);
        const held=rows.filter(q=>q.feedbackDecision?.initialStatus==='held').length;
        const waits=papers.filter(answer=>answer.review?.some(q=>q.feedbackDecision?.initialStatus==='released'))
          .map(a=>(Date.parse(a.autoFeedback.publishedAt)-Date.parse(a.collectedAt))/1000).filter(n=>Number.isFinite(n)&&n>=0).sort((a,b)=>a-b);
        const duration=waits.length?'；上传至首次反馈中位用时 '+Math.round((waits[(waits.length-1)>>1]+waits[waits.length>>1])/2)+' 秒':'';
        $("#automationFeedbackMetrics").textContent=papers.length?'当前学生共 '+papers.length+' 份逐题反馈作业，每 10 份平均首轮转人工 '+Number((10*held/papers.length).toFixed(1))+' 题；自动反馈 '+released.length+' 题，家长改判 '+changed.length+' 题'+duration+'。':'';
      }
      const feedbackCount = window.QuestionFeedback.renderTasks(state.answers);
      const pending = state.answers.filter(answer => answer.reviewStatus !== "confirmed");
      $("#homeReviewSummary").textContent = pending.length ? pending.length + " 份 · " + pending[0].title : "没有待核对的作答。";
      $("#homeReview").hidden = !pending.length;
      $("#homeReview").dataset.id = pending[0]?.id || "";
      $("#homeReviewRow").hidden = !pending.length;
      const drafts = state.trainingHistory.filter(training => training.status === "draft");
      $("#homeDraftSummary").textContent = drafts.length === 1 ? drafts[0].topic : drafts.length + " 组待审核练习";
      $("#homeDraftPractice").hidden = !drafts.length;
      $("#homeDraftPractice").textContent = drafts.length > 1 ? "选择待审练习" : "去审核";
      $("#homeDraftRow").hidden = !drafts.length;
      const todo = feedbackCount + pending.length + drafts.length;
      $("#homeTodoCount").textContent = String(todo);
      $("#homeTodoCount").hidden = !todo;
      $("#homeTodoEmpty").hidden = Boolean(todo);
      const name = studentById(state.activeStudentId)?.name || "";
      const hour = new Date().getHours();
      $("#homeGreeting").textContent = (hour < 11 ? "早上好" : hour < 13 ? "中午好" : hour < 18 ? "下午好" : "晚上好") + (name ? "，" + name : "") + "！";
      const published = state.trainingHistory.filter(row => row.status === "approved" && row.studentId === state.activeStudentId);
      const pendingPractice = published.filter(row => row.progress?.childTodo);
      const next = pendingPractice.find(row => row.progress.status === "in_progress") || pendingPractice[0];
      $("#homeChildPractice").dataset.id = next?.id || "";
      $("#homeChildPractice").textContent = next?.progress.status === "in_progress" ? "继续练习 →" : next?.progress.status === "awaiting_photo" ? "查看纸上题 →" : "开始练习 →";
      $("#homeChildPractice").hidden = !next;
      $("#homeUpload").dataset.id = pendingPractice.find(row => row.progress.paperStatus === "needed")?.id || "";
      $("#homePracticeRecords").hidden = !published.length;
      $("#homePracticeList").innerHTML = published.map(row => '<li><button type="button" class="btn ghost" data-action="home-practice" data-id="' + escapeHtml(row.id) + '">' + escapeHtml(row.topic) + ' · ' + escapeHtml(progressLabel(row.progress)) + '</button></li>').join("");
      window.ChildHome.render(state.answers,next,window.CoachingWorkbench.getChildHomeGrowth?.(),state.currentAnswer);
      const standard = state.learningStats?.standardTopics || [];
      const unmatched = state.learningStats?.unmatchedTopics || [];
      const topics = [...standard, ...unmatched];
      const activeMistakes = state.mistakes.filter(item => item.status === "active").length;
      $("#homeChildMistakes").textContent = activeMistakes ? "有 " + activeMistakes + " 道题等你再试一次。" : "现在没有要再练的错题。";
      const weak = topics.filter(topic => topic.activeCount > 0).sort((a, b) => b.activeCount - a.activeCount)[0];
      $("#homeNextSummary").textContent = weak ? weak.name + " · " + weak.activeCount + " 道待复习" : "暂无待巩固的知识点。";
      $("#homeWeakTopic").hidden = !weak;
      $("#homeWeakTopic").dataset.id = weak?.topicId || "";
      $("#homeWeakTopic").dataset.name = weak?.name || "";
      $("#homeWeakPractice").hidden = !weak?.topicId;
      $("#homeWeakPractice").dataset.id = weak?.topicId || "";
      $$("[data-student-name]").forEach(node => { node.textContent = name || "孩子"; });
      renderMistakeTopics(topics);
    }
    function topicMistakes(topic) {
      if (topic.id) return state.mistakes.filter(item => item.topicRefs.some(ref => ref.topicId === topic.id && ref.status === "confirmed"));
      return state.mistakes.filter(item => !item.topicRefs.some(ref => ref.status === "confirmed") && (item.knowledgePoints.length ? item.knowledgePoints : ["未标记知识点"]).includes(topic.name));
    }
    // 错题按知识点：只列孩子错过的知识点；其余知识点放在下面的「找其他知识点」里。
    function renderMistakeTopics(topics) {
      const parent = document.documentElement.dataset.lanRole === "parent";
      const groups = $("#mistakeTopicGroups");
      groups.innerHTML = topics.map(topic => {
        const items = topicMistakes({ id: topic.topicId, name: topic.name });
        const active = topic.activeCount > 0;
        const rows = items.slice(0, 3).map(item => '<li><span>' + escapeHtml(item.title) + '</span>' + (item.errorType && item.errorType !== "未标记" ? '<small class="muted">' + escapeHtml(item.errorType) + '</small>' : '') + '</li>').join("") + (items.length > 3 ? '<li class="muted">还有 ' + (items.length - 3) + ' 题</li>' : '');
        const key = topic.topicId ? 'data-topic-id="' + escapeHtml(topic.topicId) + '"' : '';
        return '<article class="topic-card' + (active ? '' : ' done') + '"><div class="topic-head"><h3>' + escapeHtml(topic.name) + '</h3><span class="pill ' + (active ? 'amber">错 ' + topic.activeCount + ' 题' : 'green">复习后做对了') + '</span></div>' +
          (rows ? '<ul class="topic-mistakes">' + rows + '</ul>' : '') +
          (topic.topicId ? '' : '<p class="muted small">还没关联到标准知识点</p>') +
          '<div class="toolbar"><button class="btn ghost" type="button" data-action="topic-mistakes" ' + key + ' data-topic-name="' + escapeHtml(topic.name) + '">' + (active ? '看全部错题' : '看错题') + '</button>' +
          (parent && topic.topicId ? '<button class="btn primary" type="button" data-action="topic-practice" ' + key + '>' + (active ? '出一组练习' : '再出一组') + '</button>' : '') +
          (topic.topicId ? '<button class="btn ghost" type="button" data-standard-topic="' + escapeHtml(topic.topicId) + '">' + (parent ? '诊断' : '测一测') + '</button>' : '') +
          '</div></article>';
      }).join("");
      groups.hidden = !topics.length;
      $("#mistakeTopicEmpty").hidden = Boolean(topics.length);
    }
    async function startTopicPractice(topicId) {
      if (!topicId) return;
      const ticket = studentFocus.ticket();
      $("#practiceTopicSearch").value = "";
      await window.PracticeWorkbench.refreshTopics({topicId});
      if (!studentFocus.accepts(ticket)) return;
      state.practiceDiagnosis = null;
      window.PracticeWorkbench.setCauseRefs(topicId);
      window.PracticeWorkbench.setReviewTopic(topicId);
      switchScreen("s6");
    }
    function showTopicMistakes(topic) {
      state.mistakeTopic = topic.id || topic.name ? topic : null;
      state.mistakePage = 1;
      switchScreen("s5");
      setMistakeView("questions");
      renderMistakes();
    }
    function hasStudentDraft() {
      return Boolean(document.querySelector("#renameDialog[open]")) || window.KnowledgeWorkspace.hasDraft() || state.gradePages.length > 0 || (state.reviewDraft.length > 0 && JSON.stringify(state.reviewPreviewMode ? state.reviewDraft : collectReviewQuestions()) !== JSON.stringify(state.currentAnswer?.review || []));
    }
    function clearStudentWorkspace() {
      reviewOpenVersion++;
      clearReviewRecovery();
      unconfirmedReviewRequest = null;
      window.PiWorkspace?.reset();
      window.KnowledgeWorkspace.reset();
      window.CoachingWorkbench.reset();
      state.posts = []; state.answers = []; state.trainingHistory = []; state.mistakes = [];
      state.practiceHistoryLoaded = false;
      itemJobs = []; itemJobsVersion++;
      setPracticeOptions();
      $("#practiceDetails").open = false;
      $("#homeDraftList").replaceChildren();
      state.learningStats = null; state.currentPostId = null; state.currentAnswerId = null;
      state.currentAnswer = null; state.reviewDraft = []; state.gradePages = [];
      state.training = null; state.practiceDiagnosis = null; state.mistakeTopic = null; state.trainingAnswersViewed = false; state.reviewPreviewMode = false; window.PracticeWorkbench.reset();
      state.mistakeSelection.clear(); state.visibleMistakeIds = [];
      previewState.items = []; previewState.index = 0; previewState.rotation = 0; previewState.ctx = null; $("#imagePreview").removeAttribute("src");
      for (const key of ["postPage", "answerPage", "mistakePage", "reportPage", "trainingPage"]) state[key] = 1;
      document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
      document.querySelectorAll('input[type="file"]').forEach(input => input.value = "");
      for (const id of ["gradeTitle", "postSearch"]) { const input = $("#" + id); if (input) input.value = ""; }
      for (const id of ["postPages", "reviewPages", "reviewQuestionList", "reportQuestions", "trainingQuestions", "trainingDetailQuestions", "trainingDetailAnswers", "mistakeDetailBody"]) { const node = $("#" + id); if (node) node.innerHTML = ""; }
      for (const id of ["postDetailTitle", "reviewAnswerTitle", "reportTitle", "trainingDetailTitle"]) { const node = $("#" + id); if (node) node.textContent = "尚未选择当前学生的资料"; }
      for (const id of ["postDetailMeta", "reviewAnswerMeta", "reportMeta", "reportSummary"]) { const node = $("#" + id); if (node) node.textContent = ""; }
      document.querySelectorAll('.filter-select, #mistakeFilter, #mistakeDateFilter, #mistakeTopicFilter, #mistakeErrorFilter').forEach(select => { if ([...select.options].some(option => option.value === "all")) select.value = "all"; });
      renderPosts(); renderAnswers(); renderMistakes(); renderTrainingHistory();
      renderPageGrid("grade"); renderHome();
    }
    async function setActiveStudentSelection(id) {
      if (!id || id === state.activeStudentId) { renderStudentControls(); return; }
      if (studentFocus.pending || studentFocus.changing || desktop?.isStudentBusy?.()) {
        renderStudentControls(); toast("当前操作尚未完成，请完成后再切换学生"); return;
      }
      if (hasStudentDraft() && !await confirmAction("切换学生？", "当前未保存的作答图片或批阅修改将清空，已保存资料不会删除。", "切换学生")) { renderStudentControls(); return; }
      const previous = currentScreen() || "s0b";
      try {
        await studentFocus.change(async () => {
          document.querySelector("main").inert = true;
          const context = await desktop.setActiveStudent(id);
          state.activeStudentId = context.studentId; state.students = context.students;
          studentFocus.set(context.studentId);
          clearStudentWorkspace(); renderStudentControls();
          const destination = navForScreen[previous] || previous;
          switchScreen(destination, { focus: false });
        });
        await Promise.all([loadPosts(), loadAnswers(), loadTrainingHistory(), window.CoachingWorkbench.loadGrowth()]);
        toast("已切换到 " + (state.students.find(student => student.id === state.activeStudentId)?.name || "当前学生"));
        await recoverPhotoSubmissions();
      } catch (error) { toast("切换失败：" + (error.message || "请重试")); }
      finally { document.querySelector("main").inert = false; renderStudentControls(); }
    }
    let editingStudentId = null;
    let editingStudentAvatar = null;
    let avatarEditEpoch = 0;
    function renderAvatarPreview() { $("#studentAvatarPreview").innerHTML = studentAvatar({gender:$("#studentGenderInput").value, avatar:editingStudentAvatar}); }
    function studentAvatar(student) {
      if (student?.avatar && /^data:image\/jpeg;base64,/.test(student.avatar)) return '<img src="' + escapeHtml(student.avatar) + '" alt="" width="42" height="42" />';
      const female = student?.gender === "female";
      return '<img src="/public/shared/assets/avatars/' + (female ? 'student-girl.jpg' : 'student-boy.jpg') + '" alt="" width="42" height="42" />';
    }
    function setCurriculumInputs(curriculum) {
      $("#studentGradeInput").value = curriculum?.grade ?? "";
      $("#studentTermInput").value = curriculum?.term ?? "";
      $("#studentEditionInput").value = curriculum?.edition ?? "";
    }
    function resetStudentEdit() { avatarEditEpoch++; editingStudentAvatar = null; editingStudentId = null; $("#studentNameInput").value = ""; $("#studentGenderInput").value = "male"; setCurriculumInputs(); $("#saveStudentButton").textContent = "添加学生"; $("#cancelStudentEdit").hidden = true; renderAvatarPreview(); }
    function renderStudentRoster() {
      const roster = $("#studentRoster"); if (!roster) return;
      roster.innerHTML = state.students.map(student => '<div class="student-row"><span class="student-avatar" aria-hidden="true">' + studentAvatar(student) + '</span><strong>' + escapeHtml(student.name) + '</strong>' + (student.id === state.activeStudentId ? '<span class="pill green">当前</span>' : '') + '<button class="btn small-btn" type="button" data-action="rename-student" data-id="' + escapeHtml(student.id) + '">编辑</button><button class="btn danger small-btn" type="button" data-action="remove-student" data-id="' + escapeHtml(student.id) + '">移除</button></div>').join("");
    }
    function renderStudentControls() {
      const label = $("#currentStudentLabel");
      const student = studentById(state.activeStudentId);
      label.hidden = document.documentElement.dataset.lanRole === "child";
      label.disabled = !state.studentReady || studentFocus.changing;
      label.textContent = student ? "学生：" + student.name + " ▾" : "添加学生";
      if (student && document.documentElement.dataset.lanRole === "child") $("#workspaceIdentity").textContent = student.name + "的学习";
      $$("[data-student-name]").forEach(node => { node.textContent = student?.name || "孩子"; });
      label.setAttribute("aria-label", student ? "切换学生，当前是 " + student.name : "添加学生");
      $("#studentSwitchList").innerHTML = state.students.map(item => '<button type="button" class="student-row" data-action="select-student" data-id="' + escapeHtml(item.id) + '"><span class="student-avatar" aria-hidden="true">' + studentAvatar(item) + '</span><strong>' + escapeHtml(item.name) + '</strong>' + (item.id === state.activeStudentId ? '<span class="pill green">当前</span>' : '') + '</button>').join("");
      renderStudentRoster();
    }
    async function loadStudents(reset = false) {
      if (!desktop || !desktop.getStudentContext) return;
      try {
        const context = await desktop.getStudentContext();
        photoAccountId=context.userId;
        const changed = context.studentId !== state.activeStudentId;
        state.students = context.students; state.activeStudentId = context.studentId;
        studentFocus.set(context.studentId); state.studentReady = true;
        if (changed || reset) { clearStudentWorkspace(); const current = currentScreen(); if (navForScreen[current]) switchScreen(navForScreen[current], { focus: false }); }
        renderStudentControls();
        await Promise.all([loadPosts(), loadAnswers(), loadTrainingHistory(), window.CoachingWorkbench.loadGrowth()]);
        await recoverPhotoSubmissions();
      } catch (error) { toast("读取学生资料失败：" + (error.message || "请重试")); }
    }
    async function addStudent() {
      const input = $("#studentNameInput");
      const name = input.value.trim();
      if (!name) { input.focus(); return; }
      if (!desktop || typeof desktop.createStudent !== "function") { toast("操作暂不可用，请刷新后重试"); return; }
      try {
        const gender = $("#studentGenderInput").value;
        const grade = Number($("#studentGradeInput").value);
        const term = $("#studentTermInput").value;
        const edition = $("#studentEditionInput").value.trim();
        if (grade && (!term || !edition)) {
          toast("请选择册次并填写数学教材版本");
          $(term ? "#studentEditionInput" : "#studentTermInput").focus();
          return;
        }
        const curriculum = grade ? {grade, term, edition} : null;
        const student = editingStudentId ? await desktop.renameStudent(editingStudentId, name, gender, editingStudentAvatar, curriculum) : await desktop.createStudent(name, gender, editingStudentAvatar, curriculum);
        const updated = Boolean(editingStudentId);
        resetStudentEdit();
        input.value = "";
        await loadStudents();
        toast((updated ? "已更新学生：" : "已添加学生：") + student.name);
      } catch (error) { toast("添加学生失败：" + (error.message || "请重试")); }
    }
    async function exportPdf(task, print = false) {
      const preview = print ? window.open("about:blank", "_blank") : null;
      if (preview) {
        preview.opener = null;
        preview.document.title = "正在准备打印";
      }
      try {
        const result = await task();
        if (preview && !preview.closed) preview.location.replace(result.download);
        else toast(print ? "打印版已生成，可从通知打开。" : "PDF 已生成，请查看下载。");
      } catch (error) {
        preview?.close();
        toast(error.message || "导出失败，请重试");
      }
    }
    function exportActivePost(print, post = activePost()) {
      if (!post) return;
      return exportPdf(() => desktop.generatePostPdf(post.id, post.pageOrder, post.title, {print}), print);
    }
    function exportReportPdf(button) {
      const answer = state.currentAnswer;
      if (!answer) return;
      const print = button.dataset.print === "true";
      const mistakesOnly = button.dataset.mistakes === "true";
      const title = answer.title + (mistakesOnly ? " · 错题" : " · 批阅报告");
      return exportPdf(() => desktop.exportWorkspacePdf(title, {answerId: answer.id, mistakesOnly, print}), print);
    }
    function openGuide() {
      const dialog = $("#guideDialog");
      if (!dialog.open) dialog.showModal();
    }

    $$("[data-screen]").forEach((button) => button.addEventListener("click", () => switchScreen(button.dataset.screen)));
    $$("[data-mistake-view]").forEach(button => button.addEventListener("click", () => setMistakeView(button.dataset.mistakeView)));
    $$("[data-review-filter]").forEach(button => button.addEventListener("click", () => {
      state.reviewFilter = button.dataset.reviewFilter;
      applyReviewFilter();
    }));
    $$("[data-report-filter]").forEach(button => button.addEventListener("click", () => {
      state.reportFilter = button.dataset.reportFilter;
      state.reportPage = 1;
      renderReport(state.currentAnswer);
    }));
    $("#reviewQuestionList").addEventListener("change", event => {
      if (event.target.matches('[data-field="result"]')) applyReviewFilter();
    });
    document.addEventListener("click", event => {
      $$(".export-menu[open]").forEach(menu => { if (!menu.contains(event.target)) menu.open = false; });
    });
    document.addEventListener("keydown", event => {
      const menu = event.target.closest(".export-menu[open]");
      if (event.key !== "Escape" || !menu) return;
      event.preventDefault();
      menu.open = false;
      menu.querySelector("summary").focus();
    });
      const bindStudentOperation = fn => (...args) => studentFocus.run(() => fn(...args)).catch(error => toast(error.message || "操作失败"));
    addImportedFiles = bindStudentOperation(addImportedFiles);
    addImagesToActivePost = bindStudentOperation(addImagesToActivePost);
    addPages = bindStudentOperation(addPages);
    saveAnswerRecord = bindStudentOperation(saveAnswerRecord);
    saveReview = bindStudentOperation(saveReview);
    requestAiAnswerReview = bindStudentOperation(requestAiAnswerReview);
    generateTraining = bindStudentOperation(generateTraining);
    exportActivePost = bindStudentOperation(exportActivePost);
    exportReportPdf = bindStudentOperation(exportReportPdf);
    performTileAction = bindStudentOperation(performTileAction);
    persistPostOrder = bindStudentOperation(persistPostOrder);
    persistAnswerOrder = bindStudentOperation(persistAnswerOrder);
    if (desktop) {
      desktop.onPostsChanged(async () => {
        if(hasStudentDraft())return;
        await loadPosts();
        if ($("#s0c").classList.contains("active")) renderPostDetail();
      });
      desktop.onAnswersChanged((detail) => {
        if(hasStudentDraft())return;
        void loadAnswers();
        void loadTrainingHistory();
      });
      desktop.onStudentsChanged(value => { void loadStudents(Boolean(value?.reset)); });
      $("#studentGenderInput").addEventListener("change", renderAvatarPreview);
      $("#studentNameInput").addEventListener("keydown", (event) => {
        if (event.key === "Enter") { event.preventDefault(); void addStudent(); }
      });
    }
    $("#postList").addEventListener("click", async (event) => {
      const button = event.target.closest("[data-action]");
      if (!button) return;
      const post = state.posts.find((item) => item.id === button.dataset.id);
      if (!post) return;
      if (button.dataset.action === "open-post") openPost(post.id);
      if (button.dataset.action === "rename-post") {
        const title = await promptText("修改试卷名称", post.title, "例如：八年级数学第一次月考");
        if (title === null) return;
        if (!title) { toast("名称不能为空"); return; }
        if (title !== post.title) {
          try {
            if (desktop && post.images) Object.assign(post, await desktop.renamePost(post.id, title));
            else post.title = title;
            renderPosts();
          } catch (error) { toast("重命名失败：" + (error.message || "请重试")); }
        }
      }
      if (button.dataset.action === "delete-post") {
        const confirmed = await confirmAction("删除试卷记录", "将删除「" + post.title + "」和本地图片文件，删除后无法恢复。", "删除", { destructive: true });
        if (!confirmed) return;
        try {
          if (desktop && post.images) await desktop.deletePost(post.id);
          state.posts = state.posts.filter((item) => item.id !== post.id);
          if (state.currentPostId === post.id) state.currentPostId = null;
          renderPosts();
        } catch (error) { toast("删除失败：" + (error.message || "请重试")); }
      }
    });
    let draggedPostPageIndex = null;
    window.exam2pdfPageReorder.bindTouchReorder($("#postPages"), reorderPostPages);
    window.exam2pdfPageReorder.bindTouchReorder($("#reviewPages"), reorderAnswerPages);
    $("#postPages").addEventListener("dragstart", (event) => {
      const tile = event.target.closest('.page-tile[draggable="true"]');
      if (!tile || event.target.closest(".page-tile-remove")) { event.preventDefault(); return; }
      draggedPostPageIndex = Number(tile.dataset.index);
      tile.classList.add("dragging");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", String(draggedPostPageIndex));
    });
    $("#postPages").addEventListener("dragover", (event) => {
      const tile = event.target.closest('.page-tile[draggable="true"]');
      if (!tile || draggedPostPageIndex === null) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      $$('.page-tile[draggable="true"]', $("#postPages")).forEach((item) => item.classList.toggle("drop-target", item === tile));
    });
    $("#postPages").addEventListener("drop", (event) => {
      const tile = event.target.closest('.page-tile[draggable="true"]');
      if (!tile || draggedPostPageIndex === null) return;
      event.preventDefault();
      const from = draggedPostPageIndex;
      const to = Number(tile.dataset.index);
      if (from !== to) reorderPostPages(from, to);
      draggedPostPageIndex = null;
    });
    $("#postPages").addEventListener("dragend", () => {
      draggedPostPageIndex = null;
      $$('.page-tile', $("#postPages")).forEach((tile) => tile.classList.remove("dragging", "drop-target"));
    });
    $("#postPages").addEventListener("click", async (event) => {
      const button = event.target.closest("[data-action]");
      const post = activePost();
      if (!button || !post) return;
      const index = Number(button.dataset.index);
      if (button.dataset.action === "move-post-page") {
        const order = post.pageOrder || (post.pageOrder = Array.from({ length: post.pages }, (_, i) => i + 1));
        const moved = moveItem(order, index, Number(button.dataset.dir));
        toast(moved ? "页面顺序已调整" : "已经到最前或最后");
        renderPostDetail();
        if (moved) persistPostOrder(post);
      }
      if (button.dataset.action === "delete-post-page") {
        // 视图级移除、可随时恢复：直接执行，不弹确认
        const order = post.pageOrder || (post.pageOrder = Array.from({ length: post.pages }, (_, i) => i + 1));
        const file = order[index];
        if (desktop && post.images && typeof file === "string") {
          try {
            const saved = await desktop.removePostPage(post.id, file);
            Object.assign(post, saved);
            renderPostDetail();
            renderPosts();
            toast("已从打印移除第 " + (index + 1) + " 页；可点「恢复已移除的 " + post.removedImages + " 页」还原");
          } catch (error) { toast("移除图片失败：" + (error.message || "请重试")); }
        } else {
          order.splice(index, 1);
          post.pages = order.length;
          renderPostDetail();
        }
      }
    });
    let draggedAnswerPageIndex = null;
    $("#reviewPages").addEventListener("dragstart", (event) => {
      const tile = event.target.closest('.page-tile[draggable="true"]');
      if (!tile || event.target.closest(".page-tile-remove")) { event.preventDefault(); return; }
      draggedAnswerPageIndex = Number(tile.dataset.index);
      tile.classList.add("dragging");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", String(draggedAnswerPageIndex));
    });
    $("#reviewPages").addEventListener("dragover", (event) => {
      const tile = event.target.closest('.page-tile[draggable="true"]');
      if (!tile || draggedAnswerPageIndex === null) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      $$('.page-tile[draggable="true"]', $("#reviewPages")).forEach((item) => item.classList.toggle("drop-target", item === tile));
    });
    $("#reviewPages").addEventListener("drop", async (event) => {
      const tile = event.target.closest('.page-tile[draggable="true"]');
      if (!tile || draggedAnswerPageIndex === null || !state.currentAnswer) return;
      event.preventDefault();
      const from = draggedAnswerPageIndex;
      const to = Number(tile.dataset.index);
      draggedAnswerPageIndex = null;
      reorderAnswerPages(from, to);
    });
    $("#reviewPages").addEventListener("dragend", () => {
      draggedAnswerPageIndex = null;
      $$('.page-tile', $("#reviewPages")).forEach((tile) => tile.classList.remove("dragging", "drop-target"));
    });
    $("#poolDrop").addEventListener("dragover", (event) => { event.preventDefault(); $("#poolDrop").classList.add("over"); });
    $("#poolDrop").addEventListener("dragleave", () => $("#poolDrop").classList.remove("over"));
    $("#poolDrop").addEventListener("drop", (event) => { event.preventDefault(); $("#poolDrop").classList.remove("over"); addImportedFiles(event.dataTransfer.files); });

    document.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-action]");
      if (!button) return;
      const action = button.dataset.action;
      if(action==="retry-image-preview"){showPreviewAt(previewState.index);return;}
      const exportMenu = button.closest(".export-menu");
      if(action==="textbook-page-results"){
        void showTextbooks(Number(button.dataset.offset));return;
      }
      if (action === "open-book-page" && /^[a-f0-9]{64}$/.test(button.dataset.book)) {
        const page=Number(button.dataset.page),count=Number(button.dataset.count);
        if (!Number.isInteger(page)||page<1) return;
        const pageItem=n=>({src:"/api/textbooks/"+button.dataset.book+"/pages/"+n,label:button.dataset.label,meta:[button.dataset.edition,"PDF 第 "+n+" 页"].filter(Boolean).join(" · ")});
        if(Number.isInteger(count)&&count>=page&&count<=10000)openPreview(Array.from({length:count},(_,i)=>pageItem(i+1)),page-1);
        else openPreview([pageItem(page)],0);
        return;
      }
      if (action === "preview-material" && /^[0-9a-f]{64}$/.test(button.dataset.hash)) {
        openPreview([{ src: "/api/materials/" + button.dataset.hash, label: button.dataset.label }], 0);
        return;
      }
      if (exportMenu) {
        exportMenu.open = false;
        exportMenu.querySelector("summary").focus();
      }
      if (action === "show-guide") openGuide();
      if (action === "home-review" && button.dataset.id) await openAnswer(button.dataset.id);
      if (action === "home-drafts") {
        const drafts = state.trainingHistory.filter(record => record.status === "draft");
        if (drafts.length === 1) {renderTrainingRecord(drafts[0]);switchScreen("s7");}
        else if (drafts.length > 1) {
          $("#homeDraftList").innerHTML = drafts.map(record => '<button type="button" class="btn" data-action="open-training" data-id="' + escapeHtml(record.id) + '"><span>' + escapeHtml(record.topic) + ' · ' + record.questions.length + ' 题 · ' + escapeHtml(formatPostDate({collectedAt:record.createdAt})) + '</span>' + trainingJobLabel(record.id) + '</button>').join("");
          paintPracticeItemJobs();
          $("#homeDraftDialog").showModal();
        }
      }
      if (action === "home-weak-topic") showTopicMistakes({ id: button.dataset.id || "", name: button.dataset.name || "" });
      if (action === "topic-mistakes") showTopicMistakes({ id: button.dataset.topicId || "", name: button.dataset.topicName || "" });
      if (action === "clear-topic-filter") { state.mistakeTopic = null; state.mistakePage = 1; renderMistakes(); }
      if (action === "home-weak-practice" || action === "topic-practice") await startTopicPractice(button.dataset.id || button.dataset.topicId);
      if (action === "home-practice") {
        const training = state.trainingHistory.find(record => record.id === button.dataset.id && record.status === "approved");
        if (training) { renderTrainingRecord(training); switchScreen("s7"); }
        else switchScreen("s6");
      }
      if (action === "close-dialog") button.closest("dialog").close();
      if (action === "switch-student") { renderStudentControls(); $("#studentSwitchDialog").showModal(); }
      if (action === "select-student") { $("#studentSwitchDialog").close(); await setActiveStudentSelection(button.dataset.id); }
      if (action === "pick-student-avatar") {
        const epoch = avatarEditEpoch;
        try { const avatar = await desktop.pickStudentAvatar(); if (avatar && epoch === avatarEditEpoch && $("#studentDialog").open) { editingStudentAvatar = avatar; renderAvatarPreview(); } }
        catch (error) { toast(error.message || "头像读取失败"); }
      }
      if (action === "reset-student-avatar") { avatarEditEpoch++; editingStudentAvatar = null; renderAvatarPreview(); }
      if (action === "cancel-student-edit") resetStudentEdit();
      if (action === "manage-students") {
        $("#studentSwitchDialog").close(); resetStudentEdit();
        renderStudentRoster();
        $("#studentDialog").showModal();
        $("#studentNameInput").focus();
      }
      if (action === "add-student") await addStudent();
      if (action === "rename-student") {
        const student = studentById(button.dataset.id);
        if (!student) return;
        desktop?.pinRecord?.("students",student);
        avatarEditEpoch++; editingStudentAvatar = student.avatar || null;
        editingStudentId = student.id;
        $("#studentNameInput").value = student.name;
        $("#studentGenderInput").value = student.gender || "male";
        setCurriculumInputs(student.curriculum);
        renderAvatarPreview();
        $("#saveStudentButton").textContent = "保存修改";
        $("#cancelStudentEdit").hidden = false;
        $("#studentNameInput").focus();
      }
      if (action === "remove-student") {
        if (studentFocus.pending || studentFocus.changing || desktop.isStudentBusy()) { toast("当前操作尚未完成，请稍后移除学生"); return; }
        if (button.dataset.id === state.activeStudentId && hasStudentDraft()) { toast("请先保存或清空当前学生的未保存内容"); return; }
        const student = studentById(button.dataset.id);
        if (!student) return;
        desktop?.pinRecord?.("students",student);
        const confirmed = await confirmAction("移除学生「" + student.name + "」？", "仅能移除没有试卷、作答或训练资料的学生；至少保留一位学生；移除当前学生前请先切换。", "移除", { destructive: true });
        if (!confirmed) return;
        try { await desktop.removeStudent(student.id); await loadStudents(); toast("已移除学生"); }
        catch (error) { toast("移除学生失败：" + (error.message || "请重试")); }
      }
      if (action === "close-guide") button.closest("dialog").close();
      if (action === "pick-post-files") $("#postFiles").click();
      if (action === "pick-post-folder") $("#postFolder").click();
      if (action === "pick-post-detail-files") $("#postDetailFiles").click();
      if (action === "pick-grade") $("#gradeFiles").click();
      if (action === "pick-grade-camera") $("#gradeCamera").click();
      if (action === "home-upload" || action === "submit-training-answer") {
        const training = action === "home-upload" ? state.trainingHistory.find(record => record.id === button.dataset.id) : state.training;
        const picker = $("#gradeTraining");
        if (training?.status === "approved" && state.gradePages.length && picker.value !== training.id) {
          toast("上传页有未保存的作答，请先保存或清空照片。");
          switchScreen("s1b");
          return;
        }
        if (training?.status === "approved") {
          picker.value = training.id;
          if (!$("#gradeTitle").value.trim()) $("#gradeTitle").value = training.topic;
        }
        switchScreen("s1b");
      }
      if (action === "save-answer") await saveAnswerRecord();
      if (action === "open-answer-review" || action === "open-answer-review-shortcut") await openAnswer(button.dataset.id);
      if (action === "open-mistake-detail") openMistakeDetail(button.dataset.id);
      if (action === "toggle-mistake-select-all") {
        const allSelected = state.visibleMistakeIds.length && state.visibleMistakeIds.every((id) => state.mistakeSelection.has(id));
        if (allSelected) state.visibleMistakeIds.forEach((id) => state.mistakeSelection.delete(id));
        else state.visibleMistakeIds.forEach((id) => state.mistakeSelection.add(id));
        updateMistakeSelectionCount();
        renderMistakes();
      }
      if (action === "clear-mistake-selection") {
        state.mistakeSelection.clear();
        updateMistakeSelectionCount();
        renderMistakes();
      }
      if (action === "export-mistake-pdf" || action === "print-mistakes") {
        const print = action === "print-mistakes";
        const items = mistakeActionItems(print ? "打印" : "导出");
        if (!items.length) return;
        await exportPdf(() => desktop.exportMistakePdf("错题集", {selection: items.map(item => item.id), print}), print);
      }
      if (action === "ai-review-answer") await requestAiAnswerReview();
      if (action === "load-ai-review-draft") {
        const candidate = reviewCandidate;
        if (candidate && reviewAnswerIsOpen(candidate.answer) && await confirmAction("载入 AI 草稿？", "载入将替换当前页面的逐题判定。之前保存的结果仍可重新打开查看。", "载入草稿") &&
          candidate === reviewCandidate && reviewAnswerIsOpen(candidate.answer)) applyAiReviewDraft(candidate.draft);
      }
      if (action === "export-answer-pdf") {
        const answer = state.currentAnswer;
        if (!answer) return;
        const print = button.dataset.print === "true";
        await exportPdf(() => desktop.exportAnswerPdf(answer.id, answer.pageOrder, answer.title + " · 作答", {print}), print);
      }
      if (action === "open-answer-report" || action === "open-answer-report-shortcut") await openAnswerReport(button.dataset.id,button.dataset.questionNo,button.dataset.citedPrompt,button.dataset.questionKey);
      if (action === "preview-rotate") {
        if (!previewState.ctx) return;
        const dir = Number(button.dataset.dir) || 1;
        const index = previewState.index;
        const next = ((previewState.rotation + dir * 90) % 360 + 360) % 360;
        previewState.rotation = next;
        if (previewState.items[index]) previewState.items[index].rotation = next;
        applyImageZoom();
        previewState.ctx.onRotate(index, next);
      }
      if (action === "open-answer-pages") {
        const answer = state.currentAnswer || state.answers.find((item) => item.id === state.currentAnswerId);
        if (answer && answer.pageOrder.length) openPreview(answerPageItems(answer), Number(button.dataset.index)||0);
        else toast("这份作答没有可查看的页面");
      }
      if (action === "open-post-pages" || action === "open-mistake-post-pages") {
        const post = state.posts.find((item) => item.id === button.dataset.id || item.id === button.dataset.postId);
        if (post && post.pageOrder.length) openPreview(postPageItems(post), 0, postRotateContext(post));
        else toast("原卷不存在或已被删除");
      }
      if (action === "open-mistake-answer-pages") {
        const answer = state.answers.find((item) => item.id === button.dataset.answerId);
        if (answer && answer.pageOrder.length) openPreview(answerPageItems(answer), 0);
      }
      if (action === "link-post" || action === "unlink-post") {
        if (!state.currentAnswerId || !desktop) { toast("操作暂不可用，请刷新后重试"); return; }
        const row = button.closest(".answer-link-row");
        const select = row ? row.querySelector("select") : null;
        const postId = action === "unlink-post" ? "" : (select ? select.value : "");
        try {
          await desktop.linkAnswerPost(state.currentAnswerId, postId);
          await refreshCurrentAnswerViews();
          toast(postId ? "已关联原卷，可在错题本和报告查看原始题目" : "已取消关联");
        } catch (error) { toast((action === "unlink-post" ? "操作失败：" : "关联失败：") + (error.message || "请重试")); }
      }

      if (action === "rename-answer") {
        const target = state.answers.find((item) => item.id === button.dataset.id);
        if (!target) return;
        if (!desktop || typeof desktop.renameAnswer !== "function") { toast("操作暂不可用，请刷新后重试"); return; }
        const title = await promptText("修改作答名称", target.title, "例如：八年级数学月考 · 李明");
        if (title === null) return;
        if (!title) { toast("名称不能为空"); return; }
        if (title === target.title) return;
        try {
          await desktop.renameAnswer(target.id, title);
          // 同步到正在查看的报告/批阅页，以及错题来源、导出文件名等引用该记录的位置
          if (state.currentAnswerId === target.id) {
            state.currentAnswer = await desktop.getAnswer(target.id);
            if ($("#s3").classList.contains("active")) $("#reviewAnswerTitle").textContent = state.currentAnswer.title;
            if ($("#s4").classList.contains("active")) renderReport(state.currentAnswer);
          }
          await loadAnswers();
          toast("已重命名为「" + title + "」");
        } catch (error) { toast("重命名失败：" + (error.message || "请重试")); }
      }
      if (action === "delete-answer") {
        const target = state.answers.find((item) => item.id === button.dataset.id);
        const confirmed = await confirmAction("删除作答记录", "将删除「" + (target ? target.title : "该记录") + "」及其批阅数据，作答图片会一并从磁盘删除，无法恢复。", "删除", { destructive: true });
        if (!confirmed) return;
        try {
          await desktop.deleteAnswer(button.dataset.id);
          if (state.currentAnswerId === button.dataset.id) { state.currentAnswerId = null; state.currentAnswer = null; }
          await loadAnswers();
          await loadTrainingHistory();
          toast("作答记录已删除");
        } catch (error) { toast("删除作答记录失败：" + (error.message || "请重试")); }
      }
      if (action === "post-pdf" || action === "print") await exportActivePost(action === "print");
      if (action === "print-post") {
        const post = state.posts.find(item => item.id === button.dataset.id);
        if (post) await exportActivePost(true, post);
      }
      if (action === "move-page" || action === "delete-page") {
        const kind = button.dataset.kind;
        const pages = state[kind + "Pages"];
        const index = Number(button.dataset.index);
        if (action === "move-page") {
          toast(moveItem(pages, index, Number(button.dataset.dir)) ? "页面顺序已调整" : "已经到最前或最后");
        } else pages.splice(index, 1);
        renderPageGrid(kind);
      }
      if (action === "move-answer-page" && state.currentAnswer) {
        const order = state.currentAnswer.pageOrder.slice();
        if (moveItem(order, Number(button.dataset.index), Number(button.dataset.dir))) await persistAnswerOrder(order);
        else toast("已经到最前或最后");
      }
      if (action === "remove-answer-page" && state.currentAnswer) {
        if (state.currentAnswer.pageOrder.length <= 1) { toast("至少保留一张作答图片"); return; }
        const index = Number(button.dataset.index);
        const file = state.currentAnswer.pageOrder[index];
        // 视图级移除、可随时恢复：直接执行，不弹确认
        try {
          const saved = await desktop.removeAnswerPage(state.currentAnswer.id, file);
          state.currentAnswer = { ...state.currentAnswer, ...saved };
          renderReviewPages(state.currentAnswer);
          toast("已移除第 " + (index + 1) + " 张作答图片；可点「恢复已移除的 " + state.currentAnswer.removedImages + " 页」还原");
        } catch (error) { toast("移除作答图片失败：" + (error.message || "请重试")); }
      }
      if (action === "preview-page") {
        const index = Number(button.dataset.index);
        if (button.closest("#s0c") && activePost()?.images) {
          const post = activePost();
          if (index >= 0 && index < post.pageOrder.length) {
            openPreview(post.pageOrder.map((file, pageAt) => ({
              src: postImageUrl(post, file),
              label: post.title + " · 第 " + (pageAt + 1) + " 页",
              rotation: postImageRotation(post, file)
            })), index, postRotateContext(post));
          }
        } else if (button.dataset.kind === "grade") {
          const page = state.gradePages[index];
          if (page) {
            openPreview(state.gradePages.map((item, pageAt) => ({
              src: "data:" + item.mime + ";base64," + item.base64,
              label: "学生作答 · 第 " + (pageAt + 1) + " 页",
              rotation: item.rotation || 0
            })), index, gradeRotateContext());
          }
        } else showDialog("页面预览", "这张图片暂不可用，请重新打开记录。");
      }
      if (action === "preview-answer-page") {
        const index = Number(button.dataset.index);
        const answer = state.currentAnswer;
        if (answer && index >= 0 && index < answer.pageOrder.length) {
          openPreview(answer.pageOrder.map((file, pageAt) => ({
            src: postImageUrl(answer, file),
            label: answer.title + " · 作答第 " + (pageAt + 1) + " 页"
          })), index);
        }
      }
      if (action === "reset-post-order") {
        const post = activePost();
        if (!post || !desktop) { toast("操作暂不可用，请刷新后重试"); return; }
        try {
          const saved = await desktop.resetPostOrder(post.id);
          Object.assign(post, saved);
          renderPostDetail();
          renderPosts();
          toast("已恢复全部 " + saved.pages + " 页的原始页序");
        } catch (error) { toast("恢复失败：" + (error.message || "请重试")); }
      }
      if (action === "reset-answer-order") {
        if (!state.currentAnswerId || !desktop) { toast("操作暂不可用，请刷新后重试"); return; }
        try {
          const saved = await desktop.resetAnswerOrder(state.currentAnswerId);
          state.currentAnswer = { ...state.currentAnswer, ...saved };
          renderReviewPages(state.currentAnswer);
          toast("已恢复全部 " + saved.pages + " 页的原始页序");
        } catch (error) { toast("恢复失败：" + (error.message || "请重试")); }
      }
      if (action === "preview-prev") showPreviewAt(previewState.index - 1);
      if (action === "preview-next") showPreviewAt(previewState.index + 1);
      if (action === "zoom-in" || action === "zoom-out") {
        const rect = $("#imageStage").getBoundingClientRect();
        zoomImageAt(rect.left + rect.width / 2, rect.top + rect.height / 2, action === "zoom-in" ? 1.25 : 0.8);
      }
      if (action === "zoom-reset") resetImageZoom();
      if (action === "clear-grade") {
        const kind = "grade";
        state[kind + "Pages"] = [];
        renderPageGrid(kind);
      }
      if (action === "toggle-review-preview") {
        if (state.reviewPreviewMode) {
          setReviewPreviewMode(false);
        } else {
          if (!state.reviewDraft.length && !$$(".review-question").length) { toast("请先添加或解析题目"); return; }
          if ($$(".review-question").length) state.reviewDraft = collectReviewQuestions();
          setReviewPreviewMode(true);
        }
        renderReviewQuestions();
      }
      if (action === "add-review-question") {
        if (!state.currentAnswerId) { toast("请先打开一份作答记录"); return; }
        if(!state.reviewPreviewMode)state.reviewDraft=collectReviewQuestions();
        setReviewPreviewMode(false);
        state.reviewDraft.push({ questionNo: String(state.reviewDraft.length + 1), result: "正确", errorType: "其他", knowledgePoints: [], studentAnswer: "", correctAnswer: "", solutionSummary: "", mastered: false });
        renderReviewQuestions();
      }
      if (action === "remove-review-question") {
        setReviewPreviewMode(false);
        state.reviewDraft = collectReviewQuestions();
        state.reviewDraft.splice(Number(button.dataset.index), 1);
        renderReviewQuestions();
      }
      if (action === "save-review-draft") await saveReview(false);
      if (action === "resolve-review") resolvePendingReview(button);
      if (action === "archive-review") await saveReview(true);
      if (action === "edit-answer-review" && state.currentAnswerId) await openAnswer(state.currentAnswerId);
      if (action === "toggle-mastery") {
        const item = state.mistakes.find((mistake) => mistake.id === button.dataset.id);
        if (!item) return;
        const answer = state.answers.find((candidate) => candidate.id === item.answerId);
        if (desktop && answer) {
          try {
            const review = answer.review.map((question, index) => index === item.questionIndex ? { ...question, mastered: !question.mastered } : question);
            await desktop.saveAnswerReview(answer.id, review, true);
            await loadAnswers();
            if (state.currentAnswerId === answer.id && $("#s4").classList.contains("active")) renderReport(await desktop.getAnswer(answer.id));
          } catch (error) { toast("更新掌握状态失败：" + (error.message || "请重试")); }
        } else {
          item.status = item.status === "mastered" ? "active" : "mastered";
          renderMistakes();
        }
      }
      if (action === "export-report") await exportReportPdf(button);
      if (action === "generate-training") await generateTraining();
      if (action === "test-ai-connection") await testAiConnection();
      if (action === "open-training") {
        if ($("#homeDraftDialog").open) $("#homeDraftDialog").close();
        const {questionKey,questionNo,citedPrompt}=button.dataset;
        if (citedPrompt !== undefined) await loadTrainingHistory();
        const training = state.trainingHistory.find((item) => item.id === button.dataset.id);
        if (training) {
          const index = questionKey ? training.questions.findIndex((q,i)=>(q.questionId||training.id+':'+i)===questionKey) : Number(questionNo)-1;
          const question=training.questions[index];
          if (citedPrompt !== undefined && (training.status !== "approved" || !question || String(question.prompt||"").slice(0,100)!==citedPrompt)) {
            toast("这道练习题已变化，请在周报中核对原记录"); return;
          }
          if (training.status === "approved" || state.training?.id !== training.id || state.training?._snapshot !== training._snapshot) renderTrainingRecord(training);
          switchScreen("s7");
          if (citedPrompt !== undefined) $("#trainingDetailQuestions").children[index]?.focus();
        } else if (citedPrompt !== undefined) toast("找不到这道练习题，请在周报中核对原记录");
      }
      if (action === "approve-training" && state.training && desktop) {
        const draft = state.training;
        const stillOpen = () => state.training?.id === draft.id && state.activeStudentId === draft.studentId && $("#s7").classList.contains("active");
        const feedback = $("#practicePublishFeedback");
        feedback.hidden = true;
        button.dataset.saving='true';
        button.disabled=true;
        try {
          const reviewed = await window.PracticeWorkbench.confirmManual(draft);
          desktop?.pinRecord?.('training',reviewed);
          const published = await desktop.setTrainingStatus(reviewed.id, "approved");
          await loadTrainingHistory();
          if (stillOpen()) renderTrainingRecord(published);
          toast("已发布，孩子可以开始练习");
        } catch (error) {
          let message = error.message || "请重试";
          try {
            const latest = (await desktop.listTrainings()).find(row => row.id === draft.id);
            if (latest && stillOpen() && latest._snapshot !== draft._snapshot) {
              renderTrainingRecord(latest);
              message = latest.status === "approved" ? "这组练习已发布。" :
                "已载入最新草稿，请查看题目和已保存的核对结果，再确认发布。";
            }
          } catch { message = "连接中断。恢复后重新打开这组练习，查看发布状态。"; }
          if (stillOpen()) {
            feedback.textContent = message;
            feedback.hidden = false;
          }
        }
        finally { delete button.dataset.saving;window.PracticeWorkbench.updateApproval(); }
      }
      if (action === "print-training" && state.training?.status === "approved") {
        const id = state.training.id;
        await exportPdf(() => desktop.prepareTrainingPrint(id), true);
      }
      if (action === "backup") {
        if (!desktop) { toast("操作暂不可用，请刷新后重试"); return; }
        try {
          const result = await desktop.createBackup();
          if (result.canceled) toast("已取消备份");
          else toast("家庭备份已生成，请查看浏览器下载。");
        } catch (error) { toast("导出备份失败：" + (error.message || "请重试")); }
      }
      if (action === "restore-backup") {
        if (!desktop) { toast("操作暂不可用，请刷新后重试"); return; }
        try {
          const result = await desktop.restoreBackup();
          if (result.canceled) toast("已取消恢复");
          else {
            state.training = null;
            state.trainingAnswersViewed = false;
            await loadTrainingHistory();
            toast("备份已恢复，共 " + result.restoredRecords + " 条记录" + (result.settingsRestored ? "；AI API Key 未包含在备份中，请重新输入" : ""));
          }
        } catch (error) { toast("恢复备份失败：" + (error.message || "请检查备份文件")); }
      }
    });
    for (const input of [$("#postFiles"), $("#postFolder")]) {
      input.addEventListener("change", (event) => { void addImportedFiles(event.target.files); event.target.value = ""; });
    }
    $("#postDetailFiles").addEventListener("change", (event) => { void addImagesToActivePost(event.target.files); event.target.value = ""; });
    $("#gradeFiles").addEventListener("change", (event) => { addPages("grade", event.target.files); event.target.value = ""; });
    $("#gradeCamera").addEventListener("change", (event) => { addPages("grade", event.target.files); event.target.value = ""; });
    for (const toggle of $$('[data-family-automation]')) toggle.addEventListener('change',async()=>{
      const requested=toggle.checked;
      toggle.disabled=true;toggle.dataset.saving='true';
      try {const settings=await desktop.setFamilyAutomation(toggle.dataset.familyAutomation,requested);toggle.checked=settings[toggle.dataset.familyAutomation];toast('家庭设置已保存');}
      catch(error){toggle.checked=!requested;toast(error.message);}
      finally{delete toggle.dataset.saving;toggle.disabled=false;}
    });
    $("#childPhotoAutoReview").addEventListener("change", async event => {
      const toggle = event.currentTarget, enabled = toggle.checked;
      toggle.disabled = true;
      toggle.dataset.saving = "true";
      try {
        toggle.checked = await desktop.setChildPhotoAutoReview(enabled);
        toast(toggle.checked ? "已开启孩子照片自动批阅" : "已关闭孩子照片自动批阅");
      } catch (error) {
        toggle.checked = !enabled;
        toast(error.message || "保存设置失败，请重试");
      } finally {
        delete toggle.dataset.saving;
        toggle.disabled = false;
      }
    });
    try { $("#gradeAutoReview").checked = localStorage.getItem("sun.autoReview") !== "off"; } catch {}
    $("#gradeAutoReview").addEventListener("change", (event) => { try { localStorage.setItem("sun.autoReview", event.target.checked ? "on" : "off"); } catch {} });
    $$("[data-drop-kind]").forEach((zone) => {
      zone.addEventListener("dragover", (event) => { event.preventDefault(); zone.classList.add("over"); });
      zone.addEventListener("dragleave", () => zone.classList.remove("over"));
      zone.addEventListener("drop", (event) => {
        event.preventDefault();
        zone.classList.remove("over");
        addPages(zone.dataset.dropKind, event.dataTransfer.files);
      });
    });
    $("#mistakeSearch").addEventListener("input", () => { state.mistakePage = 1; renderMistakes(); });
    $("#mistakeFilter").addEventListener("change", () => { state.mistakePage = 1; renderMistakes(); });
    $("#mistakeDateFilter").addEventListener("change", () => { state.mistakePage = 1; renderMistakes(); });
    $("#mistakeTopicFilter").addEventListener("change", () => { state.mistakePage = 1; renderMistakes(); });
    $("#mistakeErrorFilter").addEventListener("change", () => { state.mistakePage = 1; renderMistakes(); });
    $("#trainingAnswerDetails").addEventListener("toggle", () => {
      const details=$("#trainingAnswerDetails");
      details.querySelector("summary").textContent=details.open?"收起参考答案":"显示参考答案";
      if (state.training && state.training.status !== "approved" && details.open) state.trainingAnswersViewed = true;
      window.PracticeWorkbench.updateApproval();
    });
    $("#postSearch").addEventListener("input", () => { state.postPage = 1; renderPosts(); });
    $("#postSubjectFilter").addEventListener("change", () => { state.postPage = 1; renderPosts(); });
    $("#answerSubjectFilter").addEventListener("change", () => { state.answerPage = 1; renderAnswers(); });
    $("#mistakeSubjectFilter").addEventListener("change", () => { state.mistakePage = 1; renderMistakes(); });
    document.addEventListener("click", (event) => {
      const go = event.target.closest("[data-page-go]");
      if (!go || go.disabled) return;
      const page = Number(go.dataset.page);
      if (!Number.isInteger(page)) return;
      if (go.dataset.pageGo === "post") { state.postPage = page; renderPosts(); }
      else if (go.dataset.pageGo === "answer") { state.answerPage = page; renderAnswers(); }
      else if (go.dataset.pageGo === "mistake") { state.mistakePage = page; renderMistakes(); }
      else if (go.dataset.pageGo === "report" && state.currentAnswer) { state.reportPage = page; renderReport(state.currentAnswer); }
      else if (go.dataset.pageGo === "training") { state.trainingPage = page; renderTrainingHistory(); }
    });
    $("#postSubject").addEventListener("change", async () => {
      const post = activePost();
      if (!post || !desktop) { toast("操作暂不可用，请刷新后重试"); renderPostDetail(); return; }
      try {
        const saved = await desktop.setPostSubject(post.id, $("#postSubject").value);
        Object.assign(post, saved);
        renderPosts();
        toast("科目已设为「" + (saved.subject || "未分类") + "」");
      } catch (error) { toast("科目设置失败：" + (error.message || "请重试")); renderPostDetail(); }
    });
    $("#answerSubject").addEventListener("change", async () => {
      if (!state.currentAnswerId || !desktop) { toast("操作暂不可用，请刷新后重试"); return; }
      try {
        const saved = await desktop.setAnswerSubject(state.currentAnswerId, $("#answerSubject").value);
        state.currentAnswer = { ...state.currentAnswer, ...saved };
        await loadAnswers();
        toast("科目已设为「" + (saved.subject || "未分类") + "」");
      } catch (error) { toast("科目设置失败：" + (error.message || "请重试")); }
    });
    function knowledgeButtons(answerId, question) {
      const mapped = (question.topicRefs || []).some(ref => ref.status === "confirmed");
      return '<div class="knowledge-inline"><button class="btn small-btn" type="button" data-knowledge-bind data-answer-id="' + escapeHtml(answerId) + '" data-question-no="' + escapeHtml(question.questionNo) + '">' + (mapped ? '调整知识点' : 'AI 自动关联') + '</button><button class="btn small-btn" type="button" data-knowledge-diagnose data-answer-id="' + escapeHtml(answerId) + '" data-question-no="' + escapeHtml(question.questionNo) + '"' + (mapped ? '' : ' disabled') + '>开始诊断</button>'+(document.documentElement.dataset.lanRole==='child'?'':'<button class="btn small-btn" type="button" data-knowledge-cause data-answer-id="'+escapeHtml(answerId)+'" data-question-no="'+escapeHtml(question.questionNo)+'">核对错因 / 针对短练</button>')+'</div>';
    }
    window.QuestionFeedback.mount({
      desktop, studentId:()=>state.activeStudentId, toast, preview:openPreview, answerPageItems,
      photo:file=>importImage(file,{kind:"answer"}),
      refresh:async saved=>{
        if (saved.studentId !== state.activeStudentId) return;
        await loadAnswers();
        if (state.currentAnswerId === saved.id && currentScreen() === "s4") renderReport(saved);
        await window.CoachingWorkbench.loadGrowth();
      }
    });
    window.ChildHome.mount({desktop,toast,studentId:()=>state.activeStudentId,math:renderMathIn,home:()=>switchScreen("sHome"),
      paperTopic:()=>{
        const answer=state.currentAnswer;
        const training=state.trainingHistory.find(record=>record.status==="approved" && record.id===answer?.trainingId && record.studentId===state.activeStudentId);
        const topics=new Set(training?.questions.map(question=>question.topicId));
        return topics.size===1 ? [...topics][0] : undefined;
      },
      preview:(answer,number)=>{
        const page=Number(String(number).match(/^(\d+)[-–—]/)?.[1]) || 1;
        if(answer.pageOrder.length)openPreview(answerPageItems(answer),Math.min(page,answer.pageOrder.length)-1);
      },
      refresh:async saved=>{
        if(saved.studentId!==state.activeStudentId)return;
        await loadAnswers();
        if(state.currentAnswerId===saved.id && currentScreen()==="s4")renderReport(saved);
      }});
    window.CoachingWorkbench.mount({desktop,toast,navigate:id=>switchScreen(id),getTraining:()=>state.training,onChildHomeGrowth:()=>renderHome(),onProgress:async id=>{
      await Promise.all([loadTrainingHistory(),window.CoachingWorkbench.loadGrowth()]);
      const progress=trainingProgress(id);
      if (state.training?.id===id && progress.status) $("#trainingStatusBadge").textContent=progressLabel(progress);
      return progress;
    }});
    window.PracticeWorkbench.mount({desktop,toast,inlineReview:true,renderMath:renderMathIn,getRecord:()=>state.training,getViewed:()=>state.trainingAnswersViewed,
      itemJobs:jobsForTraining,onItemJob:rememberItemJob,refreshItemJobs:refreshPracticeItemJobs,
      onAdjustRequest:adjustPracticeRequest,onRequestChange:updatePracticeRequest,onEditItem:editPracticeItem,onRecoverDraft:recoverPracticeDraft,
      onTraining:async training=>{if(training.studentId!==state.activeStudentId)return;renderTrainingRecord(training);await loadTrainingHistory();},
      onSelectPractice:()=>{state.practiceDiagnosis=null;switchScreen('s6');$("#practiceDetails").open=true;}});
    if (desktop?.listPracticeItemJobs) setInterval(()=>{
      if (!document.hidden && ["sHome","s6","s7"].includes(currentScreen())) void refreshPracticeItemJobs();
      $$('[data-item-job][data-state="pending"]:not([hidden])').forEach(window.PiWorkspace.tick);
    }, 1500);
    $("#practiceResumeReview").onclick=()=>window.PracticeWorkbench.resumeReview();
    $('#practiceTopicSearch').addEventListener('input',()=>void window.PracticeWorkbench.refreshTopics());
    $('#trainingTopic').addEventListener('change',()=>{state.practiceDiagnosis=null;window.PracticeWorkbench.renderGoal();});
    $('#practiceDetails').addEventListener('change',updatePracticeRequest);
    window.KnowledgeWorkspace.mount({desktop,toast,confirm:confirmAction,curriculum:()=>studentById(state.activeStudentId)?.curriculum,navigate:()=>{switchScreen("s5");setMistakeView("topics");$("#knowledgeFinder").open=true;},
      onSelfStudyChange:()=>window.CoachingWorkbench.loadGrowth(),
      previewAnswer:(answer,index)=>openPreview(answerPageItems(answer),index),
      refresh:async()=>{await loadAnswers(); if(state.currentAnswerId){state.currentAnswer=await desktop.getAnswer(state.currentAnswerId); state.reviewDraft=state.currentAnswer.review; if($("#s4").classList.contains("active")) renderReport(state.currentAnswer);}},
      onTraining:async training=>{if(training.studentId !== state.activeStudentId) return; renderTrainingRecord(training); await loadTrainingHistory();switchScreen("s7");},
      onSelectPractice:async (topicId, {diagnosisId,presentation})=>{
        const ticket = studentFocus.ticket();
        $("#practiceTopicSearch").value = "";
        await window.PracticeWorkbench.refreshTopics({topicId});
        if (!studentFocus.accepts(ticket)) return;
        state.practiceDiagnosis = {topicId,id:diagnosisId};
        $("#practicePresentation").value = presentation;
        window.PracticeWorkbench.setCauseRefs(topicId);
        switchScreen("s6");
      }
    });
    document.addEventListener("click", async event => {
      const standard = event.target.closest("[data-standard-topic]"); if(standard) await window.KnowledgeWorkspace.open({topicIds:[standard.dataset.standardTopic]});
      const bind=event.target.closest("[data-knowledge-bind]"); const diagnose=event.target.closest("[data-knowledge-diagnose]");
      const cause=event.target.closest('[data-knowledge-cause]');if(cause)await window.PracticeWorkbench.openCause(cause.dataset.answerId,cause.dataset.questionNo);
      if(bind) await window.KnowledgeWorkspace.bind(bind.dataset.answerId,bind.dataset.questionNo);
      if(diagnose) await window.KnowledgeWorkspace.diagnoseMistake(diagnose.dataset.answerId,diagnose.dataset.questionNo);
      const help=event.target.closest("[data-knowledge-training-help]");
      if(help && state.training){const question=state.training.questions[Number(help.dataset.knowledgeTrainingHelp)]; if(question) await window.KnowledgeWorkspace.openHelp(question, question.questionId || state.training.id+":"+help.dataset.knowledgeTrainingHelp, {trainingId:state.training.id});}
    });
    for (const [id,answers] of [["knowledgeExportQuestions",false],["knowledgeExportAnswers",true]]) $("#"+id).onclick=async()=>{
      if(!state.training)return;try{const result=await desktop.exportTrainingPdf(state.training.id,answers);if(!result.canceled)toast("PDF 已保存");}catch(error){toast(error.message||"导出失败");}
    };
    $("#knowledgeEditTraining").onclick=()=>state.training && window.KnowledgeWorkspace.editTraining(state.training);
    renderPosts();
    switchScreen("sHome", { focus: false });
    $("#gradeSubject").innerHTML = subjectOptions("数学");
    void loadStudents();
    desktop.getAiSettings().then(renderAiSettings).catch(()=>{});
    renderPageGrid("grade");
    renderMistakes();
    renderHome();
    window.addEventListener("sun-lan-refresh",()=>{if(!hasStudentDraft()&&!studentFocus.pending&&!studentFocus.changing){void Promise.all([loadPosts(),loadAnswers(),loadTrainingHistory(),window.CoachingWorkbench.loadGrowth()]);if($("#s5").classList.contains("active")&&!$("#mistakeTopicsPane").hidden)void window.KnowledgeWorkspace.load();}});
    if(desktop?.isWeb){
      const addTouchOrder=()=>{for(const tile of document.querySelectorAll('.page-tile')){
        if(tile.parentElement.querySelector('.lan-touch-order'))continue;
        if(tile.closest('#postPages, #reviewPages') && document.documentElement.dataset.lanRole!=='parent')continue;
        const controls=document.createElement('div');controls.className='lan-touch-order';
        controls.innerHTML='<button type="button" class="btn small-btn" aria-label="本页前移">前移</button><button type="button" class="btn small-btn" aria-label="本页后移">后移</button>';
        const isAnswer=tile.classList.contains('answer-page-tile'),isPost=tile.closest('#postPages'),isGrade=tile.closest('#gradePages');
        const index=Number(tile.dataset.index), count=tile.parentElement.parentElement.children.length;
        controls.querySelectorAll('button').forEach((button,offset)=>{
          button.disabled=offset?index===count-1:index===0;
          button.onclick=()=>{
            const next=index+(offset?1:-1);
            if(isAnswer)reorderAnswerPages(index,next);
            else if(isPost)reorderPostPages(index,next);
            else if(isGrade&&moveItem(state.gradePages,index,offset?1:-1))renderPageGrid('grade');
          };
        });
        if(isAnswer||isPost||isGrade)tile.parentElement.append(controls);
      }};
      new MutationObserver(addTouchOrder).observe(document.querySelector('main'),{childList:true,subtree:true});
    }
    window.__exam2pdfBootComplete = true;
