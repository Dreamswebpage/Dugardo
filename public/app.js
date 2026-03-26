const state = {
  audioBlob: null,
  audioDataUrl: "",
  audioType: "",
  audioName: "",
  transcript: "",
  prompt: "",
  waveform: [],
  mode: "tattoo",
  mediaRecorder: null,
  recordChunks: [],
  speechRecognition: null,
  isRecording: false,
  networkBaseUrl: "",
  savedProject: null,
  projectId: ""
};

const el = {
  audioUpload: document.getElementById("audioUpload"),
  recordButton: document.getElementById("recordButton"),
  stopButton: document.getElementById("stopButton"),
  recordStatus: document.getElementById("recordStatus"),
  recordFixLink: document.getElementById("recordFixLink"),
  audioPreview: document.getElementById("audioPreview"),
  titleInput: document.getElementById("titleInput"),
  transcriptInput: document.getElementById("transcriptInput"),
  promptInput: document.getElementById("promptInput"),
  promptifyButton: document.getElementById("promptifyButton"),
  generateButton: document.getElementById("generateButton"),
  artCanvas: document.getElementById("artCanvas"),
  designStatus: document.getElementById("designStatus"),
  downloadButton: document.getElementById("downloadButton"),
  saveButton: document.getElementById("saveButton"),
  scannerUrl: document.getElementById("scannerUrl"),
  copyScannerButton: document.getElementById("copyScannerButton"),
  openScannerLink: document.getElementById("openScannerLink"),
  openPlayerLink: document.getElementById("openPlayerLink"),
  scanCard: document.getElementById("scanCard"),
  scanTitle: document.querySelector(".scan-title"),
  scanHint: document.getElementById("scanHint"),
  networkInfo: document.getElementById("networkInfo"),
  modeButtons: Array.from(document.querySelectorAll(".mode"))
};

const ctx = el.artCanvas.getContext("2d");

boot();

async function boot() {
  state.projectId = generateProjectId();
  wireCursor();
  bindEvents();
  refreshRecorderAvailability();
  await loadNetworkInfo();
  drawPlaceholder();
}

function bindEvents() {
  el.audioUpload.addEventListener("change", handleFileUpload);
  el.recordButton.addEventListener("click", startRecording);
  el.stopButton.addEventListener("click", stopRecording);
  el.promptifyButton.addEventListener("click", buildPromptFromInputs);
  el.generateButton.addEventListener("click", handleGenerate);
  el.downloadButton.addEventListener("click", downloadArtwork);
  el.saveButton.addEventListener("click", saveProject);
  el.copyScannerButton.addEventListener("click", copyScannerLink);
  el.transcriptInput.addEventListener("input", () => { state.transcript = el.transcriptInput.value.trim(); });
  el.promptInput.addEventListener("input", () => { state.prompt = el.promptInput.value.trim(); });

  for (const button of el.modeButtons) {
    button.addEventListener("click", () => {
      state.mode = button.dataset.mode;
      el.modeButtons.forEach((item) => item.classList.toggle("active", item === button));
      if (state.prompt || state.waveform.length) renderDesign();
    });
  }
}

async function loadNetworkInfo() {
  try {
    const response = await fetch("/api/network-info");
    const data = await response.json();
    state.networkBaseUrl = data.baseUrl;
    el.networkInfo.textContent = `Public scanner base URL: ${data.baseUrl}/scanner. Agar app internet par host hai to alag-alag network ke users bhi scan flow use kar sakte hain. Google Lens ko direct custom playback behavior force nahi kiya ja sakta, isliye public scanner page use hoga.`;
  } catch {
    el.networkInfo.textContent = "Base URL detect nahi hua. Public use ke liye app ko hosting par deploy karo aur PUBLIC_BASE_URL set karo.";
  }
}

function wireCursor() {
  const dot = document.querySelector(".cursor-dot");
  const ring = document.querySelector(".cursor-ring");
  if (!dot || !ring || window.matchMedia("(max-width: 860px)").matches) return;

  const pos = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  const ringPos = { x: pos.x, y: pos.y };

  window.addEventListener("pointermove", (event) => {
    pos.x = event.clientX;
    pos.y = event.clientY;
    dot.style.transform = `translate3d(${pos.x - 5}px, ${pos.y - 5}px, 0)`;
  });

  const animate = () => {
    ringPos.x += (pos.x - ringPos.x) * 0.16;
    ringPos.y += (pos.y - ringPos.y) * 0.16;
    ring.style.transform = `translate3d(${ringPos.x}px, ${ringPos.y}px, 0)`;
    requestAnimationFrame(animate);
  };
  animate();
}

