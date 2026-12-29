/* Ortak arayüz parçaları: öğe üretici, bildirim, uyarı, menü. */
"use strict";

const $ = (id) => document.getElementById(id);

/** Küçük DOM üreticisi: el("p", { className: "x" }, "metin", çocuk…) */
function el(tag, props, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null));
  return node;
}

function icon(name) {
  const span = document.createElement("span");
  span.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  return span.firstChild;
}

const UI = (() => {
  // --- bildirim ---
  let toastTimer = null;
  function toast(text) {
    const node = $("toast");
    // açık tam sayfanın altında kalmasın
    ([...document.querySelectorAll(".fullpage[open]")].at(-1) || document.body).append(node);
    node.textContent = text;
    void node.offsetWidth;
    node.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove("show"), 3200);
  }

  // --- uyarı ---
  /** Kullanıcı onaylarsa true döner. */
  function confirm({ title, text, ok, danger = false }) {
    const dialog = $("alert");
    $("alert-title").textContent = title;
    $("alert-text").textContent = text;
    $("alert-ok").textContent = ok;
    $("alert-ok").className = `pill ${danger ? "danger" : "primary"}`;
    dialog.returnValue = "";
    dialog.showModal();
    return new Promise((resolve) => {
      dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok"), { once: true });
    });
  }
  $("alert-ok").addEventListener("click", () => $("alert").close("ok"));
  $("alert-cancel").addEventListener("click", () => $("alert").close(""));

  // --- menü ---
  const menu = $("menu");
  let anchor = null;
  let closedAt = 0;

  /** items: { label, icon, danger, action } ya da hazır bir DOM öğesi */
  function openMenu(button, items) {
    // aynı düğmeye ikinci dokunuş menüyü kapatır, yeniden açmaz
    if (button === anchor && performance.now() - closedAt < 250) return;
    anchor = button;

    menu.replaceChildren(
      ...items.map((item) => {
        if (item instanceof Node) return item;
        const row = el("button", { className: `menu-item${item.danger ? " danger" : ""}` }, icon(item.icon), item.label);
        row.addEventListener("click", () => {
          menu.hidePopover();
          item.action();
        });
        return row;
      })
    );
    // pencere açıkken dışındaki her şey dokunulmaz olur; menü pencerenin içinde açılır
    (button.closest("dialog") || document.body).append(menu);
    menu.showPopover();

    const box = button.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = menu;
    const left = Math.max(12, Math.min(box.right - w, document.documentElement.clientWidth - w - 12));
    const below = box.bottom + 6 + h < innerHeight - 12;
    menu.style.left = `${left}px`;
    menu.style.top = `${below ? box.bottom + 6 : Math.max(12, box.top - 6 - h)}px`;
    menu.style.transformOrigin = `${box.left + box.width / 2 - left}px ${below ? 0 : "100%"}`;
  }

  menu.addEventListener("beforetoggle", (e) => {
    if (e.newState === "closed") closedAt = performance.now();
  });
  menu.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const rows = [...menu.querySelectorAll("button")];
    const step = e.key === "ArrowDown" ? 1 : -1;
    rows.at((rows.indexOf(document.activeElement) + step) % rows.length).focus();
  });
  // menü sayfaya sabit durduğundan kaydırınca kapanır
  addEventListener("scroll", () => menu.matches(":popover-open") && menu.hidePopover(), { passive: true });
  addEventListener("resize", () => menu.matches(":popover-open") && menu.hidePopover());

  return { toast, confirm, openMenu };
})();
