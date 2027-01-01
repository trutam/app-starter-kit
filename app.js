// Gita and Bible, Side by Side — rendering logic.
//
// Views:
// - Intro (home route "#/") — welcome hero, suggested questions, subject grid.
// - Subject ("#/subject/<id>") — one thematic comparison.
// - Search overlay — LLM-ranked or keyword-ranked results; clears back to prev view.
//
// LLM search: if window.LLM_SEARCH is present and a key is stored, queries are
// sent to Gemini Flash Lite to identify intent; results are rendered from data.js.
// A key-entry modal is shown on first use. Falls back to keyword engine silently.
(function () {
  "use strict";

  var DATA = window.APP_DATA;
  var SOURCES = DATA.SOURCES;
  var GITA = DATA.GITA;
  var BIBLE = DATA.BIBLE;
  var THEMES = DATA.THEMES;
  var SEARCH = window.SEARCH_API || null;
  var LLM = window.LLM_SEARCH || null;

  var navEl = document.getElementById("theme-nav");
  var mainEl = document.getElementById("main");
  var searchEl = document.getElementById("search");
  var footEl = document.getElementById("foot");

  var selectedId = THEMES[0].id;
  var view = "intro"; // "intro" | "subject"
  var searchDebounce = null;

  // ---- dom helpers --------------------------------------------------------

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function link(href, label, primary) {
    var a = document.createElement("a");
    a.className = primary ? "primary" : "";
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = label;
    return a;
  }

  // ---- API key modal ------------------------------------------------------

  function showKeyModal(onSave) {
    // Remove any existing modal first.
    var old = document.getElementById("key-modal-overlay");
    if (old) old.parentNode.removeChild(old);

    var overlay = el("div", "modal-overlay");
    overlay.id = "key-modal-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "modal-title");

    var box = el("div", "modal-box");

    var spark = el("div", "modal-spark", "✦");
    box.appendChild(spark);

    var title = el("h2", "modal-title", "Enable AI-powered search");
    title.id = "modal-title";
    box.appendChild(title);

    box.appendChild(el("p", "modal-body",
      "Enter a free Google Gemini API key to unlock natural-language understanding. " +
      "Your key is stored only in this browser and sent directly to Google — " +
      "never to any other server."));

    var howto = el("p", "modal-howto");
    howto.appendChild(document.createTextNode("Get a free key at "));
    var aistudio = document.createElement("a");
    aistudio.href = "https://aistudio.google.com/app/apikey";
    aistudio.target = "_blank";
    aistudio.rel = "noopener";
    aistudio.textContent = "aistudio.google.com/app/apikey";
    howto.appendChild(aistudio);
    howto.appendChild(document.createTextNode(
      " — no credit card required. Keys from AI Studio work immediately."));
    box.appendChild(howto);

    var inputRow = el("div", "modal-input-row");
    var input = el("input", "modal-key-input");
    input.type = "password";
    input.placeholder = "AIza…";
    input.setAttribute("autocomplete", "off");
    input.setAttribute("spellcheck", "false");
    inputRow.appendChild(input);
    box.appendChild(inputRow);

    var status = el("p", "modal-status");
    box.appendChild(status);

    var btnRow = el("div", "modal-btn-row");

    var saveBtn = el("button", "modal-btn modal-btn-primary", "Save and search");
    saveBtn.type = "button";
    saveBtn.addEventListener("click", function () {
      var k = input.value.trim();
      if (!k) { status.textContent = "Please paste your API key above."; return; }
      status.textContent = "Checking key…";
      saveBtn.disabled = true;
      LLM.validateKey(k, function (ok, errCode) {
        if (ok) {
          LLM.saveKey(k);
          closeModal();
          if (onSave) onSave();
        } else {
          var msg = LLM.errorMessage ? LLM.errorMessage(errCode) : "That key didn't work. Check it and try again.";
          status.textContent = msg;
          saveBtn.disabled = false;
        }
      });
    });

    var skipBtn = el("button", "modal-btn modal-btn-skip", "Skip — use keyword search");
    skipBtn.type = "button";
    skipBtn.addEventListener("click", function () {
      closeModal();
      // Run keyword search on the current query.
      var q = searchEl.value;
      if (q.trim().length >= 2) runKeywordSearch(q);
    });

    btnRow.appendChild(saveBtn);
    btnRow.appendChild(skipBtn);
    box.appendChild(btnRow);

    // Allow dismissal by clicking outside.
    overlay.addEventListener("click", function (e) {
      if (e.target === overlay) { closeModal(); }
    });
    // Esc key.
    document.addEventListener("keydown", escHandler);

    overlay.appendChild(box);
    document.body.appendChild(overlay);
    requestAnimationFrame(function () { overlay.classList.add("modal-visible"); });
    input.focus();
  }

  function escHandler(e) {
    if (e.key === "Escape") closeModal();
  }

  function closeModal() {
    document.removeEventListener("keydown", escHandler);
    var overlay = document.getElementById("key-modal-overlay");
    if (!overlay) return;
    overlay.classList.remove("modal-visible");
    overlay.addEventListener("transitionend", function () {
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    }, { once: true });
  }

  // ---- cards -------------------------------------------------------------

  function gitaCard(key, hit) {
    var v = GITA[key];
    if (!v) return null;
    var card = el("article", "card card-gita" + (hit ? " card-hit" : ""));
    card.appendChild(el("h3", "card-ref", v.ref));
    card.appendChild(el("p", "sanskrit", v.sanskrit));
    var block = el("blockquote");
    block.appendChild(el("div", "quote-label", "Translation (Heritage IITK)"));
    block.appendChild(el("p", "quote-text", v.translation));
    card.appendChild(block);
    var links = el("div", "card-links");
    links.appendChild(link(v.url, "heritage.iitk.ac.in/SBG/" + key, true));
    card.appendChild(links);
    return card;
  }

  function bibleCard(key, hit) {
    var v = BIBLE[key];
    if (!v) return null;
    var card = el("article", "card card-bible" + (hit ? " card-hit" : ""));
    card.appendChild(el("h3", "card-ref", v.ref));
    var block = el("blockquote");
    block.appendChild(el("p", "quote-text", v.text));
    card.appendChild(block);
    var links = el("div", "card-links");
    links.appendChild(link(SOURCES.bible.home, "worldenglish.bible", true));
    links.appendChild(link(SOURCES.bible.read, "Read WEB online"));
    links.appendChild(link(SOURCES.bible.text, "WEB text files"));
    card.appendChild(links);
    return card;
  }

  function column(headClass, headText, stackClass, cards) {
    var wrap = document.createElement("section");
    wrap.appendChild(el("div", "column-head " + headClass, headText));
    var stack = el("div", stackClass);
    cards.forEach(function (c) { if (c) stack.appendChild(c); });
    wrap.appendChild(stack);
    return wrap;
  }

  // ---- theme rendering ---------------------------------------------------

  function themeSection(theme, index, hits) {
    var hitSet = hits || null;
    function isHit(side, key) { return !!hitSet && hitSet[side + ":" + key] === 1; }

    var section = document.createElement("section");
    section.className = "theme";
    section.id = "theme-" + theme.id;

    var head = el("header", "theme-head");
    head.appendChild(el("h2", null, (index + 1) + ". " + theme.title));
    head.appendChild(el("p", "theme-question", theme.question));
    var gCount = theme.gita.length, bCount = theme.bible.length;
    head.appendChild(el("p", "theme-count",
      gCount + " Gita verse" + (gCount === 1 ? "" : "s") + " beside " +
      bCount + " Bible passage" + (bCount === 1 ? "" : "s")));
    section.appendChild(head);

    var grid = el("div", "compare-grid");
    grid.appendChild(column("col-head-gita", "Bhagavad Gita - Heritage IIT Kanpur", "card-stack",
      theme.gita.map(function (k) { return gitaCard(k, isHit("gita", k)); })));
    grid.appendChild(column("col-head-bible", "Bible - World English Bible", "card-stack",
      theme.bible.map(function (k) { return bibleCard(k, isHit("bible", k)); })));
    section.appendChild(grid);

    var notes = el("div", "notes");
    notes.appendChild(el("p", "notes-label",
      "Editorial notes — interpretation, kept separate from the quotations above"));
    var sn = el("div", "note");
    sn.appendChild(el("h3", null, "Shared ground"));
    sn.appendChild(el("p", null, theme.shared));
    var dn = el("div", "note");
    dn.appendChild(el("h3", null, "Where they differ"));
    dn.appendChild(el("p", null, theme.differ));
    notes.appendChild(sn);
    notes.appendChild(dn);
    section.appendChild(notes);
    return section;
  }

  function pager(theme) {
    var idx = THEMES.indexOf(theme);
    var bar = el("div", "pager");
    var prev = el("button", null, idx > 0 ? "Previous subject" : "Back to first subject");
    prev.addEventListener("click", function () {
      selectTheme(THEMES[idx > 0 ? idx - 1 : 0].id);
    });
    var next = el("button", null,
      idx < THEMES.length - 1 ? "Next subject" : "Back to first subject");
    next.addEventListener("click", function () {
      selectTheme(THEMES[idx < THEMES.length - 1 ? idx + 1 : 0].id);
    });
    bar.appendChild(prev);
    bar.appendChild(next);
    return bar;
  }

  function renderSingle(theme) {
    mainEl.textContent = "";
    mainEl.appendChild(themeSection(theme, THEMES.indexOf(theme), null));
    mainEl.appendChild(pager(theme));
  }

  // ---- intro (home) view -------------------------------------------------

  function suggestionChip(query) {
    var chip = el("button", "chip", query);
    chip.type = "button";
    chip.addEventListener("click", function () { runSearchFrom(query); });
    return chip;
  }

  function renderIntro() {
    mainEl.textContent = "";
    var intro = el("section", "intro");
    intro.id = "intro";

    var hero = el("div", "hero");
    hero.appendChild(el("p", "hero-kicker", "An invitation to understanding"));
    var title = el("h2", "hero-title", "One Divine. Many Paths. Shared Wisdom.");
    title.id = "intro-title";
    hero.appendChild(title);
    hero.appendChild(el("div", "hero-rule"));
    hero.appendChild(el("p", "hero-lede hero-lede-lead", "God is One."));
    hero.appendChild(el("p", "hero-lede",
      "Humanity has expressed its understanding of the Divine through different traditions, languages, scriptures and ways of worship."));
    hero.appendChild(el("p", "hero-lede",
      "Inspired by the belief that God is One, this space brings together related teachings from the Bhagavad Gita and the Bible, exploring what they share and where their perspectives differ."));
    hero.appendChild(el("p", "hero-lede",
      "From love and compassion to duty, forgiveness, faith and inner peace, discover meaningful connections through the words of two sacred traditions."));
    hero.appendChild(el("p", "hero-close",
      "Different scriptures. Different perspectives. An invitation to understand one another."));

    var attribution = el("p", "hero-attribution");
    attribution.appendChild(document.createTextNode("Gita verses and translations: "));
    attribution.appendChild(link(SOURCES.gita.home, "Heritage IIT Kanpur — Srimad Bhagavad Gita"));
    attribution.appendChild(document.createTextNode(" · Bible quotations: "));
    attribution.appendChild(link(SOURCES.bible.home, "World English Bible (public domain)"));
    attribution.appendChild(document.createTextNode(" — the same sources behind every quotation on this site."));
    hero.appendChild(attribution);

    var actions = el("div", "hero-actions");
    var begin = el("button", "hero-cta", "Begin exploring the subjects");
    begin.type = "button";
    begin.addEventListener("click", function () {
      var s = document.getElementById("subjects");
      if (s) s.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    actions.appendChild(begin);

    // AI search enable / disable button.
    if (LLM) {
      var aiBtn = el("button",
        LLM.hasKey() ? "hero-ai-btn hero-ai-btn-on" : "hero-ai-btn",
        LLM.hasKey() ? "✦ AI search on" : "✦ Enable AI search");
      aiBtn.type = "button";
      aiBtn.title = LLM.hasKey()
        ? "AI search is enabled. Click to remove your key."
        : "Enable natural-language AI search using your free Gemini key.";
      aiBtn.addEventListener("click", function () {
        if (LLM.hasKey()) {
          if (confirm("Remove your Gemini API key from this browser?")) {
            LLM.clearKey();
            aiBtn.textContent = "✦ Enable AI search";
            aiBtn.className = "hero-ai-btn";
            aiBtn.title = "Enable natural-language AI search using your free Gemini key.";
          }
        } else {
          showKeyModal(function () {
            aiBtn.textContent = "✦ AI search on";
            aiBtn.className = "hero-ai-btn hero-ai-btn-on";
            aiBtn.title = "AI search is enabled. Click to remove your key.";
          });
        }
      });
      actions.appendChild(aiBtn);
    }
    hero.appendChild(actions);

    var suggestions = el("div", "hero-suggest");
    suggestions.appendChild(el("p", "chips-label", "Or ask a question — try one of these:"));
    var chips = el("div", "chips");
    (SEARCH ? SEARCH.suggestions : []).forEach(function (q) {
      chips.appendChild(suggestionChip(q));
    });
    suggestions.appendChild(chips);
    hero.appendChild(suggestions);
    intro.appendChild(hero);

    var subjects = el("section", "subjects");
    subjects.id = "subjects";
    var subjectsHead = el("header", "subjects-head");
    subjectsHead.appendChild(el("h2", null, THEMES.length + " shared subjects"));
    subjectsHead.appendChild(el("p", "subjects-sub",
      "Each subject sets verified Gita verses beside Bible passages, followed by editorial notes on shared ground and honest differences."));
    subjects.appendChild(subjectsHead);
    var grid = el("div", "subject-grid");
    THEMES.forEach(function (theme, i) {
      var card = el("button", "subject-card");
      card.type = "button";
      card.appendChild(el("span", "subject-num", String(i + 1).padStart(2, "0")));
      card.appendChild(el("span", "subject-title", theme.title));
      card.appendChild(el("span", "subject-question", theme.question));
      card.appendChild(el("span", "subject-meta",
        theme.gita.length + " Gita verses · " + theme.bible.length + " Bible passages"));
      card.addEventListener("click", function () { selectTheme(theme.id); });
      grid.appendChild(card);
    });
    subjects.appendChild(grid);
    intro.appendChild(subjects);
    mainEl.appendChild(intro);
  }

  // ---- search rendering --------------------------------------------------

  function renderLoading(query) {
    mainEl.textContent = "";
    var wrap = el("div", "search-loading");
    var spinner = el("div", "spinner");
    spinner.setAttribute("aria-hidden", "true");
    wrap.appendChild(spinner);
    wrap.appendChild(el("p", "loading-text",
      "Understanding your question\u2026"));
    mainEl.appendChild(wrap);
  }

  function refsText(theme, refsSet) {
    var out = [];
    theme.gita.forEach(function (k) {
      var v = GITA[k]; if (v && refsSet[v.ref]) out.push(v.ref);
    });
    theme.bible.forEach(function (k) {
      var v = BIBLE[k]; if (v && refsSet[v.ref]) out.push(v.ref);
    });
    return out;
  }

  function renderResult(result, query) {
    mainEl.textContent = "";

    if (result.kind === "none") {
      var none = el("div", "no-results");
      none.appendChild(el("h2", null, "No match for that question yet"));
      none.appendChild(el("p", null,
        "\u201c" + query.trim() + "\u201d didn\u2019t match any of the 13 subjects. " +
        "Try one of the questions below, or browse the subjects directly."));
      var chips = el("div", "chips");
      (SEARCH ? SEARCH.suggestions : []).slice(0, 5).forEach(function (q2) {
        chips.appendChild(suggestionChip(q2));
      });
      none.appendChild(chips);
      var browse = el("button", "hero-cta", "Browse all subjects");
      browse.type = "button";
      browse.addEventListener("click", function () {
        searchEl.value = "";
        restoreView();
      });
      none.appendChild(browse);
      mainEl.appendChild(none);
      return;
    }

    // Meta bar.
    var meta = el("div", "results-meta");
    meta.setAttribute("role", "status");
    meta.setAttribute("aria-live", "polite");

    if (result.kind === "reference") {
      meta.appendChild(el("p", "results-line",
        "Scripture reference: " + result.reference.label + ". Showing the subject that quotes it."));
    } else {
      var line = el("p", "results-line",
        "Showing " + result.matches.length + " subject" +
        (result.matches.length === 1 ? "" : "s") + " for your question, ranked by relevance.");
      meta.appendChild(line);

      if (result.concepts && result.concepts.length) {
        var wrap = el("p", "concept-wrap");
        wrap.appendChild(document.createTextNode("Understood as being about "));
        result.concepts.slice(0, 4).forEach(function (c, i) {
          if (i > 0) wrap.appendChild(document.createTextNode(" \u00b7 "));
          wrap.appendChild(el("span", "concept-chip", c.label));
        });
        meta.appendChild(wrap);
      }

      // Source badge — show error inline if LLM fell back to keyword.
      var badgeClass = result.source === "llm"
        ? "search-source-badge search-source-llm"
        : "search-source-badge";
      var badgeText = result.source === "llm" ? "✦ AI" : "Keyword";
      var badge = el("span", badgeClass, badgeText);
      badge.title = result.source === "llm"
        ? "Results ranked by Gemini AI"
        : "Results ranked by keyword engine";
      meta.appendChild(badge);

      // Show LLM error inline so the user knows what happened.
      if (result.llmErrorMessage) {
        var errNote = el("p", "llm-error-note", "⚠ " + result.llmErrorMessage);
        meta.appendChild(errNote);
      }
    }
    mainEl.appendChild(meta);

    var themeById = Object.create(null);
    THEMES.forEach(function (t) { themeById[t.id] = t; });

    result.matches.forEach(function (match) {
      var theme = themeById[match.id];
      if (!theme) return;

      var refsSet = Object.create(null);
      (match.refs || []).forEach(function (r) { refsSet[r] = 1; });
      var hits = Object.create(null);
      theme.gita.forEach(function (k) {
        var v = GITA[k]; if (v && refsSet[v.ref]) hits["gita:" + k] = 1;
      });
      theme.bible.forEach(function (k) {
        var v = BIBLE[k]; if (v && refsSet[v.ref]) hits["bible:" + k] = 1;
      });

      var wrap = el("article", "search-result");
      var metaLine = el("div", "result-meta");
      metaLine.appendChild(el("span", "result-label", match.label));
      var matched = refsText(theme, refsSet);
      metaLine.appendChild(el("span", "matched-refs",
        matched.length
          ? "Matched scripture: " + matched.join(" \u00b7 ")
          : "Matched on subject title, question or editorial notes."));
      wrap.appendChild(metaLine);
      wrap.appendChild(themeSection(theme, THEMES.indexOf(theme), hits));
      mainEl.appendChild(wrap);
    });
  }

  // ---- search dispatch ----------------------------------------------------

  function runKeywordSearch(query) {
    var r = SEARCH ? SEARCH.search(query) : { kind: "none", matches: [], concepts: [] };
    r.source = "keyword";
    renderResult(r, query);
  }

  function runSearchFrom(query) {
    searchEl.value = query;
    dispatchSearch(query);
    if (mainEl.scrollIntoView) mainEl.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function dispatchSearch(query) {
    if (!query || query.trim().length < 2) { restoreView(); return; }

    // Reference check: always synchronous, no spinner needed.
    if (SEARCH && SEARCH.parseReference(query)) {
      runKeywordSearch(query);
      return;
    }

    if (LLM) {
      // If no key stored, show modal on the first natural-language query.
      if (!LLM.hasKey()) {
        showKeyModal(function () {
          // After saving key, rerun the same query with LLM.
          dispatchSearch(query);
        });
        // While modal is open, render keyword results in the background.
        runKeywordSearch(query);
        return;
      }
      renderLoading(query);
      LLM.search(query, function (result) {
        // Only render if the search box still has this query.
        if (searchEl.value.trim() === query.trim()) {
          renderResult(result, query);
        }
      });
    } else {
      runKeywordSearch(query);
    }
  }

  // ---- navigation --------------------------------------------------------

  function renderNav(activeId) {
    navEl.textContent = "";
    navEl.appendChild(el("div", "nav-title", THEMES.length + " shared subjects"));

    var home = el("button", view === "intro" ? "nav-home active" : "nav-home");
    home.type = "button";
    home.appendChild(el("span", "nav-num", "\u2022"));
    home.appendChild(document.createTextNode("Introduction"));
    home.appendChild(el("span", "nav-question", "One Divine, many paths"));
    home.addEventListener("click", function () { searchEl.value = ""; showIntro(); });
    navEl.appendChild(home);

    THEMES.forEach(function (theme, i) {
      var btn = el("button", theme.id === activeId && view === "subject" ? "active" : null);
      btn.type = "button";
      btn.appendChild(el("span", "nav-num", String(i + 1).padStart(2, "0")));
      btn.appendChild(document.createTextNode(theme.title));
      btn.appendChild(el("span", "nav-question", theme.question));
      btn.addEventListener("click", function () {
        searchEl.value = ""; selectTheme(theme.id);
      });
      navEl.appendChild(btn);
    });
  }

  function showIntro(skipScroll) {
    view = "intro";
    renderNav(null);
    renderIntro();
    if (window.location.hash !== "#/" && window.location.hash !== "") {
      window.history.replaceState(null, "", "#/");
    }
    if (!skipScroll) mainEl.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function selectTheme(id, skipScroll) {
    var theme = null;
    for (var i = 0; i < THEMES.length; i++) {
      if (THEMES[i].id === id) { theme = THEMES[i]; break; }
    }
    if (!theme) theme = THEMES[0];
    selectedId = theme.id;
    view = "subject";
    renderNav(theme.id);
    renderSingle(theme);
    if (window.location.hash !== "#/subject/" + theme.id) {
      window.history.replaceState(null, "", "#/subject/" + theme.id);
    }
    if (!skipScroll) mainEl.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function restoreView() {
    view === "intro" ? showIntro(true) : selectTheme(selectedId, true);
  }

  // ---- search box event --------------------------------------------------

  searchEl.addEventListener("input", function () {
    clearTimeout(searchDebounce);
    var q = searchEl.value;
    if (q.trim().length < 2) { restoreView(); return; }
    renderNav(view === "subject" ? selectedId : null);
    // Debounce 400ms for LLM calls; immediate for keywords/refs.
    var isRef = SEARCH && SEARCH.parseReference(q);
    var delay = (LLM && LLM.hasKey() && !isRef) ? 400 : 0;
    searchDebounce = setTimeout(function () { dispatchSearch(q); }, delay);
  });

  window.addEventListener("hashchange", function () {
    var m = /^#\/subject\/([a-z0-9-]+)/.exec(window.location.hash);
    if (m && searchEl.value.trim().length < 2) {
      selectTheme(m[1]);
    } else if ((window.location.hash === "" || window.location.hash === "#/" ||
      window.location.hash === "#") && searchEl.value.trim().length < 2) {
      showIntro();
    }
  });

  // ---- footer ------------------------------------------------------------

  footEl.textContent = "";
  footEl.appendChild(el("h3", null, "About the sources"));
  var p1 = el("p");
  p1.appendChild(document.createTextNode("Gita verses and translations are quoted from the Srimad Bhagavad Gita section of "));
  p1.appendChild(link(SOURCES.gita.home, "Heritage IIT Kanpur"));
  p1.appendChild(document.createTextNode(", where every card above links to its exact verse page (for example "));
  p1.appendChild(link("https://heritage.iitk.ac.in/SBG/2.47", "SBG 2.47"));
  p1.appendChild(document.createTextNode("). Sanskrit wording and translation follow that site, reproduced verbatim."));
  footEl.appendChild(p1);
  var p2 = el("p");
  p2.appendChild(document.createTextNode("Bible quotations are from the "));
  p2.appendChild(link(SOURCES.bible.home, "World English Bible"));
  p2.appendChild(document.createTextNode(", a public-domain modern English translation. Every quotation is free to copy."));
  footEl.appendChild(p2);
  var p3 = el("p");
  p3.textContent = "The subject groupings and the shared-ground and difference notes are editorial summaries written for this comparison; the quotations themselves are the source texts. Neither source endorses this app.";
  footEl.appendChild(p3);
  var p4 = el("p", "foot-ai-note");
  p4.appendChild(document.createTextNode("AI search uses "));
  var glink = document.createElement("a");
  glink.href = "https://aistudio.google.com/app/apikey";
  glink.target = "_blank"; glink.rel = "noopener";
  glink.textContent = "Google Gemini Flash Lite";
  p4.appendChild(glink);
  p4.appendChild(document.createTextNode(" (free tier). Your API key is stored only in this browser and is used solely to classify your search intent. No verse text is generated by the AI."));
  footEl.appendChild(p4);

  // ---- test hooks --------------------------------------------------------

  window.__APP_TEST__ = {
    runSearch: function (q) { runSearchFrom(q); },
    clearSearch: function () { searchEl.value = ""; restoreView(); },
    goHome: function () { showIntro(true); },
    openSubject: function (id) { selectTheme(id, true); },
    view: function () { return view; }
  };

  // ---- boot --------------------------------------------------------------

  var m = /^#\/subject\/([a-z0-9-]+)/.exec(window.location.hash);
  m ? selectTheme(m[1], true) : showIntro(true);
})();
