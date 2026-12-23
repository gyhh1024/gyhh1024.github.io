(function () {
  var root = document.documentElement;
  var THEME_KEY = "gyhh_theme";
  var READ_KEY = "gyhh_read_slugs";

  // ── Theme toggle ──
  function applyTheme(t) {
    root.setAttribute("data-theme", t);
    var btn = document.getElementById("themeToggle");
    if (btn) btn.textContent = t === "dark" ? "☀️" : "🌙";
  }
  var saved = null;
  try { saved = localStorage.getItem(THEME_KEY); } catch (e) {}
  if (!saved) {
    saved = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  applyTheme(saved);
  var themeBtn = document.getElementById("themeToggle");
  if (themeBtn) {
    themeBtn.addEventListener("click", function () {
      var next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      applyTheme(next);
      try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
    });
  }

  // ── Reading progress bar & sticky header ──
  var bar = document.getElementById("progressBar");
  var hdr = document.getElementById("siteHeader");
  function onScroll() {
    var st = window.scrollY || document.documentElement.scrollTop;
    var sh = document.documentElement.scrollHeight - document.documentElement.clientHeight;
    if (bar) bar.style.width = sh > 0 ? Math.min(100, (st / sh) * 100) + "%" : "0%";
    if (hdr) hdr.classList.toggle("scrolled", st > 8);
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  // ── Code copy buttons ──
  document.querySelectorAll(".copy-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var wrap = btn.closest(".code-block");
      if (!wrap) return;
      var code = wrap.querySelector("pre code");
      if (!code) return;
      var text = code.textContent || "";
      var done = function () {
        btn.textContent = "已复制";
        btn.classList.add("copied");
        setTimeout(function () { btn.textContent = "复制"; btn.classList.remove("copied"); }, 1600);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(function () {});
      } else {
        var ta = document.createElement("textarea");
        ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        try { document.execCommand("copy"); done(); } catch (e) {}
        document.body.removeChild(ta);
      }
    });
  });

  // ── Mobile sidebar drawer ──
  var sbToggle = document.getElementById("sidebarToggle");
  var sb = document.getElementById("seriesSidebar");
  var sbBg = document.getElementById("sidebarBackdrop");
  if (sbToggle && sb && sbBg) {
    function closeSb() { sb.classList.remove("open"); sbBg.classList.remove("open"); }
    sbToggle.addEventListener("click", function () {
      sb.classList.toggle("open"); sbBg.classList.toggle("open");
    });
    sbBg.addEventListener("click", closeSb);
    sb.querySelectorAll("a").forEach(function (a) { a.addEventListener("click", closeSb); });
  }

  // ── TOC scroll spy ──
  var tocLinks = Array.prototype.slice.call(document.querySelectorAll(".toc-list a"));
  if (tocLinks.length > 0 && "IntersectionObserver" in window) {
    var map = {};
    tocLinks.forEach(function (a) {
      var id = decodeURIComponent(a.getAttribute("href").slice(1));
      map[id] = a;
    });
    var headings = Object.keys(map).map(function (id) { return document.getElementById(id); }).filter(Boolean);
    var activeId = null;
    function setActive(id) {
      if (id === activeId || !map[id]) return;
      activeId = id;
      tocLinks.forEach(function (a) { a.classList.remove("active"); });
      map[id].classList.add("active");
    }
    var obs = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) setActive(e.target.id);
      });
    }, { rootMargin: "-72px 0px -70% 0px", threshold: 0 });
    headings.forEach(function (h) { obs.observe(h); });
  }

  // ── Read progress tracking (localStorage) ──
  function getReadSet() {
    try { return new Set(JSON.parse(localStorage.getItem(READ_KEY) || "[]")); } catch (e) { return new Set(); }
  }
  function saveReadSet(set) {
    try { localStorage.setItem(READ_KEY, JSON.stringify(Array.from(set))); } catch (e) {}
  }
  function refreshReadUI() {
    var read = getReadSet();
    // Sidebar links
    var sbLinks = document.querySelectorAll(".sidebar-list a[data-slug]");
    var sbDone = 0;
    sbLinks.forEach(function (a) {
      var isDone = read.has(a.getAttribute("data-slug"));
      a.classList.toggle("is-read", isDone);
      if (isDone) sbDone++;
    });
    var spText = document.getElementById("sidebarProgressText");
    var spFill = document.getElementById("sidebarProgressFill");
    if (spText && sbLinks.length > 0) {
      spText.textContent = "已读 " + sbDone + " / " + sbLinks.length + " 章";
      if (spFill) spFill.style.width = Math.round((sbDone / sbLinks.length) * 100) + "%";
    }
    // Syllabus chapters
    document.querySelectorAll(".chapter-item[data-slug]").forEach(function (el) {
      el.classList.toggle("is-read", read.has(el.getAttribute("data-slug")));
    });
    // Course cards progress bar
    document.querySelectorAll(".course-card[data-chapters]").forEach(function (card) {
      var slugs = (card.getAttribute("data-chapters") || "").split(",").filter(Boolean);
      if (!slugs.length) return;
      var done = slugs.filter(function (s) { return read.has(s); }).length;
      if (done > 0) {
        var wrap = card.querySelector(".course-progress");
        var fill = card.querySelector(".course-progress-bar");
        if (wrap && fill) {
          wrap.style.display = "block";
          fill.style.width = Math.round((done / slugs.length) * 100) + "%";
        }
      }
    });
    // Current chapter mark button
    var markBtn = document.getElementById("markReadBtn");
    if (markBtn) {
      var slug = markBtn.getAttribute("data-slug");
      var done = read.has(slug);
      markBtn.classList.toggle("done", done);
      markBtn.textContent = done ? "✓ 已学完本章" : "标记本章已学完";
    }
  }
  var markBtn = document.getElementById("markReadBtn");
  if (markBtn) {
    markBtn.addEventListener("click", function () {
      var read = getReadSet();
      var slug = markBtn.getAttribute("data-slug");
      if (read.has(slug)) read.delete(slug); else read.add(slug);
      saveReadSet(read);
      refreshReadUI();
    });
  }
  refreshReadUI();

  // ── Instant Search Modal (Ctrl+K or /) ──
  var searchBackdrop = document.getElementById("searchBackdrop");
  var searchInput = document.getElementById("searchInput");
  var searchResults = document.getElementById("searchResults");
  var searchIndex = null;

  function loadIndex(cb) {
    if (searchIndex) return cb(searchIndex);
    fetch("/search-index.json")
      .then(function (r) { return r.json(); })
      .then(function (d) { searchIndex = d; cb(d); })
      .catch(function () { cb([]); });
  }
  function escapeHtml(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function renderResults(q) {
    if (!searchResults) return;
    loadIndex(function (items) {
      var term = (q || "").trim().toLowerCase();
      var matches = [];
      if (!term) {
        matches = items.slice(0, 12);
      } else {
        var parts = term.split(/\s+/).filter(Boolean);
        items.forEach(function (it) {
          var hay = (it.title + " " + it.seriesTitle + " " + it.category + " " + it.tags.join(" ") + " " + (it.summary || "") + " " + (it.headings || "")).toLowerCase();
          var score = 0;
          var ok = true;
          parts.forEach(function (p) {
            if (hay.indexOf(p) === -1) { ok = false; return; }
            if (it.title.toLowerCase().indexOf(p) !== -1) score += 10;
            if (it.seriesTitle.toLowerCase().indexOf(p) !== -1) score += 6;
            if (it.tags.join(" ").toLowerCase().indexOf(p) !== -1) score += 4;
            score += 1;
          });
          if (ok) matches.push({ it: it, score: score });
        });
        matches.sort(function (a, b) { return b.score - a.score; });
        matches = matches.slice(0, 24).map(function (x) { return x.it; });
      }
      if (!matches.length) {
        searchResults.innerHTML = '<div class="search-empty">未找到匹配内容，试试其他关键词（如 <code>SVD</code>、<code>B+树</code>、<code>RoPE</code>、<code>PWM</code>）。</div>';
        return;
      }
      searchResults.innerHTML = matches.map(function (m) {
        return '<a class="search-item" href="' + escapeHtml(m.url) + '">' +
          '<div class="st">' + escapeHtml(m.title) + '</div>' +
          '<div class="ss">' + escapeHtml(m.seriesTitle || m.category) + (m.summary ? " · " + escapeHtml(m.summary.slice(0, 72)) : "") + '</div>' +
          '</a>';
      }).join("");
    });
  }
  function openSearch() {
    if (!searchBackdrop) return;
    searchBackdrop.classList.add("open");
    if (searchInput) { searchInput.value = ""; searchInput.focus(); }
    renderResults("");
  }
  function closeSearch() {
    if (searchBackdrop) searchBackdrop.classList.remove("open");
  }
  document.querySelectorAll(".search-trigger").forEach(function (btn) {
    btn.addEventListener("click", openSearch);
  });
  if (searchBackdrop) {
    searchBackdrop.addEventListener("click", function (e) {
      if (e.target === searchBackdrop) closeSearch();
    });
  }
  if (searchInput) {
    searchInput.addEventListener("input", function () { renderResults(searchInput.value); });
  }
  document.addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault(); openSearch();
    } else if (e.key === "Escape") {
      closeSearch();
    }
  });
})();