async function handleFileUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  await hydrateAudioState(file, file.name);
  setRecordStatus(`Uploaded "${file.name}". Ab transcript ya prompt adjust karke scan-ready art generate kar sakte ho.`);
}

async function startRecording() {
  const blockReason = getRecorderBlockReason();
  if (blockReason) {
    refreshRecorderAvailability(blockReason);
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = pickRecorderMimeType();
    state.recordChunks = [];
    state.mediaRecorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    state.isRecording = true;

    state.mediaRecorder.addEventListener("dataavailable", (event) => {
      if (event.data?.size) state.recordChunks.push(event.data);
    });

    state.mediaRecorder.addEventListener("stop", async () => {
      const blob = new Blob(state.recordChunks, { type: state.mediaRecorder.mimeType || "audio/webm" });
      await hydrateAudioState(blob, `recording-${Date.now()}.webm`);
      stream.getTracks().forEach((track) => track.stop());
      stopSpeechCapture();
      state.isRecording = false;
      el.recordButton.disabled = false;
      el.stopButton.disabled = true;
      setRecordStatus("Recording save ho gayi. Transcript review karke scan signature ke saath art generate karo.");
    });

    state.mediaRecorder.start();
    startSpeechCapture();
    el.recordButton.disabled = true;
    el.stopButton.disabled = false;
    setRecordStatus("Recording live hai. Design clearly bolo, main transcript capture karne ki koshish kar raha hoon.");
  } catch (error) {
    console.error(error);
    setRecordStatus(explainRecordingError(error));
  }
}

function stopRecording() {
  if (!state.mediaRecorder || state.mediaRecorder.state === "inactive") return;
  state.mediaRecorder.stop();
}

function pickRecorderMimeType() {
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return candidates.find((value) => MediaRecorder.isTypeSupported(value)) || "";
}

function startSpeechCapture() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    setRecordStatus("Recording chal rahi hai, lekin live speech-to-text is browser me available nahi hai.");
    return;
  }

  const recognition = new Recognition();
  recognition.lang = "en-IN";
  recognition.continuous = true;
  recognition.interimResults = true;

  recognition.onresult = (event) => {
    let transcript = "";
    for (let i = 0; i < event.results.length; i += 1) transcript += event.results[i][0].transcript + " ";
    state.transcript = transcript.trim();
    el.transcriptInput.value = state.transcript;
  };
  recognition.onerror = () => {
    setRecordStatus("Speech capture partial ho sakta hai, aap transcript box me manually bhi edit kar sakte ho.");
  };
  recognition.onend = () => {
    if (state.isRecording) {
      try { recognition.start(); } catch (error) { console.error(error); }
    }
  };

  state.speechRecognition = recognition;
  try { recognition.start(); } catch (error) { console.error(error); }
}

function stopSpeechCapture() {
  if (!state.speechRecognition) return;
  try {
    state.speechRecognition.onend = null;
    state.speechRecognition.stop();
  } catch (error) {
    console.error(error);
  }
  state.speechRecognition = null;
}

async function hydrateAudioState(fileOrBlob, name) {
  const blob = fileOrBlob instanceof Blob ? fileOrBlob : new Blob([fileOrBlob]);
  state.audioBlob = blob;
  state.audioType = blob.type || "audio/webm";
  state.audioName = name;
  state.audioDataUrl = await readAsDataUrl(blob);
  state.waveform = await extractWaveform(blob);
  state.projectId = generateProjectId();
  state.savedProject = null;
  resetScanOutputs();
  el.audioPreview.src = state.audioDataUrl;
  if (!state.prompt && state.transcript) buildPromptFromInputs();
}

