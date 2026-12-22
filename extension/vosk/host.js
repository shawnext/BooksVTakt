// The extension frame owns the worker. Only the content script's private
// MessagePort carries audio and results, never a broadcast to the page.
window.addEventListener("message", function connect(event) {
  if (event.origin !== "https://books.yandex.ru" || event.source !== parent ||
      event.data !== "ybr-vosk" || !event.ports[0]) return;
  window.removeEventListener("message", connect);
  const port = event.ports[0];
  const worker = new Worker("worker.js");
  worker.onerror = () => port.postMessage({ error: true });
  worker.onmessage = ({ data }) => port.postMessage(data);
  port.onmessage = ({ data }) => worker.postMessage(data, data.samples ? [data.samples.buffer] : []);
  window.addEventListener("pagehide", () => worker.terminate());
});
