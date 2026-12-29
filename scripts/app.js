/* Başlangıç: üst çubuk, uygulama menüsü, yedekleme, service worker. */
"use strict";

(() => {
  // --- üst çubuk ---
  new IntersectionObserver(
    ([entry]) => $("topbar").classList.toggle("scrolled", !entry.isIntersecting),
    { rootMargin: "-52px 0px 0px" }
  ).observe($("title"));

  $("add").addEventListener("click", Library.add);
  $("empty-add").addEventListener("click", Library.add);

  $("more").addEventListener("click", () => UI.openMenu($("more"), [
    themePicker(),
    el("hr"),
    { label: "Seslendirme Sunucusu", icon: "listen", action: () => Listen.askAddress() },
    { label: "Yedekle", icon: "down", action: backup },
    { label: "Geri Yükle", icon: "restore", action: () => $("pick-backup").click() },
  ]));

  function themePicker() {
    const modes = { system: "Sistem", light: "Açık", dark: "Koyu" };
    const group = el("div", { className: "segments" });
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Görünüm");
    for (const [mode, label] of Object.entries(modes)) {
      const button = el("button", { textContent: label });
      button.setAttribute("aria-pressed", mode === Theme.mode);
      button.addEventListener("click", () => {
        Theme.set(mode);
        for (const b of group.children) b.setAttribute("aria-pressed", b === button);
      });
      group.append(button);
    }
    return group;
  }

  // --- yedekleme ---
  async function backup() {
    try {
      const count = await Backup.exportAll();
      UI.toast(`${count} kitap yedeklendi.`);
    } catch (err) {
      if (err.message === "empty") return UI.toast("Yedeklenecek kitap yok.");
      console.error("Yedekleme hatası:", err);
      UI.toast("Yedek alınamadı.");
    }
  }

  /** Hem tam yedeği hem de paylaşılan tek kitabı içe aktarır. */
  async function importFile(file) {
    try {
      const archive = await Backup.readHeader(file);
      const list = archive.header.books;
      const single = list.length === 1;
      const ok = await UI.confirm({
        title: single ? "Kitap eklensin mi?" : `${list.length} kitap geri yüklensin mi?`,
        text: single
          ? `“${list[0].title}” okuma ilerlemesiyle birlikte eklenecek. Aynı kitap varsa yenilenir.`
          : "Kitaplığınızdaki aynı kitaplar yenilenir, diğerleri olduğu gibi kalır.",
        ok: single ? "Ekle" : "Geri Yükle",
      });
      if (!ok) return;
      const count = await Backup.restore(file, archive);
      await Library.load();
      UI.toast(single ? "Kitap eklendi." : `${count} kitap geri yüklendi.`);
    } catch (err) {
      console.error("İçe aktarma hatası:", err);
      UI.toast(err.message === "invalid-format"
        ? "Bu dosya geçerli bir kütüphane yedeği değil."
        : "Yedek geri yüklenemedi.");
    }
  }
  Library.onPick($("pick-backup"), importFile);

  // --- başlangıç ---
  Library.load().then(Listen.poll).catch((err) => {
    console.error("Kitaplar yüklenemedi:", err);
    UI.toast("Kitaplık açılamadı.");
  });

  DB.requestPersist().then((granted) => {
    if (!granted) console.warn("Kalıcı depolama izni yok; düzenli yedek almanız önerilir.");
  });

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").catch((err) => {
      console.warn("Service worker kaydedilemedi:", err);
    });
  }

  // .klib dosyasına dokununca uygulama açılırsa (destekleyen platformlarda)
  window.launchQueue?.setConsumer(async ({ files = [] }) => {
    for (const handle of files) await importFile(await handle.getFile());
  });
})();
