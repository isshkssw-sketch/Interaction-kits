/**
 * ISS-HK SSW 互動工具箱 v2 — Player Join, 28-Char Avatar Studio & Mobile Controller
 * Supports: 16 Cube Pets + 12 Mini Characters tabs, Profanity Filter, Host Kick handling,
 * Boss Anti-Cheat per-phone option shuffling, Team badge, and Live Word Cloud input.
 */
(function (global) {
  'use strict';

  const Config = global.FloorBattle.Config;
  const AudioSFX = global.FloorBattle.Audio;
  const Avatar = global.FloorBattle.Avatar;
  const Network = global.FloorBattle.Network;

  const SLOT_CIRCLES = ['①', '②', '③', '④'];

  let activeCat = 'pet';
  let selectedColor = 0;
  let selectedHat = 1;
  let selectedFace = 0;
  let previewRaf = null;
  let previewPhase = 0;
  let currentZone = '';
  let currentRoomPin = '';
  let currentPlayerName = '';
  let selectedTeam = 'auto';
  let currentGameMode = 'classic';
  let lastPhase = 'lobby';
  let appCallbacksRef = null;

  const els = {};

  function cacheDom() {
    const ids = [
      'btn-player-back-home', 'player-join-form', 'input-player-pin', 'input-player-name',
      'player-avatar-preview', 'btn-random-avatar', 'avatar-code-pill',
      'picker-colors', 'picker-hats', 'picker-faces', 'btn-join-room-submit',
      // Controller
      'ctrl-avatar-mini', 'ctrl-player-name', 'ctrl-team-badge', 'ctrl-crown-badge', 'ctrl-room-pin',
      'ctrl-team-switch-bar', 'btn-ctrl-join-red', 'btn-ctrl-join-blue',
      'ctrl-size-badge', 'ctrl-score-label', 'ctrl-score-val', 'ctrl-status-banner', 'ctrl-status-title',
      'ctrl-status-sub', 'ctrl-wordcloud-panel', 'ctrl-wc-prompt', 'ctrl-wc-form', 'ctrl-wc-input', 'ctrl-wc-sent-list',
      'ctrl-question-card', 'ctrl-shuffle-badge', 'ctrl-question-text', 'ctrl-explain-box',
      'ctrl-opt-text-a', 'ctrl-opt-text-b', 'ctrl-opt-text-c', 'ctrl-opt-text-d',
      'ctrl-pad-grid', 'ctrl-selected-text', 'btn-player-leave'
    ];
    ids.forEach((id) => {
      els[id] = document.getElementById(id);
    });
  }

  function shuffleArray(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = a[i];
      a[i] = a[j];
      a[j] = tmp;
    }
    return a;
  }

  function init(appCallbacks) {
    appCallbacksRef = appCallbacks;
    cacheDom();
    randomizeAvatar();
    buildPickers();
    startPreviewLoop();

    // Category tabs (16 Cube Pets vs 12 Mini Characters)
    document.querySelectorAll('.cat-tab-btn').forEach((tab) => {
      tab.addEventListener('click', () => {
        AudioSFX.playClick();
        activeCat = tab.dataset.cat || 'pet';
        document.querySelectorAll('.cat-tab-btn').forEach((t) => {
          t.classList.toggle('active', t.dataset.cat === activeCat);
        });
        renderCharacterSwatches();
      });
    });

    // Free Team Picker on Join screen
    document.querySelectorAll('.team-pick-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        AudioSFX.playClick();
        selectedTeam = btn.dataset.team || 'auto';
        document.querySelectorAll('.team-pick-btn').forEach((b) => {
          b.classList.toggle('active', b.dataset.team === selectedTeam);
        });
      });
    });

    // Free Team Switcher in Lobby controller
    const switchTeam = (team) => {
      AudioSFX.playClick();
      selectedTeam = team;
      Network.playerSendTeam(team);
      if (els['ctrl-team-badge']) {
        els['ctrl-team-badge'].textContent = team === 'red' ? '🔴 紅隊' : '🔵 藍隊';
        els['ctrl-team-badge'].className = 'team-badge-mini team-badge-' + team;
      }
      Config.showToast('已切換至 ' + (team === 'red' ? '🔴 紅隊' : '🔵 藍隊') + '！', 'success');
    };
    if (els['btn-ctrl-join-red']) els['btn-ctrl-join-red'].addEventListener('click', () => switchTeam('red'));
    if (els['btn-ctrl-join-blue']) els['btn-ctrl-join-blue'].addEventListener('click', () => switchTeam('blue'));

    els['btn-player-back-home'].addEventListener('click', () => {
      AudioSFX.playClick();
      appCallbacks.showView('view-home');
    });

    els['btn-random-avatar'].addEventListener('click', () => {
      AudioSFX.playClick();
      randomizeAvatar();
      renderCharacterSwatches();
      syncPickerHighlight();
    });

    els['player-join-form'].addEventListener('submit', async (e) => {
      e.preventDefault();
      AudioSFX.unlock();
      const pin = els['input-player-pin'].value.trim();
      const rawName = els['input-player-name'].value.trim();
      const name = Config.sanitizeUserText(rawName, 10);

      if (!/^\d{4}$/.test(pin)) {
        Config.showToast('請輸入大螢幕上的 4 位數字房號！', 'error');
        return;
      }
      if (!name) {
        Config.showToast('請輸入你的暱稱！', 'error');
        return;
      }
      if (Config.containsProfanity(name)) {
        Config.showToast('暱稱包含不雅字眼，請換一個友善暱稱 😊', 'error');
        return;
      }

      const submitBtn = els['btn-join-room-submit'];
      submitBtn.disabled = true;
      submitBtn.textContent = '連線入房中...';

      const avatarCode = Avatar.encode(selectedColor, selectedHat, selectedFace);
      try {
        await Network.playerJoinRoom(
          pin,
          { name, avatar: avatarCode, team: selectedTeam },
          {
            onStateUpdate: handleHostState,
            onKicked: () => {
              Network.disconnect();
              appCallbacks.showView('view-home');
              Config.showToast('你已被主持人移出房間', 'warn');
            }
          }
        );

        currentRoomPin = pin;
        currentPlayerName = name;
        currentZone = '';
        lastPhase = 'lobby';

        els['ctrl-player-name'].textContent = name;
        els['ctrl-room-pin'].textContent = pin;
        els['ctrl-score-val'].textContent = '0';
        els['ctrl-size-badge'].textContent = '體型 1.0x';
        els['ctrl-crown-badge'].classList.add('hidden');
        if (els['ctrl-team-badge']) els['ctrl-team-badge'].classList.add('hidden');
        if (els['ctrl-wc-sent-list']) els['ctrl-wc-sent-list'].innerHTML = '';
        Avatar.renderThumbnail(els['ctrl-avatar-mini'], avatarCode, false);

        AudioSFX.playJoin();
        appCallbacks.showView('view-player-controller');
        Config.showToast('🎉 成功進入房間 ' + pin + '！望住大螢幕啦！', 'success');
      } catch (err) {
        Config.showToast(err.message || '無法加入房間，請確認房號', 'error');
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = '🚀 加入房間！';
      }
    });

    // Word Cloud submission form
    if (els['ctrl-wc-form']) {
      els['ctrl-wc-form'].addEventListener('submit', async (e) => {
        e.preventDefault();
        AudioSFX.unlock();
        const clean = Config.sanitizeUserText(els['ctrl-wc-input'].value, 15);
        if (!clean) return;
        if (Config.containsProfanity(clean)) {
          Config.showToast('詞語包含不雅字眼，請換一個正面詞語 😊', 'error');
          return;
        }
        try {
          await Network.playerSendWord(clean, currentPlayerName);
          AudioSFX.playClick();
          els['ctrl-wc-input'].value = '';
          const chip = document.createElement('span');
          chip.className = 'wc-sent-chip';
          chip.textContent = '✓ ' + clean;
          els['ctrl-wc-sent-list'].prepend(chip);
          Config.showToast('☁ 已發送到大螢幕文字牆！', 'success');
        } catch (err) {
          Config.showToast('發送失敗，請重試', 'error');
        }
      });
    }

    // Huge Mobile 4-Button Controller
    document.querySelectorAll('.ctrl-btn').forEach((btn) => {
      const pressHandler = (ev) => {
        ev.preventDefault();
        if (els['ctrl-pad-grid'].classList.contains('pad-locked')) return;
        const zone = btn.dataset.zone;
        selectZone(zone);
      };
      btn.addEventListener('pointerdown', pressHandler);
    });

    // Keyboard A/B/C/D support for desktop second-tab testers
    global.addEventListener('keydown', (e) => {
      if (!document.getElementById('view-player-controller').classList.contains('active')) return;
      if (els['ctrl-pad-grid'].classList.contains('hidden')) return;
      if (els['ctrl-pad-grid'].classList.contains('pad-locked')) return;
      if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
      const k = e.key.toUpperCase();
      const allowed = currentGameMode === 'poll' ? ['A', 'B'] : Config.ZONES;
      if (allowed.includes(k)) {
        selectZone(k);
      }
    });

    els['btn-player-leave'].addEventListener('click', () => {
      AudioSFX.playClick();
      Network.disconnect();
      appCallbacks.showView('view-home');
    });
  }

  function prefillPin(pin) {
    if (pin && /^\d{4}$/.test(pin)) {
      els['input-player-pin'].value = pin;
    }
  }

  function randomizeAvatar() {
    selectedColor = Math.floor(Math.random() * Avatar.COLORS.length);
    selectedHat = Math.floor(Math.random() * Avatar.HATS.length);
    selectedFace = Math.floor(Math.random() * Avatar.FACES.length);
    const chosen = Avatar.COLORS[selectedColor];
    if (chosen && chosen.cat) {
      activeCat = chosen.cat;
      document.querySelectorAll('.cat-tab-btn').forEach((t) => {
        t.classList.toggle('active', t.dataset.cat === activeCat);
      });
    }
    updateCodePill();
  }

  function updateCodePill() {
    if (els['avatar-code-pill']) {
      els['avatar-code-pill'].textContent = '代碼 ' + Avatar.encode(selectedColor, selectedHat, selectedFace);
    }
  }

  function renderCharacterSwatches() {
    els['picker-colors'].innerHTML = '';
    Avatar.COLORS.filter((c) => (c.cat || 'pet') === activeCat).forEach((c) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch-btn pet-swatch-btn';
      btn.title = c.name;
      btn.dataset.id = String(c.id);
      const img = document.createElement('img');
      img.src = c.src;
      img.alt = c.name;
      img.className = 'pet-swatch-img';
      const lbl = document.createElement('span');
      lbl.className = 'pet-swatch-name';
      lbl.textContent = c.name;
      btn.appendChild(img);
      btn.appendChild(lbl);
      btn.addEventListener('click', () => {
        AudioSFX.playClick();
        selectedColor = c.id;
        syncPickerHighlight();
      });
      els['picker-colors'].appendChild(btn);
    });
    syncPickerHighlight();
  }

  function buildPickers() {
    renderCharacterSwatches();

    // Hats
    els['picker-hats'].innerHTML = '';
    Avatar.HATS.forEach((h) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pick-chip';
      btn.textContent = h.name;
      btn.dataset.id = String(h.id);
      btn.addEventListener('click', () => {
        AudioSFX.playClick();
        selectedHat = h.id;
        syncPickerHighlight();
      });
      els['picker-hats'].appendChild(btn);
    });

    // Aura / Bases
    els['picker-faces'].innerHTML = '';
    Avatar.FACES.forEach((f) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pick-chip';
      btn.textContent = f.name;
      btn.dataset.id = String(f.id);
      btn.addEventListener('click', () => {
        AudioSFX.playClick();
        selectedFace = f.id;
        syncPickerHighlight();
      });
      els['picker-faces'].appendChild(btn);
    });

    syncPickerHighlight();
  }

  function syncPickerHighlight() {
    els['picker-colors'].querySelectorAll('.swatch-btn').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.id) === selectedColor);
    });
    els['picker-hats'].querySelectorAll('.pick-chip').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.id) === selectedHat);
    });
    els['picker-faces'].querySelectorAll('.pick-chip').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.id) === selectedFace);
    });
    updateCodePill();
  }

  function startPreviewLoop() {
    if (previewRaf) return;
    const cv = els['player-avatar-preview'];
    const ctx = cv.getContext('2d');

    function frame() {
      previewPhase += 0.08;
      if (document.getElementById('view-player-join').classList.contains('active')) {
        ctx.clearRect(0, 0, cv.width, cv.height);
        const code = Avatar.encode(selectedColor, selectedHat, selectedFace);
        Avatar.drawBean(ctx, cv.width * 0.5, cv.height * 0.78, code, {
          radius: 42,
          walkPhase: previewPhase,
          moving: true,
          state: 'idle',
          shadow: true
        });
      }
      previewRaf = requestAnimationFrame(frame);
    }
    previewRaf = requestAnimationFrame(frame);
  }

  function selectZone(zone) {
    currentZone = zone;
    AudioSFX.playClick();
    if (navigator.vibrate) {
      try {
        navigator.vibrate(22);
      } catch (_) {}
    }

    document.querySelectorAll('.ctrl-btn').forEach((b) => {
      b.classList.toggle('is-selected', b.dataset.zone === zone);
    });
    els['ctrl-selected-text'].textContent = '🏃 已鎖定選擇 — 倒數完結前可隨時更改！';
    Network.playerSendTarget(zone);
  }

  function handleHostState(st) {
    if (!st) return;

    // Live Word Cloud Mode!
    if (st.roomMode === 'wordcloud' || st.phase === 'wordcloud') {
      els['ctrl-wordcloud-panel'].classList.remove('hidden');
      els['ctrl-question-card'].classList.add('hidden');
      els['ctrl-pad-grid'].classList.add('hidden');
      els['ctrl-wc-prompt'].textContent = '☁ ' + (st.wcPrompt || '請輸入你的詞語：');
      const banner = els['ctrl-status-banner'];
      banner.className = 'ctrl-status-banner state-running';
      els['ctrl-status-title'].textContent = '☁ 即時文字雲進行中！';
      els['ctrl-status-sub'].textContent = '可重複發送不同詞語，相同詞語會越變越大！';
      els['ctrl-selected-text'].textContent = '文字雲模式';
      lastPhase = 'wordcloud';
      return;
    }

    // Standard Quiz / Poll / Team / Boss Mode
    els['ctrl-wordcloud-panel'].classList.add('hidden');
    els['ctrl-pad-grid'].classList.remove('hidden');

    const myId = Network.getActivePlayerId();
    const myInfo = st.scores && myId ? st.scores[myId] : null;
    const amLeader = Array.isArray(st.leaders) && myId && st.leaders.includes(myId);
    const mode = st.gameMode || 'classic';

    if (els['ctrl-score-label']) {
      els['ctrl-score-label'].textContent = mode === 'boss' ? '累積傷害' : '目前積分';
    }
    if (myInfo) {
      els['ctrl-score-val'].textContent = String(myInfo.score || 0);
      els['ctrl-size-badge'].textContent = '體型 ' + (myInfo.scale || 1).toFixed(1) + 'x';
      if (els['ctrl-team-badge']) {
        if (mode === 'team' && myInfo.team) {
          els['ctrl-team-badge'].textContent = myInfo.team === 'red' ? '🔴 紅隊' : '🔵 藍隊';
          els['ctrl-team-badge'].className = 'team-badge-mini team-badge-' + myInfo.team;
        } else {
          els['ctrl-team-badge'].classList.add('hidden');
        }
      }
    }
    els['ctrl-crown-badge'].classList.toggle('hidden', !amLeader);

    const avatarCode = Avatar.encode(selectedColor, selectedHat, selectedFace);
    Avatar.renderThumbnail(els['ctrl-avatar-mini'], avatarCode, amLeader);

    currentGameMode = mode;

    // Show free team switcher bar in Lobby when Team mode is active
    if (els['ctrl-team-switch-bar']) {
      els['ctrl-team-switch-bar'].classList.toggle('hidden', !(st.phase === 'lobby' && mode === 'team'));
    }

    const banner = els['ctrl-status-banner'];
    const pad = els['ctrl-pad-grid'];
    banner.className = 'ctrl-status-banner';

    const showQuestion = Boolean(st.question && st.phase !== 'lobby' && st.phase !== 'podium');
    if (els['ctrl-question-card']) {
      els['ctrl-question-card'].classList.toggle('hidden', !showQuestion);
    }
    if (els['ctrl-shuffle-badge']) {
      els['ctrl-shuffle-badge'].classList.add('hidden');
    }

    // 2-choice Poll Mode: hide C & D buttons and expand A & B
    const isPoll = mode === 'poll';
    pad.classList.toggle('poll-2-col', isPoll);

    const slotTextIds = ['ctrl-opt-text-a', 'ctrl-opt-text-b', 'ctrl-opt-text-c', 'ctrl-opt-text-d'];
    const defaultHints = ['藍色地板', '綠色地板', '黃色地板', '紅色地板'];
    const ctrlBtns = document.querySelectorAll('.ctrl-btn');

    ctrlBtns.forEach((btn, idx) => {
      const z = Config.ZONES[idx];
      btn.dataset.zone = z;
      btn.classList.toggle('hidden', isPoll && (z === 'C' || z === 'D'));
      const letterEl = btn.querySelector('.ctrl-btn-letter');
      if (letterEl) letterEl.textContent = z;
      const txtEl = els[slotTextIds[idx]];
      if (txtEl) {
        txtEl.textContent = (showQuestion && st.question && st.question[z])
          ? st.question[z]
          : defaultHints[idx];
      }
      btn.classList.remove('is-correct-reveal', 'is-wrong-reveal');
      if (st.phase === 'collapse' && st.correctAnswer && !isPoll) {
        if (btn.dataset.zone === st.correctAnswer) btn.classList.add('is-correct-reveal');
        else btn.classList.add('is-wrong-reveal');
      }
    });

    if (showQuestion && st.question) {
      els['ctrl-question-text'].textContent = 'Q' + (st.qIndex + 1) + '. ' + st.question.q;
    }

    if (els['ctrl-explain-box']) {
      if (st.phase === 'collapse' && st.explain) {
        els['ctrl-explain-box'].textContent = '💡 ' + st.explain;
        els['ctrl-explain-box'].classList.remove('hidden');
      } else {
        els['ctrl-explain-box'].classList.add('hidden');
      }
    }

    if (st.phase === 'lobby') {
      pad.classList.add('pad-locked');
      els['ctrl-status-title'].textContent = '⏳ 等待主持人開始...';
      els['ctrl-status-sub'].textContent = '望住大螢幕睇下你隻公仔喺邊！';
      clearButtonSelection();
    } else if (st.phase === 'reading') {
      pad.classList.add('pad-locked');
      banner.classList.add('state-reading');
      els['ctrl-status-title'].textContent = '📖 睇題目中（鎖定 ' + st.timer + ' 秒）';
      els['ctrl-status-sub'].textContent = mode === 'boss'
        ? '睇實你手機上嘅選項文字！開跑即刻出招打 Boss！'
        : '第 ' + (st.qIndex + 1) + ' / ' + st.qTotal + ' 題 — 望大螢幕準備起跑！';
      if (lastPhase !== 'reading') {
        currentZone = '';
        clearButtonSelection();
        els['ctrl-selected-text'].textContent = '安全線等待中...';
      }
    } else if (st.phase === 'running') {
      pad.classList.remove('pad-locked');
      banner.classList.add('state-running');
      els['ctrl-status-title'].textContent = mode === 'boss'
        ? '⚔️ 快出招打 Boss！剩餘 ' + st.timer + ' 秒！'
        : '🏃 快踩地板！剩餘 ' + st.timer + ' 秒！';
      els['ctrl-status-sub'].textContent = mode === 'boss'
        ? '愈快答啱對中央大魔王傷害愈高！一齊打爆佢！'
        : '倒數結束前可無限次反悔轉區！';
    } else if (st.phase === 'warning') {
      pad.classList.add('pad-locked');
      banner.classList.add('state-wrong');
      els['ctrl-status-title'].textContent = mode === 'boss' ? '⚡ 蓄力發射中...' : '⚠️ 時間到！鎖定位置...';
      els['ctrl-status-sub'].textContent = mode === 'boss' ? '全場準備合體暴擊！' : '祈禱自己無企錯啦！';
    } else if (st.phase === 'collapse') {
      pad.classList.add('pad-locked');
      if (mode === 'poll') {
        banner.classList.add('state-correct');
        els['ctrl-status-title'].textContent = '🗳️ 投票結果已公布！';
        els['ctrl-status-sub'].textContent = '望住大螢幕睇全場站隊分佈！';
      } else {
        const ok = myInfo && myInfo.lastCorrect === true;
        banner.classList.add(ok ? 'state-correct' : 'state-wrong');
        if (mode === 'boss') {
          if (ok) {
            els['ctrl-status-title'].textContent = '💥 命中 Boss！重創大魔王！';
            els['ctrl-status-sub'].textContent = '你愈變越大隻啦！繼續衝 MVP 輸出榜！';
          } else {
            els['ctrl-status-title'].textContent = '😵 MISS! 暈咗一陣（唔會扣血）';
            els['ctrl-status-sub'].textContent = '綠色亮起嗰格先係正確答案，下題再合力打佢！';
          }
        } else {
          if (ok) {
            els['ctrl-status-title'].textContent = '🎉 過關加分！你越變越大隻啦！';
            els['ctrl-status-sub'].textContent = '正確答案：' + st.correctAnswer + '｜下題撞飛佢哋！';
          } else {
            els['ctrl-status-title'].textContent = '😱 AAAAH! 跌落街啦！';
            els['ctrl-status-sub'].textContent = '正確答案係 ' + st.correctAnswer + '，下題反勝！';
          }
        }
      }
    } else if (st.phase === 'podium') {
      pad.classList.add('pad-locked');
      banner.classList.add(amLeader ? 'state-correct' : 'state-reading');
      els['ctrl-status-title'].textContent = amLeader ? '👑 恭喜榮登榜首！' : '🏁 活動結束！快望大螢幕頒獎台！';
      els['ctrl-status-sub'].textContent = (mode === 'boss' ? '最終總傷害：' : '最終得分：') + (myInfo ? myInfo.score : 0);
    }

    lastPhase = st.phase;
  }

  function clearButtonSelection() {
    document.querySelectorAll('.ctrl-btn').forEach((b) => b.classList.remove('is-selected'));
  }

  global.FloorBattle = global.FloorBattle || {};
  global.FloorBattle.PlayerUI = {
    init,
    prefillPin
  };
})(window);
