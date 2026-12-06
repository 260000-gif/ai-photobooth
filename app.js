/*
 * AI 사진관 — 아이패드에서 사진을 찍으면 OpenAI 이미지 API로 그림처럼 바꿔 주는 웹앱
 * 서버 없이 이 파일들만으로 동작합니다. (API 키는 이 기기의 브라우저에만 저장)
 */
(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const STYLES = window.PHOTO_STYLES || [];
  const RULES = window.PROMPT_RULES || '';
  const API = 'https://api.openai.com/v1';

  /* ───────────── 설정 (이 기기에 저장) ───────────── */
  const DEFAULTS = {
    apiKey: '',
    model: 'gpt-image-2.6-flare',
    quality: 'medium',
    eventTitle: 'AI 사진관',
    orientation: 'portrait',
    dailyLimit: 150,
    idleSeconds: 90,
    autoSave: true,
    pin: '',
  };
  const SETTINGS_KEY = 'aiPhotoBooth.settings.v1';
  const USAGE_KEY = 'aiPhotoBooth.usage.v1';

  function readJSON(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch { return fallback; }
  }
  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 저장 공간 없음 */ }
  }
  let settings = { ...DEFAULTS, ...readJSON(SETTINGS_KEY, {}) };
  const saveSettings = () => writeJSON(SETTINGS_KEY, settings);

  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function getUsage() {
    const u = readJSON(USAGE_KEY, null);
    return u && u.date === todayStr() ? u : { date: todayStr(), count: 0, tokens: 0 };
  }
  function addUsage(tokens) {
    const u = getUsage();
    u.count += 1;
    u.tokens += Number(tokens) || 0;
    writeJSON(USAGE_KEY, u);
  }

  /* ───────────── 상태 ───────────── */
  const state = {
    screen: 'home',
    stream: null,
    facing: 'user',
    photoBlob: null,
    photoUrl: '',
    style: null,
    resultUrl: '',
    framedBlob: null,
    framedUrl: '',
    shooting: false,
  };

  /* ───────────── 화면 전환 ───────────── */
  function show(name) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === `s-${name}`));
    state.screen = name;
    if (name !== 'camera') stopCamera();
    resetIdle();
  }

  function goHome() {
    clearSession();
    renderHome();
    show('home');
  }

  function clearSession() {
    for (const k of ['photoUrl', 'resultUrl', 'framedUrl']) {
      if (state[k]) URL.revokeObjectURL(state[k]);
      state[k] = '';
    }
    state.photoBlob = null;
    state.framedBlob = null;
    state.style = null;
  }

  /* 아이들이 자리를 떠나면 처음 화면으로 */
  let idleTimer = 0;
  function resetIdle() {
    clearTimeout(idleTimer);
    if (['home', 'loading', 'settings', 'gallery'].includes(state.screen)) return;
    if (!$('#pin-modal').hidden || !$('#viewer').hidden) return;
    idleTimer = setTimeout(goHome, Math.max(20, Number(settings.idleSeconds) || 90) * 1000);
  }
  ['pointerdown', 'keydown'].forEach((ev) => document.addEventListener(ev, resetIdle, { passive: true }));

  function toast(msg, ms = 2600) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, ms);
  }

  /* ───────────── 소리 (카운트다운 · 셔터) ───────────── */
  let audioCtx = null;
  function audio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }
  function beep(freq = 880, dur = 0.12) {
    const ctx = audio();
    if (!ctx) return;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.25, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + dur);
  }
  function shutterSound() {
    const ctx = audio();
    if (!ctx) return;
    const len = Math.floor(ctx.sampleRate * 0.09);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
    const src = ctx.createBufferSource();
    const g = ctx.createGain();
    g.gain.value = 0.5;
    src.buffer = buf;
    src.connect(g).connect(ctx.destination);
    src.start();
  }

  /* ───────────── 화면 꺼짐 방지 ───────────── */
  let wakeLock = null;
  async function keepAwake() {
    try {
      if ('wakeLock' in navigator && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
    } catch { /* 지원 안 함 */ }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') keepAwake();
  });

  /* ───────────── 첫 화면 ───────────── */
  function applyOrientation() {
    document.documentElement.style.setProperty('--ratio', settings.orientation === 'landscape' ? '3 / 2' : '2 / 3');
  }
  function renderHome() {
    $('#event-title').textContent = settings.eventTitle || 'AI 사진관';
    document.title = settings.eventTitle || 'AI 사진관';
    applyOrientation();
    const notice = $('#home-notice');
    if (!settings.apiKey) {
      notice.textContent = '⚙️ 오른쪽 위 톱니바퀴를 눌러 선생님 설정을 먼저 해 주세요.';
      notice.hidden = false;
    } else if (getUsage().count >= settings.dailyLimit) {
      notice.textContent = '오늘 준비한 변신 횟수를 모두 썼어요. 내일 또 만나요! 👋';
      notice.hidden = false;
    } else {
      notice.hidden = true;
    }
  }

  $('#btn-start').addEventListener('click', () => {
    audio();
    keepAwake();
    if (!settings.apiKey) { openSettingsGuarded(); return; }
    if (getUsage().count >= settings.dailyLimit) { renderHome(); toast('오늘은 여기까지! 내일 또 만나요 👋'); return; }
    show('camera');
    startCamera();
  });

  document.querySelectorAll('[data-go="home"]').forEach((b) => b.addEventListener('click', goHome));

  /* ───────────── 카메라 ───────────── */
  const video = $('#video');

  async function startCamera() {
    stopCamera();
    $('#cam-fallback').hidden = true;
    $('#btn-shutter').disabled = false;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      camFallback(location.protocol === 'https:' || location.hostname === 'localhost'
        ? '이 브라우저에서는 카메라 화면을 열 수 없어요.'
        : '카메라 화면은 https:// 주소에서만 열려요. 아래 버튼으로 찍어 주세요.');
      return;
    }
    try {
      state.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: state.facing, width: { ideal: 1920 }, height: { ideal: 1440 } },
        audio: false,
      });
      if (state.screen !== 'camera') { stopCamera(); return; }
      video.srcObject = state.stream;
      video.classList.toggle('mirror', state.facing === 'user');
      await video.play().catch(() => {});
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      $('#btn-flip').hidden = devices.filter((d) => d.kind === 'videoinput').length < 2;
    } catch (err) {
      camFallback(err && err.name === 'NotAllowedError'
        ? '카메라 사용이 허락되지 않았어요. (설정 › Safari › 카메라 › 허용)'
        : '카메라를 열 수 없어요.');
    }
  }

  function stopCamera() {
    if (state.stream) state.stream.getTracks().forEach((t) => t.stop());
    state.stream = null;
    video.srcObject = null;
  }

  function camFallback(msg) {
    $('#cam-fallback-msg').textContent = msg;
    $('#cam-fallback').hidden = false;
    $('#btn-shutter').disabled = true;
  }

  $('#btn-flip').addEventListener('click', () => {
    state.facing = state.facing === 'user' ? 'environment' : 'user';
    startCamera();
  });

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  $('#btn-shutter').addEventListener('click', async () => {
    if (state.shooting || !state.stream || !video.videoWidth) return;
    state.shooting = true;
    $('#btn-shutter').disabled = true;
    const cd = $('#countdown');
    for (const n of [3, 2, 1]) {
      if (state.screen !== 'camera') break;
      cd.textContent = n;
      cd.classList.remove('pop');
      void cd.offsetWidth;
      cd.classList.add('pop');
      beep(n === 1 ? 1175 : 880);
      await sleep(1000);
    }
    cd.textContent = '';
    if (state.screen === 'camera' && state.stream) {
      const flash = $('#flash');
      flash.classList.remove('on');
      void flash.offsetWidth;
      flash.classList.add('on');
      shutterSound();
      const blob = await cropToBlob(video, video.videoWidth, video.videoHeight);
      setPhoto(blob);
    }
    state.shooting = false;
    $('#btn-shutter').disabled = false;
  });

  /* 카메라 앱 / 앨범으로 고르기 (https가 아닐 때나 카메라가 막혔을 때) */
  $('#btn-native-cam').addEventListener('click', () => $('#file-camera').click());
  $('#btn-album').addEventListener('click', () => $('#file-album').click());
  $('#btn-album2').addEventListener('click', () => $('#file-album').click());
  for (const id of ['#file-camera', '#file-album']) {
    $(id).addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const img = await loadImage(URL.createObjectURL(file), true);
        const blob = await cropToBlob(img, img.naturalWidth, img.naturalHeight);
        setPhoto(blob);
      } catch {
        toast('사진을 열 수 없어요. 다른 사진으로 해 주세요.');
      }
    });
  }

  function loadImage(url, revoke = false) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => { if (revoke) URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { if (revoke) URL.revokeObjectURL(url); reject(new Error('image load failed')); };
      img.src = url;
    });
  }

  /* 가운데를 사진 비율(세로 2:3 / 가로 3:2)로 자르고 긴 변 1024px로 줄이기 */
  function cropToBlob(source, sw0, sh0) {
    const ratio = settings.orientation === 'landscape' ? 3 / 2 : 2 / 3;
    let sw = sw0;
    let sh = sh0;
    if (sw0 / sh0 > ratio) sw = sh0 * ratio; else sh = sw0 / ratio;
    const sx = (sw0 - sw) / 2;
    const sy = (sh0 - sh) / 2;
    const scale = Math.min(1, 1024 / Math.max(sw, sh));
    const c = document.createElement('canvas');
    c.width = Math.round(sw * scale);
    c.height = Math.round(sh * scale);
    c.getContext('2d').drawImage(source, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.9));
  }

  function setPhoto(blob) {
    if (state.photoUrl) URL.revokeObjectURL(state.photoUrl);
    state.photoBlob = blob;
    state.photoUrl = URL.createObjectURL(blob);
    $('#confirm-img').src = state.photoUrl;
    show('confirm');
  }

  /* ───────────── 확인 → 스타일 ───────────── */
  $('#btn-retake').addEventListener('click', () => { show('camera'); startCamera(); });
  $('#btn-ok').addEventListener('click', () => showStyles());
  $('#btn-style-back').addEventListener('click', () => { show('camera'); startCamera(); });

  function showStyles() {
    $('#style-thumb').src = state.photoUrl;
    show('style');
  }

  function renderStyles() {
    const grid = $('#style-grid');
    grid.textContent = '';
    for (const s of STYLES) {
      const b = document.createElement('button');
      b.className = 'style-card';
      b.style.setProperty('--c', s.color || '#eee');
      const em = document.createElement('span');
      em.className = 'em';
      em.textContent = s.emoji || '✨';
      const nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = s.name;
      const ds = document.createElement('span');
      ds.className = 'ds';
      ds.textContent = s.desc || '';
      b.append(em, nm, ds);
      b.addEventListener('click', () => { state.style = s; transform(); });
      grid.append(b);
    }
  }

  /* ───────────── AI 변환 ───────────── */
  const LOADING_MSGS = [
    'AI 화가가 붓을 고르는 중…',
    '물감을 섞고 있어요 🎨',
    '얼굴을 꼼꼼하게 그리는 중…',
    '배경을 칠하고 있어요',
    '마법 가루를 뿌리는 중 ✨',
    '거의 다 됐어요! 조금만 기다려요',
    '마지막으로 반짝반짝 다듬는 중…',
  ];
  let loadingTimer = 0;

  function startLoading() {
    $('#loading-img').src = state.photoUrl;
    $('#loading-style').textContent = `${state.style.emoji || ''} ${state.style.name}`;
    const started = Date.now();
    let i = 0;
    $('#loading-msg').textContent = LOADING_MSGS[0];
    $('#progress-bar').style.width = '2%';
    clearInterval(loadingTimer);
    loadingTimer = setInterval(() => {
      const sec = (Date.now() - started) / 1000;
      // 실제 진행률은 알 수 없으므로 천천히 95%까지 차오르게
      $('#progress-bar').style.width = `${Math.min(95, (1 - Math.exp(-sec / 28)) * 100)}%`;
      $('#loading-time').textContent = `${Math.floor(sec)}초째 그리는 중 · 보통 20~60초쯤 걸려요`;
      const next = Math.min(Math.floor(sec / 6), LOADING_MSGS.length - 1);
      if (next !== i) {
        i = next;
        $('#loading-msg').textContent = LOADING_MSGS[i];
      }
    }, 500);
  }
  function stopLoading() {
    clearInterval(loadingTimer);
    $('#progress-bar').style.width = '100%';
  }

  class FriendlyError extends Error {
    constructor(message, detail = '', retry = true) {
      super(message);
      this.detail = detail;
      this.retry = retry;
    }
  }

  function explainApiError(status, body) {
    const e = (body && body.error) || {};
    const code = `${e.code || ''} ${e.type || ''}`;
    const text = `${code} ${e.message || ''}`;
    const detail = `[${status}] ${e.code || e.type || ''} ${e.message || ''}`.trim();
    if (status === 401) return new FriendlyError('API 키가 맞지 않아요. 선생님께 알려 주세요!', detail, false);
    if (/verif/i.test(text)) return new FriendlyError('OpenAI 조직 인증이 필요해요. 선생님께 알려 주세요!', detail, false);
    if (/insufficient_quota|billing|quota/i.test(text)) return new FriendlyError('AI 사용 잔액이 부족해요. 선생님께 알려 주세요!', detail, false);
    if (status === 429) return new FriendlyError('지금 요청이 많아요. 10초 뒤에 다시 해 주세요.', detail);
    if (/moderation|safety|content_policy/i.test(text)) {
      return new FriendlyError('AI가 이 사진은 바꾸기 어렵대요. 다른 포즈나 다른 그림으로 해 볼까요?', detail);
    }
    if (status === 403) return new FriendlyError('API 키 권한이 부족해요. 선생님께 알려 주세요!', detail, false);
    if (status === 400 || status === 404) return new FriendlyError('설정에 문제가 있어요. 선생님께 알려 주세요!', detail, false);
    return new FriendlyError('AI 변환 중 문제가 생겼어요. 다시 해 볼까요?', detail);
  }

  async function transform() {
    if (!state.photoBlob || !state.style) return;
    if (getUsage().count >= settings.dailyLimit) {
      showError(new FriendlyError('오늘 준비한 변신 횟수를 모두 썼어요. 내일 또 만나요! 👋', '', false));
      return;
    }
    const style = state.style;
    show('loading');
    startLoading();
    keepAwake();

    const form = new FormData();
    form.append('model', settings.model);
    form.append('prompt', `Transform this photo into ${style.prompt}. ${RULES}`);
    form.append('image[]', state.photoBlob, 'photo.jpg');
    form.append('size', settings.orientation === 'landscape' ? '1536x1024' : '1024x1536');
    form.append('quality', settings.quality);
    form.append('output_format', 'jpeg');
    form.append('n', '1');
    // gpt-image-1.5는 얼굴 보존 옵션을 직접 켜야 함 (2.x 모델은 항상 높은 충실도로 처리)
    if (/^gpt-image-1\.5/.test(settings.model)) form.append('input_fidelity', 'high');

    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 180000);
    try {
      let res;
      try {
        res = await fetch(`${API}/images/edits`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${settings.apiKey}` },
          body: form,
          signal: ctrl.signal,
        });
      } catch (err) {
        if (err.name === 'AbortError') throw new FriendlyError('AI가 너무 오래 걸려요. 다시 해 볼까요?', '3분 시간 초과');
        throw new FriendlyError('인터넷 연결을 확인해 주세요.', String(err && err.message));
      }
      const body = await res.json().catch(() => null);
      if (!res.ok) throw explainApiError(res.status, body);
      const item = body && body.data && body.data[0];
      if (!item || !item.b64_json) throw new FriendlyError('AI가 그림을 돌려주지 않았어요. 다시 해 볼까요?', '응답에 이미지 없음');
      addUsage(body.usage && body.usage.total_tokens);

      const mime = `image/${body.output_format || 'jpeg'}`;
      const raw = b64ToBlob(item.b64_json, mime);
      const framed = await makeFramed(raw, style);
      if (state.resultUrl) URL.revokeObjectURL(state.resultUrl);
      if (state.framedUrl) URL.revokeObjectURL(state.framedUrl);
      state.resultUrl = URL.createObjectURL(raw);
      state.framedBlob = framed;
      state.framedUrl = URL.createObjectURL(framed);
      $('#result-img').src = state.framedUrl;
      $('#result-note').textContent = `${style.emoji || ''} ${style.name} 스타일로 변신했어요.`;
      stopLoading();
      show('result');
      if (settings.autoSave) {
        dbPut({ id: `${Date.now()}`, createdAt: Date.now(), styleName: style.name, framed, raw })
          .catch(() => toast('보관함이 가득 찼어요. 선생님께 알려 주세요.'));
      }
    } catch (err) {
      stopLoading();
      showError(err instanceof FriendlyError ? err : new FriendlyError('알 수 없는 문제가 생겼어요.', String(err)));
    } finally {
      clearTimeout(timeout);
    }
  }

  function b64ToBlob(b64, type) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type });
  }

  /* 즉석 사진처럼 크림색 테두리 + 아래에 사진관 이름과 날짜 */
  async function makeFramed(blob, style) {
    const url = URL.createObjectURL(blob);
    const img = await loadImage(url, true);
    const W = img.naturalWidth;
    const H = img.naturalHeight;
    const base = Math.min(W, H);
    const pad = Math.round(base * 0.05);
    const foot = Math.round(base * 0.2);
    const c = document.createElement('canvas');
    c.width = W + pad * 2;
    c.height = H + pad + foot;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fffdf8';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, pad, pad, W, H);
    ctx.strokeStyle = 'rgba(34,25,43,.08)';
    ctx.lineWidth = 2;
    ctx.strokeRect(pad, pad, W, H);

    const titleSize = Math.round(base * 0.068);
    const subSize = Math.round(base * 0.036);
    try { await document.fonts.load(`${titleSize}px Jua`); } catch { /* 글꼴 없으면 기본 글꼴 */ }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#22192b';
    ctx.font = `${titleSize}px Jua, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif`;
    ctx.fillText(settings.eventTitle || 'AI 사진관', c.width / 2, H + pad + foot * 0.42, c.width - pad * 2);
    const d = new Date();
    ctx.fillStyle = '#8a7f93';
    ctx.font = `600 ${subSize}px -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif`;
    ctx.fillText(`${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.  ·  ${style.name}`, c.width / 2, H + pad + foot * 0.72, c.width - pad * 2);
    return new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.92));
  }

  /* ───────────── 오류 화면 ───────────── */
  function showError(err) {
    $('#error-msg').textContent = err.message;
    $('#error-detail').textContent = err.detail || '';
    $('#btn-retry').hidden = !err.retry || !state.photoBlob || !state.style;
    show('error');
  }
  $('#btn-retry').addEventListener('click', () => transform());

  /* ───────────── 결과 화면 ───────────── */
  function fileName(prefix = 'AI사진관') {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${prefix}_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.jpg`;
  }

  async function shareBlobs(blobs) {
    const files = blobs.map((b, i) => new File([b], blobs.length > 1 ? fileName(`AI사진관_${i + 1}`) : fileName(), { type: 'image/jpeg' }));
    if (navigator.canShare && navigator.canShare({ files })) {
      try {
        await navigator.share({ files });
      } catch (err) {
        if (err.name !== 'AbortError') toast('보내기를 할 수 없어요.');
      }
      return;
    }
    // 공유를 지원하지 않는 브라우저(PC 등): 내려받기
    for (const f of files) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(f);
      a.download = f.name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      await sleep(300);
    }
  }

  async function printBlob(blob) {
    const img = $('#print-img');
    const url = URL.createObjectURL(blob);
    await new Promise((r) => { img.onload = r; img.onerror = r; img.src = url; });
    window.print();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  $('#btn-share').addEventListener('click', () => state.framedBlob && shareBlobs([state.framedBlob]));
  $('#btn-print').addEventListener('click', () => state.framedBlob && printBlob(state.framedBlob));
  $('#btn-again').addEventListener('click', () => showStyles());
  $('#btn-home').addEventListener('click', goHome);

  /* ───────────── 보관함 (IndexedDB, 이 기기 안에만) ───────────── */
  let dbPromise = null;
  function db() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open('aiPhotoBooth', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('results', { keyPath: 'id' });
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }
  async function dbRun(mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const tx = d.transaction('results', mode);
      const store = tx.objectStore('results');
      const req = fn(store);
      tx.oncomplete = () => resolve(req && req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  const dbPut = (item) => dbRun('readwrite', (s) => s.put(item));
  const dbAll = () => dbRun('readonly', (s) => s.getAll());
  const dbDelete = (id) => dbRun('readwrite', (s) => s.delete(id));
  const dbClear = () => dbRun('readwrite', (s) => s.clear());

  let galleryUrls = [];
  let galleryItems = [];
  let viewing = null;

  async function openGallery() {
    show('gallery');
    galleryUrls.forEach((u) => URL.revokeObjectURL(u));
    galleryUrls = [];
    const grid = $('#gallery-grid');
    grid.textContent = '';
    try {
      galleryItems = (await dbAll()).sort((a, b) => b.createdAt - a.createdAt);
    } catch {
      galleryItems = [];
    }
    $('#gallery-count').textContent = `${galleryItems.length}장`;
    $('#gallery-empty').hidden = galleryItems.length > 0;
    for (const item of galleryItems) {
      const url = URL.createObjectURL(item.framed);
      galleryUrls.push(url);
      const b = document.createElement('button');
      const img = document.createElement('img');
      img.src = url;
      img.alt = item.styleName;
      img.loading = 'lazy';
      const cap = document.createElement('span');
      cap.className = 'cap';
      const d = new Date(item.createdAt);
      cap.textContent = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} · ${item.styleName}`;
      b.append(img, cap);
      b.addEventListener('click', () => {
        viewing = item;
        $('#viewer-img').src = url;
        $('#viewer').hidden = false;
      });
      grid.append(b);
    }
  }

  $('#btn-gallery-close').addEventListener('click', () => openSettings());
  $('#btn-share-all').addEventListener('click', async () => {
    if (!galleryItems.length) return;
    await shareBlobs(galleryItems.map((i) => i.framed));
  });
  $('#btn-delete-all').addEventListener('click', async () => {
    if (!galleryItems.length) return;
    if (!window.confirm(`보관된 사진 ${galleryItems.length}장을 모두 지울까요? 되돌릴 수 없어요.`)) return;
    await dbClear();
    openGallery();
  });
  $('#viewer-close').addEventListener('click', () => { $('#viewer').hidden = true; });
  $('#viewer-share').addEventListener('click', () => viewing && shareBlobs([viewing.framed]));
  $('#viewer-print').addEventListener('click', () => viewing && printBlob(viewing.framed));
  $('#viewer-delete').addEventListener('click', async () => {
    if (!viewing || !window.confirm('이 사진을 지울까요?')) return;
    await dbDelete(viewing.id);
    $('#viewer').hidden = true;
    openGallery();
  });

  /* ───────────── 비밀번호 ───────────── */
  let pinEntry = '';
  let pinOk = null;
  function askPin(onOk) {
    if (!settings.pin) { onOk(); return; }
    pinEntry = '';
    pinOk = onOk;
    drawPin();
    $('#pin-modal').hidden = false;
  }
  function drawPin() {
    [...$('#pin-dots').children].forEach((d, i) => d.classList.toggle('on', i < pinEntry.length));
  }
  (function buildKeypad() {
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '취소', '0', '⌫'];
    for (const k of keys) {
      const b = document.createElement('button');
      b.textContent = k;
      if (k === '취소' || k === '⌫') b.className = 'fn';
      b.addEventListener('click', () => {
        if (k === '취소') { $('#pin-modal').hidden = true; resetIdle(); return; }
        if (k === '⌫') { pinEntry = pinEntry.slice(0, -1); drawPin(); return; }
        if (pinEntry.length >= 4) return;
        pinEntry += k;
        drawPin();
        if (pinEntry.length === 4) {
          setTimeout(() => {
            if (pinEntry === String(settings.pin)) {
              $('#pin-modal').hidden = true;
              if (pinOk) pinOk();
            } else {
              const dots = $('#pin-dots');
              dots.classList.remove('shake');
              void dots.offsetWidth;
              dots.classList.add('shake');
              pinEntry = '';
              drawPin();
            }
          }, 150);
        }
      });
      $('#keypad').append(b);
    }
  })();

  /* ───────────── 선생님 설정 ───────────── */
  function openSettingsGuarded() { askPin(openSettings); }
  $('#btn-settings').addEventListener('click', openSettingsGuarded);

  function openSettings() {
    $('#first-run').hidden = Boolean(settings.apiKey && settings.pin);
    $('#set-key').value = settings.apiKey;
    $('#set-key').type = 'password';
    $('#btn-key-show').textContent = '보기';
    $('#set-model').value = settings.model;
    if ($('#set-model').value !== settings.model) {
      // 목록에 없는 모델을 직접 넣은 경우에도 보이게
      const o = document.createElement('option');
      o.value = settings.model;
      o.textContent = settings.model;
      $('#set-model').append(o);
      $('#set-model').value = settings.model;
    }
    $('#set-quality').value = settings.quality;
    $('#set-title').value = settings.eventTitle;
    $('#set-orientation').value = settings.orientation;
    $('#set-limit').value = settings.dailyLimit;
    $('#set-idle').value = settings.idleSeconds;
    $('#set-autosave').checked = Boolean(settings.autoSave);
    $('#set-pin').value = settings.pin;
    $('#key-test-result').textContent = '';
    $('#key-test-result').className = 'small';
    renderUsage();
    show('settings');
  }

  function renderUsage() {
    const u = getUsage();
    $('#usage-text').textContent = `오늘 ${u.count}번 변신했어요 (하루 최대 ${settings.dailyLimit}번)` +
      (u.tokens ? ` · 사용 토큰 약 ${u.tokens.toLocaleString()}개` : '');
  }

  function collectSettings() {
    const pin = $('#set-pin').value.replace(/\D/g, '').slice(0, 4);
    if (pin && pin.length !== 4) { toast('비밀번호는 숫자 4자리로 정해 주세요.'); return false; }
    settings = {
      ...settings,
      apiKey: $('#set-key').value.trim(),
      model: $('#set-model').value,
      quality: $('#set-quality').value,
      eventTitle: $('#set-title').value.trim() || 'AI 사진관',
      orientation: $('#set-orientation').value,
      dailyLimit: Math.max(1, parseInt($('#set-limit').value, 10) || DEFAULTS.dailyLimit),
      idleSeconds: Math.max(20, parseInt($('#set-idle').value, 10) || DEFAULTS.idleSeconds),
      autoSave: $('#set-autosave').checked,
      pin,
    };
    saveSettings();
    return true;
  }

  $('#btn-settings-close').addEventListener('click', () => {
    if (!collectSettings()) return;
    if (!settings.pin) toast('설정 비밀번호가 없으면 학생들도 설정을 열 수 있어요.', 3500);
    goHome();
  });
  $('#btn-key-show').addEventListener('click', () => {
    const input = $('#set-key');
    input.type = input.type === 'password' ? 'text' : 'password';
    $('#btn-key-show').textContent = input.type === 'password' ? '보기' : '숨기기';
  });
  $('#btn-key-test').addEventListener('click', async () => {
    const out = $('#key-test-result');
    const key = $('#set-key').value.trim();
    if (!key) { out.textContent = 'API 키를 먼저 넣어 주세요.'; out.className = 'small bad'; return; }
    out.textContent = '확인 중…';
    out.className = 'small';
    try {
      const res = await fetch(`${API}/models`, { headers: { Authorization: `Bearer ${key}` } });
      if (res.ok) {
        out.textContent = '✅ 연결 성공! 이 키를 쓸 수 있어요.';
        out.className = 'small ok';
      } else if (res.status === 403) {
        out.textContent = '⚠️ 키는 맞지만 모델 목록 권한이 없어요. 이미지 권한이 있다면 사진 변환은 될 수 있어요.';
        out.className = 'small';
      } else {
        const body = await res.json().catch(() => null);
        out.textContent = `❌ ${explainApiError(res.status, body).detail}`;
        out.className = 'small bad';
      }
    } catch {
      out.textContent = '❌ 인터넷 연결을 확인해 주세요.';
      out.className = 'small bad';
    }
  });
  $('#btn-usage-reset').addEventListener('click', () => {
    if (!window.confirm('오늘 변신 횟수를 0으로 되돌릴까요?')) return;
    writeJSON(USAGE_KEY, { date: todayStr(), count: 0, tokens: 0 });
    renderUsage();
  });
  $('#btn-open-gallery').addEventListener('click', () => { if (collectSettings()) openGallery(); });
  $('#btn-fullscreen').addEventListener('click', () => {
    const el = document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (req) {
      const p = req.call(el);
      if (p && p.catch) p.catch(() => {});
    } else toast('Safari에서는 “홈 화면에 추가”로 열면 전체 화면이 돼요.', 4000);
  });

  /* ───────────── 시작 ───────────── */
  renderStyles();
  renderHome();
  if (!settings.apiKey && !settings.pin) openSettings();
})();
