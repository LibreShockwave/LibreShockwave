"use strict";

/** Landing-page behaviour: theme, menu, tabs, section rail, copy, inline player. */
(function attach(global) {
  const document = global.document;
  const themeKey = "libreshockwave-theme";

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    const button = document.getElementById("theme-toggle");
    if (button) {
      button.textContent = theme === "light" ? "dark" : "light";
      button.setAttribute("aria-label", theme === "light" ? "Switch to dark theme" : "Switch to light theme");
    }
  }

  function initTheme() {
    const stored = global.localStorage ? global.localStorage.getItem(themeKey) : "";
    const prefersLight = global.matchMedia && global.matchMedia("(prefers-color-scheme: light)").matches;
    applyTheme(stored || (prefersLight ? "light" : "dark"));
    const button = document.getElementById("theme-toggle");
    if (button) {
      button.addEventListener("click", () => {
        const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
        if (global.localStorage) global.localStorage.setItem(themeKey, next);
        applyTheme(next);
      });
    }
  }

  function initCopyButtons() {
    document.querySelectorAll("[data-copy-target]").forEach((button) => {
      const label = button.textContent;
      button.addEventListener("click", async () => {
        const source = document.getElementById(button.getAttribute("data-copy-target"));
        if (!source) return;
        try {
          await navigator.clipboard.writeText(source.textContent.trim());
          button.textContent = "sent";
        } catch (error) {
          button.textContent = "ctrl+c";
        }
        global.setTimeout(() => {
          button.textContent = label;
        }, 1400);
      });
    });
  }

  /** Small-screen menu: one button reveals the whole section list. */
  function initMobileNav() {
    const button = document.getElementById("menu-btn");
    const panel = document.getElementById("menu-panel");
    if (!button || !panel) return;

    const setOpen = (open) => {
      panel.classList.toggle("open", open);
      button.setAttribute("aria-expanded", open ? "true" : "false");
      button.textContent = open ? "close" : "menu";
    };

    button.addEventListener("click", () => {
      setOpen(!panel.classList.contains("open"));
    });
    panel.addEventListener("click", (event) => {
      const link = event.target.closest ? event.target.closest("a") : null;
      if (link) setOpen(false);
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") setOpen(false);
    });
  }

  /**
   * Tab groups: one visible pane per tab with roving focus.
   *
   * Works on any element with role="tablist" whose tabs carry aria-controls.
   * Arrow keys, Home, and End move between tabs.
   */
  function initTabs(root) {
    (root || document).querySelectorAll('[role="tablist"]').forEach((list) => {
      const tabs = Array.from(list.querySelectorAll('[role="tab"]'));
      if (tabs.length < 2) return;

      const select = (index, moveFocus) => {
        tabs.forEach((tab, position) => {
          const selected = position === index;
          tab.setAttribute("aria-selected", selected ? "true" : "false");
          tab.tabIndex = selected ? 0 : -1;
          const pane = document.getElementById(tab.getAttribute("aria-controls"));
          if (pane) pane.hidden = !selected;
        });
        if (moveFocus) tabs[index].focus();
      };

      tabs.forEach((tab, index) => {
        tab.addEventListener("click", () => select(index, false));
        tab.addEventListener("keydown", (event) => {
          const last = tabs.length - 1;
          const targets = {
            ArrowRight: index === last ? 0 : index + 1,
            ArrowLeft: index === 0 ? last : index - 1,
            Home: 0,
            End: last
          };
          const next = targets[event.key];
          if (next === undefined) return;
          event.preventDefault();
          select(next, true);
        });
      });
    });
  }

  /**
   * Section tracking: put aria-current on the contents and header links that
   * point at the section crossing the upper band of the viewport.
   */
  function initSectionTracking() {
    const rail = document.getElementById("rail");
    const sections = Array.from(document.querySelectorAll(".section[id]"));
    if (!rail || !sections.length || !global.IntersectionObserver) return;
    const links = Array.from(document.querySelectorAll('a[href^="#"]'));
    const visible = new Set();

    const paint = () => {
      let current = sections[0].id;
      for (const section of sections) {
        if (visible.has(section.id)) {
          current = section.id;
          break;
        }
      }
      links.forEach((link) => {
        if (link.getAttribute("href") === "#" + current) link.setAttribute("aria-current", "true");
        else link.removeAttribute("aria-current");
      });
    };

    const observer = new global.IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) visible.add(entry.target.id);
        else visible.delete(entry.target.id);
      });
      paint();
    }, { rootMargin: "-12% 0px -72% 0px" });

    sections.forEach((section) => observer.observe(section));
  }

  /**
   * Compact stage for the landing page.
   *
   * The runtime is about 8 MB, so nothing loads until the visitor asks for a
   * movie. The first Load or file pick swaps the poster for a real canvas and
   * hands the movie to the same player API the /player page uses.
   */
  function initInlinePlayer() {
    const form = document.getElementById("inline-form");
    if (!form) return;
    const slot = document.getElementById("inline-slot");
    const urlInput = document.getElementById("inline-url");
    const fileInput = document.getElementById("inline-file");
    const status = document.getElementById("inline-status");
    const poster = document.getElementById("inline-poster");
    const storageKey = "libreshockwave-demo-url";
    let player = null;

    const say = (message) => {
      if (status) status.textContent = message;
    };

    const savedUrl = global.localStorage ? global.localStorage.getItem(storageKey) : "";
    if (savedUrl && urlInput) urlInput.value = savedUrl;

    async function mount(target) {
      if (player) return player;
      say("Loading the runtime (about 8 MB) ...");
      const api = await global.LibreShockwaveRuntime.ensurePlayer();
      poster.hidden = true;
      const canvas = document.getElementById("inline-stage");
      player = api.create(canvas, {
        autoload: false,
        canvasMenu: true,
        onReady: () => say("Runtime ready."),
        onLoad: (info) => {
          const width = info && info.width ? info.width : "?";
          const height = info && info.height ? info.height : "?";
          say("Playing " + width + "x" + height + ". Click the stage to send it input.");
        },
        onError: (message) => say("Error: " + message),
        onWarning: (message) => say(message)
      });
      return player;
    }

    async function startMovie(url) {
      try {
        const instance = await mount();
        await instance.load(global.LibreShockwaveRuntime.resolveMovieUrl(url));
      } catch (error) {
        say(error && error.message ? error.message : String(error));
      }
    }

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const url = (urlInput.value || "").trim();
      if (!url) {
        say("Enter a movie URL or choose a file.");
        return;
      }
      if (global.localStorage) global.localStorage.setItem(storageKey, url);
      void startMovie(url);
    });

    fileInput.addEventListener("change", () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      say("Reading " + file.name + " ...");
      void startMovie(global.URL.createObjectURL(file));
    });

    const filePick = document.getElementById("inline-file-pick");
    if (filePick) filePick.addEventListener("click", () => fileInput.click());

    slot.addEventListener("dragover", (event) => {
      event.preventDefault();
      slot.classList.add("is-dragging");
    });
    slot.addEventListener("dragleave", () => slot.classList.remove("is-dragging"));
    slot.addEventListener("drop", (event) => {
      event.preventDefault();
      slot.classList.remove("is-dragging");
      const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
      if (file) void startMovie(global.URL.createObjectURL(file));
    });

    document.addEventListener("visibilitychange", () => {
      if (!player) return;
      if (document.hidden) player.pause();
    });
  }

  function init() {
    initTheme();
    initCopyButtons();
    initMobileNav();
    initTabs(document);
    initSectionTracking();
    initInlinePlayer();
    const year = document.getElementById("year");
    if (year) year.textContent = String(new Date().getFullYear());
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})(typeof window !== "undefined" ? window : globalThis);
