/* Yedekleme / geri yükleme — kitaplık tek bir .klib dosyasına yazılır.
   Biçim (base64 yok, bellek dostu):
     "KLIB1"             5 bayt imza
     headerLength        4 bayt uint32 (little-endian)
     header JSON         kitap bilgileri + blob boyutları (UTF-8)
     blob baytları       her kitap için sırayla: pdf, sonra (varsa) kapak */
"use strict";

const Backup = (() => {
  const MAGIC = "KLIB1";
  const FORMAT_VERSION = 1;

  async function pack(books) {
    const meta = [];
    const blobs = [];

    for (const book of books) {
      const pdf = (await Cloud.getFile(book))?.pdf;
      if (!pdf) {
        console.warn("PDF'i olmayan kitap atlandı:", book.title);
        continue;
      }
      const cover = book.coverBlob || null;
      meta.push({
        id: book.id,
        title: book.title,
        author: book.author,
        kind: book.kind,
        library: book.library,
        currentPage: book.currentPage,
        totalPages: book.totalPages,
        addedAt: book.addedAt,
        lastReadAt: book.lastReadAt,
        pdfSize: pdf.size,
        pdfType: pdf.type || "application/pdf",
        coverSize: cover ? cover.size : 0,
        coverType: cover ? cover.type : "",
      });
      blobs.push(pdf);
      if (cover) blobs.push(cover);
    }
    if (!meta.length) throw new Error("empty");

    const header = new TextEncoder().encode(
      JSON.stringify({ version: FORMAT_VERSION, exportedAt: Date.now(), books: meta })
    );
    const length = new DataView(new ArrayBuffer(4));
    length.setUint32(0, header.byteLength, true);

    return {
      blob: new Blob([MAGIC, length.buffer, header, ...blobs], { type: "application/octet-stream" }),
      count: meta.length,
    };
  }

  function download(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }

  /** Açık profilin kitaplığını indirir, kitap sayısını döndürür. */
  async function exportAll() {
    const { blob, count } = await pack(Library.all().filter((b) => !b.library || Library.onDevice(b)));
    const d = new Date();
    const date = [d.getFullYear(), d.getMonth() + 1, d.getDate()]
      .map((n) => String(n).padStart(2, "0"))
      .join("-");
    download(blob, `kutuphane-yedek-${date}.klib`);
    return count;
  }

  /** Kitabı sistemin paylaşım ekranıyla paylaşır; desteklenmiyorsa indirir. */
  async function shareBook(book) {
    const { blob } = await pack([book]);
    const name = book.title.replace(/[^\p{L}\p{N}\-_ ]/gu, "").trim().slice(0, 60) || "kitap";
    const file = new File([blob], `${name}.klib`, { type: "application/octet-stream" });

    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: book.title });
        return "shared";
      } catch (err) {
        if (err?.name === "AbortError") return "cancelled";
        // paylaşım başarısızsa indirmeye düş
      }
    }
    download(blob, file.name);
    return "downloaded";
  }

  /** Dosyayı doğrular ve başlığını döndürür; henüz hiçbir şey yazmaz. */
  async function readHeader(file) {
    const invalid = () => new Error("invalid-format");
    const prefix = await file.slice(0, 9).arrayBuffer();
    if (prefix.byteLength < 9) throw invalid();
    if (new TextDecoder().decode(prefix.slice(0, 5)) !== MAGIC) throw invalid();

    const length = new DataView(prefix).getUint32(5, true);
    const offset = 9 + length;
    if (!length || offset > file.size) throw invalid();

    let header;
    try {
      header = JSON.parse(await file.slice(9, offset).text());
    } catch {
      throw invalid();
    }
    if (!Array.isArray(header?.books) || !header.books.length) throw invalid();

    // yarım inmiş bir yedek, sağlam kitapların üzerine bozuk veri yazmasın
    const size = header.books.reduce((sum, b) => sum + b.pdfSize + (b.coverSize || 0), offset);
    if (!(size <= file.size)) throw invalid();

    return { header, offset };
  }

  /** Kitapları açık profile yazar (bu profilde aynı kitap varsa üzerine). */
  async function restore(file, { header, offset }) {
    const take = (size, type) => file.slice(offset, (offset += size), type);

    for (const meta of header.books) {
      const pdf = take(meta.pdfSize, meta.pdfType || "application/pdf");
      const cover = meta.coverSize > 0 ? take(meta.coverSize, meta.coverType || "image/jpeg") : null;
      // aynı kitap zaten varsa hazır sesi korunur; ses yedeğe girmez
      const known = meta.id ? await DB.getBook(meta.id) : undefined;
      const mine = known?.profile === Profiles.current.id;
      const audio = mine ? known.audio : undefined;
      await DB.putBookWithFile(
        {
          ...(audio && { audio }),
          // başka profildeki kitabın üzerine yazılmaz
          id: (known && !mine) || !meta.id ? crypto.randomUUID() : meta.id,
          profile: Profiles.current.id,
          updatedAt: Date.now(),
          title: meta.title || "Adsız",
          author: meta.author || "",
          kind: meta.kind || "",
          ...(meta.library && { library: meta.library }),
          coverBlob: cover,
          currentPage: meta.currentPage || 1,
          totalPages: meta.totalPages || 0,
          addedAt: meta.addedAt || Date.now(),
          lastReadAt: meta.lastReadAt || null,
        },
        pdf
      );
    }
    return header.books.length;
  }

  return { exportAll, shareBook, readHeader, restore };
})();
