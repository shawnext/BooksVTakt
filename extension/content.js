(() => {
  const test = name => `[data-test-id="${name}"]`;
  const readerIntent = "ybr-open-after-listen";
  const bookmarkKey = "ybr-last-word";
  const reopenKey = "ybr-reopen";
  let latestPlaylist = null;
  let player = null;
  let readerButton = null;
  let panel = null;
  let session = null;
  let timer = null;

  // Storage can be disabled. Following live speech works without a bookmark.
  function readTab(key) {
    try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; }
  }

  function saveTab(key, value) {
    try {
      if (value == null) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify(value));
    } catch { /* No persistent storage is required. */ }
  }

  let reopen = performance.getEntriesByType("navigation")[0]?.type === "reload" && readTab(reopenKey);
  saveTab(reopenKey, null);
  window.addEventListener("pagehide", () => saveTab(reopenKey, session?.id));

  // The mini-player can keep playing one book while the user browses another.
  const resources = new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
      const url = new URL(entry.name, location.href);
      if (url.origin !== location.origin) continue;
      const id = url.pathname.match(/^\/node-api\/p\/api\/v5\/audiobooks\/([\w-]+)\/playlists\.json$/)?.[1];
      if (id && (!latestPlaylist || entry.startTime >= latestPlaylist.time)) {
        latestPlaylist = { id, time: entry.startTime };
      }
    }
  });
  resources.observe({ type: "resource", buffered: true });

  function idOfBook() {
    const listen = location.pathname.match(/^\/listen\/([\w-]+)\/?$/)?.[1];
    if (listen) return listen;
    const card = location.pathname.match(/^\/audiobooks\/([^/]+)/)?.[1];
    const title = player?.querySelector(test("AUDIO_PLAYER_TITLE"))?.textContent.trim();
    const cardTitle = document.querySelector(test("CONTENT_TITLE_MAIN"))?.textContent.trim();
    if (card && title && cardTitle === title) return card.split("-").pop();
    return latestPlaylist?.id || (!title && card ? card.split("-").pop() : null);
  }

  function playerMedia(root) {
    const host = root.querySelector(".react-player") || document.querySelector(".react-player");
    return (host?.matches("audio,video") ? host :
      host?.querySelector("audio,video") || host?.shadowRoot?.querySelector("audio,video")) ||
      root.querySelector("audio,video") || (document.querySelectorAll("audio").length === 1 ?
        document.querySelector("audio") : null);
  }

  function clock(root, media) {
    const active = root.querySelector(`${test("AUDIO_PLAYER_TRACK")}[class*="__active"], ${test("AUDIO_PLAYER_TRACK")}[aria-current="true"]`);
    // A fullscreen track has adjacent spans, e.g. “Глава 2” and “28:33”.
    // Reading the whole button's textContent would yield “Глава 228:33”.
    const chapterNode = active?.querySelector(`[class*="__name"], ${test("AUDIO_PLAYER_TRACK_INFO_TEXT")}`) ||
      root.querySelector(test("AUDIO_PLAYER_CHAPTER")) ||
      root.querySelector('[class*="FullscreenPlayer-module"][class*="__chaptersTrigger"]');
    let chapter = Number(chapterNode?.textContent.trim().match(/^(?:глава|chapter)\s*(\d+)(?=[\s.:,–—-]|$)/iu)?.[1]);
    if (!chapter && active) {
      const tracks = active.parentElement.querySelectorAll(`:scope > ${test("AUDIO_PLAYER_TRACK")}`);
      chapter = [...tracks].indexOf(active) + 1;
    }
    // The active row briefly disappears while the player switches tracks.
    if (!chapter) chapter = session?.chapter || 1;

    const thumb = root.querySelector('[aria-label="Позиция воспроизведения"], [class*="__sliderThumb"][aria-valuenow], [class*="__sliderThumb"] input[type="range"]');
    let value = thumb?.getAttribute("aria-valuenow") ?? (thumb?.matches("input") ? thumb.value : null);
    if (value == null) {
      const elapsed = root.querySelector(test("AUDIO_PLAYER_PROGRESS"))?.textContent.trim();
      if (elapsed && /^\d+(?::\d{2}){1,2}$/.test(elapsed)) {
        value = elapsed.split(":").reduce((seconds, field) => seconds * 60 + Number(field), 0);
      }
    }
    value ??= media?.currentTime;
    const elapsed = value != null && Number.isFinite(Number(value)) && Number(value) >= 0
      ? Math.floor(Number(value)) : null;
    const max = Number(thumb?.getAttribute("aria-valuemax") ?? thumb?.max);
    const duration = max > 0 ? max : media?.duration;
    return { chapter, elapsed, duration };
  }

  function makeButton(text, action) {
    const button = ybrElement("button", "ybr-toggle", text);
    button.type = "button";
    button.addEventListener("click", event => {
      event.stopPropagation();
      action();
    });
    return button;
  }

  const toggle = makeButton("Текст", () => panel ? close() : open());
  toggle.setAttribute("aria-label", "Текст аудиокниги");
  toggle.setAttribute("aria-pressed", "false");
  toggle.title = "Показать текст в такт аудиокниге";

  function startFromReader() {
    const listen = findListenButton();
    if (!listen) return;
    saveTab(readerIntent, Date.now());
    listen.click();
  }

  function findListenButton() {
    if (!location.pathname.startsWith("/reader/")) return null;
    const footer = document.querySelector(test("READER_FOOTER"));
    return [...(footer?.querySelectorAll('button[class*="__listen"], a[href*="/listen/"]') || [])]
      .find(button => button.getClientRects().length && !button.disabled);
  }

  function refreshControls() {
    const speeds = document.querySelectorAll(test("AUDIO_PLAYER_SPEED"));
    const anchor = [...speeds].find(button => button.getClientRects().length) ||
      [...document.querySelectorAll(test("AUDIO_PLAYER_NEXT"))].find(button => button.getClientRects().length);
    player = anchor?.closest(test("AUDIO_PLAYER")) || null;
    if (player && toggle.nextElementSibling !== anchor) anchor.before(toggle);
    if (!player) toggle.remove();

    const listen = findListenButton();
    if (listen) {
      readerButton ??= makeButton("С текстом", startFromReader);
      readerButton.title = "Слушать с подсветкой текста";
      if (readerButton.nextElementSibling !== listen) listen.before(readerButton);
    } else {
      readerButton?.remove();
    }
    if (player && !location.pathname.startsWith("/reader/")) {
      const intent = readTab(readerIntent);
      if (intent) saveTab(readerIntent, null);
      const age = Date.now() - intent;
      if ((intent && age >= 0 && age < 90000) || (reopen && idOfBook() === reopen)) {
        reopen = null;
        open();
      }
    }
  }

  function stopSession() {
    if (!session) return;
    session.life.abort();
    session.loading?.abort();
    session.search?.abort();
    session.speech?.close();
    session.reader?.close();
    session = null;
  }

  function close() {
    if (!panel) return;
    stopSession();
    clearInterval(timer);
    timer = null;
    panel.close();
    panel = null;
    toggle.setAttribute("aria-pressed", "false");
    if (toggle.isConnected) toggle.focus({ preventScroll: true });
  }

  function open() {
    if (panel) return;
    panel = new YbrPanel(close, () => { stopSession(); tick(); });
    toggle.setAttribute("aria-pressed", "true");
    timer = setInterval(tick, 300);
    tick();
  }

  async function loadBook(id) {
    stopSession();
    const s = { id, life: new AbortController() };
    session = s;
    panel.recognition("");
    panel.status("Ищем текстовую версию…");
    try {
      const bookId = await YbrBooks.edition(id, s.life.signal);
      if (session !== s) return;
      if (!bookId) {
        panel.status("У этой аудиокниги нет связанной текстовой версии.");
        return;
      }
      s.url = YbrBooks.readerUrl(bookId);
      s.reader = new YbrReader.Reader(bookId, () => YbrBooks.trackCount(id, s.life.signal));
      s.speech = new YbrSpeech(
        (text, final) => hear(s, text, final),
        (message, failed) => {
          if (!s.speech?.playing) cancelSearch(s);
          if (failed) {
            s.failed = true;
            panel.recognition("");
            panel.status(message, { retry: true, url: s.url });
          } else panel.recognition(message);
        },
        () => seek(s)
      );
      tick();
    } catch {
      if (session === s) panel.status("Не удалось загрузить данные книги.", { retry: true });
    }
  }

  function cancelSearch(s) {
    s.search?.abort();
    s.search = null;
  }

  function seek(s) {
    cancelSearch(s);
    panel.chapter?.matcher.reset();
    panel.clearHighlight();
    s.reposition = true;
  }

  function highlight(s, chapter, word) {
    cancelSearch(s);
    s.lastMatch = performance.now();
    if (chapter !== panel.chapter) {
      chapter.matcher.reset(word);
      s.reader.confirm(s.chapter, chapter);
      panel.show(chapter);
    }
    panel.highlight(word);
    if (s.last != null) saveTab(bookmarkKey, {
      id: s.id, chapter: s.chapter, elapsed: s.last, index: chapter.index, word, count: chapter.words.length
    });
  }

  function checkLoaded(s) {
    const match = panel.chapter.matcher.elsewhere(s.reader.cache.values());
    if (!match) return false;
    highlight(s, match.chapter, match.index);
    return true;
  }

  // Navigate the hidden reader one section at a time. Always compare against
  // the latest speech, even if a page took several seconds to arrive.
  async function search(s) {
    s.search = new AbortController();
    const { signal } = s.search;
    const matcher = panel.chapter.matcher;
    panel.recognition("Ищем фразу в других главах…");
    let previous;
    // Try both neighbours promptly, then expand only as speech continues.
    // A single bad transcription followed by silence must not turn every page.
    for (let checked = 0; s.pending.length && matcher.unmatched; checked++) {
      if (checked >= 2) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        if (signal.aborted) return;
        if (!matcher.unmatched || matcher.unmatched === previous) break;
      }
      previous = matcher.unmatched;
      try {
        await s.reader.chapter(s.pending[0], signal, 3500);
      } catch {
        // A preview can omit individual chapters.
      }
      if (signal.aborted) return;
      s.pending.shift();
      if (checkLoaded(s)) return;
    }
    s.search = null;
    panel.recognition("Ищем фразу…");
  }

  function hear(s, text, final) {
    const matcher = panel.chapter.matcher;
    const before = matcher.unmatched;
    const word = matcher.accept(text, final);
    if (word >= 0) return highlight(s, panel.chapter, word);
    if (!matcher.unmatched || matcher.unmatched === before) return;
    if (checkLoaded(s) || s.search || !s.pending.length) return;
    // Let Vosk correct a few poorly heard words before opening more pages.
    // A seek resets the cursor and starts a fresh search immediately.
    if (matcher.cursor < 0 || performance.now() - s.lastMatch > 5000) search(s);
  }

  function bookmark(s, elapsed) {
    const saved = readTab(bookmarkKey);
    if (saved?.id === s.id && saved.chapter === s.chapter && elapsed != null &&
        Math.abs(elapsed - saved.elapsed) <= 3) return saved;
  }

  async function changeChapter(s, elapsed) {
    cancelSearch(s);
    s.loading?.abort();
    s.loading = new AbortController();
    const { signal } = s.loading;
    s.loaded = false;
    s.speech.leaveChapter();
    panel.status("Открываем нужную главу…");
    try {
      const saved = bookmark(s, elapsed);
      const indices = await s.reader.candidates(s.chapter, saved?.index, signal);
      let chapter;
      const deadline = performance.now() + 15000;
      while (indices.length && !chapter && performance.now() < deadline) {
        try {
          chapter = await s.reader.chapter(indices.shift(), signal, 5000);
        } catch {
          if (signal.aborted || s.failed) return;
        }
      }
      if (signal.aborted || s.failed) return;
      if (!chapter) throw new Error("no readable chapter");
      s.pending = indices.filter(index => !s.reader.cache.has(index));
      chapter.matcher.reset();
      if (saved?.index === chapter.index) s.reader.confirm(s.chapter, chapter);
      panel.show(chapter);
      s.loaded = true;
      s.reposition = true;
      tick();
    } catch {
      if (signal.aborted || s.failed) return;
      panel.recognition("");
      panel.status("Не удалось открыть главу. Проверьте доступ к текстовой версии.",
        { url: s.url, retry: true });
    }
  }

  function restorePosition(s, elapsed, duration) {
    const count = panel.chapter.words.length;
    const saved = bookmark(s, elapsed);
    if (saved?.index === panel.chapter.index && saved.count === count && Number.isInteger(saved.word) &&
        saved.word >= 0 && saved.word < count) {
      panel.position(saved.word);
    } else if (Number.isFinite(duration) && duration > 0 && elapsed <= duration) {
      panel.position(Math.floor(elapsed / duration * (count - 1)));
    } else return false;
    return true;
  }

  function tick() {
    if (!panel || document.hidden) return;
    panel.layout(player);
    if (!player?.isConnected) {
      if (session) { close(); return; }
      panel.heading("", null, null);
      panel.status("Откройте аудиокнигу и нажмите «Слушать».");
      return;
    }
    const id = idOfBook();
    const media = playerMedia(player);
    const { chapter, elapsed, duration } = clock(player, media);
    const title = player.querySelector(test("AUDIO_PLAYER_TITLE"))?.textContent.trim() ||
      player.querySelector("h1")?.textContent.trim();
    panel.heading(title, chapter, elapsed);
    if (!id) {
      stopSession();
      panel.status("Откройте страницу звучащей аудиокниги.", { retry: true });
      return;
    }
    if (session?.id !== id) { loadBook(id); return; }
    const s = session;
    // The native reader can focus its own window when turning pages.
    if (document.activeElement === s.reader?.frame) {
      (panel.viewport.hidden ? panel.closeButton : panel.viewport).focus({ preventScroll: true });
    }
    if (!s.speech || s.failed) return;
    if (s.chapter !== chapter) {
      s.chapter = chapter;
      changeChapter(s, elapsed);
    } else if (elapsed != null && s.last != null && (elapsed < s.last || elapsed - s.last > 3)) {
      s.speech.stop();
      seek(s);
    }
    s.last = elapsed;
    if (!s.loaded) return;
    if (s.reposition && elapsed != null && !media?.seeking) {
      s.reposition = !panel.spoken && !restorePosition(s, elapsed, duration);
    }
    s.speech.attach(media);
    s.speech.update(!!player.querySelector(test("AUDIO_PLAYER_PAUSE")));
  }

  refreshControls();
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; refreshControls(); });
  }).observe(document.body, { childList: true, subtree: true });
  window.addEventListener("resize", () => { refreshControls(); if (panel) tick(); });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      session?.speech?.stop();
      if (session) cancelSearch(session);
    } else { refreshControls(); tick(); }
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && panel) {
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    }
  }, true);
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    const speech = session?.speech;
    if (message.type === "book-tab-audio" && speech?.requestAudio &&
        message.requestAudio === speech.requestAudio) {
      speech.useTab(message.streamId);
      return;
    }
    if (message.type !== "toggle-book-lyrics") return;
    if (speech?.requestAudio) respond({ requestAudio: speech.requestAudio });
    else if (panel) close();
    else if (!player && findListenButton()) startFromReader();
    else open();
  });
})();
