const scannerEl = {
  scanUpload: document.getElementById("scanUpload"),
  startCameraButton: document.getElementById("startCameraButton"),
  captureButton: document.getElementById("captureButton"),
  stopCameraButton: document.getElementById("stopCameraButton"),
  scannerVideo: document.getElementById("scannerVideo"),
  scannerCanvas: document.getElementById("scannerCanvas"),
  scannerStatus: document.getElementById("scannerStatus"),
  decodedId: document.getElementById("decodedId"),
  decodedTitle: document.getElementById("decodedTitle"),
  decodedAudio: document.getElementById("decodedAudio"),
  playDecodedButton: document.getElementById("playDecodedButton"),
  openDecodedPlayer: document.getElementById("openDecodedPlayer")
};

const scanCtx = scannerEl.scannerCanvas.getContext("2d");
const workCanvas = document.createElement("canvas");
workCanvas.width = 1024;
workCanvas.height = 1024;
const workCtx = workCanvas.getContext("2d");

let activeStream = null;
let scanLoopId = null;
let decodeLocked = false;

bootScanner();

function bootScanner() {
  wireCursor();
  bindScannerEvents();
  drawScannerPlaceholder();
}

function bindScannerEvents() {
  scannerEl.scanUpload.addEventListener("change", handleScanUpload);
  scannerEl.startCameraButton.addEventListener("click", startCamera);
  scannerEl.captureButton.addEventListener("click", captureFrame);
  scannerEl.stopCameraButton.addEventListener("click", stopCamera);
  window.addEventListener("pagehide", stopCamera);
  scannerEl.playDecodedButton.addEventListener("click", async () => {
    try {
      await scannerEl.decodedAudio.play();
    } catch (error) {
      console.error(error);
    }
  });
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

function drawScannerPlaceholder() {
  scanCtx.clearRect(0, 0, scannerEl.scannerCanvas.width, scannerEl.scannerCanvas.height);
  const gradient = scanCtx.createLinearGradient(0, 0, scannerEl.scannerCanvas.width, scannerEl.scannerCanvas.height);
  gradient.addColorStop(0, "#050816");
  gradient.addColorStop(1, "#0d1532");
  scanCtx.fillStyle = gradient;
  scanCtx.fillRect(0, 0, scannerEl.scannerCanvas.width, scannerEl.scannerCanvas.height);
  scanCtx.strokeStyle = "rgba(116, 248, 255, 0.18)";
  scanCtx.lineWidth = 2;
  scanCtx.strokeRect(72, 72, 880, 880);
  scanCtx.fillStyle = "#74f8ff";
  scanCtx.font = "700 38px Orbitron, sans-serif";
  scanCtx.textAlign = "center";
  scanCtx.fillText("LIVE CYBER SCAN", 512, 460);
  scanCtx.fillStyle = "rgba(242, 251, 255, 0.74)";
  scanCtx.font = "500 26px Rajdhani, sans-serif";
  scanCtx.fillText("Upload image or keep the artwork centered in camera.", 512, 510);
}

async function handleScanUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(objectUrl);
    scannerEl.scannerStatus.textContent = "Image analyze ho rahi hai. Multi-angle scan chal raha hai...";
    const result = findBestDecode(image, image.width, image.height);
    if (!result) {
      drawSourceToCanvas(image, image.width, image.height);
      handleDecodeFailure("Scan signature detect nahi hui. Original PNG, brighter light, ya seedhi photo try karo.");
      return;
    }
    drawCandidateToVisible(result.canvas);
    await resolveDecodedProject(result.id, result.confidence);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    scannerEl.scannerStatus.textContent = "Camera access is browser me available nahi hai.";
    return;
  }

  try {
    activeStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false
    });
    scannerEl.scannerVideo.srcObject = activeStream;
    scannerEl.captureButton.disabled = false;
    scannerEl.stopCameraButton.disabled = false;
    scannerEl.scannerStatus.textContent = "Camera live hai. Artwork ko square frame me rakho; auto scan background me chal raha hai.";
    startLiveLoop();
  } catch (error) {
    console.error(error);
    scannerEl.scannerStatus.textContent = "Camera start nahi hui. Browser permission check karo.";
  }
}

function stopCamera() {
  stopLiveLoop();
  if (!activeStream) return;
  activeStream.getTracks().forEach((track) => track.stop());
  activeStream = null;
  scannerEl.scannerVideo.srcObject = null;
  scannerEl.captureButton.disabled = true;
  scannerEl.stopCameraButton.disabled = true;
}

function startLiveLoop() {
  stopLiveLoop();
  scanLoopId = window.setInterval(async () => {
    if (decodeLocked || !scannerEl.scannerVideo.videoWidth || !scannerEl.scannerVideo.videoHeight) {
      return;
    }
    decodeLocked = true;
    try {
      const result = findBestDecode(scannerEl.scannerVideo, scannerEl.scannerVideo.videoWidth, scannerEl.scannerVideo.videoHeight);
      if (result) {
        drawCandidateToVisible(result.canvas);
        await resolveDecodedProject(result.id, result.confidence);
        stopLiveLoop();
      }
    } finally {
      decodeLocked = false;
    }
  }, 850);
}

