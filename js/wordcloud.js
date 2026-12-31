/**
 * ISS-HK SSW 互動工具箱 v2 — Live Word Cloud (即時文字雲 / 文字牆)
 * Shares the same Room PIN & QR Code. Identical words merge and grow larger in real time.
 * Host can click any word to delete (moderate), switch prompts, add demo words, or export PNG.
 */
(function (global) {
  'use strict';

  const Config = global.FloorBattle.Config;
  const AudioSFX = global.FloorBattle.Audio;

  const PALETTE = [
    '#FF5964', '#2F9BFF', '#10B981', '#F59E0B', '#8B5CF6',
    '#EC4899', '#06B6D4', '#EA580C', '#6366F1', '#14B8A6'
  ];

  const DEMO_WORDS = [
    '開心', '期待', '有愛', '互相支持', '好玩', '團隊合作', '加油',
    '開心', '團隊合作', '開心', '互相支持', '正能量', '溝通', '信任',
    '好玩', '加油', '開心', '欣賞', '聆聽', '同行', '團隊合作'
  ];

  function createWordCloud(canvas, callbacks) {
    const ctx = canvas.getContext('2d');
    const cb = callbacks || {};

    // wordId -> { text, author, createdAt }
    const entries = new Map();
    let placedWords = []; // [{ text, count, x, y, w, h, fontSize, color, ids }]
    let width = 960;
    let height = 520;
    let dpr = 1;
    let hoveredWord = null;
    let promptText = '用一個詞形容你今日嘅心情？';

    function resize() {
      const rect = canvas.parentElement.getBoundingClientRect();
      width = Math.max(320, Math.floor(rect.width));
      height = Math.max(260, Math.floor(rect.height));
      dpr = Math.min(2, global.devicePixelRatio || 1);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      layoutAndDraw();
    }

    function setPrompt(text) {
      promptText = text || '請輸入你的想法';
      layoutAndDraw();
    }

    function getPrompt() {
      return promptText;
    }

    function addEntry(wordId, payload) {
      if (!payload || !payload.text) return;
      const clean = Config.sanitizeUserText(payload.text, 16);
      if (!clean) return;
      entries.set(wordId, {
        text: clean,
        author: payload.author || '',
        createdAt: payload.createdAt || Date.now()
      });
      layoutAndDraw();
      if (cb.onCountChange) cb.onCountChange(entries.size, getAggregated().length);
    }

    function removeEntry(wordId) {
      if (entries.delete(wordId)) {
        layoutAndDraw();
        if (cb.onCountChange) cb.onCountChange(entries.size, getAggregated().length);
      }
    }

    function clearAll() {
      entries.clear();
      placedWords = [];
      hoveredWord = null;
      layoutAndDraw();
      if (cb.onCountChange) cb.onCountChange(0, 0);
    }

    function addDemoBatch() {
      DEMO_WORDS.forEach((w, idx) => {
        const id = 'demo_' + Date.now() + '_' + idx + '_' + Math.random().toString(36).slice(2, 5);
        addEntry(id, { text: w, author: '示範', createdAt: Date.now() });
      });
    }

    function getAggregated() {
      const map = new Map();
      for (const [id, item] of entries.entries()) {
        const key = item.text.toLowerCase();
        if (!map.has(key)) {
          map.set(key, { text: item.text, count: 0, ids: [] });
        }
        const agg = map.get(key);
        agg.count += 1;
        agg.ids.push(id);
      }
      return Array.from(map.values()).sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
    }

    function hashString(str) {
      let h = 2166136261;
      for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return Math.abs(h);
    }

    function boxesOverlap(a, b, pad) {
      return !(
        a.x + a.w * 0.5 + pad < b.x - b.w * 0.5 ||
        a.x - a.w * 0.5 - pad > b.x + b.w * 0.5 ||
        a.y + a.h * 0.5 + pad < b.y - b.h * 0.5 ||
        a.y - a.h * 0.5 - pad > b.y + b.h * 0.5
      );
    }

    function layoutAndDraw() {
      const agg = getAggregated();
      placedWords = [];

      if (agg.length > 0) {
        const maxCount = agg[0].count;
        const minCount = agg[agg.length - 1].count;
        const maxFont = Math.min(138, Math.max(76, width * 0.135));
        const minFont = Math.min(24, Math.max(18, width * 0.022));

        ctx.save();
        ctx.scale(dpr, dpr);

        agg.slice(0, 80).forEach((item, idx) => {
          let fontSize;
          if (maxCount <= 1) {
            fontSize = Math.round(minFont + (idx < 3 ? 10 : 0));
          } else if (item.count <= 1) {
            fontSize = Math.round(minFont);
          } else {
            const ratio = maxCount === minCount ? 1 : (item.count - minCount) / (maxCount - minCount);
            const boost = Math.min(22, (item.count - 1) * 9);
            fontSize = Math.round(Math.min(maxFont, minFont + boost + Math.pow(ratio, 0.62) * (maxFont - minFont - boost)));
          }
          ctx.font = '900 ' + fontSize + 'px "Noto Sans TC", "Fredoka", sans-serif';
          const label = item.count > 1 ? item.text : item.text;
          const tw = ctx.measureText(label).width;
          const th = fontSize * 1.15;

          const h = hashString(item.text);
          const color = PALETTE[h % PALETTE.length];

          // Archimedean spiral placement from center
          let placed = null;
          const cx = width * 0.5;
          const cy = height * 0.52;
          const startAngle = (h % 360) * (Math.PI / 180);

          for (let step = 0; step < 680; step++) {
            const angle = startAngle + step * 0.34;
            const radius = step * 1.85;
            const px = cx + Math.cos(angle) * radius * 1.38;
            const py = cy + Math.sin(angle) * radius * 0.86;

            if (px - tw * 0.5 < 18 || px + tw * 0.5 > width - 18 || py - th * 0.5 < 18 || py + th * 0.5 > height - 18) {
              continue;
            }
            const cand = { x: px, y: py, w: tw, h: th };
            let clash = false;
            for (let j = 0; j < placedWords.length; j++) {
              if (boxesOverlap(cand, placedWords[j], 8)) {
                clash = true;
                break;
              }
            }
            if (!clash) {
              placed = {
                text: item.text,
                count: item.count,
                ids: item.ids,
                x: px,
                y: py,
                w: tw,
                h: th,
                fontSize,
                color
              };
              break;
            }
          }
          if (placed) placedWords.push(placed);
        });
        ctx.restore();
      }

      draw();
    }

    function draw() {
      ctx.save();
      ctx.scale(dpr, dpr);

      // Soft clean poster backdrop
      const bg = ctx.createLinearGradient(0, 0, 0, height);
      bg.addColorStop(0, '#FFFFFF');
      bg.addColorStop(1, '#F0F9FF');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      // Subtle dot grid
      ctx.fillStyle = 'rgba(148, 163, 184, 0.16)';
      for (let gx = 24; gx < width; gx += 32) {
        for (let gy = 24; gy < height; gy += 32) {
          ctx.beginPath();
          ctx.arc(gx, gy, 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (placedWords.length === 0) {
        ctx.fillStyle = '#64748B';
        ctx.font = '700 22px "Noto Sans TC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('☁ 等待參加者手機輸入詞語，相同嘅字越多會變得越大！', width * 0.5, height * 0.5);
        ctx.restore();
        return;
      }

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      placedWords.forEach((w) => {
        const isHover = hoveredWord === w;
        ctx.save();
        ctx.translate(w.x, w.y);

        if (isHover) {
          ctx.fillStyle = 'rgba(239, 68, 68, 0.14)';
          ctx.strokeStyle = '#EF4444';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.roundRect(-w.w * 0.5 - 10, -w.h * 0.5 - 4, w.w + 20, w.h + 8, 12);
          ctx.fill();
          ctx.stroke();
        }

        ctx.font = '900 ' + w.fontSize + 'px "Noto Sans TC", "Fredoka", sans-serif';
        ctx.lineWidth = Math.max(3, w.fontSize * 0.08);
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineJoin = 'round';
        ctx.strokeText(w.text, 0, 0);

        ctx.fillStyle = isHover ? '#DC2626' : w.color;
        ctx.fillText(w.text, 0, 0);

        if (isHover) {
          const badge = '✕ 刪除';
          ctx.font = '800 12px "Fredoka", "Noto Sans TC", sans-serif';
          const bw = ctx.measureText(badge).width + 10;
          ctx.fillStyle = '#EF4444';
          ctx.beginPath();
          ctx.roundRect(w.w * 0.5 - bw * 0.4, -w.h * 0.5 - 4, bw, 18, 9);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.fillText(badge, w.w * 0.5 + bw * 0.1, -w.h * 0.5 + 5);
        }

        ctx.restore();
      });

      ctx.restore();
    }

    function hitTest(clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      const mx = clientX - rect.left;
      const my = clientY - rect.top;
      for (let i = placedWords.length - 1; i >= 0; i--) {
        const w = placedWords[i];
        if (mx >= w.x - w.w * 0.5 - 8 && mx <= w.x + w.w * 0.5 + 8 &&
            my >= w.y - w.h * 0.5 - 4 && my <= w.y + w.h * 0.5 + 4) {
          return w;
        }
      }
      return null;
    }

    canvas.addEventListener('mousemove', (e) => {
      const hit = hitTest(e.clientX, e.clientY);
      if (hit !== hoveredWord) {
        hoveredWord = hit;
        canvas.style.cursor = hit ? 'pointer' : 'default';
        draw();
      }
    });

    canvas.addEventListener('mouseleave', () => {
      if (hoveredWord) {
        hoveredWord = null;
        canvas.style.cursor = 'default';
        draw();
      }
    });

    canvas.addEventListener('click', (e) => {
      const hit = hitTest(e.clientX, e.clientY);
      if (!hit) return;
      AudioSFX.playClick();
      hit.ids.forEach((id) => {
        entries.delete(id);
        if (cb.onDeleteWord) cb.onDeleteWord(id);
      });
      hoveredWord = null;
      layoutAndDraw();
      if (cb.onCountChange) cb.onCountChange(entries.size, getAggregated().length);
      Config.showToast('🗑️ 已移除詞語「' + hit.text + '」');
    });

    function exportPNG() {
      // Export clean poster with prompt title at top
      const out = document.createElement('canvas');
      out.width = 1600;
      out.height = 1000;
      const octx = out.getContext('2d');
      octx.fillStyle = '#FFFFFF';
      octx.fillRect(0, 0, out.width, out.height);

      // Header bar
      octx.fillStyle = '#182235';
      octx.fillRect(0, 0, out.width, 110);
      octx.fillStyle = '#FFFFFF';
      octx.font = '900 38px "Noto Sans TC", sans-serif';
      octx.textAlign = 'center';
      octx.textBaseline = 'middle';
      octx.fillText('☁ ' + promptText, out.width * 0.5, 56);

      // Draw current cloud scaled cleanly
      octx.drawImage(canvas, 0, 110, out.width, out.height - 150);

      // Footer
      octx.fillStyle = '#64748B';
      octx.font = '700 20px "Noto Sans TC", sans-serif';
      octx.fillText('共收集 ' + entries.size + ' 則回應 · ISS-HK SSW 互動工具箱', out.width * 0.5, out.height - 22);

      const link = document.createElement('a');
      link.download = 'wordcloud-' + Date.now() + '.png';
      link.href = out.toDataURL('image/png');
      link.click();
    }

    return {
      resize,
      setPrompt,
      getPrompt,
      addEntry,
      removeEntry,
      clearAll,
      addDemoBatch,
      exportPNG
    };
  }

  global.FloorBattle = global.FloorBattle || {};
  global.FloorBattle.WordCloud = { createWordCloud };
})(window);
