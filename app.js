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
    paper: 'postcard',
    printMode: 'share',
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
    return u && u.date === todayStr() ? { frames: 0, stickers: 0, ...u } : { date: todayStr(), count: 0, frames: 0, stickers: 0, tokens: 0 };
  }
  function addUsage(tokens, kind = 'photo') {
    const u = getUsage();
    if (kind === 'frame') u.frames += 1; else if (kind === 'sticker') u.stickers += 1; else u.count += 1;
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
    rawBlob: null,
    galleryId: '',
    theme: 'plain',
    message: '',
    cardBlob: null,
    cardUrl: '',
    stickers: [],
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
    for (const k of ['photoUrl', 'resultUrl', 'framedUrl', 'cardUrl']) {
      if (state[k]) URL.revokeObjectURL(state[k]);
      state[k] = '';
    }
    state.photoBlob = null;
    state.framedBlob = null;
    state.rawBlob = null;
    state.cardBlob = null;
    state.galleryId = '';
    state.theme = 'plain';
    state.message = '';
    state.stickers = [];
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
  ['pointerdown', 'keydown', 'input'].forEach((ev) => document.addEventListener(ev, resetIdle, { passive: true }));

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
      state.rawBlob = raw;
      state.cardBlob = null;
      state.framedBlob = framed;
      state.framedUrl = URL.createObjectURL(framed);
      $('#result-img').src = state.framedUrl;
      $('#result-note').textContent = `${style.emoji || ''} ${style.name} 스타일로 변신했어요.`;
      stopLoading();
      show('result');
      state.galleryId = '';
      if (settings.autoSave) {
        const id = `${Date.now()}`;
        dbPut({ id, createdAt: Date.now(), styleName: style.name, framed, raw })
          .then(() => { state.galleryId = id; })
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

  $('#btn-share').addEventListener('click', () => state.framedBlob && shareBlobs([state.framedBlob]));
  $('#btn-decorate').addEventListener('click', () => openDecorate());
  $('#btn-again').addEventListener('click', () => showStyles());
  $('#btn-home').addEventListener('click', goHome);

  /* ───────────── 보관함 (IndexedDB, 이 기기 안에만) ───────────── */
  let dbPromise = null;
  function db() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open('aiPhotoBooth', 3);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains('results')) d.createObjectStore('results', { keyPath: 'id' });
          if (!d.objectStoreNames.contains('frames')) d.createObjectStore('frames', { keyPath: 'key' });
          if (!d.objectStoreNames.contains('stickers')) d.createObjectStore('stickers', { keyPath: 'key' });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }
  async function dbRun(storeName, mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const tx = d.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const req = fn(store);
      tx.oncomplete = () => resolve(req && req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  const dbPut = (item) => dbRun('results', 'readwrite', (s) => s.put(item));
  const dbGet = (id) => dbRun('results', 'readonly', (s) => s.get(id));
  const dbAll = () => dbRun('results', 'readonly', (s) => s.getAll());
  const dbDelete = (id) => dbRun('results', 'readwrite', (s) => s.delete(id));
  const dbClear = () => dbRun('results', 'readwrite', (s) => s.clear());
  const bestImage = (item) => item.card || item.framed;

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
      const url = URL.createObjectURL(bestImage(item));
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
    await shareBlobs(galleryItems.map(bestImage));
  });
  $('#btn-delete-all').addEventListener('click', async () => {
    if (!galleryItems.length) return;
    if (!window.confirm(`보관된 사진 ${galleryItems.length}장을 모두 지울까요? 되돌릴 수 없어요.`)) return;
    await dbClear();
    openGallery();
  });
  $('#viewer-close').addEventListener('click', () => { $('#viewer').hidden = true; });
  $('#viewer-share').addEventListener('click', () => viewing && shareBlobs([bestImage(viewing)]));
  $('#viewer-print').addEventListener('click', () => viewing && printImage(bestImage(viewing)));
  $('#viewer-delete').addEventListener('click', async () => {
    if (!viewing || !window.confirm('이 사진을 지울까요?')) return;
    await dbDelete(viewing.id);
    $('#viewer').hidden = true;
    openGallery();
  });

  /* ───────────── 꾸미기 + 인쇄 (캐논 SELPHY CP1500) ───────────── */
  const THEMES = window.FRAME_THEMES || [];
  const FRAME_RULES = window.FRAME_RULES || '';
  const PLAIN = { id: 'plain', emoji: '🤍', name: '기본', color: '#fffdf8' };

  /* SELPHY 용지 크기 (300dpi로 그림) */
  const PAPERS = {
    postcard: [100, 148], // 엽서 (KP-108IN / RP-108)
    l: [89, 119], // L판 (KL-36IP)
    card: [54, 86], // 카드 (KC-36IP)
  };
  function paperInfo() {
    const [a, b] = PAPERS[settings.paper] || PAPERS.postcard;
    const land = settings.orientation === 'landscape';
    const wmm = land ? b : a;
    const hmm = land ? a : b;
    const px = (mm) => Math.round((mm / 25.4) * 300);
    return { wmm, hmm, W: px(wmm), H: px(hmm) };
  }

  /* 배경 그림 보관 (테마 + 사진 방향마다 한 장) */
  const frameKey = (id) => `${id}:${settings.orientation}`;
  const getFrame = (id) => dbRun('frames', 'readonly', (s) => s.get(frameKey(id)))
    .then((r) => (r && r.blob) || null).catch(() => null);
  const putFrame = (id, blob) => dbRun('frames', 'readwrite', (s) => s.put({ key: frameKey(id), blob, createdAt: Date.now() }));

  const drawing = new Map(); // 같은 배경을 동시에 두 번 그리지 않게

  /* GPT로 꾸미기 배경 그리기 → 보관함에 저장 */
  function generateFrame(theme) {
    const key = frameKey(theme.id);
    if (drawing.has(key)) return drawing.get(key);
    const land = settings.orientation === 'landscape';
    const job = (async () => {
      const ctrl = new AbortController();
      const timeout = setTimeout(() => ctrl.abort(), 180000);
      try {
        let res;
        try {
          res = await fetch(`${API}/images/generations`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${settings.apiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: settings.model,
              prompt: `Decorative background artwork for a printed photo card in ${land ? 'landscape' : 'portrait'} orientation, featuring ${theme.prompt}. ${FRAME_RULES}`,
              size: land ? '1536x1024' : '1024x1536',
              quality: settings.quality,
              output_format: 'jpeg',
              n: 1,
            }),
            signal: ctrl.signal,
          });
        } catch (err) {
          if (err.name === 'AbortError') throw new FriendlyError('배경 그리기가 너무 오래 걸려요.', '3분 시간 초과');
          throw new FriendlyError('인터넷 연결을 확인해 주세요.', String(err && err.message));
        }
        const body = await res.json().catch(() => null);
        if (!res.ok) throw explainApiError(res.status, body);
        const b64 = body && body.data && body.data[0] && body.data[0].b64_json;
        if (!b64) throw new FriendlyError('AI가 배경을 돌려주지 않았어요.', '응답에 이미지 없음');
        addUsage(body.usage && body.usage.total_tokens, 'frame');
        const blob = b64ToBlob(b64, `image/${body.output_format || 'jpeg'}`);
        await putFrame(theme.id, blob).catch(() => {});
        return blob;
      } finally {
        clearTimeout(timeout);
        drawing.delete(key);
      }
    })();
    drawing.set(key, job);
    return job;
  }

  /* ── 인쇄용 카드 그리기 ── */
  function roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function drawCover(ctx, img, W, H) {
    const s = Math.max(W / img.naturalWidth, H / img.naturalHeight);
    const w = img.naturalWidth * s;
    const h = img.naturalHeight * s;
    ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
  }
  /* AI 없이 쓰는 기본 배경: 크림색 + 색종이 조각 */
  function drawPlain(ctx, W, H) {
    ctx.fillStyle = '#fff8ec';
    ctx.fillRect(0, 0, W, H);
    const colors = ['#e8412c', '#ffc93c', '#7fd3f7', '#9ed98a', '#b6b3f5', '#ffb8d9'];
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const unit = Math.min(W, H);
    for (let i = 0; i < 90; i++) {
      ctx.save();
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = colors[i % colors.length];
      ctx.translate(rnd() * W, rnd() * H);
      ctx.rotate(rnd() * Math.PI);
      const sz = unit * (0.012 + rnd() * 0.02);
      if (i % 3 === 0) { ctx.beginPath(); ctx.arc(0, 0, sz, 0, Math.PI * 2); ctx.fill(); } else ctx.fillRect(-sz, -sz / 3, sz * 2, sz * 0.66);
      ctx.restore();
    }
  }
  function fitFont(ctx, text, family, size, maxW, weight = '') {
    let s = size;
    for (; s > 12; s -= 2) {
      ctx.font = `${weight} ${s}px ${family}`.trim();
      if (ctx.measureText(text).width <= maxW) break;
    }
    return s;
  }
  const DISPLAY_FONT = 'Jua, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
  const BODY_FONT = '-apple-system, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';

  async function composeCard({ photo, frame, message, styleName }) {
    const { W, H } = paperInfo();
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    if (frame) drawCover(ctx, frame, W, H); else drawPlain(ctx, W, H);

    // 사진 자리: 위쪽 여백 · 아래 글씨 칸을 빼고 남는 곳에 최대한 크게
    const land = W > H;
    const ratio = photo.naturalWidth / photo.naturalHeight;
    const top = H * (land ? 0.075 : 0.065);
    const textH = H * (land ? 0.19 : 0.16);
    const bottom = H * 0.05;
    const side = W * (land ? 0.1 : 0.085);
    let ph = H - top - textH - bottom;
    let pw = ph * ratio;
    if (pw > W - side * 2) { pw = W - side * 2; ph = pw / ratio; }
    const px = (W - pw) / 2;
    const py = top;
    const border = Math.round(Math.min(pw, ph) * 0.028);

    ctx.save();
    ctx.shadowColor = 'rgba(34, 25, 43, .3)';
    ctx.shadowBlur = border * 2.5;
    ctx.shadowOffsetY = border * 0.7;
    ctx.fillStyle = '#ffffff';
    roundRectPath(ctx, px - border, py - border, pw + border * 2, ph + border * 2, border * 0.9);
    ctx.fill();
    ctx.restore();
    ctx.drawImage(photo, px, py, pw, ph);

    // 글씨 칸: 반투명 흰 리본 위에 한마디 / 사진관 이름 / 날짜
    const lt = py + ph + border + H * 0.022;
    const lh = H - bottom - lt;
    const lw = Math.min(W * (land ? 0.62 : 0.84), W - side);
    const lx = (W - lw) / 2;
    ctx.save();
    ctx.fillStyle = 'rgba(255, 253, 248, .9)';
    ctx.shadowColor = 'rgba(34, 25, 43, .15)';
    ctx.shadowBlur = lh * 0.12;
    roundRectPath(ctx, lx, lt, lw, lh, lh * 0.32);
    ctx.fill();
    ctx.restore();

    try { await document.fonts.load(`${Math.round(lh * 0.4)}px Jua`); } catch { /* 기본 글꼴 */ }
    const d = new Date();
    const date = `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`;
    const title = settings.eventTitle || 'AI 사진관';
    const main = message || title;
    const sub = message ? `${title}  ·  ${date}` : `${date}  ·  ${styleName}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#22192b';
    fitFont(ctx, main, DISPLAY_FONT, Math.round(lh * 0.38), lw * 0.9);
    ctx.fillText(main, W / 2, lt + lh * 0.41);
    ctx.fillStyle = '#8a7f93';
    fitFont(ctx, sub, BODY_FONT, Math.round(lh * 0.19), lw * 0.9, '600');
    ctx.fillText(sub, W / 2, lt + lh * 0.75);
    const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.93));
    return { blob, canvas: c };
  }

  /* ── 꾸미기 화면 ── */
  const deco = { photo: null, frame: null, base: null, token: 0, seq: 0 };
  let decoRenderTimer = 0;

  async function openDecorate() {
    if (!state.rawBlob) return;
    deco.photo = await loadImage(URL.createObjectURL(state.rawBlob), true);
    $('#deco-message').value = state.message || '';
    $('#print-hint').hidden = settings.printMode === 'dialog';
    renderThemeChips();
    renderPackChips();
    switchTab('bg');
    selectSticker(null);
    show('decorate');
    rebuildStickerLayer();
    selectTheme(state.theme || 'plain');
  }

  function renderThemeChips() {
    const wrap = $('#theme-grid');
    wrap.textContent = '';
    for (const t of [PLAIN, ...THEMES]) {
      const b = document.createElement('button');
      b.className = 'theme-chip';
      b.dataset.id = t.id;
      b.style.setProperty('--c', t.color || '#eee');
      const em = document.createElement('span');
      em.className = 'em';
      em.textContent = t.emoji || '✨';
      const nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = t.name;
      b.append(em, nm);
      b.addEventListener('click', () => selectTheme(t.id));
      wrap.append(b);
      // 아직 안 그린 배경에는 "AI" 표시 (처음 고르면 그리느라 시간이 걸림)
      if (t.id !== 'plain') getFrame(t.id).then((f) => b.classList.toggle('fresh', !f));
    }
  }

  function setDecoBusy(on, msg = '') {
    $('#deco-busy').hidden = !on;
    $('#deco-busy-msg').textContent = msg;
    $('#btn-deco-print').disabled = on;
    $('#btn-deco-share').disabled = on;
  }

  async function selectTheme(id) {
    state.theme = id;
    const my = ++deco.token;
    document.querySelectorAll('.theme-chip').forEach((b) => b.classList.toggle('on', b.dataset.id === id));
    setDecoBusy(false);
    if (id === 'plain') { deco.frame = null; await renderCard(); return; }
    const theme = THEMES.find((t) => t.id === id);
    if (!theme) return;
    let blob = await getFrame(id);
    if (!blob) {
      setDecoBusy(true, `${theme.emoji || ''} ${theme.name} 배경을 AI가 그리고 있어요… (20~60초)`);
      try {
        blob = await generateFrame(theme);
        const chip = document.querySelector(`.theme-chip[data-id="${id}"]`);
        if (chip) chip.classList.remove('fresh');
      } catch (err) {
        if (my !== deco.token) return;
        setDecoBusy(false);
        toast(err instanceof FriendlyError ? err.message : '배경을 그리지 못했어요.', 4000);
        selectTheme('plain');
        return;
      }
    }
    if (my !== deco.token) return; // 그 사이 다른 배경을 골랐으면 무시
    deco.frame = await loadImage(URL.createObjectURL(blob), true);
    setDecoBusy(false);
    await renderCard();
  }

  async function renderCard() {
    if (!deco.photo) return;
    const seq = ++deco.seq;
    const { blob, canvas } = await composeCard({
      photo: deco.photo,
      frame: deco.frame,
      message: state.message,
      styleName: state.style ? state.style.name : '',
    });
    if (seq !== deco.seq || !blob) return;
    deco.base = canvas;
    state.cardBlob = blob;
    if (state.cardUrl) URL.revokeObjectURL(state.cardUrl);
    state.cardUrl = URL.createObjectURL(blob);
    $('#card-img').src = state.cardUrl;
  }

  $('#deco-message').addEventListener('input', (e) => {
    state.message = e.target.value.trim();
    clearTimeout(decoRenderTimer);
    decoRenderTimer = setTimeout(renderCard, 300);
  });
  $('#deco-message').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });

  /* 꾸민 카드를 보관함 사진에 덧붙여 저장 */
  async function saveCard(finalBlob) {
    if (!settings.autoSave || !state.galleryId || !finalBlob) return;
    try {
      const item = await dbGet(state.galleryId);
      if (item) { item.card = finalBlob; await dbPut(item); }
    } catch { /* 저장 실패해도 인쇄는 계속 */ }
  }

  /* 인쇄: 아이패드는 공유 메뉴 → 프린트(AirPrint)가 사진 인쇄에 가장 안정적 */
  function printImage(blob) {
    if (!blob) return;
    if (settings.printMode !== 'dialog') {
      const file = new File([blob], fileName('AI사진관_인쇄'), { type: 'image/jpeg' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file] }).catch((err) => {
          if (err.name !== 'AbortError') toast('공유 메뉴를 열 수 없어요. 설정에서 인쇄 방법을 “바로 인쇄 창”으로 바꿔 보세요.', 5000);
        });
        return;
      }
    }
    // 인쇄 창: 용지 크기에 딱 맞게, 여백 없이
    const { wmm, hmm } = paperInfo();
    $('#page-style').textContent = `@page { size: ${wmm}mm ${hmm}mm; margin: 0; }`;
    const img = $('#print-img');
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      window.print();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    };
    img.src = url;
  }

  // 인쇄 · 보내기: 공유 메뉴는 '누른 순간'에만 열리므로 스티커 합치기를 동기식으로 바로 처리
  $('#btn-deco-print').addEventListener('click', () => {
    const final = buildFinalBlob();
    if (!final) return;
    selectSticker(null);
    printImage(final);
    saveCard(final);
  });
  $('#btn-deco-share').addEventListener('click', () => {
    const final = buildFinalBlob();
    if (!final) return;
    selectSticker(null);
    shareBlobs([final]);
    saveCard(final);
  });
  $('#btn-deco-back').addEventListener('click', () => show('result'));
  $('#btn-deco-home').addEventListener('click', goHome);

  /* ───────────── 스티커 ───────────── */
  const PACKS = window.STICKER_PACKS || [];
  const STICKER_RULES = window.STICKER_RULES || '';
  const EMOJIS = window.STICKER_EMOJIS || [];
  const WORDS = window.STICKER_WORDS || [];
  const BUILTIN = [
    { id: 'emoji', emoji: '😊', name: '이모지' },
    { id: 'words', emoji: '💬', name: '글씨' },
  ];
  const MAX_STICKERS = 30;

  const getPack = (id) => dbRun('stickers', 'readonly', (s) => s.get(id))
    .then((r) => (r && r.items) || []).catch(() => []);
  const putPack = (id, items) => dbRun('stickers', 'readwrite', (s) => s.put({ key: id, items, updatedAt: Date.now() }));

  /* AI가 그린 스티커 시트(투명 배경)를 스티커 하나하나로 자르기 */
  async function segmentSheet(blob) {
    const img = await loadImage(URL.createObjectURL(blob), true);
    const W = img.naturalWidth;
    const H = img.naturalHeight;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, W, H);
    const px = data.data;

    // 배경이 투명하지 않게 왔다면: 가장자리와 이어진 배경색을 지워서 투명하게
    let clear = 0;
    for (let i = 3; i < px.length; i += 16) if (px[i] < 16) clear += 1;
    if (clear / (px.length / 16) < 0.08) {
      const corner = (x, y) => (y * W + x) * 4;
      const bg = [0, 1, 2].map((k) => (px[corner(0, 0) + k] + px[corner(W - 1, 0) + k] + px[corner(0, H - 1) + k] + px[corner(W - 1, H - 1) + k]) / 4);
      const seen = new Uint8Array(W * H);
      const stack = [];
      for (let x = 0; x < W; x++) stack.push(x, (H - 1) * W + x);
      for (let y = 0; y < H; y++) stack.push(y * W, y * W + W - 1);
      while (stack.length) {
        const p = stack.pop();
        if (seen[p]) continue;
        seen[p] = 1;
        const o = p * 4;
        if (Math.abs(px[o] - bg[0]) + Math.abs(px[o + 1] - bg[1]) + Math.abs(px[o + 2] - bg[2]) > 60) continue;
        px[o + 3] = 0;
        const x = p % W;
        if (x > 0) stack.push(p - 1);
        if (x < W - 1) stack.push(p + 1);
        if (p >= W) stack.push(p - W);
        if (p < W * (H - 1)) stack.push(p + W);
      }
      ctx.putImageData(data, 0, 0);
    }

    // 512×512 격자에서 불투명한 덩어리 찾기 (반투명 그림자로 이어진 이웃은 떼어 냄)
    const S = 512;
    const sx = W / S;
    const sy = H / S;
    const mask = new Uint8Array(S * S);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const o = (Math.floor((y + 0.5) * sy) * W + Math.floor((x + 0.5) * sx)) * 4;
        mask[y * S + x] = px[o + 3] > 110 ? 1 : 0;
      }
    }
    const lab = new Int32Array(S * S);
    const comps = [];
    for (let i = 0; i < S * S; i++) {
      if (!mask[i] || lab[i]) continue;
      const id = comps.length + 1;
      const comp = { id, x0: S, y0: S, x1: 0, y1: 0, n: 0, cells: [] };
      const st = [i];
      lab[i] = id;
      while (st.length) {
        const p = st.pop();
        const x = p % S;
        const y = (p - x) / S;
        comp.n += 1;
        comp.cells.push(p);
        if (x < comp.x0) comp.x0 = x;
        if (x > comp.x1) comp.x1 = x;
        if (y < comp.y0) comp.y0 = y;
        if (y > comp.y1) comp.y1 = y;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= S) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= S) continue;
            const q = ny * S + nx;
            if (mask[q] && !lab[q]) { lab[q] = id; st.push(q); }
          }
        }
      }
      comps.push(comp);
    }
    // 큰 덩어리 = 스티커, 작은 조각은 가까운 스티커에 붙이거나 버리기
    const minN = S * S * 0.0015;
    const big = comps.filter((k) => k.n >= minN && k.n <= S * S * 0.5);
    const G = 8;
    for (const k of comps) {
      if (k.n >= minN) continue;
      const host = big.find((b) => k.x1 >= b.x0 - G && k.x0 <= b.x1 + G && k.y1 >= b.y0 - G && k.y0 <= b.y1 + G);
      if (!host) continue;
      for (const p of k.cells) lab[p] = host.id;
      host.x0 = Math.min(host.x0, k.x0);
      host.y0 = Math.min(host.y0, k.y0);
      host.x1 = Math.max(host.x1, k.x1);
      host.y1 = Math.max(host.y1, k.y1);
    }
    const good = big;
    good.forEach((k) => { k.cx = (k.x0 + k.x1) / 2; k.cy = (k.y0 + k.y1) / 2; k.cells = null; });
    good.sort((a, b) => (Math.abs(a.cy - b.cy) < S * 0.12 ? a.cx - b.cx : a.cy - b.cy));

    const out = [];
    for (const k of good.slice(0, 12)) {
      const x0 = Math.max(0, Math.floor((k.x0 - 2) * sx));
      const y0 = Math.max(0, Math.floor((k.y0 - 2) * sy));
      const x1 = Math.min(W, Math.ceil((k.x1 + 3) * sx));
      const y1 = Math.min(H, Math.ceil((k.y1 + 3) * sy));
      const w = x1 - x0;
      const h = y1 - y0;
      const part = ctx.getImageData(x0, y0, w, h);
      // 옆 스티커 조각이 상자 안에 들어왔으면 지우기
      for (let yy = 0; yy < h; yy++) {
        const ly = Math.min(S - 1, Math.floor((y0 + yy) / sy));
        for (let xx = 0; xx < w; xx++) {
          const lx = Math.min(S - 1, Math.floor((x0 + xx) / sx));
          // 이 스티커(또는 바로 옆 2칸 안)가 아니면 지우기 — 가장자리의 반투명 그림자는 살림
          let mine = false;
          for (let dy = -2; dy <= 2 && !mine; dy++) {
            for (let dx = -2; dx <= 2 && !mine; dx++) {
              const qy = ly + dy;
              const qx = lx + dx;
              if (qy >= 0 && qx >= 0 && qy < S && qx < S && lab[qy * S + qx] === k.id) mine = true;
            }
          }
          if (!mine) part.data[(yy * w + xx) * 4 + 3] = 0;
        }
      }
      const pc = document.createElement('canvas');
      pc.width = w;
      pc.height = h;
      pc.getContext('2d').putImageData(part, 0, 0);
      const pb = await new Promise((resolve) => pc.toBlob(resolve, 'image/png'));
      if (pb) out.push({ blob: pb, aspect: h / w });
    }
    return out;
  }

  /* GPT로 스티커 시트 한 장(9개) 그리기 → 잘라서 팩에 더하기 */
  const stickerJobs = new Map();
  function generateStickerSheet(pack, { replace = false } = {}) {
    if (stickerJobs.has(pack.id)) return stickerJobs.get(pack.id);
    const job = (async () => {
      const ctrl = new AbortController();
      const timeout = setTimeout(() => ctrl.abort(), 180000);
      try {
        let res;
        try {
          res = await fetch(`${API}/images/generations`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${settings.apiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: settings.model,
              prompt: `${STICKER_RULES} Stickers: ${pack.prompt}.`,
              size: '1024x1024',
              quality: settings.quality,
              background: 'transparent',
              output_format: 'png',
              n: 1,
            }),
            signal: ctrl.signal,
          });
        } catch (err) {
          if (err.name === 'AbortError') throw new FriendlyError('스티커 그리기가 너무 오래 걸려요.', '3분 시간 초과');
          throw new FriendlyError('인터넷 연결을 확인해 주세요.', String(err && err.message));
        }
        const body = await res.json().catch(() => null);
        if (!res.ok) throw explainApiError(res.status, body);
        const b64 = body && body.data && body.data[0] && body.data[0].b64_json;
        if (!b64) throw new FriendlyError('AI가 스티커를 돌려주지 않았어요.', '응답에 이미지 없음');
        addUsage(body.usage && body.usage.total_tokens, 'sticker');
        const pieces = await segmentSheet(b64ToBlob(b64, 'image/png'));
        if (!pieces.length) throw new FriendlyError('스티커를 잘라 내지 못했어요. 다시 만들어 주세요.', '시트에서 스티커를 찾지 못함');
        const items = replace ? pieces : [...(await getPack(pack.id)), ...pieces];
        await putPack(pack.id, items);
        delete stickerUrlCache[pack.id];
        return items;
      } finally {
        clearTimeout(timeout);
        stickerJobs.delete(pack.id);
      }
    })();
    stickerJobs.set(pack.id, job);
    return job;
  }

  /* AI 없이 바로 쓰는 기본 스티커 (이모지 · 글씨) */
  function emojiSticker(ch) {
    const S = 220;
    const c = document.createElement('canvas');
    c.width = S;
    c.height = S;
    const ctx = c.getContext('2d');
    ctx.font = '150px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const o = 9;
    ctx.shadowColor = '#ffffff';
    for (const [dx, dy] of [[o, 0], [-o, 0], [0, o], [0, -o], [o * 0.7, o * 0.7], [-o * 0.7, o * 0.7], [o * 0.7, -o * 0.7], [-o * 0.7, -o * 0.7]]) {
      ctx.shadowOffsetX = dx;
      ctx.shadowOffsetY = dy;
      ctx.fillText(ch, S / 2, S / 2 + 8);
    }
    ctx.shadowColor = 'transparent';
    ctx.fillText(ch, S / 2, S / 2 + 8);
    return c;
  }
  const WORD_COLORS = ['#e8412c', '#ff5c9a', '#7b61ff', '#139c8f', '#ff8a00', '#2d8fe0'];
  function wordSticker(word, i) {
    const size = 96;
    const m = document.createElement('canvas').getContext('2d');
    m.font = `${size}px ${DISPLAY_FONT}`;
    const tw = Math.ceil(m.measureText(word).width);
    const c = document.createElement('canvas');
    c.width = tw + 64;
    c.height = Math.round(size * 1.6);
    const ctx = c.getContext('2d');
    ctx.font = `${size}px ${DISPLAY_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 26;
    ctx.shadowColor = 'rgba(34, 25, 43, .25)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 4;
    ctx.strokeText(word, c.width / 2, c.height / 2 + 4);
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = WORD_COLORS[i % WORD_COLORS.length];
    ctx.fillText(word, c.width / 2, c.height / 2 + 4);
    return c;
  }

  // 팩별 스티커 그림 주소 (세션 동안 유지 — 이미 붙인 스티커가 깨지지 않게)
  const stickerUrlCache = {};
  async function packStickers(id) {
    if (stickerUrlCache[id]) return stickerUrlCache[id];
    let list = [];
    if (id === 'emoji') {
      list = EMOJIS.map((ch) => ({ src: emojiSticker(ch).toDataURL('image/png'), aspect: 1 }));
    } else if (id === 'words') {
      try { await document.fonts.load(`96px Jua`); } catch { /* 기본 글꼴 */ }
      list = WORDS.map((w, i) => { const c = wordSticker(w, i); return { src: c.toDataURL('image/png'), aspect: c.height / c.width }; });
    } else {
      list = (await getPack(id)).map((it) => ({ src: URL.createObjectURL(it.blob), aspect: it.aspect }));
    }
    if (list.length) stickerUrlCache[id] = list;
    return list;
  }

  /* ── 꾸미기 화면: 탭 ── */
  function switchTab(name) {
    document.querySelectorAll('.deco-tabs .tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === name));
    document.querySelectorAll('.tab-panel').forEach((p) => { p.hidden = p.dataset.panel !== name; });
    if (name === 'sticker' && !currentPack) selectPack(BUILTIN[0].id);
  }
  document.querySelectorAll('.deco-tabs .tab').forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));

  /* ── 스티커 팩 고르기 ── */
  let currentPack = '';
  let packToken = 0;
  function renderPackChips() {
    const row = $('#pack-row');
    row.textContent = '';
    for (const p of [...BUILTIN, ...PACKS]) {
      const b = document.createElement('button');
      b.className = 'pack-chip';
      b.dataset.id = p.id;
      b.textContent = `${p.emoji || '⭐'} ${p.name}`;
      b.addEventListener('click', () => selectPack(p.id));
      row.append(b);
      if (!BUILTIN.some((x) => x.id === p.id)) getPack(p.id).then((items) => b.classList.toggle('fresh', !items.length));
    }
    currentPack = '';
  }

  async function selectPack(id) {
    currentPack = id;
    const my = ++packToken;
    document.querySelectorAll('.pack-chip').forEach((b) => b.classList.toggle('on', b.dataset.id === id));
    const grid = $('#sticker-grid');
    grid.textContent = '';
    let list = await packStickers(id);
    const pack = PACKS.find((p) => p.id === id);
    if (!list.length && pack) {
      grid.innerHTML = '<p class="sticker-wait"><span class="spinner small"></span>AI가 스티커를 그리고 있어요… (10~40초)</p>';
      try {
        await generateStickerSheet(pack);
        const chip = document.querySelector(`.pack-chip[data-id="${id}"]`);
        if (chip) chip.classList.remove('fresh');
        list = await packStickers(id);
      } catch (err) {
        if (my !== packToken) return;
        grid.textContent = '';
        const p = document.createElement('p');
        p.className = 'sticker-wait';
        p.textContent = err instanceof FriendlyError ? err.message : '스티커를 그리지 못했어요.';
        grid.append(p);
        return;
      }
    }
    if (my !== packToken) return;
    grid.textContent = '';
    for (const st of list) {
      const b = document.createElement('button');
      b.className = 'sticker-pick';
      const im = document.createElement('img');
      im.src = st.src;
      im.alt = '';
      im.draggable = false;
      b.append(im);
      b.addEventListener('click', () => addSticker(st.src, st.aspect));
      grid.append(b);
    }
  }

  /* ── 카드 위 스티커 층 ── */
  const layer = $('#sticker-layer');
  let selected = null;
  let uidSeq = 0;

  function syncLayer() {
    const img = $('#card-img');
    if (!img.naturalWidth || !img.offsetWidth) return;
    layer.style.left = `${img.offsetLeft}px`;
    layer.style.top = `${img.offsetTop}px`;
    layer.style.width = `${img.offsetWidth}px`;
    layer.style.height = `${img.offsetHeight}px`;
  }
  $('#card-img').addEventListener('load', syncLayer);
  new ResizeObserver(syncLayer).observe($('#card-stage'));

  function placeSticker(s) {
    s.el.style.left = `${s.x * 100}%`;
    s.el.style.top = `${s.y * 100}%`;
    s.el.style.width = `${s.w * 100}%`;
    s.el.style.transform = `translate(-50%, -50%) rotate(${s.rot}deg)`;
  }

  function makeStickerEl(s) {
    const el = document.createElement('div');
    el.className = 'sticker';
    const im = document.createElement('img');
    im.src = s.src;
    im.alt = '';
    im.draggable = false;
    el.append(im);
    s.el = el;
    s.img = im;
    placeSticker(s);
    layer.append(el);
  }

  function rebuildStickerLayer() {
    layer.textContent = '';
    for (const s of state.stickers) makeStickerEl(s);
    requestAnimationFrame(syncLayer);
  }

  function addSticker(src, aspect) {
    if (state.stickers.length >= MAX_STICKERS) { toast(`스티커는 ${MAX_STICKERS}개까지 붙일 수 있어요.`); return; }
    const jitter = () => (Math.random() - 0.5) * 0.25;
    const s = { uid: ++uidSeq, src, aspect: aspect || 1, x: 0.5 + jitter(), y: 0.42 + jitter(), w: aspect > 0.75 ? 0.24 : 0.32, rot: Math.round((Math.random() - 0.5) * 24) };
    state.stickers.push(s);
    makeStickerEl(s);
    selectSticker(s);
  }

  function selectSticker(s) {
    selected = s;
    for (const t of state.stickers) t.el && t.el.classList.toggle('on', t === s);
    if (s) {
      // 고른 스티커를 맨 위로
      state.stickers = state.stickers.filter((t) => t !== s).concat(s);
      layer.append(s.el);
    }
    $('#sticker-tools').hidden = !s;
  }

  function removeSticker(s) {
    state.stickers = state.stickers.filter((t) => t !== s);
    s.el.remove();
    selectSticker(null);
  }

  // 한 손가락: 옮기기 / 두 손가락: 크기·방향 바꾸기
  const pointers = new Map();
  let gesture = null;
  function gesturePoints() {
    const pts = [...pointers.values()];
    const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
    const cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    let dist = 0;
    let ang = 0;
    if (pts.length >= 2) {
      dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      ang = (Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x) * 180) / Math.PI;
    }
    return { cx, cy, dist, ang, n: pts.length };
  }
  function startGesture() {
    if (!selected || !pointers.size) { gesture = null; return; }
    gesture = { s: selected, x: selected.x, y: selected.y, w: selected.w, rot: selected.rot, p: gesturePoints() };
  }
  layer.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.sticker');
    if (!pointers.size) {
      if (!el) { selectSticker(null); return; }
      selectSticker(state.stickers.find((t) => t.el === el) || null);
    }
    if (!selected) return;
    e.preventDefault();
    try { layer.setPointerCapture(e.pointerId); } catch { /* 무시 */ }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    startGesture();
  });
  layer.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId) || !gesture) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = gesturePoints();
    const g = gesture;
    const lw = layer.offsetWidth || 1;
    const lh = layer.offsetHeight || 1;
    g.s.x = Math.min(1.05, Math.max(-0.05, g.x + (now.cx - g.p.cx) / lw));
    g.s.y = Math.min(1.05, Math.max(-0.05, g.y + (now.cy - g.p.cy) / lh));
    if (now.n >= 2 && g.p.n >= 2 && g.p.dist > 0) {
      g.s.w = Math.min(0.9, Math.max(0.06, g.w * (now.dist / g.p.dist)));
      g.s.rot = g.rot + (now.ang - g.p.ang);
    }
    placeSticker(g.s);
  });
  const endPointer = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    startGesture();
  };
  layer.addEventListener('pointerup', endPointer);
  layer.addEventListener('pointercancel', endPointer);

  $('#sticker-tools').addEventListener('click', (e) => {
    const act = e.target.closest('button') && e.target.closest('button').dataset.act;
    if (!act || !selected) return;
    const s = selected;
    if (act === 'smaller') s.w = Math.max(0.06, s.w * 0.85);
    if (act === 'bigger') s.w = Math.min(0.9, s.w * 1.18);
    if (act === 'left') s.rot -= 15;
    if (act === 'right') s.rot += 15;
    if (act === 'delete') { removeSticker(s); return; }
    placeSticker(s);
  });

  /* 인쇄용 최종 그림: 카드 + 스티커 (누르는 순간 바로 만들 수 있게 동기식) */
  function buildFinalBlob() {
    const base = deco.base;
    if (!base) return state.cardBlob;
    if (!state.stickers.length) return state.cardBlob;
    const c = document.createElement('canvas');
    c.width = base.width;
    c.height = base.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(base, 0, 0);
    for (const s of state.stickers) {
      if (!s.img || !s.img.naturalWidth) continue;
      const w = s.w * c.width;
      const h = w * s.aspect;
      ctx.save();
      ctx.translate(s.x * c.width, s.y * c.height);
      ctx.rotate((s.rot * Math.PI) / 180);
      ctx.drawImage(s.img, -w / 2, -h / 2, w, h);
      ctx.restore();
    }
    const url = c.toDataURL('image/jpeg', 0.93);
    return b64ToBlob(url.slice(url.indexOf(',') + 1), 'image/jpeg');
  }

  /* ── 선생님 설정: AI 스티커 팩 ── */
  let stickerAdminUrls = [];
  async function renderStickerAdmin() {
    stickerAdminUrls.forEach((u) => URL.revokeObjectURL(u));
    stickerAdminUrls = [];
    const grid = $('#sticker-admin');
    grid.textContent = '';
    for (const p of PACKS) {
      const tile = document.createElement('div');
      tile.className = 'frame-tile';
      const thumb = document.createElement('div');
      thumb.className = 'st-thumb';
      const nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = `${p.emoji || ''} ${p.name}`;
      const cnt = document.createElement('span');
      cnt.className = 'small muted';
      const row = document.createElement('div');
      row.className = 'row tight';
      const make = document.createElement('button');
      make.className = 'pill small';
      make.type = 'button';
      const redo = document.createElement('button');
      redo.className = 'pill small';
      redo.type = 'button';
      redo.textContent = '다시';
      tile.append(thumb, nm, cnt, row);
      grid.append(tile);
      const items = await getPack(p.id);
      cnt.textContent = items.length ? `${items.length}개` : '아직 없음';
      make.textContent = items.length ? '+ 더 만들기' : '만들기';
      row.append(make);
      if (items.length) row.append(redo);
      for (const it of items.slice(0, 6)) {
        const u = URL.createObjectURL(it.blob);
        stickerAdminUrls.push(u);
        const im = document.createElement('img');
        im.src = u;
        im.alt = '';
        thumb.append(im);
      }
      if (!items.length) thumb.textContent = p.emoji || '⭐';
      make.addEventListener('click', () => drawStickersFromSettings(p, make, false));
      redo.addEventListener('click', () => drawStickersFromSettings(p, redo, true));
    }
  }

  async function drawStickersFromSettings(pack, btn, replace) {
    if (!collectSettings()) return;
    if (!settings.apiKey) { toast('API 키를 먼저 넣어 주세요.'); return; }
    btn.disabled = true;
    btn.textContent = '그리는 중…';
    try {
      await generateStickerSheet(pack, { replace });
      await renderStickerAdmin();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = '다시 시도';
      toast(err instanceof FriendlyError ? `${err.message} ${err.detail || ''}` : '스티커를 그리지 못했어요.', 5000);
    }
    renderUsage();
  }

  $('#btn-stickers-all').addEventListener('click', async () => {
    if (!collectSettings()) return;
    if (!settings.apiKey) { toast('API 키를 먼저 넣어 주세요.'); return; }
    const out = $('#stickers-progress');
    const btn = $('#btn-stickers-all');
    const missing = [];
    for (const p of PACKS) if (!(await getPack(p.id)).length) missing.push(p);
    if (!missing.length) { out.textContent = '✅ 모든 스티커 팩이 준비되어 있어요.'; return; }
    btn.disabled = true;
    let failed = 0;
    let stop = false;
    for (let i = 0; i < missing.length && !stop; i++) {
      const p = missing[i];
      out.textContent = `${p.emoji} ${p.name} 그리는 중… (${i + 1}/${missing.length})`;
      try { await generateStickerSheet(p); } catch (err) {
        failed += 1;
        if (err instanceof FriendlyError && !err.retry) { out.textContent = `❌ ${err.message} ${err.detail || ''}`; stop = true; }
      }
      await renderStickerAdmin();
      renderUsage();
    }
    btn.disabled = false;
    if (!stop) out.textContent = failed ? `⚠️ ${failed}개는 그리지 못했어요. 다시 눌러 주세요.` : '✅ 스티커 팩을 모두 만들었어요!';
  });

  /* ── 선생님 설정: 꾸미기 배경 미리 만들기 ── */
  let frameAdminUrls = [];
  async function renderFrameAdmin() {
    frameAdminUrls.forEach((u) => URL.revokeObjectURL(u));
    frameAdminUrls = [];
    const grid = $('#frame-admin');
    grid.textContent = '';
    for (const t of THEMES) {
      const tile = document.createElement('div');
      tile.className = 'frame-tile';
      const thumb = document.createElement('div');
      thumb.className = 'ft-thumb';
      thumb.style.setProperty('--c', t.color || '#eee');
      thumb.textContent = t.emoji || '✨';
      const nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = t.name;
      const btn = document.createElement('button');
      btn.className = 'pill small';
      btn.type = 'button';
      btn.textContent = '그리기';
      btn.addEventListener('click', () => drawFrameFromSettings(t, btn));
      tile.append(thumb, nm, btn);
      grid.append(tile);
      const blob = await getFrame(t.id);
      if (blob) {
        const url = URL.createObjectURL(blob);
        frameAdminUrls.push(url);
        const img = document.createElement('img');
        img.src = url;
        img.alt = t.name;
        thumb.textContent = '';
        thumb.append(img);
        btn.textContent = '다시 그리기';
      }
    }
  }

  async function drawFrameFromSettings(theme, btn) {
    if (!collectSettings()) return;
    if (!settings.apiKey) { toast('API 키를 먼저 넣어 주세요.'); return; }
    btn.disabled = true;
    btn.textContent = '그리는 중…';
    try {
      await generateFrame(theme);
      await renderFrameAdmin();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = '다시 시도';
      toast(err instanceof FriendlyError ? `${err.message} ${err.detail || ''}` : '배경을 그리지 못했어요.', 5000);
    }
    renderUsage();
  }

  $('#btn-frames-all').addEventListener('click', async () => {
    if (!collectSettings()) return;
    if (!settings.apiKey) { toast('API 키를 먼저 넣어 주세요.'); return; }
    const out = $('#frames-progress');
    const btn = $('#btn-frames-all');
    const missing = [];
    for (const t of THEMES) if (!(await getFrame(t.id))) missing.push(t);
    if (!missing.length) { out.textContent = '✅ 모든 배경이 준비되어 있어요.'; return; }
    btn.disabled = true;
    let done = 0;
    let failed = 0;
    for (const t of missing) {
      out.textContent = `${t.emoji} ${t.name} 그리는 중… (${done + 1}/${missing.length})`;
      try { await generateFrame(t); } catch (err) {
        failed += 1;
        if (err instanceof FriendlyError && !err.retry) { out.textContent = `❌ ${err.message} ${err.detail || ''}`; break; }
      }
      done += 1;
      await renderFrameAdmin();
      renderUsage();
    }
    btn.disabled = false;
    if (!out.textContent.startsWith('❌')) out.textContent = failed ? `⚠️ ${failed}개는 그리지 못했어요. 다시 눌러 주세요.` : '✅ 배경을 모두 만들었어요!';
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
    $('#set-paper').value = settings.paper;
    $('#set-printmode').value = settings.printMode;
    $('#frames-progress').textContent = '';
    renderFrameAdmin();
    renderStickerAdmin();
    $('#stickers-progress').textContent = '';
    $('#key-test-result').textContent = '';
    $('#key-test-result').className = 'small';
    renderUsage();
    show('settings');
  }

  function renderUsage() {
    const u = getUsage();
    $('#usage-text').textContent = `오늘 ${u.count}번 변신했어요 (하루 최대 ${settings.dailyLimit}번) · 꾸미기 배경 ${u.frames}장 · 스티커 시트 ${u.stickers}장 그림` +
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
      paper: $('#set-paper').value,
      printMode: $('#set-printmode').value,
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
    writeJSON(USAGE_KEY, { date: todayStr(), count: 0, frames: 0, stickers: 0, tokens: 0 });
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
