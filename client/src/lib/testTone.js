// A short pleasant beep for "Test speaker", made on the fly (no audio file needed).
let url = '';
const makeWav = () => {
  const rate = 22050;
  const seconds = 0.6;
  const n = Math.floor(rate * seconds);
  const buffer = new ArrayBuffer(44 + n * 2);
  const view = new DataView(buffer);
  const text = (offset, str) => [...str].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + n * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const freq = t < 0.3 ? 523.25 : 659.25; // two notes
    const fade = Math.min(1, t * 40, (seconds - t) * 40);
    view.setInt16(44 + i * 2, Math.sin(2 * Math.PI * freq * t) * 0.3 * fade * 32767, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
};

export async function playTestTone(sinkId = '') {
  if (!url) url = URL.createObjectURL(makeWav());
  const audio = new Audio(url);
  if (sinkId && typeof audio.setSinkId === 'function') {
    try {
      await audio.setSinkId(sinkId);
    } catch {
      /* keep the default speaker */
    }
  }
  await audio.play();
}
