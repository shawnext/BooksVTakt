// Chromium returns planar Float32 AudioData for the player's captured track.
// Feed roughly 100 ms of speech at a time and bound the queue on slow devices.
class YbrAudio {
  constructor(stream) {
    this.stream = stream;
    this.pending = 0;
  }

  async read(send) {
    const [track] = this.stream.getAudioTracks();
    const reader = this.reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
    let samples, used = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      try {
        const { sampleRate, numberOfFrames } = value;
        if (!samples || samples.length < used + numberOfFrames) {
          samples = new Float32Array(Math.ceil(sampleRate / 10) + numberOfFrames);
          used = 0;
        }
        value.copyTo(samples.subarray(used), { planeIndex: 0, format: "f32-planar" });
        used += numberOfFrames;
        if (used >= sampleRate / 10) {
          if (this.pending < 6 && send(samples.subarray(0, used), sampleRate)) this.pending++;
          samples = null;
          used = 0;
        }
      } finally {
        value.close();
      }
    }
  }

  close() {
    this.reader?.cancel().catch(() => {});
    this.stream.getTracks().forEach(track => track.stop());
  }
}
