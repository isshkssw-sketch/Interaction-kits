/**
 * ISS-HK SSW 互動工具箱 v2 — Dual-Mode Network Transport + Firebase Auth Host Lock
 * 1) Firebase Realtime Database + Firebase Auth mode:
 *    - Host MUST sign in with Email/Password (F12-proof server-side DB rules: auth != null)
 *    - Participants join frictionlessly without login!
 *    - Rooms isolated under `/rooms/{roomId}/`:
 *      - `/rooms/{roomId}/meta`    (createdAt, hostActive, mode)
 *      - `/rooms/{roomId}/state`   (phase, mode, subMode, qIndex, qTotal, timer, question, boss, wcPrompt, ...)
 *      - `/rooms/{roomId}/players/{playerId}` -> `{ name, avatar, target, targetAt, joinedAt }`
 *      - `/rooms/{roomId}/words/{wordId}`     -> `{ text, author, createdAt }`
 * 2) Offline / Demo mode (BroadcastChannel for same-browser multi-tab testing + AI bots)
 */
(function (global) {
  'use strict';

  const Config = global.FloorBattle.Config;

  let fbApp = null;
  let fbDb = null;
  let fbAuth = null;
  let currentHostUser = null;
  let authListeners = [];
  let activeMode = 'demo'; // 'firebase' | 'demo'

  let activeRoomId = null;
  let activeRole = null; // 'host' | 'player'
  let activePlayerId = null;
  let bcChannel = null;
  let fbRefs = [];
  let localRoomState = null;

  function notifyAuthListeners() {
    authListeners.forEach((fn) => {
      try {
        fn(currentHostUser);
      } catch (_) {}
    });
  }

  function initFirebase(configObj) {
    if (!Config.isValidFirebaseConfig(configObj)) {
      fbDb = null;
      fbAuth = null;
      currentHostUser = null;
      activeMode = 'demo';
      notifyAuthListeners();
      return { ok: false, mode: 'demo', reason: '未填寫 Firebase 設定，啟用單機 AI 模擬模式' };
    }
    if (typeof global.firebase === 'undefined' || !global.firebase.database) {
      fbDb = null;
      fbAuth = null;
      currentHostUser = null;
      activeMode = 'demo';
      notifyAuthListeners();
      return { ok: false, mode: 'demo', reason: 'Firebase SDK 未載入（離線環境），切換單機模式' };
    }

    try {
      const appName = 'iss-kits-app-' + Date.now();
      fbApp = global.firebase.initializeApp(configObj, appName);
      fbDb = fbApp.database();
      fbAuth = typeof fbApp.auth === 'function' ? fbApp.auth() : null;
      activeMode = 'firebase';

      if (fbAuth) {
        fbAuth.onAuthStateChanged((user) => {
          currentHostUser = user || null;
          notifyAuthListeners();
        });
      }
      return { ok: true, mode: 'firebase' };
    } catch (err) {
      console.error('Firebase init failed:', err);
      fbDb = null;
      fbAuth = null;
      currentHostUser = null;
      activeMode = 'demo';
      notifyAuthListeners();
      return { ok: false, mode: 'demo', reason: 'Firebase 設定格式錯誤：' + err.message };
    }
  }

  function getMode() {
    return activeMode;
  }

  function getHostUser() {
    return currentHostUser;
  }

  function onAuthChange(fn) {
    if (typeof fn === 'function') authListeners.push(fn);
  }

  async function signInHost(email, password) {
    if (!fbAuth) {
      throw new Error('Firebase Auth 尚未初始化，請先確認連線狀態');
    }
    const cred = await fbAuth.signInWithEmailAndPassword(String(email).trim(), String(password));
    currentHostUser = cred.user;
    notifyAuthListeners();
    return cred.user;
  }

  async function signOutHost() {
    if (fbAuth) {
      await fbAuth.signOut();
    }
    currentHostUser = null;
    notifyAuthListeners();
  }

  function generateRoomPin() {
    return String(Math.floor(1000 + Math.random() * 9000));
  }

  function generatePlayerId() {
    return 'p_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  function disconnect() {
    fbRefs.forEach(({ ref, event, fn }) => {
      try {
        ref.off(event, fn);
      } catch (_) {}
    });
    fbRefs = [];

    if (activeMode === 'firebase' && fbDb && activeRoomId) {
      if (activeRole === 'player' && activePlayerId) {
        try {
          fbDb.ref('rooms/' + activeRoomId + '/players/' + activePlayerId).remove();
        } catch (_) {}
      } else if (activeRole === 'host') {
        // Clean up finished room when host leaves!
        try {
          fbDb.ref('rooms/' + activeRoomId).remove();
        } catch (_) {}
      }
    }

    if (bcChannel) {
      try {
        if (activeRole === 'player' && activePlayerId) {
          bcChannel.postMessage({ type: 'player_leave', playerId: activePlayerId });
        }
        bcChannel.close();
      } catch (_) {}
      bcChannel = null;
    }

    activeRoomId = null;
    activeRole = null;
    activePlayerId = null;
    localRoomState = null;
  }

  // Prune stale rooms older than 24 hours (runs quietly when Host creates a room)
  function cleanupStaleRooms() {
    if (activeMode !== 'firebase' || !fbDb || !currentHostUser) return;
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    fbDb.ref('rooms').once('value').then((snap) => {
      if (!snap.exists()) return;
      snap.forEach((child) => {
        const meta = child.child('meta').val();
        if (meta && meta.createdAt && meta.createdAt < cutoff && child.key !== activeRoomId) {
          child.ref.remove().catch(() => {});
        }
      });
    }).catch(() => {});
  }

  // =========================================================================
  // HOST API
  // =========================================================================
  async function hostCreateRoom(roomId, callbacks) {
    disconnect();
    activeRoomId = roomId;
    activeRole = 'host';
    localRoomState = {
      mode: 'floor',
      subMode: 'classic',
      phase: 'lobby',
      qIndex: 0,
      qTotal: 0,
      timer: 0,
      correctAnswer: '',
      scores: {},
      leaders: []
    };

    if (activeMode === 'firebase' && fbDb) {
      const roomRef = fbDb.ref('rooms/' + roomId);
      await roomRef.set({
        meta: {
          createdAt: Date.now(),
          hostActive: true,
          hostUid: currentHostUser ? currentHostUser.uid : 'anon'
        },
        state: localRoomState
      });

      try {
        roomRef.child('meta/hostActive').onDisconnect().set(false);
      } catch (_) {}

      const playersRef = fbDb.ref('rooms/' + roomId + '/players');
      const onChildAdded = (snap) => {
        if (callbacks.onPlayerJoin) callbacks.onPlayerJoin(snap.key, snap.val());
      };
      const onChildChanged = (snap) => {
        if (callbacks.onPlayerUpdate) callbacks.onPlayerUpdate(snap.key, snap.val());
      };
      const onChildRemoved = (snap) => {
        if (callbacks.onPlayerLeave) callbacks.onPlayerLeave(snap.key);
      };

      playersRef.on('child_added', onChildAdded);
      playersRef.on('child_changed', onChildChanged);
      playersRef.on('child_removed', onChildRemoved);
      fbRefs.push(
        { ref: playersRef, event: 'child_added', fn: onChildAdded },
        { ref: playersRef, event: 'child_changed', fn: onChildChanged },
        { ref: playersRef, event: 'child_removed', fn: onChildRemoved }
      );

      // Word Cloud listener
      const wordsRef = fbDb.ref('rooms/' + roomId + '/words');
      const onWordAdded = (snap) => {
        if (callbacks.onWordAdd) callbacks.onWordAdd(snap.key, snap.val());
      };
      const onWordRemoved = (snap) => {
        if (callbacks.onWordRemove) callbacks.onWordRemove(snap.key);
      };
      wordsRef.on('child_added', onWordAdded);
      wordsRef.on('child_removed', onWordRemoved);
      fbRefs.push(
        { ref: wordsRef, event: 'child_added', fn: onWordAdded },
        { ref: wordsRef, event: 'child_removed', fn: onWordRemoved }
      );

      cleanupStaleRooms();
    } else if (typeof BroadcastChannel !== 'undefined') {
      bcChannel = new BroadcastChannel('floor_battle_room_' + roomId);
      bcChannel.onmessage = (ev) => {
        const msg = ev.data;
        if (!msg || !msg.type) return;
        if (msg.type === 'ping_room') {
          bcChannel.postMessage({ type: 'room_alive', roomId, state: localRoomState });
        } else if (msg.type === 'player_join') {
          if (callbacks.onPlayerJoin) callbacks.onPlayerJoin(msg.playerId, msg.payload);
          bcChannel.postMessage({ type: 'state_update', state: localRoomState });
        } else if (msg.type === 'player_target') {
          if (callbacks.onPlayerUpdate) {
            callbacks.onPlayerUpdate(msg.playerId, { target: msg.target, targetAt: msg.targetAt || Date.now(), _partial: true });
          }
        } else if (msg.type === 'player_leave') {
          if (callbacks.onPlayerLeave) callbacks.onPlayerLeave(msg.playerId);
        } else if (msg.type === 'word_add') {
          if (callbacks.onWordAdd) callbacks.onWordAdd(msg.wordId, msg.payload);
        }
      };
    }

    return roomId;
  }

  function hostBroadcastState(statePatch) {
    localRoomState = Object.assign({}, localRoomState || {}, statePatch, { updatedAt: Date.now() });
    if (activeMode === 'firebase' && fbDb && activeRoomId) {
      fbDb.ref('rooms/' + activeRoomId + '/state').set(localRoomState).catch(() => {});
    } else if (bcChannel) {
      bcChannel.postMessage({ type: 'state_update', state: localRoomState });
    }
  }

  function hostKickPlayer(playerId) {
    if (activeRole !== 'host' || !activeRoomId || !playerId) return;
    if (activeMode === 'firebase' && fbDb) {
      fbDb.ref('rooms/' + activeRoomId + '/players/' + playerId).remove().catch(() => {});
    }
  }

  function hostDeleteWord(wordId) {
    if (activeRole !== 'host' || !activeRoomId || !wordId) return;
    if (activeMode === 'firebase' && fbDb) {
      fbDb.ref('rooms/' + activeRoomId + '/words/' + wordId).remove().catch(() => {});
    }
  }

  function hostClearWords() {
    if (activeRole !== 'host' || !activeRoomId) return;
    if (activeMode === 'firebase' && fbDb) {
      fbDb.ref('rooms/' + activeRoomId + '/words').remove().catch(() => {});
    }
  }

  // =========================================================================
  // PLAYER API (No login needed!)
  // =========================================================================
  async function playerJoinRoom(roomId, playerProfile, callbacks) {
    disconnect();
    activeRoomId = roomId;
    activeRole = 'player';
    activePlayerId = generatePlayerId();

    const payload = {
      name: playerProfile.name,
      avatar: playerProfile.avatar,
      team: playerProfile.team || 'auto',
      target: '',
      targetAt: 0,
      joinedAt: Date.now()
    };

    if (activeMode === 'firebase' && fbDb) {
      const metaSnap = await fbDb.ref('rooms/' + roomId + '/meta').once('value');
      if (!metaSnap.exists()) {
        disconnect();
        throw new Error('找不到房間 ' + roomId + '，請確認大螢幕上的 4 位房號！');
      }

      const playerRef = fbDb.ref('rooms/' + roomId + '/players/' + activePlayerId);
      await playerRef.set(payload);
      try {
        playerRef.onDisconnect().remove();
      } catch (_) {}

      // Detect if host kicked this player
      const onSelfRemoved = (snap) => {
        if (!snap.exists() && activeRole === 'player' && callbacks.onKicked) {
          callbacks.onKicked();
        }
      };
      playerRef.on('value', onSelfRemoved);
      fbRefs.push({ ref: playerRef, event: 'value', fn: onSelfRemoved });

      const stateRef = fbDb.ref('rooms/' + roomId + '/state');
      const onState = (snap) => {
        if (snap.exists() && callbacks.onStateUpdate) {
          callbacks.onStateUpdate(snap.val());
        }
      };
      stateRef.on('value', onState);
      fbRefs.push({ ref: stateRef, event: 'value', fn: onState });
      return { playerId: activePlayerId, mode: 'firebase' };
    }

    if (typeof BroadcastChannel === 'undefined') {
      disconnect();
      throw new Error('瀏覽器不支援本機分頁同步，請設定 Firebase 以跨裝置連線。');
    }

    return new Promise((resolve, reject) => {
      bcChannel = new BroadcastChannel('floor_battle_room_' + roomId);
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          disconnect();
          reject(new Error('單機模式找不到房號 ' + roomId + '（請先在同一瀏覽器另一個分頁開新房）'));
        }
      }, 900);

      bcChannel.onmessage = (ev) => {
        const msg = ev.data;
        if (!msg || !msg.type) return;
        if (msg.type === 'room_alive' && !settled) {
          settled = true;
          clearTimeout(timer);
          bcChannel.postMessage({ type: 'player_join', playerId: activePlayerId, payload });
          if (msg.state && callbacks.onStateUpdate) callbacks.onStateUpdate(msg.state);
          resolve({ playerId: activePlayerId, mode: 'demo' });
        } else if (msg.type === 'state_update' && callbacks.onStateUpdate) {
          callbacks.onStateUpdate(msg.state);
        }
      };

      bcChannel.postMessage({ type: 'ping_room', roomId });
    });
  }

  function playerSendTarget(zone) {
    if (activeRole !== 'player' || !activeRoomId || !activePlayerId) return;
    const now = Date.now();
    if (activeMode === 'firebase' && fbDb) {
      fbDb
        .ref('rooms/' + activeRoomId + '/players/' + activePlayerId)
        .update({ target: zone, targetAt: now })
        .catch(() => {});
    } else if (bcChannel) {
      bcChannel.postMessage({
        type: 'player_target',
        playerId: activePlayerId,
        target: zone,
        targetAt: now
      });
    }
  }

  async function playerSendWord(text, authorName) {
    if (activeRole !== 'player' || !activeRoomId || !activePlayerId) return false;
    const payload = {
      text: text,
      author: authorName || '匿名',
      pid: activePlayerId,
      createdAt: Date.now()
    };
    if (activeMode === 'firebase' && fbDb) {
      await fbDb.ref('rooms/' + activeRoomId + '/words').push(payload);
      return true;
    } else if (bcChannel) {
      const wordId = 'w_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
      bcChannel.postMessage({ type: 'word_add', wordId, payload });
      return true;
    }
    return false;
  }

  function playerSendTeam(team) {
    if (activeRole !== 'player' || !activeRoomId || !activePlayerId) return;
    if (team !== 'red' && team !== 'blue') return;
    if (activeMode === 'firebase' && fbDb) {
      fbDb
        .ref('rooms/' + activeRoomId + '/players/' + activePlayerId)
        .update({ team })
        .catch(() => {});
    } else if (bcChannel) {
      bcChannel.postMessage({
        type: 'player_team',
        playerId: activePlayerId,
        team
      });
    }
  }

  // =========================================================================
  // Shared Cloud Question Decks (Firebase Server: /decks)
  // =========================================================================
  const LOCAL_CLOUD_DECKS_KEY = 'fb_local_cloud_decks_v1';

  async function hostListCloudDecks() {
    if (activeMode === 'firebase' && fbDb && currentHostUser) {
      const snap = await fbDb.ref('decks').once('value');
      const val = snap.val() || {};
      return Object.keys(val)
        .map((id) => Object.assign({ id }, val[id]))
        .filter((d) => d && Array.isArray(d.questions))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    }
    try {
      const raw = localStorage.getItem(LOCAL_CLOUD_DECKS_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)) : [];
    } catch (_) {
      return [];
    }
  }

  async function hostSaveCloudDeck(title, questions, existingId) {
    const cleanTitle = String(title || '').trim().slice(0, 40) || ('未命名題庫 ' + new Date().toLocaleDateString('zh-HK'));
    const cleanQuestions = (questions || []).map((q) => ({
      q: String(q.q || ''),
      A: String(q.A || ''),
      B: String(q.B || ''),
      C: String(q.C || ''),
      D: String(q.D || ''),
      answer: String(q.answer || 'A'),
      explain: String(q.explain || '')
    }));
    const deckId = existingId || ('deck_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5));
    const record = {
      title: cleanTitle,
      questions: cleanQuestions,
      updatedAt: Date.now(),
      updatedBy: currentHostUser && currentHostUser.email ? currentHostUser.email : '本機'
    };

    if (activeMode === 'firebase' && fbDb && currentHostUser) {
      await fbDb.ref('decks/' + deckId).set(record);
      return Object.assign({ id: deckId }, record);
    }

    const list = await hostListCloudDecks();
    const filtered = list.filter((d) => d.id !== deckId);
    const saved = Object.assign({ id: deckId }, record);
    filtered.unshift(saved);
    try {
      localStorage.setItem(LOCAL_CLOUD_DECKS_KEY, JSON.stringify(filtered));
    } catch (_) {}
    return saved;
  }

  async function hostDeleteCloudDeck(deckId) {
    if (!deckId) return;
    if (activeMode === 'firebase' && fbDb && currentHostUser) {
      await fbDb.ref('decks/' + deckId).remove();
      return;
    }
    const list = await hostListCloudDecks();
    const filtered = list.filter((d) => d.id !== deckId);
    try {
      localStorage.setItem(LOCAL_CLOUD_DECKS_KEY, JSON.stringify(filtered));
    } catch (_) {}
  }

  function getActivePlayerId() {
    return activePlayerId;
  }

  function getActiveRoomId() {
    return activeRoomId;
  }

  global.FloorBattle = global.FloorBattle || {};
  global.FloorBattle.Network = {
    initFirebase,
    getMode,
    getHostUser,
    onAuthChange,
    signInHost,
    signOutHost,
    generateRoomPin,
    hostCreateRoom,
    hostBroadcastState,
    hostKickPlayer,
    hostDeleteWord,
    hostClearWords,
    playerJoinRoom,
    playerSendTarget,
    playerSendTeam,
    playerSendWord,
    hostListCloudDecks,
    hostSaveCloudDeck,
    hostDeleteCloudDeck,
    getActivePlayerId,
    getActiveRoomId,
    disconnect
  };
})(window);
