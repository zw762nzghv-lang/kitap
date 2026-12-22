/* pdf.js sarmalayıcısı. Kütüphane ilk gerektiğinde yüklenir; kitaplık onu beklemeden açılır. */
"use strict";

const Pdf = (() => {
  const BASE = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/";
  let loading = null;

  function load() {
    loading ??= new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = `${BASE}pdf.min.js`;
      script.onload = () => {
        pdfjsLib.GlobalWorkerOptions.workerSrc = `${BASE}pdf.worker.min.js`;
        resolve(pdfjsLib);
      };
      script.onerror = () => {
        loading = null; // bağlantı gelince yeniden denenebilsin
        script.remove();
        reject(new Error("pdfjs-unavailable"));
      };
      document.head.append(script);
    });
    return loading;
  }

  /** Blob'dan belge açar. İş bitince dönen nesnenin close()'u çağrılmalıdır. */
  async function open(blob) {
    const lib = await load();
    const url = URL.createObjectURL(blob);
    // isEvalSupported: false → kötü niyetli PDF'in kod çalıştırmasını engeller (CVE-2024-4367)
    const task = lib.getDocument({ url, isEvalSupported: false });
    const close = () => {
      task.destroy();
      URL.revokeObjectURL(url);
    };
    try {
      return { doc: await task.promise, close };
    } catch (err) {
      close();
      throw err;
    }
  }

  /** Sayfayı ekran dışı bir canvas'ta çizip görüntü blob'una çevirir. */
  async function toBlob(page, scale, type, quality, onTask) {
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    try {
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff"; // saydam PDF'lerde siyah zemin görünmesin
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const task = page.render({ canvasContext: ctx, viewport });
      onTask?.(task);
      await task.promise;
      return await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
    } finally {
      canvas.width = canvas.height = 0;
    }
  }

  /** İlk sayfadan kapak üretir; üretilemezse null. */
  async function cover(doc) {
    try {
      const page = await doc.getPage(1);
      return await toBlob(page, 520 / page.getViewport({ scale: 1 }).width, "image/jpeg", 0.85);
    } catch (err) {
      console.warn("Otomatik kapak üretilemedi:", err);
      return null;
    }
  }

  return { open, toBlob, cover };
})();
