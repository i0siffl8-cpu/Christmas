/* Client-side game state engine for GitHub Pages / static web mode */
(function (global) {
  let soundCounter = 0;
  let scoreFxCounter = 0;

  function createInitialState(pkg) {
    return {
      view: 'splash',
      packageName: pkg?.packageName || 'Рождество',
      packageAuthor: pkg?.packageAuthor || '',
      rounds: pkg?.rounds || [],
      roundIndex: 0,
      activeQuestion: null,
      answerRevealed: false,
      played: [],
      participantMode: 'teams',
      hallName: 'Общий счёт зала',
      hallScore: 0,
      participants: [
        { id: 'p1', name: 'Команда 1', score: 0 },
        { id: 'p2', name: 'Команда 2', score: 0 },
        { id: 'p3', name: 'Команда 3', score: 0 }
      ],
      timer: { duration: 30, remaining: 30, running: false, updatedAt: Date.now() },
      showQrOverlay: false,
      bgmEnabled: false,
      bgmTrackIndex: 0,
      bgmVolume: 0.38,
      sfxVolume: 0.90,
      lastSound: null,
      lastScoreFx: null,
      scripture: { index: 0, slideIndex: 0, customTitle: '', customText: '', fontScale: 1.15 },
      prevView: 'board',
      primaryHostUrl: '',
      hostUrls: []
    };
  }

  function triggerSound(st, name) {
    if (!name) return;
    soundCounter++;
    st.lastSound = { id: soundCounter, name, ts: Date.now() };
  }

  function getRem(st) {
    if (!st.timer.running) return st.timer.remaining;
    return Math.max(0, st.timer.remaining - (Date.now() - st.timer.updatedAt) / 1000);
  }

  function applyGameAction(st, act) {
    if (!act || !act.type) return st;
    switch (act.type) {
      case 'start_game':
        st.view = 'board';
        st.showQrOverlay = false;
        break;
      case 'set_view':
        st.view = act.view || 'board';
        if (st.view === 'board') st.activeQuestion = null;
        break;
      case 'set_round':
        if (act.roundIndex >= 0 && act.roundIndex < st.rounds.length) {
          st.roundIndex = act.roundIndex;
          st.activeQuestion = null;
          st.answerRevealed = false;
          st.view = 'board';
        }
        break;
      case 'open_question': {
        const r = act.roundIndex ?? st.roundIndex;
        const t = act.themeIndex ?? 0;
        const q = act.questionIndex ?? 0;
        if (st.rounds[r]?.themes[t]?.questions[q]) {
          st.roundIndex = r;
          st.activeQuestion = { roundIndex: r, themeIndex: t, questionIndex: q };
          st.answerRevealed = false;
          st.view = 'question';
          st.timer.running = false;
          st.timer.remaining = st.timer.duration;
          st.timer.updatedAt = Date.now();
        }
        break;
      }
      case 'close_question': {
        const markPlayed = act.markPlayed !== false;
        if (markPlayed && st.activeQuestion) {
          const key = `${st.activeQuestion.roundIndex}-${st.activeQuestion.themeIndex}-${st.activeQuestion.questionIndex}`;
          if (!st.played.includes(key)) st.played.push(key);
        }
        st.activeQuestion = null;
        st.answerRevealed = false;
        st.timer.running = false;
        st.view = 'board';
        break;
      }
      case 'reveal_answer':
        st.answerRevealed = act.revealed !== false;
        if (st.answerRevealed) {
          st.timer.remaining = getRem(st);
          st.timer.running = false;
          st.timer.updatedAt = Date.now();
        }
        break;
      case 'timer_start': {
        let rem = getRem(st);
        if (rem <= 0.1) rem = st.timer.duration;
        st.timer.remaining = rem;
        st.timer.running = true;
        st.timer.updatedAt = Date.now();
        break;
      }
      case 'timer_pause':
        st.timer.remaining = getRem(st);
        st.timer.running = false;
        st.timer.updatedAt = Date.now();
        break;
      case 'timer_reset':
        st.timer.remaining = st.timer.duration;
        st.timer.running = false;
        st.timer.updatedAt = Date.now();
        break;
      case 'timer_set_duration': {
        const dur = Math.max(5, Math.min(300, Number(act.duration) || 30));
        st.timer.duration = dur;
        st.timer.remaining = dur;
        st.timer.running = false;
        st.timer.updatedAt = Date.now();
        break;
      }
      case 'score_delta': {
        const delta = Number(act.delta) || 0;
        if (act.participantId === '__hall__') {
          st.hallScore = (st.hallScore || 0) + delta;
          scoreFxCounter++;
          st.lastScoreFx = { id: scoreFxCounter, participantId: '__hall__', delta, ts: Date.now() };
          break;
        }
        const p = st.participants.find(x => x.id === act.participantId);
        if (p) {
          p.score += delta;
          scoreFxCounter++;
          st.lastScoreFx = { id: scoreFxCounter, participantId: p.id, delta, ts: Date.now() };
        }
        break;
      }
      case 'score_set': {
        if (act.participantId === '__hall__') {
          st.hallScore = Number(act.score) || 0;
          break;
        }
        const p = st.participants.find(x => x.id === act.participantId);
        if (p) p.score = Number(act.score) || 0;
        break;
      }
      case 'add_participant':
        if (st.participants.length < 12) {
          const pref = st.participantMode === 'players' ? 'Игрок ' : 'Команда ';
          st.participants.push({
            id: 'p' + Date.now() + '_' + st.participants.length,
            name: act.name || (pref + (st.participants.length + 1)),
            score: 0
          });
        }
        break;
      case 'remove_participant':
        if (st.participants.length > 1) {
          st.participants = st.participants.filter(x => x.id !== act.participantId);
        }
        break;
      case 'rename_participant': {
        const nm = String(act.name || '').trim();
        if (act.participantId === '__hall__' && nm) {
          st.hallName = nm;
          break;
        }
        const p = st.participants.find(x => x.id === act.participantId);
        if (p && nm) p.name = nm;
        break;
      }
      case 'set_participant_mode':
        if (act.mode === 'teams' || act.mode === 'players' || act.mode === 'hall') {
          if (act.mode === 'teams' || act.mode === 'players') {
            const oldP = st.participantMode === 'players' ? 'Игрок ' : 'Команда ';
            const newP = act.mode === 'players' ? 'Игрок ' : 'Команда ';
            if (st.participantMode !== 'hall') {
              for (const p of st.participants) {
                if (p.name.startsWith(oldP)) p.name = newP + p.name.slice(oldP.length);
              }
            } else {
              for (const p of st.participants) {
                if (p.name.startsWith('Команда ') && newP === 'Игрок ') p.name = 'Игрок ' + p.name.slice(8);
                else if (p.name.startsWith('Игрок ') && newP === 'Команда ') p.name = 'Команда ' + p.name.slice(6);
              }
            }
          }
          st.participantMode = act.mode;
        }
        break;
      case 'toggle_qr':
        st.showQrOverlay = act.show !== undefined ? Boolean(act.show) : !st.showQrOverlay;
        break;
      case 'set_audio':
        if (act.bgmEnabled !== undefined) st.bgmEnabled = Boolean(act.bgmEnabled);
        if (act.bgmTrackIndex !== undefined) st.bgmTrackIndex = Math.max(0, Number(act.bgmTrackIndex) || 0);
        if (act.bgmVolume !== undefined) st.bgmVolume = Math.max(0, Math.min(1, Number(act.bgmVolume)));
        if (act.sfxVolume !== undefined) st.sfxVolume = Math.max(0, Math.min(1, Number(act.sfxVolume)));
        break;
      case 'play_sound':
        triggerSound(st, act.name);
        break;
      case 'stop_sound':
        triggerSound(st, '__stop__');
        break;
      case 'load_package':
        if (act.pkg && Array.isArray(act.pkg.rounds)) {
          st.packageName = act.pkg.packageName || 'Пакет';
          st.packageAuthor = act.pkg.packageAuthor || '';
          st.rounds = act.pkg.rounds;
          st.roundIndex = 0;
          st.activeQuestion = null;
          st.answerRevealed = false;
          st.played = [];
          st.timer.running = false;
          st.timer.remaining = st.timer.duration;
          st.view = 'board';
        }
        break;
      case 'reset_game':
        st.roundIndex = 0;
        st.activeQuestion = null;
        st.answerRevealed = false;
        st.played = [];
        st.hallScore = 0;
        for (const p of st.participants) p.score = 0;
        st.timer.running = false;
        st.timer.remaining = st.timer.duration;
        st.view = 'board';
        break;
      case 'edit_question': {
        const q = st.rounds[act.roundIndex]?.themes[act.themeIndex]?.questions[act.questionIndex];
        if (q) {
          if (act.price !== undefined) q.price = parseInt(act.price, 10) || 100;
          if (act.text !== undefined) q.text = String(act.text);
          if (act.answer !== undefined) q.answer = String(act.answer);
        }
        break;
      }
      case 'add_question': {
        const th = st.rounds[act.roundIndex]?.themes[act.themeIndex];
        if (th) {
          const nextPrice = th.questions.length ? (th.questions[th.questions.length - 1].price + 100) : 100;
          th.questions.push({
            price: parseInt(act.price, 10) || nextPrice,
            text: String(act.text || 'Новый вопрос'),
            answer: String(act.answer || 'Ответ'),
            mediaType: '',
            mediaUrl: '',
            comment: ''
          });
        }
        break;
      }
      case 'delete_question': {
        const th = st.rounds[act.roundIndex]?.themes[act.themeIndex];
        if (th && th.questions.length > 1 && act.questionIndex >= 0 && act.questionIndex < th.questions.length) {
          th.questions.splice(act.questionIndex, 1);
          st.activeQuestion = null;
        }
        break;
      }
      case 'rename_theme': {
        const th = st.rounds[act.roundIndex]?.themes[act.themeIndex];
        const nm = String(act.name || '').trim();
        if (th && nm) th.name = nm;
        break;
      }
      case 'add_theme': {
        const r = st.rounds[act.roundIndex];
        if (r) {
          r.themes.push({
            name: String(act.name || 'Новая тема').trim() || 'Новая тема',
            questions: [
              { price: 100, text: 'Вопрос на 100', answer: 'Ответ', mediaType: '', mediaUrl: '', comment: '' },
              { price: 200, text: 'Вопрос на 200', answer: 'Ответ', mediaType: '', mediaUrl: '', comment: '' },
              { price: 300, text: 'Вопрос на 300', answer: 'Ответ', mediaType: '', mediaUrl: '', comment: '' }
            ]
          });
        }
        break;
      }
      case 'delete_theme': {
        const r = st.rounds[act.roundIndex];
        if (r && r.themes.length > 1 && act.themeIndex >= 0 && act.themeIndex < r.themes.length) {
          r.themes.splice(act.themeIndex, 1);
          st.activeQuestion = null;
        }
        break;
      }
      case 'show_scripture': {
        if (st.view !== 'scripture') st.prevView = st.view || 'board';
        if (!st.scripture) st.scripture = { index: 0, slideIndex: 0, customTitle: '', customText: '', fontScale: 1.15 };
        if (act.index !== undefined) st.scripture.index = Number(act.index) || 0;
        if (act.slideIndex !== undefined) st.scripture.slideIndex = Math.max(0, Number(act.slideIndex) || 0);
        if (act.fontScale !== undefined) st.scripture.fontScale = Math.max(0.7, Math.min(1.8, Number(act.fontScale) || 1.15));
        if (act.customTitle !== undefined || act.customText !== undefined) {
          st.scripture.customTitle = act.customTitle !== undefined ? String(act.customTitle) : '';
          st.scripture.customText = act.customText !== undefined ? String(act.customText) : '';
        } else if (act.index !== undefined) {
          st.scripture.customTitle = '';
          st.scripture.customText = '';
        }
        st.view = 'scripture';
        break;
      }
      case 'set_scripture_scale': {
        if (!st.scripture) st.scripture = { index: 0, slideIndex: 0, customTitle: '', customText: '', fontScale: 1.15 };
        st.scripture.fontScale = Math.max(0.7, Math.min(1.8, Number(act.fontScale) || 1.15));
        break;
      }
      case 'hide_scripture': {
        if (st.view === 'scripture') {
          st.view = st.prevView && st.prevView !== 'scripture' ? st.prevView : 'board';
        }
        break;
      }
    }
    return st;
  }

  global.createInitialState = createInitialState;
  global.applyGameAction = applyGameAction;
})(window);
