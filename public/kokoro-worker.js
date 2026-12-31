// Kokoro-82M TTS in a Web Worker, so synthesis never freezes the chat page.
// Library pinned from jsDelivr; the q8 model (~93 MB) downloads once from
// Hugging Face on first Speak and is kept in the browser cache after that.
// Nothing is sent to a server: text and audio stay on this device.
import { KokoroTTS, TextSplitterStream } from 'https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js';

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
let ttsPromise = null;
let deviceUsed = null;
let forceWasm = false;
const cancelled = new Set();

function load(id) {
  if (ttsPromise) return ttsPromise;
  const progress_callback = (p) => {
    if (p && p.status === 'progress' && p.total) {
      postMessage({ type: 'progress', id, pct: Math.round((p.loaded / p.total) * 100) });
    }
  };
  ttsPromise = (async () => {
    if (!forceWasm && typeof navigator !== 'undefined' && navigator.gpu) {
      try {
        const tts = await KokoroTTS.from_pretrained(MODEL, {
          dtype: 'q8',
          device: 'webgpu',
          progress_callback,
        });
        deviceUsed = 'webgpu';
        return tts;
      } catch (e) {
        // fall through to wasm
      }
    }
    const tts = await KokoroTTS.from_pretrained(MODEL, {
      dtype: 'q8',
      device: 'wasm',
      progress_callback,
    });
    deviceUsed = 'wasm';
    return tts;
  })();
  ttsPromise.catch(() => { ttsPromise = null; });
  return ttsPromise;
}

async function speak(id, text, voice, allowRetry) {
  const tts = await load(id);
  postMessage({ type: 'ready', id, device: deviceUsed });
  const splitter = new TextSplitterStream();
  splitter.push(text);
  splitter.close();
  let sent = 0;
  try {
    for await (const { audio } of tts.stream(splitter, { voice: voice || 'af_heart' })) {
      if (cancelled.has(id)) return;
      const samples = new Float32Array(audio.audio);
      postMessage(
        { type: 'chunk', id, samples, rate: audio.sampling_rate },
        [samples.buffer],
      );
      sent++;
    }
  } catch (err) {
    // WebGPU loaded but failed to generate: reload on wasm and retry once,
    // but only if nothing was spoken yet (no repeated sentences).
    if (allowRetry && sent === 0 && deviceUsed === 'webgpu' && !cancelled.has(id)) {
      forceWasm = true;
      ttsPromise = null;
      deviceUsed = null;
      return speak(id, text, voice, false);
    }
    throw err;
  }
}

onmessage = async (e) => {
  const { type, id, text, voice } = e.data || {};
  if (type === 'stop') {
    cancelled.add(id);
    return;
  }
  if (type !== 'speak') return;
  try {
    await speak(id, text, voice, true);
    postMessage({ type: 'done', id });
  } catch (err) {
    postMessage({ type: 'error', id, message: String((err && err.message) || err) });
  } finally {
    cancelled.delete(id);
  }
};
