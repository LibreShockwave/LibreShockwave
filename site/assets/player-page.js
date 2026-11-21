"use strict";

/**
 * Web player page.
 *
 * Drives one LibreShockwavePlayer instance: movie source, transport, external
 * parameters, network settings, and the debug log. Settings persist in
 * localStorage so a reload replays the same session.
 */
(function attach(global) {
  const document = global.document;
  const storeKey = "libreshockwave-player-settings";

  const defaults = {
    url: "",
    params: "",
    tempoOverride: 0,
    debugPlayback: false,
    slowHandlerWarningMs: 1000,
    preloadCasts: true,
    websocketPath: "",
    websocketSsl: ""
  };

  const settings = Object.assign({}, defaults, read());

  function read() {
    try {
      return JSON.parse(global.localStorage.getItem(storeKey) || "{}") || {};
    } catch (error) {
      return {};
    }
  }

  function persist() {
    try {
      global.localStorage.setItem(storeKey, JSON.stringify(settings));
    } catch (error) {
      /* Storage can be full or blocked. The page still works without it. */
    }
  }

  const el = {};

  function cacheElements() {
    [
      "stage", "screen", "banner", "runtime-note",
      "status", "frame-info", "size-info", "tempo-info",
      "hint", "movie-url", "open-file", "reload",
      "movie-meta",
      "params", "tempo-override", "debug-playback", "slow-handler-ms",
      "preload-casts", "websocket-path", "websocket-ssl", "restart-session",
      "debug-log", "clear-log",
      "play", "pause", "stop", "fullscreen"
    ].forEach((id) => {
      // Store as camelCase so the rest of the file can read el.movieUrl.
      const key = id.replace(/-([a-z])/g, (match, letter) => letter.toUpperCase());
      el[key] = document.getElementById(id);
    });
  }

  // Runtime and page states are one plain English word each. The class only
  // carries the tint, so the word alone tells the story.
  function setStatus(kind, label) {
    el.status.className = "status-pill" + (kind ? " is-" + kind : "");
    el.status.querySelector("span").textContent = label;
  }

  function showBanner(message) {
    el.banner.innerHTML = message;
    el.banner.classList.add("show");
  }

  let logLines = 0;

  // Log severity in words. Unknown levels from the runtime pass through in
  // lower case rather than as an abbreviation.
  const logLevelWords = {
    debug: "debug",
    info: "info",
    warn: "warning",
    warning: "warning",
    error: "error",
    net: "network"
  };

  function log(level, message) {
    if (!message) return;
    const time = new Date().toISOString().slice(11, 19);
    const raw = String(level).toLowerCase();
    const word = logLevelWords[raw] || raw;
    el.debugLog.value += "[" + time + "] " + word + ": " + message + "\n";
    logLines += 1;
    if (logLines > 4000) {
      el.debugLog.value = el.debugLog.value.split("\n").slice(-2500).join("\n");
      logLines = 2500;
    }
    el.debugLog.scrollTop = el.debugLog.scrollHeight;
  }

  function describe(info) {
    if (!info) return;
    const width = info.width || 0;
    const height = info.height || 0;
    if (width && height) el.sizeInfo.textContent = width + "x" + height;
    if (info.frameCount) {
      el.frameInfo.textContent = (info.current_frame || 0) + " / " + info.frameCount;
    } else if (info.current_frame) {
      el.frameInfo.textContent = String(info.current_frame);
    }
    const tempo = info.tempo || 0;
    if (tempo) {
      const base = info.base_tempo && info.base_tempo !== tempo ? " (movie " + info.base_tempo + ")" : "";
      el.tempoInfo.textContent = tempo + " fps" + base;
    }
  }

  // The runtime names its state with an enum label. The page shows the word.
  const plainStateNames = {
    STOPPED: "stopped",
    PAUSED: "paused",
    PLAYING: "playing"
  };

  function plainState(value) {
    const key = String(value).toUpperCase();
    return plainStateNames[key] || String(value);
  }

  const metaOrder = [
    ["width", "Stage width"],
    ["height", "Stage height"],
    ["frameCount", "Frames"],
    ["current_frame", "Current frame"],
    ["tempo", "Tempo"],
    ["base_tempo", "Movie tempo"],
    ["state", "State"],
    ["url", "Source"]
  ];

  // Internal per-frame fields. They change every tick and say nothing useful
  // to a person reading the panel.
  const hiddenMetaKeys = new Set([
    "checksum", "background", "tempoOverride", "textFocus", "textFields",
    "cursor", "status", "error"
  ]);

  function renderMeta(info) {
    const rows = [];
    metaOrder.forEach(([key, label]) => {
      const value = info[key];
      if (value === undefined || value === null || value === "") return;
      const shown = key === "state" ? plainState(value) : value;
      rows.push("<dt>" + label + "</dt><dd>" + escapeHtml(String(shown)) + "</dd>");
    });
    Object.keys(info).forEach((key) => {
      if (metaOrder.some(([known]) => known === key) || hiddenMetaKeys.has(key)) return;
      const value = info[key];
      if (typeof value !== "number" && typeof value !== "string") return;
      if (value === "") return;
      rows.push("<dt>" + escapeHtml(key) + "</dt><dd>" + escapeHtml(String(value)) + "</dd>");
    });
    const html = rows.join("");
    if (html === lastMetaHtml) return;
    lastMetaHtml = html;
    el.movieMeta.innerHTML = html;
  }

  function escapeHtml(value) {
    return value.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
  }

  function currentParams() {
    return global.LibreShockwaveRuntime.parseParams(el.params.value);
  }

  /** Read every control once. Both the init payload and each load use it. */
  function readForm() {
    return {
      params: currentParams(),
      debugPlaybackEnabled: el.debugPlayback.checked,
      slowHandlerWarningMs: Number(el.slowHandlerMs.value || 0)
    };
  }

  function loadOptions() {
    return Object.assign({ autoplay: true }, readForm());
  }

  let player = null;
  let objectUrl = "";
  let pendingLoadNotice = false;
  let lastMetaHtml = "";

  function sessionSettings() {
    const ssl = el.websocketSsl.value;
    return Object.assign(readForm(), {
      autoload: false,
      canvasMenu: true,
      tempoOverride: Number(el.tempoOverride.value || 0),
      preloadCasts: el.preloadCasts.checked,
      websocketPath: el.websocketPath.value.trim(),
      websocketSsl: ssl === "" ? null : ssl === "true"
    });
  }

  /**
   * Create the player. The websocket relay settings are init-time only in the
   * bridge, so changing them needs a new session rather than a new load.
   */
  async function createSession() {
    const api = await global.LibreShockwaveRuntime.ensurePlayer();
    if (player) player.destroy();
    setStatus("loading", "Starting runtime");
    player = api.create("stage", Object.assign(sessionSettings(), {
      onReady: () => {
        setStatus(null, "Runtime ready");
        log("info", "runtime ready");
      },
      onLoad: (info) => {
        const merged = Object.assign({}, info, { url: settings.url });
        describe(merged);
        renderMeta(merged);
        setStatus("playing", "Playing");
        el.hint.hidden = true;
        // A movie can puppet or goto another movie, which re-posts load.
        // Announce the first one of a user request, then stay quiet.
        if (pendingLoadNotice) {
          pendingLoadNotice = false;
          log("info", "movie loaded");
        }
      },
      onFrame: (info) => describe(info),
      onTempo: (info) => describe(info),
      onNavigation: (navigation) => {
        log("warn", "movie asked to navigate to " + navigation.url + " (blocked)");
        return false;
      },
      onSocket: (message) => log("net", JSON.stringify(message)),
      onWarning: (message) => log("warn", message),
      onDebug: (entry) => log(entry.level, entry.message),
      onError: (message) => {
        setStatus("error", "Movie failed to run");
        log("error", message);
      }
    }));
    return player;
  }

  async function loadMovie(url) {
    const target = global.LibreShockwaveRuntime.resolveMovieUrl(url);
    settings.url = url.startsWith("blob:") ? settings.url : url;
    persist();
    el.movieUrl.value = settings.url;
    pendingLoadNotice = true;
    setStatus("loading", "Loading movie");
    el.hint.hidden = false;
    el.hint.textContent = "Loading " + target + " ...";
    try {
      const instance = player || (await createSession());
      await instance.load(target, loadOptions());
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      setStatus("error", "Load failed");
      el.hint.textContent = "Load failed.";
      log("error", message);
    }
  }

  function bindControls() {
    document.getElementById("load-form").addEventListener("submit", (event) => {
      event.preventDefault();
      const url = el.movieUrl.value.trim();
      if (!url) {
        el.hint.textContent = "Enter a movie URL, or choose a local file.";
        return;
      }
      void loadMovie(url);
    });

    el.openFile.addEventListener("change", () => {
      const file = el.openFile.files && el.openFile.files[0];
      if (!file) return;
      if (objectUrl) global.URL.revokeObjectURL(objectUrl);
      objectUrl = global.URL.createObjectURL(file);
      void loadMovie(objectUrl);
    });

    el.play.addEventListener("click", () => {
      if (player) player.play();
      setStatus("playing", "Playing");
    });
    el.pause.addEventListener("click", () => {
      if (player) player.pause();
      setStatus("paused", "Paused");
    });
    el.stop.addEventListener("click", () => {
      if (player) player.stop();
      setStatus(null, "Stopped");
    });
    el.reload.addEventListener("click", () => {
      if (settings.url) void loadMovie(settings.url);
    });
    el.fullscreen.addEventListener("click", () => {
      const target = el.screen;
      if (document.fullscreenElement) void document.exitFullscreen();
      else void target.requestFullscreen();
    });

    el.tempoOverride.addEventListener("change", () => {
      settings.tempoOverride = Number(el.tempoOverride.value || 0);
      persist();
      if (player) player.setTempoOverride(settings.tempoOverride);
    });
    el.debugPlayback.addEventListener("change", () => {
      settings.debugPlayback = el.debugPlayback.checked;
      persist();
      if (player) player.setDebugPlaybackEnabled(settings.debugPlayback);
    });
    el.slowHandlerMs.addEventListener("change", () => {
      settings.slowHandlerWarningMs = Number(el.slowHandlerMs.value || 0);
      persist();
      if (player) player.setSlowHandlerWarningMs(settings.slowHandlerWarningMs);
    });
    el.params.addEventListener("change", () => {
      settings.params = el.params.value;
      persist();
      if (player) player.setParams(currentParams());
    });
    el.restartSession.addEventListener("click", () => {
      log("info", "restarting session with new init settings");
      void createSession().then(() => {
        if (settings.url) return loadMovie(settings.url);
        setStatus(null, "Runtime ready");
        return undefined;
      }).catch((error) => log("error", error.message));
    });
    el.clearLog.addEventListener("click", () => {
      el.debugLog.value = "";
      logLines = 0;
    });

    const stage = el.screen;
    stage.addEventListener("dragover", (event) => {
      event.preventDefault();
      stage.classList.add("is-dragging");
    });
    stage.addEventListener("dragleave", () => stage.classList.remove("is-dragging"));
    stage.addEventListener("drop", (event) => {
      event.preventDefault();
      stage.classList.remove("is-dragging");
      const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
      if (!file) return;
      if (objectUrl) global.URL.revokeObjectURL(objectUrl);
      objectUrl = global.URL.createObjectURL(file);
      void loadMovie(objectUrl);
    });

    document.addEventListener("visibilitychange", () => {
      if (player && document.hidden) player.pause();
    });
  }

  function restoreFields() {
    el.movieUrl.value = settings.url || "";
    el.params.value = settings.params || "";
    el.tempoOverride.value = settings.tempoOverride || 0;
    el.debugPlayback.checked = Boolean(settings.debugPlayback);
    el.slowHandlerMs.value = settings.slowHandlerWarningMs;
    el.preloadCasts.checked = settings.preloadCasts !== false;
    el.websocketPath.value = settings.websocketPath || "";
    el.websocketSsl.value = settings.websocketSsl || "";
  }

  async function init() {
    try {
      await start();
    } catch (error) {
      // Surface setup failures on the page instead of failing silently.
      const message = error && error.message ? error.message : String(error);
      if (el.debugLog) el.debugLog.value += "[startup] error: " + message + "\n";
      showBanner("Player setup failed: " + escapeHtml(message));
    }
  }

  async function start() {
    cacheElements();
    restoreFields();
    bindControls();
    setStatus(null, "Idle");

    const base = await global.LibreShockwaveRuntime.resolveBase();
    if (base) {
      el.runtimeNote.innerHTML = "<b>runtime</b> " + escapeHtml(base);
    } else {
      el.runtimeNote.textContent = "runtime: not found";
      showBanner(
        "The WASM runtime is not reachable from this page. Build it with " +
        "<code>./build.sh --wasm --release</code>, then either copy " +
        "<code>cmake-build-wasm/cpp/wasm-dist/*</code> into " +
        "<code>site/player-runtime/</code>, or open this page from the repository root, " +
        "or point at the bundle with <code>?runtime=&lt;url&gt;</code>."
      );
    }

    if (global.location.hash === "#autoplay" && settings.url) void loadMovie(settings.url);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else void init();
})(typeof window !== "undefined" ? window : globalThis);
