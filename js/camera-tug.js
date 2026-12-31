/**
 * ISS-HK SSW 互動工具箱 v2 — 300-Person No-Phone Camera Color Tug-of-War (鏡頭顏色拔河)
 * 100% client-side Webcam color area detector — zero phones, zero Wi-Fi, zero Firebase connections!
 * Features:
 * - Neon Pink vs Neon Green (recommended for school halls) & Classic Red vs Blue presets
 * - One-click Baseline Background Subtraction (ignores red chairs / blue curtains)
 * - Vertical Perspective Weighting slider (boosts upper-frame back-row cards fairly)
 * - Sensitivity slider + Lock Result with celebratory SFX
 */
(function (global) {
  'use strict';

  const Config = global.FloorBattle.Config;
  const AudioSFX = global.FloorBattle.Audio;

  const PRESETS = {
    neon: {
      name: '螢光粉紅 vs 螢光綠（抗禮堂燈光推薦）',
      leftLabel: '💖 螢光粉紅隊',
      rightLabel: '💚 螢光綠隊',
      leftColor: '#EC4899',
      rightColor: '#22C55E',
      leftHue: [305, 355],   // Magenta / Neon Pink
      rightHue: [78, 155]    // Neon Green / Lime
    },
    classic: {
      name: '經典紅卡 vs 藍卡',
      leftLabel: '🔴 紅卡隊',
      rightLabel: '🔵 藍卡隊',
      leftColor: '#EF4444',
      rightColor: '#2563EB',
      leftHue: [345, 22],    // Wrap-around red
      rightHue: [195, 250]   // Vivid blue
    }
  };

  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    let h = 0;
    const s = max === 0 ? 0 : d / max;
    const v = max;
    if (d !== 0) {
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
      else if (max === g) h = ((b - r) / d + 2) * 60;
      else h = ((r - g) / d + 4) * 60;
    }
    return [h, s, v];
  }

  function inHueRange(h, range) {
    const [lo, hi] = range;
    if (lo <= hi) return h >= lo && h <= hi;
    return h >= lo || h <= hi; // wrap-around for red
  }

  function initCameraTug(appCallbacks) {
    const video = document.getElementById('cam-video');
    const canvas = document.getElementById('cam-canvas');
    if (!video || !canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    // Low-res analysis buffer for ultra-smooth 30fps even on older school laptops
    const procCanvas = document.createElement('canvas');
    procCanvas.width = 160;
    procCanvas.height = 120;
    const pctx = procCanvas.getContext('2d', { willReadFrequently: true });

    let stream = null;
    let rafId = null;
    let running = false;
    let locked = false;
    let presetKey = 'neon';
    let baselineFrame = null; // Uint8ClampedArray (160*120*4)
    let smoothRatio = 0.5;    // 0 = 100% left, 1 = 100% right
    let lastLeftScore = 0;
    let lastRightScore = 0;

    const elPreset = document.getElementById('cam-preset-select');
    const elPersp = document.getElementById('cam-persp-slider');
    const elPerspVal = document.getElementById('cam-persp-val');
    const elSens = document.getElementById('cam-sens-slider');
    const elSensVal = document.getElementById('cam-sens-val');
    const elLeftLbl = document.getElementById('cam-left-label');
    const elRightLbl = document.getElementById('cam-right-label');
    const elLeftPct = document.getElementById('cam-left-pct');
    const elRightPct = document.getElementById('cam-right-pct');
    const elBarLeft = document.getElementById('cam-bar-left');
    const elBarRight = document.getElementById('cam-bar-right');
    const elStatus = document.getElementById('cam-status-pill');
    const btnStart = document.getElementById('btn-cam-start');
    const btnCalib = document.getElementById('btn-cam-calibrate');
    const btnLock = document.getElementById('btn-cam-lock');
    const btnBack = document.getElementById('btn-cam-back');

    function syncPresetUI() {
      const p = PRESETS[presetKey];
      elLeftLbl.textContent = p.leftLabel;
      elRightLbl.textContent = p.rightLabel;
      elBarLeft.style.background = p.leftColor;
      elBarRight.style.background = p.rightColor;
    }
    syncPresetUI();

    elPreset.addEventListener('change', () => {
      presetKey = elPreset.value;
      syncPresetUI();
    });

    elPersp.addEventListener('input', () => {
      elPerspVal.textContent = Number(elPersp.value).toFixed(1) + 'x';
    });

    elSens.addEventListener('input', () => {
      elSensVal.textContent = elSens.value + '%';
    });

    async function startCamera() {
      stopCamera();
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
          audio: false
        });
        video.srcObject = stream;
        await video.play();
        running = true;
        locked = false;
        baselineFrame = null;
        btnStart.textContent = '🔄 重啟鏡頭';
        btnLock.textContent = '🔒 鎖定賽果';
        elStatus.textContent = '🟢 鏡頭運作中（建議全場放低卡後先按「校正背景」）';
        loop();
      } catch (err) {
        console.error(err);
        elStatus.textContent = '❌ 無法開啟鏡頭：請允許瀏覽器使用相機權限';
        Config.showToast('未能存取鏡頭，請檢查瀏覽器相機權限！', 'error');
      }
    }

    function stopCamera() {
      running = false;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
        stream = null;
      }
      video.srcObject = null;
    }

    btnStart.addEventListener('click', () => {
      AudioSFX.unlock();
      AudioSFX.playClick();
      startCamera();
    });

    btnCalib.addEventListener('click', () => {
      if (!running) {
        Config.showToast('請先開啟鏡頭！', 'warn');
        return;
      }
      AudioSFX.playClick();
      pctx.drawImage(video, 0, 0, 160, 120);
      baselineFrame = new Uint8ClampedArray(pctx.getImageData(0, 0, 160, 120).data);
      elStatus.textContent = '✅ 已校正禮堂背景！現場背景紅藍雜色已被自動扣除';
      Config.showToast('✅ 背景校正完成！依家可以叫全場舉卡！', 'success');
    });

    btnLock.addEventListener('click', () => {
      if (!running) return;
      locked = !locked;
      if (locked) {
        AudioSFX.playCheer(true);
        btnLock.textContent = '▶️ 解除鎖定繼續測';
        const p = PRESETS[presetKey];
        const lPct = Math.round((1 - smoothRatio) * 100);
        const rPct = 100 - lPct;
        const winner = lPct > rPct ? p.leftLabel + ' 勝出！' : rPct > lPct ? p.rightLabel + ' 勝出！' : '勢均力敵打成平手！';
        elStatus.textContent = '🏆 已鎖定結果：' + winner + '（' + lPct + '% vs ' + rPct + '%）';
      } else {
        AudioSFX.playClick();
        btnLock.textContent = '🔒 鎖定賽果';
        elStatus.textContent = '🟢 即時偵測中...';
      }
    });

    btnBack.addEventListener('click', () => {
      AudioSFX.playClick();
      stopCamera();
      appCallbacks.showView('view-home');
    });

    function loop() {
      if (!running) return;
      if (video.readyState >= 2) {
        const W = canvas.width;
        const H = canvas.height;
        // Draw mirrored live feed
        ctx.save();
        ctx.translate(W, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(video, 0, 0, W, H);
        ctx.restore();

        if (!locked) {
          pctx.drawImage(video, 0, 0, 160, 120);
          const frame = pctx.getImageData(0, 0, 160, 120).data;
          const preset = PRESETS[presetKey];
          const perspMax = parseFloat(elPersp.value) || 2.5;
          const sensVal = parseInt(elSens.value, 10) || 55;
          const minSat = Math.max(0.22, 0.72 - (sensVal / 100) * 0.45);
          const minVal = 0.24;

          let leftWeight = 0;
          let rightWeight = 0;

          // Overlay highlight grid
          const cellW = W / 160;
          const cellH = H / 120;

          for (let y = 0; y < 120; y++) {
            // Upper rows (back of hall) get higher perspective weight!
            const rowWeight = perspMax - (y / 119) * (perspMax - 1.0);
            for (let x = 0; x < 160; x++) {
              const i = (y * 160 + x) * 4;
              const r = frame[i], g = frame[i + 1], b = frame[i + 2];

              // Baseline background subtraction if calibrated
              if (baselineFrame) {
                const dr = Math.abs(r - baselineFrame[i]);
                const dg = Math.abs(g - baselineFrame[i + 1]);
                const db = Math.abs(b - baselineFrame[i + 2]);
                if (dr + dg + db < 42) continue;
              }

              const [h, s, v] = rgbToHsv(r, g, b);
              if (s < minSat || v < minVal) continue;

              const drawX = W - (x + 1) * cellW; // mirrored
              const drawY = y * cellH;

              if (inHueRange(h, preset.leftHue)) {
                leftWeight += rowWeight;
                ctx.fillStyle = preset.leftColor + '88';
                ctx.fillRect(drawX, drawY, cellW + 0.5, cellH + 0.5);
              } else if (inHueRange(h, preset.rightHue)) {
                rightWeight += rowWeight;
                ctx.fillStyle = preset.rightColor + '88';
                ctx.fillRect(drawX, drawY, cellW + 0.5, cellH + 0.5);
              }
            }
          }

          lastLeftScore = leftWeight;
          lastRightScore = rightWeight;
          const total = leftWeight + rightWeight;
          const targetRatio = total > 18 ? rightWeight / total : 0.5;
          smoothRatio += (targetRatio - smoothRatio) * 0.22;

          const lPct = Math.round((1 - smoothRatio) * 100);
          const rPct = 100 - lPct;
          elLeftPct.textContent = lPct + '%';
          elRightPct.textContent = rPct + '%';
          elBarLeft.style.width = Math.max(8, Math.min(92, lPct)) + '%';
          elBarRight.style.width = Math.max(8, Math.min(92, rPct)) + '%';
        }
      }
      rafId = requestAnimationFrame(loop);
    }

    return { startCamera, stopCamera };
  }

  global.FloorBattle = global.FloorBattle || {};
  global.FloorBattle.CameraTug = { initCameraTug };
})(window);
