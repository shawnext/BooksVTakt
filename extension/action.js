let creatingAudioPage;

async function tabAudio(tabId) {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (!contexts.length) {
    creatingAudioPage ??= chrome.offscreen.createDocument({
      url: "tab-audio.html",
      reasons: ["USER_MEDIA"],
      justification: "Распознавать звук вкладки Яндекс Книг по нажатию на значок и сохранить воспроизведение."
    }).finally(() => { creatingAudioPage = null; });
    await creatingAudioPage;
  }
  return chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
}

chrome.action.onClicked.addListener(async tab => {
  if (tab.id == null) return;
  const send = message => chrome.tabs.sendMessage(tab.id, message, { frameId: 0 }).catch(() => null);
  const reply = await send({ type: "toggle-book-lyrics" });
  // Only a toolbar click while the panel displays the tab-audio prompt may
  // start this fallback. The page cannot initiate it with a runtime message.
  if (!reply?.requestAudio) return;
  const streamId = await tabAudio(tab.id).catch(() => null);
  await send({ type: "book-tab-audio", requestAudio: reply.requestAudio, streamId });
});
