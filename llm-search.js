// Gita and Bible, Side by Side — Gemini LLM search layer.
//
// Sits on top of search.js (keyword engine). Completely optional — if no API
// key is stored the app works exactly as before.
//
// The LLM only classifies the user's intent into theme IDs.
// It never reads, generates or paraphrases scripture.
//
// ---- Important notes on Google's API key policy (as of 2026) ----
// Google now requires API keys to have the "Generative Language API"
// restriction enabled (set in Google Cloud Console → Credentials).
// Unrestricted keys get a 403 from browser calls since June 2026.
// Keys created directly in AI Studio (aistudio.google.com/app/apikey)
// are pre-restricted to the Generative Language API and work fine.
//
// Model: gemini-1.5-flash — stable, free tier (15 RPM, 1M TPD),
// available to all new keys, supports system_instruction + JSON mode.

(function () {
  "use strict";

  var STORAGE_KEY = "gb_gemini_key";

  // Ordered list of models to try. If one fails with 404/429/503 we fall to the next.
  // All have a free tier as of January 2027. gemini-2.0-* was shut down June 1 2026.
  var MODELS = [
    "gemini-3.5-flash-lite",   // cheapest, free tier, current
    "gemini-3.1-flash-lite",   // free tier, stable until May 2027
    "gemini-3.8-flash",        // free tier, current
    "gemini-4-hydrogen"        // free tier, current flagship
  ];

  var API_BASE = "https://generativelanguage.googleapis.com/v1beta/models/";

  // ---- key management ------------------------------------------------------

  function getKey() {
    try { return localStorage.getItem(STORAGE_KEY) || ""; } catch (e) { return ""; }
  }
  function saveKey(k) {
    try { localStorage.setItem(STORAGE_KEY, (k || "").trim()); } catch (e) {}
  }
  function clearKey() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
  }
  function hasKey() { return !!getKey(); }

  // ---- theme manifest (IDs + titles + questions only) ----------------------
  // Gemini never sees verse text — only these 13 labels.

  var THEME_MANIFEST = (function () {
    var D = window.APP_DATA;
    return D.THEMES.map(function (t) {
      return t.id + " | " + t.title + " | " + t.question;
    }).join("\n");
  })();

  var SYSTEM_PROMPT =
    "You are a subject-classifier for a scripture-comparison website.\n" +
    "The website has exactly 13 subjects listed below.\n" +
    "Given a user question, identify which subjects (by id) are most relevant.\n" +
    "Return ONLY a JSON object: {\"ids\": [\"id1\", \"id2\"]} — 1 to 3 ids, best first.\n" +
    "No explanation. No extra keys. If nothing fits: {\"ids\": []}.\n\n" +
    "Subjects:\n" + THEME_MANIFEST;

  // ---- single API call to one model ----------------------------------------

  function callModel(model, userQuestion, apiKey, callback) {
    // callback(err, ids)
    // err values: null=ok, "invalid_key", "model_not_found", "rate_limit",
    //             "timeout", "network_error", "api_error_NNN", "parse_error"
    var url = API_BASE + model + ":generateContent?key=" + encodeURIComponent(apiKey);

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
    xhr.timeout = 12000;

    xhr.onload = function () {
      var status = xhr.status;

      // Key-level errors — don't retry with another model.
      if (status === 400) {
        // Could be bad request or "API not enabled" — treat as key problem.
        try {
          var e400 = JSON.parse(xhr.responseText);
          var msg400 = (e400.error && e400.error.message) || "";
          if (msg400.indexOf("API_KEY") !== -1 || msg400.indexOf("not enabled") !== -1) {
            callback("invalid_key", null); return;
          }
        } catch (x) {}
        callback("api_error_400", null); return;
      }
      if (status === 401) { callback("invalid_key", null); return; }
      if (status === 403) {
        // 403 often means unrestricted key blocked since June 2026.
        callback("key_restricted", null); return;
      }
      if (status === 404) { callback("model_not_found", null); return; }
      if (status === 429) { callback("rate_limit", null); return; }
      if (status === 503 || status === 502) { callback("model_unavailable", null); return; }
      if (status !== 200) { callback("api_error_" + status, null); return; }

      try {
        var resp = JSON.parse(xhr.responseText);
        var raw = resp.candidates[0].content.parts[0].text;
        // Strip markdown fences if model wrapped it.
        raw = raw.replace(/^```json\s*/i, "").replace(/\s*```$/i, "").trim();
        var parsed = JSON.parse(raw);
        var ids = Array.isArray(parsed.ids) ? parsed.ids : [];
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

  // ---- model waterfall -----------------------------------------------------
  // Try each model in order; skip to next on 404 or unavailable.

  function queryGemini(userQuestion, apiKey, callback) {
    var idx = 0;
    function tryNext() {
      if (idx >= MODELS.length) { callback("all_models_failed", null); return; }
      var model = MODELS[idx++];
      callModel(model, userQuestion, apiKey, function (err, ids) {
        if (err === "model_not_found" || err === "model_unavailable") {
          tryNext(); // try next model
        } else {
          callback(err, ids); // pass success or fatal error up
        }
      });
    }
    tryNext();
  }

  // ---- human-readable error messages ---------------------------------------

  var ERROR_MESSAGES = {
    invalid_key:
      "Your Gemini key was rejected (invalid or revoked). Please enter a new key.",
    key_restricted:
      "Your key was blocked. Since June 2026, Google requires API keys to have the " +
      "'Generative Language API' restriction enabled. " +
      "Get a pre-restricted key at aistudio.google.com/app/apikey.",
    rate_limit:
      "Gemini rate limit reached. AI search will resume in about a minute.",
    timeout:
      "Gemini took too long to respond. Showing keyword results instead.",
    network_error:
      "Could not reach the Gemini API. Check your internet connection.",
    all_models_failed:
      "No Gemini model is currently available. Showing keyword results.",
    parse_error:
      "Gemini returned an unexpected response. Showing keyword results."
  };

  function errorMessage(code) {
    return ERROR_MESSAGES[code] || ("AI search error (" + code + "). Showing keyword results.");
  }

  // ---- main search ---------------------------------------------------------

  function search(query, callback) {
    // callback(result)
    // result.source: "llm" | "keyword" | "reference"
    // result.llmError: error code string if LLM failed (shown in UI)

    var SEARCH = window.SEARCH_API;

    // 1. Exact scripture reference — synchronous, no LLM needed.
    var ref = SEARCH.parseReference(query);
    if (ref) {
      var r = SEARCH.search(query);
      r.source = "reference";
      callback(r);
      return;
    }

    // 2. No key → keyword engine.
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
        // On invalid/restricted key, clear it so the modal re-appears next time.
        if (err === "invalid_key" || err === "key_restricted") clearKey();

        var fallback = SEARCH.search(query);
        fallback.source = "keyword";
        fallback.llmError = err;
        fallback.llmErrorMessage = errorMessage(err);
        callback(fallback);
        return;
      }

      if (!ids || ids.length === 0) {
        // LLM found nothing relevant — try keyword engine.
        var noMatch = SEARCH.search(query);
        noMatch.source = "llm"; // still label as AI — it answered, just found nothing
        callback(noMatch);
        return;
      }

      var D = window.APP_DATA;
      var themeById = Object.create(null);
      D.THEMES.forEach(function (t) { themeById[t.id] = t; });

      var matches = ids.map(function (id, i) {
        var theme = themeById[id];
        var refs = [];
        if (theme) {
          theme.gita.forEach(function (k) { var v = D.GITA[k]; if (v) refs.push(v.ref); });
          theme.bible.forEach(function (k) { var v = D.BIBLE[k]; if (v) refs.push(v.ref); });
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

  // ---- key validation (used by modal's "Save and search" button) -----------

  function validateKey(key, callback) {
    // callback(ok, errCode)
    queryGemini("test", key, function (err) {
      if (!err || err === "rate_limit") {
        callback(true, null);
      } else {
        callback(false, err);
      }
    });
  }

  window.LLM_SEARCH = {
    hasKey: hasKey,
    getKey: getKey,
    saveKey: saveKey,
    clearKey: clearKey,
    search: search,
    validateKey: validateKey,
    errorMessage: errorMessage
  };
})();
