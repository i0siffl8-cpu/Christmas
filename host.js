(function () {
  let state = null;
  let mode = 'detecting'; // 'local' | 'web'
  let lastParticipantsSig = '';
  let lastEditorSig = '';
  let editorRoundIdx = 0;
  let editingQKey = null; // "r-t-q"
  let mqttClient = null;
  let bc = null;

  const params = new URLSearchParams(location.search);
  let roomId = (params.get('room') || '').trim();

  async function sendAction(payload) {
    if (mode === 'local') {
      try {
        await fetch('./api/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      } catch (e) {}
    } else if (mode === 'web') {
      if (mqttClient && mqttClient.connected && roomId) {
        try {
          mqttClient.publish(`xmas-sigame-2026/${roomId}/action`, JSON.stringify(payload), { qos: 0 });
        } catch (e) {}
      }
      if (bc) {
        try { bc.postMessage({ type: 'action', payload }); } catch (e) {}
      }
    }
  }

  // Tabs
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
    };
  });

  function renderGameTab() {
    document.getElementById('host-splash-banner').style.display = state.view === 'splash' ? 'block' : 'none';

    const qPanel = document.getElementById('host-question-panel');
    const bPanel = document.getElementById('host-board-panel');

    if (state.view === 'question' && state.activeQuestion) {
      qPanel.style.display = 'block';
      bPanel.style.display = 'none';

      const aq = state.activeQuestion;
      const round = state.rounds[aq.roundIndex];
      const theme = round?.themes[aq.themeIndex];
      const q = theme?.questions[aq.questionIndex];
      if (!q) return;

      document.getElementById('hq-theme').textContent = `${round.name} • ${theme.name}`;
      document.getElementById('hq-price').textContent = q.price;
      document.getElementById('hq-text').textContent = q.text || '(медиа-вопрос)';
      document.getElementById('hq-answer').textContent = q.answer;
      document.getElementById('hq-comment').textContent = q.comment || '';

      const tBtn = document.getElementById('h-timer-toggle');
      tBtn.textContent = state.timer.running ? '⏸ Пауза' : '▶ Старт';

      const revBtn = document.getElementById('h-btn-reveal');
      revBtn.textContent = state.answerRevealed ? '🙈 Скрыть ответ на проекторе' : '✨ Показать ответ на проекторе';

      const scCard = document.getElementById('hq-scores-card');
      const isHall = state.participantMode === 'hall';
      if (scCard) scCard.style.display = 'block';

      const scList = document.getElementById('hq-score-actions');
      scList.innerHTML = '';
      const scoreTargets = isHall
        ? [{ id: '__hall__', name: '🙌 ' + (state.hallName || 'Общий счёт зала'), score: state.hallScore || 0 }]
        : state.participants;
      for (const p of scoreTargets) {
        const row = document.createElement('div');
        row.className = 'score-action-row';

        const info = document.createElement('div');
        info.className = 'sa-info';
        info.innerHTML = `<div class="sa-name">${escapeHtml(p.name)}</div><div class="sa-score">Счёт: ${p.score}</div>`;

        const btns = document.createElement('div');
        btns.className = 'sa-btns';

        const plus = document.createElement('button');
        plus.className = 'btn btn-plus';
        plus.textContent = `+${q.price}`;
        plus.onclick = () => sendAction({ type: 'score_delta', participantId: p.id, delta: q.price, sound: '' });

        const minus = document.createElement('button');
        minus.className = 'btn btn-minus';
        minus.textContent = `−${q.price}`;
        minus.onclick = () => sendAction({ type: 'score_delta', participantId: p.id, delta: -q.price, sound: '' });

        btns.appendChild(plus);
        btns.appendChild(minus);
        row.appendChild(info);
        row.appendChild(btns);
        scList.appendChild(row);
      }
    } else {
      qPanel.style.display = 'none';
      bPanel.style.display = 'block';

      const rBar = document.getElementById('h-rounds-bar');
      rBar.innerHTML = '';
      state.rounds.forEach((r, idx) => {
        const pill = document.createElement('button');
        pill.className = 'round-pill' + (idx === state.roundIndex && state.view !== 'finale' ? ' active' : '');
        pill.textContent = r.name;
        pill.onclick = () => sendAction({ type: 'set_round', roundIndex: idx });
        rBar.appendChild(pill);
      });
      const finPill = document.createElement('button');
      finPill.className = 'round-pill' + (state.view === 'finale' ? ' active' : '');
      finPill.textContent = '🏆 Итоги';
      finPill.onclick = () => sendAction({ type: 'set_view', view: 'finale' });
      rBar.appendChild(finPill);

      const tWrap = document.getElementById('h-board-themes');
      tWrap.innerHTML = '';
      const round = state.rounds[state.roundIndex];
      const playedSet = new Set(state.played || []);
      if (round) {
        round.themes.forEach((theme, tIdx) => {
          const blk = document.createElement('div');
          blk.className = 'host-theme-block';
          const title = document.createElement('div');
          title.className = 'host-theme-name';
          title.textContent = theme.name;
          blk.appendChild(title);

          const grid = document.createElement('div');
          grid.className = 'host-q-grid';
          theme.questions.forEach((q, qIdx) => {
            const key = `${state.roundIndex}-${tIdx}-${qIdx}`;
            const isPlayed = playedSet.has(key);
            const btn = document.createElement('button');
            btn.className = 'host-q-btn' + (isPlayed ? ' played' : '');
            btn.textContent = isPlayed ? `✓ ${q.price}` : q.price;
            btn.onclick = () => {
              if (isPlayed) {
                if (confirm('Открыть уже сыгранный вопрос снова?')) {
                  sendAction({ type: 'open_question', roundIndex: state.roundIndex, themeIndex: tIdx, questionIndex: qIdx });
                }
              } else {
                sendAction({ type: 'open_question', roundIndex: state.roundIndex, themeIndex: tIdx, questionIndex: qIdx });
              }
            };
            grid.appendChild(btn);
          });
          blk.appendChild(grid);
          tWrap.appendChild(blk);
        });
      }

      const csCard = document.getElementById('h-compact-scores-card');
      const isHallBoard = state.participantMode === 'hall';
      if (csCard) csCard.style.display = 'block';
      const cs = document.getElementById('h-compact-scores');
      cs.innerHTML = '';
      if (isHallBoard) {
        const div = document.createElement('div');
        div.className = 'compact-score-pill';
        div.innerHTML = `<span>🙌 ${escapeHtml(state.hallName || 'Весь зал')}</span><strong style="color:#f0c76e">${state.hallScore || 0}</strong>`;
        cs.appendChild(div);
      } else {
        for (const p of state.participants) {
          const div = document.createElement('div');
          div.className = 'compact-score-pill';
          div.innerHTML = `<span>${escapeHtml(p.name)}</span><strong style="color:#f0c76e">${p.score}</strong>`;
          cs.appendChild(div);
        }
      }
    }
  }

  function renderParticipantsTab() {
    const isHall = state.participantMode === 'hall';
    document.getElementById('mode-hall').classList.toggle('active', isHall);
    document.getElementById('mode-teams').classList.toggle('active', state.participantMode === 'teams');
    document.getElementById('mode-players').classList.toggle('active', state.participantMode === 'players');
    document.getElementById('mode-hall-hint').style.display = isHall ? 'block' : 'none';
    document.getElementById('h-participants-card').style.display = isHall ? 'none' : 'block';
    if (isHall) {
      const hNameIn = document.getElementById('h-hall-name-in');
      if (hNameIn && document.activeElement !== hNameIn) hNameIn.value = state.hallName || 'Общий счёт зала';
      const hIn = document.getElementById('h-hall-score-in');
      if (hIn && document.activeElement !== hIn) hIn.value = state.hallScore || 0;
      return;
    }

    const activeEl = document.activeElement;
    const isEditingHere = activeEl && activeEl.closest && activeEl.closest('#h-participants-list');
    const sig = JSON.stringify(state.participants);
    if (isEditingHere && sig === lastParticipantsSig) return;
    lastParticipantsSig = sig;

    const list = document.getElementById('h-participants-list');
    list.innerHTML = '';
    for (const p of state.participants) {
      const row = document.createElement('div');
      row.className = 'p-edit-row';

      const top = document.createElement('div');
      top.className = 'p-edit-top';
      const nameInput = document.createElement('input');
      nameInput.className = 'p-input';
      nameInput.value = p.name;
      nameInput.onchange = () => sendAction({ type: 'rename_participant', participantId: p.id, name: nameInput.value });

      const delBtn = document.createElement('button');
      delBtn.className = 'btn btn-danger small';
      delBtn.textContent = '✕';
      delBtn.disabled = state.participants.length <= 1;
      delBtn.onclick = () => sendAction({ type: 'remove_participant', participantId: p.id });

      top.appendChild(nameInput);
      top.appendChild(delBtn);

      const bot = document.createElement('div');
      bot.className = 'p-edit-bottom';

      const m100 = document.createElement('button');
      m100.className = 'btn btn-ghost small';
      m100.textContent = '-100';
      m100.onclick = () => sendAction({ type: 'score_delta', participantId: p.id, delta: -100, sound: '' });

      const scInput = document.createElement('input');
      scInput.className = 'p-input p-score-input';
      scInput.type = 'number';
      scInput.value = p.score;
      scInput.onchange = () => sendAction({ type: 'score_set', participantId: p.id, score: parseInt(scInput.value, 10) || 0 });

      const p100 = document.createElement('button');
      p100.className = 'btn btn-ghost small';
      p100.textContent = '+100';
      p100.onclick = () => sendAction({ type: 'score_delta', participantId: p.id, delta: 100, sound: '' });

      bot.appendChild(m100);
      bot.appendChild(scInput);
      bot.appendChild(p100);

      row.appendChild(top);
      row.appendChild(bot);
      list.appendChild(row);
    }
  }

  const TRACK_TITLES = [
    'Hot Swing (Биг-бэнд джаз)',
    'George Street Shuffle (Быстрый джаз)',
    'Funkorama (Фанк)',
    'Ангелов к нам весть дошла',
    'Up on a Housetop (Быстрый гимн)',
    'Рождественский грув'
  ];

  function renderAudioTab() {
    const bgmBtn = document.getElementById('h-btn-bgm');
    bgmBtn.textContent = state.bgmEnabled ? '🔊 Вкл' : '🔇 Выкл';
    const tIdx = ((state.bgmTrackIndex ?? 0) % TRACK_TITLES.length + TRACK_TITLES.length) % TRACK_TITLES.length;
    const tn = document.getElementById('h-track-name');
    if (tn) tn.textContent = TRACK_TITLES[tIdx];
    document.querySelectorAll('.track-btn').forEach(b => {
      b.classList.toggle('active', parseInt(b.dataset.track, 10) === tIdx);
    });
    document.getElementById('h-bgm-vol').value = Math.round((state.bgmVolume ?? 0.25) * 100);
    document.getElementById('h-sfx-vol').value = Math.round((state.sfxVolume ?? 0.9) * 100);

    document.querySelectorAll('.dur-btn').forEach(b => {
      b.classList.toggle('active', parseInt(b.dataset.dur, 10) === state.timer.duration);
    });

    document.getElementById('h-pkg-info').textContent =
      `Загружен пакет: «${state.packageName}» (${state.rounds.length} раунд.)`;
  }

  function renderEditorTab() {
    if (!state || !state.rounds.length) return;
    if (editorRoundIdx >= state.rounds.length) editorRoundIdx = 0;

    // Rounds bar in editor
    const rBar = document.getElementById('e-rounds-bar');
    rBar.innerHTML = '';
    state.rounds.forEach((r, idx) => {
      const pill = document.createElement('button');
      pill.className = 'round-pill' + (idx === editorRoundIdx ? ' active' : '');
      pill.textContent = r.name;
      pill.onclick = () => {
        editorRoundIdx = idx;
        editingQKey = null;
        lastEditorSig = '';
        renderEditorTab();
      };
      rBar.appendChild(pill);
    });

    // Avoid rebuilding while user is editing an input/textarea inside editor
    const activeEl = document.activeElement;
    const isTypingInEditor = activeEl && activeEl.closest && activeEl.closest('#e-themes-list');
    const sig = JSON.stringify({ r: editorRoundIdx, edit: editingQKey, round: state.rounds[editorRoundIdx] });
    if (isTypingInEditor && sig === lastEditorSig) return;
    lastEditorSig = sig;

    const round = state.rounds[editorRoundIdx];
    document.getElementById('e-round-caption').textContent = `${round.name} (${round.themes.length} тем)`;

    const wrap = document.getElementById('e-themes-list');
    wrap.innerHTML = '';

    round.themes.forEach((theme, tIdx) => {
      const card = document.createElement('div');
      card.className = 'e-theme-card';

      const head = document.createElement('div');
      head.className = 'e-theme-head';

      const tInput = document.createElement('input');
      tInput.className = 'p-input';
      tInput.value = theme.name;
      tInput.onchange = () => sendAction({ type: 'rename_theme', roundIndex: editorRoundIdx, themeIndex: tIdx, name: tInput.value });

      const addQBtn = document.createElement('button');
      addQBtn.className = 'btn btn-ghost small';
      addQBtn.textContent = '+ Вопрос';
      addQBtn.onclick = () => {
        editingQKey = `${editorRoundIdx}-${tIdx}-${theme.questions.length}`;
        sendAction({ type: 'add_question', roundIndex: editorRoundIdx, themeIndex: tIdx });
      };

      const delTBtn = document.createElement('button');
      delTBtn.className = 'btn btn-danger small';
      delTBtn.textContent = '✕';
      delTBtn.disabled = round.themes.length <= 1;
      delTBtn.onclick = () => {
        if (confirm(`Удалить тему «${theme.name}»?`)) {
          sendAction({ type: 'delete_theme', roundIndex: editorRoundIdx, themeIndex: tIdx });
        }
      };

      head.appendChild(tInput);
      head.appendChild(addQBtn);
      head.appendChild(delTBtn);
      card.appendChild(head);

      theme.questions.forEach((q, qIdx) => {
        const key = `${editorRoundIdx}-${tIdx}-${qIdx}`;
        const item = document.createElement('div');
        item.className = 'e-q-item';

        if (editingQKey === key) {
          const form = document.createElement('div');
          form.className = 'e-edit-form';

          const pRow = document.createElement('div');
          pRow.className = 'row-between';
          pRow.innerHTML = '<span style="font-size:13px;color:#b8b0a0;">Номинал (очки):</span>';
          const priceIn = document.createElement('input');
          priceIn.className = 'p-input p-score-input';
          priceIn.type = 'number';
          priceIn.value = q.price;
          pRow.appendChild(priceIn);

          const qArea = document.createElement('textarea');
          qArea.className = 'e-textarea';
          qArea.placeholder = 'Текст вопроса';
          qArea.value = q.text || '';

          const aArea = document.createElement('textarea');
          aArea.className = 'e-textarea';
          aArea.placeholder = 'Правильный ответ';
          aArea.value = q.answer || '';

          const fBtns = document.createElement('div');
          fBtns.className = 'e-form-btns';

          const saveBtn = document.createElement('button');
          saveBtn.className = 'btn btn-gold small';
          saveBtn.textContent = '💾 Сохранить';
          saveBtn.onclick = () => {
            editingQKey = null;
            lastEditorSig = '';
            sendAction({
              type: 'edit_question',
              roundIndex: editorRoundIdx,
              themeIndex: tIdx,
              questionIndex: qIdx,
              price: parseInt(priceIn.value, 10) || 100,
              text: qArea.value,
              answer: aArea.value
            });
          };

          const cancelBtn = document.createElement('button');
          cancelBtn.className = 'btn btn-ghost small';
          cancelBtn.textContent = 'Отмена';
          cancelBtn.onclick = () => {
            editingQKey = null;
            lastEditorSig = '';
            renderEditorTab();
          };

          const delQBtn = document.createElement('button');
          delQBtn.className = 'btn btn-danger small';
          delQBtn.textContent = '🗑 Удалить';
          delQBtn.disabled = theme.questions.length <= 1;
          delQBtn.onclick = () => {
            if (confirm('Удалить этот вопрос?')) {
              editingQKey = null;
              lastEditorSig = '';
              sendAction({ type: 'delete_question', roundIndex: editorRoundIdx, themeIndex: tIdx, questionIndex: qIdx });
            }
          };

          fBtns.appendChild(saveBtn);
          fBtns.appendChild(cancelBtn);
          fBtns.appendChild(delQBtn);

          form.appendChild(pRow);
          form.appendChild(qArea);
          form.appendChild(aArea);
          form.appendChild(fBtns);
          item.appendChild(form);
        } else {
          const top = document.createElement('div');
          top.className = 'e-q-top';
          top.innerHTML = `<span class="e-q-price">${q.price}</span>`;
          const editBtn = document.createElement('button');
          editBtn.className = 'btn btn-ghost small';
          editBtn.textContent = '✏️ Изменить';
          editBtn.onclick = () => {
            editingQKey = key;
            lastEditorSig = '';
            renderEditorTab();
          };
          top.appendChild(editBtn);

          const qt = document.createElement('div');
          qt.className = 'e-q-text';
          qt.textContent = q.text || '(медиа-вопрос)';

          const qa = document.createElement('div');
          qa.className = 'e-q-ans';
          qa.textContent = 'Ответ: ' + (q.answer || '');

          item.appendChild(top);
          item.appendChild(qt);
          item.appendChild(qa);
        }

        card.appendChild(item);
      });

      wrap.appendChild(card);
    });
  }

  function renderScriptureTab() {
    const list = window.DEFAULT_SCRIPTURES || [];
    const isShowing = state && state.view === 'scripture';
    const scr = (state && state.scripture) || { index: 0, slideIndex: 0, customTitle: '', customText: '' };

    const hideBtn = document.getElementById('h-scr-hide');
    if (hideBtn) hideBtn.style.display = isShowing ? 'inline-flex' : 'none';
    const fVal = document.getElementById('h-scr-font-val');
    if (fVal) fVal.textContent = Math.round((scr.fontScale || 1.15) * 100) + '%';

    const curTitle = document.getElementById('h-scr-cur-title');
    const preview = document.getElementById('h-scr-preview');
    const counter = document.getElementById('h-scr-counter');
    const prevBtn = document.getElementById('h-scr-prev');
    const nextBtn = document.getElementById('h-scr-next');

    if (isShowing && scr.customText) {
      curTitle.textContent = '📺 ' + (scr.customTitle || 'Свой текст');
      preview.textContent = scr.customText;
      counter.textContent = '1 / 1';
      prevBtn.disabled = true;
      nextBtn.disabled = true;
    } else if (list.length) {
      const idx = Math.max(0, Math.min(list.length - 1, scr.index || 0));
      const item = list[idx];
      const sIdx = Math.max(0, Math.min(item.slides.length - 1, scr.slideIndex || 0));
      curTitle.textContent = (isShowing ? '📺 На экране: ' : '📖 ') + item.title;
      preview.textContent = item.slides[sIdx] || '';
      counter.textContent = `${sIdx + 1} / ${item.slides.length}`;
      prevBtn.disabled = !isShowing || sIdx <= 0;
      nextBtn.disabled = !isShowing || sIdx >= item.slides.length - 1;
    }

    const wrap = document.getElementById('h-scr-list');
    wrap.innerHTML = '';
    list.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.className = 'scr-item-btn' + (isShowing && !scr.customText && (scr.index || 0) === idx ? ' active' : '');
      const slidesWord = item.slides.length === 1 ? '1 слайд' : `${item.slides.length} сл.`;
      btn.innerHTML = `<span>${escapeHtml(item.title)}</span><span class="scr-item-meta">${slidesWord}</span>`;
      btn.onclick = () => sendAction({ type: 'show_scripture', index: idx, slideIndex: 0 });
      wrap.appendChild(btn);
    });
  }

  function renderAll() {
    if (!state) return;
    document.getElementById('host-pkg-sub').textContent = state.packageName || 'Рождество';
    renderGameTab();
    renderScriptureTab();
    renderEditorTab();
    renderParticipantsTab();
    renderAudioTab();
  }

  function updateTimerDisplay() {
    if (state && state.view === 'question' && state.timer) {
      let rem = state.timer.remaining;
      if (state.timer.running) {
        rem = Math.max(0, state.timer.remaining - (Date.now() - state.timer.updatedAt) / 1000);
      }
      document.getElementById('hq-timer-readout').textContent = Math.ceil(rem) + ' с';
    }
    requestAnimationFrame(updateTimerDisplay);
  }
  requestAnimationFrame(updateTimerDisplay);

  function setStatus(ok, text) {
    const badge = document.getElementById('conn-badge');
    badge.textContent = text;
    badge.classList.toggle('ok', ok);
  }

  function connectLocalSse() {
    const es = new EventSource('./api/events');
    es.onopen = () => setStatus(true, '● Подключено (Wi-Fi)');
    es.onmessage = (e) => {
      try {
        state = JSON.parse(e.data);
        renderAll();
      } catch (err) {}
    };
    es.onerror = () => {
      setStatus(false, '● Переподключение...');
      es.close();
      setTimeout(connectLocalSse, 1800);
    };
  }

  function connectWebRelay() {
    mode = 'web';
    const card = document.getElementById('room-connect-card');
    if (!roomId) {
      if (card) card.style.display = 'block';
      setStatus(false, '● Введите код комнаты');
      return;
    }
    if (card) card.style.display = 'none';

    // Same-browser tab sync fallback
    try {
      bc = new BroadcastChannel('xmas-si-' + roomId);
      bc.onmessage = (ev) => {
        if (ev.data?.type === 'state') {
          state = ev.data.state;
          setStatus(true, '● Подключено');
          renderAll();
        }
      };
      bc.postMessage({ type: 'hello' });
    } catch (e) {}

    if (typeof mqtt === 'undefined') {
      setStatus(false, '● Нет связи с сервером');
      return;
    }

    setStatus(false, '● Подключение к комнате ' + roomId + '...');
    const stateTopic = `xmas-sigame-2026/${roomId}/state`;
    const helloTopic = `xmas-sigame-2026/${roomId}/hello`;

    mqttClient = mqtt.connect('wss://broker.emqx.io:8084/mqtt', {
      clientId: 'xmas_host_' + roomId + '_' + Math.random().toString(16).slice(2, 8),
      clean: true,
      reconnectPeriod: 2000,
      connectTimeout: 10000
    });

    mqttClient.on('connect', () => {
      mqttClient.subscribe(stateTopic);
      mqttClient.publish(helloTopic, '1');
      setStatus(true, state ? `● Комната ${roomId}` : `● Ожидание экрана (${roomId})...`);
    });

    mqttClient.on('message', (topic, payload) => {
      if (topic === stateTopic) {
        try {
          state = JSON.parse(payload.toString());
          setStatus(true, `● Подключено (${roomId})`);
          renderAll();
        } catch (e) {}
      }
    });

    mqttClient.on('offline', () => setStatus(false, '● Переподключение...'));
    mqttClient.on('error', () => setStatus(false, '● Переподключение...'));
  }

  async function init() {
    if (roomId) {
      connectWebRelay();
      return;
    }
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
    connectWebRelay();
  }
  init();

  const roomBtn = document.getElementById('room-code-btn');
  const roomIn = document.getElementById('room-code-input');
  if (roomBtn && roomIn) {
    const goRoom = () => {
      const code = roomIn.value.trim();
      if (!code) return;
      location.href = './host.html?room=' + encodeURIComponent(code);
    };
    roomBtn.onclick = goRoom;
    roomIn.onkeydown = (e) => { if (e.key === 'Enter') goRoom(); };
  }

  // Bindings
  document.getElementById('h-btn-start').onclick = () => sendAction({ type: 'start_game' });
  document.getElementById('h-timer-toggle').onclick = () => {
    if (!state) return;
    sendAction({ type: state.timer.running ? 'timer_pause' : 'timer_start' });
  };
  document.getElementById('h-timer-reset').onclick = () => sendAction({ type: 'timer_reset' });
  document.getElementById('h-btn-reveal').onclick = () => {
    if (!state) return;
    sendAction({ type: 'reveal_answer', revealed: !state.answerRevealed });
  };
  document.getElementById('h-btn-close-played').onclick = () => sendAction({ type: 'close_question', markPlayed: true });
  document.getElementById('h-btn-close-keep').onclick = () => sendAction({ type: 'close_question', markPlayed: false });

  document.getElementById('h-scr-hide').onclick = () => sendAction({ type: 'hide_scripture' });
  document.getElementById('h-scr-prev').onclick = () => {
    if (!state || !state.scripture) return;
    const next = Math.max(0, (state.scripture.slideIndex || 0) - 1);
    sendAction({ type: 'show_scripture', index: state.scripture.index || 0, slideIndex: next });
  };
  document.getElementById('h-scr-next').onclick = () => {
    if (!state || !state.scripture) return;
    const list = window.DEFAULT_SCRIPTURES || [];
    const item = list[state.scripture.index || 0];
    if (!item) return;
    const next = Math.min(item.slides.length - 1, (state.scripture.slideIndex || 0) + 1);
    sendAction({ type: 'show_scripture', index: state.scripture.index || 0, slideIndex: next });
  };
  document.getElementById('h-scr-font-minus').onclick = () => {
    const cur = (state && state.scripture && state.scripture.fontScale) || 1.15;
    sendAction({ type: 'set_scripture_scale', fontScale: Math.max(0.7, Math.round((cur - 0.1) * 100) / 100) });
  };
  document.getElementById('h-scr-font-plus').onclick = () => {
    const cur = (state && state.scripture && state.scripture.fontScale) || 1.15;
    sendAction({ type: 'set_scripture_scale', fontScale: Math.min(1.8, Math.round((cur + 0.1) * 100) / 100) });
  };
  document.getElementById('h-scr-custom-show').onclick = () => {
    const t = document.getElementById('h-scr-custom-title').value.trim();
    const txt = document.getElementById('h-scr-custom-text').value.trim();
    if (!txt) { alert('Введите текст стиха'); return; }
    sendAction({ type: 'show_scripture', customTitle: t || 'Писание', customText: txt });
  };

  document.getElementById('e-btn-add-theme').onclick = () => {
    const nm = prompt('Название новой темы:', 'Новая тема');
    if (nm && nm.trim()) {
      sendAction({ type: 'add_theme', roundIndex: editorRoundIdx, name: nm.trim() });
    }
  };

  document.getElementById('mode-hall').onclick = () => sendAction({ type: 'set_participant_mode', mode: 'hall' });
  document.getElementById('h-hall-name-in').onchange = (e) => sendAction({ type: 'rename_participant', participantId: '__hall__', name: e.target.value });
  document.getElementById('h-hall-m100').onclick = () => sendAction({ type: 'score_delta', participantId: '__hall__', delta: -100, sound: '' });
  document.getElementById('h-hall-p100').onclick = () => sendAction({ type: 'score_delta', participantId: '__hall__', delta: 100, sound: '' });
  document.getElementById('h-hall-score-in').onchange = (e) => sendAction({ type: 'score_set', participantId: '__hall__', score: parseInt(e.target.value, 10) || 0 });
  document.getElementById('mode-teams').onclick = () => sendAction({ type: 'set_participant_mode', mode: 'teams' });
  document.getElementById('mode-players').onclick = () => sendAction({ type: 'set_participant_mode', mode: 'players' });
  document.getElementById('h-btn-add-p').onclick = () => sendAction({ type: 'add_participant' });

  document.getElementById('h-btn-bgm').onclick = () => {
    if (!state) return;
    sendAction({ type: 'set_audio', bgmEnabled: !state.bgmEnabled });
  };
  document.getElementById('h-btn-next-track').onclick = () => {
    if (!state) return;
    const nextIdx = ((state.bgmTrackIndex ?? 0) + 1) % TRACK_TITLES.length;
    sendAction({ type: 'set_audio', bgmTrackIndex: nextIdx, bgmEnabled: true });
  };
  document.querySelectorAll('.track-btn').forEach(btn => {
    btn.onclick = () => sendAction({ type: 'set_audio', bgmTrackIndex: Number(btn.dataset.track), bgmEnabled: true });
  });
  document.getElementById('h-bgm-vol').oninput = (e) => {
    sendAction({ type: 'set_audio', bgmVolume: Number(e.target.value) / 100 });
  };
  document.getElementById('h-sfx-vol').oninput = (e) => {
    sendAction({ type: 'set_audio', sfxVolume: Number(e.target.value) / 100 });
  };

  document.querySelectorAll('.sfx-btn').forEach(btn => {
    btn.onclick = () => sendAction({ type: 'play_sound', name: btn.dataset.sfx });
  });
  document.getElementById('h-btn-stop-sfx').onclick = () => sendAction({ type: 'stop_sound' });

  document.querySelectorAll('.dur-btn').forEach(btn => {
    btn.onclick = () => sendAction({ type: 'timer_set_duration', duration: Number(btn.dataset.dur) });
  });

  document.getElementById('h-btn-qr').onclick = () => sendAction({ type: 'toggle_qr' });
  document.getElementById('h-btn-finale').onclick = () => sendAction({ type: 'set_view', view: 'finale' });
  document.getElementById('h-btn-reset').onclick = () => {
    if (confirm('Сбросить весь счёт и отметить все вопросы несыгранными?')) {
      sendAction({ type: 'reset_game' });
    }
  };

  document.getElementById('h-siq-upload').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      if (mode === 'local') {
        const res = await fetch('./api/upload-siq?name=' + encodeURIComponent(file.name), {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: buf
        });
        if (res.ok) alert('Пакет «' + file.name + '» успешно загружен!');
        else alert('Ошибка загрузки: ' + (await res.text()));
      } else {
        const pkg = await parseSiqArrayBuffer(buf, file.name);
        sendAction({ type: 'load_package', pkg });
        alert('Пакет «' + pkg.packageName + '» отправлен на экран проектора!');
      }
    } catch (err) {
      alert('Не удалось разобрать .siq файл: ' + err.message);
    }
    e.target.value = '';
  };

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
})();