function buildPromptFromInputs() {
  const transcript = el.transcriptInput.value.trim();
  const title = el.titleInput.value.trim();
  const currentPrompt = el.promptInput.value.trim();
  const source = transcript || currentPrompt || title;

  if (!source) {
    el.designStatus.textContent = "Pehle transcript ya brief likho, phir prompt build hoga.";
    return;
  }

  const keywords = deriveKeywords(source);
  const phrases = [
    `${title || "Cyber Echo"} as a ${state.mode} design`,
    "cyberpunk tattoo composition",
    `${keywords.join(", ")}`,
    "neon cyan and magenta glow",
    "scanner rings, holographic grid, glitch aura",
    state.mode === "tattoo" ? "high contrast ink stencil feel" : "poster style cinematic energy",
    "embedded cyber scan signature and waveform details"
  ];

  state.prompt = phrases.join(", ");
  el.promptInput.value = state.prompt;
  el.designStatus.textContent = "Voice brief se enhanced design prompt build ho gaya.";
}

function deriveKeywords(text) {
  const cleaned = text.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter(Boolean);
  const frequency = new Map();

  for (const word of cleaned) {
    if (word.length < 3) continue;
    frequency.set(word, (frequency.get(word) || 0) + 1);
  }

  return Array.from(frequency.entries()).sort((a, b) => b[1] - a[1]).slice(0, 7).map(([word]) => word);
}

function handleGenerate() {
  state.prompt = el.promptInput.value.trim();
  state.transcript = el.transcriptInput.value.trim();
  if (!state.prompt) buildPromptFromInputs();
  renderDesign();
}

function renderDesign() {
  if (!state.projectId) state.projectId = generateProjectId();
  const prompt = state.prompt || "cyber glyph tattoo";
  const seed = hashString(`${prompt}-${state.mode}-${state.waveform.join(",")}-${state.projectId}`);
  const random = mulberry32(seed);
  const size = el.artCanvas.width;

  ctx.clearRect(0, 0, size, size);
  const bgGradient = ctx.createLinearGradient(0, 0, size, size);
  bgGradient.addColorStop(0, "#040814");
  bgGradient.addColorStop(0.55, state.mode === "tattoo" ? "#071021" : "#11112a");
  bgGradient.addColorStop(1, "#020409");
  ctx.fillStyle = bgGradient;
  ctx.fillRect(0, 0, size, size);

  drawBackgroundGrid(size, random);
  drawScannerRings(size, random);
  drawWaveformCore(size, random);
  drawGlyphTrails(size, random, prompt);
  drawCornerHud(size, prompt);
  if (window.SignalMarker?.drawSignature) {
    window.SignalMarker.drawSignature(ctx, size, state.projectId);
  }
  el.designStatus.textContent = `Cyber ${state.mode} render ready hai. Save karoge to isi image me scan signature embed hokar audio se pair ho jayegi.`;
}

function drawPlaceholder() {
  ctx.clearRect(0, 0, el.artCanvas.width, el.artCanvas.height);
  const gradient = ctx.createLinearGradient(0, 0, el.artCanvas.width, el.artCanvas.height);
  gradient.addColorStop(0, "#040815");
  gradient.addColorStop(1, "#0b122b");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, el.artCanvas.width, el.artCanvas.height);
  ctx.strokeStyle = "rgba(116, 248, 255, 0.22)";
  ctx.lineWidth = 1;
  for (let x = 0; x < el.artCanvas.width; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, el.artCanvas.height);
    ctx.stroke();
  }
  for (let y = 0; y < el.artCanvas.height; y += 48) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(el.artCanvas.width, y);
    ctx.stroke();
  }
  ctx.fillStyle = "#74f8ff";
  ctx.font = "700 40px Orbitron, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("SCAN-READY ART PREVIEW", el.artCanvas.width / 2, el.artCanvas.height / 2 - 20);
  ctx.fillStyle = "rgba(242, 251, 255, 0.72)";
  ctx.font = "500 28px Rajdhani, sans-serif";
  ctx.fillText("Record ya upload audio, then embed a cyber scan signature.", el.artCanvas.width / 2, el.artCanvas.height / 2 + 30);
}

function drawBackgroundGrid(size, random) {
  ctx.save();
  ctx.strokeStyle = "rgba(116, 248, 255, 0.08)";
  ctx.lineWidth = 1;
  ctx.translate(size / 2, size / 2);
  ctx.rotate(random() * Math.PI * 0.18);
  for (let i = -12; i <= 12; i += 1) {
    const step = i * 44;
    ctx.beginPath();
    ctx.moveTo(step, -size);
    ctx.lineTo(step, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-size, step);
    ctx.lineTo(size, step);
    ctx.stroke();
  }
  ctx.restore();
}

