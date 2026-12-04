/**
 * 寄意 · 原型页面
 * 按设计稿呈现输入、加载、结果列表与无结果状态（宣纸纹理、远山、朱文印）；
 * 检索走 /api/search，一次列出全部合格原句，只展示语料中的原句、释义和出处。
 */
(function () {
  "use strict";

  const CN_NUM = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
  const MIN_LOADING_MS = 1200;
  const SEAL_SVG =
    '<svg viewBox="0 0 36 56" focusable="false" aria-hidden="true">' +
    '<rect x="2" y="2" width="32" height="52" fill="none" stroke="currentColor" stroke-width="1.2"/>' +
    '<rect x="5" y="5" width="26" height="46" fill="none" stroke="currentColor" stroke-width="0.55"/>' +
    '<text x="18" y="26" text-anchor="middle" font-family="Noto Serif SC, Songti SC, STSong, serif" font-size="14" font-weight="400" fill="currentColor">寄</text>' +
    '<text x="18" y="44" text-anchor="middle" font-family="Noto Serif SC, Songti SC, STSong, serif" font-size="14" font-weight="400" fill="currentColor">意</text>' +
    "</svg>";

  const views = {
    input: document.getElementById("view-input"),
    loading: document.getElementById("view-loading"),
    result: document.getElementById("view-result"),
    empty: document.getElementById("view-empty"),
  };
  const composer = document.getElementById("composer");
  const moodInput = document.getElementById("mood-input");
  const emptyHint = document.getElementById("empty-hint");
  const resultList = document.getElementById("result-list");
  const resultQuery = document.getElementById("result-query");
  const resultBody = views.result.querySelector(".view-body");
  let currentQuery = "";
  let results = [];
  let searchToken = 0;
  let abortCtl = null;

  function countPhrase(n) {
    if (n <= 10) return CN_NUM[n] + "句";
    return n + "句";
  }

  function setView(name) {
    Object.keys(views).forEach(function (key) {
      views[key].classList.toggle("is-active", key === name);
    });
  }

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function verseLines(text) {
    var raw = String(text || "").trim();
    if (!raw) return [];
    var parts = raw.split(/(?<=[，。！？；、!?.\n])/).map(function (s) {
      return s.replace(/\s+/g, "").trim();
    }).filter(Boolean);
    return parts.length ? parts : [raw];
  }

  function workTitle(work) {
    var w = String(work || "").trim();
    if (!w) return "";
    if (/^[《〈「『]/.test(w)) return w;
    return "《" + w + "》";
  }

  function metaLine(item) {
    var parts = [];
    if (item.author) parts.push(item.author);
    if (item.dynasty) parts.push(item.dynasty);
    return parts.join("  ·  ");
  }

  function showEmpty(kind) {
    var title = document.querySelector("#view-empty .empty-title");
    var desc = document.querySelector("#view-empty .empty-desc");
    if (kind === "error") {
      if (title) title.textContent = "这一回，检索没有成功";
      if (desc) desc.textContent = "请稍后再试，或检查网络后重新寻句。";
    } else {
      if (title) title.textContent = "这一回，旧文里没有寻到贴切的句子";
      if (desc) desc.textContent = "不妨换个词，或把心意说得再具体一些。";
    }
    setView("empty");
  }

  function renderResults(verses) {
    if (!verses.length) {
      showEmpty("empty");
      return;
    }
    resultQuery.textContent = "就「" + currentQuery + "」寻得" + countPhrase(verses.length);
    resultList.innerHTML = verses
      .map(function (item, idx) {
        var primary = idx === 0;
        var lines = verseLines(item.text)
          .map(function (line) {
            return "<p>" + escapeHtml(line) + "</p>";
          })
          .join("");
        var meta = metaLine(item);
        var title = workTitle(item.work);
        var source = item.citation || item.source || "";
        var lead = primary
          ? '<div class="lead-row"><p class="lead-label">较贴切</p><span class="card-seal">' +
            SEAL_SVG +
            "</span></div>"
          : "";
        return (
          '<article class="result-item' +
          (primary ? " is-primary" : "") +
          '">' +
          lead +
          '<blockquote class="verse">' +
          lines +
          "</blockquote>" +
          (primary ? '<div class="rule" aria-hidden="true"></div>' : "") +
          (meta ? '<p class="meta">' + escapeHtml(meta) + "</p>" : "") +
          (title ? '<p class="title-line">' + escapeHtml(title) + "</p>" : "") +
          '<div class="field"><h2 class="field-label">释义</h2><p class="field-body">' +
          escapeHtml(item.explanation || "") +
          "</p></div>" +
          '<div class="field"><h2 class="field-label">出处</h2><p class="field-body field-source">' +
          escapeHtml(source) +
          "</p></div>" +
          "</article>"
        );
      })
      .join("");
    setView("result");
    resultBody.scrollTop = 0;
  }

  function showInput() {
    if (abortCtl) {
      abortCtl.abort();
      abortCtl = null;
    }
    searchToken += 1;
    setView("input");
    moodInput.value = currentQuery;
    moodInput.focus();
  }

  function showEmptyHint(on) {
    emptyHint.hidden = !on;
    moodInput.classList.toggle("is-invalid", !!on);
  }

  async function searchApi(query, signal) {
    var res = await fetch("/api/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: query,
      }),
      signal: signal,
    });
    var data = await res.json().catch(function () {
      return {};
    });
    if (!res.ok) {
      var detail = data.detail;
      if (Array.isArray(detail)) detail = detail.map(function (d) { return d.msg || d; }).join("；");
      throw new Error(detail || "检索失败");
    }
    return data.results || [];
  }

  function wait(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  async function startSearch(query) {
    currentQuery = query;
    results = [];
    showEmptyHint(false);
    setView("loading");

    if (abortCtl) abortCtl.abort();
    abortCtl = new AbortController();
    var token = ++searchToken;
    var started = Date.now();
    var delay = prefersReducedMotion() ? 0 : MIN_LOADING_MS;

    try {
      var found = await searchApi(query, abortCtl.signal);
      var remain = delay - (Date.now() - started);
      if (remain > 0 && token === searchToken) await wait(remain);
      if (token !== searchToken) return;
      if (!found.length) {
        showEmpty("empty");
        return;
      }
      results = found;
      renderResults(results);
    } catch (err) {
      if (err && err.name === "AbortError") return;
      if (token !== searchToken) return;
      showEmpty("error");
    }
  }

  composer.addEventListener("submit", function (event) {
    event.preventDefault();
    var query = (moodInput.value || "").trim();
    if (!query) {
      showEmptyHint(true);
      moodInput.focus();
      return;
    }
    startSearch(query);
  });

  moodInput.addEventListener("input", function () {
    if ((moodInput.value || "").trim()) showEmptyHint(false);
  });

  document.querySelectorAll(".chip").forEach(function (chip) {
    chip.addEventListener("click", function () {
      var mood = chip.getAttribute("data-mood") || chip.textContent.trim();
      moodInput.value = mood;
      startSearch(mood);
    });
  });

  document.getElementById("cancel-loading").addEventListener("click", showInput);
  document.getElementById("back-from-result").addEventListener("click", showInput);
  document.getElementById("back-from-empty").addEventListener("click", showInput);
  document.getElementById("empty-back").addEventListener("click", showInput);
})();
