(function () {
  "use strict";

  const GRID_W = 16;
  const GRID_H = 24;
  const CHAR_COUNT = 4;
  const GRAY_THRESHOLD = 155;
  const MATCH_THRESHOLD = 0.24;
  const STORAGE_KEY = "<DIEN_STORAGE_KEY_CUA_BAN>";
  const LOG_PREFIX = "<DIEN_LOG_PREFIX_CUA_BAN>";

  function loadStoredTemplates() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      console.warn(LOG_PREFIX, "Khong doc duoc custom templates tu localStorage:", err);
      return [];
    }
  }

  function saveStoredTemplates(templates) {
    try {
      const normalized = Array.isArray(templates) ? templates : [];
      const seen = new Set();
      const deduped = [];

      for (const item of normalized) {
        if (!item || typeof item.char !== "string" || !item.char.trim() || !Array.isArray(item.grid)) {
          continue;
        }
        const ch = item.char.trim();
        const sig = `${ch}|${item.grid.join(",")}`;
        if (seen.has(sig)) continue;
        seen.add(sig);
        deduped.push({ char: ch, grid: item.grid });
      }

      localStorage.setItem(STORAGE_KEY, JSON.stringify(deduped));
    } catch (err) {
      console.warn(LOG_PREFIX, "Khong luu duoc custom templates vao localStorage:", err);
    }
  }

  function getAllTemplates() {
    const base = Array.isArray(window.CAPTCHA_TEMPLATES) ? window.CAPTCHA_TEMPLATES : [];
    const custom = loadStoredTemplates();
    return [...base, ...custom];
  }

  function computeMaskSignature(mask, width, height) {
    let hash = 2166136261;
    const len = width * height;
    for (let i = 0; i < len; i++) {
      hash ^= mask[i] ? 1 : 0;
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16);
  }

  function imageToMask(img) {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return null;

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;

    ctx.drawImage(img, 0, 0, w, h);
    const imageData = ctx.getImageData(0, 0, w, h);
    const data = imageData.data;
    const mask = new Uint8Array(w * h);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const a = data[idx + 3];
        if (a < 30) {
          mask[y * w + x] = 0;
          continue;
        }
        const gray = 0.299 * r + 0.587 * g + 0.114 * b;
        mask[y * w + x] = gray < GRAY_THRESHOLD ? 1 : 0;
      }
    }

    return { mask, w, h };
  }

  function findBoundingBox(mask, w, h, x0, x1) {
    let minX = x1;
    let maxX = x0;
    let minY = h;
    let maxY = -1;

    for (let y = 0; y < h; y++) {
      const rowOffset = y * w;
      for (let x = x0; x <= x1; x++) {
        if (mask[rowOffset + x]) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (maxY < minY || maxX < minX) {
      return { x0, y0: 0, x1, y1: h - 1 };
    }
    return { x0: minX, y0: minY, x1: maxX, y1: maxY };
  }

  function extractCharGrid(mask, w, h, x0, x1) {
    const box = findBoundingBox(mask, w, h, x0, x1);
    const bw = Math.max(1, box.x1 - box.x0 + 1);
    const bh = Math.max(1, box.y1 - box.y0 + 1);
    const grid = new Array(GRID_W * GRID_H).fill(0);

    for (let gy = 0; gy < GRID_H; gy++) {
      const sy0 = box.y0 + Math.floor((gy * bh) / GRID_H);
      const sy1 = Math.max(sy0, box.y0 + Math.floor(((gy + 1) * bh) / GRID_H) - 1);

      for (let gx = 0; gx < GRID_W; gx++) {
        const sx0 = box.x0 + Math.floor((gx * bw) / GRID_W);
        const sx1 = Math.max(sx0, box.x0 + Math.floor(((gx + 1) * bw) / GRID_W) - 1);

        let onCount = 0;
        let totalCount = 0;

        for (let y = sy0; y <= sy1 && y < h; y++) {
          const rowOffset = y * w;
          for (let x = sx0; x <= sx1 && x < w; x++) {
            totalCount++;
            if (mask[rowOffset + x]) onCount++;
          }
        }

        grid[gy * GRID_W + gx] = totalCount > 0 && onCount / totalCount >= 0.35 ? 1 : 0;
      }
    }

    return grid;
  }

  function segmentCharacters(mask, w, h) {
    const colCounts = new Int32Array(w);
    for (let x = 0; x < w; x++) {
      let count = 0;
      for (let y = 0; y < h; y++) {
        if (mask[y * w + x]) count++;
      }
      colCounts[x] = count;
    }

    const segments = [];
    let inSeg = false;
    let start = 0;

    for (let x = 0; x < w; x++) {
      const active = colCounts[x] > 0;
      if (active && !inSeg) {
        inSeg = true;
        start = x;
      } else if (!active && inSeg) {
        inSeg = false;
        if (x - start >= 2) {
          segments.push([start, x - 1]);
        }
      }
    }
    if (inSeg && w - start >= 2) {
      segments.push([start, w - 1]);
    }

    if (segments.length === CHAR_COUNT) {
      return segments.map(([x0, x1]) => extractCharGrid(mask, w, h, x0, x1));
    }

    let firstX = 0;
    while (firstX < w && colCounts[firstX] === 0) firstX++;
    let lastX = w - 1;
    while (lastX > firstX && colCounts[lastX] === 0) lastX--;

    const span = Math.max(CHAR_COUNT, lastX - firstX + 1);
    const step = span / CHAR_COUNT;
    const grids = [];

    for (let i = 0; i < CHAR_COUNT; i++) {
      const x0 = Math.floor(firstX + i * step);
      const x1 = Math.max(x0, Math.floor(firstX + (i + 1) * step) - 1);
      grids.push(extractCharGrid(mask, w, h, x0, x1));
    }

    return grids;
  }

  function computeDiffScore(gridA, gridB) {
    if (!Array.isArray(gridB) || gridB.length !== GRID_W * GRID_H) return 1;
    let diff = 0;
    for (let i = 0; i < GRID_W * GRID_H; i++) {
      if ((gridA[i] ? 1 : 0) !== (gridB[i] ? 1 : 0)) {
        diff++;
      }
    }
    return diff / (GRID_W * GRID_H);
  }

  function matchCharacter(grid, templates) {
    if (!templates.length) return { char: "?", score: 1 };

    let bestChar = "?";
    let bestScore = Infinity;

    for (const tpl of templates) {
      if (!tpl || !tpl.char || !Array.isArray(tpl.grid)) continue;
      const score = computeDiffScore(grid, tpl.grid);
      if (score < bestScore) {
        bestScore = score;
        bestChar = tpl.char;
      }
    }

    return {
      char: bestScore <= MATCH_THRESHOLD ? bestChar : "?",
      score: bestScore
    };
  }

  function setInputValue(input, value) {
    const prototype = Object.getPrototypeOf(input);
    const descriptor = Object.getOwnPropertyDescriptor(prototype, "value");
    if (descriptor && typeof descriptor.set === "function") {
      descriptor.set.call(input, value);
    } else {
      input.value = value;
    }
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function findCaptchaPair() {
    const input = document.querySelector("<DIEN_SELECTOR_INPUT_CUA_BAN>");
    if (!input) return null;

    const container = input.closest("form, .form-group, .row, div") || document.body;
    const img =
      container.querySelector("<DIEN_SELECTOR_IMG_CUA_BAN>") ||
      document.querySelector("<DIEN_SELECTOR_IMG_CUA_BAN>");
    if (!img) return null;

    return { input, img };
  }

  const lastGridsByInput = new WeakMap();
  let busy = false;

  async function processCaptchaIfNeeded() {
    if (busy) return;
    const pair = findCaptchaPair();
    if (!pair) return;

    const { input, img } = pair;
    if (!img.complete || !(img.naturalWidth || img.width)) return;

    const maskData = imageToMask(img);
    if (!maskData) return;

    const sig = computeMaskSignature(maskData.mask, maskData.w, maskData.h);
    const imgKey = `${img.currentSrc || img.src}#${maskData.w}x${maskData.h}#${sig}`;
    if (input.getAttribute("data-captcha-key") === imgKey) return;

    busy = true;
    try {
      const grids = segmentCharacters(maskData.mask, maskData.w, maskData.h);
      lastGridsByInput.set(input, grids);

      const templates = getAllTemplates();
      const results = grids.map((g) => matchCharacter(g, templates));
      const text = results.map((r) => r.char).join("");
      const scores = results.map((r) => r.score.toFixed(3)).join(", ");

      input.setAttribute("data-captcha-key", imgKey);
      setInputValue(input, text);
      console.log(LOG_PREFIX, `Nhan dien: "${text}" | scores: [${scores}] | tong mau: ${templates.length}`);
    } finally {
      busy = false;
    }
  }

  function bindLearnOnEnter() {
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key !== "Enter") return;
        const target = e.target;
        if (!target || !(target instanceof HTMLInputElement)) return;

        const pair = findCaptchaPair();
        if (!pair || pair.input !== target) return;

        const answer = target.value.trim();
        const grids = lastGridsByInput.get(target);

        if (answer.length === CHAR_COUNT && Array.isArray(grids) && grids.length === CHAR_COUNT) {
          e.preventDefault();
          e.stopPropagation();

          const currentCustom = loadStoredTemplates();
          const newItems = grids.map((grid, idx) => ({
            char: answer[idx],
            grid
          }));
          const updated = [...currentCustom, ...newItems];
          saveStoredTemplates(updated);

          target.removeAttribute("data-captcha-key");
          console.log(LOG_PREFIX, `Da luu ${CHAR_COUNT} mau moi cho "${answer}". Tong mau tu hoc: ${updated.length}`);
          processCaptchaIfNeeded();
        }
      },
      true
    );
  }

  function init() {
    bindLearnOnEnter();
    processCaptchaIfNeeded();

    const observer = new MutationObserver(() => {
      processCaptchaIfNeeded();
    });
    observer.observe(document.documentElement || document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["src"]
    });

    setInterval(processCaptchaIfNeeded, 800);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
