(() => {
  const test = name => `[data-test-id="${name}"]`;
  const readerIntent = "ybr-open-after-listen";
  let latestPlaylist = null;
  let player = null;
  let readerButton = null;
  let panel = null;
  let session = null;
  let timer = null;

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

  function clock(root) {
    const active = root.querySelector(`${test("AUDIO_PLAYER_TRACK")}[class*="__active"], ${test("AUDIO_PLAYER_TRACK")}[aria-current="true"]`);
    // A fullscreen track has adjacent spans, e.g. “Глава 2” and “28:33”.
    // Reading the whole button's textContent would yield “Глава 228:33”.
    const chapterNode = root.querySelector(test("AUDIO_PLAYER_CHAPTER")) ||
      active?.querySelector(`[class*="__name"], ${test("AUDIO_PLAYER_TRACK_INFO_TEXT")}`) ||
      root.querySelector('[class*="FullscreenPlayer-module"][class*="__chaptersTrigger"]');
    let chapter = Number(chapterNode?.textContent.trim().match(/^(?:глава|chapter)\s*(\d+)$/iu)?.[1]);
    if (!chapter && active) {
      const tracks = active.parentElement.querySelectorAll(`:scope > ${test("AUDIO_PLAYER_TRACK")}`);
      chapter = [...tracks].indexOf(active) + 1;
    }
    if (!chapter) return null;

    const thumb = root.querySelector('[aria-label="Позиция воспроизведения"], [class*="__sliderThumb"][aria-valuenow], [class*="__sliderThumb"] input[type="range"]');
    let value = thumb?.getAttribute("aria-valuenow") ?? (thumb?.matches("input") ? thumb.value : null);
    if (value == null) {
      const elapsed = root.querySelector(test("AUDIO_PLAYER_PROGRESS"))?.textContent.trim();
      if (elapsed && /^\d+(?::\d{2}){1,2}$/.test(elapsed)) {
        value = elapsed.split(":").reduce((seconds, field) => seconds * 60 + Number(field), 0);
      }
    }
    if (value == null) {
      const media = document.querySelector(".react-player");
      const element = media?.matches("audio,video") ? media :
        media?.querySelector("audio,video") || media?.shadowRoot?.querySelector("audio,video");
      value = element?.currentTime;
    }
    if (value == null || !Number.isFinite(Number(value)) || Number(value) < 0) return null;
    return { chapter, elapsed: Math.floor(Number(value)), playing: !!root.querySelector(test("AUDIO_PLAYER_PAUSE")) };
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
    sessionStorage.setItem(readerIntent, String(Date.now()));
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
    if (player && !location.pathname.startsWith("/reader/") && sessionStorage.getItem(readerIntent)) {
      const age = Date.now() - Number(sessionStorage.getItem(readerIntent));
      sessionStorage.removeItem(readerIntent);
      if (age >= 0 && age < 90000 && !panel) open();
    }
  }

  function stopSession() {
    if (!session) return;
    session.life.abort();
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
    const s = { id, life: new AbortController(), samples: new Map() };
    session = s;
    panel.status("Ищем текстовую версию…");
    try {
      const [edition, offsets] = await Promise.all([
        YbrBooks.edition(id, s.life.signal),
        YbrBooks.chapterOffsets(id, s.life.signal).catch(() => [])
      ]);
      if (session !== s) return;
      if (!edition) {
        panel.status("У этой аудиокниги нет связанной текстовой версии.");
        return;
      }
      s.edition = edition;
      s.offsets = offsets;
      s.reader = new YbrReader.Reader(edition.bookId);
      tick();
    } catch {
      if (session === s) panel.status("Не удалось загрузить данные книги.", { retry: true });
    }
  }

  function remember(s, second, cfi) {
    s.samples.set(second, cfi);
    if (s.samples.size > 96) s.samples.delete(s.samples.keys().next().value);
  }

  function known(s, second) {
    if (s.samples.has(second)) return s.samples.get(second);
    let left = -Infinity, right = Infinity;
    for (const t of s.samples.keys()) {
      if (t < second && t > left) left = t;
      if (t > second && t < right) right = t;
    }
    const before = s.samples.get(left);
    if (right - left <= 10 && before && before === s.samples.get(right)) return before;
  }

  function requestPosition(s, second, ahead) {
    const controller = new AbortController();
    const slot = ahead ? "ahead" : "lookup";
    s[slot] = controller;
    const signal = AbortSignal.any([controller.signal, s.life.signal]);
    YbrBooks.position(s.edition, second, signal).then(cfi => {
      if (signal.aborted) return;
      remember(s, second, cfi);
      if (!ahead) s.cfi = cfi;
    }).catch(() => {
      if (signal.aborted || ahead) return;
      s.backoff = performance.now() + 6000;
      s.rendered = undefined;
      panel.status("Не удалось получить позицию текста.", { retry: true });
    }).finally(() => {
      if (s[slot] === controller) s[slot] = null;
      if (!signal.aborted && !ahead) tick();
    });
  }

  function render(s) {
    if (s.cfi === undefined || s.cfi === s.rendered) return;
    const url = YbrBooks.readerUrl(s.edition.bookId, s.cfi);
    const cfi = YbrReader.parseCfi(s.cfi);
    if (!cfi) {
      panel.status("Для этого места нет отметки в тексте.", { url });
    } else {
      try {
        const source = s.reader.chapter(s.cfi, cfi.index);
        if (!source) {
          panel.status("Открываем нужную главу…");
          return;
        }
        if (!panel.show(source, cfi)) panel.status("В этом месте нет доступного фрагмента текста.", { url });
      } catch {
        panel.status("Читалка не открыла этот фрагмент. Проверьте доступ к текстовой версии.",
          { retry: true, url });
      }
    }
    s.rendered = s.cfi;
  }

  function tick() {
    if (!panel || document.hidden) return;
    panel.layout(player);
    if (!player?.isConnected) {
      if (session && !player) { close(); return; }
      panel.heading("", null, null);
      panel.status("Откройте аудиокнигу и нажмите «Слушать».");
      return;
    }
    const id = idOfBook();
    const now = clock(player);
    const title = player.querySelector(test("AUDIO_PLAYER_TITLE"))?.textContent.trim() ||
      player.querySelector("h1")?.textContent.trim();
    panel.heading(title, now?.chapter, now?.elapsed);
    if (!id) {
      panel.status("Откройте страницу звучащей аудиокниги.", { retry: true });
      return;
    }
    if (session?.id !== id) { loadBook(id); return; }
    const s = session;
    if (!s.edition) return;
    if (!now) {
      s.rendered = undefined;
      panel.status("Ждём позицию главы в плеере…", { retry: true });
      return;
    }
    const offset = s.offsets[now.chapter - 1] ?? (now.chapter === 1 ? 0 : null);
    if (!Number.isFinite(offset)) {
      s.rendered = undefined;
      panel.status(`Не удалось получить время начала главы ${now.chapter}.`, { retry: true });
      return;
    }
    const second = Math.floor(offset + now.elapsed);
    if (s.last != null && (second < s.last || second - s.last > 3 || now.chapter !== s.chapter)) {
      s.lookup?.abort();
      s.ahead?.abort();
      s.lookup = s.ahead = null;
      s.aheadUntil = 0;
      s.cfi = s.rendered = undefined;
      s.backoff = 0;
      panel.status("Ищем фрагмент…");
    }
    s.last = second;
    s.chapter = now.chapter;
    if (performance.now() < s.backoff) return;
    const cached = known(s, second);
    if (cached !== undefined) s.cfi = cached;
    else if (!s.lookup) requestPosition(s, second, false);
    render(s);
    // Inside a long paragraph two equal book positions cover the seconds between
    // them. Near a boundary ask for the actual second instead of estimating it.
    if (now.playing && cached !== undefined && !s.ahead && !(s.aheadUntil > second)) {
      s.aheadUntil = second + 10;
      requestPosition(s, s.aheadUntil, true);
    }
  }

  refreshControls();
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; refreshControls(); });
  }).observe(document.body, { childList: true, subtree: true });
  window.addEventListener("resize", () => { refreshControls(); if (panel) tick(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { refreshControls(); tick(); } });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && panel) {
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    }
  }, true);
  chrome.runtime.onMessage.addListener(message => {
    if (message.type !== "toggle-book-lyrics") return;
    if (panel) close();
    else if (!player && findListenButton()) startFromReader();
    else open();
  });
})();
