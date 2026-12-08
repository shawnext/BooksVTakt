const YbrReader = (() => {
  function parseCfi(value) {
    if (typeof value !== "string" || value.length > 4096) return null;
    const cfi = value.trim().replace(/^epubcfi\((.*)\)$/, "$1").replace(/\[[^\]]*\]/g, "");
    const parts = cfi.match(/^((?:\/\d+)+)!([^,]*)(?:,([^,]+),([^,]+))?$/);
    if (!parts) return null;
    const spine = Number(parts[1].split("/").pop());
    if (spine < 2 || spine % 2) return null;
    return {
      index: spine / 2 - 1,
      start: parts[2] + (parts[3] || ""),
      end: parts[2] + (parts[4] || "")
    };
  }

  // The reader replaces the EPUB's html/body (/2/4) with r-chapter-*.
  // Even steps select elements. Odd steps select text in the gap between elements.
  function point(chapter, path, end) {
    const match = path.replace(/^\/2\/4(?=\/|$)/, "").match(/^((?:\/\d+)*)(?::(\d+))?$/);
    if (!match) return null;
    let node = chapter;
    for (const step of match[1].split("/").slice(1).map(Number)) {
      if (step % 2 === 0) {
        node = node.children?.[step / 2 - 1];
      } else {
        let elementCount = 0;
        node = Array.from(node.childNodes).find(child => {
          if (child.nodeType === Node.ELEMENT_NODE) elementCount++;
          return child.nodeType === Node.TEXT_NODE && elementCount === (step - 1) / 2;
        });
      }
      if (!node) return null;
    }
    if (node.nodeType !== Node.TEXT_NODE) return [node, end ? node.childNodes.length : 0];
    let offset = match[2] === undefined ? (end ? node.length : 0) : Number(match[2]);
    while (offset > node.length && node.nextSibling?.nodeType === Node.TEXT_NODE) {
      offset -= node.length;
      node = node.nextSibling;
    }
    return offset <= node.length ? [node, offset] : null;
  }

  class Chapter {
    constructor(source, container) {
      this.source = source;
      this.parts = [];
      const fragment = document.createDocumentFragment();
      const walker = source.ownerDocument.createTreeWalker(source, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      let group, row;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const isText = node.nodeType === Node.TEXT_NODE;
        if (!isText && node.localName !== "br") continue;
        const parent = node.parentElement;
        if (!parent || parent.closest("script, style, svg, button, [hidden], .rects-container")) continue;
        const block = parent.closest("p, h1, h2, h3, h4, h5, h6, li, dt, dd, figcaption, pre, blockquote, div") || source;
        if (group !== block) {
          if (!isText || !node.data.trim()) continue;
          group = block;
          row = document.createElement("p");
          row.className = "ybr-line";
          fragment.append(row);
        }
        if (isText) {
          const copy = document.createTextNode(node.data);
          row.append(copy);
          this.parts.push({ node, copy, row });
        } else {
          row.append(" ");
        }
      }
      container.replaceChildren(fragment);
    }

    highlight(cfi) {
      const start = point(this.source, cfi.start, false);
      const end = point(this.source, cfi.end, true);
      if (!start || !end) return null;
      const original = this.source.ownerDocument.createRange();
      original.setStart(...start);
      original.setEnd(...end);
      // Some editions provide a point at the spoken paragraph rather than a range.
      if (original.collapsed && cfi.start === cfi.end) {
        const node = start[0];
        const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
        original.selectNodeContents(element.closest("p, li, h1, h2, h3, h4, h5, h6") || node);
      }
      let first, last;
      for (const part of this.parts) {
        if (!original.intersectsNode(part.node)) continue;
        const from = part.node === original.startContainer ? original.startOffset : 0;
        const to = part.node === original.endContainer ? original.endOffset : part.node.length;
        if (!part.node.data.slice(from, to).trim()) continue;
        first ??= { ...part, offset: from };
        last = { ...part, offset: to };
      }
      if (!first) return null;
      const range = document.createRange();
      range.setStart(first.copy, first.offset);
      range.setEnd(last.copy, last.offset);
      return { range, row: first.row };
    }
  }

  class Reader {
    constructor(bookId) {
      this.bookId = bookId;
    }

    chapter(cfi, index) {
      if (this.index !== index) {
        this.close();
        this.index = index;
        this.started = performance.now();
        const frame = document.createElement("iframe");
        frame.className = "ybr-source";
        frame.title = "Читалка Яндекс Книг";
        frame.tabIndex = -1;
        frame.inert = true;
        frame.setAttribute("aria-hidden", "true");
        frame.setAttribute("allow", "autoplay 'none'");
        frame.src = YbrBooks.readerUrl(this.bookId, cfi);
        this.frame = frame;
        document.body.append(frame);
      }
      // Only use a chapter that the site's normal reader has finished rendering.
      const chapter = this.frame.contentDocument?.querySelector(
        `#reader-root [data-page-index="${index}"][data-state="chapter"]`
      );
      if (chapter) return chapter;
      if (performance.now() - this.started > 18000) throw new Error("reader unavailable");
      return null;
    }

    close() {
      this.frame?.remove();
      this.frame = null;
      this.index = null;
    }
  }

  return { parseCfi, Chapter, Reader };
})();
