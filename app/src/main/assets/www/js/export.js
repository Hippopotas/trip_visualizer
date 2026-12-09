/* Video export: deterministic frame-by-frame H.264/MP4 via WebCodecs, with a
 * real-time MediaRecorder fallback for devices without WebCodecs. */
(function (global) {
  'use strict';

  async function pickAvcConfig(width, height, fps) {
    if (!global.VideoEncoder) return null;
    const codecs = ['avc1.640033', 'avc1.640028', 'avc1.4d0033', 'avc1.4d0028', 'avc1.42e033', 'avc1.42e028', 'avc1.42001f'];
    for (const hw of ['prefer-hardware', 'no-preference', 'prefer-software']) {
      for (const codec of codecs) {
        const cfg = { codec, width, height, framerate: fps, bitrate: Math.round(width * height * fps * 0.14), hardwareAcceleration: hw, avc: { format: 'avc' } };
        try { const s = await VideoEncoder.isConfigSupported(cfg); if (s.supported) return s.config; } catch (e) { /* try next */ }
      }
    }
    return null;
  }

  /**
   * Render the reel into a video.
   * opts: {trips, settings, width, height, fps, onProgress(frac, msg), isCancelled()}
   * returns {blob, mime, ext}
   */
  async function render(opts) {
    const { width, height } = opts, fps = opts.fps || 30;
    const canvas = document.createElement('canvas');
    const r = new TripReel.Renderer(canvas);
    r.setSize(width, height);
    r.build(opts.trips, opts.settings);
    await r.ready(); // terrain textures
    const cfg = await pickAvcConfig(width, height, fps);
    if (cfg && global.Mp4Muxer) return encodeWebCodecs(r, cfg, fps, opts);
    if (global.MediaRecorder && canvas.captureStream) return encodeRealtime(r, fps, opts);
    throw new Error('This device cannot encode video (no WebCodecs or MediaRecorder).');
  }

  async function encodeWebCodecs(r, cfg, fps, opts) {
    const { Muxer, ArrayBufferTarget } = global.Mp4Muxer;
    const target = new ArrayBufferTarget();
    const muxer = new Muxer({ target, video: { codec: 'avc', width: cfg.width, height: cfg.height, frameRate: fps }, fastStart: 'in-memory', firstTimestampBehavior: 'offset' });
    let encErr = null;
    const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: e => { encErr = e; } });
    enc.configure(cfg);
    const total = Math.ceil(r.duration * fps) + 1;
    for (let f = 0; f < total; f++) {
      if (opts.isCancelled && opts.isCancelled()) { try { enc.close(); } catch (e) { } throw new Error('cancelled'); }
      if (encErr) throw encErr;
      const t = f / fps;
      r.draw(t);
      const frame = new VideoFrame(r.canvas, { timestamp: Math.round(f * 1e6 / fps), duration: Math.round(1e6 / fps) });
      enc.encode(frame, { keyFrame: f % (fps * 2) === 0 });
      frame.close();
      while (enc.encodeQueueSize > 6) await new Promise(res => setTimeout(res, 4));
      if (f % 5 === 0) { opts.onProgress && opts.onProgress(f / total, `Frame ${f} of ${total}`); await new Promise(res => setTimeout(res, 0)); }
    }
    await enc.flush();
    enc.close();
    if (encErr) throw encErr;
    muxer.finalize();
    if (r.relief) r.relief.dispose();
    return { blob: new Blob([target.buffer], { type: 'video/mp4' }), mime: 'video/mp4', ext: 'mp4' };
  }

  function encodeRealtime(r, fps, opts) {
    return new Promise((resolve, reject) => {
      const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
      const mime = types.find(t => MediaRecorder.isTypeSupported(t)) || '';
      const stream = r.canvas.captureStream(fps);
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: Math.round(r.W * r.H * fps * 0.14) });
      const chunks = [];
      rec.ondataavailable = e => e.data.size && chunks.push(e.data);
      rec.onstop = () => {
        const type = (mime || 'video/webm').split(';')[0];
        resolve({ blob: new Blob(chunks, { type }), mime: type, ext: type.includes('mp4') ? 'mp4' : 'webm' });
      };
      rec.onerror = e => reject(e.error || new Error('recorder error'));
      // the canvas must be in the DOM on some browsers for captureStream to tick
      r.canvas.style.cssText = 'position:fixed;left:-9999px;top:0;width:10px;height:10px';
      document.body.appendChild(r.canvas);
      r.draw(0);
      rec.start(1000);
      const start = performance.now();
      const tick = () => {
        const t = (performance.now() - start) / 1000;
        if (opts.isCancelled && opts.isCancelled()) { rec.onstop = null; rec.stop(); r.canvas.remove(); reject(new Error('cancelled')); return; }
        r.draw(Math.min(t, r.duration));
        opts.onProgress && opts.onProgress(t / r.duration, 'Recording in real time…');
        if (t < r.duration + 0.3) requestAnimationFrame(tick); else { rec.stop(); r.canvas.remove(); }
      };
      requestAnimationFrame(tick);
    });
  }

  /* ---------- saving ---------- */
  function b64(u8) {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  /** Save to the phone's Movies folder through the native bridge, or download in a browser. */
  async function save(result, name, onProgress) {
    const fileName = `${name}.${result.ext}`;
    const N = global.TripReelNative;
    if (N && N.beginFile) {
      const id = N.beginFile(fileName, result.mime);
      if (!id) throw new Error('Could not create the video file.');
      const u8 = new Uint8Array(await result.blob.arrayBuffer());
      const CH = 3 * 256 * 1024; // multiple of 3 -> clean base64 chunks
      for (let i = 0; i < u8.length; i += CH) {
        if (!N.appendChunk(id, b64(u8.subarray(i, i + CH)))) throw new Error('Writing the video failed.');
        onProgress && onProgress(i / u8.length);
        await new Promise(r => setTimeout(r, 0));
      }
      const uri = N.finishFile(id);
      if (!uri) throw new Error('Could not finish saving the video.');
      return { where: 'Movies/Trip Reel/' + fileName, uri, share: () => N.shareFile(uri, result.mime) };
    }
    const url = URL.createObjectURL(result.blob);
    const a = document.createElement('a');
    a.href = url; a.download = fileName; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return { where: 'your downloads (' + fileName + ')', share: navigator.canShare && navigator.canShare({ files: [new File([result.blob], fileName, { type: result.mime })] })
      ? () => navigator.share({ files: [new File([result.blob], fileName, { type: result.mime })] }) : null };
  }

  global.ReelExport = { render, save };
})(window);
