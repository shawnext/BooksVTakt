function ybrElement(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  if (text) element.textContent = text;
  return element;
}

class YbrPanel {
  constructor(onClose, onRetry) {
    this.follow = true;
    this.root = ybrElement("section", "ybr-panel");
    this.root.id = "ybr-panel";
    this.root.setAttribute("aria-label", "Текст аудиокниги");
    const header = ybrElement("div", "ybr-header");
    const heading = ybrElement("div", "ybr-heading");
    this.title = ybrElement("div", "ybr-title");
    this.meta = ybrElement("div", "ybr-meta");
    this.state = ybrElement("div", "ybr-state");
    this.state.setAttribute("role", "status");
    heading.append(this.title, this.meta, this.state);
    this.resume = ybrElement("button", "ybr-resume", "К озвучке");
    this.resume.type = "button";
    this.resume.hidden = true;
    this.resume.onclick = () => {
      this.follow = true;
      this.resume.hidden = true;
      this.viewport.focus({ preventScroll: true });
      this.center(true);
    };
    this.closeButton = ybrElement("button", "ybr-close", "×");
    this.closeButton.type = "button";
    this.closeButton.title = "Скрыть текст (Esc)";
    this.closeButton.setAttribute("aria-label", "Скрыть текст");
    this.closeButton.onclick = onClose;
    header.append(heading, this.resume, this.closeButton);

    this.viewport = ybrElement("div", "ybr-viewport");
    this.viewport.tabIndex = 0;
    this.viewport.setAttribute("aria-label", "Текст главы");
    this.lines = ybrElement("div", "ybr-lines");
    this.marker = ybrElement("span", "ybr-marker");
    this.marker.setAttribute("aria-hidden", "true");
    this.reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
    this.viewport.append(this.lines);
    const detach = () => {
      if (!this.follow || this.viewport.hidden) return;
      this.viewport.scrollTo({ top: this.viewport.scrollTop, behavior: "instant" });
      this.follow = false;
      this.target = undefined;
      this.resume.hidden = false;
    };
    this.viewport.addEventListener("wheel", detach, { passive: true });
    this.viewport.addEventListener("touchmove", detach, { passive: true });
    this.viewport.addEventListener("pointerdown", event => {
      if (event.offsetX >= this.viewport.clientWidth) detach();
    });
    this.viewport.addEventListener("keydown", event => {
      if (["PageUp", "PageDown", "ArrowUp", "ArrowDown", "Home", "End", " "].includes(event.key)) detach();
    });

    this.notice = ybrElement("div", "ybr-notice");
    this.message = ybrElement("p", "ybr-message");
    this.message.setAttribute("role", "status");
    this.link = ybrElement("a", "ybr-link", "Открыть в читалке");
    this.link.target = "_blank";
    this.link.rel = "noopener";
    this.retry = ybrElement("button", "ybr-retry", "Повторить");
    this.retry.type = "button";
    this.retry.onclick = onRetry;
    const actions = ybrElement("div", "ybr-notice-actions");
    actions.append(this.retry, this.link);
    this.notice.append(this.message, actions);
    this.root.append(header, this.viewport, this.notice);
    document.body.append(this.root);
    this.status("Ищем текстовую версию…");
    this.closeButton.focus({ preventScroll: true });
  }

  layout(player) {
    const width = document.documentElement.clientWidth;
    const height = window.innerHeight;
    const full = player?.querySelector(":scope > main");
    const margin = width < 600 ? 6 : 16;
    let left = margin, right = width - margin, top = margin, bottom = height - margin;
    if (full) {
      top = Math.max(0, player.querySelector(":scope > header")?.getBoundingClientRect().bottom ?? 56);
      bottom = Math.min(height, player.querySelector(":scope > footer")?.getBoundingClientRect().top ?? height - 108);
      left = 0;
      right = width;
    } else {
      const rect = player?.getBoundingClientRect();
      const navigation = document.querySelector("header");
      const headerEnd = navigation?.getBoundingClientRect().bottom || 0;
      top = Math.max(margin, Math.min(90, headerEnd) + margin);
      if (rect && rect.top > top + 90) {
        left = Math.max(left, rect.left);
        right = Math.min(right, rect.right);
        bottom = Math.min(bottom, rect.top - 6);
      }
      const gutter = Math.max(0, (right - left - 1400) / 2);
      left += gutter;
      right -= gutter;
    }
    this.root.classList.toggle("ybr-full", !!full);
    const geometry = [left, top, right - left, Math.max(1, bottom - top)].map(Math.round);
    const key = geometry.join(",");
    if (key !== this.geometry) {
      this.geometry = key;
      ["left", "top", "width", "height"].forEach((name, i) => this.root.style[name] = geometry[i] + "px");
      if (this.spoken) this.positionMarker(false);
      if (this.follow) this.center(false);
    }
  }

