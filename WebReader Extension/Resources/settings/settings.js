const DEFAULTS = {
  disabled: false,
  autoEnterLandscape: true,
  openOn: "auto",
  useFullscreen: false,
  fullWidth: true,
  typeface: "iowan",
  fontSize: 18,
  lineHeight: 1.6,
  paragraphSpacing: 1.1,
  sideMargin: 16,
  theme: "auto",
};

/** Keep in sync with FONTS / THEMES in reader/reader.js. */
const FONTS = [
  { value: "athelas", label: "Athelas", stack: 'Athelas, "Iowan Old Style", Georgia, serif' },
  { value: "charter", label: "Charter", stack: 'Charter, "Bitstream Charter", "Charis SIL", Georgia, serif' },
  { value: "georgia", label: "Georgia", stack: 'Georgia, "Times New Roman", serif' },
  { value: "iowan", label: "Iowan", stack: '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif' },
  { value: "newyork", label: "New York", stack: 'ui-serif, "New York", "Iowan Old Style", Georgia, serif' },
  { value: "palatino", label: "Palatino", stack: 'Palatino, "Palatino Linotype", "Book Antiqua", "URW Palladio L", serif' },
  {
    value: "sanfrancisco",
    label: "San Francisco",
    stack: 'system-ui, -apple-system, "SF Pro Text", "Helvetica Neue", Helvetica, Arial, sans-serif',
  },
  { value: "seravek", label: "Seravek", stack: 'Seravek, "Gill Sans Nova", "Gill Sans", Ubuntu, Calibri, sans-serif' },
  { value: "times", label: "Times New Roman", stack: '"Times New Roman", Times, serif' },
];

const THEMES = [
  { value: "auto", label: "Automatic", swatch: "linear-gradient(135deg, #ffffff 50%, #000000 50%)" },
  { value: "white", label: "White", swatch: "#ffffff" },
  { value: "sepia", label: "Sepia", swatch: "#f8f1e3" },
  { value: "gray", label: "Gray", swatch: "#4a4a4d" },
  { value: "night", label: "Night", swatch: "#000000" },
];

/** Keep in sync with STEPPERS in reader/reader.js. */
const STEPPERS = [
  { key: "fontSize", label: "Text size", min: 14, max: 28, step: 1, unit: " px", decimals: 0 },
  { key: "lineHeight", label: "Line spacing", min: 1.2, max: 2.0, step: 0.1, unit: "", decimals: 1 },
  { key: "paragraphSpacing", label: "Paragraph spacing", min: 0.6, max: 1.8, step: 0.1, unit: "", decimals: 1 },
  { key: "sideMargin", label: "Margins", min: 4, max: 48, step: 4, unit: " px", decimals: 0 },
];

function clampStep(def, value) {
  const n = Number(value);
  const v = Number.isFinite(n) ? n : DEFAULTS[def.key];
  const snapped = def.min + Math.round((v - def.min) / def.step) * def.step;
  return Number(Math.min(def.max, Math.max(def.min, snapped)).toFixed(def.decimals));
}

const LEGACY_THEMES = { light: "white", dark: "night" };
const LEGACY_TYPEFACES = { serif: "iowan", sans: "sanfrancisco", mono: "sanfrancisco" };

const form = document.getElementById("form");
const statusEl = document.getElementById("status");

function optionRow(name, value, label) {
  const row = document.createElement("label");
  row.className = "option";
  const input = document.createElement("input");
  input.type = "radio";
  input.name = name;
  input.value = value;
  const check = document.createElement("span");
  check.className = "option-check";
  check.setAttribute("aria-hidden", "true");
  check.textContent = "✓";
  const text = document.createElement("span");
  text.className = "option-name";
  text.textContent = label;
  row.append(input, check, text);
  return { row, text };
}

function buildOptions() {
  const themes = document.getElementById("themes");
  for (const t of THEMES) {
    const { row, text } = optionRow("theme", t.value, t.label);
    const swatch = document.createElement("span");
    swatch.className = "option-swatch";
    swatch.style.background = t.swatch;
    swatch.setAttribute("aria-hidden", "true");
    row.insertBefore(swatch, text);
    row.classList.add("option-has-swatch");
    themes.appendChild(row);
  }
  const fonts = document.getElementById("fonts");
  for (const f of FONTS) {
    const { row, text } = optionRow("typeface", f.value, f.label);
    text.style.fontFamily = f.stack;
    fonts.appendChild(row);
  }
}