function drawScannerRings(size, random) {
  const center = size / 2;
  for (let i = 0; i < 7; i += 1) {
    const radius = 110 + i * 72 + random() * 10;
    ctx.beginPath();
    ctx.arc(center, center, radius, 0, Math.PI * 2);
    ctx.strokeStyle = i % 2 === 0 ? "rgba(116, 248, 255, 0.16)" : "rgba(255, 95, 208, 0.13)";
    ctx.lineWidth = i === 0 ? 3 : 1.25;
    ctx.stroke();
  }
}

function drawWaveformCore(size, random) {
  const center = size / 2;
  const waveform = state.waveform.length ? state.waveform : Array.from({ length: 72 }, (_, index) => 0.42 + Math.sin(index / 3) * 0.18);

  for (let layer = 0; layer < 3; layer += 1) {
    ctx.beginPath();
    waveform.forEach((value, index) => {
      const angle = (index / waveform.length) * Math.PI * 2;
      const radius = 180 + layer * 34 + value * 180 + Math.sin(angle * 3 + layer) * 18;
      const x = center + Math.cos(angle) * radius;
      const y = center + Math.sin(angle) * radius;
      if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.strokeStyle = layer === 1 ? "rgba(26, 240, 178, 0.68)" : "rgba(116, 248, 255, 0.48)";
    ctx.lineWidth = layer === 0 ? 4 : 2;
    ctx.shadowColor = layer === 1 ? "rgba(255, 95, 208, 0.36)" : "rgba(28, 246, 255, 0.35)";
    ctx.shadowBlur = 24;
    ctx.stroke();
  }

  ctx.shadowBlur = 0;
  const spokes = 18;
  for (let i = 0; i < spokes; i += 1) {
    const angle = (i / spokes) * Math.PI * 2;
    const inner = 88;
    const outer = 370 + random() * 80;
    ctx.beginPath();
    ctx.moveTo(center + Math.cos(angle) * inner, center + Math.sin(angle) * inner);
    ctx.lineTo(center + Math.cos(angle) * outer, center + Math.sin(angle) * outer);
    ctx.strokeStyle = i % 3 === 0 ? "rgba(255, 138, 61, 0.16)" : "rgba(116, 248, 255, 0.14)";
    ctx.lineWidth = i % 4 === 0 ? 2 : 1;
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.arc(center, center, 76, 0, Math.PI * 2);
  const coreGradient = ctx.createRadialGradient(center, center, 10, center, center, 120);
  coreGradient.addColorStop(0, "rgba(255,255,255,0.95)");
  coreGradient.addColorStop(0.2, "rgba(116, 248, 255, 0.76)");
  coreGradient.addColorStop(1, "rgba(116, 248, 255, 0)");
  ctx.fillStyle = coreGradient;
  ctx.fill();
}

function drawGlyphTrails(size, random, prompt) {
  const center = size / 2;
  const words = deriveKeywords(prompt);
  const glyphs = words.length ? words : ["echo", "neon", "pulse", "ink"];

  ctx.save();
  ctx.textAlign = "center";
  glyphs.forEach((glyph, index) => {
    const angle = (index / glyphs.length) * Math.PI * 2 - Math.PI / 2;
    const radius = 390 + random() * 60;
    const x = center + Math.cos(angle) * radius;
    const y = center + Math.sin(angle) * radius;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle + Math.PI / 2);
    ctx.font = `${index % 2 === 0 ? 700 : 600} ${26 + (index % 3) * 6}px Orbitron, sans-serif`;
    ctx.fillStyle = index % 2 === 0 ? "rgba(116, 248, 255, 0.88)" : "rgba(255, 95, 208, 0.82)";
    ctx.shadowColor = "rgba(116, 248, 255, 0.35)";
    ctx.shadowBlur = 16;
    ctx.fillText(glyph.toUpperCase(), 0, 0);
    ctx.restore();
  });
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = "rgba(255, 95, 208, 0.22)";
  for (let i = 0; i < 42; i += 1) {
    const angle = random() * Math.PI * 2;
    const radius = 120 + random() * 360;
    const startX = center + Math.cos(angle) * radius;
    const startY = center + Math.sin(angle) * radius;
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(startX + Math.cos(angle + random() * 0.7) * (40 + random() * 80), startY + Math.sin(angle + random() * 0.7) * (40 + random() * 80));
    ctx.stroke();
  }
  ctx.restore();
}

function drawCornerHud(size, prompt) {
  const lines = wrapText(prompt.toUpperCase(), 28).slice(0, 5);
  ctx.save();
  ctx.textAlign = "left";
  ctx.fillStyle = "rgba(4, 10, 22, 0.76)";
  ctx.fillRect(32, size - 220, 360, 170);
  ctx.strokeStyle = "rgba(116, 248, 255, 0.24)";
  ctx.strokeRect(32, size - 220, 360, 170);
  ctx.fillStyle = "#74f8ff";
  ctx.font = "700 22px Orbitron, sans-serif";
  ctx.fillText("AUDIO DESIGN MAP", 54, size - 188);
  ctx.font = "600 18px Rajdhani, sans-serif";
  ctx.fillStyle = "rgba(242, 251, 255, 0.86)";
  lines.forEach((line, index) => ctx.fillText(line, 54, size - 150 + index * 24));
  ctx.restore();
}

function wrapText(text, maxLength) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length > maxLength) {
      if (current) lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines;
}

async function extractWaveform(blob) {
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const audioContext = new (window.AudioContext || window.webkitAudioContext)();
    const audioBuffer = await audioContext.decodeAudioData(arrayBuffer.slice(0));
    const channel = audioBuffer.getChannelData(0);
    const sampleCount = 96;
    const blockSize = Math.floor(channel.length / sampleCount) || 1;
    const waveform = [];
    for (let i = 0; i < sampleCount; i += 1) {
      let sum = 0;
      for (let j = 0; j < blockSize; j += 1) sum += Math.abs(channel[(i * blockSize) + j] || 0);
      waveform.push(Number((sum / blockSize).toFixed(4)));
    }
    await audioContext.close();
    return waveform;
  } catch (error) {
    console.warn("Waveform extraction failed", error);
    return [];
  }
}

