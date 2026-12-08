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
    heading.append(this.title, this.meta);
    this.resume = ybrElement("button", "ybr-resume", "К озвучке");
    this.resume.type = "button";
    this.resume.hidden = true;
    this.resume.onclick = () => {
      this.follow = true;
      this.resume.hidden = true;
      this.viewport.focus({ preventScroll: true });
      this.center(false);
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
    this.viewport.append(this.lines);
    const detach = () => {
      if (!this.spoken) return;
      this.follow = false;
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
    this.spoken?.row.removeAttribute("aria-current");
    this.spoken = null;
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

  show(source, cfi) {
    const newChapter = this.chapter?.source !== source;
    if (newChapter) this.chapter = new YbrReader.Chapter(source, this.lines);
    this.clearHighlight();
    this.spoken = this.chapter.highlight(cfi);
    if (!this.spoken) return false;
    this.notice.hidden = true;
    this.viewport.hidden = false;
    this.resume.hidden = this.follow;
    this.spoken.row.setAttribute("aria-current", "true");
    CSS.highlights.set("ybr-spoken", new Highlight(this.spoken.range));
    if (this.follow) this.center(!newChapter);
    return true;
  }

  center(animate) {
    if (!this.spoken || this.viewport.hidden) return;
    const rect = this.spoken.range.getBoundingClientRect();
    const view = this.viewport.getBoundingClientRect();
    const inset = Math.max(view.height * 0.13, (view.height - rect.height) * 0.45);
    const delta = rect.top - view.top - inset;
    const smooth = animate && Math.abs(delta) < view.height && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.viewport.scrollTo({ top: this.viewport.scrollTop + delta, behavior: smooth ? "smooth" : "instant" });
  }

  close() {
    this.clearHighlight();
    this.root.remove();
  }
}
