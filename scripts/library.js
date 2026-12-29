/* Kitaplık görünümü: kaldığın kitap, ızgara, arama, ekleme ve düzenleme. */
"use strict";

const Library = (() => {
  const search = $("search");
  let books = [];

  // --- kapaklar ---
  const urls = new Map(); // id → { blob, url }

  function coverUrl(book) {
    const cached = urls.get(book.id);
    if (cached?.blob === book.coverBlob) return cached.url;
    if (cached) URL.revokeObjectURL(cached.url);
    const url = URL.createObjectURL(book.coverBlob);
    urls.set(book.id, { blob: book.coverBlob, url });
    return url;
  }

  function imageCover(src) {
    return el("span", { className: "cover" }, el("img", { src, alt: "" }));
  }

  // Kapaksız kitapların çizimleri; 200×300 kapağın alt yarısını doldurur.
  const MOTIFS = [
    // gün batımı
    '<circle cx="100" cy="212" r="52" class="b"/><path d="M0 222q50-26 100 0t100 0v78H0Z" class="a"/><path d="M0 256q50-26 100 0t100 0v44H0Z" class="c"/>',
    // tepeler
    '<circle cx="146" cy="160" r="20" class="b"/><path d="M0 300V236L62 168l58 64 34-34 46 50v52Z" class="a"/><path d="M0 300v-26q60-44 118-14t82-6v46Z" class="c"/>',
    // kemerler
    '<path d="M20 300v-70a80 80 0 0 1 160 0v70Z" class="a"/><path d="M48 300v-70a52 52 0 0 1 104 0v70Z" class="b"/><path d="M76 300v-70a24 24 0 0 1 48 0v70Z" class="c"/>',
    // yapraklar
    '<path d="M100 300V160" class="s"/><path d="M100 216q-58-4-62-54 58 2 62 54ZM100 272q-58-4-62-54 58 2 62 54Z" class="a"/><path d="M100 216q58-4 62-54-58 2-62 54ZM100 272q58-4 62-54-58 2-62 54Z" class="b"/>',
    // çeyrek daireler
    '<path d="M0 200a100 100 0 0 1 100 100H0Z" class="a"/><path d="M200 200a100 100 0 0 0-100 100h100Z" class="c"/><circle cx="100" cy="196" r="34" class="b"/>',
  ];

  /** Kapağı olmayan kitap için çizimli kapak; aynı başlık hep aynı kapağı alır. */
  function plainCover(title, author) {
    let hash = 0;
    for (const c of title) hash = (hash * 31 + c.codePointAt(0)) >>> 0;
    const node = el("span", { className: `cover plain tone-${hash % 5}` },
      el("b", { textContent: title }), el("small", { textContent: author || "" }));
    node.insertAdjacentHTML("afterbegin",
      `<svg viewBox="0 0 200 300">${MOTIFS[Math.floor(hash / 5) % MOTIFS.length]}</svg>`);
    node.setAttribute("aria-hidden", "true");
    return node;
  }

  const coverOf = (book) =>
    book.coverBlob ? imageCover(coverUrl(book)) : plainCover(book.title, book.author);

  // --- okuma durumu ---
  const started = (b) => Boolean(b.lastReadAt) || b.currentPage > 1;
  const finished = (b) => started(b) && b.totalPages > 0 && b.currentPage >= b.totalPages;
  const percent = (b) =>
    b.totalPages ? Math.max(1, Math.floor((b.currentPage / b.totalPages) * 100)) : 0;

  function statusText(b) {
    const voice = Listen.status(b);
    if (voice) return voice;
    if (finished(b)) return "Bitti";
    return started(b) && b.totalPages ? `%${percent(b)}` : "";
  }

  // --- çizim ---
  const lower = (s) => (s || "").toLocaleLowerCase("tr-TR");

  function render() {
    const query = lower(search.value.trim());
    const sorted = [...books].sort((a, b) => (b.lastReadAt || b.addedAt) - (a.lastReadAt || a.addedAt));
    const current = query ? null : sorted.find((b) => started(b) && !finished(b));
    const shelf = sorted.filter((b) =>
      query ? lower(b.title).includes(query) || lower(b.author).includes(query) : b !== current);

    $("empty").hidden = books.length > 0;
    $("search-box").hidden = books.length === 0;
    $("current").hidden = !current;
    $("current").replaceChildren(...(current ? currentParts(current) : []));
    $("shelf").hidden = shelf.length === 0;
    $("shelf-title").textContent = query ? "Sonuçlar" : "Kitaplar";
    $("grid").replaceChildren(...shelf.map(card));
    $("no-results").hidden = !query || shelf.length > 0;
    $("no-results").textContent = query ? `“${search.value.trim()}” için sonuç yok.` : "";
  }

  function moreButton(book, className) {
    const button = el("button", { className, title: "Seçenekler" }, icon("more"));
    button.setAttribute("aria-label", `${book.title} için seçenekler`);
    button.setAttribute("aria-haspopup", "true");
    button.addEventListener("click", () => UI.openMenu(button, [
      { label: Listen.ready(book) ? "Dinle" : "Seslendir", icon: "listen", action: () => Listen.open(book) },
      { label: "Düzenle", icon: "edit", action: () => edit(book) },
      { label: "Paylaş", icon: "share", action: () => share(book) },
      { label: "Sil", icon: "trash", danger: true, action: () => remove(book) },
    ]));
    return button;
  }

  function currentParts(book) {
    const cover = el("button", { className: "current-cover", tabIndex: -1 }, coverOf(book));
    cover.setAttribute("aria-hidden", "true");
    const go = el("button", { className: "pill primary", textContent: "Devam Et" });
    go.dataset.book = book.id;
    go.setAttribute("aria-label", `${book.title}, devam et`);
    cover.onclick = go.onclick = () => read(book);
    let listen = null;
    if (Listen.ready(book)) {
      listen = el("button", { className: "pill", textContent: "Dinle" });
      listen.setAttribute("aria-label", `${book.title}, dinle`);
      listen.onclick = () => Listen.open(book);
    }
    const voice = Listen.status(book);

    const fill = el("i");
    fill.style.width = `${percent(book)}%`;
    const text = el("div", { className: "current-text" },
      el("p", { className: "label", textContent: "Kaldığınız yer" }),
      el("h2", { textContent: book.title }),
      book.author ? el("p", { className: "author", textContent: book.author }) : null,
      book.totalPages ? el("div", { className: "meter" }, fill) : null,
      book.totalPages
        ? el("p", { className: "meter-text", textContent: `Sayfa ${book.currentPage} / ${book.totalPages}` })
        : null,
      voice ? el("p", { className: "meter-text", textContent: voice }) : null,
      el("div", { className: "current-actions" }, go, listen));
    return [cover, text, moreButton(book, "round more")];
  }

  function card(book) {
    const open = el("button", { className: "book-open" }, coverOf(book));
    open.dataset.book = book.id;
    open.setAttribute("aria-label", `${book.title}, oku`);
    open.addEventListener("click", () => read(book));

    const status = statusText(book);
    return el("li", { className: "book" }, open,
      el("div", { className: "book-foot" },
        el("div", { className: "book-text" },
          el("h3", { textContent: book.title, title: book.title }),
          book.author ? el("p", { textContent: book.author }) : null,
          status ? el("p", { textContent: status }) : null),
        moreButton(book, "round")));
  }

  // --- kitap işlemleri ---
  function read(book) {
    Reader.open(book, () => {
      render();
      document.querySelector(`[data-book="${CSS.escape(book.id)}"]`)?.focus({ preventScroll: true });
    });
  }

  async function share(book) {
    try {
      if ((await Backup.shareBook(book)) === "downloaded") UI.toast("Kitap dosyası indirildi.");
    } catch (err) {
      console.error("Paylaşım hatası:", err);
      UI.toast("Kitap paylaşılamadı.");
    }
  }

  async function remove(book) {
    const ok = await UI.confirm({
      title: "Kitap silinsin mi?",
      text: `“${book.title}” bu cihazdan kalıcı olarak silinecek.`,
      ok: "Sil",
      danger: true,
    });
    if (!ok) return;
    try {
      Listen.stopFor(book);
      books = books.filter((b) => b !== book);
      await DB.deleteBook(book.id);
      render();
    } catch (err) {
      console.error("Silme hatası:", err);
      await load();
      UI.toast("Kitap silinemedi.");
    }
  }

  // --- ekleme / düzenleme sayfası ---
  const sheet = $("sheet");
  const titleField = $("field-title");
  const authorField = $("field-author");
  let draft = null;      // { book?, file?, totalPages, cover, autoCover }
  let previewUrl = null;

  function openSheet(next) {
    draft = next;
    $("sheet-title").textContent = draft.book ? "Kitabı Düzenle" : "Yeni Kitap";
    $("sheet-save").textContent = draft.book ? "Bitti" : "Ekle";
    titleField.value = draft.book?.title ?? titleFromFile(draft.file.name);
    authorField.value = draft.book?.author ?? "";
    showCover();
    sheet.showModal();
  }

  function showCover() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = draft.cover ? URL.createObjectURL(draft.cover) : null;
    $("sheet-cover").replaceChildren(
      previewUrl ? imageCover(previewUrl) : plainCover(titleField.value.trim(), authorField.value.trim()));
    $("cover-pick").textContent = draft.cover ? "Kapağı Değiştir" : "Kapak Seç";
    $("cover-remove").hidden = !draft.cover;
  }

  const titleFromFile = (name) =>
    name.replace(/\.pdf$/i, "").replace(/[-_\s]+/g, " ").trim().slice(0, 200);

  const edit = (book) => openSheet({ book, cover: book.coverBlob || null });

  const add = () => $("pick-pdf").click();

  async function addFile(file) {
    let pdf = null;
    let totalPages = 0;
    let cover = null;
    try {
      pdf = await Pdf.open(file);
      totalPages = pdf.doc.numPages;
      cover = await Pdf.cover(pdf.doc);
    } catch (err) {
      // pdf.js'e ulaşılamıyorsa kitap yine eklenir; sayfa sayısı ilk okumada öğrenilir
      if (err.message !== "pdfjs-unavailable") {
        console.warn("PDF okunamadı:", err);
        UI.toast(err.name === "PasswordException"
          ? "Parola korumalı PDF'ler eklenemiyor."
          : "Bu PDF açılamadı.");
        return;
      }
    } finally {
      pdf?.close();
    }
    openSheet({ file, totalPages, cover, autoCover: cover });
  }

  async function save() {
    const title = titleField.value.trim();
    if (!title) return titleField.focus();
    const author = authorField.value.trim();
    $("sheet-save").disabled = true;
    try {
      if (draft.book) {
        const next = { ...draft.book, title, author, coverBlob: draft.cover };
        await DB.putBook(next);
        Object.assign(draft.book, next);
      } else {
        const book = {
          id: crypto.randomUUID(),
          title,
          author,
          coverBlob: draft.cover,
          currentPage: 1,
          totalPages: draft.totalPages,
          addedAt: Date.now(),
          lastReadAt: null,
        };
        await DB.putBookWithFile(book, draft.file);
        books.push(book);
        search.value = "";
      }
      sheet.close();
      render();
    } catch (err) {
      console.error("Kaydetme hatası:", err);
      UI.toast(err?.name === "QuotaExceededError" ? "Cihazda yeterli alan yok." : "Kitap kaydedilemedi.");
      sheet.close();
    } finally {
      $("sheet-save").disabled = false;
    }
  }

  /** Dosya seçiciyi okur ve aynı dosya yeniden seçilebilsin diye sıfırlar. */
  function onPick(input, handle) {
    input.addEventListener("change", () => {
      const file = input.files[0];
      input.value = "";
      if (file) handle(file);
    });
  }

  onPick($("pick-pdf"), addFile);
  onPick($("pick-cover"), (file) => {
    draft.cover = file;
    showCover();
  });
  $("cover-pick").addEventListener("click", () => $("pick-cover").click());
  $("cover-remove").addEventListener("click", () => {
    // seçilen kapak kalkınca önce PDF'in ilk sayfasına, sonra sade kapağa dönülür
    draft.cover = draft.autoCover && draft.cover !== draft.autoCover ? draft.autoCover : null;
    showCover();
  });
  for (const field of [titleField, authorField]) {
    field.addEventListener("input", () => draft.cover || showCover());
  }
  $("sheet-form").addEventListener("submit", (e) => {
    e.preventDefault();
    save();
  });
  $("sheet-cancel").addEventListener("click", () => sheet.close());

  search.addEventListener("input", render);

  async function load() {
    books = (await DB.getAllBooks()) || [];
    render();
  }

  return { load, add, onPick, render, all: () => books, has: (book) => books.includes(book) };
})();
