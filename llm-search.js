// Gita and Bible, Side by Side — Gemini LLM search layer.
//
// This module sits on top of the existing keyword engine (search.js / SEARCH_API).
// It is completely optional: if no API key is stored the app works exactly as
// before using the keyword engine. The LLM is used only to understand the
// user's intent; it never generates, paraphrases or modifies scripture.
//
// Flow:
//   user query
//     -> parseReference() fast-path (no LLM needed for exact verse refs)
//     -> Gemini Flash API: identify top theme IDs from a fixed theme manifest
//     -> return ranked IDs to app.js, which renders the verified cards from data.js
//
// Key storage: localStorage key "gb_gemini_key". The key never leaves the browser
// except in direct requests to generativelanguage.googleapis.com.

(function () {
  "use strict";

  var STORAGE_KEY = "gb_gemini_key";
  var MODEL = "gemini-2.0-flash-lite"; // free tier: 500 req/day, 15 RPM
  var API_BASE = "https://generativelanguage.googleapis.com/v1beta/models/" +
                 MODEL + ":generateContent?key=";

  // ---- key management -----------------------------------------------------

  function getKey() {
    try { return localStorage.getItem(STORAGE_KEY) || ""; } catch (e) { return ""; }
  }
  function saveKey(k) {
    try { localStorage.setItem(STORAGE_KEY, k.trim()); } catch (e) {}
  }
  function clearKey() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
  }
  function hasKey() { return !!getKey(); }

  // ---- theme manifest sent to Gemini (IDs + titles + guiding question) ----
  // Gemini only sees titles and questions; it never reads or generates verses.

  var THEME_MANIFEST = (function () {
    var D = window.APP_DATA;
    return D.THEMES.map(function (t) {
      return t.id + " | " + t.title + " | " + t.question;
    }).join("\n");
  })();

  // ---- system prompt ------------------------------------------------------

  var SYSTEM_PROMPT =
    "You are a subject-classifier for a scripture-comparison website.\n" +
    "The website has exactly 13 subjects listed below.\n" +
    "When given a user question, identify which subjects (by id) are most relevant.\n" +
    "Return ONLY a JSON object with one key \"ids\", containing an ordered array of " +
    "1 to 3 subject id strings, most relevant first.\n" +
    "Never explain, never add prose, never add keys other than \"ids\".\n" +
    "If nothing is relevant return {\"ids\":[]}.\n\n" +
    "Subjects:\n" + THEME_MANIFEST;

  // ---- API call -----------------------------------------------------------

  function queryGemini(userQuestion, apiKey, callback) {
    // callback(error, idsArray)
    var url = API_BASE + encodeURIComponent(apiKey);
    var body = JSON.stringify({
      system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: "user", parts: [{ text: userQuestion }] }],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 80,
        responseMimeType: "application/json"
      }
    });

    var xhr = new XMLHttpRequest();
    xhr.open("POST", url, true);
    xhr.setRequestHeader("Content-Type", "application/json");
    xhr.timeout = 10000;

    xhr.onload = function () {
      if (xhr.status === 401 || xhr.status === 403) {
        callback("invalid_key", null);
        return;
      }
      if (xhr.status === 429) {
        callback("rate_limit", null);
        return;
      }
      if (xhr.status !== 200) {
        callback("api_error_" + xhr.status, null);
        return;
      }
      try {
        var resp = JSON.parse(xhr.responseText);
        var raw = resp.candidates[0].content.parts[0].text;
        var parsed = JSON.parse(raw);
        var ids = Array.isArray(parsed.ids) ? parsed.ids : [];
        // Validate: only accept IDs that exist in our data.
        var valid = window.APP_DATA.THEMES.map(function (t) { return t.id; });
        ids = ids.filter(function (id) { return valid.indexOf(id) !== -1; });
        callback(null, ids);
      } catch (e) {
        callback("parse_error", null);
      }
    };
    xhr.onerror = function () { callback("network_error", null); };
    xhr.ontimeout = function () { callback("timeout", null); };
    xhr.send(body);
  }

  // ---- main search --------------------------------------------------------

  function search(query, callback) {
    // callback({ kind, matches, source, error })
    // source: "llm" | "keyword" | "reference"

    var SEARCH = window.SEARCH_API;

    // 1. Always try exact reference first (fast, no LLM).
    var ref = SEARCH.parseReference(query);
    if (ref) {
      var r = SEARCH.search(query);
      r.source = "reference";
      callback(r);
      return;
    }

    // 2. No key → fall back to keyword engine immediately.
    var key = getKey();
    if (!key) {
      var kr = SEARCH.search(query);
      kr.source = "keyword";
      callback(kr);
      return;
    }

    // 3. LLM path.
    queryGemini(query, key, function (err, ids) {
      if (err) {
        if (err === "invalid_key") {
          clearKey(); // key is bad, remove it
        }
        // Degrade gracefully to keyword engine.
        var fallback = SEARCH.search(query);
        fallback.source = "keyword";
        fallback.llmError = err;
        callback(fallback);
        return;
      }

      if (!ids || ids.length === 0) {
        var noMatch = SEARCH.search(query);
        noMatch.source = "keyword";
        callback(noMatch);
        return;
      }

      // Build result from LLM-ranked IDs, carrying all verse refs.
      var D = window.APP_DATA;
      var themeById = Object.create(null);
      D.THEMES.forEach(function (t) { themeById[t.id] = t; });

      var matches = ids.map(function (id, i) {
        var theme = themeById[id];
        var refs = [];
        if (theme) {
          theme.gita.forEach(function (k) {
            var v = D.GITA[k]; if (v) refs.push(v.ref);
          });
          theme.bible.forEach(function (k) {
            var v = D.BIBLE[k]; if (v) refs.push(v.ref);
          });
        }
        return {
          id: id,
          score: 100 - i,
          label: i === 0 ? "Best match" : "Also relevant",
          refs: refs
        };
      });

      callback({
        kind: "themes",
        source: "llm",
        concepts: ids.map(function (id) {
          return { id: id, label: SEARCH.themeLabels[id] || id };
        }),
        matches: matches,
        tokens: []
      });
    });
  }

  // ---- validate a key (one cheap call) ------------------------------------

  function validateKey(key, callback) {
    // callback(true/false)
    queryGemini("test", key, function (err) {
      // rate_limit still means the key itself is valid
      callback(!err || err === "rate_limit");
    });
  }

  window.LLM_SEARCH = {
    hasKey: hasKey,
    getKey: getKey,
    saveKey: saveKey,
    clearKey: clearKey,
    search: search,
    validateKey: validateKey
  };
})();
