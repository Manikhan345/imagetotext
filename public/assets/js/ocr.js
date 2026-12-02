/* Image to Text: browser OCR tool.
   Engine: Tesseract.js 5 (loaded on first use). Language files are served from this site (/lang).
   Steps for each image: open file (HEIC converted) -> resize -> optional clean-up
   (grayscale, dark background flip, shadow removal, contrast stretch, auto straighten) -> OCR. */
(() => {
  const tool = document.getElementById('ocr-tool');
  if (!tool) return;
  const $ = (s) => tool.querySelector(s);

  const TESS_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  const HEIC_URL = 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js';
  const LANG_PATH = new URL(tool.dataset.langPath || 'lang/', location.href).href;
  const LANG_MODE = tool.dataset.langMode || 'gz'; // 'js' is used only by the site preview
  const MAX_FILES = 20;

  const LANGS = [
    ['eng', 'English'], ['spa', 'Spanish'], ['fra', 'French'], ['deu', 'German'],
    ['ita', 'Italian'], ['por', 'Portuguese'], ['nld', 'Dutch'], ['pol', 'Polish'],
    ['tur', 'Turkish'], ['ind', 'Indonesian'], ['vie', 'Vietnamese'], ['rus', 'Russian'],
    ['ara', 'Arabic'], ['hin', 'Hindi'], ['heb', 'Hebrew'], ['tha', 'Thai'],
    ['chi_sim', 'Chinese (Simplified)'], ['chi_tra', 'Chinese (Traditional)'],
    ['jpn', 'Japanese'], ['kor', 'Korean']
  ];

  const fileInput = $('#ocr-file');
  const drop = $('#ocr-drop');
  const langSel = $('#ocr-lang');
  const engWrap = $('#ocr-eng-wrap');
  const engChk = $('#ocr-eng');
  const cleanChk = $('#ocr-clean');
  const list = $('#ocr-results');
  const statusBox = $('#ocr-status');
  const statusText = $('#ocr-status-text');
  const bar = $('#ocr-bar');
  const allBar = $('#ocr-all');

  /* ---------- settings ---------- */
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } }
  };
  langSel.innerHTML = LANGS.map(([c, n]) => `<option value="${c}">${n}</option>`).join('');
  langSel.value = tool.dataset.defaultLang || store.get('itt-lang') || 'eng';
  if (!langSel.value) langSel.value = 'eng';
  const syncEng = () => { engWrap.hidden = langSel.value === 'eng'; };
  syncEng();
  langSel.addEventListener('change', () => { store.set('itt-lang', langSel.value); syncEng(); });
  const langString = () => (langSel.value === 'eng' || !engChk.checked) ? langSel.value : langSel.value + '+eng';

  /* ---------- helpers ---------- */
  const loaded = {};
  function loadScript(src) {
    if (!loaded[src]) {
      loaded[src] = new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = src; s.async = true;
        s.onload = res; s.onerror = () => { delete loaded[src]; rej(new Error('script')); };
        document.head.appendChild(s);
      });
    }
    return loaded[src];
  }
  function showStatus(text, p) {
    statusBox.hidden = false;
    statusText.textContent = text;
    bar.style.width = (p == null ? 0 : Math.round(p * 100)) + '%';
  }
  function hideStatus() { statusBox.hidden = true; }
  const isHeic = (f) => /image\/hei[cf]/i.test(f.type) || /\.hei[cf]$/i.test(f.name);
  const isPdf = (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);

  async function copyText(text, btn) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) {
      const t = document.createElement('textarea');
      t.value = text; document.body.appendChild(t); t.select();
      try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
      t.remove();
    }
    const old = btn.textContent;
    btn.textContent = ok ? 'Copied' : 'Select and copy';
    setTimeout(() => { btn.textContent = old; }, 1600);
  }
  function download(text, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  const baseName = (n) => (n || 'image').replace(/\.[^.]+$/, '') || 'image';

  /* ---------- open image ---------- */
  async function openImage(file) {
    let blob = file;
    if (isHeic(file)) {
      showStatus('Converting HEIC photo…', 0.05);
      await loadScript(HEIC_URL);
      const out = await window.heic2any({ blob: file, toType: 'image/jpeg', quality: 0.92 });
      blob = Array.isArray(out) ? out[0] : out;
    }
    try {
      return await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch (e) {
      return await new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => res(img);
        img.onerror = () => rej(new Error('open'));
        img.src = URL.createObjectURL(blob);
      });
    }
  }

  /* ---------- clean-up ---------- */
  function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }
  // Downscale in halving steps so each step averages pixels (acts like a wide blur).
  function shrink(src, tw, th) {
    let cur = src, w = src.width, h = src.height;
    while (w / 2 > tw && h / 2 > th) {
      w = Math.max(tw, Math.round(w / 2)); h = Math.max(th, Math.round(h / 2));
      const c = makeCanvas(w, h);
      const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
      x.drawImage(cur, 0, 0, w, h); cur = c;
    }
    const c = makeCanvas(tw, th);
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
    x.drawImage(cur, 0, 0, tw, th);
    return c;
  }

  function prepare(src, quarter, clean) {
    const w0 = src.width, h0 = src.height;
    let s = 1;
    const long = Math.max(w0, h0);
    if (long > 4000) s = 4000 / long;
    else if (w0 < 1200) s = Math.min(3, 1200 / w0);
    const rw = Math.max(1, Math.round(w0 * s)), rh = Math.max(1, Math.round(h0 * s));
    const swap = quarter % 2 === 1;
    const c = makeCanvas(swap ? rh : rw, swap ? rw : rh);
    const x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.imageSmoothingQuality = 'high';
    x.translate(c.width / 2, c.height / 2);
    x.rotate(quarter * Math.PI / 2);
    x.drawImage(src, -rw / 2, -rh / 2, rw, rh);
    x.setTransform(1, 0, 0, 1, 0, 0);
    if (!clean) return { canvas: c, angle: 0 };

    const W = c.width, H = c.height, N = W * H;
    const img = x.getImageData(0, 0, W, H), d = img.data;
    const g = new Uint8ClampedArray(N);
    const hist = new Uint32Array(256);
    for (let i = 0, j = 0; j < N; i += 4, j++) {
      const v = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0;
      g[j] = v; hist[v]++;
    }
    let acc = 0, med = 255;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= N / 2) { med = v; break; } }
    const invert = med < 128; // light text on a dark background
    for (let i = 0, j = 0; j < N; i += 4, j++) {
      const v = invert ? 255 - g[j] : g[j];
      g[j] = v; d[i] = d[i + 1] = d[i + 2] = v;
    }
    x.putImageData(img, 0, 0);

    // Background map: the page brightness without the letters.
    const k = Math.max(8, Math.round(Math.max(W, H) / 40));
    const small = shrink(c, Math.max(1, Math.round(W / k)), Math.max(1, Math.round(H / k)));
    const bgC = makeCanvas(W, H);
    const bx = bgC.getContext('2d', { willReadFrequently: true });
    bx.imageSmoothingQuality = 'high';
    bx.drawImage(small, 0, 0, W, H);
    const bg = bx.getImageData(0, 0, W, H).data;

    const n = new Float32Array(N);
    const h2 = new Uint32Array(256);
    for (let i = 0, j = 0; j < N; i += 4, j++) {
      const v = Math.min(255, g[j] / (bg[i] + 1) * 255);
      n[j] = v; h2[v | 0]++;
    }
    let lo = 0, hi = 255, a2 = 0;
    for (let v = 0; v < 256; v++) { a2 += h2[v]; if (a2 >= N * 0.01) { lo = v; break; } }
    a2 = 0;
    for (let v = 255; v >= 0; v--) { a2 += h2[v]; if (a2 >= N * 0.01) { hi = v; break; } }
    const span = Math.max(1, hi - lo);
    for (let i = 0, j = 0; j < N; i += 4, j++) {
      const v = Math.max(0, Math.min(255, (n[j] - lo) / span * 255));
      n[j] = v; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
    }
    x.putImageData(img, 0, 0);

    // Auto straighten: find the tilt (up to 15 degrees) that lines the text rows up best.
    const f = Math.min(1, 400 / W);
    const step = Math.max(1, Math.round(1 / f));
    const pts = [];
    for (let y = 0; y < H; y += step) {
      for (let xx = 0; xx < W; xx += step) {
        if (n[y * W + xx] < 128) pts.push(xx * f, y * f);
      }
    }
    let best = 0;
    if (pts.length > 40) {
      let bestScore = -1;
      const sh = Math.ceil(Math.hypot(W, H) * f) + 2;
      for (let a = -15; a <= 15.001; a += 0.5) {
        const t = a * Math.PI / 180, sn = Math.sin(t), cs = Math.cos(t);
        const bins = new Float32Array(sh * 2);
        for (let p = 0; p < pts.length; p += 2) {
          const yr = pts[p] * sn + pts[p + 1] * cs + sh;
          bins[yr | 0]++;
        }
        let sc = 0;
        for (let b = 0; b < bins.length; b++) sc += bins[b] * bins[b];
        if (sc > bestScore) { bestScore = sc; best = a; }
      }
    }
    if (Math.abs(best) < 0.5) return { canvas: c, angle: 0 };
    const t = best * Math.PI / 180;
    const R = makeCanvas(
      Math.ceil(Math.abs(W * Math.cos(t)) + Math.abs(H * Math.sin(t))),
      Math.ceil(Math.abs(W * Math.sin(t)) + Math.abs(H * Math.cos(t)))
    );
    const rx = R.getContext('2d');
    rx.fillStyle = '#fff'; rx.fillRect(0, 0, R.width, R.height);
    rx.imageSmoothingQuality = 'high';
    rx.translate(R.width / 2, R.height / 2);
    rx.rotate(t);
    rx.drawImage(c, -W / 2, -H / 2);
    return { canvas: R, angle: best };
  }

  /* ---------- engine ---------- */
  let worker = null, workerLang = '', progressFn = null;
  const STEP = {
    'loading tesseract core': 'Loading the reading engine…',
    'initializing tesseract': 'Starting the reading engine…',
    'loading language traineddata': 'Loading the language file…',
    'initializing api': 'Getting ready…',
    'recognizing text': 'Reading the text…'
  };
  function logger(m) { if (progressFn) progressFn(m); }

  // Get one language file from this site and unzip it in the browser.
  async function langData(code) {
    let bytes;
    if (LANG_MODE === 'js') {
      await loadScript(LANG_PATH + code + '.traineddata.js');
      const b64 = (window.__ITT_LANG || {})[code];
      if (!b64) throw new Error('lang');
      const bin = atob(b64);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else {
      const r = await fetch(LANG_PATH + code + '.traineddata.gz');
      if (!r.ok) throw new Error('lang');
      bytes = new Uint8Array(await r.arrayBuffer());
    }
    if (bytes[0] === 0x1f && bytes[1] === 0x8b && 'DecompressionStream' in window) {
      const st = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      bytes = new Uint8Array(await new Response(st).arrayBuffer());
    }
    return { code, data: bytes };
  }

  async function getWorker(lang) {
    if (worker && workerLang === lang) return worker;
    if (worker) { try { await worker.terminate(); } catch (e) { /* ignore */ } worker = null; }
    showStatus('Loading the reading engine…', 0.02);
    await loadScript(TESS_URL);
    const codes = lang.split('+');
    try {
      showStatus('Loading the language file…', 0.1);
      const langs = await Promise.all(codes.map(langData));
      worker = await window.Tesseract.createWorker(langs, 1, { logger, cacheMethod: 'none', gzip: false });
    } catch (e) {
      if (LANG_MODE === 'js') throw e;
      // Backup path: let the engine download the language file itself.
      worker = await window.Tesseract.createWorker(codes, 1, { langPath: LANG_PATH, gzip: true, logger, cacheMethod: 'none' });
    }
    workerLang = lang;
    return worker;
  }

  async function readCanvas(w, canvas) {
    let r = (await w.recognize(canvas)).data;
    if (r.text.trim().length < 2 || r.confidence < 45) {
      // Second try: treat the image as one block of text.
      await w.setParameters({ tessedit_pageseg_mode: '6' });
      const r2 = (await w.recognize(canvas)).data;
      await w.setParameters({ tessedit_pageseg_mode: '3' });
      if (r2.text.trim() && (r2.confidence > r.confidence || !r.text.trim())) r = r2;
    }
    return { text: r.text.replace(/\n{3,}/g, '\n\n').trim(), confidence: Math.round(r.confidence) };
  }

  /* ---------- results ---------- */
  const jobs = [];
  let running = false;

  function card(job) {
    const el = document.createElement('article');
    el.className = 'res';
    el.innerHTML = `
      <div class="res-top">
        <img class="res-thumb" alt="">
        <div class="res-meta"><p class="res-name"></p><p class="res-note">Waiting…</p></div>
      </div>
      <label class="sr" for="t-${job.id}">Text from image</label>
      <textarea id="t-${job.id}" class="res-text" rows="8" spellcheck="false" placeholder="The text will show here."></textarea>
      <div class="res-btns">
        <button type="button" class="btn btn-ink" data-act="copy" disabled>Copy text</button>
        <button type="button" class="btn" data-act="dl" disabled>Download .txt</button>
        <button type="button" class="btn" data-act="rot" disabled>Rotate and read again</button>
        <button type="button" class="btn btn-quiet" data-act="del">Remove</button>
      </div>`;
    el.querySelector('.res-name').textContent = job.file.name || 'Pasted image';
    const thumb = el.querySelector('.res-thumb');
    if (!isHeic(job.file) && !isPdf(job.file)) thumb.src = job.url = URL.createObjectURL(job.file);
    else thumb.hidden = true;
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const ta = el.querySelector('textarea');
      if (b.dataset.act === 'copy') copyText(ta.value, b);
      if (b.dataset.act === 'dl') download(ta.value, baseName(job.file.name) + '.txt');
      if (b.dataset.act === 'rot') { job.quarter = (job.quarter + 1) % 4; job.done = false; queue(job); }
      if (b.dataset.act === 'del') {
        const i = jobs.indexOf(job); if (i > -1) jobs.splice(i, 1);
        if (job.url) URL.revokeObjectURL(job.url);
        el.remove(); syncAll();
      }
    });
    job.el = el;
    list.prepend(el);
  }

  function setNote(job, text, kind) {
    const p = job.el.querySelector('.res-note');
    p.textContent = text;
    p.dataset.kind = kind || '';
  }
  function setBtns(job, on) {
    job.el.querySelectorAll('[data-act=copy],[data-act=dl],[data-act=rot]').forEach((b) => { b.disabled = !on; });
  }
  function syncAll() {
    const done = jobs.filter((j) => j.done && j.el.querySelector('textarea').value);
    allBar.hidden = jobs.length < 2;
    allBar.querySelectorAll('button').forEach((b) => { b.disabled = !done.length && b.dataset.all !== 'clear'; });
  }
  const allText = () => jobs.filter((j) => j.done).slice().reverse()
    .map((j) => `--- ${j.file.name || 'Pasted image'} ---\n${j.el.querySelector('textarea').value}`).join('\n\n');
  allBar.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.all === 'copy') copyText(allText(), b);
    if (b.dataset.all === 'dl') download(allText(), 'image-to-text.txt');
    if (b.dataset.all === 'clear') {
      jobs.forEach((j) => { if (j.url) URL.revokeObjectURL(j.url); });
      jobs.length = 0; list.innerHTML = ''; syncAll();
    }
  });

  let nextId = 1;
  function addFiles(files) {
    const arr = Array.from(files || []);
    if (!arr.length) return;
    const room = MAX_FILES - jobs.filter((j) => !j.done).length;
    arr.slice(0, Math.max(0, room)).forEach((file) => {
      const job = { id: nextId++, file, quarter: 0, done: false };
      jobs.push(job); card(job); queue(job);
    });
    if (arr.length > room) showStatus(`You can add up to ${MAX_FILES} images at a time. The rest were skipped.`, 0);
    syncAll();
  }

  const waiting = [];
  function queue(job) {
    setBtns(job, false);
    setNote(job, 'Waiting…');
    if (!waiting.includes(job)) waiting.push(job);
    run();
  }

  async function run() {
    if (running) return;
    running = true;
    while (waiting.length) {
      const job = waiting.shift();
      if (!jobs.includes(job)) continue;
      const ta = job.el.querySelector('textarea');
      try {
        if (isPdf(job.file)) throw new Error('pdf');
        if (!/^image\//.test(job.file.type) && !isHeic(job.file) && job.file.type) throw new Error('type');
        setNote(job, 'Opening image…');
        const bmp = await openImage(job.file);
        if (job.thumbFromBitmap !== false && !job.url) {
          const tc = prepare(bmp, 0, false).canvas;
          const th = job.el.querySelector('.res-thumb');
          th.src = tc.toDataURL('image/jpeg', 0.6); th.hidden = false; job.url = null;
        }
        setNote(job, 'Cleaning up the image…');
        await new Promise((r) => setTimeout(r, 20));
        const prep = prepare(bmp, job.quarter, cleanChk.checked);
        if (bmp.close) bmp.close();
        const lang = langString();
        progressFn = (m) => {
          const label = STEP[m.status];
          if (label) showStatus(label, m.progress);
          if (m.status === 'recognizing text') setNote(job, `Reading the text… ${Math.round(m.progress * 100)}%`);
        };
        const w = await getWorker(lang);
        const r = await readCanvas(w, prep.canvas);
        ta.value = r.text;
        job.done = true;
        const tilt = prep.angle ? ` Straightened by ${Math.abs(prep.angle)}°.` : '';
        if (!r.text) setNote(job, 'No text found. Try a sharper photo, rotate it, or turn off clean-up and try again.', 'warn');
        else if (r.confidence >= 80) setNote(job, `Looks clear (${r.confidence}% confidence).${tilt}`, 'ok');
        else if (r.confidence >= 60) setNote(job, `Mostly clear (${r.confidence}% confidence). Check names and numbers.${tilt}`, 'mid');
        else setNote(job, `Hard to read (${r.confidence}% confidence). Check the text carefully, or try a clearer image.${tilt}`, 'warn');
        setBtns(job, true);
        if (!r.text) job.el.querySelector('[data-act=rot]').disabled = false;
      } catch (e) {
        const msg = e.message === 'pdf' ? 'PDF files are not supported here. Please upload an image (JPG, PNG, WebP, HEIC, BMP or GIF).'
          : e.message === 'type' ? 'This file is not an image. Please upload JPG, PNG, WebP, HEIC, BMP or GIF.'
            : e.message === 'open' ? 'This image could not be opened. It may be damaged or in a format your browser cannot show.'
              : 'Something went wrong while reading. Check your internet connection for the first use, then try again.';
        setNote(job, msg, 'warn');
        job.done = true;
      }
      syncAll();
    }
    progressFn = null;
    hideStatus();
    running = false;
  }

  /* ---------- input ---------- */
  fileInput.addEventListener('change', () => { addFiles(fileInput.files); fileInput.value = ''; });
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => addFiles(e.dataTransfer.files));
  document.addEventListener('paste', (e) => {
    const items = Array.from((e.clipboardData && e.clipboardData.items) || []);
    const files = items.filter((i) => i.kind === 'file' && /^image\//.test(i.type)).map((i) => {
      const f = i.getAsFile();
      return new File([f], f.name && f.name !== 'image.png' ? f.name : 'Pasted image.png', { type: f.type });
    });
    if (files.length) { e.preventDefault(); addFiles(files); }
  });
  // Start loading the engine early when the visitor shows intent, so the first read is faster.
  const warm = () => { loadScript(TESS_URL).catch(() => {}); };
  drop.addEventListener('pointerenter', warm, { once: true });
  fileInput.addEventListener('focus', warm, { once: true });
})();
