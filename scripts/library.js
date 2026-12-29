/* Kütüphane görünümü: vitrin, kapak sıraları, kitap sayfası, indirilenler, arama, ekleme. */
"use strict";

const Library = (() => {
  const search = $("search");
  let books = [];
  const KINDS = ["Roman", "Fantastik", "Polisiye", "Bilim Kurgu", "Klasik", "Tarih", "Bilim", "Kişisel Gelişim", "Çocuk", "Şiir", "Diğer"];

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

  // --- okuma durumu ---
  const started = (b) => Boolean(b?.lastReadAt || b?.currentPage > 1 || b?.audio?.at);
  const finished = (b) => b.currentPage > 1 && b.totalPages > 0 && b.currentPage >= b.totalPages;
  const percent = (b) => {
    if (b.lastReadAt || b.currentPage > 1 || !b.audio?.at) return b.totalPages ? Math.max(1, Math.floor((b.currentPage / b.totalPages) * 100)) : 1;
    const total = b.audio.total || b.audio.chapters.length || 1;
    return Math.max(1, Math.floor((b.audio.at.chapter / total) * 100));
  };

  // --- kitap listesi: sunucudaki kayıt (entry) ile bu profilin kitabı (book) birleşir ---
  const DAY = 86400000;
  let items = [];
  let files = new Set(); // PDF'i bu cihazda olan kitaplar

  const online = () => Shelf.state === "online" || Shelf.state === "loading";
  const find = (id) => items.find((i) => i.id === id);
  const listed = (item) => Boolean(Profiles.current?.list?.includes(item.id));
  const saved = ({ book }) => Boolean(book && (files.has(book.id) || book.audio?.chapters.some((c) => c?.saved)));

  function describe(item) {
    const { entry, book } = item;
    // kütüphanede hiç düzenlenmemiş kitapta cihazdaki ad daha iyidir
    const main = entry && (entry.updatedAt || !book) ? entry : book;
    item.title = main.title;
    item.author = main.author || "";
    item.kind = main.kind || "";
    item.pages = book?.totalPages || entry?.totalPages || 0;
    item.addedAt = entry?.addedAt || book.addedAt;
    item.voice = book?.audio || (entry?.ses ? Listen.fromJob(entry.ses) : null);
    return item;
  }

  function collect() {
    const left = new Set(books);
    const found = Shelf.entries.map((entry) => {
      const book = books.find((b) => left.has(b) && (b.library === entry.id || b.id === entry.id || (b.audio && b.audio.job === entry.is)));
      if (book) {
        left.delete(book);
        let changed = false;
        if (!book.library) changed = Boolean(book.library = entry.id);
        if (online() && entry.ses && book.audio && book.audio.job !== entry.is && Shelf.state === "online") {
          // kitabın sesi yenilenmiş: eski bölümler cihazdan kalkar
          Listen.stopFor(book);
          DB.deleteAudio(book.id).catch(console.error);
          delete book.audio;
        }
        if (entry.ses && !book.audio) changed = Boolean(book.audio = { ...Listen.fromJob(entry.ses), at: null });
        if (changed) DB.putBook(book).catch(console.error);
      }
      return { id: entry.id, entry, book };
    });
    const ids = new Set(found.map((i) => i.id));
    for (const book of left) {
      if (ids.has(book.library)) continue;
      // kütüphaneden kalkmış ve cihaza inmemiş kitap açılamaz
      if (book.library && !files.has(book.id)) continue;
      found.push({ id: book.library || book.id, entry: null, book });
    }
    items = found.map(describe).sort((a, b) => b.addedAt - a.addedAt);
  }

  /** Kütüphanedeki kitabı bu profile alır; dosyası ilk okumada iner. */
  async function own(item) {
    if (item.book) return item.book;
    const { entry } = item;
    const book = {
      // aynı profilin iki cihazında iki ayrı kitap oluşmasın
      id: `${entry.id}-${Profiles.current.id.slice(0, 8)}`,
      library: entry.id,
      profile: Profiles.current.id,
      title: item.title,
      author: item.author,
      kind: item.kind,
      coverBlob: await Shelf.cover(entry).catch(() => null),
      currentPage: 1,
      totalPages: item.pages,
      addedAt: Date.now(),
      lastReadAt: null,
    };
    if (item.voice) book.audio = { ...item.voice, at: null };
    const again = books.find((b) => b.id === book.id);
    if (again) return again;
    Progress.apply(book);
    await DB.putBook(book);
    books.push(book);
    item.book = book;
    Cloud.queue();
    return book;
  }

  // --- parçalar ---
  function posterOf(item) {
    const blob = item.book?.coverBlob;
    const local = () => blob ? imageCover(coverUrl(item.book)) : plainCover(item.title, item.author);
    if (!item.entry || !online()) return local();
    const node = imageCover(Shelf.coverUrl(item.entry));
    node.firstChild.loading = "lazy";
    node.firstChild.addEventListener("error", () => node.replaceWith(local()), { once: true });
    return node;
  }

  function badge(item) {
    const v = item.voice;
    if (v?.state === "running" || v?.state === "queued") return v.percent ? `SES %${v.percent}` : "SES SIRADA";
    return v?.chapters.length ? "SESLİ" : "";
  }
  const isNew = (item) => Date.now() - item.addedAt < 7 * DAY && !started(item.book);

  function card(item, resume) {
    const { id } = item;
    const open = el("button", { className: "poster" }, posterOf(item));
    open.dataset.book = id;
    open.setAttribute("aria-label", resume ? `${item.title}, devam et` : item.title);
    open.addEventListener("click", () => {
      const now = find(id);
      if (!now) return;
      if (!resume) return showDetail(now, open.firstElementChild);
      if (now.book.lastReadAt || !now.voice) read(now);
      else Listen.open(now.book);
    });
    const more = el("button", { className: "poster-more", title: "Seçenekler" }, icon("dots"));
    more.setAttribute("aria-label", `${item.title} için seçenekler`);
    more.setAttribute("aria-haspopup", "true");
    more.addEventListener("click", () => find(id) && itemMenu(more, find(id)));
    let meter = null;
    if (resume) {
      const fill = el("i");
      fill.style.width = `${percent(item.book)}%`;
      meter = el("span", { className: "meter" }, fill);
    }
    const mark = badge(item);
    return el("li", { className: "poster-box" }, open,
      isNew(item) ? el("span", { className: "tag new", textContent: "Yeni" }) : null,
      mark ? el("span", { className: "tag voice", textContent: mark }) : null,
      meter, more);
  }

  /** Bir şey değişmediyse sıra yeniden çizilmez; kaydırma yeri ve resimler yerinde kalır. */
  const look = (i) => [i.id, i.title, i.author, i.entry?.kapak, i.book?.coverBlob?.size, badge(i), isNew(i), started(i.book) && percent(i.book), online(), listed(i), saved(i)];
  function paint(holder, sections) {
    const old = new Map([...holder.children].map((n) => [n.dataset.key, n]));
    const next = sections.map(({ key, sign, make }) => {
      const mark = JSON.stringify(sign);
      const was = old.get(key);
      if (was?.mark === mark) return was;
      const node = make();
      node.dataset.key = key;
      node.mark = mark;
      node.was = was;
      return node;
    });
    if (next.length === holder.children.length && next.every((n, i) => n === holder.children[i])) return;
    const places = new Map(next.filter((n) => n.was).map((n) => [n, n.was.querySelector(".strip")?.scrollLeft || 0]));
    holder.replaceChildren(...next);
    for (const [node, left] of places) {
      const strip = node.querySelector(".strip");
      if (strip) strip.scrollLeft = left;
      delete node.was;
    }
  }

  function row({ key, title, list, resume }) {
    return {
      key,
      sign: [title, resume, list.map(look)],
      make() {
        const strip = el("ul", { className: "strip" }, ...list.map((i) => card(i, resume)));
        const step = (way) => {
          const button = el("button", { className: `strip-step ${way < 0 ? "prev" : "next"}`, tabIndex: -1 }, icon(way < 0 ? "left" : "right"));
          button.setAttribute("aria-hidden", "true");
          button.addEventListener("click", () => strip.scrollBy({ left: way * strip.clientWidth * 0.85, behavior: "smooth" }));
          return button;
        };
        const prev = step(-1);
        const next = step(1);
        const edges = () => {
          prev.hidden = strip.scrollLeft < 8;
          next.hidden = strip.scrollLeft > strip.scrollWidth - strip.clientWidth - 8;
        };
        strip.addEventListener("scroll", edges, { passive: true });
        new ResizeObserver(edges).observe(strip);
        const all = el("button", { textContent: title });
        all.append(icon("right"));
        all.addEventListener("click", () => go(`row:${key}`));
        return el("section", { className: "row" }, el("h2", {}, all), el("div", { className: "strip-box" }, strip, prev, next));
      },
    };
  }

  // --- sıralar ---
  const reading = () => items.filter((i) => started(i.book) && !finished(i.book))
    .sort((a, b) => (b.book.lastReadAt || 0) - (a.book.lastReadAt || 0));

  function rows() {
    const all = [
      { key: "devam", title: "Okumaya Devam Et", list: reading(), resume: true },
      { key: "yeni", title: "Yeni Eklenenler", list: items },
      { key: "liste", title: "Listem", list: items.filter(listed) },
      { key: "sesli", title: "Sesli Kitaplar", list: items.filter((i) => i.voice?.chapters.length) },
      ...KINDS.map((kind) => ({ key: `tur-${kind}`, title: kind, list: items.filter((i) => i.kind === kind) })),
      { key: "cihaz", title: "Yalnızca Bu Cihazda", list: Shelf.state === "none" ? [] : items.filter((i) => !i.entry) },
    ];
    // az kitapta aynı sıra başka adla yinelenmesin
    const seen = new Set();
    return all.filter(({ key, list }) => {
      const ids = list.map((i) => i.id).join();
      if (!ids || (key !== "liste" && key !== "devam" && seen.has(ids))) return false;
      if (key !== "devam") seen.add(ids);
      return true;
    });
  }

  // --- vitrin ---
  const hero = $("hero-strip");
  let slide = 0;
  let heroKey = "";

  function renderHero() {
    const first = reading()[0];
    const list = [first, ...items.filter((i) => i !== first)].filter(Boolean).slice(0, 6);
    $("hero").hidden = view !== "home" || !list.length;
    if ($("hero").hidden) return;
    const key = JSON.stringify(list.map(look));
    if (key === heroKey) return;
    heroKey = key;
    hero.replaceChildren(...list.map((item) => {
      const { id } = item;
      const open = started(item.book) && !finished(item.book);
      const main = el("button", { className: "hero-play" }, icon("book"), open ? "Devam Et" : "Oku");
      main.setAttribute("aria-label", `${item.title}, ${open ? "devam et" : "oku"}`);
      main.addEventListener("click", () => find(id) && read(find(id)));
      const add = el("button", { className: "hero-round", title: "Listem" }, icon(listed(item) ? "check" : "plus"));
      add.setAttribute("aria-label", listed(item) ? "Listemden çıkar" : "Listeme ekle");
      add.addEventListener("click", () => find(id) && toggleList(find(id)));
      const about = el("button", { className: "hero-cover" }, posterOf(item));
      about.setAttribute("aria-label", `${item.title}, ayrıntılar`);
      about.addEventListener("click", () => find(id) && showDetail(find(id), about.firstElementChild));
      const back = el("div", { className: "backdrop" }, posterOf(item));
      back.setAttribute("aria-hidden", "true");
      return el("li", { className: "slide" }, back, el("div", { className: "slide-body" }, about,
        el("div", { className: "slide-text" },
          el("p", { className: "slide-label", textContent: open ? `Kaldığınız yer, %${percent(item.book)}` : isNew(item) ? "Yeni eklendi" : item.kind || "Kütüphaneden" }),
          el("h2", { textContent: item.title }),
          facts(item) ? el("p", { className: "slide-facts", textContent: facts(item) }) : null,
          el("div", { className: "slide-actions" }, main, add))));
    }));
    $("hero-dots").replaceChildren(...(list.length > 1 ? list.map((item, i) => {
      const dot = el("button", { type: "button" });
      dot.setAttribute("aria-label", `${i + 1}. kitap: ${item.title}`);
      dot.addEventListener("click", () => slideTo(i));
      return dot;
    }) : []));
    slide = Math.min(slide, list.length - 1);
    slideTo(slide, "instant");
    markDot();
  }
  function slideTo(i, behavior = "smooth") {
    hero.scrollTo({ left: i * hero.clientWidth, behavior });
  }
  function markDot() {
    [...$("hero-dots").children].forEach((dot, i) => dot.setAttribute("aria-current", i === slide));
    // görünmeyen vitrin sayfaları klavyeyle gezilmesin
    [...hero.children].forEach((node, i) => { node.inert = i !== slide; });
  }
  hero.addEventListener("scroll", () => {
    const now = Math.round(hero.scrollLeft / (hero.clientWidth || 1));
    if (now === slide) return;
    slide = now;
    markDot();
  }, { passive: true });
  let touched = 0;
  for (const type of ["pointerdown", "wheel", "focusin"]) hero.addEventListener(type, () => { touched = Date.now(); }, { passive: true });
  setInterval(() => {
    const count = hero.children.length;
    if (count < 2 || document.hidden || $("hero").hidden || Date.now() - touched < 12000) return;
    if ($("library").inert || document.querySelector("dialog[open]") || hero.matches(":hover") || scrollY > 200) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    slideTo((slide + 1) % count);
  }, 7000);
  addEventListener("resize", () => slideTo(slide, "instant"));

  const facts = (item) => [
    item.author, item.kind, item.pages ? `${item.pages} sayfa` : "",
    item.voice?.chapters.length ? `${item.voice.chapters.length} bölüm sesli` : "",
  ].filter(Boolean).join(" · ");

  // --- görünümler ---
  const lower = (s) => (s || "").toLocaleLowerCase("tr-TR");
  let view = "home"; // "home" | "downloads" | "list" | "search" | "row:<anahtar>"
  let sent = false;  // indirilenlere bağlantı olmadığı için gidildi

  function go(next) {
    // bağlantı yokken gidilecek yer indirilenlerdir
    if (Shelf.state === "offline" && next !== "downloads") {
      next = "downloads";
      sent = true;
      Shelf.refresh();
    } else sent = false;
    view = next;
    if (view !== "search") search.value = "";
    scrollTo(0, 0);
    render();
    if (view === "search") search.focus();
  }

  /** Sunucuya bağlanınca ya da bağlantı kopunca çağrılır. */
  function shelfChanged() {
    if (!Profiles.current) return;
    if (Shelf.state === "online") for (const book of books) if (started(book)) Listen.learn(book);
    if (Shelf.state === "offline" && view !== "downloads") {
      sent = true;
      view = "downloads";
      scrollTo(0, 0);
    } else if (Shelf.state === "online" && sent) {
      sent = false;
      view = "home";
      UI.toast("Yeniden bağlandı.");
    }
    render();
  }

  function render() {
    if (!Profiles.current) return;
    collect();
    const home = view === "home";
    const query = lower(search.value.trim());
    $("library").dataset.view = view.split(":")[0];
    $("heading").hidden = home;
    $("search-box").hidden = view !== "search";
    renderHero();
    $("hero-dots").hidden = $("hero").hidden;

    const off = Shelf.state === "offline";
    $("offline").hidden = !(off && view === "downloads");
    $("offline-text").textContent = navigator.onLine
      ? "Sunucuya ulaşılamıyor. İndirdiğiniz kitaplar burada."
      : "İnternet yok. İndirdiğiniz kitaplar burada.";

    const groups = home ? rows() : [];
    paint($("rows"), groups.map(row));

    let list = [];
    let title = "";
    let nothing = "";
    if (view === "downloads") {
      title = "İndirilenler";
      list = items.filter(saved).sort((a, b) => (b.book.lastReadAt || b.addedAt) - (a.book.lastReadAt || a.addedAt));
      nothing = "Henüz indirilen kitap yok. Okuduğunuz kitaplar kendiliğinden buraya iner.";
    } else if (view === "list") {
      title = "Listem";
      list = items.filter(listed);
      nothing = "Listeniz boş. Bir kitabı açıp artıya dokunarak ekleyin.";
    } else if (view === "search") {
      title = "Ara";
      list = items.filter((i) => !query || lower(`${i.title} ${i.author} ${i.kind}`).includes(query));
      nothing = query ? `“${search.value.trim()}” için sonuç yok.` : "";
    } else if (!home) {
      const found = rows().find((r) => `row:${r.key}` === view);
      if (!found) return go("home");
      ({ title, list } = found);
    }
    $("title").textContent = title;
    paint($("results"), list.length ? [{
      key: view, sign: list.map(look), make: () => el("ul", { className: "wall" }, ...list.map((i) => card(i, false))),
    }] : []);
    $("no-results").hidden = home || list.length > 0 || !nothing;
    $("no-results").textContent = nothing;

    const none = home && !items.length;
    $("empty").hidden = !none || Shelf.state === "loading";
    $("skeleton").hidden = !(none && Shelf.state === "loading");
    $("connect").hidden = !home || Shelf.state !== "none";
    if (detail) renderDetail();
  }
  $("offline-retry").addEventListener("click", async () => {
    $("offline-retry").disabled = true;
    await Shelf.refresh();
    $("offline-retry").disabled = false;
    if (Shelf.state === "offline") UI.toast("Hâlâ bağlantı yok.");
  });

  // --- kitap sayfası ---
  const detailPage = $("detail");
  let detail = null; // açık kitabın kimliği
  let detailMark = "";
  const detailCover = () => $("detail-body").querySelector(".detail-cover .cover");

  function showDetail(item, from) {
    detail = item.id;
    detailMark = "";
    return Profiles.morph("enter", from, detailCover, () => {
      renderDetail();
      if (!detailPage.open) detailPage.showModal();
      $("detail-view").scrollTop = 0;
    });
  }
  function closeDetail() {
    if (!detail) return;
    const id = detail;
    const from = detailCover();
    detail = null;
    const back = () => [...document.querySelectorAll(`#rows [data-book="${CSS.escape(id)}"], #results [data-book="${CSS.escape(id)}"]`)]
      .find((n) => { const r = n.getBoundingClientRect(); return r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight; })?.firstElementChild;
    return Profiles.morph("leave", from, back, () => detailPage.close());
  }
  $("detail-back").addEventListener("click", closeDetail);
  detailPage.addEventListener("cancel", (e) => {
    if (e.target !== detailPage) return;
    e.preventDefault();
    closeDetail();
  });

  function renderDetail() {
    const item = find(detail);
    if (!item) {
      detail = null;
      if (detailPage.open) detailPage.close();
      return;
    }
    const { id, book, voice } = item;
    const alike = items.filter((i) => i !== item && ((item.kind && i.kind === item.kind) || (item.author && i.author === item.author)));
    const busy = loading.has(id);
    const mark = JSON.stringify([look(item), voice?.chapters.length, busy, book?.currentPage, alike.map(look), Shelf.state]);
    if (mark === detailMark) return;
    detailMark = mark;
    const now = () => find(id);
    const open = started(book) && !finished(book);

    const main = el("button", { className: "hero-play" }, icon("book"), open ? "Devam Et" : "Oku");
    main.addEventListener("click", () => read(now()));
    const canListen = voice || online();
    const listen = canListen ? el("button", { className: "hero-play second" }, icon("listen"),
      voice?.chapters.length ? "Dinle" : voice && voice.state !== "failed" ? (voice.state === "paused" ? "Ses Durduruldu" : "Ses Hazırlanıyor") : "Seslendir") : null;
    listen?.addEventListener("click", () => listenTo(now()));

    const act = (name, label, action, disabled = false) => {
      const button = el("button", { className: "act", disabled }, icon(name), el("span", { textContent: label }));
      button.addEventListener("click", () => now() && action(button));
      return button;
    };
    const has = book && files.has(book.id);
    const fill = el("i");
    if (open) fill.style.width = `${percent(book)}%`;
    const back = el("div", { className: "backdrop" }, posterOf(item));
    back.setAttribute("aria-hidden", "true");
    const top = el("div", { className: "detail-top" },
      el("div", { className: "detail-cover" }, posterOf(item)),
      el("div", { className: "detail-text" },
        el("h2", { id: "detail-title", textContent: item.title }),
        facts(item) ? el("p", { className: "slide-facts", textContent: facts(item) }) : null,
        voice && ["running", "queued"].includes(voice.state)
          ? el("p", { className: "slide-facts", textContent: voice.state === "queued" ? "Seslendirme sırada" : `Seslendiriliyor, %${voice.percent}` }) : null,
        item.entry?.ekleyen ? el("p", { className: "slide-facts", textContent: `Ekleyen: ${item.entry.ekleyen}` }) : null,
        open ? el("div", { className: "detail-progress" }, el("div", { className: "meter" }, fill),
          el("small", { textContent: (book.lastReadAt || book.currentPage > 1) && item.pages ? `Sayfa ${book.currentPage} / ${item.pages}` : `%${percent(book)}` })) : null,
        el("div", { className: "slide-actions" }, main, listen),
        el("div", { className: "acts" },
          act(listed(item) ? "check" : "plus", listed(item) ? "Listemde" : "Listem", () => toggleList(now())),
          has ? act("saved", "İndirildi", (b) => UI.openMenu(b, downloadMenu(now())))
            : act("down", busy ? "İniyor…" : "İndir", (b) => {
              const choices = downloadMenu(now());
              if (choices.length > 1) UI.openMenu(b, choices);
              else choices[0]?.action();
            }, busy || !online()),
          act("more", "Diğer", (b) => itemMenu(b, now(), true)))));
    const similar = alike.length ? row({ key: "benzer", title: "Benzer Kitaplar", list: alike }).make() : null;
    // sıra başlığı burada bir yere gitmez
    similar?.querySelector("h2").replaceChildren("Benzer Kitaplar");
    $("detail-body").replaceChildren(back, top, ...(similar ? [similar] : []));
  }

  // --- kitap işlemleri ---
  async function toggleList(item) {
    const profile = Profiles.current;
    const on = !listed(item);
    profile.list = on ? [item.id, ...(profile.list || [])] : profile.list.filter((x) => x !== item.id);
    profile.updatedAt = Date.now();
    render();
    try {
      await DB.putProfile(profile);
      UI.toast(on ? "Listenize eklendi." : "Listenizden çıkarıldı.");
      Cloud.queue();
    } catch (err) {
      console.error("Liste kaydedilemedi:", err);
      UI.toast("Liste kaydedilemedi.");
    }
  }

  const loading = new Set();
  /** Kitabı cihaza indirir; sound verilirse hazır bölümler de iner. */
  async function download(item, sound) {
    if (loading.has(item.id)) return;
    loading.add(item.id);
    render();
    try {
      const book = await own(item);
      if (!(await Cloud.getFile(book))?.pdf) throw new Error("missing-pdf");
      if (sound) await Listen.downloadAll(book);
      else UI.toast("Kitap indirildi.");
    } catch (err) {
      console.error("İndirilemedi:", err);
      UI.toast(err?.name === "QuotaExceededError" ? "Cihazda yeterli alan yok." : "Kitap indirilemedi.");
    } finally {
      loading.delete(item.id);
      render();
    }
  }

  const size = (bytes) => `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0).replace(".", ",")} MB`;
  function downloadMenu(item) {
    const { book, entry } = item;
    const has = book && files.has(book.id);
    const missing = (item.voice?.chapters || []).filter((c) => !c.saved);
    const bytes = missing.reduce((sum, c) => sum + (c.size || 0), 0);
    const options = [];
    if (!has && online()) options.push({ label: `Kitap${entry ? ` (${size(entry.pdf)})` : ""}`, icon: "down", action: () => download(item) });
    if (missing.length && online()) {
      options.push({ label: has ? `Sesi de İndir (${size(bytes)})` : `Kitap ve Ses (${size(bytes + (entry?.pdf || 0))})`, icon: "listen", action: () => download(item, true) });
    }
    // başka yerde kopyası olmayan kitabın dosyası buradan silinmez
    if (saved(item) && entry) options.push({ label: "İndirileni Sil", icon: "trash", danger: true, action: () => undownload(item) });
    if (!options.length) options.push({ label: "Bu cihazda", icon: "check", action: () => {} });
    return options;
  }

  async function undownload(item) {
    const { book } = item;
    Listen.stopFor(book);
    try {
      await DB.deleteFiles(book.id);
      files.delete(book.id);
      book.audio?.chapters.forEach((c) => { c.saved = false; });
      await DB.putBook(book);
      UI.toast("Cihazdan silindi, kütüphanede duruyor.");
    } catch (err) {
      console.error("İndirilen silinemedi:", err);
      UI.toast("Silinemedi.");
    }
    render();
  }

  function itemMenu(button, item, short = false) {
    const { entry, book } = item;
    const live = online();
    const mine = !entry || entry.duzen;
    const options = [];
    if (!short) {
      options.push({ label: listed(item) ? "Listemden Çıkar" : "Listeme Ekle", icon: listed(item) ? "check" : "plus", action: () => toggleList(item) });
      if (item.voice?.chapters.length) options.push({ label: "Dinle", icon: "listen", action: () => listenTo(item) });
      else if (live) options.push({ label: item.voice ? "Seslendirme Durumu" : "Seslendir", icon: "listen", action: () => listenTo(item) });
      options.push(...downloadMenu(item).filter((o) => o.icon !== "check"));
    }
    if (mine && (!entry || live)) options.push({ label: "Düzenle", icon: "edit", action: () => edit(item) });
    if (live || (book && files.has(book.id))) options.push({ label: "Paylaş", icon: "share", action: () => share(item) });
    if (!entry && book && !book.share && live) options.push({ label: "Kütüphaneye Ekle", icon: "book", action: () => publish(book) });
    if (mine && (entry ? live : book)) options.push({ label: entry ? "Kütüphaneden Sil" : "Sil", icon: "trash", danger: true, action: () => remove(item) });
    UI.openMenu(button, options);
  }

  async function publish(book) {
    book.library = book.id;
    book.share = true;
    await touch(book);
    await Shelf.flush();
    if (book.share) await Shelf.flush(); // süren gönderim başka kitap içindiyse
    render();
  }

  /** Kullanıcının yaptığı değişikliği kaydeder ve varsa sunucuya gönderilmek üzere sıraya koyar. */
  async function touch(book) {
    book.updatedAt = Date.now();
    await DB.putBook(book);
    Cloud.queue();
  }

  /** Kalınan yer gibi kendi eşitlemesi olan bilgiyi yalnızca cihaza yazar. */
  async function persist(book) {
    if (books.includes(book)) await DB.putBook(book);
  }

  function forget(book) {
    Listen.stopFor(book);
    books = books.filter((b) => b !== book);
    files.delete(book.id);
  }

  async function read(item) {
    let book;
    try {
      book = await own(item);
    } catch (err) {
      console.error("Kitap açılamadı:", err);
      return UI.toast("Kitap açılamadı.");
    }
    // okuyucu sayfanın içinde durduğundan üstündeki kitap sayfası kapanır, okuma bitince geri gelir
    const back = detail;
    detail = null;
    if (detailPage.open) detailPage.close();
    Reader.open(book, () => {
      render();
      if (back && find(back)) return showDetail(find(back), null);
      document.querySelector(`#rows [data-book="${CSS.escape(item.id)}"], #results [data-book="${CSS.escape(item.id)}"]`)?.focus({ preventScroll: true });
    });
  }

  async function listenTo(item) {
    try {
      Listen.open(await own(item));
    } catch (err) {
      console.error("Kitap alınamadı:", err);
      UI.toast("Kitap açılamadı.");
    }
  }

  async function share(item) {
    try {
      if ((await Backup.shareBook(await own(item))) === "downloaded") UI.toast("Kitap dosyası indirildi.");
    } catch (err) {
      console.error("Paylaşım hatası:", err);
      UI.toast("Kitap paylaşılamadı.");
    }
  }

  async function remove(item) {
    const { entry, book } = item;
    const ok = await UI.confirm(entry ? {
      title: "Kütüphaneden silinsin mi?",
      text: `“${item.title}”${item.voice ? " ve sesi" : ""} herkesin kütüphanesinden kalkacak.`,
      ok: "Sil",
      danger: true,
    } : {
      title: "Kitap silinsin mi?",
      text: `“${item.title}” bu cihazdan${Cloud.onServer(Profiles.current) ? " ve sunucudan" : ""} kalıcı olarak silinecek.`,
      ok: "Sil",
      danger: true,
    });
    if (!ok) return;
    try {
      if (entry) await Shelf.remove(entry);
    } catch (err) {
      console.warn("Kütüphaneden silinemedi:", err);
      return UI.toast(Server.reason(err, "Sunucuya ulaşılamadı, kitap silinmedi."));
    }
    try {
      if (book) {
        forget(book);
        const profile = Profiles.current;
        if (Cloud.onServer(profile)) {
          (profile.removed ||= []).push({ id: book.id, at: Date.now() });
          await DB.putProfile(profile);
        }
        await DB.deleteBook(book.id);
        Cloud.queue();
      }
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
  const kindField = $("field-kind");
  kindField.append(...KINDS.map((k) => el("option", { value: k, textContent: k })));
  let draft = null;      // { item?, file?, totalPages, cover, autoCover }
  let previewUrl = null;

  function openSheet(next) {
    draft = next;
    const { item } = draft;
    $("sheet-title").textContent = item ? "Kitabı Düzenle" : "Yeni Kitap";
    $("sheet-save").textContent = item ? "Bitti" : "Ekle";
    titleField.value = item?.title ?? titleFromFile(draft.file.name);
    authorField.value = item?.author ?? "";
    kindField.value = item?.kind ?? "";
    showCover();
    sheet.showModal();
  }

  function showCover() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = draft.cover ? URL.createObjectURL(draft.cover) : null;
    $("sheet-cover").replaceChildren(
      previewUrl ? imageCover(previewUrl) : plainCover(titleField.value.trim(), authorField.value.trim()));
    $("cover-pick").textContent = draft.cover ? "Kapağı Değiştir" : "Kapak Seç";
    $("cover-remove").hidden = !draft.cover || Boolean(draft.item?.entry);
  }

  const titleFromFile = (name) =>
    name.replace(/\.pdf$/i, "").replace(/[-_\s]+/g, " ").trim().slice(0, 200);

  async function edit(item) {
    const cover = item.entry ? await Shelf.cover(item.entry).catch(() => item.book?.coverBlob) : item.book.coverBlob;
    openSheet({ item, cover: cover || null, was: cover || null });
  }

  const add = () => $("pick-pdf").click();

  async function addFile(file) {
    if (Server.address() && file.size > Server.limit("pdf")) return UI.toast(`Bu kitap çok büyük. ${Server.limitText("pdf")}`);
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
    const kind = kindField.value;
    $("sheet-save").disabled = true;
    try {
      if (draft.item) {
        const { entry, book } = draft.item;
        if (entry) await Shelf.update(entry, { title, author, kind, totalPages: draft.item.pages, addedAt: entry.addedAt }, draft.cover !== draft.was ? draft.cover : null);
        if (book) {
          const next = { ...book, title, author, kind, coverBlob: draft.cover, updatedAt: Date.now() };
          await DB.putBook(next);
          Object.assign(book, next);
        }
      } else {
        const id = crypto.randomUUID();
        const share = Boolean(Server.address()); // bağlıyken eklenen her kitap ortak kütüphaneye gider
        const book = {
          id,
          ...(share && { library: id, share: true }),
          profile: Profiles.current.id,
          title,
          author,
          kind,
          coverBlob: draft.cover,
          currentPage: 1,
          totalPages: draft.totalPages,
          addedAt: Date.now(),
          lastReadAt: null,
        };
        await DB.putBookWithFile(book, draft.file);
        books.push(book);
        files.add(id);
        if (share) Shelf.flush();
      }
      sheet.close();
      render();
      Cloud.queue();
    } catch (err) {
      console.error("Kaydetme hatası:", err);
      UI.toast(err?.name === "QuotaExceededError" ? "Cihazda yeterli alan yok."
        : draft.item?.entry ? Server.reason(err, "Sunucuya ulaşılamadı, değişiklik kaydedilmedi.") : "Kitap kaydedilemedi.");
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
    const id = Profiles.current?.id;
    const [all, keys] = await Promise.all([DB.getAllBooks(), DB.fileIds()]);
    books = (all || []).filter((b) => b.profile === id);
    files = new Set(keys);
    render();
  }

  /** Profil açılırken: ana sayfadan başlar, bağlantı yoksa indirilenlere geçer. */
  async function open() {
    sent = false;
    view = "home";
    slide = 0;
    if (Shelf.state === "offline" || (Server.address() && !navigator.onLine)) {
      view = "downloads";
      sent = true;
    }
    await load();
    Shelf.refresh();
    Progress.push();
  }

  return {
    load, open, add, go, publish, titleFromFile, KINDS, plainCover, imageCover,
    edit: (entry) => edit(find(entry.id)),
    remove: (entry) => remove(find(entry.id)),
    onPick, render, shelfChanged, touch, persist, forget,
    all: () => books,
    has: (book) => books.includes(book),
    onDevice: (book) => files.has(book.id),
    arrived(book) {
      files.add(book.id);
      render();
    },
  };
})();
