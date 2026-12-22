// A tab capture suppresses normal output. Play it from a separate document
// to avoid feeding the sound back into the captured tab.
const clients = new Set();
// The tab might close between the toolbar click and connecting the port.
setTimeout(() => { if (!clients.size) window.close(); }, 15000);
chrome.runtime.onConnect.addListener(port => {
  if (port.name !== "ybr-tab" || port.sender.origin !== "https://books.yandex.ru") return;
  clients.add(port);
  let audio, output, worker, generation;
  function close() {
    if (!clients.delete(port)) return;
    port.disconnect();
    audio?.close();
    output?.close();
    worker?.terminate();
    if (!clients.size) window.close();
  }
  port.onDisconnect.addListener(close);

  async function start(streamId) {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId } },
      video: false
    });
    audio = new YbrAudio(stream);
    if (!clients.has(port)) return audio.close();
    output = new AudioContext();
    output.createMediaStreamSource(stream).connect(output.destination);
    await output.resume();
    if (!clients.has(port)) return;
    worker = new Worker("vosk/worker.js");
    worker.onerror = close;
    worker.onmessage = ({ data }) => {
      if (data.id != null) audio.pending--;
      port.postMessage(data);
    };
    await audio.read((samples, sampleRate) => {
      if (generation == null) return false;
      worker.postMessage({ id: generation, sampleRate, samples }, [samples.buffer]);
      return true;
    });
    close();
  }

  port.onMessage.addListener(message => {
    if (message.streamId) start(message.streamId).catch(close);
    else generation = message.id;
  });
});
