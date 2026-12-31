/**
 * ISS-HK SSW 互動工具箱 v2 — App Bootstrap, F12-Proof Host Auth Lock,
 * Home 3D Mascot Parade, URL ?room= Auto-Router & Camera Color Tug-of-War Launcher
 */
(function (global) {
  'use strict';

  const Config = global.FloorBattle.Config;
  const AudioSFX = global.FloorBattle.Audio;
  const Avatar = global.FloorBattle.Avatar;
  const Network = global.FloorBattle.Network;
  const HostUI = global.FloorBattle.HostUI;
  const PlayerUI = global.FloorBattle.PlayerUI;
  const CameraTug = global.FloorBattle.CameraTug;

  let cameraTugInstance = null;
  let pendingHostLaunch = false;

  function showView(viewId) {
    // Stop camera if navigating away from Camera Tug view
    if (viewId !== 'view-camera-tug' && cameraTugInstance) {
      cameraTugInstance.stopCamera();
    }
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    const target = document.getElementById(viewId);
    if (target) target.classList.add('active');
  }

  function updateConnectionStatusUI() {
    const isOnline = Network.getMode() === 'firebase';
    const chip = document.getElementById('connection-status-chip');
    const txt = document.getElementById('connection-status-text');
    if (chip && txt) {
      chip.classList.toggle('status-online', isOnline);
      chip.classList.toggle('status-demo', !isOnline);
      txt.textContent = isOnline ? 'Firebase 連線中 (interaction-kits)' : '單機 AI 模擬模式（免設定即玩）';
    }
    HostUI.updateRoomDisplays();
    updateAuthUI(Network.getHostUser());
  }

  function updateAuthUI(user) {
    const chip = document.getElementById('host-auth-chip');
    const logoutBtn = document.getElementById('btn-host-logout');
    const isOnline = Network.getMode() === 'firebase';
    if (chip && logoutBtn) {
      if (isOnline && user) {
        chip.textContent = '🔓 主持已登入：' + (user.email || 'Host');
        chip.classList.remove('hidden');
        logoutBtn.classList.remove('hidden');
      } else {
        chip.classList.add('hidden');
        logoutBtn.classList.add('hidden');
      }
    }
  }

  /**
   * Animated parade on the Home landing screen showcasing both Cube Pets and Mini Characters!
   */
  function initHomeMascotShowcase() {
    const cv = document.getElementById('home-mascot-canvas');
    if (!cv) return;
    const ctx = cv.getContext('2d');
    const beans = [
      { x: 84, code: '16-0-0', r: 23, leader: false, phase: 0.2 },   // Mini Character: Female-A
      { x: 170, code: '0-3-4', r: 24, leader: false, phase: 1.4 },   // Cube Pet: Panda
      { x: 260, code: '4-6-2', r: 37, leader: true, phase: 2.6 },    // Giant Dragon Leader
      { x: 352, code: '24-0-3', r: 24, leader: false, phase: 3.9 },  // Mini Character: Knight
      { x: 436, code: '26-0-1', r: 22, leader: false, phase: 5.1 }   // Mini Character: Robot
    ];

    function loop() {
      if (document.getElementById('view-home').classList.contains('active')) {
        ctx.clearRect(0, 0, cv.width, cv.height);
        beans.forEach((b) => {
          b.phase += 0.085;
          Avatar.drawBean(ctx, b.x, 128, b.code, {
            radius: b.r,
            walkPhase: b.phase,
            moving: true,
            state: b.leader ? 'cheer' : 'idle',
            isLeader: b.leader,
            shadow: true
          });
        });
      }
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);
  }

  function initHostAuthModal() {
    const modal = document.getElementById('modal-host-auth');
    const form = document.getElementById('host-auth-form');
    const emailInput = document.getElementById('input-auth-email');
    const passInput = document.getElementById('input-auth-password');
    const errEl = document.getElementById('auth-error-msg');
    const submitBtn = document.getElementById('btn-auth-submit');

    function closeModal() {
      modal.classList.add('hidden');
      errEl.classList.add('hidden');
      passInput.value = '';
      pendingHostLaunch = false;
    }

    document.getElementById('btn-close-auth').addEventListener('click', closeModal);

    document.getElementById('btn-host-logout').addEventListener('click', async () => {
      AudioSFX.playClick();
      await Network.signOutHost();
      Config.showToast('已登出主持人帳號');
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      AudioSFX.unlock();
      errEl.classList.add('hidden');
      submitBtn.disabled = true;
      submitBtn.textContent = '驗證中...';
      try {
        await Network.signInHost(emailInput.value.trim(), passInput.value);
        modal.classList.add('hidden');
        passInput.value = '';
        Config.showToast('🔓 主持人驗證成功！', 'success');
        if (pendingHostLaunch) {
          pendingHostLaunch = false;
          showView('view-host-lobby');
          await HostUI.openNewRoom({ autoDemoAI: false });
        }
      } catch (err) {
        errEl.textContent = err.message || '登入失敗，請檢查電郵及密碼';
        errEl.classList.remove('hidden');
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = '🔓 登入並開啟準備室';
      }
    });
  }

  function initFirebaseModal() {
    const modal = document.getElementById('modal-firebase');
    const input = document.getElementById('firebase-config-input');

    function openModal() {
      AudioSFX.playClick();
      const existing = Config.loadFirebaseConfig();
      input.value = existing ? JSON.stringify(existing, null, 2) : '';
      modal.classList.remove('hidden');
    }

    document.getElementById('btn-open-firebase').addEventListener('click', openModal);
    document.getElementById('btn-lobby-firebase').addEventListener('click', openModal);
    document.getElementById('btn-close-firebase').addEventListener('click', () => {
      modal.classList.add('hidden');
    });

    document.getElementById('btn-save-firebase').addEventListener('click', () => {
      const parsed = Config.parseFirebaseSnippet(input.value);
      if (!parsed) {
        Config.showToast('格式無效！請貼上包含 apiKey 與 databaseURL 的 firebaseConfig', 'error');
        return;
      }
      const res = Network.initFirebase(parsed);
      if (res.ok) {
        Config.saveFirebaseConfig(parsed);
        updateConnectionStatusUI();
        modal.classList.add('hidden');
        Config.showToast('🌐 Firebase Realtime Database 連線成功！', 'success');
      } else {
        Config.showToast(res.reason || '連線失敗', 'error');
      }
    });

    document.getElementById('btn-clear-firebase').addEventListener('click', () => {
      Config.saveFirebaseConfig(null);
      Network.initFirebase(null);
      updateConnectionStatusUI();
      modal.classList.add('hidden');
      Config.showToast('🤖 已切回單機 AI 模擬模式');
    });
  }

  function bootstrap() {
    const savedCfg = Config.loadFirebaseConfig();
    if (savedCfg) {
      Network.initFirebase(savedCfg);
    }

    const appCallbacks = { showView };
    HostUI.init(appCallbacks);
    PlayerUI.init(appCallbacks);
    if (CameraTug) {
      cameraTugInstance = CameraTug.initCameraTug(appCallbacks);
    }
    initHostAuthModal();
    initFirebaseModal();
    initHomeMascotShowcase();
    Network.onAuthChange(updateAuthUI);
    updateConnectionStatusUI();

    // Home role selection: Host (Protected by Firebase Auth when online!)
    document.getElementById('btn-choose-host').addEventListener('click', async () => {
      AudioSFX.unlock();
      AudioSFX.playClick();
      if (Network.getMode() === 'firebase' && !Network.getHostUser()) {
        pendingHostLaunch = true;
        document.getElementById('modal-host-auth').classList.remove('hidden');
        document.getElementById('input-auth-email').focus();
        return;
      }
      showView('view-host-lobby');
      await HostUI.openNewRoom({ autoDemoAI: false });
    });

    // Home role selection: Participant (Frictionless, no login!)
    document.getElementById('btn-choose-player').addEventListener('click', () => {
      AudioSFX.unlock();
      AudioSFX.playClick();
      showView('view-player-join');
    });

    // Home role selection: 300-Person Camera Color Tug-of-War (100% local, no login!)
    const camBtn = document.getElementById('btn-choose-camera');
    if (camBtn) {
      camBtn.addEventListener('click', () => {
        AudioSFX.unlock();
        AudioSFX.playClick();
        showView('view-camera-tug');
      });
    }

    // 1-Click 20-AI Demo (no login required)
    document.getElementById('btn-quick-demo').addEventListener('click', async () => {
      AudioSFX.unlock();
      AudioSFX.playClick();
      await HostUI.openNewRoom({ autoDemoAI: true });
    });

    // Auto-route if opened via QR Code URL (`?room=7319`)!
    const params = new URLSearchParams(global.location.search);
    const roomParam = params.get('room');
    if (roomParam && /^\d{4}$/.test(roomParam)) {
      PlayerUI.prefillPin(roomParam);
      showView('view-player-join');
      Config.showToast('📱 已自動帶入房號 ' + roomParam + '，揀好角色即可加入！', 'success');
    }
  }

  document.addEventListener('DOMContentLoaded', bootstrap);
})(window);
