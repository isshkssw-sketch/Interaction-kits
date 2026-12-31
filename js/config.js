/**
 * ISS-HK SSW 互動工具箱 v2 — Global Config, Firebase Config & Profanity Filter
 */
(function (global) {
  'use strict';

  const FB_STORAGE_KEY = 'iss_interaction_kits_firebase_v2';

  // =========================================================================
  // 👇 單位共用 Firebase Realtime Database 設定（interaction-kits，新加坡區）
  // =========================================================================
  const DEFAULT_FIREBASE_CONFIG = {
    apiKey: "AIzaSyBvygCd-QMXDBQRSY55XQfx2asT6SIU7o0",
    authDomain: "interaction-kits.firebaseapp.com",
    databaseURL: "https://interaction-kits-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "interaction-kits",
    storageBucket: "interaction-kits.firebasestorage.app",
    messagingSenderId: "374006860377",
    appId: "1:374006860377:web:57ce70ad40ce43c3ddbf48"
  };
  // =========================================================================

  const ZONES = ['A', 'B', 'C', 'D'];

  const ZONE_META = {
    A: { label: 'A', name: '藍色地板', color: '#2F9BFF', dark: '#1668C4', light: '#66B8FF', text: '#FFFFFF' },
    B: { label: 'B', name: '綠色地板', color: '#2ECC71', dark: '#1B8F4B', light: '#63E29A', text: '#FFFFFF' },
    C: { label: 'C', name: '黃色地板', color: '#FFD43B', dark: '#C89200', light: '#FFE57F', text: '#182235' },
    D: { label: 'D', name: '紅色地板', color: '#FF5964', dark: '#BE2532', light: '#FF8A92', text: '#FFFFFF' }
  };

  // Lightweight school/workplace profanity filter (Cantonese + Mandarin + English)
  const BLOCKED_WORDS = [
    'fuck', 'shit', 'bitch', 'asshole', 'dick', 'pussy', 'cunt', 'whore', 'slut', 'bastard',
    'diu', 'dllm', 'pk', 'pokgai', 'hamkachan', 'on9', 'sohai',
    '屌', '撚', '鳩', '柒', '閪', '仆街', '冚家鏟', '戇鳩', '傻閪', '臭閪', '含撚',
    '操你', '草泥馬', '他媽的', '媽逼', '傻逼', '死全家'
  ];

  function containsProfanity(text) {
    if (!text) return false;
    const lower = String(text).toLowerCase().replace(/[\s._\-*]+/g, '');
    return BLOCKED_WORDS.some((w) => lower.includes(w));
  }

  function sanitizeUserText(text, maxLen) {
    const clean = String(text || '')
      .replace(/[<>]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLen || 15);
    return clean;
  }

  function isValidFirebaseConfig(cfg) {
    return Boolean(
      cfg &&
      typeof cfg === 'object' &&
      typeof cfg.apiKey === 'string' && cfg.apiKey.trim().length > 5 &&
      typeof cfg.databaseURL === 'string' && cfg.databaseURL.trim().startsWith('http')
    );
  }

  function parseFirebaseSnippet(rawText) {
    if (!rawText || !rawText.trim()) return null;
    let text = rawText.trim();
    const startIdx = text.indexOf('{');
    const endIdx = text.lastIndexOf('}');
    if (startIdx !== -1 && endIdx > startIdx) {
      text = text.slice(startIdx, endIdx + 1);
    }

    try {
      const parsed = JSON.parse(text);
      if (isValidFirebaseConfig(parsed)) return parsed;
    } catch (_) {}

    try {
      const normalized = text
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|\s)\/\/.*$/gm, '$1')
        .replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":')
        .replace(/'([^']*)'/g, '"$1"')
        .replace(/,\s*}/g, '}');
      const parsed = JSON.parse(normalized);
      if (isValidFirebaseConfig(parsed)) return parsed;
    } catch (_) {
      return null;
    }
    return null;
  }

  function loadFirebaseConfig() {
    try {
      const saved = localStorage.getItem(FB_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (isValidFirebaseConfig(parsed)) return parsed;
      }
    } catch (_) {}
    return isValidFirebaseConfig(DEFAULT_FIREBASE_CONFIG) ? DEFAULT_FIREBASE_CONFIG : null;
  }

  function saveFirebaseConfig(cfg) {
    if (!cfg) {
      localStorage.removeItem(FB_STORAGE_KEY);
      return;
    }
    localStorage.setItem(FB_STORAGE_KEY, JSON.stringify(cfg));
  }

  function showToast(message, type) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = 'toast' + (type ? ' toast-' + type : '');
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.transition = 'opacity 0.25s ease, transform 0.25s ease';
      el.style.opacity = '0';
      el.style.transform = 'translateY(-8px)';
      setTimeout(() => el.remove(), 260);
    }, 2800);
  }

  global.FloorBattle = global.FloorBattle || {};
  global.FloorBattle.Config = {
    ZONES,
    ZONE_META,
    DEFAULT_FIREBASE_CONFIG,
    containsProfanity,
    sanitizeUserText,
    isValidFirebaseConfig,
    parseFirebaseSnippet,
    loadFirebaseConfig,
    saveFirebaseConfig,
    showToast
  };
})(window);