  heading(title, chapter, seconds) {
    const label = title || "Текст аудиокниги";
    if (this.title.textContent !== label) this.title.textContent = label;
    const time = Number.isFinite(seconds)
      ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}` : "";
    const meta = [chapter && `Глава ${chapter}`, time].filter(Boolean).join("  ·  ");
    if (this.meta.textContent !== meta) this.meta.textContent = meta;
  }

  clearHighlight() {
    CSS.highlights.delete("ybr-spoken");
    this.motion?.cancel();
    this.marker.hidden = true;
    this.spoken?.row.removeAttribute("aria-current");
    this.spoken = null;
    this.preview = null;
    this.target = undefined;
  }

  recognition(message) {
    if (this.state.textContent !== message) this.state.textContent = message;
  }

  status(message, { retry = false, url = "" } = {}) {
    this.clearHighlight();
    this.viewport.hidden = true;
    this.resume.hidden = true;
    this.notice.hidden = false;
    if (this.message.textContent !== message) this.message.textContent = message;
    this.retry.hidden = !retry;
    this.link.hidden = !url;
    if (url) this.link.href = url;
  }

  show(chapter) {
    this.clearHighlight();
    this.chapter = chapter;
    const fragment = document.createDocumentFragment();
    for (const text of chapter.lines) fragment.append(ybrElement("p", "ybr-line", text));
    this.lines.replaceChildren(fragment, this.marker);
    this.notice.hidden = true;
    this.viewport.hidden = false;
    this.follow = true;
    this.resume.hidden = true;
    this.viewport.scrollTop = 0;
  }

  rangeAt(index) {
    const { line, start, end } = this.chapter.words[index];
    const node = this.lines.children[line].firstChild;
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, end);
    return range;
  }

  // An elapsed-time estimate may position the viewport before Vosk hears
  // enough words. Only a recognized phrase gets a visible highlight.
  position(index, animate = false) {
    this.preview = this.rangeAt(index);
    if (this.follow) this.center(animate);
  }

  highlight(index) {
    const range = this.rangeAt(index);
    const moving = !!this.spoken;
    const row = range.startContainer.parentElement;
    if (row !== this.spoken?.row) {
      this.spoken?.row.removeAttribute("aria-current");
      row.setAttribute("aria-current", "true");
    }
    this.spoken = { range, row };
    CSS.highlights.set("ybr-spoken", new Highlight(range));
    this.recognition("");
    this.positionMarker(moving);
    if (this.follow) this.center(moving);
  }

  positionMarker(animate) {
    const rects = this.spoken.range.getClientRects();
    const marker = this.marker;
    const previous = animate && !marker.hidden && !this.reducedMotion.matches
      ? marker.getBoundingClientRect() : null;
    this.motion?.cancel();
    // Wrapped words need the browser's native multi-rectangle highlight.
    marker.hidden = rects.length !== 1;
    this.lines.classList.toggle("ybr-wrapped", marker.hidden);
    if (marker.hidden) return;

    // Keep coordinates in the scrolling text. The marker travels with the
    // line, including during a smooth scroll or manual reading.
    const bounds = this.lines.getBoundingClientRect();
    const box = (rect, pad) => ({
      transform: `translate(${rect.left - bounds.left - pad}px, ${rect.top - bounds.top}px)`,
      width: `${rect.width + 2 * pad}px`,
      height: `${rect.height}px`
    });
    const target = box(rects[0], 2);
    Object.assign(marker.style, target);
    if (!previous) return;
    const from = box(previous, 0);
    const sameLine = Math.abs(previous.top - rects[0].top) < rects[0].height / 2;
    // Fade at line breaks so the marker never sweeps across unrelated words.
    const frames = sameLine ? [from, target] : [
      { ...from, opacity: 1 }, { ...from, opacity: 0, offset: 0.45 },
      { ...target, opacity: 0, offset: 0.45 }, { ...target, opacity: 1 }
    ];
    this.motion = marker.animate(frames, {
      duration: sameLine ? 150 : 170, easing: sameLine ? "cubic-bezier(.25,.7,.25,1)" : "linear"
    });
  }

  center(animate) {
    const range = this.spoken?.range || this.preview;
    if (!range || this.viewport.hidden) return;
    const rect = range.getBoundingClientRect();
    const view = this.viewport.getBoundingClientRect();
    const target = this.viewport.scrollTop + rect.top - view.top - (view.height - rect.height) * 0.45;
    // Don't restart an in-flight smooth scroll for every word on the same line.
    if (animate && Math.abs(target - this.target) < 2) return;
    this.target = target;
    const smooth = animate && !this.reducedMotion.matches;
    this.viewport.scrollTo({ top: target, behavior: smooth ? "smooth" : "instant" });
  }

  close() {
    this.clearHighlight();
    this.root.remove();
  }
}
