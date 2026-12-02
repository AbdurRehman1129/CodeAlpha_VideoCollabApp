import { useEffect, useState } from 'react';

// Returns a 0-100 loudness value for the stream's microphone (for the mic meter)
export default function useAudioLevel(stream) {
  const [level, setLevel] = useState(0);

  useEffect(() => {
    if (!stream || stream.getAudioTracks().length === 0) {
      setLevel(0);
      return undefined;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return undefined;

    let ctx;
    let raf;
    let last = 0;
    let closed = false;

    try {
      ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser); // not connected to speakers, so no echo
      const data = new Uint8Array(analyser.fftSize);

      const tick = (t) => {
        if (closed) return;
        if (t - last > 66) {
          last = t;
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / data.length);
          setLevel(Math.min(100, Math.round(rms * 300)));
        }
        raf = requestAnimationFrame(tick);
      };

      if (ctx.resume) ctx.resume();
      raf = requestAnimationFrame(tick);
    } catch {
      /* meter is optional, ignore errors */
    }

    return () => {
      closed = true;
      if (raf) cancelAnimationFrame(raf);
      if (ctx) ctx.close().catch(() => {});
    };
  }, [stream]);

  return level;
}