async function saveProject() {
  const title = el.titleInput.value.trim() || "Cyber Echo Tattoo";
  const transcript = el.transcriptInput.value.trim();
  const prompt = el.promptInput.value.trim();
  state.transcript = transcript;
  state.prompt = prompt || state.prompt;

  if (state.savedProject?.id === state.projectId) {
    state.projectId = generateProjectId();
    state.savedProject = null;
    resetScanOutputs();
  }

  if (!state.audioDataUrl) {
    el.designStatus.textContent = "Pehle audio upload ya record karo.";
    return;
  }
  if (!prompt) buildPromptFromInputs();
  if (!state.prompt) {
    el.designStatus.textContent = "Design prompt missing hai.";
    return;
  }

  renderDesign();
  el.saveButton.disabled = true;
  el.designStatus.textContent = "Scan-ready project save ho raha hai aur hidden signature audio se pair ki ja rahi hai...";

  try {
    const response = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: state.projectId,
        title,
        transcript,
        prompt: state.prompt,
        imageDataUrl: el.artCanvas.toDataURL("image/png"),
        audioDataUrl: state.audioDataUrl,
        audioName: state.audioName || "session-audio.webm",
        audioType: state.audioType || "audio/webm",
        baseUrl: state.networkBaseUrl || window.location.origin
      })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Save failed");
    state.savedProject = data.project;
    renderScanReady(data.project);
    el.designStatus.textContent = "Artwork save ho gaya. Ab scanner page se isi image ko scan karke audio trigger kar sakte ho.";
  } catch (error) {
    console.error(error);
    el.designStatus.textContent = `Save failed: ${error.message}`;
  } finally {
    el.saveButton.disabled = false;
  }
}

function renderScanReady(project) {
  el.scanCard.classList.remove("empty");
  el.scanTitle.textContent = "Scan Signature Embedded";
  el.scanHint.textContent = `Image me project id ${project.id.toUpperCase()} ka cyber signature embed hai. Scanner page kholo, image upload ya camera capture karo, aur audio trigger karo.`;
  el.scannerUrl.value = project.scanUrl;
  el.openScannerLink.href = project.scanUrl;
  el.openScannerLink.classList.remove("disabled");
  el.openPlayerLink.href = project.shareUrl;
  el.openPlayerLink.classList.remove("disabled");
}