function stopLiveLoop() {
  if (!scanLoopId) return;
  window.clearInterval(scanLoopId);
  scanLoopId = null;
}

async function captureFrame() {
  if (!scannerEl.scannerVideo.videoWidth || !scannerEl.scannerVideo.videoHeight) {
    scannerEl.scannerStatus.textContent = "Camera frame abhi ready nahi hai.";
    return;
  }
  const result = findBestDecode(scannerEl.scannerVideo, scannerEl.scannerVideo.videoWidth, scannerEl.scannerVideo.videoHeight);
  if (!result) {
    drawSourceToCanvas(scannerEl.scannerVideo, scannerEl.scannerVideo.videoWidth, scannerEl.scannerVideo.videoHeight);
    handleDecodeFailure("Manual capture me signature detect nahi hui. Frame ko aur seedha ya closer rakho.");
    return;
  }
  drawCandidateToVisible(result.canvas);
  await resolveDecodedProject(result.id, result.confidence);
}

function drawSourceToCanvas(source, width, height) {
  const size = scannerEl.scannerCanvas.width;
  const side = Math.min(width, height);
  const sx = (width - side) / 2;
  const sy = (height - side) / 2;
  scanCtx.clearRect(0, 0, size, size);
  scanCtx.drawImage(source, sx, sy, side, side, 0, 0, size, size);
}

function drawCandidate(workSource, sx, sy, side, angle) {
  const size = workCanvas.width;
  workCtx.save();
  workCtx.clearRect(0, 0, size, size);
  workCtx.translate(size / 2, size / 2);
  workCtx.rotate((angle * Math.PI) / 180);
  workCtx.drawImage(workSource, sx, sy, side, side, -size / 2, -size / 2, size, size);
  workCtx.restore();
}

function cloneWorkCanvas() {
  const clone = document.createElement("canvas");
  clone.width = workCanvas.width;
  clone.height = workCanvas.height;
  clone.getContext("2d").drawImage(workCanvas, 0, 0);
  return clone;
}

function findBestDecode(source, width, height) {
  const shortSide = Math.min(width, height);
  const ratios = [1, 0.94, 0.88, 0.82, 0.76];
  const offsets = [-0.12, -0.06, 0, 0.06, 0.12];
  const angles = [-10, -6, -3, 0, 3, 6, 10];
  let best = null;

  for (const ratio of ratios) {
    const side = shortSide * ratio;
    const maxX = Math.max(0, width - side);
    const maxY = Math.max(0, height - side);
    const centerX = maxX / 2;
    const centerY = maxY / 2;

    for (const xOffset of offsets) {
      for (const yOffset of offsets) {
        const sx = clamp(centerX + (xOffset * maxX), 0, maxX);
        const sy = clamp(centerY + (yOffset * maxY), 0, maxY);

        for (const angle of angles) {
          drawCandidate(source, sx, sy, side, angle);
          const details = window.SignalMarker?.decodeFromCanvas(workCanvas, { details: true });
          if (!details) continue;
          if (!best || details.confidence > best.confidence) {
            best = {
              id: details.id,
              confidence: details.confidence,
              canvas: cloneWorkCanvas()
            };
          }
        }
      }
    }
  }

  return best;
}

function drawCandidateToVisible(canvas) {
  scanCtx.clearRect(0, 0, scannerEl.scannerCanvas.width, scannerEl.scannerCanvas.height);
  scanCtx.drawImage(canvas, 0, 0);
}

async function resolveDecodedProject(id, confidence = 0) {
  scannerEl.scannerStatus.textContent = `Signature decode ho gayi: ${id.toUpperCase()} (confidence ${(confidence * 100).toFixed(0)}%). Audio load ho raha hai...`;

  try {
    const response = await fetch(`/api/projects/${id}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Project not found");
    const project = data.project;
    scannerEl.decodedId.textContent = project.id.toUpperCase();
    scannerEl.decodedTitle.textContent = project.title;
    scannerEl.decodedAudio.src = project.audioDataUrl;
    scannerEl.playDecodedButton.disabled = false;
    scannerEl.openDecodedPlayer.href = project.shareUrl;
    scannerEl.openDecodedPlayer.classList.remove("disabled");
    scannerEl.scannerStatus.textContent = `Artwork decode ho gayi. "${project.title}" ka audio ready hai.`;
    try {
      await scannerEl.decodedAudio.play();
    } catch (error) {
      console.warn("Autoplay blocked", error);
    }
  } catch (error) {
    console.error(error);
    scannerEl.scannerStatus.textContent = `Decode hui, lekin project load nahi hua: ${error.message}`;
  }
}

function handleDecodeFailure(message) {
  scannerEl.scannerStatus.textContent = message;
  scannerEl.decodedId.textContent = "--";
  scannerEl.decodedTitle.textContent = "Decode failed.";
  scannerEl.decodedAudio.pause();
  scannerEl.decodedAudio.removeAttribute("src");
  scannerEl.decodedAudio.load();
  scannerEl.playDecodedButton.disabled = true;
  scannerEl.openDecodedPlayer.href = "#";
  scannerEl.openDecodedPlayer.classList.add("disabled");
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}
