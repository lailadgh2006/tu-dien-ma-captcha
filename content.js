(() => {
  const CHAR_COUNT = 4;
  const NORM_W = 16;
  const NORM_H = 24;

  const CONFIGS = {
    presetA: {
      name: "presetA",
      imgSelector: 'img[data-captcha="primary"]',
      inputSelector: 'input[data-captcha-input="primary"]',
      storageKey: "captcha_templates_a_v1",
      globalVar: "CAPTCHA_TEMPLATES_A",
      minCharScore: 0.60,
      minAvgScore: 0.65,
      logPrefix: "[CAPTCHA-A]",
      noteAttr: "data-captcha-a-note",
      boundAttr: "data-captcha-a-bound",
      sigAttr: "data-captcha-a-sig",
      caseSensitive: true,
      learnOnBlur: false,
      denoise: false
    },
    presetB: {
      name: "presetB",
      imgSelector: 'img[data-captcha="secondary"]',
      inputSelector: 'input[data-captcha-input="secondary"]',
      storageKey: "captcha_templates_b_v1",
      globalVar: "CAPTCHA_TEMPLATES_B",
      minCharScore: 0.40,
      minAvgScore: 0.48,
      logPrefix: "[CAPTCHA-B]",
      noteAttr: "data-captcha-b-note",
      boundAttr: "data-captcha-b-bound",
      sigAttr: "data-captcha-b-sig",
      caseSensitive: false,
      learnOnBlur: true,
      denoise: true
    }
  };

  const stateByCfg = {
    presetA: { latestGrids: null },
    presetB: { latestGrids: null }
  };

  function normalizeChar(ch, caseSensitive) {
    const s = String(ch || "").trim();
    return caseSensitive ? s : s.toUpperCase();
  }

  function isValidChar(ch, caseSensitive) {
    return caseSensitive ? /^[A-Za-z0-9]$/.test(ch) : /^[A-Z0-9]$/.test(ch);
  }

  function getStoredTemplates(cfg) {
    try {
      const raw = localStorage.getItem(cfg.storageKey);
      const parsed = JSON.parse(raw || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveStoredTemplates(cfg, list) {
    try {
      localStorage.setItem(cfg.storageKey, JSON.stringify(list));
    } catch (e) {
      console.warn(cfg.logPrefix, "Không thể lưu localStorage:", e);
    }
  }

  function getAllTemplates(cfg) {
    const base = Array.isArray(window[cfg.globalVar]) ? window[cfg.globalVar] : [];
    const custom = getStoredTemplates(cfg);
    const seen = new Set();
    const merged = [];
    for (const item of [...base, ...custom]) {
      const vec = item?.grid || item?.vec;
      if (!item || !item.char || !Array.isArray(vec)) continue;
      const ch = normalizeChar(item.char, cfg.caseSensitive);
      if (!isValidChar(ch, cfg.caseSensitive)) continue;
      const sig = `${ch}|${vec.join(",")}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      merged.push({ char: ch, grid: vec });
    }
    return merged;
  }

  function setInputValue(input, value, cfg) {
    const clean = cfg.caseSensitive ? String(value || "") : String(value || "").toUpperCase();
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    if (descriptor && descriptor.set) {
      descriptor.set.call(input, clean);
    } else {
      input.value = clean;
    }
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function showStatusNote(input, text, color = "#5b6670", cfg) {
    const host =
      cfg.name === "presetB"
        ? input.closest(".form-item-control") || input.parentElement
        : input.parentElement;
    if (!host) return;

    let note = host.querySelector(`[${cfg.noteAttr}]`);
    if (!note) {
      note = document.createElement("div");
      note.setAttribute(cfg.noteAttr, "");
      note.style.cssText = "font:11px Arial;margin-top:4px;";
      if (cfg.name === "presetB") {
        host.appendChild(note);
      } else {
        input.insertAdjacentElement("afterend", note);
      }
    }
    note.style.color = color;
    note.textContent = text;
  }

  function denoiseThinLines(w, h, rawMask) {
    // Bước 1: loại nét mảnh 1px không có liên kết dọc
    const noThinLine = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        if (!rawMask[idx]) continue;
        const up = rawMask[(y - 1) * w + x];
        const down = rawMask[(y + 1) * w + x];
        if (up || down) noThinLine[idx] = 1;
      }
    }

    // Bước 2: lọc hàng xóm để dọn nhiễu rời rạc
    const clean = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        if (!noThinLine[idx]) continue;
        let neighbors = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            if (noThinLine[(y + dy) * w + (x + dx)]) neighbors++;
          }
        }
        if (neighbors >= 2) clean[idx] = 1;
      }
    }
    return clean;
  }

  function extractBinaryMask(img, cfg) {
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

    if (!cfg.denoise) {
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

    const rawMask = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const r = data[i * 4];
      const g = data[i * 4 + 1];
      const b = data[i * 4 + 2];
      const maxRGB = Math.max(r, g, b);
      const minRGB = Math.min(r, g, b);
      const sat = maxRGB - minRGB;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      rawMask[i] = (lum < 150 || sat > 45) && lum < 225 ? 1 : 0;
    }

    const mask = denoiseThinLines(w, h, rawMask);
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

  function extractCharGrids(binary, cfg) {
    if (!binary) return null;
    const { w, h, mask } = binary;
    const minColSum = cfg.denoise ? 3 : 1;
    const minSegWidth = cfg.denoise ? 3 : 2;
    const minSplitWidth = cfg.denoise ? 6 : 4;

    const colSums = new Array(w).fill(0);
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let y = 0; y < h; y++) sum += mask[y * w + x];
      colSums[x] = sum > minColSum ? sum : 0;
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
        if (x - start >= minSegWidth) segments.push([start, x - 1]);
      }
    }
    if (inSeg && w - start >= minSegWidth) segments.push([start, w - 1]);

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
      if (e - s < minSplitWidth) break;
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

  function learnFromInput(input, cfg) {
    const rawVal = cfg.caseSensitive
      ? String(input.value || "")
      : String(input.value || "").toUpperCase();
    const regex = cfg.caseSensitive ? /[^A-Za-z0-9]/g : /[^A-Z0-9]/g;
    const val = rawVal.replace(regex, "").trim();
    const grids = stateByCfg[cfg.name].latestGrids;

    if (val.length !== CHAR_COUNT || !grids || grids.length !== CHAR_COUNT) return;

    const stored = getStoredTemplates(cfg);
    let added = 0;
    for (let i = 0; i < CHAR_COUNT; i++) {
      const ch = val[i];
      const grid = grids[i];
      const sig = `${ch}|${grid.join(",")}`;
      const exists = stored.some((t) => `${t.char}|${t.grid.join(",")}` === sig);
      if (!exists) {
        stored.push({ char: ch, grid });
        added++;
      }
    }
    if (added > 0) {
      saveStoredTemplates(cfg, stored);
      const label = `✓ Đã học thêm ${added} mẫu mới (tổng mẫu tự học: ${stored.length})`;
      showStatusNote(input, label, "#198754", cfg);
    }
  }

  function bindLearnEvents(input, cfg) {
    if (input.hasAttribute(cfg.boundAttr)) return;
    input.setAttribute(cfg.boundAttr, "1");
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        learnFromInput(input, cfg);
      }
    });
    if (cfg.learnOnBlur) {
      input.addEventListener("blur", () => {
        learnFromInput(input, cfg);
      });
    }
  }

  function processWithConfig(cfg) {
    const img = document.querySelector(cfg.imgSelector);
    const input = document.querySelector(cfg.inputSelector);
    if (!img || !input) return;

    bindLearnEvents(input, cfg);

    if (!img.complete || (img.naturalWidth === 0 && img.width === 0)) return;

    const binary = extractBinaryMask(img, cfg);
    if (!binary) return;

    const sig = computeMaskSignature(binary);
    if (input.getAttribute(cfg.sigAttr) === sig) return;
    input.setAttribute(cfg.sigAttr, sig);

    const grids = extractCharGrids(binary, cfg);
    stateByCfg[cfg.name].latestGrids = grids;
    if (!grids) {
      showStatusNote(input, "⚠ Không tách được 4 ký tự từ ảnh captcha", "#b45309", cfg);
      return;
    }

    const templates = getAllTemplates(cfg);
    if (templates.length === 0) {
      const hint = cfg.learnOnBlur
        ? "ℹ Chưa có mẫu ký tự — gõ mã rồi Enter hoặc rời ô để tự học"
        : "ℹ Chưa có mẫu ký tự — gõ mã vào ô rồi bấm Enter để tự học";
      showStatusNote(input, hint, undefined, cfg);
      return;
    }

    const results = grids.map((g) => matchChar(g, templates));
    const minScore = Math.min(...results.map((r) => r.score));
    const avgScore = results.reduce((acc, r) => acc + r.score, 0) / results.length;
    const predicted = results.map((r) => r.char).join("");

    if (minScore >= cfg.minCharScore && avgScore >= cfg.minAvgScore) {
      setInputValue(input, predicted, cfg);
      showStatusNote(
        input,
        `✓ Đã tự điền: ${predicted} (độ khớp ${(minScore * 100).toFixed(0)}%)`,
        "#198754",
        cfg
      );
    } else {
      showStatusNote(
        input,
        `ℹ Dự đoán: ${predicted} (khớp ${(minScore * 100).toFixed(0)}%) — sửa lại và Enter để học thêm`,
        undefined,
        cfg
      );
    }
  }

  function processCaptcha() {
    processWithConfig(CONFIGS.presetA);
    processWithConfig(CONFIGS.presetB);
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
    const target = e.target;
    if (
      target &&
      target.matches &&
      (target.matches(CONFIGS.presetA.imgSelector) || target.matches(CONFIGS.presetB.imgSelector))
    ) {
      scheduleProcess();
    }
  }, true);

  processCaptcha();
})();
