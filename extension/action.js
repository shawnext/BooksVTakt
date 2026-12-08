chrome.action.onClicked.addListener(tab => {
  if (tab.id != null) {
    chrome.tabs.sendMessage(tab.id, { type: "toggle-book-lyrics" }).catch(() => {});
  }
});
