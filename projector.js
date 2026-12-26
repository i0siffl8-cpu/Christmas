(function () {
  let state = null;
  let mode = 'detecting'; // 'local' | 'web'
  let lastSoundId = 0;
  let lastScoreFxId = 0;
  let audioUnlocked = false;
  let lastTickSecond = -1;
  let timeoutPlayedForQ = '';

  // WebRTC PeerJS connections (for GitHub Pages / static web mode)
  let peer = null;
  let peerConns = [];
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
    { file: './sounds/bgm_funkorama.mp3', title: 'Funkorama (Фанк)' }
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
    document.getElementById('audio-unlock-banner').style.display = 'none';
    if (forcePlayBgm && (!state || state.bgmEnabled)) {
      bgmAudio.volume = Math.max(0, Math.min(1, state ? (state.bgmVolume ?? 0.38) : 0.38));
      bgmAudio.play().catch(() => {
        document.getElementById('audio-unlock-banner').style.display = 'block';
      });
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
        bgmAudio.play().catch(() => {
          document.getElementById('audio-unlock-banner').style.display = 'block';
        });
      }
    } else {
      if (!bgmAudio.paused) bgmAudio.pause();
    }
  }

  let activeSfx = null;

  function playSfx(name) {
    if (!name || !sfxAudio[name]) return;
    const vol = state ? (state.sfxVolume ?? 0.9) : 0.9;
    try {
      if (name !== 'tick' && activeSfx) {
        try { activeSfx.pause(); activeSfx.currentTime = 0; } catch (e) {}
      }
      const a = sfxAudio[name].cloneNode();
      a.volume = Math.max(0, Math.min(1, vol));
      if (name !== 'tick') activeSfx = a;
      a.play().catch(() => {
        document.getElementById('audio-unlock-banner').style.display = 'block';
      });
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
    peerConns = peerConns.filter(c => c && c.open);
    for (const c of peerConns) {
      try { c.send(msg); } catch (e) {}
    }
    if (bc) {
      try { bc.postMessage(msg); } catch (e) {}
    }
  }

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

  function renderScores(containerId) {
    const el = document.getElementById(containerId);
    if (!el || !state) return;
    const maxScore = Math.max(...state.participants.map(p => p.score), 1);
    const fx = state.lastScoreFx;
    const showFx = fx && fx.id !== lastScoreFxId && (Date.now() - fx.ts < 3500);

    el.innerHTML = '';
    for (const p of state.participants) {
      const card = document.createElement('div');
      card.className = 'score-card' + (p.score > 0 && p.score === maxScore ? ' leader' : '');
      const icon = p.score > 0 && p.score === maxScore ? '👑 ' : (state.participantMode === 'players' ? '⭐ ' : '🎄 ');
      card.innerHTML = `<div class="score-name">${icon}${escapeHtml(p.name)}</div><div class="score-value">${p.score}</div>`;
      if (showFx && fx.participantId === p.id) {
        const pop = document.createElement('div');
        pop.className = 'score-delta-pop ' + (fx.delta >= 0 ? 'pos' : 'neg');
        pop.textContent = (fx.delta >= 0 ? '+' : '') + fx.delta;
        card.appendChild(pop);
      }
      el.appendChild(card);
    }
    if (showFx) lastScoreFxId = fx.id;
  }

  function renderBoard() {
    const round = state.rounds[state.roundIndex];
    document.getElementById('board-round-title').textContent = round ? round.name : 'Табло';
    document.getElementById('board-pkg-name').textContent = state.packageName || 'Рождество';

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
    if (qCard) qCard.classList.toggle('has-answer', Boolean(state.answerRevealed));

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
      const aStr = q.answer || '';
      ansText.textContent = aStr;
      ansText.className = 'answer-text' + (aStr.length > 90 ? ' ans-sm' : (aStr.length > 45 ? ' ans-md' : ''));
    } else {
      ansBox.style.display = 'none';
    }

    renderScores('question-scores');
  }

  function renderFinale() {
    const list = document.getElementById('podium-list');
    list.innerHTML = '';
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
    document.getElementById('qr-splash-url').textContent = url;
    document.getElementById('qr-modal-url').textContent = url;
    renderQrToCanvas(document.getElementById('qr-splash'), url, 176);
    renderQrToCanvas(document.getElementById('qr-modal-canvas'), url, 230);

    const overlay = document.getElementById('qr-overlay');
    if (state.showQrOverlay) overlay.classList.add('open');
    else overlay.classList.remove('open');
  }

  function renderAll() {
    if (!state) return;

    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    const target = document.getElementById('view-' + state.view) || document.getElementById('view-board');
    target.classList.add('active');

    document.getElementById('splash-pkg').textContent =
      'Пакет: «' + (state.packageName || 'Рождество') + '»' + (state.packageAuthor ? ' • ' + state.packageAuthor : '');

    const bgmBtn = document.getElementById('btn-toggle-bgm');
    if (bgmBtn) bgmBtn.textContent = state.bgmEnabled ? '🎵 Музыка: Вкл' : '🔇 Музыка: Выкл';

    renderQr();
    if (state.view === 'board') renderBoard();
    else if (state.view === 'question') renderQuestion();
    else if (state.view === 'finale') renderFinale();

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
        num.textContent = secInt + ' с';

        const qKey = state.activeQuestion ? `${state.activeQuestion.roundIndex}-${state.activeQuestion.themeIndex}-${state.activeQuestion.questionIndex}` : '';
        if (state.timer.running && secInt <= 5 && secInt >= 1 && secInt !== lastTickSecond) {
          lastTickSecond = secInt;
          playSfx('tick');
        }
        if (state.timer.running && rem <= 0.05 && timeoutPlayedForQ !== qKey) {
          timeoutPlayedForQ = qKey;
          playSfx('timeout');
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
    const statusEl = document.getElementById('peer-status');
    let pkg = { packageName: 'Рождество', packageAuthor: 'БШС', rounds: [] };
    try {
      const res = await fetch('./packages/default.json');
      if (res.ok) pkg = await res.json();
    } catch (e) {}

    state = createInitialState(pkg);

    let roomId = sessionStorage.getItem('xmas_si_room');
    if (!roomId) {
      roomId = 'xmas-' + Math.random().toString(36).slice(2, 8);
      sessionStorage.setItem('xmas_si_room', roomId);
    }

    const hostUrl = new URL('./host.html?room=' + encodeURIComponent(roomId), location.href).href;
    state.primaryHostUrl = hostUrl;
    state.hostUrls = [hostUrl];
    document.getElementById('qr-modal-hint').textContent = 'Работает через интернет (даже если телефон на 4G, а ноутбук на Wi-Fi)';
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

    // PeerJS WebRTC room for phone remote control
    if (typeof Peer !== 'undefined') {
      if (statusEl) statusEl.textContent = 'Подключение канала для телефона...';
      peer = new Peer(roomId, { debug: 0 });
      peer.on('open', () => {
        if (statusEl) statusEl.textContent = '🟢 Готов к подключению телефона';
      });
      peer.on('connection', (conn) => {
        peerConns.push(conn);
        conn.on('open', () => {
          if (statusEl) statusEl.textContent = '📱 Пульт ведущего подключён!';
          conn.send({ type: 'state', state });
        });
        conn.on('data', (msg) => {
          if (msg && msg.type === 'action') {
            sendAction(msg.payload);
          } else if (msg && msg.type === 'hello') {
            conn.send({ type: 'state', state });
          }
        });
        conn.on('close', () => {
          peerConns = peerConns.filter(c => c !== conn);
        });
      });
      peer.on('error', () => {
        if (statusEl) statusEl.textContent = 'Переподключение канала пульта...';
      });
    }
  }

  async function init() {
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
    startWebMode();
  }
  init();

  // Button bindings
  document.getElementById('btn-start-game').onclick = () => {
    unlockAudio(true);
    toggleFullscreen();
    sendAction({ type: 'start_game' });
  };
  document.getElementById('btn-toggle-qr').onclick = () => sendAction({ type: 'toggle_qr' });
  document.getElementById('btn-close-qr').onclick = () => sendAction({ type: 'toggle_qr', show: false });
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
  document.getElementById('audio-unlock-banner').onclick = () => {
    unlockAudio(true);
    playSfx('bell');
  };
  document.addEventListener('pointerdown', () => {
    if (state && state.bgmEnabled && state.view !== 'splash' && bgmAudio.paused) {
      unlockAudio(true);
    }
  });

  window.addEventListener('keydown', (e) => {
    if (!state) return;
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

  // ==================== SNOW & GOLDEN SPARKLES CANVAS ====================
  const canvas = document.getElementById('snow-canvas');
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0;
  const flakes = [];

  function resize() {
    W = canvas.width = window.innerWidth;
    H = canvas.height = window.innerHeight;
  }
  window.addEventListener('resize', resize);
  resize();

  for (let i = 0; i < 85; i++) {
    flakes.push({
      x: Math.random() * W,
      y: Math.random() * H,
      r: 1.2 + Math.random() * 3.0,
      vy: 0.35 + Math.random() * 0.85,
      vx: (Math.random() - 0.5) * 0.4,
      phase: Math.random() * Math.PI * 2,
      gold: Math.random() < 0.22,
      alpha: 0.28 + Math.random() * 0.55
    });
  }

  function drawSnow() {
    ctx.clearRect(0, 0, W, H);
    const isFinale = state && state.view === 'finale';
    for (const f of flakes) {
      f.phase += 0.012;
      f.y += f.vy * (isFinale ? 1.35 : 1);
      f.x += f.vx + Math.sin(f.phase) * 0.35;
      if (f.y > H + 10) { f.y = -10; f.x = Math.random() * W; }
      if (f.x > W + 10) f.x = -10;
      if (f.x < -10) f.x = W + 10;

      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      if (f.gold || isFinale) {
        const twinkle = 0.55 + 0.45 * Math.sin(f.phase * 3);
        ctx.fillStyle = `rgba(255, 224, 130, ${f.alpha * twinkle})`;
      } else {
        ctx.fillStyle = `rgba(255, 248, 232, ${f.alpha})`;
      }
      ctx.fill();
    }
    requestAnimationFrame(drawSnow);
  }
  requestAnimationFrame(drawSnow);
})();