function buildSteppers() {
  const host = document.getElementById("steppers");
  for (const def of STEPPERS) {
    const row = document.createElement("div");
    row.className = "stepper";
    row.dataset.stepper = def.key;
    row.innerHTML = `
      <span class="stepper-label" id="step-${def.key}">${def.label}</span>
      <span class="stepper-controls" role="group" aria-labelledby="step-${def.key}">
        <button type="button" class="step" data-dir="-1" aria-label="Decrease ${def.label.toLowerCase()}">−</button>
        <output class="step-value" aria-live="polite"></output>
        <button type="button" class="step" data-dir="1" aria-label="Increase ${def.label.toLowerCase()}">+</button>
      </span>
      <input type="hidden" name="${def.key}" />`;
    row.querySelectorAll(".step").forEach((btn) => {
      btn.addEventListener("click", () => {
        const input = form.elements[def.key];
        input.value = clampStep(def, Number(input.value) + Number(btn.dataset.dir) * def.step);
        syncOutputs();
      });
    });
    host.appendChild(row);
  }
}

function normalize(settings) {
  const s = { ...DEFAULTS, ...settings };
  delete s.layout;
  for (const def of STEPPERS) s[def.key] = clampStep(def, s[def.key]);
  const theme = LEGACY_THEMES[s.theme] || s.theme;
  s.theme = THEMES.some((t) => t.value === theme) ? theme : DEFAULTS.theme;
  const typeface = LEGACY_TYPEFACES[s.typeface] || s.typeface;
  s.typeface = FONTS.some((f) => f.value === typeface) ? typeface : DEFAULTS.typeface;
  if (!["auto", "fold", "rotate"].includes(s.openOn)) s.openOn = DEFAULTS.openOn;
  s.useFullscreen = s.useFullscreen === true;
  s.fullWidth = s.fullWidth !== false;
  return s;
}

function readForm() {
  const fd = new FormData(form);
  return {
    typeface: String(fd.get("typeface") || DEFAULTS.typeface),
    fontSize: Number(fd.get("fontSize") || DEFAULTS.fontSize),
    lineHeight: Number(fd.get("lineHeight") || DEFAULTS.lineHeight),
    paragraphSpacing: Number(fd.get("paragraphSpacing") || DEFAULTS.paragraphSpacing),
    sideMargin: Number(fd.get("sideMargin") || DEFAULTS.sideMargin),
    theme: String(fd.get("theme") || DEFAULTS.theme),
    autoEnterLandscape: form.autoEnterLandscape.checked,
    openOn: String(fd.get("openOn") || DEFAULTS.openOn),
    useFullscreen: form.useFullscreen.checked,
    fullWidth: form.fullWidth.checked,
    disabled: form.disabled.checked,
  };
}

function writeForm(settings) {
  const s = normalize(settings);
  form.typeface.value = s.typeface;
  for (const def of STEPPERS) form.elements[def.key].value = s[def.key];
  form.theme.value = s.theme;
  form.autoEnterLandscape.checked = Boolean(s.autoEnterLandscape);
  form.openOn.value = s.openOn;
  form.useFullscreen.checked = s.useFullscreen;
  form.fullWidth.checked = s.fullWidth;
  form.disabled.checked = Boolean(s.disabled);
  syncOutputs();
}

function syncOutputs() {
  for (const def of STEPPERS) {
    const row = document.querySelector(`[data-stepper="${def.key}"]`);
    const value = Number(form.elements[def.key].value);
    row.querySelector(".step-value").textContent = `${value.toFixed(def.decimals)}${def.unit}`;
    row.querySelector('[data-dir="-1"]').disabled = value <= def.min;
    row.querySelector('[data-dir="1"]').disabled = value >= def.max;
  }
}

buildOptions();
buildSteppers();

chrome.runtime.sendMessage({ type: "getSettings" }, (settings) => {
  if (chrome.runtime.lastError) {
    statusEl.textContent = chrome.runtime.lastError.message;
    writeForm(DEFAULTS);
    return;
  }
  writeForm(settings || DEFAULTS);
  refreshDiag();
});

form.addEventListener("submit", (e) => {
  e.preventDefault();
  const payload = readForm();
  chrome.runtime.sendMessage({ type: "setSettings", payload }, (response) => {
    if (chrome.runtime.lastError) {
      statusEl.textContent = chrome.runtime.lastError.message;
      return;
    }
    statusEl.textContent = response?.ok ? "Saved." : "Could not save.";
  });
});

