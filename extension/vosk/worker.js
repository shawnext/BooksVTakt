importScripts("runtime.js");

async function start() {
  const vosk = await LoadVosk({ print() {} });
  vosk.SetLogLevel(-2);
  await vosk.downloadAndExtract("vosk-model-small-ru-0.22.tar.gz", "/model");
  const model = new vosk.Model("/model");
  let recognizer, generation, rate, address, capacity = 0;
  self.onmessage = ({ data: { id, sampleRate, samples } }) => {
    if (generation !== id || rate !== sampleRate) {
      recognizer?.delete();
      // The spoken passage may be outside the predicted chapter. A grammar
      // built from that chapter would suppress precisely the words we need.
      recognizer = new vosk.Recognizer(model, sampleRate);
      generation = id;
      rate = sampleRate;
    }
    if (capacity < samples.byteLength) {
      if (address) vosk._free(address);
      capacity = samples.byteLength;
      address = vosk._malloc(capacity);
      if (!address) throw new Error("Vosk audio buffer unavailable");
    }
    const offset = address / Float32Array.BYTES_PER_ELEMENT;
    for (let i = 0; i < samples.length; i++) vosk.HEAPF32[offset + i] = samples[i] * 32768;

    const final = recognizer.AcceptWaveform(address, samples.length);
    const result = JSON.parse(final ? recognizer.Result() : recognizer.PartialResult());
    self.postMessage({ id, final, text: result.text ?? result.partial });
  };
  self.postMessage({ ready: true });
}

start().catch(() => self.postMessage({ error: true }));
