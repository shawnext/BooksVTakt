class YbrSpeech {
  constructor(onWords, onState, onSeek) {
    this.onWords = onWords;
    this.onState = onState;
    this.onSeek = onSeek;
    this.id = 0;
    const frame = this.frame = document.createElement("iframe");
    frame.hidden = true;
    frame.inert = true;
    frame.title = "Vosk";
    const url = chrome.runtime.getURL("vosk/host.html");
    frame.src = url;
    const { port1, port2 } = new MessageChannel();
    this.port = port1;
    frame.addEventListener("load", () => {
      frame.contentWindow.postMessage("ybr-vosk", new URL(url).origin, [port2]);
    }, { once: true });
    port1.onmessage = ({ data }) => this.receive(data);
    this.loading();
    document.body.append(frame);
  }

  loading() {
    this.timeout = setTimeout(() => this.fail("Не удалось запустить Vosk."), 30000);
    this.onState("Загружаем Vosk…");
  }

  receive(data) {
    if (this.closed) return;
    if (data.error) return this.fail("Ошибка распознавания Vosk.");
    if (data.ready) {
      clearTimeout(this.timeout);
      this.ready = true;
      this.update();
    } else if (data.id === this.id && this.playing) {
      if (this.audio) this.audio.pending--;
      if (!this.media?.paused && !this.media?.seeking) this.onWords(data.text, data.final);
    }
  }

  leaveChapter() {
    this.stop();
    this.attach(null);
    this.playerPlaying = undefined;
  }

  attach(media) {
    if (this.closed || this.media === media) return;
    this.events?.abort();
    this.stop();
    this.media = media;
    if (media) {
      this.events = new AbortController();
      const options = { signal: this.events.signal };
      for (const event of ["playing", "pause", "ended", "seeked", "loadeddata"]) {
        media.addEventListener(event, () => this.update(), options);
      }
      media.addEventListener("seeking", () => {
        this.stop();
        this.onSeek();
      }, options);
    }
  }

  update(playing = this.playerPlaying) {
    this.playerPlaying = playing;
    if (!this.ready || this.closed || playing == null) return;
    const media = this.media;
    if (document.hidden || (media ? media.paused || media.ended || media.seeking : !playing)) {
      this.stop();
      this.onState("Пауза");
      return;
    }
    if (this.playing || (media && media.readyState < 2)) return;
    this.playing = true;
    this.onState("Ищем фразу…");
    const id = this.id;
    if (this.tab) {
      this.port.postMessage({ id });
      return;
    }
    this.capture(id).catch(() => {
      if (id !== this.id) return;
      this.stop();
      this.ready = false;
      this.port.close();
      this.frame.remove();
      this.requestAudio = crypto.randomUUID();
      this.onState("Звук плеера недоступен. Нажмите значок расширения, чтобы распознавать звук всей вкладки.");
    });
  }

  async capture(id) {
    // Capture a copy without redirecting the site's own audio output.
    const audio = this.audio = new YbrAudio(this.media.captureStream());
    await audio.read((samples, sampleRate) => {
      if (this.id !== id) return false;
      this.port.postMessage({ id, sampleRate, samples }, [samples.buffer]);
      return true;
    });
    if (this.id === id) this.stop();
  }

  useTab(streamId) {
    this.requestAudio = null;
    const error = "Не удалось получить звук вкладки. Откройте плеер и повторите попытку.";
    if (!streamId) return this.fail(error);
    this.loading();
    this.tab = true;
    this.port = chrome.runtime.connect({ name: "ybr-tab" });
    this.port.onDisconnect.addListener(() => this.fail(error));
    this.port.onMessage.addListener(data => this.receive(data));
    this.port.postMessage({ streamId });
  }

  stop() {
    if (!this.playing) return;
    this.id++;
    this.playing = false;
    this.audio?.close();
    this.audio = null;
    if (this.tab && !this.closed) this.port.postMessage({ id: null });
  }

  fail(message) {
    if (this.closed) return;
    this.close();
    this.onState(message, true);
  }

  close() {
    this.closed = true;
    this.stop();
    this.events?.abort();
    clearTimeout(this.timeout);
    if (this.tab) this.port.disconnect();
    else this.port.close();
    this.frame.remove();
  }
}
