const YbrReader = (() => {
  const titleSelector = '[data-test-id="READER_MODAL_TOC_ITEM_TITLE"]';
  const chapterSelector = '#reader-root [data-page-index][data-state="chapter"]';
  const headingSelector = "h1,h2,h3,h4,h5,h6";
  const lessonNumber = title => title.match(/^(?:урок|lesson)\s+(\d+(?:\.\d+)*)(?=[\s.:,–—-]|$)/iu)?.[1];

  function chapterNumber(title) {
    const match = title.match(/^(?:глава|chapter)\s+(\d+|[ivxlcdm]+)(?=[\s.:,–—-]|$)/iu);
    if (!match) return null;
    if (Number(match[1])) return Number(match[1]);
    const roman = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
    const values = [...match[1].toUpperCase()].map(letter => roman[letter]);
    return values.reduce((sum, n, i) => sum + (n < values[i + 1] ? -n : n), 0);
  }

  // The reader can split a lesson across several EPUB sections and put
  // the end of one lesson and the start of the next in the same section.
  function rows(source, start) {
    const result = [];
    const walker = source.ownerDocument.createTreeWalker(source, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    if (start) walker.currentNode = start;
    let group, text = "";
    const append = () => {
      if (text.trim()) result.push(text.trim());
      text = "";
    };
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const isText = node.nodeType === Node.TEXT_NODE;
      if (!isText && node.localName !== "br") continue;
      const parent = node.parentElement;
      if (!parent || parent.closest("script, style, svg, button, [hidden], .rects-container")) continue;
      const block = parent.closest("p, h1, h2, h3, h4, h5, h6, li, dt, dd, figcaption, pre, blockquote, div") || source;
      if (group !== block) {
        append();
        group = block;
      }
      text += isText ? node.data : " ";
    }
    append();
    return result;
  }

  const titleKey = title => title.toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\p{N}]+/gu, "");
  const part = title => /^(?:часть|part)\s+(?:\d+|[ivxlcdm]+)(?:[\s.:,–—-]|$)/iu.test(title);

  function sectionEnd(titles, index) {
    let end = index + 1;
    if (lessonNumber(titles[index] || "")) {
      while (end < titles.length && !lessonNumber(titles[end]) && !part(titles[end]) &&
             !chapterNumber(titles[end])) end++;
    }
    return end;
  }

  class Chapter {
    constructor(titles, index) {
      this.index = index;
      this.lines = [];
      this.words = [];
      this.next = index + 1;
      this.headings = new Map();
      this.lesson = lessonNumber(titles[index] || "");
      this.end = sectionEnd(titles, index);
      for (let i = this.next; i < this.end; i++) {
        this.headings.set(titleKey(titles[i]), i);
      }
    }

    add(source, start) {
      for (const text of rows(source, start)) {
        if (this.lesson) {
          const number = lessonNumber(text);
          if ((number && number !== this.lesson) || part(text)) {
            this.done = true;
            break;
          }
          const index = this.headings.get(titleKey(text));
          if (index >= this.next) this.next = index + 1;
        }
        // Keep plain text for search. Only the displayed chapter needs DOM nodes.
        for (const word of YbrWords.tokens(text)) {
          word.line = this.lines.length;
          this.words.push(word);
        }
        this.lines.push(text);
      }
    }
  }

  async function waitFor(get, signal, timeout = 15000) {
    const deadline = performance.now() + timeout;
    do {
      signal.throwIfAborted();
      const value = get();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 100));
    } while (performance.now() < deadline);
    throw new Error("reader unavailable");
  }

  class Reader {
    constructor(bookId, getTrackCount) {
      this.getTrackCount = getTrackCount;
      this.cache = new Map();
      const frame = document.createElement("iframe");
      frame.className = "ybr-source";
      frame.title = "Читалка Яндекс Книг";
      frame.tabIndex = -1;
      frame.inert = true;
      frame.setAttribute("aria-hidden", "true");
      frame.setAttribute("allow", "autoplay 'none'");
      frame.src = YbrBooks.readerUrl(bookId);
      this.frame = frame;
      document.body.append(frame);
    }

    async indexForTrack(number) {
      const exact = this.titles.findIndex(title => chapterNumber(title) === number);
      if (exact >= 0) return exact;
      const lessons = this.lessons;
      if (lessons.length < 2) return number - 1;

      const intro = this.titles.slice(0, lessons[0]).findIndex(title =>
        /^(введение|вступление|introduction)(?:[\s.:–—-]|$)/iu.test(title));
      if (this.firstLessonTrack == null) {
        this.countRequest ??= this.getTrackCount().catch(() => 0);
        const count = await this.countRequest;
        const hasIntro = count === lessons.length + 1 || (!count && intro >= 0);
        this.firstLessonTrack ??= hasIntro ? 2 : 1;
      }
      if (number === 1 && this.firstLessonTrack === 2) return intro >= 0 ? intro : 0;
      return lessons[number - this.firstLessonTrack] ?? number - 1;
    }

    // A confirmed lesson also gives us the intro offset for the next track.
    confirm(number, chapter) {
      if (chapter.lesson) this.firstLessonTrack = number - this.lessons.indexOf(chapter.index);
    }

    // Use the reader's own controls. A footer label can change before the
    // requested text arrives, or still refer to the preceding heading.
    async contents(doc, signal) {
      if (!doc.querySelector(titleSelector)) doc.querySelector('[data-test-id="FOOTER_CONTENT"]')?.click();
      await waitFor(() => doc.querySelector(titleSelector), signal, 4000);
      return [...doc.querySelectorAll(titleSelector)];
    }

    async navigate(doc, items, index, signal, timeout) {
      const previous = doc.querySelector(chapterSelector);
      const oldPage = previous?.dataset.pageIndex;
      const title = this.titles[index];
      const lesson = lessonNumber(title);
      const number = chapterNumber(title);
      const key = titleKey(title);
      const started = performance.now();
      items[index].click();
      return waitFor(() => {
        for (const source of doc.querySelectorAll(chapterSelector)) {
          const headings = [...source.querySelectorAll(headingSelector + ",p")];
          const start = headings.find(node => {
            const text = node.textContent.trim();
            if (lesson) return lessonNumber(text) === lesson;
            return titleKey(text) === key || (number && chapterNumber(text) === number);
          });
          if (start) return { source, start };
          if (lesson && headings.some(node => lessonNumber(node.textContent.trim()))) continue;
          if (number && headings.some(node => chapterNumber(node.textContent.trim()))) continue;
          const changed = source !== previous || source.dataset.pageIndex !== oldPage;
          const current = doc.querySelector('[data-test-id="FOOTER_CONTENT"]')?.textContent.trim() === title;
          if ((!lesson && changed) || (current && performance.now() - started > 1500)) return { source };
        }
      }, signal, timeout);
    }

    // Audio track numbers give us a starting point. Search outwards from it,
    // treating a lesson with its nested exercises as one candidate.
    async candidates(number, savedIndex, signal) {
      const first = await waitFor(() => this.frame.contentDocument?.querySelector(chapterSelector), signal);
      const doc = first.ownerDocument;
      let indices, guess;
      if (!this.titles && !doc.querySelector('[data-test-id="FOOTER_CONTENT"]')) {
        indices = [...doc.querySelectorAll(chapterSelector)].map(node => Number(node.dataset.pageIndex));
        guess = number - 1;
      } else {
        if (!this.titles) {
          const items = await this.contents(doc, signal);
          this.titles = items.map(item => item.textContent.trim());
          this.current = Math.max(0, items.findIndex(item => item.ariaCurrent === "true"));
          this.indices = [];
          for (let i = 0; i < this.titles.length; i = sectionEnd(this.titles, i)) this.indices.push(i);
          this.lessons = this.indices.filter(i => lessonNumber(this.titles[i]));
        }
        indices = [...this.indices];
        guess = await this.indexForTrack(number);
        if (!this.titles[guess]) guess = this.current;
      }
      signal.throwIfAborted();
      const pivot = indices.includes(savedIndex) ? savedIndex : guess;
      const center = Math.max(0, indices.findLastIndex(i => i <= pivot));
      const order = [indices[center]];
      for (let distance = 1; order.length < indices.length; distance++) {
        if (center + distance < indices.length) order.push(indices[center + distance]);
        if (center >= distance) order.push(indices[center - distance]);
      }
      return order;
    }

    async chapter(index, signal, timeout) {
      if (this.cache.has(index)) return this.cache.get(index);
      const doc = this.frame.contentDocument;
      const chapter = new Chapter(this.titles || [], index);
      if (this.titles) {
        const items = await this.contents(doc, signal);
        const { source, start } = await this.navigate(doc, items, index, signal, timeout);
        chapter.add(source, start);
        if (chapter.lesson && !chapter.done) await this.continueLesson(doc, chapter, source, signal);
      } else {
        const source = [...doc.querySelectorAll(chapterSelector)].find(node => Number(node.dataset.pageIndex) === index);
        if (source) chapter.add(source);
      }
      signal.throwIfAborted();
      if (!chapter.words.length) throw new Error("empty chapter");
      chapter.matcher = new YbrWords.Matcher(chapter.words);
      this.cache.set(index, chapter);
      return chapter;
    }

    async continueLesson(doc, chapter, source, signal) {
      // Only a new page index adds text. Several turns may move the viewport
      // within the same DOM, and some sections have no entry in the TOC.
      let page = Number(source.dataset.pageIndex);
      let stalled = 0;
      const deadline = performance.now() + 16000;
      while (!chapter.done && performance.now() < deadline) {
        const next = chapter.next;
        signal.throwIfAborted();
        const forward = doc.querySelector('button[aria-label="Следующая страница"]');
        // The last exercise may continue until the next lesson's heading.
        if (next >= chapter.end && (!forward || chapter.end === this.titles.length)) break;
        if (forward) {
          if (forward.disabled) break;
          const left = source.getBoundingClientRect().left;
          forward.click();
          await new Promise(resolve => setTimeout(resolve, 180));
          source = await waitFor(() => doc.querySelector(chapterSelector), signal, 5000);
          if (Number(source.dataset.pageIndex) <= page) {
            // At the end of a preview the control can remain enabled.
            stalled = source.getBoundingClientRect().left === left ? stalled + 1 : 0;
            if (stalled >= 4) break;
            continue;
          }
        } else {
          const items = await this.contents(doc, signal);
          ({ source } = await this.navigate(doc, items, next, signal));
          if (Number(source.dataset.pageIndex) <= page) break;
        }
        stalled = 0;
        page = Number(source.dataset.pageIndex);
        chapter.add(source);
      }
    }

    close() {
      this.frame.remove();
    }
  }

  return { Chapter, Reader };
})();
