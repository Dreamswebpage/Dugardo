(function () {
  const MARKER = {
    panelSize: 236,
    margin: 28,
    paddingX: 24,
    paddingTop: 68,
    cell: 16,
    gap: 5,
    cols: 10,
    rows: 4
  };

  function generateProjectId() {
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  function computeChecksum(id) {
    let total = 0;
    for (const char of id.toLowerCase()) {
      total = (total + parseInt(char, 16) * 17) % 256;
    }
    return total.toString(16).padStart(2, "0");
  }

  function buildPayload(id) {
    return `${id.toLowerCase()}${computeChecksum(id)}`;
  }

  function getLayout(size) {
    const x = size - MARKER.panelSize - MARKER.margin;
    const y = size - MARKER.panelSize - MARKER.margin;
    return {
      x,
      y,
      width: MARKER.panelSize,
      height: MARKER.panelSize,
      gridX: x + MARKER.paddingX,
      gridY: y + MARKER.paddingTop
    };
  }

  function payloadToBits(payload) {
    return payload
      .split("")
      .map((char) => parseInt(char, 16).toString(2).padStart(4, "0"))
      .join("")
      .split("")
      .map((bit) => Number(bit));
  }

  function bitsToHex(bits) {
    let output = "";
    for (let index = 0; index < bits.length; index += 4) {
      const nibble = bits.slice(index, index + 4).join("");
      output += parseInt(nibble, 2).toString(16);
    }
    return output;
  }

  function average(values) {
    if (!values.length) return 0;
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  }

  function sampleBlock(ctx, x, y, size) {
    const imageData = ctx.getImageData(Math.round(x), Math.round(y), Math.max(1, Math.round(size)), Math.max(1, Math.round(size))).data;
    let brightness = 0;
    let cyanBias = 0;
    for (let index = 0; index < imageData.length; index += 4) {
      const r = imageData[index];
      const g = imageData[index + 1];
      const b = imageData[index + 2];
      brightness += (r + g + b) / 3;
      cyanBias += (g + b) - r;
    }
    const pixels = imageData.length / 4 || 1;
    return {
      brightness: brightness / pixels,
      cyanBias: cyanBias / pixels
    };
  }

  function drawBracket(ctx, x, y, width, height, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x, y + height * 0.42);
    ctx.lineTo(x, y);
    ctx.lineTo(x + width * 0.58, y);
    ctx.moveTo(x + width * 0.42, y + height);
    ctx.lineTo(x + width, y + height);
    ctx.lineTo(x + width, y + height * 0.42);
    ctx.stroke();
    ctx.restore();
  }

  function drawSignature(ctx, size, id) {
    if (!id || !/^[a-f0-9]{8}$/i.test(id)) {
      return;
    }

    const layout = getLayout(size);
    const payload = buildPayload(id);
    const bits = payloadToBits(payload);

    ctx.save();
    ctx.fillStyle = "rgba(4, 10, 22, 0.9)";
    ctx.fillRect(layout.x, layout.y, layout.width, layout.height);
    ctx.strokeStyle = "rgba(116, 248, 255, 0.32)";
    ctx.lineWidth = 2.2;
    ctx.strokeRect(layout.x, layout.y, layout.width, layout.height);

    ctx.font = "700 17px Orbitron, sans-serif";
    ctx.textAlign = "left";
    ctx.fillStyle = "#74f8ff";
    ctx.fillText("ECHO-SIGN", layout.x + 22, layout.y + 28);
    ctx.font = "600 11px Rajdhani, sans-serif";
    ctx.fillStyle = "rgba(242, 251, 255, 0.7)";
    ctx.fillText("scan signature", layout.x + 22, layout.y + 45);

    bits.forEach((bit, index) => {
      const row = Math.floor(index / MARKER.cols);
      const col = index % MARKER.cols;
      const cellX = layout.gridX + col * (MARKER.cell + MARKER.gap);
      const cellY = layout.gridY + row * (MARKER.cell + MARKER.gap);
      ctx.fillStyle = bit ? "#8affff" : "rgba(10, 20, 42, 0.96)";
      ctx.fillRect(cellX, cellY, MARKER.cell, MARKER.cell);
      ctx.strokeStyle = bit ? "rgba(255,255,255,0.5)" : "rgba(116, 248, 255, 0.14)";
      ctx.lineWidth = 1;
      ctx.strokeRect(cellX, cellY, MARKER.cell, MARKER.cell);
    });

    drawBracket(ctx, layout.x + 14, layout.y + 14, 40, 40, "rgba(255, 95, 208, 0.82)");
    drawBracket(ctx, layout.x + layout.width - 56, layout.y + 14, 40, 40, "rgba(116, 248, 255, 0.88)");
    drawBracket(ctx, layout.x + 14, layout.y + layout.height - 56, 40, 40, "rgba(255, 138, 61, 0.82)");

    ctx.strokeStyle = "rgba(255, 95, 208, 0.28)";
    ctx.beginPath();
    ctx.moveTo(layout.x + 22, layout.y + layout.height - 28);
    ctx.lineTo(layout.x + layout.width - 22, layout.y + layout.height - 28);
    ctx.stroke();

    ctx.fillStyle = "rgba(116, 248, 255, 0.24)";
    ctx.fillRect(layout.x + layout.width - 58, layout.y + layout.height - 42, 24, 6);
    ctx.fillRect(layout.x + layout.width - 30, layout.y + layout.height - 42, 12, 6);

    ctx.restore();
  }

  function decodeSamples(samples) {
    const brightnessValues = samples.map((sample) => sample.brightness).sort((a, b) => a - b);
    const cyanValues = samples.map((sample) => sample.cyanBias).sort((a, b) => a - b);
    const bandSize = 10;
    const lowBrightness = average(brightnessValues.slice(0, bandSize));
    const highBrightness = average(brightnessValues.slice(-bandSize));
    const lowCyan = average(cyanValues.slice(0, bandSize));
    const highCyan = average(cyanValues.slice(-bandSize));
    const brightnessRange = Math.max(1, highBrightness - lowBrightness);
    const cyanRange = Math.max(1, highCyan - lowCyan);

    const bits = samples.map((sample) => {
      const brightnessScore = (sample.brightness - lowBrightness) / brightnessRange;
      const cyanScore = (sample.cyanBias - lowCyan) / cyanRange;
      return (brightnessScore * 0.62) + (cyanScore * 0.38) > 0.56 ? 1 : 0;
    });

    const payload = bitsToHex(bits);
    const id = payload.slice(0, 8);
    const checksum = payload.slice(8, 10);
    const confidence = Math.max(0, Math.min(1, ((brightnessRange / 150) * 0.6) + ((cyanRange / 220) * 0.4)));

    if (!/^[a-f0-9]{8}$/i.test(id)) {
      return null;
    }
    if (computeChecksum(id) !== checksum) {
      return null;
    }

    return {
      id,
      confidence,
      payload
    };
  }

  function decodeFromCanvas(canvas, options = {}) {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const layout = getLayout(canvas.width);
    const samples = [];

    for (let row = 0; row < MARKER.rows; row += 1) {
      for (let col = 0; col < MARKER.cols; col += 1) {
        const cellX = layout.gridX + col * (MARKER.cell + MARKER.gap);
        const cellY = layout.gridY + row * (MARKER.cell + MARKER.gap);
        samples.push(sampleBlock(ctx, cellX + 4, cellY + 4, MARKER.cell - 8));
      }
    }

    const decoded = decodeSamples(samples);
    if (options.details) {
      return decoded;
    }
    return decoded ? decoded.id : null;
  }

  window.SignalMarker = {
    generateProjectId,
    drawSignature,
    decodeFromCanvas
  };
})();
