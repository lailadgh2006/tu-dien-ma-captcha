(() => {
  const IMG_SELECTOR = "tu dien";
  const INPUT_SELECTOR = 'tu dien';
  const STORAGE_KEY = "tu dien";
  const CHAR_COUNT = 4;
  const NORM_W = 16;
  const NORM_H = 24;
  const MIN_CHAR_SCORE = 0.60;
  const MIN_AVG_SCORE = 0.66;
  const LOG_PREFIX = " tu dien";

  function getStoredTemplates() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = JSON.parse(raw || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveStoredTemplates(list) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    } catch (e) {
      console.warn(LOG_PREFIX, "Không thể lưu localStorage:", e);
    }
  }

  function getAllTemplates() {
    const base = Array.isArray(window.CBT_TTHC_TEMPLATES) ? window.CBT_TTHC_TEMPLATES : [];
    const custom = getStoredTemplates();
    const seen = new Set();
    const merged = [];
    for (const item of [...base, ...custom]) {
      const vec = item?.grid || item?.vec;
      if (!item || !item.char || !Array.isArray(vec)) continue;
      const ch = String(item.char).trim();
      if (!/^[A-Za-z0-9]$/.test(ch)) continue;
      const sig = `${ch}|${vec.join(",")}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      merged.push({ char: ch, grid: vec });
    }
    return merged;
  }

  function setInputValue(input, value) {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    if (descriptor && descriptor.set) {
      descriptor.set.call(input, value);
    } else {
      input.value = value;
    }
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function showStatusNote(input, text, color = "#5b6670") {
    let note = input.parentElement?.querySelector("[data-cbt-note]");
    if (!note) {
      note = document.createElement("div");
      note.setAttribute("data-cbt-note", "");
      note.style.cssText = "font:11px Arial;margin-top:4px;";
      input.insertAdjacentElement("afterend", note);
    }
    note.style.color = color;
    note.textContent = text;
  }

  function extractBinaryMask(img) {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return null;

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    const { data } = ctx.getImageData(0, 0, w, h);
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const r = data[i * 4];
      const g = data[i * 4 + 1];
      const b = data[i * 4 + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      mask[i] = lum < 135 ? 1 : 0;
    }
    return { w, h, mask };
  }

  function computeMaskSignature({ w, h, mask }) {
    let hash = 2166136261;
    for (let i = 0; i < mask.length; i++) {
      hash ^= mask[i];
      hash = Math.imul(hash, 16777619);
    }
    return `${w}x${h}:${hash >>> 0}`;
  }

  function extractCharGrids(binary) {
    if (!binary) return null;
    const { w, h, mask } = binary;

    const colSums = new Array(w).fill(0);
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let y = 0; y < h; y++) sum += mask[y * w + x];
      colSums[x] = sum > 1 ? sum : 0;
    }

    const segments = [];
    let inSeg = false;
    let start = 0;
    for (let x = 0; x < w; x++) {
      if (colSums[x] > 0 && !inSeg) {
        inSeg = true;
        start = x;
      } else if (colSums[x] === 0 && inSeg) {
        inSeg = false;
        if (x - start >= 2) segments.push([start, x - 1]);
      }
    }
    if (inSeg && w - start >= 2) segments.push([start, w - 1]);

    while (segments.length > CHAR_COUNT) {
      let minIdx = 0;
      let minWidth = Infinity;
      for (let i = 0; i < segments.length; i++) {
        const width = segments[i][1] - segments[i][0] + 1;
        if (width < minWidth) {
          minWidth = width;
          minIdx = i;
        }
      }
      segments.splice(minIdx, 1);
    }

    while (segments.length < CHAR_COUNT && segments.length > 0) {
      let maxIdx = 0;
      let maxWidth = 0;
      for (let i = 0; i < segments.length; i++) {
        const width = segments[i][1] - segments[i][0] + 1;
        if (width > maxWidth) {
          maxWidth = width;
          maxIdx = i;
        }
      }
      const [s, e] = segments[maxIdx];
      if (e - s < 4) break;
      const mid = Math.floor((s + e) / 2);
      segments.splice(maxIdx, 1, [s, mid], [mid + 1, e]);
    }

    if (segments.length !== CHAR_COUNT) return null;

    return segments.map(([x0, x1]) => {
      let y0 = h, y1 = -1;
      for (let y = 0; y < h; y++) {
        for (let x = x0; x <= x1; x++) {
          if (mask[y * w + x]) {
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
          }
        }
      }
      if (y1 < y0) return new Array(NORM_W * NORM_H).fill(0);

      const cw = x1 - x0 + 1;
      const ch = y1 - y0 + 1;
      const grid = new Array(NORM_W * NORM_H).fill(0);
      for (let ny = 0; ny < NORM_H; ny++) {
        const sy = y0 + Math.min(ch - 1, Math.floor((ny * ch) / NORM_H));
        for (let nx = 0; nx < NORM_W; nx++) {
          const sx = x0 + Math.min(cw - 1, Math.floor((nx * cw) / NORM_W));
          grid[ny * NORM_W + nx] = mask[sy * w + sx];
        }
      }
      return grid;
    });
  }

  function matchChar(grid, templates) {
    let bestChar = "?";
    let bestScore = -1;
    for (const tpl of templates) {
      if (!tpl.grid || tpl.grid.length !== grid.length) continue;
      let inter = 0, union = 0;
      for (let i = 0; i < grid.length; i++) {
        const a = grid[i], b = tpl.grid[i];
        if (a && b) inter++;
        if (a || b) union++;
      }
      const score = union > 0 ? inter / union : 0;
      if (score > bestScore) {
        bestScore = score;
        bestChar = tpl.char;
      }
    }
    return { char: bestChar, score: bestScore };
  }

  let latestGrids = null;

  function learnFromInput(input) {
    const val = String(input.value || "").replace(/[^A-Za-z0-9]/g, "").trim();
    if (val.length !== CHAR_COUNT || !latestGrids || latestGrids.length !== CHAR_COUNT) return;

    const stored = getStoredTemplates();
    let added = 0;
    for (let i = 0; i < CHAR_COUNT; i++) {
      const ch = val[i];
      const grid = latestGrids[i];
      const sig = `${ch}|${grid.join(",")}`;
      const exists = stored.some((t) => `${t.char}|${t.grid.join(",")}` === sig);
      if (!exists) {
        stored.push({ char: ch, grid });
        added++;
      }
    }
    if (added > 0) {
      saveStoredTemplates(stored);
      showStatusNote(input, `✓ Đã học thêm ${added} mẫu mới (tổng mẫu tự học: ${stored.length})`, "#198754");
    }
  }

  function bindLearnEvents(input) {
    if (input.hasAttribute("data-cbt-bound")) return;
    input.setAttribute("data-cbt-bound", "1");
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        learnFromInput(input);
      }
    });
    input.addEventListener("blur", () => {
      learnFromInput(input);
    });
  }

  function processCaptcha() {
    const img = document.querySelector(IMG_SELECTOR);
    const input = document.querySelector(INPUT_SELECTOR);
    if (!img || !input) return;

    bindLearnEvents(input);

    if (!img.complete || (img.naturalWidth === 0 && img.width === 0)) return;

    const binary = extractBinaryMask(img);
    if (!binary) return;

    const sig = computeMaskSignature(binary);
    if (input.getAttribute("data-captcha-sig") === sig) return;
    input.setAttribute("data-captcha-sig", sig);

    const grids = extractCharGrids(binary);
    latestGrids = grids;
    if (!grids) {
      showStatusNote(input, "⚠ Không tách được 4 ký tự từ ảnh Captcha", "#b45309");
      return;
    }

    const templates = getAllTemplates();
    if (templates.length === 0) {
      showStatusNote(input, "ℹ Chưa có mẫu ký tự — gõ mã vào ô rồi bấm Enter để tự học");
      return;
    }

    const results = grids.map((g) => matchChar(g, templates));
    const minScore = Math.min(...results.map((r) => r.score));
    const avgScore = results.reduce((acc, r) => acc + r.score, 0) / results.length;
    const predicted = results.map((r) => r.char).join("");

    if (minScore >= MIN_CHAR_SCORE && avgScore >= MIN_AVG_SCORE) {
      setInputValue(input, predicted);
      showStatusNote(input, `✓ Đã tự điền: ${predicted} (độ khớp ${(minScore * 100).toFixed(0)}%)`, "#198754");
    } else {
      showStatusNote(input, `ℹ Dự đoán: ${predicted} (khớp thấp ${(minScore * 100).toFixed(0)}%) — sửa lại và bấm Enter để dạy thêm`);
    }
  }

  let debounceTimer = null;
  const scheduleProcess = () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(processCaptcha, 150);
  };

  new MutationObserver(scheduleProcess).observe(document.body || document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["src"]
  });

  document.addEventListener("load", (e) => {
    if (e.target && e.target.matches && e.target.matches(IMG_SELECTOR)) {
      scheduleProcess();
    }
  }, true);

  processCaptcha();
})();
