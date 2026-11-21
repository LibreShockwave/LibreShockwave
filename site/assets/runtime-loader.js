"use strict";

/**
 * Shared browser-runtime helpers for the LibreShockwave site.
 *
 * Both the landing page and the player page use this file so the runtime
 * location and the external-parameter grammar are defined in one place.
 *
 * The WASM bundle (libreshockwave-cpp-player.js, libreshockwave-cpp-worker.js,
 * libreshockwave-cpp-wasm.js, libreshockwave-cpp-wasm.wasm) can sit in a
 * different directory from the site pages. resolveBase() finds it by probing
 * the candidate directories with a HEAD request.
 */
(function attach(global) {
  const PLAYER_SCRIPT = "libreshockwave-cpp-player.js";

  // Ordered by likelihood. `player-runtime/` is the documented deployment
  // layout. The repo-relative entry serves `python3 -m http.server` from the
  // repository root during development.
  const CANDIDATES = [
    "player-runtime/",
    "./",
    "cmake-build-wasm/cpp/wasm-dist/",
    "../cmake-build-wasm/cpp/wasm-dist/",
    "../"
  ];

  const queryOverride = () => {
    try {
      return new URL(global.location.href).searchParams.get("runtime") || "";
    } catch (error) {
      return "";
    }
  };

  function candidateList() {
    const explicit = [global.LIBRESHOCKWAVE_RUNTIME_BASE, queryOverride()].filter(Boolean);
    return explicit.concat(CANDIDATES);
  }

  /** Resolve a candidate directory to an absolute URL against the page. */
  function toBaseUrl(candidate) {
    return new URL(candidate, global.location.href).href.replace(/\/?$/, "/");
  }

  /**
   * Resolve a movie address that the visitor typed to an absolute URL.
   * The runtime fetches movies inside a worker, where a relative address would
   * resolve against the worker script instead of the page. Resolving here keeps
   * "game.dcr" next to the page that shows it. Absolute and blob: addresses pass
   * through unchanged. An address that cannot be parsed is returned as typed, so
   * the worker reports it.
   */
  function resolveMovieUrl(value) {
    const trimmed = String(value).trim();
    if (!trimmed) return trimmed;
    try {
      return new URL(trimmed, global.location.href).href;
    } catch (error) {
      return trimmed;
    }
  }

  async function probe(candidate) {
    const base = toBaseUrl(candidate);
    try {
      const response = await fetch(new URL(PLAYER_SCRIPT, base).href, {
        method: "HEAD",
        cache: "no-store",
        credentials: "omit"
      });
      return response.ok ? base : null;
    } catch (error) {
      return null;
    }
  }

  let resolving = null;

  /**
   * Find the directory that serves the WASM bundle.
   * Resolves to an absolute base URL, or null when no candidate answers.
   */
  function resolveBase() {
    if (resolving) return resolving;
    resolving = (async () => {
      for (const candidate of candidateList()) {
        const base = await probe(candidate);
        if (base) return base;
      }
      return null;
    })();
    return resolving;
  }

  let loading = null;

  /**
   * Load libreshockwave-cpp-player.js once and resolve with its global API.
   * Rejects with an Error that names the directories that were tried.
   */
  function ensurePlayer() {
    if (global.LibreShockwavePlayer) return Promise.resolve(global.LibreShockwavePlayer);
    if (loading) return loading;
    loading = resolveBase().then((base) => {
      if (!base) {
        loading = null;
        const tried = candidateList().map(toBaseUrl).join(", ");
        throw new Error(
          "The WASM runtime was not found. Build it with ./build.sh --wasm --release and " +
          "place it where the site can reach it. Directories tried: " + tried +
          " You can also add ?runtime=<url> to this page."
        );
      }
      return new Promise((resolve, reject) => {
        const tag = global.document.createElement("script");
        tag.src = new URL(PLAYER_SCRIPT, base).href;
        tag.async = true;
        tag.addEventListener("load", () => {
          if (global.LibreShockwavePlayer) resolve(global.LibreShockwavePlayer);
          else {
            loading = null;
            reject(new Error("Loaded " + tag.src + " but LibreShockwavePlayer is missing."));
          }
        });
        tag.addEventListener("error", () => {
          loading = null;
          reject(new Error("Unable to load " + tag.src));
        });
        global.document.head.appendChild(tag);
      });
    });
    return loading;
  }

  /**
   * Parse the external-parameter box into the `sw1`..`swN` map the runtime
   * expects. A line may open a slot with `swN=key=value;key=value`. A line
   * without a slot prefix is appended to the current slot with a semicolon,
   * which matches how Director passes several settings in one slot.
   */
  function parseParams(text) {
    const params = {};
    let slot = "";
    for (const rawLine of String(text || "").split("\n")) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#") || line.startsWith("//")) continue;
      const match = line.match(/^(sw\d+)\s*=\s*(.*)$/i);
      if (match) {
        slot = match[1].toLowerCase();
        params[slot] = params[slot] ? params[slot] + ";" + match[2] : match[2];
        continue;
      }
      if (!slot) slot = "sw1";
      params[slot] = params[slot] ? params[slot] + ";" + line : line;
    }
    return params;
  }

  /** Render an `sw1`..`swN` map back into the parameter box grammar. */
  function formatParams(params) {
    return Object.keys(params || {})
      .map((key) => key + "=" + params[key])
      .join("\n");
  }

  /** Split a semicolon or newline separated setting list inside one slot. */
  function settingsOf(value) {
    return String(value || "")
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean);
  }

  global.LibreShockwaveRuntime = {
    PLAYER_SCRIPT,
    candidateList,
    toBaseUrl,
    resolveMovieUrl,
    resolveBase,
    ensurePlayer,
    parseParams,
    formatParams,
    settingsOf
  };
})(typeof window !== "undefined" ? window : globalThis);
