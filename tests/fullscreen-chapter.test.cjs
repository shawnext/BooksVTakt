const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { chromium } = require("playwright-core");

test("the fullscreen clock reads chapter 2 next to its 28:33 duration", async t => {
  const context = await chromium.launchPersistentContext("", {
    executablePath: process.env.CHROME_PATH || chromium.executablePath(),
    headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--enable-unsafe-extension-debugging"]
  });
  t.after(() => context.close());
  const devtools = await context.browser().newBrowserCDPSession();
  await devtools.send("Extensions.loadUnpacked", { path: path.resolve(__dirname, "../extension") });

  // The actual player puts these spans directly next to each other in the DOM.
  const track = (chapter, duration, active = "") =>
    `<button data-test-id="AUDIO_PLAYER_TRACK" class="${active}"><span class="FullscreenChapterList-module__name">Глава ${chapter}</span><span>${duration}</span></button>`;
  const page = await context.newPage();
  const positionRequest = "TextbookCfiByAudiobookPosition";
  await page.route("https://books.yandex.ru/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/listen/TestAudio") {
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: `
        <div data-test-id="AUDIO_PLAYER"><header></header><main>
          <div>${track(1, "17:48")}${track(2, "28:33", "FullscreenChapterList-module__active")}</div>
        </main><footer><input type="range" min="0" max="1712" value="180" aria-label="Позиция воспроизведения">
        <button data-test-id="AUDIO_PLAYER_SPEED">1x</button></footer></div>` });
    }
    if (url.pathname.endsWith("/playlists.json")) {
      return route.fulfill({ json: { tracks: [{ duration: { offset: 0 } }, { duration: { offset: 1068 } }] } });
    }
    if (url.pathname.endsWith("/p-graphql/")) {
      return route.fulfill({ json: { data: { audioBook: {
        document: { uuid: "audio" }, linkedTextbooks: [{ book: { initUuid: "TestBook" }, document: { uuid: "text" } }]
      } } } });
    }
    if (url.pathname.endsWith("/bff-graphql-api/")) {
      return route.fulfill({ json: { data: { textbookCfiByAudiobookPosition: null } } });
    }
    return route.abort();
  });
  await page.goto("https://books.yandex.ru/listen/TestAudio");
  const [request] = await Promise.all([
    page.waitForRequest(r => r.method() === "POST" && r.postDataJSON()?.operationName === positionRequest,
      { timeout: 5000 }),
    page.getByRole("button", { name: "Текст аудиокниги" }).click()
  ]);
  assert.equal(request.postDataJSON().variables.seconds, 1068 + 180);
  assert.match(await page.locator(".ybr-meta").textContent(), /^Глава 2\s+·\s+3:00$/);
});
