/* Yönetici paneli: kitaplar, seslendirme sırası, bağlanan cihazlar, silinenler.
   Buradaki düğmeler yalnızca kolaylıktır; yetkiyi her istekte sunucu denetler. */
"use strict";

const Admin = (() => {
  const page = $("admin");
  const GB = 1024 ** 3;
  const TABS = { books: "Kitaplar", queue: "Ses Sırası", people: "Kişiler", trash: "Silinenler" };
  let info = null;   // sunucunun yönetici özeti
  let tab = "books";
  let query = "";
  let sending = "";  // toplu yükleme yazısı
  let failed = [];   // yüklenemeyen dosyalar: "ad: sebep"

  const size = (bytes) => (bytes >= 100 * 1048576 ? `${(bytes / GB).toFixed(1).replace(".", ",")} GB` : `${Math.max(1, Math.round(bytes / 1048576))} MB`);
  const date = (seconds) => new Date(seconds * 1000).toLocaleDateString("tr", { day: "numeric", month: "long" });
  const owner = (entry) => (entry.sahip === "yonetici" ? entry.ekleyen || "Yönetici" : entry.ekleyen || "Adsız cihaz");
  const active = (entry) => ["sirada", "cevriliyor"].includes(entry.ses?.durum);
  const unfinished = (entry) => active(entry) || entry.ses?.durum === "durdu";

  // --- giriş ---
  const dialog = $("login");
  function login() {
    $("login-field").value = "";
    $("login-error").textContent = "";
    dialog.showModal();
    $("login-field").focus();
  }
  $("login-cancel").addEventListener("click", () => dialog.close());
  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const password = $("login-field").value;
    if (!password) return $("login-field").focus();
    $("login-save").disabled = true;
    $("login-error").textContent = "";
    try {
      await Server.login(password);
      $("login-field").value = "";
      dialog.close();
      Shelf.refresh();
      open();
    } catch (err) {
      $("login-error").textContent = Server.reason(err);
      $("login-field").select();
    } finally {
      $("login-save").disabled = false;
    }
  });

  // --- veri ---
  async function load() {
    try {
      info = await (await Server.request("/api/yonetici")).json();
    } catch (err) {
      console.warn("Yönetici bilgisi alınamadı:", err);
      if (err.message === "http-403") {
        page.close();
        await Server.check();
        return UI.toast("Yönetici girişinin süresi dolmuş, yeniden girin.");
      }
      UI.toast(Server.reason(err));
    }
    render();
  }

  /** İsteği gönderir, sonra paneli yeniler. */
  async function act(path, data, done) {
    try {
      await Server.post(path, data);
      if (done) UI.toast(done);
      await Promise.all([load(), Shelf.refresh()]);
    } catch (err) {
      UI.toast(Server.reason(err));
    }
  }

  function open() {
    tab = "books";
    query = "";
    render();
    if (!page.open) page.showModal();
    load();
  }

  // --- davet ---
  async function shareInvite() {
    const url = Server.invite(info.davet);
    if (navigator.share && matchMedia("(pointer: coarse)").matches) {
      return navigator.share({ title: "Kütüphane", text: url }).catch(() => {});
    }
    try {
      await navigator.clipboard.writeText(url);
      UI.toast("Davet bağlantısı kopyalandı.");
    } catch {
      UI.toast("Kopyalanamadı.");
    }
  }
  async function renewInvite() {
    const ok = await UI.confirm({
      title: "Davet yenilensin mi?",
      text: "Eski bağlantıyla artık kimse katılamaz. Şimdiye kadar bağlanan cihazlar çalışmaya devam eder.",
      ok: "Yenile",
    });
    if (ok) act("/api/yonetici/davet", {}, "Davet bağlantısı yenilendi.");
  }

  // --- toplu yükleme ---
  $("pick-pdfs").addEventListener("change", async (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    if (!files.length || sending) return;
    failed = [];
    let done = 0;
    for (const [i, file] of files.entries()) {
      const say = (text) => { sending = `${i + 1}/${files.length} “${file.name}” ${text}`; note(); };
      say("hazırlanıyor…");
      try {
        await uploadBook(file, (p) => say(`yükleniyor, %${p}`));
        done++;
      } catch (err) {
        console.warn("Yüklenemedi:", file.name, err);
        failed.push(`${file.name}: ${Server.reason(err, "yüklenemedi")}`);
      }
    }
    sending = "";
    UI.toast(`${done} kitap yüklendi.`);
    await Shelf.refresh();
    render();
  });

  async function uploadBook(file, progress) {
    const stop = (text) => { throw Object.assign(new Error("skipped"), { text }); };
    const title = Library.titleFromFile(file.name);
    if (file.size > Server.limit("pdf")) stop(Server.limitText("pdf"));
    if (Shelf.entries.some((e) => e.pdf === file.size && e.title === title)) stop("zaten kütüphanede");
    let pdf = null;
    let totalPages = 0;
    let cover = null;
    try {
      pdf = await Pdf.open(file);
      totalPages = pdf.doc.numPages;
      cover = await Pdf.cover(pdf.doc);
    } catch (err) {
      // pdf.js yoksa kapağı sunucu çizer
      if (err.message !== "pdfjs-unavailable") stop(err.name === "PasswordException" ? "parola korumalı" : "PDF açılamadı");
    } finally {
      pdf?.close();
    }
    await Shelf.put(crypto.randomUUID(), { file, cover, progress, title, author: "", kind: "", totalPages, addedAt: Date.now() });
  }

  function note() {
    const node = $("admin-note");
    if (!node) return;
    node.hidden = !sending && !failed.length;
    node.textContent = sending ? `${sending}. Bitene kadar uygulamayı kapatmayın.` : `Yüklenemeyenler: ${failed.join(" · ")}`;
  }
  addEventListener("beforeunload", (e) => (sending || Voice.working()) && e.preventDefault());

  // --- görünüm ---
  function button(label, className, action) {
    const b = el("button", { type: "button", className: `pill ${className}`, textContent: label });
    b.addEventListener("click", action);
    return b;
  }
  function row(lead, title, detail, ...actions) {
    return el("li", { className: "admin-row" }, lead,
      el("span", { className: "admin-text" }, el("b", { textContent: title }), el("small", { textContent: detail })), ...actions);
  }
  function thumb(entry) {
    const box = el("span", { className: "admin-cover" });
    const img = el("img", { alt: "", loading: "lazy", src: Shelf.coverUrl(entry) });
    img.addEventListener("error", () => img.remove());
    box.append(img);
    return box;
  }
  const empty = (text) => el("p", { className: "admin-empty", textContent: text });

  function voiceText({ ses }) {
    if (!ses) return "ses yok";
    if (ses.durum === "sirada") return "ses sırada";
    if (ses.durum === "cevriliyor") return `sese çevriliyor, ${ses.bolumler.length} bölüm hazır`;
    if (ses.durum === "durdu") return `durduruldu, ${ses.bolumler.length}${ses.bolum_sayisi ? `/${ses.bolum_sayisi}` : ""} bölüm hazır`;
    if (ses.durum === "hata") return "ses hazırlanamadı";
    return `${ses.bolumler.length} ses bölümü`;
  }

  function bookMenu(anchor, entry) {
    const items = [{ label: "Düzenle", icon: "edit", action: () => Library.edit(entry) }];
    if (!unfinished(entry)) items.push({ label: entry.ses?.bolumler.length ? "Ses Bölümleri" : "Hazır Ses Yükle", icon: "listen", action: () => Voice.open(entry) });
    if (!entry.ses || entry.ses.durum === "hata") {
      items.push({ label: "Seslendir", icon: "listen", action: () => act(`/api/kutuphane/${entry.id}/seslendir`, {}, "Ses sırasına eklendi.") });
    } else items.push({ label: "Sesi Sil", icon: "trash", danger: true, action: () => removeVoice(entry) });
    items.push({ label: "Kitabı Sil", icon: "trash", danger: true, action: async () => { await Library.remove(entry); load(); } });
    UI.openMenu(anchor, items);
  }

  async function removeVoice(entry) {
    const ok = await UI.confirm({ title: "Ses silinsin mi?", text: `“${entry.title}” kitabının sesi herkes için silinecek. Kitap kalır.`, ok: "Sil", danger: true });
    if (ok) act(`/api/ses/${entry.ses.id}/sil`, {}, "Ses silindi.");
  }

  function books() {
    const wanted = query.toLocaleLowerCase("tr");
    const list = Shelf.entries
      .filter((e) => `${e.title} ${e.author} ${owner(e)}`.toLocaleLowerCase("tr").includes(wanted))
      .sort((a, b) => b.addedAt - a.addedAt);
    if (!list.length) return empty(query ? "Sonuç yok." : "Henüz kitap yok.");
    return el("ul", { className: "admin-list" }, ...list.map((entry) => {
      const more = el("button", { type: "button", className: "round" }, icon("more"));
      more.setAttribute("aria-label", `${entry.title} için seçenekler`);
      more.addEventListener("click", () => bookMenu(more, entry));
      return row(thumb(entry), entry.title, `${owner(entry)} · ${size(entry.pdf)} · ${voiceText(entry)}`, more);
    }));
  }

  function queue() {
    const rank = ({ ses }) => [ses.durum === "durdu", ses.durum !== "cevriliyor", !ses.one, ses.sahip !== "yonetici" && Boolean(ses.sahip), ses.zaman];
    const list = Shelf.entries.filter(unfinished).sort((a, b) => {
      const [x, y] = [rank(a), rank(b)];
      const i = x.findIndex((v, n) => v !== y[n]);
      return i < 0 ? 0 : x[i] - y[i];
    });
    if (!list.length) return empty("Sırada bekleyen ses yok.");
    return el("ul", { className: "admin-list" }, ...list.map((entry, i) => row(thumb(entry), entry.title, `${owner(entry)} · ${voiceText(entry)}`,
      i > 0 && entry.ses.durum === "sirada" ? button("Öne Al", "", () => act("/api/yonetici/one", { id: entry.ses.id }, "Sıranın başına alındı.")) : null,
      entry.ses.durum === "durdu"
        ? button("Devam Et", "", () => act("/api/yonetici/devam", { id: entry.ses.id }, "Kaldığı bölümden sürecek."))
        : button("Durdur", "", () => act("/api/yonetici/durdur", { id: entry.ses.id }, "Durduruldu, biten bölümler duruyor.")))));
  }

  function people() {
    if (!info) return empty("Yükleniyor…");
    return el("ul", { className: "admin-list" }, ...[...info.uyeler].sort((a, b) => b.son - a.son).map((u) => row(null,
      `${u.ad || "Adsız"} (${u.cihaz || "cihaz"})`,
      `${u.yonetici ? "Yönetici · " : ""}${u.kitap ? `${u.kitap} kitap yükledi · ` : ""}Son bağlantı ${date(u.son)}`,
      u.yonetici ? null : button("Çıkar", "danger", async () => {
        const ok = await UI.confirm({
          title: "Cihaz çıkarılsın mı?",
          text: `${u.ad || "Bu cihaz"} artık kütüphaneye bağlanamaz. Yüklediği kitaplar kalır. Eski davetle yeniden girmesin istiyorsanız daveti de yenileyin.`,
          ok: "Çıkar", danger: true,
        });
        if (ok) act("/api/yonetici/cikar", { id: u.id }, "Cihaz çıkarıldı.");
      }))));
  }

  function trash() {
    if (!info) return empty("Yükleniyor…");
    if (!info.silinen.length) return empty("Silinen kitap yok. Silinenler 30 gün burada bekler.");
    return el("ul", { className: "admin-list" }, ...info.silinen.map((k) => row(null, k.title,
      `${k.author ? `${k.author} · ` : ""}${date(k.zaman)} silindi, 30 gün sonra tamamen kalkar`,
      button("Geri Getir", "", () => act("/api/yonetici/geri", { id: k.id }, "Kitap geri geldi.")))));
  }

  const views = { books, queue, people, trash };
  const showList = () => $("admin-list").replaceChildren(views[tab]());

  function render() {
    const stat = (value, label) => el("div", {}, el("b", { textContent: value }), el("small", { textContent: label }));
    const tabs = el("div", { className: "segments admin-tabs" }, ...Object.entries(TABS).map(([name, label]) => {
      const b = el("button", { type: "button", textContent: label });
      b.setAttribute("aria-pressed", name === tab);
      b.addEventListener("click", () => {
        tab = name;
        render();
        $("admin-body").querySelector('.admin-tabs [aria-pressed="true"]').focus();
      });
      return b;
    }));
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "Bölüm");

    // yazarken liste yenilenirse arama alanı yerinde kalsın
    const typing = document.activeElement?.id === "admin-search";
    const field = $("admin-search") || el("input", { type: "search", id: "admin-search", placeholder: "Kitap, yazar ya da yükleyen ara" });
    field.setAttribute("aria-label", "Kitaplarda ara");
    field.value = query;
    field.hidden = tab !== "books";
    field.oninput = () => { query = field.value.trim(); showList(); };

    $("admin-body").replaceChildren(
      el("div", { className: "admin-stats" },
        stat(info ? size(info.disk.bos) : "…", "boş yer"),
        stat(String(Shelf.entries.length), "kitap"),
        stat(info ? String(info.uyeler.length) : "…", "bağlı cihaz")),
      el("div", { className: "admin-actions" },
        button("Kitap Yükle", "primary", () => (sending ? UI.toast("Yükleme sürüyor.") : $("pick-pdfs").click())),
        info ? button("Davet Et", "", shareInvite) : null,
        info ? button("Daveti Yenile", "", renewInvite) : null),
      el("p", { className: "listen-note", id: "admin-note", hidden: true }),
      tabs, field,
      el("div", { id: "admin-list" }),
      button("Yönetici Çıkışı", "danger wide", async () => {
        try {
          await Server.logout();
          page.close();
          Shelf.refresh();
        } catch (err) {
          UI.toast(Server.reason(err));
        }
      }));
    note();
    showList();
    if (typing) field.focus();
  }

  $("admin-back").addEventListener("click", () => page.close());
  return { open, login, changed: () => page.open && render() };
})();
