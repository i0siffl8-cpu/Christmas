(function () {
  let state = null;
  let mode = 'detecting'; // 'local' | 'web'
  let lastSoundId = 0;
  let lastScoreFxId = 0;
  let audioUnlocked = false;
  let lastTickSecond = -1;
  let timeoutPlayedForQ = '';

  // MQTT over WSS (works across countries, mobile 4G/5G & hotel Wi-Fi) + BroadcastChannel
  let mqttClient = null;
  let currentRoomId = '';
  let bc = null;

  const SOUND_NAMES = [
    'intro', 'select', 'tick', 'timeout', 'correct',
    'wrong', 'answer_reveal', 'round', 'bell', 'applause', 'finale'
  ];

  const sfxAudio = {};
  for (const name of SOUND_NAMES) {
    const a = new Audio('./sounds/' + name + '.mp3');
    a.preload = 'auto';
    sfxAudio[name] = a;
  }

  const BGM_TRACKS = [
    { file: './sounds/bgm_hot_swing.mp3', title: 'Hot Swing (Биг-бэнд джаз)' },
    { file: './sounds/bgm_jazz_shuffle.mp3', title: 'George Street Shuffle (Быстрый джаз)' },
    { file: './sounds/bgm_funkorama.mp3', title: 'Funkorama (Фанк)' },
    { file: './sounds/bgm_angels.mp3', title: 'Ангелов к нам весть дошла' },
    { file: './sounds/bgm_housetop.mp3', title: 'Up on a Housetop (Быстрый гимн)' },
    { file: './sounds/bgm_christmas_dance.mp3', title: 'Рождественский грув' }
  ];

  let currentTrackIndex = 0;
  const bgmAudio = new Audio(BGM_TRACKS[0].file);
  bgmAudio.loop = false;
  bgmAudio.preload = 'auto';
  bgmAudio.volume = 0.25;
  bgmAudio.addEventListener('ended', () => {
    const nextIdx = (currentTrackIndex + 1) % BGM_TRACKS.length;
    sendAction({ type: 'set_audio', bgmTrackIndex: nextIdx });
  });

  let duckTimer = null;

  function unlockAudio(forcePlayBgm) {
    audioUnlocked = true;
    if (forcePlayBgm && (!state || state.bgmEnabled)) {
      bgmAudio.volume = Math.max(0, Math.min(1, state ? (state.bgmVolume ?? 0.38) : 0.38));
      bgmAudio.play().catch(() => {});
    } else {
      syncBgm();
    }
  }

  function syncBgm() {
    if (!state) return;
    const desiredIdx = ((state.bgmTrackIndex ?? 0) % BGM_TRACKS.length + BGM_TRACKS.length) % BGM_TRACKS.length;
    if (desiredIdx !== currentTrackIndex) {
      currentTrackIndex = desiredIdx;
      bgmAudio.src = BGM_TRACKS[currentTrackIndex].file;
      bgmAudio.load();
    }
    const targetVol = state.bgmEnabled ? (state.bgmVolume ?? 0.38) : 0;
    bgmAudio.volume = Math.max(0, Math.min(1, targetVol));
    if (state.bgmEnabled && state.view !== 'splash') {
      if (bgmAudio.paused) {
        bgmAudio.play().catch(() => {});
      }
    } else {
      if (!bgmAudio.paused) bgmAudio.pause();
    }
  }

  let activeSfx = null;

  function playSfx(name) {
    if (!name) return;
    if (name === '__stop__') {
      if (activeSfx) {
        try { activeSfx.pause(); activeSfx.currentTime = 0; } catch (e) {}
        activeSfx = null;
      }
      return;
    }
    if (!sfxAudio[name]) return;
    const vol = state ? (state.sfxVolume ?? 0.9) : 0.9;
    try {
      if (name !== 'tick' && activeSfx) {
        try { activeSfx.pause(); activeSfx.currentTime = 0; } catch (e) {}
      }
      const a = sfxAudio[name].cloneNode();
      a.volume = Math.max(0, Math.min(1, vol));
      if (name !== 'tick') activeSfx = a;
      a.play().catch(() => {});
      if (name !== 'tick' && !bgmAudio.paused && state && state.bgmEnabled) {
        const baseVol = state.bgmVolume ?? 0.38;
        bgmAudio.volume = baseVol * 0.28;
        clearTimeout(duckTimer);
        duckTimer = setTimeout(() => {
          if (state && state.bgmEnabled) bgmAudio.volume = state.bgmVolume ?? 0.38;
        }, name === 'finale' ? 5000 : 1800);
      }
    } catch (e) {}
  }

  function broadcastWebState() {
    if (!state) return;
    const msg = { type: 'state', state };
    if (mqttClient && mqttClient.connected && currentRoomId) {
      try {
        mqttClient.publish(`xmas-sigame-2026/${currentRoomId}/state`, JSON.stringify(state), { retain: true, qos: 0 });
      } catch (e) {}
    }
    if (bc) {
      try { bc.postMessage(msg); } catch (e) {}
    }
  }

  const EDIT_ACTIONS = new Set(['edit_question', 'add_question', 'delete_question', 'rename_theme', 'add_theme', 'delete_theme', 'load_package']);

  async function sendAction(payload) {
    if (mode === 'local') {
      try {
        await fetch('./api/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      } catch (e) {}
    } else if (mode === 'web' && state) {
      applyGameAction(state, payload);
      if (EDIT_ACTIONS.has(payload?.type)) {
        try {
          localStorage.setItem('xmas_si_custom_pkg_v2', JSON.stringify({
            packageName: state.packageName,
            packageAuthor: state.packageAuthor,
            rounds: state.rounds
          }));
        } catch (e) {}
      }
      renderAll();
      broadcastWebState();
    }
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  const sparks = [];

  function spawnScoreBurst(el, isPos) {
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const count = isPos ? 46 : 24;
    for (let i = 0; i < count; i++) {
      const angle = isPos
        ? (-Math.PI * 0.95 + Math.random() * Math.PI * 1.9)
        : (Math.PI * 0.15 + Math.random() * Math.PI * 0.7);
      const speed = isPos ? (2.5 + Math.random() * 7.5) : (1.5 + Math.random() * 4.5);
      sparks.push({
        x: cx + (Math.random() - 0.5) * rect.width * 0.6,
        y: cy + (Math.random() - 0.5) * rect.height * 0.35,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (isPos ? 2.8 : 0.4),
        r: isPos ? (2.5 + Math.random() * 4.2) : (2.0 + Math.random() * 3.0),
        life: 1.0,
        decay: 0.014 + Math.random() * 0.016,
        color: isPos
          ? (Math.random() < 0.55 ? '#ffe49e' : (Math.random() < 0.65 ? '#5cf2a0' : '#ffffff'))
          : (Math.random() < 0.65 ? '#ff5c6c' : '#ff9f68')
      });
    }
  }

  function animateCounter(valEl, fromVal, toVal) {
    const start = performance.now();
    const dur = 520;
    function step(now) {
      const p = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      valEl.textContent = Math.round(fromVal + (toVal - fromVal) * eased);
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  let screenFxTimer = null;

  function triggerFullScreenScoreFx(delta) {
    const isPos = delta >= 0;
    const overlay = document.getElementById('screen-fx-overlay');
    const badge = document.getElementById('screen-fx-badge');
    const qCard = document.querySelector('.question-card');

    if (overlay && badge) {
      overlay.classList.remove('fx-pos', 'fx-neg');
      void overlay.offsetWidth;
      badge.textContent = (isPos ? '+' : '') + delta;
      overlay.classList.add(isPos ? 'fx-pos' : 'fx-neg');
    }

    if (qCard) {
      qCard.classList.remove('stage-fx-pos', 'stage-fx-neg');
      void qCard.offsetWidth;
      qCard.classList.add(isPos ? 'stage-fx-pos' : 'stage-fx-neg');
    }

    // Полноэкранный фейерверк искр с двух сторон
    const sideCount = isPos ? 55 : 32;
    for (let side = 0; side < 2; side++) {
      const originX = side === 0 ? W * 0.08 : W * 0.92;
      const originY = isPos ? H * 0.72 : H * 0.35;
      for (let i = 0; i < sideCount; i++) {
        const dir = side === 0 ? 1 : -1;
        sparks.push({
          x: originX + (Math.random() - 0.5) * 40,
          y: originY + (Math.random() - 0.5) * 80,
          vx: dir * (3.5 + Math.random() * 11.5),
          vy: isPos ? (-5.5 - Math.random() * 11.5) : (1.0 + Math.random() * 6.0),
          r: isPos ? (3.0 + Math.random() * 5.0) : (2.2 + Math.random() * 3.8),
          life: 1.0,
          decay: 0.011 + Math.random() * 0.014,
          color: isPos
            ? (Math.random() < 0.5 ? '#ffe49e' : (Math.random() < 0.65 ? '#5cf2a0' : '#ffffff'))
            : (Math.random() < 0.7 ? '#ff4d60' : '#ff9854')
        });
      }
    }

    clearTimeout(screenFxTimer);
    screenFxTimer = setTimeout(() => {
      if (overlay) overlay.classList.remove('fx-pos', 'fx-neg');
      if (qCard) qCard.classList.remove('stage-fx-pos', 'stage-fx-neg');
    }, 1550);
  }

  function renderScores(containerId) {
    const el = document.getElementById(containerId);
    if (!el || !state) return;
    el.style.display = 'flex';
    const fx = state.lastScoreFx;
    const showFx = fx && fx.id !== lastScoreFxId && (Date.now() - fx.ts < 3500);

    el.innerHTML = '';
    if (state.participantMode === 'hall') {
      const card = document.createElement('div');
      const isTarget = showFx && fx.participantId === '__hall__';
      card.className = 'score-card leader' + (isTarget ? (fx.delta >= 0 ? ' fx-pos' : ' fx-neg') : '');
      const curScore = state.hallScore || 0;
      card.innerHTML = `<div class="score-name">${escapeHtml(state.hallName || 'Общий счёт зала')}</div><div class="score-value">${curScore}</div>`;
      if (isTarget) {
        const pop = document.createElement('div');
        pop.className = 'score-delta-pop ' + (fx.delta >= 0 ? 'pos' : 'neg');
        pop.textContent = (fx.delta >= 0 ? '+' : '') + fx.delta;
        card.appendChild(pop);
        animateCounter(card.querySelector('.score-value'), curScore - fx.delta, curScore);
      }
      el.appendChild(card);
      if (isTarget) {
        requestAnimationFrame(() => spawnScoreBurst(card, fx.delta >= 0));
        triggerFullScreenScoreFx(fx.delta);
      }
      if (showFx) lastScoreFxId = fx.id;
      return;
    }

    const maxScore = Math.max(...state.participants.map(p => p.score), 1);

    for (const p of state.participants) {
      const card = document.createElement('div');
      const isTarget = showFx && fx.participantId === p.id;
      card.className = 'score-card'
        + (p.score > 0 && p.score === maxScore ? ' leader' : '')
        + (isTarget ? (fx.delta >= 0 ? ' fx-pos' : ' fx-neg') : '');
      card.innerHTML = `<div class="score-name">${escapeHtml(p.name)}</div><div class="score-value">${p.score}</div>`;
      if (isTarget) {
        const pop = document.createElement('div');
        pop.className = 'score-delta-pop ' + (fx.delta >= 0 ? 'pos' : 'neg');
        pop.textContent = (fx.delta >= 0 ? '+' : '') + fx.delta;
        card.appendChild(pop);
        animateCounter(card.querySelector('.score-value'), p.score - fx.delta, p.score);
        requestAnimationFrame(() => spawnScoreBurst(card, fx.delta >= 0));
        triggerFullScreenScoreFx(fx.delta);
      }
      el.appendChild(card);
    }
    if (showFx) lastScoreFxId = fx.id;
  }

  function renderBoard() {
    const round = state.rounds[state.roundIndex];
    document.getElementById('board-round-title').textContent = round ? round.name : '';

    const grid = document.getElementById('board-grid');
    grid.innerHTML = '';
    if (!round) return;

    const playedSet = new Set(state.played || []);
    round.themes.forEach((theme, tIdx) => {
      const row = document.createElement('div');
      row.className = 'theme-row';

      const nameCell = document.createElement('div');
      nameCell.className = 'theme-name-cell';
      nameCell.textContent = theme.name;
      row.appendChild(nameCell);

      const qWrap = document.createElement('div');
      qWrap.className = 'questions-cells';
      qWrap.style.gridTemplateColumns = `repeat(${Math.max(1, theme.questions.length)}, 1fr)`;

      theme.questions.forEach((q, qIdx) => {
        const key = `${state.roundIndex}-${tIdx}-${qIdx}`;
        const isPlayed = playedSet.has(key);
        const btn = document.createElement('button');
        btn.className = 'q-cell' + (isPlayed ? ' played' : '');
        btn.textContent = q.price;
        btn.disabled = isPlayed;
        btn.onclick = () => {
          unlockAudio();
          sendAction({ type: 'open_question', roundIndex: state.roundIndex, themeIndex: tIdx, questionIndex: qIdx });
        };
        qWrap.appendChild(btn);
      });

      row.appendChild(qWrap);
      grid.appendChild(row);
    });

    renderScores('board-scores');
  }

  function renderQuestion() {
    const aq = state.activeQuestion;
    if (!aq) return;
    const round = state.rounds[aq.roundIndex];
    const theme = round?.themes[aq.themeIndex];
    const q = theme?.questions[aq.questionIndex];
    if (!q) return;

    document.getElementById('q-round-title').textContent = round.name;
    document.getElementById('q-theme-name').textContent = theme.name;
    document.getElementById('q-price').textContent = q.price;
    const qTextEl = document.getElementById('q-text');
    const txt = q.text || '';
    qTextEl.textContent = txt;
    qTextEl.className = 'q-text ' + (
      txt.length <= 45 ? 'size-xl' :
      txt.length <= 105 ? 'size-lg' :
      txt.length <= 180 ? 'size-md' : 'size-sm'
    );

    const qCard = document.querySelector('.question-card');
    const aStr = q.answer || '';
    if (qCard) {
      qCard.classList.toggle('has-answer', Boolean(state.answerRevealed));
      qCard.classList.toggle('has-long-answer', Boolean(state.answerRevealed && aStr.length > 60));
    }

    const mediaEl = document.getElementById('q-media');
    mediaEl.innerHTML = '';
    if (q.mediaType === 'image' && q.mediaUrl) {
      const img = document.createElement('img');
      img.src = q.mediaUrl;
      mediaEl.appendChild(img);
    } else if (q.mediaType === 'audio' && q.mediaUrl) {
      const aud = document.createElement('audio');
      aud.src = q.mediaUrl;
      aud.controls = true;
      aud.autoplay = true;
      mediaEl.appendChild(aud);
    } else if (q.mediaType === 'video' && q.mediaUrl) {
      const vid = document.createElement('video');
      vid.src = q.mediaUrl;
      vid.controls = true;
      vid.autoplay = true;
      vid.style.maxHeight = '32vh';
      mediaEl.appendChild(vid);
    }

    const ansBox = document.getElementById('answer-box');
    const ansText = document.getElementById('answer-text');
    if (state.answerRevealed) {
      ansBox.style.display = 'block';
      ansText.textContent = aStr;
      ansText.className = 'answer-text' + (aStr.length > 90 ? ' ans-sm' : (aStr.length > 35 ? ' ans-md' : ''));
    } else {
      ansBox.style.display = 'none';
    }

    renderScores('question-scores');
  }

  function renderFinale() {
    const list = document.getElementById('podium-list');
    list.innerHTML = '';
    list.style.display = 'flex';
    if (state.participantMode === 'hall') {
      const row = document.createElement('div');
      row.className = 'podium-row first';
      row.innerHTML = `<span class="podium-rank">🏆</span><span class="podium-name">${escapeHtml(state.hallName || 'Общий счёт зала')}</span><span class="podium-score">${state.hallScore || 0}</span>`;
      list.appendChild(row);
      return;
    }
    const sorted = [...state.participants].sort((a, b) => b.score - a.score);
    const medals = ['🥇', '🥈', '🥉'];
    sorted.forEach((p, idx) => {
      const row = document.createElement('div');
      row.className = 'podium-row' + (idx === 0 ? ' first' : '');
      const rank = idx < 3 ? medals[idx] : `${idx + 1}.`;
      row.innerHTML = `<span class="podium-rank">${rank}</span><span class="podium-name">${escapeHtml(p.name)}</span><span class="podium-score">${p.score}</span>`;
      list.appendChild(row);
    });
  }

  function renderQr() {
    const url = state.primaryHostUrl || new URL('./host.html', location.href).href;
    const splashCanvas = document.getElementById('qr-splash');
    if (splashCanvas) renderQrToCanvas(splashCanvas, url, 152);
    const modalUrl = document.getElementById('qr-modal-url');
    if (modalUrl) modalUrl.textContent = url;
    const openLink = document.getElementById('btn-open-host-tab');
    if (openLink) openLink.href = url;
    const modalCanvas = document.getElementById('qr-modal-canvas');
    if (modalCanvas) renderQrToCanvas(modalCanvas, url, 230);

    const overlay = document.getElementById('qr-overlay');
    if (state.showQrOverlay) overlay.classList.add('open');
    else overlay.classList.remove('open');
  }

  function renderScripture() {
    const scr = state.scripture || { index: 0, slideIndex: 0, customTitle: '', customText: '' };
    const list = window.DEFAULT_SCRIPTURES || [];
    let title = '';
    let text = '';
    let pager = '';

    if (scr.customText) {
      title = scr.customTitle || 'Писание';
      text = scr.customText;
      pager = '';
    } else {
      const item = list[scr.index] || list[0];
      if (item) {
        const sIdx = Math.max(0, Math.min(item.slides.length - 1, scr.slideIndex || 0));
        title = item.title;
        text = item.slides[sIdx] || '';
        pager = item.slides.length > 1 ? `${sIdx + 1} / ${item.slides.length}` : '';
      }
    }

    const scrCard = document.querySelector('.scripture-card');
    if (scrCard) {
      scrCard.style.setProperty('--scr-scale', String(scr.fontScale || 1.15));
    }
    const refTop = document.getElementById('scr-ref-top');
    const titleEl = document.getElementById('scr-title');
    const textEl = document.getElementById('scr-text');
    const pagerEl = document.getElementById('scr-pager');
    if (refTop) refTop.textContent = title;
    if (titleEl) titleEl.textContent = title;
    if (textEl) {
      textEl.textContent = text;
      textEl.className = 'scr-text ' + (text.length <= 160 ? 'scr-lg' : (text.length <= 360 ? 'scr-md' : 'scr-sm'));
    }
    if (pagerEl) pagerEl.textContent = pager;
  }

  function renderAll() {
    if (!state) return;

    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    const target = document.getElementById('view-' + state.view) || document.getElementById('view-board');
    target.classList.add('active');

    const bgmBtn = document.getElementById('btn-toggle-bgm');
    if (bgmBtn) bgmBtn.classList.toggle('active-bgm', Boolean(state.bgmEnabled));

    renderQr();
    if (state.view === 'board') renderBoard();
    else if (state.view === 'question') renderQuestion();
    else if (state.view === 'finale') renderFinale();
    else if (state.view === 'scripture') renderScripture();

    if (state.lastSound && state.lastSound.id !== lastSoundId) {
      const isInitial = lastSoundId === 0 && mode === 'local';
      lastSoundId = state.lastSound.id;
      if (!isInitial) {
        playSfx(state.lastSound.name);
      }
    }

    syncBgm();
  }

  // Smooth timer loop
  function updateTimerLoop() {
    if (state && state.view === 'question' && state.timer) {
      let rem = state.timer.remaining;
      if (state.timer.running) {
        const elapsed = (Date.now() - state.timer.updatedAt) / 1000;
        rem = Math.max(0, state.timer.remaining - elapsed);
      }
      const pct = Math.max(0, Math.min(100, (rem / Math.max(1, state.timer.duration)) * 100));
      const fill = document.getElementById('timer-fill');
      const num = document.getElementById('timer-num');
      if (fill && num) {
        fill.style.width = pct + '%';
        fill.classList.toggle('low', rem <= 5);
        const secInt = Math.ceil(rem);
        num.textContent = String(secInt);

        const qKey = state.activeQuestion ? `${state.activeQuestion.roundIndex}-${state.activeQuestion.themeIndex}-${state.activeQuestion.questionIndex}` : '';
        if (state.timer.running && rem <= 0.05 && timeoutPlayedForQ !== qKey) {
          timeoutPlayedForQ = qKey;
          sendAction({ type: 'timer_pause' });
        }
        if (rem > 1) timeoutPlayedForQ = '';
      }
    }
    requestAnimationFrame(updateTimerLoop);
  }
  requestAnimationFrame(updateTimerLoop);

  // ==================== MODE INITIALIZATION ====================
  function connectLocalSse() {
    const es = new EventSource('./api/events');
    es.onmessage = (e) => {
      try {
        state = JSON.parse(e.data);
        renderAll();
      } catch (err) {}
    };
    es.onerror = () => {
      es.close();
      setTimeout(connectLocalSse, 1800);
    };
  }

  async function startWebMode() {
    mode = 'web';
    let pkg = { packageName: 'Рождество', packageAuthor: 'БШС', rounds: [] };
    try {
      const saved = localStorage.getItem('xmas_si_custom_pkg_v2');
      if (saved) {
        pkg = JSON.parse(saved);
      } else {
        const res = await fetch('./packages/default.json?v=11');
        if (res.ok) pkg = await res.json();
      }
    } catch (e) {
      try {
        const res = await fetch('./packages/default.json?v=11');
        if (res.ok) pkg = await res.json();
      } catch (e2) {}
    }

    state = createInitialState(pkg);

    let roomId = sessionStorage.getItem('xmas_si_room_code');
    if (!roomId || !/^\d{4}$/.test(roomId)) {
      roomId = String(1000 + Math.floor(Math.random() * 9000));
      sessionStorage.setItem('xmas_si_room_code', roomId);
    }
    currentRoomId = roomId;

    const codeEl = document.getElementById('qr-room-code');
    if (codeEl) codeEl.textContent = roomId;

    const hostUrl = new URL('./host.html?room=' + encodeURIComponent(roomId), location.href).href;
    state.primaryHostUrl = hostUrl;
    state.hostUrls = [hostUrl];
    renderAll();

    // Same-browser tab sync fallback
    try {
      bc = new BroadcastChannel('xmas-si-' + roomId);
      bc.onmessage = (ev) => {
        const msg = ev.data;
        if (msg?.type === 'hello') bc.postMessage({ type: 'state', state });
        else if (msg?.type === 'action') sendAction(msg.payload);
      };
    } catch (e) {}

    // MQTT over WSS (works reliably worldwide across any Wi-Fi / 4G / NAT)
    if (typeof mqtt !== 'undefined') {
      const actionTopic = `xmas-sigame-2026/${roomId}/action`;
      const helloTopic = `xmas-sigame-2026/${roomId}/hello`;
      mqttClient = mqtt.connect('wss://broker.emqx.io:8084/mqtt', {
        clientId: 'xmas_proj_' + roomId + '_' + Math.random().toString(16).slice(2, 8),
        clean: true,
        reconnectPeriod: 2000,
        connectTimeout: 10000
      });
      mqttClient.on('connect', () => {
        mqttClient.subscribe([actionTopic, helloTopic]);
        broadcastWebState();
      });
      mqttClient.on('message', (topic, payload) => {
        try {
          if (topic === helloTopic) {
            broadcastWebState();
          } else if (topic === actionTopic) {
            const act = JSON.parse(payload.toString());
            if (act && act.type) sendAction(act);
          }
        } catch (e) {}
      });
    }
  }

  async function init() {
    const isLocalHost = /^(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname);
    if (isLocalHost) {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 1200);
        const res = await fetch('./api/state', { signal: ctrl.signal });
        clearTimeout(t);
        const ct = res.headers.get('content-type') || '';
        if (res.ok && ct.includes('application/json')) {
          mode = 'local';
          state = await res.json();
          renderAll();
          connectLocalSse();
          return;
        }
      } catch (e) {}
    }
    startWebMode();
  }
  init();

  // Button bindings
  document.getElementById('btn-start-game').onclick = () => {
    unlockAudio(false);
    toggleFullscreen();
    sendAction({ type: 'start_game' });
  };
  document.getElementById('btn-splash-qr').onclick = () => sendAction({ type: 'toggle_qr', show: true });
  document.getElementById('btn-toggle-qr').onclick = () => sendAction({ type: 'toggle_qr' });
  document.getElementById('btn-close-qr').onclick = () => sendAction({ type: 'toggle_qr', show: false });
  document.getElementById('btn-copy-qr-url').onclick = () => {
    const url = (state && state.primaryHostUrl) || new URL('./host.html', location.href).href;
    const btn = document.getElementById('btn-copy-qr-url');
    const done = () => {
      btn.textContent = '✓ Скопировано!';
      setTimeout(() => { btn.textContent = '📋 Скопировать ссылку'; }, 2000);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done).catch(() => { prompt('Скопируйте ссылку:', url); });
    } else {
      prompt('Скопируйте ссылку:', url);
    }
  };
  document.getElementById('btn-toggle-bgm').onclick = () => {
    const willEnable = !(state && state.bgmEnabled);
    if (willEnable) unlockAudio(true);
    else bgmAudio.pause();
    sendAction({ type: 'set_audio', bgmEnabled: willEnable });
  };
  document.getElementById('btn-fullscreen').onclick = toggleFullscreen;
  document.getElementById('btn-q-fullscreen').onclick = toggleFullscreen;
  document.getElementById('btn-finale-fs').onclick = toggleFullscreen;
  document.getElementById('btn-q-back').onclick = () => sendAction({ type: 'close_question', markPlayed: true });
  document.getElementById('btn-finale-board').onclick = () => sendAction({ type: 'set_view', view: 'board' });
  document.getElementById('btn-scr-back').onclick = () => sendAction({ type: 'hide_scripture' });
  document.getElementById('btn-scr-fs').onclick = toggleFullscreen;
  document.getElementById('btn-scr-prev').onclick = () => stepScripture(-1);
  document.getElementById('btn-scr-next').onclick = () => stepScripture(1);

  function stepScripture(dir) {
    if (!state || !state.scripture) return;
    const list = window.DEFAULT_SCRIPTURES || [];
    const item = list[state.scripture.index] || list[0];
    if (!item) return;
    const next = Math.max(0, Math.min(item.slides.length - 1, (state.scripture.slideIndex || 0) + dir));
    sendAction({ type: 'show_scripture', index: state.scripture.index, slideIndex: next });
  }

  window.addEventListener('keydown', (e) => {
    if (!state) return;
    if (state.view === 'scripture') {
      if (e.code === 'ArrowRight' || e.code === 'Space') { e.preventDefault(); stepScripture(1); }
      else if (e.code === 'ArrowLeft') { e.preventDefault(); stepScripture(-1); }
      else if (e.code === 'Escape') { sendAction({ type: 'hide_scripture' }); }
      return;
    }
    if (state.view === 'question') {
      if (e.code === 'Space') {
        e.preventDefault();
        sendAction({ type: state.timer.running ? 'timer_pause' : 'timer_start' });
      } else if (e.code === 'Enter') {
        e.preventDefault();
        sendAction({ type: 'reveal_answer', revealed: !state.answerRevealed });
      } else if (e.code === 'Escape') {
        sendAction({ type: 'close_question', markPlayed: true });
      }
    }
  });

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ==================== WARM BOKEH & SOFT SNOW CANVAS ====================
  const canvas = document.getElementById('snow-canvas');
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0;
  const flakes = [];
  const bokeh = [];

  function resize() {
    W = canvas.width = window.innerWidth;
    H = canvas.height = window.innerHeight;
  }
  window.addEventListener('resize', resize);
  resize();

  for (let i = 0; i < 24; i++) {
    bokeh.push({
      x: Math.random() * W,
      y: Math.random() * H,
      r: 22 + Math.random() * 54,
      vy: -0.08 - Math.random() * 0.14,
      vx: (Math.random() - 0.5) * 0.12,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.03 + Math.random() * 0.055
    });
  }

  for (let i = 0; i < 55; i++) {
    flakes.push({
      x: Math.random() * W,
      y: Math.random() * H,
      r: 1.0 + Math.random() * 2.4,
      vy: 0.28 + Math.random() * 0.65,
      vx: (Math.random() - 0.5) * 0.3,
      phase: Math.random() * Math.PI * 2,
      warm: Math.random() < 0.3,
      alpha: 0.22 + Math.random() * 0.42
    });
  }

  function drawSnow() {
    ctx.clearRect(0, 0, W, H);
    const isFinale = state && state.view === 'finale';

    // Warm soft bokeh lights
    for (const b of bokeh) {
      b.phase += 0.008;
      b.y += b.vy;
      b.x += b.vx + Math.sin(b.phase) * 0.1;
      if (b.y < -b.r * 2) { b.y = H + b.r; b.x = Math.random() * W; }
      const pulse = 0.75 + 0.25 * Math.sin(b.phase * 2);
      const grad = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
      grad.addColorStop(0, `rgba(255, 206, 118, ${b.alpha * pulse * 1.4})`);
      grad.addColorStop(0.55, `rgba(235, 148, 66, ${b.alpha * pulse * 0.5})`);
      grad.addColorStop(1, 'rgba(235, 148, 66, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Soft snow & warm embers
    for (const f of flakes) {
      f.phase += 0.01;
      f.y += f.vy * (isFinale ? 1.2 : 1);
      f.x += f.vx + Math.sin(f.phase) * 0.28;
      if (f.y > H + 10) { f.y = -10; f.x = Math.random() * W; }
      if (f.x > W + 10) f.x = -10;
      if (f.x < -10) f.x = W + 10;

      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      if (f.warm || isFinale) {
        const twinkle = 0.6 + 0.4 * Math.sin(f.phase * 2.5);
        ctx.fillStyle = `rgba(255, 214, 134, ${f.alpha * twinkle})`;
      } else {
        ctx.fillStyle = `rgba(255, 245, 228, ${f.alpha})`;
      }
      ctx.fill();
    }

    // Score celebration sparks
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.x += s.vx;
      s.y += s.vy;
      s.vy += 0.14;
      s.vx *= 0.985;
      s.life -= s.decay;
      if (s.life <= 0) {
        sparks.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = Math.max(0, s.life);
      ctx.fillStyle = s.color;
      ctx.shadowColor = s.color;
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r * (0.5 + 0.5 * s.life), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    requestAnimationFrame(drawSnow);
  }
  requestAnimationFrame(drawSnow);
})();
