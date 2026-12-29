/* Başlangıç: üst çubuk, uygulama menüsü, yedekleme, service worker. */
"use strict";

(() => {
  // --- üst çubuk ---
  const shade = () => $("topbar").classList.toggle("scrolled", scrollY > 24);
  addEventListener("scroll", shade, { passive: true });
  shade();

  $("home").addEventListener("click", () => Library.go("home"));
  $("find").addEventListener("click", () => Library.go("search"));
  $("mylist").addEventListener("click", () => Library.go("list"));
  $("back").addEventListener("click", () => Library.go("home"));
  $("connect-go").addEventListener("click", () => Server.ask());
  $("empty-add").addEventListener("click", Library.add);

  // --- yan menü ---
  const drawer = $("drawer");
  $("more").addEventListener("click", () => {
    const line = (label, name, action) => {
      const button = el("button", { className: "drawer-item" }, icon(name), label);
      button.addEventListener("click", () => {
        drawer.close();
        action();
      });
      return button;
    };
    $("drawer-body").replaceChildren(
      line("Ana Sayfa", "home", () => Library.go("home")),
      line("Ara", "search", () => Library.go("search")),
      line("Listem", "bookmark", () => Library.go("list")),
      line("İndirilenler", "down", () => Library.go("downloads")),
      line("Kitap Ekle", "plus", Library.add),
      el("hr"),
      line("Profili Düzenle", "person", Profiles.edit),
      line("Sunucu Bağlantısı", "server", () => Server.ask()),
      line("Yedekle", "share", backup),
      line("Geri Yükle", "restore", () => $("pick-backup").click()),
      ...(Server.address() ? [Server.admin() ? line("Yönetici Paneli", "admin", Admin.open) : line("Yönetici Girişi", "lock", Admin.login)] : []),
      el("hr"),
      el("p", { textContent: "Görünüm" }),
      themePicker());
    drawer.showModal();
  });
  drawer.addEventListener("click", (e) => e.target === drawer && drawer.close());
  $("drawer-close").addEventListener("click", () => drawer.close());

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
      UI.toast(`${Profiles.current.name}: ${count} kitap yedeklendi.`);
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
      Cloud.queue();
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
  Profiles.start().then(Server.fromLocation).catch((err) => {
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
    await Profiles.ready;
    for (const handle of files) await importFile(await handle.getFile());
  });
})();
