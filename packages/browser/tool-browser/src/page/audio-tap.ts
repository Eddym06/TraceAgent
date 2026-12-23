/**
 * The audio tap installed into every frame before page code runs, so `audio_browser_listen` can hear what the page
 * plays. It records nothing until asked. It wraps `AudioNode.prototype.connect` and `disconnect` so that every node
 * that feeds an `AudioDestinationNode` also feeds a silent tap in the same `AudioContext` (a `ScriptProcessorNode`
 * behind a zero-gain node). Because the tap sits where the page's graph reaches the speakers, a page that mutes
 * itself with its own gain node is silent to the tap too.
 *
 * `window.__taAudio.capture(ms)` records every tap, plus `captureStream()` of every playing, unmuted `<audio>` or
 * `<video>` element that the page did not route into Web Audio, for `ms` milliseconds. An element that only the
 * viewer's sound button muted (it carries `data-ta-prev-muted="0"`) still counts as unmuted: that button silences
 * the page for the person watching, not for the agent. It resolves with one mono
 * mix as base64 little-endian float32 at the highest sample rate among the sources, and with how many audio
 * contexts were running or suspended. There is no continuous recording: each capture is one bounded call.
 *
 * The script must not contain a backtick or a dollar-brace sequence.
 * @module @eddym06/traceagent-tool-browser/src/page/audio-tap
 */

/** The tap script; idempotent, so it can also be evaluated into a page that loaded before the browser had it. */
export const AUDIO_TAP_SCRIPT = `(() => {
  if (window.__taAudio) return;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx || !window.AudioNode) return;
  const connect = AudioNode.prototype.connect;
  const disconnect = AudioNode.prototype.disconnect;
  const taps = new Map();
  const routed = new WeakSet();
  let viewerMuted = false;
  const mutedByViewer = (element) => typeof element.getAttribute === 'function' && element.getAttribute('data-ta-prev-muted') === '0';
  const isDestination = (node) => typeof AudioDestinationNode !== 'undefined' && node instanceof AudioDestinationNode;
  const tapOf = (ctx) => {
    let tap = taps.get(ctx);
    if (tap) return tap;
    const input = ctx.createGain();
    const processor = ctx.createScriptProcessor(4096, 2, 1);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    const out = ctx.createGain();
    out.gain.value = viewerMuted ? 0 : 1;
    connect.call(out, ctx.destination);
    connect.call(input, processor);
    connect.call(processor, sink);
    connect.call(sink, ctx.destination);
    tap = { ctx, input, sink, out, chunks: [], recording: false };
    processor.onaudioprocess = (event) => {
      if (!tap.recording) return;
      const buffer = event.inputBuffer;
      const mono = new Float32Array(buffer.length);
      for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        const data = buffer.getChannelData(channel);
        for (let index = 0; index < data.length; index++) mono[index] += data[index] / buffer.numberOfChannels;
      }
      tap.chunks.push(mono);
    };
    taps.set(ctx, tap);
    return tap;
  };
  // A live context's nodes reach the speakers through the tap's own output gain, which the viewer's sound button
  // closes; the recording input sits before it, so the agent still hears a page the viewer silenced. Offline
  // contexts render data rather than sound and keep their own connections.
  const speakerTap = (node, destination) => {
    if (!isDestination(destination) || !(node.context instanceof Ctx)) return undefined;
    const tap = tapOf(node.context);
    return node === tap.sink || node === tap.out ? undefined : tap;
  };
  AudioNode.prototype.connect = function (destination, output, input) {
    let tap;
    try {
      tap = speakerTap(this, destination);
    } catch (error) {}
    if (!tap) return connect.apply(this, arguments);
    connect.call(this, tap.out, output || 0);
    connect.call(this, tap.input, output || 0);
    return destination;
  };
  AudioNode.prototype.disconnect = function (destination) {
    const tap = taps.get(this.context);
    if (!tap || this === tap.sink || this === tap.out) return disconnect.apply(this, arguments);
    const args = Array.from(arguments);
    const fromSpeakers = isDestination(destination);
    if (fromSpeakers) args[0] = tap.out;
    const result = disconnect.apply(this, args);
    if (args.length === 0 || typeof destination === 'number' || fromSpeakers) {
      try {
        disconnect.call(this, tap.input);
      } catch (error) {}
    }
    return result;
  };
  const createMediaElementSource = Ctx.prototype.createMediaElementSource;
  if (createMediaElementSource) {
    Ctx.prototype.createMediaElementSource = function (element) {
      routed.add(element);
      return createMediaElementSource.apply(this, arguments);
    };
  }
  const toBase64 = (samples) => {
    const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
    let text = '';
    for (let index = 0; index < bytes.length; index += 32768) text += String.fromCharCode.apply(null, bytes.subarray(index, index + 32768));
    return btoa(text);
  };
  const joined = (tap, length) => {
    const out = new Float32Array(length);
    let at = 0;
    for (const chunk of tap.chunks) {
      if (at >= length) break;
      out.set(chunk.subarray(0, length - at), at);
      at += chunk.length;
    }
    return out;
  };
  const capture = (ms) => new Promise((resolve) => {
    const pageTaps = Array.from(taps.values());
    const running = pageTaps.filter((tap) => tap.ctx.state === 'running').length;
    const suspended = pageTaps.filter((tap) => tap.ctx.state === 'suspended').length;
    const media = Array.from(document.querySelectorAll('audio, video'))
      .filter((element) => !element.paused && (!element.muted || mutedByViewer(element)) && element.volume > 0 && !routed.has(element) && element.captureStream);
    let mediaCtx;
    const listening = pageTaps.slice();
    if (media.length > 0) {
      mediaCtx = new Ctx();
      const tap = tapOf(mediaCtx);
      for (const element of media) {
        try {
          connect.call(mediaCtx.createMediaStreamSource(element.captureStream()), tap.input);
        } catch (error) {}
      }
      mediaCtx.resume().catch(() => {});
      listening.push(tap);
    }
    for (const tap of listening) {
      tap.chunks = [];
      tap.recording = true;
    }
    setTimeout(() => {
      const rate = listening.reduce((best, tap) => Math.max(best, tap.ctx.sampleRate), 0) || 48000;
      const length = Math.round(rate * ms / 1000);
      const mix = new Float32Array(length);
      for (const tap of listening) {
        tap.recording = false;
        const own = Math.round(tap.ctx.sampleRate * ms / 1000);
        const samples = joined(tap, own);
        const step = tap.ctx.sampleRate / rate;
        for (let index = 0; index < length; index++) {
          const position = index * step;
          const left = Math.floor(position);
          const right = Math.min(own - 1, left + 1);
          const fraction = position - left;
          mix[index] += (samples[left] || 0) * (1 - fraction) + (samples[right] || 0) * fraction;
        }
        tap.chunks = [];
      }
      if (mediaCtx) {
        taps.delete(mediaCtx);
        mediaCtx.close().catch(() => {});
      }
      resolve({ sampleRate: rate, data: toBase64(mix), contexts: pageTaps.length, running, suspended, media: media.length });
    }, ms);
  });
  const setMuted = (muted) => {
    viewerMuted = muted;
    for (const tap of taps.values()) tap.out.gain.value = muted ? 0 : 1;
  };
  window.__taAudio = { capture, setMuted };
})()`
