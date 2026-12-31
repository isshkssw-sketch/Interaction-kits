/**
 * ISS-HK SSW 互動工具箱 v2 — Host Lobby, DIY Question Manager, Live Stage & Word Cloud Controller
 */
(function (global) {
  'use strict';

  const Config = global.FloorBattle.Config;
  const QRCode = global.FloorBattle.QRCode;
  const AudioSFX = global.FloorBattle.Audio;
  const Avatar = global.FloorBattle.Avatar;
  const Questions = global.FloorBattle.Questions;
  const Network = global.FloorBattle.Network;
  const EngineFactory = global.FloorBattle.Engine;
  const WordCloudFactory = global.FloorBattle.WordCloud;

  let roomPin = '';
  let joinUrl = '';
  let deck = [];
  let engine = null;
  let wordCloud = null;
  let localDemoPlayerId = null;
  let lastCountUpdate = 0;

  // Cached DOM references
  const els = {};

  function cacheDom() {
    const ids = [
      'host-room-pin', 'host-join-url', 'host-qr-canvas', 'host-mode-badge',
      'btn-copy-join-url', 'btn-host-back-home', 'btn-lobby-mute', 'btn-start-game',
      'btn-open-wordcloud',
      'setting-game-mode', 'boss-name-setting', 'input-boss-name',
      'setting-read-sec', 'setting-run-sec', 'setting-next-mode',
      'lobby-player-count', 'lobby-player-list',
      'btn-add-ai-5', 'btn-add-ai-20', 'btn-clear-ai', 'btn-open-player-tab',
      'question-count-badge', 'btn-clear-questions',
      'input-cloud-deck-title', 'btn-save-cloud-deck', 'btn-refresh-cloud-decks', 'cloud-decks-list',
      'single-question-form', 'edit-q-index', 'input-q-text',
      'input-opt-a', 'input-opt-b', 'input-opt-c', 'input-opt-d',
      'btn-submit-q', 'btn-cancel-edit', 'question-deck-list',
      'btn-copy-template', 'bulk-import-textarea', 'bulk-preview-count',
      'btn-bulk-append', 'btn-bulk-replace', 'preset-packs-grid',
      // Stage
      'stage-canvas', 'stage-room-pin', 'stage-q-progress', 'stage-phase-banner',
      'stage-question-text', 'stage-timer-orb', 'stage-timer-value',
      'stage-options-strip', 'stage-opt-text-a', 'stage-opt-text-b', 'stage-opt-text-c', 'stage-opt-text-d',
      'stage-opt-count-a', 'stage-opt-count-b', 'stage-opt-count-c', 'stage-opt-count-d',
      'stage-team-board', 'team-score-red', 'team-score-blue',
      'stage-lb-title', 'stage-lb-list',
      'stage-result-banner', 'stage-result-title', 'stage-result-sub', 'stage-result-explain', 'btn-result-next',
      'btn-stage-exit', 'btn-stage-qr-toggle', 'btn-stage-skip-read', 'btn-stage-mute', 'btn-stage-next',
      'btn-toggle-mini-pad', 'host-mini-pad', 'btn-close-mini-pad', 'mini-pad-status',
      'stage-podium-overlay', 'podium-crown-badge', 'podium-winner-headline', 'podium-full-ranking',
      'btn-play-again', 'btn-podium-lobby',
      // Word Cloud
      'wc-canvas', 'wc-room-pin', 'wc-qr-corner', 'wc-qr-canvas', 'wc-qr-corner-pin', 'wc-count-pill', 'wc-prompt-input',
      'btn-wc-back-lobby', 'btn-wc-qr-toggle', 'btn-wc-update-prompt',
      'btn-wc-demo', 'btn-wc-clear', 'btn-wc-export',
      // Stage QR Modal
      'modal-stage-qr', 'btn-close-stage-qr', 'modal-qr-pin', 'modal-qr-canvas', 'modal-qr-url'
    ];
    ids.forEach((id) => {
      els[id] = document.getElementById(id);
    });
  }

  function init(appCallbacks) {
    cacheDom();
    deck = Questions.loadDeck();

    engine = EngineFactory.createEngine(els['stage-canvas'], {
      onRosterChange: renderLobbyRoster,
      onStateChange: handleEngineState,
      onLiveCounts: handleLiveCounts
    });

    if (els['wc-canvas'] && WordCloudFactory) {
      wordCloud = WordCloudFactory.createWordCloud(els['wc-canvas'], {
        onDeleteWord: (wordId) => {
          Network.hostDeleteWord(wordId);
        },
        onCountChange: (total, unique) => {
          if (els['wc-count-pill']) {
            els['wc-count-pill'].textContent = total + ' 則回應（' + unique + ' 詞）';
          }
        }
      });
    }

    bindLobbyEvents(appCallbacks);
    bindQuestionEvents();
    bindStageEvents(appCallbacks);
    bindWordCloudEvents(appCallbacks);
    renderPresetPacks();
    renderDeckList();

    global.addEventListener('resize', () => {
      if (document.getElementById('view-host-stage').classList.contains('active')) {
        engine.resize();
      }
      if (wordCloud && document.getElementById('view-host-wordcloud').classList.contains('active')) {
        wordCloud.resize();
      }
    });
  }

  function buildJoinUrl(pin) {
    const base = global.location.origin === 'null'
      ? global.location.href.split('?')[0]
      : global.location.origin + global.location.pathname;
    return base + '?room=' + pin;
  }

  async function openNewRoom(options) {
    const opts = options || {};
    AudioSFX.unlock();
    roomPin = Network.generateRoomPin();
    joinUrl = buildJoinUrl(roomPin);
    localDemoPlayerId = null;

    // Clear old players & word cloud
    engine.clearAIPlayers();
    for (const p of engine.getPlayersArray()) {
      engine.removePlayer(p.id);
    }
    if (wordCloud) wordCloud.clearAll();

    // If running 1-click offline demo while unauthenticated, skip Firebase write gracefully
    const skipFirebase = opts.autoDemoAI && Network.getMode() === 'firebase' && !Network.getHostUser();

    if (!skipFirebase) {
      try {
        await Network.hostCreateRoom(roomPin, {
          onPlayerJoin: (id, data) => {
            if (!data) return;
            engine.upsertPlayer(id, data);
            AudioSFX.playJoin();
            Config.showToast('🎉 ' + (data.name || '新玩家') + ' 加入了房間！', 'success');
          },
          onPlayerUpdate: (id, data) => {
            if (!data) return;
            if (data._partial && typeof data.target === 'string') {
              engine.setPlayerTarget(id, data.target, data.targetAt);
            } else if (data._partial && (data.team === 'red' || data.team === 'blue')) {
              engine.setPlayerTeam(id, data.team);
            } else {
              engine.upsertPlayer(id, data);
            }
          },
          onPlayerLeave: (id) => {
            engine.removePlayer(id);
          },
          onWordAdd: (wordId, payload) => {
            if (wordCloud) wordCloud.addEntry(wordId, payload);
          },
          onWordRemove: (wordId) => {
            if (wordCloud) wordCloud.removeEntry(wordId);
          }
        });
      } catch (err) {
        console.error(err);
        Config.showToast(err.message || '開房遇到錯誤，改以單機模擬模式運行', 'warn');
      }
    }

    updateRoomDisplays();
    loadCloudDecks();
    const curMode = els['setting-game-mode'] ? els['setting-game-mode'].value : 'classic';
    Network.hostBroadcastState({ roomMode: 'quiz', phase: 'lobby', gameMode: curMode });

    if (opts.autoDemoAI) {
      engine.addAIPlayers(20);
      ensureLocalDemoPlayer();
      launchStage();
      els['host-mini-pad'].classList.remove('hidden');
      Config.showToast('🤖 已加入 20 個 AI 玩家 + 你自己！按左下角或鍵盤 A/B/C/D 即時走位！', 'success');
    }
  }

  function updateRoomDisplays() {
    els['host-room-pin'].textContent = roomPin || '----';
    els['host-join-url'].textContent = joinUrl || '載入中...';
    els['stage-room-pin'].textContent = roomPin || '----';
    if (els['wc-room-pin']) els['wc-room-pin'].textContent = roomPin || '----';
    els['modal-qr-pin'].textContent = roomPin || '----';
    els['modal-qr-url'].textContent = joinUrl || '';

    if (els['wc-qr-corner-pin']) els['wc-qr-corner-pin'].textContent = roomPin || '----';
    if (joinUrl) {
      QRCode.renderToCanvas(els['host-qr-canvas'], joinUrl);
      QRCode.renderToCanvas(els['modal-qr-canvas'], joinUrl);
      if (els['wc-qr-canvas']) QRCode.renderToCanvas(els['wc-qr-canvas'], joinUrl);
    }

    const isOnline = Network.getMode() === 'firebase';
    els['host-mode-badge'].textContent = isOnline ? '🌐 Firebase 跨裝置連線中' : '🤖 單機 AI 模擬模式';
    els['host-mode-badge'].classList.toggle('mode-online', isOnline);
    syncMuteButtons();
  }

  function syncMuteButtons() {
    const muted = AudioSFX.isMuted();
    els['btn-lobby-mute'].textContent = muted ? '🔇 已靜音' : '🔊 音效開';
    els['btn-stage-mute'].textContent = muted ? '🔇' : '🔊';
  }

  // =========================================================================
  // Lobby Events & Roster Rendering
  // =========================================================================
  function bindLobbyEvents(appCallbacks) {
    els['btn-host-back-home'].addEventListener('click', () => {
      AudioSFX.playClick();
      engine.stop();
      Network.disconnect();
      appCallbacks.showView('view-home');
    });

    els['btn-lobby-mute'].addEventListener('click', () => {
      AudioSFX.toggleMute();
      syncMuteButtons();
    });

    if (els['setting-game-mode']) {
      els['setting-game-mode'].addEventListener('change', () => {
        const mode = els['setting-game-mode'].value;
        if (els['boss-name-setting']) {
          els['boss-name-setting'].classList.toggle('hidden', mode !== 'boss');
        }
        renderLobbyRoster(engine.getPlayersArray());
        Network.hostBroadcastState({ roomMode: 'quiz', phase: 'lobby', gameMode: mode });
      });
    }

    els['btn-copy-join-url'].addEventListener('click', () => {
      AudioSFX.playClick();
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(joinUrl).then(() => {
          Config.showToast('✅ 已複製入房連結：' + joinUrl, 'success');
        }).catch(() => fallbackCopy(joinUrl));
      } else {
        fallbackCopy(joinUrl);
      }
    });

    els['btn-add-ai-5'].addEventListener('click', () => {
      AudioSFX.unlock();
      engine.addAIPlayers(5);
      Config.showToast('🤖 已新增 5 位 AI 玩家', 'success');
    });

    els['btn-add-ai-20'].addEventListener('click', () => {
      AudioSFX.unlock();
      engine.addAIPlayers(20);
      Config.showToast('🤖 已加入 20 位 AI 玩家！準備逼爆地板！', 'success');
    });

    els['btn-clear-ai'].addEventListener('click', () => {
      AudioSFX.playClick();
      engine.clearAIPlayers();
      Config.showToast('已清除所有 AI 玩家');
    });

    els['btn-open-player-tab'].addEventListener('click', () => {
      AudioSFX.playClick();
      global.open(joinUrl, '_blank');
    });

    els['btn-start-game'].addEventListener('click', () => {
      AudioSFX.unlock();
      if (deck.length === 0) {
        Config.showToast('請先新增至少 1 條題目，或載入內建趣味題庫！', 'error');
        return;
      }
      if (engine.getPlayersArray().length === 0) {
        engine.addAIPlayers(20);
        Config.showToast('未有真實玩家入場，自動為你加入 20 位 AI 玩家開戰！', 'warn');
      }
      launchStage();
    });
  }

  function renderLobbyRoster(playerArr) {
    els['lobby-player-count'].textContent = String(playerArr.length);
    const listEl = els['lobby-player-list'];
    listEl.innerHTML = '';

    if (playerArr.length === 0) {
      listEl.innerHTML = '<div class="empty-hint">等待參加者掃碼入房，或按右上角加入 AI 玩家立即試玩！（點擊真人名字旁 ✕ 可踢出）</div>';
      return;
    }

    playerArr.forEach((p) => {
      const chip = document.createElement('div');
      chip.className = 'player-chip' + (p.isAI ? ' is-ai' : '');

      const cv = document.createElement('canvas');
      cv.width = 30;
      cv.height = 30;
      Avatar.renderThumbnail(cv, p.avatar, p.isLeader);

      const span = document.createElement('span');
      span.className = 'player-chip-name';
      span.textContent = (p.isAI ? '🤖 ' : '') + p.name;
      span.title = p.name;

      chip.appendChild(cv);
      if (els['setting-game-mode'] && els['setting-game-mode'].value === 'team') {
        const teamBtn = document.createElement('button');
        teamBtn.type = 'button';
        teamBtn.className = 'chip-team-toggle';
        teamBtn.title = '點擊切換紅／藍隊';
        teamBtn.textContent = p.team === 'red' ? '🔴' : '🔵';
        teamBtn.addEventListener('click', () => {
          AudioSFX.playClick();
          engine.setPlayerTeam(p.id, p.team === 'red' ? 'blue' : 'red');
        });
        chip.appendChild(teamBtn);
      }
      chip.appendChild(span);

      // Host Kick button for real participants
      if (!p.isAI && !p.isLocalDemo) {
        const kickBtn = document.createElement('button');
        kickBtn.type = 'button';
        kickBtn.className = 'chip-kick-btn';
        kickBtn.title = '移出此玩家';
        kickBtn.textContent = '✕';
        kickBtn.addEventListener('click', () => {
          AudioSFX.playClick();
          Network.hostKickPlayer(p.id);
          engine.removePlayer(p.id);
          Config.showToast('已將「' + p.name + '」移出房間', 'warn');
        });
        chip.appendChild(kickBtn);
      }

      listEl.appendChild(chip);
    });
  }

  // =========================================================================
  // Live Word Cloud Events
  // =========================================================================
  function bindWordCloudEvents(appCallbacks) {
    if (!els['btn-open-wordcloud']) return;

    els['btn-open-wordcloud'].addEventListener('click', () => {
      AudioSFX.unlock();
      AudioSFX.playClick();
      appCallbacks.showView('view-host-wordcloud');
      const promptText = (els['wc-prompt-input'].value || '').trim() || '用一個詞形容你今日嘅心情？';
      if (wordCloud) {
        wordCloud.setPrompt(promptText);
        setTimeout(() => wordCloud.resize(), 40);
      }
      Network.hostBroadcastState({
        roomMode: 'wordcloud',
        phase: 'wordcloud',
        wcPrompt: promptText
      });
    });

    els['btn-wc-update-prompt'].addEventListener('click', () => {
      AudioSFX.playClick();
      const promptText = (els['wc-prompt-input'].value || '').trim() || '請輸入你的想法';
      if (wordCloud) wordCloud.setPrompt(promptText);
      Network.hostBroadcastState({
        roomMode: 'wordcloud',
        phase: 'wordcloud',
        wcPrompt: promptText
      });
      Config.showToast('☁ 已同步更新全場文字雲題目！', 'success');
    });

    els['btn-wc-demo'].addEventListener('click', () => {
      AudioSFX.playClick();
      if (wordCloud) wordCloud.addDemoBatch();
    });

    els['btn-wc-clear'].addEventListener('click', () => {
      AudioSFX.playClick();
      if (wordCloud) wordCloud.clearAll();
      Network.hostClearWords();
      Config.showToast('🗑️ 已清空所有文字雲詞語');
    });

    els['btn-wc-export'].addEventListener('click', () => {
      AudioSFX.playClick();
      if (wordCloud) wordCloud.exportPNG();
      Config.showToast('📸 已匯出高清文字雲 PNG 海報！', 'success');
    });

    els['btn-wc-qr-toggle'].addEventListener('click', () => {
      AudioSFX.playClick();
      els['modal-stage-qr'].classList.remove('hidden');
    });

    if (els['wc-qr-corner']) {
      els['wc-qr-corner'].addEventListener('click', () => {
        AudioSFX.playClick();
        els['modal-stage-qr'].classList.remove('hidden');
      });
    }

    els['btn-wc-back-lobby'].addEventListener('click', () => {
      AudioSFX.playClick();
      Network.hostBroadcastState({ roomMode: 'quiz', phase: 'lobby', gameMode: els['setting-game-mode'] ? els['setting-game-mode'].value : 'classic' });
      appCallbacks.showView('view-host-lobby');
    });
  }

  // =========================================================================
  // DIY Question Manager Events
  // =========================================================================
  function bindQuestionEvents() {
    const tabBtns = document.querySelectorAll('.tab-btn');
    tabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        AudioSFX.playClick();
        tabBtns.forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        const target = document.getElementById(btn.dataset.tab);
        if (target) target.classList.add('active');
        if (btn.dataset.tab === 'tab-cloud') loadCloudDecks();
      });
    });

    if (els['btn-save-cloud-deck']) {
      els['btn-save-cloud-deck'].addEventListener('click', async () => {
        AudioSFX.playClick();
        if (deck.length === 0) {
          Config.showToast('目前題庫為空，請先加入題目再儲存！', 'error');
          return;
        }
        const title = (els['input-cloud-deck-title'].value || '').trim();
        if (!title) {
          Config.showToast('請先為題庫輸入一個名稱（例如：1月SQS1培訓）', 'warn');
          els['input-cloud-deck-title'].focus();
          return;
        }
        const btn = els['btn-save-cloud-deck'];
        btn.disabled = true;
        btn.textContent = '儲存中...';
        try {
          const existingList = await Network.hostListCloudDecks();
          const sameName = existingList.find((d) => d.title === title);
          await Network.hostSaveCloudDeck(title, deck, sameName ? sameName.id : null);
          Config.showToast('☁️ 已儲存「' + title + '」(' + deck.length + ' 題) 到伺服器！第二部機登入即可用', 'success');
          await loadCloudDecks();
        } catch (err) {
          Config.showToast('雲端儲存失敗：' + (err.message || '請確認已登入主持人帳號'), 'error');
        } finally {
          btn.disabled = false;
          btn.textContent = '☁️ 儲存到伺服器';
        }
      });
    }

    if (els['btn-refresh-cloud-decks']) {
      els['btn-refresh-cloud-decks'].addEventListener('click', () => {
        AudioSFX.playClick();
        loadCloudDecks();
      });
    }

    els['single-question-form'].addEventListener('submit', (e) => {
      e.preventDefault();
      AudioSFX.playClick();
      const ansRadio = document.querySelector('input[name="correctAns"]:checked');
      const item = Questions.sanitizeQuestion({
        q: els['input-q-text'].value,
        A: els['input-opt-a'].value,
        B: els['input-opt-b'].value,
        C: els['input-opt-c'].value,
        D: els['input-opt-d'].value,
        answer: ansRadio ? ansRadio.value : 'A'
      });
      if (!item) {
        Config.showToast('請填寫題目及最少 A、B 兩個選項！', 'error');
        return;
      }

      const editIdx = parseInt(els['edit-q-index'].value, 10);
      if (editIdx >= 0 && editIdx < deck.length) {
        deck[editIdx] = item;
        Config.showToast('✅ 已更新第 ' + (editIdx + 1) + ' 題！', 'success');
      } else {
        deck.push(item);
        Config.showToast('✅ 已新增題目！目前共 ' + deck.length + ' 題', 'success');
      }
      resetSingleForm();
      Questions.saveDeck(deck);
      renderDeckList();
    });

    els['btn-cancel-edit'].addEventListener('click', () => {
      AudioSFX.playClick();
      resetSingleForm();
    });

    els['btn-clear-questions'].addEventListener('click', () => {
      AudioSFX.playClick();
      deck = [];
      Questions.saveDeck(deck);
      renderDeckList();
      Config.showToast('已清空目前題庫');
    });

    els['btn-copy-template'].addEventListener('click', () => {
      AudioSFX.playClick();
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(Questions.BULK_TEMPLATE).then(() => {
          Config.showToast('📋 已複製空白格式範本！可直接貼到 Excel 或記事本編輯', 'success');
        }).catch(() => fallbackCopy(Questions.BULK_TEMPLATE));
      } else {
        fallbackCopy(Questions.BULK_TEMPLATE);
      }
      if (!els['bulk-import-textarea'].value.trim()) {
        els['bulk-import-textarea'].value = Questions.BULK_TEMPLATE;
        updateBulkPreview();
      }
    });

    els['bulk-import-textarea'].addEventListener('input', updateBulkPreview);

    els['btn-bulk-append'].addEventListener('click', () => {
      AudioSFX.playClick();
      const parsed = Questions.parseBulkText(els['bulk-import-textarea'].value);
      if (parsed.length === 0) {
        Config.showToast('未能解析到有效題目，請檢查格式（需包含題目、A/B/C/D 及正確答案）', 'error');
        return;
      }
      deck = deck.concat(parsed);
      Questions.saveDeck(deck);
      renderDeckList();
      els['bulk-import-textarea'].value = '';
      updateBulkPreview();
      Config.showToast('⚡ 成功追加匯入 ' + parsed.length + ' 條題目！', 'success');
      switchToDeckTab();
    });

    els['btn-bulk-replace'].addEventListener('click', () => {
      AudioSFX.playClick();
      const parsed = Questions.parseBulkText(els['bulk-import-textarea'].value);
      if (parsed.length === 0) {
        Config.showToast('未能解析到有效題目，請檢查格式！', 'error');
        return;
      }
      deck = parsed;
      Questions.saveDeck(deck);
      renderDeckList();
      els['bulk-import-textarea'].value = '';
      updateBulkPreview();
      Config.showToast('⚡ 已取代並匯入 ' + parsed.length + ' 條題目！', 'success');
      switchToDeckTab();
    });
  }

  function switchToDeckTab() {
    const firstTab = document.querySelector('.tab-btn[data-tab="tab-deck"]');
    if (firstTab) firstTab.click();
  }

  function updateBulkPreview() {
    const parsed = Questions.parseBulkText(els['bulk-import-textarea'].value);
    if (parsed.length > 0) {
      els['bulk-preview-count'].textContent = '✅ 已成功解析 ' + parsed.length + ' 條有效題目！';
    } else {
      els['bulk-preview-count'].textContent = '尚未偵測到有效題目';
    }
  }

  function resetSingleForm() {
    els['edit-q-index'].value = '-1';
    els['input-q-text'].value = '';
    els['input-opt-a'].value = '';
    els['input-opt-b'].value = '';
    els['input-opt-c'].value = '';
    els['input-opt-d'].value = '';
    const radA = document.querySelector('input[name="correctAns"][value="A"]');
    if (radA) radA.checked = true;
    els['btn-submit-q'].textContent = '＋ 新增題目';
    els['btn-cancel-edit'].classList.add('hidden');
  }

  function renderDeckList() {
    els['question-count-badge'].textContent = String(deck.length);
    const listEl = els['question-deck-list'];
    listEl.innerHTML = '';

    if (deck.length === 0) {
      listEl.innerHTML = '<div class="empty-hint">目前未有題目！可直接在上方逐題輸入、批量貼上，或到「內建趣味題庫」一鍵載入。</div>';
      return;
    }

    deck.forEach((item, idx) => {
      const card = document.createElement('div');
      card.className = 'q-item';

      const main = document.createElement('div');
      main.className = 'q-item-main';

      const title = document.createElement('div');
      title.className = 'q-item-title';
      title.textContent = (idx + 1) + '. ' + item.q;
      main.appendChild(title);

      const opts = document.createElement('div');
      opts.className = 'q-item-opts';
      Config.ZONES.forEach((z) => {
        const pill = document.createElement('span');
        pill.className = 'q-opt-pill' + (item.answer === z ? ' is-correct' : '');
        pill.textContent = z + ': ' + item[z] + (item.answer === z ? ' ✓' : '');
        opts.appendChild(pill);
      });
      main.appendChild(opts);

      const actions = document.createElement('div');
      actions.className = 'q-item-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-xs btn-white';
      editBtn.textContent = '編輯';
      editBtn.addEventListener('click', () => {
        els['edit-q-index'].value = String(idx);
        els['input-q-text'].value = item.q;
        els['input-opt-a'].value = item.A;
        els['input-opt-b'].value = item.B;
        els['input-opt-c'].value = item.C;
        els['input-opt-d'].value = item.D;
        const rad = document.querySelector('input[name="correctAns"][value="' + item.answer + '"]');
        if (rad) rad.checked = true;
        els['btn-submit-q'].textContent = '💾 儲存修改';
        els['btn-cancel-edit'].classList.remove('hidden');
        els['input-q-text'].focus();
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-xs btn-danger-outline';
      delBtn.textContent = '✕';
      delBtn.addEventListener('click', () => {
        AudioSFX.playClick();
        deck.splice(idx, 1);
        Questions.saveDeck(deck);
        renderDeckList();
      });

      actions.appendChild(editBtn);
      actions.appendChild(delBtn);
      card.appendChild(main);
      card.appendChild(actions);
      listEl.appendChild(card);
    });
  }

  async function loadCloudDecks() {
    const listEl = els['cloud-decks-list'];
    if (!listEl) return;
    listEl.innerHTML = '<div class="empty-hint">載入伺服器題庫中...</div>';
    try {
      const decks = await Network.hostListCloudDecks();
      listEl.innerHTML = '';
      if (!decks || decks.length === 0) {
        listEl.innerHTML = '<div class="empty-hint">暫時未有已儲存嘅雲端題庫。喺上方輸入名稱再按「☁️ 儲存到伺服器」即可建立！</div>';
        return;
      }
      decks.forEach((d) => {
        const card = document.createElement('div');
        card.className = 'cloud-deck-card';

        const info = document.createElement('div');
        info.className = 'cloud-deck-info';

        const t = document.createElement('div');
        t.className = 'cloud-deck-title';
        t.textContent = '☁️ ' + (d.title || '未命名題庫') + '（' + (d.questions ? d.questions.length : 0) + ' 題）';

        const meta = document.createElement('div');
        meta.className = 'cloud-deck-meta';
        const dtStr = d.updatedAt ? new Date(d.updatedAt).toLocaleString('zh-HK', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
        meta.textContent = (d.updatedBy ? d.updatedBy + ' · ' : '') + (dtStr ? '更新於 ' + dtStr : '');

        info.appendChild(t);
        info.appendChild(meta);

        const acts = document.createElement('div');
        acts.className = 'cloud-deck-actions';

        const loadBtn = document.createElement('button');
        loadBtn.type = 'button';
        loadBtn.className = 'btn btn-xs btn-teal';
        loadBtn.textContent = '📥 載入使用';
        loadBtn.addEventListener('click', () => {
          AudioSFX.playClick();
          deck = (d.questions || []).map((q) => Object.assign({}, q));
          Questions.saveDeck(deck);
          if (els['input-cloud-deck-title']) els['input-cloud-deck-title'].value = d.title || '';
          renderDeckList();
          Config.showToast('☁️ 已由伺服器載入「' + d.title + '」（' + deck.length + ' 題）！', 'success');
          switchToDeckTab();
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-xs btn-danger-outline';
        delBtn.textContent = '🗑️';
        delBtn.title = '刪除此雲端題庫';
        delBtn.addEventListener('click', async () => {
          AudioSFX.playClick();
          try {
            await Network.hostDeleteCloudDeck(d.id);
            Config.showToast('已刪除雲端題庫「' + d.title + '」');
            loadCloudDecks();
          } catch (err) {
            Config.showToast('刪除失敗：' + (err.message || ''), 'error');
          }
        });

        acts.appendChild(loadBtn);
        acts.appendChild(delBtn);
        card.appendChild(info);
        card.appendChild(acts);
        listEl.appendChild(card);
      });
    } catch (err) {
      listEl.innerHTML = '<div class="empty-hint">未能讀取伺服器題庫（請先登入主持人帳號並確認已套用最新 database.rules.json）。</div>';
    }
  }

  function renderPresetPacks() {
    const grid = els['preset-packs-grid'];
    grid.innerHTML = '';
    Questions.PRESET_PACKS.forEach((pack) => {
      const card = document.createElement('div');
      card.className = 'preset-card';
      card.innerHTML =
        '<h4>' + pack.title + ' (' + pack.questions.length + ' 題)</h4>' +
        '<p>' + pack.desc + '</p>';

      const acts = document.createElement('div');
      acts.className = 'preset-card-actions';

      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'btn btn-xs btn-teal';
      loadBtn.textContent = '一鍵載入';
      loadBtn.addEventListener('click', () => {
        AudioSFX.playClick();
        deck = pack.questions.map((q) => Object.assign({}, q));
        Questions.saveDeck(deck);
        renderDeckList();
        Config.showToast('🎁 已載入「' + pack.title + '」(' + deck.length + ' 題)！', 'success');
        switchToDeckTab();
      });

      const appendBtn = document.createElement('button');
      appendBtn.type = 'button';
      appendBtn.className = 'btn btn-xs btn-white';
      appendBtn.textContent = '＋ 追加';
      appendBtn.addEventListener('click', () => {
        AudioSFX.playClick();
        deck = deck.concat(pack.questions.map((q) => Object.assign({}, q)));
        Questions.saveDeck(deck);
        renderDeckList();
        Config.showToast('＋ 已追加 ' + pack.questions.length + ' 題，共 ' + deck.length + ' 題！', 'success');
      });

      acts.appendChild(loadBtn);
      acts.appendChild(appendBtn);
      card.appendChild(acts);
      grid.appendChild(card);
    });
  }

  // =========================================================================
  // Live Big-Screen Stage Events & HUD Updates
  // =========================================================================
  function launchStage() {
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    document.getElementById('view-host-stage').classList.add('active');
    els['stage-podium-overlay'].classList.add('hidden');
    els['stage-result-banner'].classList.add('hidden');
    els['stage-options-strip'].classList.remove('hidden');

    const readSec = parseInt(els['setting-read-sec'].value, 10) || 10;
    const runSec = parseInt(els['setting-run-sec'].value, 10) || 20;
    const manualNext = !els['setting-next-mode'] || els['setting-next-mode'].value !== 'auto';
    const gameMode = els['setting-game-mode'] ? els['setting-game-mode'].value : 'classic';
    const bossName = els['input-boss-name'] ? els['input-boss-name'].value.trim() : 'SQS 1 迷思大魔王';

    engine.resize();
    engine.startLoop();
    engine.startGame(deck, { readSec, runSec, manualNext, gameMode, bossName });
  }

  function ensureLocalDemoPlayer() {
    if (!localDemoPlayerId) {
      localDemoPlayerId = 'local_hero';
      engine.upsertPlayer(localDemoPlayerId, {
        name: '我(親自參戰)',
        avatar: Avatar.encode(0, 6, 2),
        isAI: false,
        isLocalDemo: true
      });
    }
    return localDemoPlayerId;
  }

  function bindStageEvents(appCallbacks) {
    els['btn-stage-exit'].addEventListener('click', () => {
      AudioSFX.playClick();
      engine.stop();
      els['host-mini-pad'].classList.add('hidden');
      Network.hostBroadcastState({ roomMode: 'quiz', phase: 'lobby', gameMode: els['setting-game-mode'] ? els['setting-game-mode'].value : 'classic' });
      appCallbacks.showView('view-host-lobby');
    });

    els['btn-stage-mute'].addEventListener('click', () => {
      AudioSFX.toggleMute();
      syncMuteButtons();
    });

    if (els['btn-stage-skip-read']) {
      els['btn-stage-skip-read'].addEventListener('click', () => {
        AudioSFX.playClick();
        engine.skipReading();
      });
    }

    const goNextRound = () => {
      AudioSFX.playClick();
      engine.nextRound();
    };
    els['btn-stage-next'].addEventListener('click', goNextRound);
    if (els['btn-result-next']) {
      els['btn-result-next'].addEventListener('click', goNextRound);
    }
    global.addEventListener('keydown', (e) => {
      if (!document.getElementById('view-host-stage').classList.contains('active')) return;
      if (e.code === 'Space' || e.code === 'Enter') {
        if (!els['btn-stage-next'].classList.contains('hidden')) {
          e.preventDefault();
          goNextRound();
        }
      }
    });

    els['btn-stage-qr-toggle'].addEventListener('click', () => {
      AudioSFX.playClick();
      els['modal-stage-qr'].classList.remove('hidden');
    });

    els['btn-close-stage-qr'].addEventListener('click', () => {
      els['modal-stage-qr'].classList.add('hidden');
    });

    // Solo Mini Phone Pad
    els['btn-toggle-mini-pad'].addEventListener('click', () => {
      AudioSFX.unlock();
      ensureLocalDemoPlayer();
      els['host-mini-pad'].classList.toggle('hidden');
      if (!els['host-mini-pad'].classList.contains('hidden')) {
        Config.showToast('📱 已加入「我(親自參戰)」！衝刺階段按 A/B/C/D 或鍵盤即可走位', 'success');
      }
    });

    els['btn-close-mini-pad'].addEventListener('click', () => {
      els['host-mini-pad'].classList.add('hidden');
    });

    document.querySelectorAll('.mini-pad-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        triggerMiniPadZone(btn.dataset.zone);
      });
    });

    global.addEventListener('keydown', (e) => {
      if (els['host-mini-pad'].classList.contains('hidden')) return;
      if (!document.getElementById('view-host-stage').classList.contains('active')) return;
      const key = e.key.toUpperCase();
      if (Config.ZONES.includes(key)) {
        triggerMiniPadZone(key);
      }
    });

    els['btn-play-again'].addEventListener('click', () => {
      AudioSFX.playClick();
      launchStage();
    });

    els['btn-podium-lobby'].addEventListener('click', () => {
      AudioSFX.playClick();
      engine.stop();
      Network.hostBroadcastState({ roomMode: 'quiz', phase: 'lobby', gameMode: els['setting-game-mode'] ? els['setting-game-mode'].value : 'classic' });
      appCallbacks.showView('view-host-lobby');
    });
  }

  function triggerMiniPadZone(zone) {
    if (engine.getPhase() !== 'running') {
      els['mini-pad-status'].textContent = '🔒 地板鎖定中，等衝刺開始！';
      return;
    }
    const id = ensureLocalDemoPlayer();
    engine.setPlayerTarget(id, zone);
    document.querySelectorAll('.mini-pad-btn').forEach((b) => {
      b.classList.toggle('is-selected', b.dataset.zone === zone);
    });
    els['mini-pad-status'].textContent = '🏃 衝向 ' + zone + ' 區地板！可隨時反悔';
  }

  function handleLiveCounts(counts) {
    const now = performance.now();
    if (now - lastCountUpdate < 140) return;
    lastCountUpdate = now;
    els['stage-opt-count-a'].textContent = counts.A + '人';
    els['stage-opt-count-b'].textContent = counts.B + '人';
    els['stage-opt-count-c'].textContent = counts.C + '人';
    els['stage-opt-count-d'].textContent = counts.D + '人';
  }

  function handleEngineState(st) {
    // Broadcast compact state to connected Firebase / BroadcastChannel phones
    Network.hostBroadcastState({
      roomMode: 'quiz',
      gameMode: st.gameMode || 'classic',
      boss: st.boss || null,
      teamScores: st.teamScores || null,
      phase: st.phase,
      qIndex: st.qIndex,
      qTotal: st.qTotal,
      timer: st.timer,
      question: st.question || null,
      correctAnswer: st.correctAnswer,
      explain: st.phase === 'collapse' && st.roundSummary ? (st.roundSummary.explain || '') : '',
      scores: st.scores,
      leaders: st.leaders
    });

    // Team Scoreboard visibility & values
    if (els['stage-team-board']) {
      const isTeam = st.gameMode === 'team' && st.teamScores;
      els['stage-team-board'].classList.toggle('hidden', !isTeam);
      if (isTeam) {
        els['team-score-red'].textContent = String(st.teamScores.red);
        els['team-score-blue'].textContent = String(st.teamScores.blue);
      }
    }

    // Leaderboard title
    if (els['stage-lb-title']) {
      els['stage-lb-title'].textContent = st.gameMode === 'boss' ? '⚔️ MVP 輸出榜' : '🏆 即時積分榜';
    }

    // Skip-reading button visibility
    if (els['btn-stage-skip-read']) {
      els['btn-stage-skip-read'].classList.toggle('hidden', st.phase !== 'reading');
    }

    // Update top question progress
    if (st.phase !== 'podium') {
      els['stage-q-progress'].textContent = '第 ' + (st.qIndex + 1) + ' / ' + st.qTotal + ' 題';
    } else {
      els['stage-q-progress'].textContent = '🎉 活動完成';
    }

    // Toggle 2-option strip for Poll mode
    const isPoll = st.gameMode === 'poll';
    els['stage-options-strip'].classList.toggle('poll-2-col', isPoll);
    document.querySelectorAll('.stage-opt-card').forEach((card) => {
      const z = card.dataset.zone;
      card.classList.toggle('hidden', isPoll && (z === 'C' || z === 'D'));
    });

    // Update Question & Options
    if (st.question) {
      els['stage-question-text'].textContent = st.question.q;
      els['stage-opt-text-a'].textContent = st.question.A;
      els['stage-opt-text-b'].textContent = st.question.B;
      els['stage-opt-text-c'].textContent = st.question.C;
      els['stage-opt-text-d'].textContent = st.question.D;
    }

    // Update counts
    if (st.counts) {
      els['stage-opt-count-a'].textContent = st.counts.A + '人';
      els['stage-opt-count-b'].textContent = st.counts.B + '人';
      els['stage-opt-count-c'].textContent = st.counts.C + '人';
      els['stage-opt-count-d'].textContent = st.counts.D + '人';
    }

    const banner = els['stage-phase-banner'];
    const orb = els['stage-timer-orb'];
    banner.className = 'phase-badge';
    orb.classList.remove('timer-urgent');
    els['btn-stage-next'].classList.add('hidden');

    document.querySelectorAll('.stage-opt-card').forEach((c) => {
      c.classList.remove('is-wrong-reveal', 'is-correct-reveal');
    });

    if (st.phase === 'reading') {
      banner.classList.add('phase-reading');
      banner.textContent = st.gameMode === 'boss'
        ? '🐉 睇題時間（準備聯手攻擊中央大魔王！）'
        : '📖 階段一：純閱讀時間（地板鎖定，先睇清楚題目！）';
      els['stage-timer-value'].textContent = String(st.timer);
      els['stage-result-banner'].classList.add('hidden');
      els['mini-pad-status'].textContent = '📖 睇題目中（地板鎖定）';
      document.querySelectorAll('.mini-pad-btn').forEach((b) => b.classList.remove('is-selected'));
    } else if (st.phase === 'running') {
      banner.classList.add('phase-running');
      banner.textContent = st.gameMode === 'boss'
        ? '⚔️ 快出招！愈快答啱對 Boss 傷害愈高！'
        : (st.gameMode === 'poll'
          ? '🗳️ 自由站隊投票！隨時可改變主意！'
          : '🏃 階段二：自由衝刺！隨時可反悔轉區！');
      els['stage-timer-value'].textContent = String(st.timer);
      if (st.timer <= 3) orb.classList.add('timer-urgent');
      els['mini-pad-status'].textContent = '⚡ 快撳 A/B/C/D 走位！';
    } else if (st.phase === 'warning') {
      banner.classList.add('phase-collapse');
      banner.textContent = st.gameMode === 'boss'
        ? '⚡ 蓄力完成！全場準備合體攻擊 Boss...'
        : (st.gameMode === 'poll'
          ? '🗳️ 投票截止！正在統計全場分佈...'
          : '⚠️ 時間到！錯誤地板出現紅色裂紋...');
      els['stage-timer-value'].textContent = '0';
      orb.classList.add('timer-urgent');
      els['mini-pad-status'].textContent = '⚠️ 時間到！鎖定位置！';
    } else if (st.phase === 'collapse') {
      banner.classList.add('phase-collapse');
      els['stage-timer-value'].textContent = '✓';
      els['btn-stage-next'].classList.remove('hidden');

      if (st.gameMode === 'poll') {
        banner.textContent = '🗳️ 投票分佈結果出爐！';
      } else if (st.gameMode === 'boss') {
        banner.textContent = '💥 合體攻擊結算！';
        document.querySelectorAll('.stage-opt-card').forEach((c) => {
          if (c.dataset.zone === st.correctAnswer) c.classList.add('is-correct-reveal');
          else c.classList.add('is-wrong-reveal');
        });
      } else {
        banner.textContent = '💥 階段三：地板塌陷結算！';
        document.querySelectorAll('.stage-opt-card').forEach((c) => {
          if (c.dataset.zone === st.correctAnswer) c.classList.add('is-correct-reveal');
          else c.classList.add('is-wrong-reveal');
        });
      }

      if (st.roundSummary) {
        const s = st.roundSummary;
        if (s.isPoll) {
          els['stage-result-title'].textContent = '🗳️ 全場投票站隊分佈';
          const total = Math.max(1, s.total || ((s.counts.A || 0) + (s.counts.B || 0)));
          const pctA = Math.round(((s.counts.A || 0) / total) * 100);
          const pctB = 100 - pctA;
          els['stage-result-sub'].textContent =
            'A（' + (s.optionA || 'A') + '）：' + (s.counts.A || 0) + '人 (' + pctA + '%) ｜ ' +
            'B（' + (s.optionB || 'B') + '）：' + (s.counts.B || 0) + '人 (' + pctB + '%)';
        } else if (s.isBoss) {
          els['stage-result-title'].textContent =
            '✅ 正確答案：' + s.correctAnswer + '（' + s.correctOptionText + '）';
          els['stage-result-sub'].textContent = s.bossDefeated
            ? '🎉 全場 ' + s.winnerCount + ' 人合體暴擊 -' + s.roundDamage + ' HP！成功擊敗 Boss！'
            : '⚔️ ' + s.winnerCount + ' 人合體暴擊 -' + s.roundDamage + ' HP（Boss 剩餘 ' + s.bossHp + ' / ' + s.bossMaxHp + ' HP）｜' + s.loserCount + ' 人 MISS 暈眩（不扣血）';
        } else {
          els['stage-result-title'].textContent =
            '✅ 正確答案：' + s.correctAnswer + '（' + s.correctOptionText + '）';
          els['stage-result-sub'].textContent =
            s.winnerCount +
            ' 人過關（+' +
            s.totalGain +
            ' 分' +
            (s.underdogBonus > 0 ? '，含 🔥 冷門加成 +' + s.underdogBonus : '') +
            '）｜' +
            s.loserCount +
            ' 人跌落街！';
        }

        if (els['stage-result-explain']) {
          if (s.explain) {
            els['stage-result-explain'].textContent = '💡 ' + s.explain;
            els['stage-result-explain'].classList.remove('hidden');
          } else {
            els['stage-result-explain'].classList.add('hidden');
          }
        }
        if (els['btn-result-next']) {
          const isLast = st.qIndex + 1 >= st.qTotal || (s.isBoss && s.bossDefeated);
          els['btn-result-next'].textContent = isLast ? '🏆 查看最終頒獎台（空白鍵） →' : '下一題（空白鍵） →';
          els['btn-result-next'].classList.remove('hidden');
        }
        els['stage-result-banner'].classList.remove('hidden');
      }
    } else if (st.phase === 'podium') {
      banner.classList.add('phase-podium');
      banner.textContent = '🏆 派對大結局！頒獎典禮！';
      els['stage-question-text'].textContent = st.gameMode === 'boss' ? '🐉 合作打 Boss 榮譽頒獎台' : '互動工具箱 最終頒獎台';
      els['stage-timer-value'].textContent = '👑';
      els['stage-result-banner'].classList.add('hidden');
      els['stage-options-strip'].classList.add('hidden');
      renderPodiumOverlay(st);
    }

    renderStageLeaderboard(st.leaderboard || [], st.gameMode);
  }

  function renderStageLeaderboard(lb, gameMode) {
    const list = els['stage-lb-list'];
    list.innerHTML = '';
    const top = lb.slice(0, 6);
    top.forEach((p, idx) => {
      const li = document.createElement('li');
      li.className = 'lb-row' + (p.isLeader ? ' is-leader' : '');

      const rank = document.createElement('span');
      rank.className = 'lb-rank';
      rank.textContent = p.isLeader ? '👑' : String(idx + 1);

      const name = document.createElement('span');
      name.className = 'lb-name';
      const teamDot = gameMode === 'team' ? (p.team === 'red' ? '🔴 ' : '🔵 ') : '';
      name.textContent = teamDot + p.name;

      const size = document.createElement('span');
      size.className = 'lb-size';
      size.textContent = p.targetScale.toFixed(1) + 'x';

      const score = document.createElement('span');
      score.className = 'lb-score';
      score.textContent = gameMode === 'boss' ? (p.score + ' DMG') : String(p.score);

      li.appendChild(rank);
      li.appendChild(name);
      li.appendChild(size);
      li.appendChild(score);
      list.appendChild(li);
    });
  }

  function renderPodiumOverlay(st) {
    const lb = st.leaderboard || [];
    const rank1 = st.podiumRank1 || [];
    els['stage-podium-overlay'].classList.remove('hidden');

    if (st.gameMode === 'boss' && st.boss) {
      els['podium-crown-badge'].textContent = st.boss.defeated ? '⚔️ 討伐大成功 ⚔️' : '⚔️ 討伐戰結算 ⚔️';
      const mvp = rank1[0];
      els['podium-winner-headline'].textContent =
        (st.boss.defeated ? '🎉 成功擊敗「' + st.boss.name + '」！' : '💪 聯手重創「' + st.boss.name + '」！') +
        (mvp ? ' MVP：' + mvp.name + '（' + mvp.score + ' 傷害）' : '');
    } else if (st.gameMode === 'team' && st.teamScores) {
      els['podium-crown-badge'].textContent = '⚔️ 分組大對決賽果 ⚔️';
      const { red, blue } = st.teamScores;
      const winText = red > blue ? '🔴 紅隊大獲全勝！' : (blue > red ? '🔵 藍隊大獲全勝！' : '🤝 紅藍兩隊平分秋色！');
      els['podium-winner-headline'].textContent = winText + '（紅隊 ' + red + ' 分 vs 藍隊 ' + blue + ' 分）';
    } else if (st.gameMode === 'poll') {
      els['podium-crown-badge'].textContent = '🗳️ 互動投票完成 🗳️';
      els['podium-winner-headline'].textContent = '多謝全場 ' + lb.length + ' 位參加者踴躍表態！';
    } else {
      els['podium-crown-badge'].textContent = '👑 最終頒獎台 👑';
      if (rank1.length > 1) {
        els['podium-winner-headline'].textContent =
          '🔥 ' + rank1.length + ' 位巨無霸並列冠軍逼爆頒獎台：' + rank1.map((p) => p.name).join('、');
      } else if (rank1.length === 1) {
        els['podium-winner-headline'].textContent =
          '👑 巨無霸總冠軍：' + rank1[0].name + '（' + rank1[0].score + ' 分｜體型 ' + rank1[0].targetScale.toFixed(1) + 'x）';
      } else {
        els['podium-winner-headline'].textContent = '派對結束！';
      }
    }

    const strip = els['podium-full-ranking'];
    strip.innerHTML = '';
    lb.slice(0, 8).forEach((p, idx) => {
      const pill = document.createElement('span');
      pill.className = 'podium-rank-pill' + (p.isLeader ? ' rank-1' : '');
      const unit = st.gameMode === 'boss' ? ' DMG' : '分';
      pill.textContent = (p.isLeader ? '👑 ' : '#' + (idx + 1) + ' ') + p.name + ' · ' + p.score + unit;
      strip.appendChild(pill);
    });
  }

  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      Config.showToast('📋 已複製到剪貼簿！', 'success');
    } catch (_) {
      Config.showToast('請手動複製內容', 'warn');
    }
    ta.remove();
  }

  global.FloorBattle = global.FloorBattle || {};
  global.FloorBattle.HostUI = {
    init,
    openNewRoom,
    updateRoomDisplays
  };
})(window);