function resetScanOutputs() {
  el.scanCard.classList.add("empty");
  el.scanTitle.textContent = "No Scan Signature Yet";
  el.scanHint.textContent = "Save ke baad artwork ke andar cyber scan signature embed hogi. Scanner page se image ya camera capture karke audio trigger hoga.";
  el.scannerUrl.value = "";
  el.openScannerLink.href = "#";
  el.openPlayerLink.href = "#";
  el.openScannerLink.classList.add("disabled");
  el.openPlayerLink.classList.add("disabled");
}

function downloadArtwork() {
  if (!state.prompt) renderDesign();
  const link = document.createElement("a");
  const safeTitle = (el.titleInput.value.trim() || "cyber-tattoo").toLowerCase().replace(/[^a-z0-9]+/g, "-");
  link.href = el.artCanvas.toDataURL("image/png");
  link.download = `${safeTitle}.png`;
  link.click();
}

async function copyScannerLink() {
  if (!el.scannerUrl.value) return;
  try {
    await navigator.clipboard.writeText(el.scannerUrl.value);
    el.scanHint.textContent = "Scanner link clipboard me copy ho gaya.";
  } catch (error) {
    console.error(error);
    el.scanHint.textContent = "Clipboard copy fail hua, manually scanner URL copy kar lo.";
  }
}

function setRecordStatus(message) {
  el.recordStatus.textContent = message;
}

function isRecorderSafeOrigin() {
  const host = window.location.hostname;
  return window.isSecureContext || host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

function getRecorderBlockReason() {
  if (typeof MediaRecorder === "undefined") {
    return "Is browser me MediaRecorder support nahi hai. Chrome, Edge, ya Safari ka latest version use karo.";
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return "Browser microphone recording support nahi de raha.";
  }
  if (!isRecorderSafeOrigin()) {
    return "Mic recording browser security ki wajah se sirf HTTPS ya localhost par chalegi. Abhi app insecure local IP par khuli hai.";
  }
  return "";
}

function refreshRecorderAvailability(reason = "") {
  const blockReason = reason || getRecorderBlockReason();
  const host = window.location.hostname;
  const canOfferLocalFix = !window.isSecureContext && host !== "localhost" && host !== "127.0.0.1";

  if (blockReason) {
    el.recordButton.disabled = true;
    el.stopButton.disabled = true;
    setRecordStatus(blockReason);

    if (canOfferLocalFix) {
      el.recordFixLink.hidden = false;
      el.recordFixLink.href = `http://localhost:${window.location.port || "3000"}`;
      el.recordFixLink.classList.remove("disabled");
    }
    return;
  }

  el.recordButton.disabled = false;
  el.recordFixLink.hidden = true;
  el.recordFixLink.href = "#";
  el.recordFixLink.classList.add("disabled");
  setRecordStatus("Mic record ke saath live speech capture bhi try hoga.");
}

function explainRecordingError(error) {
  const name = error?.name || "";
  if (name === "NotAllowedError") {
    return isRecorderSafeOrigin()
      ? "Microphone permission block ho gayi. Browser ke address bar se mic allow karo aur dubara try karo."
      : "Mic permission se pehle secure context chahiye. Is page ko localhost ya HTTPS par kholo.";
  }
  if (name === "NotFoundError") {
    return "System me microphone detect nahi hua. Mic connect karke dubara try karo.";
  }
  if (name === "NotReadableError") {
    return "Microphone kisi aur app ne use kar rakha hai. Dusra recorder app band karke phir try karo.";
  }
  if (name === "SecurityError") {
    return "Browser ne security ki wajah se recording block kar di. HTTPS ya localhost par kholo.";
  }
  return "Microphone recording start nahi hui. Permission, browser support, aur secure URL check karo.";
}

function readAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function generateProjectId() {
  if (window.SignalMarker?.generateProjectId) {
    return window.SignalMarker.generateProjectId();
  }
  return Math.random().toString(16).slice(2, 10).padEnd(8, "0").slice(0, 8);
}

function hashString(value) {
  let hash = 1779033703 ^ value.length;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 3432918353);
    hash = (hash << 13) | (hash >>> 19);
  }
  return () => {
    hash = Math.imul(hash ^ (hash >>> 16), 2246822507);
    hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
    return (hash ^= hash >>> 16) >>> 0;
  };
}

function mulberry32(seedFn) {
  let seed = typeof seedFn === "function" ? seedFn() : seedFn;
  return () => {
    seed |= 0;
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