/** Fold-detection readout: the last report from a web page, and this page's own view. */
function renderDiag(el, title, d) {
  el.replaceChildren();
  const row = (k, v) => {
    const div = document.createElement("div");
    const dt = document.createElement("dt");
    const dd = document.createElement("dd");
    dt.textContent = k;
    dd.textContent = v;
    div.append(dt, dd);
    el.append(div);
  };
  const head = document.createElement("dt");
  head.className = "diag-head";
  head.textContent = title;
  el.append(head);
  if (!d) {
    row("Status", "No report yet — open an article in Safari first.");
    return;
  }
  const yes = (v) => (v ? "yes" : "no");
  row("Device Posture API", d.postureMediaQuery && !d.postureApi ? "media query only" : yes(d.postureApi));
  row("Posture", d.posture ?? "— (not reported)");
  row("Viewport Segments API", yes(d.segmentsApi));
  row("Segments", d.segments == null ? "—" : `${d.segments}${d.segmentRects ? ` ${JSON.stringify(d.segmentRects)}` : ""}`);
  row("Book pose", yes(d.bookPose));
  row("Known foldable", yes(d.knownFoldable));
  row("Screen / viewport", `${d.screen}${d.duoScreen ? " (iPhone Duo size)" : ""} / ${d.viewport}`);
  if (d.fullscreenApi !== undefined) row("Fullscreen", `${d.useFullscreen ? "on" : "off (setting)"} · API ${d.fullscreenApi ? "available" : "not available — turn on Fullscreen API in Feature Flags"}`);
  if (d.page) {
    row("Page width / screen", `${d.page.clientWidth} (window ${d.page.innerWidth}, visual ${d.page.visualWidth ?? "—"}) / ${d.page.screen} @${d.page.dpr}x`);
    row("Page viewport meta", d.page.viewportMeta ?? "(none)");
  }
  if (d.fullWidth) {
    const fw = d.fullWidth;
    row("Full-width pages", fw.mode === "on" ? `on · ${fw.base} → ${fw.target} px · ${fw.bars} top bar(s) kept clear` : `${fw.mode}${fw.why ? ` (${fw.why})` : ""}`);
    if (fw.applied) row("Full-width meta applied", fw.applied);
    row("Site viewport meta", fw.site ?? "(none)");
  }
  if (d.safe) row("Safe-area insets (t r b l)", `${d.safe.join(" ")}${d.fullscreenNow ? " — in fullscreen" : ""}`);
  if (d.fullscreen) row("Fullscreen insets (t r b l)", d.fullscreen.join(" "));
  row("Opens reader on", `${d.mode} — ${d.openOn === "auto" ? `automatic: ${d.why}` : "setting"}`);
  if (d.host || d.at) row("Reported", [d.host, d.at && new Date(d.at).toLocaleString()].filter(Boolean).join(" · "));
}

function refreshDiag() {
  const openOn = form.openOn?.value || DEFAULTS.openOn;
  const posture = globalThis.SafariReaderPosture;
  Promise.resolve(posture?.load()).then(() => {
    renderDiag(document.getElementById("diag-here"), "This settings page", posture ? posture.report(openOn) : null);
  });
  chrome.storage?.local?.get("srd:diag", (r) => {
    renderDiag(document.getElementById("diag-page"), "Last article page", r?.["srd:diag"] || null);
  });
}

/** Developer readouts (popup line + this section) stay hidden until the title is tapped 5 times. */
const DEV_KEY = "srd:dev";
const diagSection = document.getElementById("diag");

function showDiag(on) {
  diagSection.hidden = !on;
  if (on) refreshDiag();
}

let titleTaps = 0;
let titleTapTimer = null;
document.getElementById("title").addEventListener("click", () => {
  titleTaps += 1;
  clearTimeout(titleTapTimer);
  titleTapTimer = setTimeout(() => (titleTaps = 0), 1500);
  if (titleTaps < 5) return;
  titleTaps = 0;
  const on = diagSection.hidden;
  chrome.storage?.local?.set({ [DEV_KEY]: on });
  showDiag(on);
  statusEl.textContent = on ? "Developer readouts on." : "Developer readouts off.";
});

chrome.storage?.local?.get(DEV_KEY, (r) => showDiag(r?.[DEV_KEY] === true));
form.addEventListener("change", () => diagSection.hidden || refreshDiag());
globalThis.SafariReaderPosture?.onChange(() => diagSection.hidden || refreshDiag());
