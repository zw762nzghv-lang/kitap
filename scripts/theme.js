/* Görünüm: "system" | "light" | "dark"; seçilmediyse koyu. İlk boyamadan önce çalışır, böylece parlama olmaz. */
"use strict";

const Theme = (() => {
  const KEY = "kutuphane-theme";
  const media = matchMedia("(prefers-color-scheme: dark)");
  const stored = localStorage.getItem(KEY);
  let mode = ["system", "light", "dark"].includes(stored) ? stored : "dark";

  function apply() {
    const dark = mode === "dark" || (mode === "system" && media.matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document.querySelector('meta[name="theme-color"]').content = dark ? "#000000" : "#ffffff";
  }

  media.addEventListener("change", apply);
  apply();

  return {
    get mode() { return mode; },
    set(next) {
      mode = next;
      localStorage.setItem(KEY, next);
      apply();
    },
  };
})();
