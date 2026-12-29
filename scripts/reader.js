/* Okuyucu — sürekli kaydırmalı; kaldığı sayfayı hatırlar.

   ÖNEMLİ (iOS siyah ekran çözümü): sayfalar ekran dışı canvas'ta çizilip <img>'e
   çevrilir, canvas DOM'da tutulmaz. iOS Safari, DOM'daki canvas belleğini baskı
   altında sessizce boşaltıp siyaha çevirir; <img> ise kaynağından yeniden çözülür. */
"use strict";

const Reader = (() => {
  const view = $("reader");
  const scroller = $("reader-scroll");
  const pagesEl = $("pages");
  const pageInput = $("page-input");
  const spinner = $("reader-spinner");
  const nightBtn = $("night");

  const NIGHT_KEY = "kutuphane-invert";
  const MAX_PAGE_WIDTH = 860;   // geniş ekranda satırlar okunur kalsın
  const MAX_PIXELS = 14e6;      // iOS canvas sınırının (16,7 MP) altında
  const GAP = 16;
  const ANCHORS_SCROLL = CSS.supports("overflow-anchor", "auto");

  let book = null;
  let pdf = null;               // { doc, close }
  let session = 0;              // her açılış/kapanışta artar; eski işler kendini iptal eder
  let pages = [];               // { el, img, index, aspect, url, job }
  let current = 0;
  let zoom = 1;
  let width = 0;                // son yerleşimdeki kaydırma alanı genişliği
  let observer = null;
  let onClose = null;
  let saveTimer = null;
  let clearTimer = null;
  let steering = 0;             // düğmeyle gidilirken kaydırma olayları sayfayı değiştirmesin

  // --- açılış / kapanış ---
  async function open(record, closed) {
    clearTimeout(clearTimer);
    clearPages();
    const id = ++session;
    book = record;
    onClose = closed;
    zoom = 1;
    $("reader-title").textContent = book.title;
    pageInput.value = book.currentPage || 1;
    $("page-total").textContent = book.totalPages || "–";
    $("page-prev").disabled = $("page-next").disabled = true;
    spinner.hidden = false;
    view.classList.remove("quiet");
    view.classList.add("open");
    document.documentElement.classList.add("reading");
    $("library").inert = true;
    const fresh = Progress.fresh();
    scroller.focus({ preventScroll: true });

    try {
      const file = await Cloud.getFile(book);
      if (!file?.pdf) throw new Error("missing-pdf");
      const opened = await Pdf.open(file.pdf);
      if (id !== session) return opened.close();
      pdf = opened;

      // başka cihazda ilerlendiyse oradan sürer
      await fresh;
      if (id !== session) return;
      Progress.align(book);
      if (book.pos?.page?.heard) UI.toast(`Dinlerken kaldığınız ${book.currentPage}. sayfadan açıldı.`);
      Progress.use("page", book, jump);
      const first = (await pdf.doc.getPage(1)).getViewport({ scale: 1 });
      if (id !== session) return;

      build(pdf.doc.numPages, first.height / first.width);
      layout();
      $("page-total").textContent = pages.length;
      pageInput.max = pages.length;
      book.totalPages = pages.length;
      setCurrent(clamp((book.currentPage || 1) - 1));
      scrollToPage(current, "instant");
      observe();
    } catch (err) {
      if (id !== session) return;
      console.error("Okuyucu açılamadı:", err);
      UI.toast(
        err.message === "pdfjs-unavailable"
          ? "Kitabı açmak için bir kez internete bağlanın."
          : Cloud.onServer(Profiles.current) && err.name !== "InvalidPDFException"
            ? "Kitap açılamadı. Bu cihazda yoksa internete bağlanıp yeniden deneyin."
          : "Kitap açılamadı. Dosya bozuk olabilir."
      );
      close();
    }
  }

  function close() {
    if (!book) return;
    session++;
    flushSave();
    Progress.use("page", null);
    Progress.push();
    observer?.disconnect();
    for (const p of pages) p.job?.task?.cancel();
    pdf?.close();
    pdf = null;
    book = null;
    spinner.hidden = true;
    view.classList.remove("open");
    document.documentElement.classList.remove("reading");
    $("library").inert = false;
    clearTimer = setTimeout(clearPages, 500); // çıkış geçişi boyunca sayfalar görünsün
    onClose?.();
  }

  function clearPages() {
    for (const p of pages) release(p);
    pages = [];
    pagesEl.replaceChildren();
  }

  // --- yerleşim ---
  const clamp = (i) => Math.min(Math.max(i, 0), pages.length - 1);

  function build(count, aspect) {
    pages = Array.from({ length: count }, (_, index) => {
      const img = el("img", { alt: `Sayfa ${index + 1}`, decoding: "async", draggable: false, hidden: true });
      const node = el("div", { className: "page" }, img);
      node.dataset.page = index + 1;
      return { el: node, img, index, aspect, url: null, job: null };
    });
    pagesEl.append(...pages.map((p) => p.el));
  }

  function pageWidth() {
    return Math.min(scroller.clientWidth - 32, MAX_PAGE_WIDTH) * zoom;
  }

  function layout() {
    width = scroller.clientWidth;
    const w = pageWidth();
    for (const p of pages) {
      p.el.style.width = `${w}px`;
      p.el.style.height = `${w * p.aspect}px`;
    }
  }

  function relayout() {
    const anchor = current;
    for (const p of pages) release(p);
    layout();
    scrollToPage(anchor, "instant");
    scroller.scrollLeft = (scroller.scrollWidth - scroller.clientWidth) / 2;
    observe();
  }

  // --- çizim ---
  // Yalnızca ekran ve bir ekran boyu çevresi çizili tutulur; kalanı boşaltılır.
  function observe() {
    render(pages[current]); // okunan sayfa komşularından önce gelsin
    observer?.disconnect();
    observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const p = pages[e.target.dataset.page - 1];
          if (!p) continue;
          if (e.isIntersecting) render(p);
          else release(p);
        }
      },
      { root: scroller, rootMargin: "100% 0px" }
    );
    for (const p of pages) observer.observe(p.el);
  }

  async function render(p) {
    if (!pdf || p.url || p.job) return;
    const job = (p.job = { task: null });
    try {
      const page = await pdf.doc.getPage(p.index + 1);
      if (p.job !== job) return;

      const base = page.getViewport({ scale: 1 });
      const w = pageWidth();
      setAspect(p, base.height / base.width, w);

      const density = Math.min(devicePixelRatio || 1, 2);
      const scale = Math.min(
        (w / base.width) * density,
        Math.sqrt(MAX_PIXELS / (base.width * base.height))
      );
      const blob = await Pdf.toBlob(page, scale, "image/png", undefined, (t) => (job.task = t));
      if (p.job !== job || !blob) return;

      p.url = URL.createObjectURL(blob);
      p.img.src = p.url;
      p.img.hidden = false;
      p.el.classList.add("ready");
    } catch (err) {
      if (p.job === job) console.error("Sayfa çizilemedi:", err);
    } finally {
      if (p.job === job) {
        p.job = null;
        if (p.index === current) spinner.hidden = true;
      }
    }
  }

  function release(p) {
    p.job?.task?.cancel();
    p.job = null;
    if (!p.url) return;
    p.img.hidden = true;
    p.img.removeAttribute("src");
    URL.revokeObjectURL(p.url);
    p.url = null;
    p.el.classList.remove("ready");
  }

  // gerçek oran öğrenilince yükseklik değişir; üstteki sayfa okunan yeri kaydırmasın
  function setAspect(p, aspect, w) {
    if (Math.abs(aspect - p.aspect) < 0.001) return;
    const delta = w * (aspect - p.aspect);
    p.aspect = aspect;
    p.el.style.height = `${w * aspect}px`;
    if (!ANCHORS_SCROLL && p.index < current) scroller.scrollTop += delta;
  }

  // --- gezinme ---
  const topInset = () => $("reader-bar").offsetHeight + GAP;

  function setCurrent(i) {
    current = i;
    if (document.activeElement !== pageInput) pageInput.value = i + 1;
    $("page-prev").disabled = i <= 0;
    $("page-next").disabled = i >= pages.length - 1;
    book.currentPage = i + 1;
    book.lastReadAt = Date.now();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 400);
  }

  function scrollToPage(i, behavior) {
    scroller.scrollTo({ top: pages[i].el.offsetTop - topInset(), behavior });
  }

  function goTo(i) {
    if (!pages.length) return;
    const target = clamp(i);
    const near = Math.abs(target - current) <= 2;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    steering = performance.now() + 700;
    setCurrent(target);
    render(pages[target]);
    scrollToPage(target, near && !calm ? "smooth" : "instant");
  }

  /** Bu kitap başka cihazda ilerlemiş: oraya geçer. */
  function jump({ n }) {
    if (!pages.length || clamp(n - 1) === current) return false;
    goTo(n - 1);
    UI.toast(`Diğer cihazda kaldığınız ${n}. sayfaya geçildi.`);
    return true;
  }

  function trackScroll() {
    if (!book || !pages.length || performance.now() < steering) return;
    const line = scroller.scrollTop + topInset() + 40;
    const bottomOf = (i) => pages[i].el.offsetTop + pages[i].el.offsetHeight;
    let i = clamp(current);
    while (i < pages.length - 1 && bottomOf(i) <= line) i++;
    while (i > 0 && bottomOf(i - 1) > line) i--;
    // kısa son sayfa hiçbir zaman çizgiye ulaşamaz; dibe inildiyse kitap bitmiştir
    if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) i = pages.length - 1;
    if (i !== current) setCurrent(i);
  }

  function flushSave() {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    Progress.mark(book, "page");
    Library.persist(book).catch((err) => console.error("İlerleme kaydedilemedi:", err));
  }

  function setZoom(next) {
    if (!pages.length) return;
    zoom = Math.min(Math.max(next, 0.5), 4);
    $("zoom-out").disabled = zoom <= 0.5;
    $("zoom-in").disabled = zoom >= 4;
    steering = performance.now() + 300;
    relayout();
  }

  // --- olaylar ---
  function setNight(on) {
    view.classList.toggle("night", on);
    // açık temada bile okuyucunun çubukları koyu paletle çizilir
    if (on) view.dataset.theme = "dark";
    else delete view.dataset.theme;
    nightBtn.setAttribute("aria-pressed", on);
  }
  setNight(localStorage.getItem(NIGHT_KEY) === "1");
  nightBtn.addEventListener("click", () => {
    const on = !view.classList.contains("night");
    localStorage.setItem(NIGHT_KEY, on ? "1" : "0");
    setNight(on);
  });

  $("reader-close").addEventListener("click", close);
  $("page-prev").addEventListener("click", () => goTo(current - 1));
  $("page-next").addEventListener("click", () => goTo(current + 1));
  $("zoom-in").addEventListener("click", () => setZoom(zoom * 1.25));
  $("zoom-out").addEventListener("click", () => setZoom(zoom / 1.25));

  // sayfaya dokununca denetimler gizlenir / geri gelir
  scroller.addEventListener("click", () => view.classList.toggle("quiet"));

  pageInput.addEventListener("focus", () => pageInput.select());
  pageInput.addEventListener("change", () => {
    const n = parseInt(pageInput.value, 10);
    pageInput.blur();
    if (Number.isFinite(n)) goTo(n - 1);
    else pageInput.value = current + 1;
  });

  let frame = 0;
  scroller.addEventListener("scroll", () => {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      trackScroll();
    });
  }, { passive: true });
  // kullanıcı kaydırmayı eline alırsa takip hemen başlasın
  for (const type of ["wheel", "touchmove"]) {
    scroller.addEventListener(type, () => (steering = 0), { passive: true });
  }

  document.addEventListener("keydown", (e) => {
    if (!book) return;
    if (e.key === "Escape") return close();
    if (e.target === pageInput) return;
    if (e.key === "ArrowLeft" || e.key === "PageUp") goTo(current - 1);
    else if (e.key === "ArrowRight" || e.key === "PageDown") goTo(current + 1);
    else return;
    e.preventDefault();
  });

  // Mobilde adres çubuğu gizlenince yalnızca yükseklik değişir; o durumda
  // yeniden çizmek gereksiz ve sayfaları boşaltıp göz kırptırır.
  let resizeTimer = null;
  addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (pdf && pages.length && scroller.clientWidth !== width) relayout();
    }, 150);
  });

  addEventListener("pagehide", flushSave);
  document.addEventListener("visibilitychange", () => document.hidden && flushSave());

  return { open };
})();
