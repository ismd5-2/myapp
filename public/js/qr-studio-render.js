/** QR Studio renderer: styled SVG preview plus PNG/SVG/PDF export without extra browser dependencies. */
(() => {
  const esc = value =>
    String(value || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");

  function finderCell(x, y, size) {
    return (x < 7 && y < 7) || (x >= size - 7 && y < 7) || (x < 7 && y >= size - 7);
  }

  function frameLayout(size, design) {
    const margin = 4;
    const qr = size + margin * 2;
    const frame = design.frame || "none";
    const label = ["label", "badge"].includes(frame);
    const pad = frame === "none" ? 0 : 2;
    return {
      margin,
      pad,
      label,
      width: qr + pad * 2,
      height: qr + pad * 2 + (label ? 6 : 0),
      qrX: pad + margin,
      qrY: pad + margin
    };
  }

  function eyeSvg(x, y, style, fg, bg) {
    if (style === "circle") {
      return (
        '<circle cx="' +
        (x + 3.5) +
        '" cy="' +
        (y + 3.5) +
        '" r="3.5" fill="' +
        fg +
        '"/>' +
        '<circle cx="' +
        (x + 3.5) +
        '" cy="' +
        (y + 3.5) +
        '" r="2.45" fill="' +
        bg +
        '"/>' +
        '<circle cx="' +
        (x + 3.5) +
        '" cy="' +
        (y + 3.5) +
        '" r="1.45" fill="' +
        fg +
        '"/>'
      );
    }
    const rx = style === "rounded" ? 1.3 : 0;
    return (
      '<rect x="' +
      x +
      '" y="' +
      y +
      '" width="7" height="7" rx="' +
      rx +
      '" fill="' +
      fg +
      '"/>' +
      '<rect x="' +
      (x + 1) +
      '" y="' +
      (y + 1) +
      '" width="5" height="5" rx="' +
      Math.max(0, rx - 0.35) +
      '" fill="' +
      bg +
      '"/>' +
      '<rect x="' +
      (x + 2) +
      '" y="' +
      (y + 2) +
      '" width="3" height="3" rx="' +
      Math.max(0, rx - 0.55) +
      '" fill="' +
      fg +
      '"/>'
    );
  }

  function svg(renderData) {
    const matrix = renderData.matrix || {};
    const size = Number(matrix.size || 0);
    const data = Array.isArray(matrix.data) ? matrix.data : [];
    const design = renderData.design || {};
    const fg = /^#[0-9a-f]{6}$/i.test(design.foreground || "") ? design.foreground : "#000000";
    const bg = /^#[0-9a-f]{6}$/i.test(design.background || "") ? design.background : "#ffffff";
    const pattern = ["square", "rounded", "dots"].includes(design.pattern) ? design.pattern : "rounded";
    const eye = ["square", "rounded", "circle"].includes(design.eye) ? design.eye : "rounded";
    const layout = frameLayout(size, design);
    const parts = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' +
        layout.width +
        " " +
        layout.height +
        '" shape-rendering="geometricPrecision">'
    ];

    if (design.frame === "rounded") {
      parts.push(
        '<rect x="0.35" y="0.35" width="' +
          (layout.width - 0.7) +
          '" height="' +
          (layout.height - 0.7) +
          '" rx="2.4" fill="' +
          bg +
          '" stroke="' +
          fg +
          '" stroke-width="0.7"/>'
      );
    } else if (design.frame && design.frame !== "none") {
      parts.push(
        '<rect x="0.35" y="0.35" width="' +
          (layout.width - 0.7) +
          '" height="' +
          (layout.height - 0.7) +
          '" rx="' +
          (design.frame === "badge" ? 2.4 : 0.4) +
          '" fill="' +
          bg +
          '" stroke="' +
          fg +
          '" stroke-width="0.7"/>'
      );
    } else {
      parts.push('<rect width="100%" height="100%" fill="' + bg + '"/>');
    }

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (!data[y * size + x] || finderCell(x, y, size)) continue;
        const px = layout.qrX + x;
        const py = layout.qrY + y;
        if (pattern === "dots")
          parts.push('<circle cx="' + (px + 0.5) + '" cy="' + (py + 0.5) + '" r="0.43" fill="' + fg + '"/>');
        else
          parts.push(
            '<rect x="' +
              px +
              '" y="' +
              py +
              '" width="1" height="1" rx="' +
              (pattern === "rounded" ? 0.28 : 0) +
              '" fill="' +
              fg +
              '"/>'
          );
      }
    }

    parts.push(
      eyeSvg(layout.qrX, layout.qrY, eye, fg, bg),
      eyeSvg(layout.qrX + size - 7, layout.qrY, eye, fg, bg),
      eyeSvg(layout.qrX, layout.qrY + size - 7, eye, fg, bg)
    );

    const logoScale = Math.min(0.28, Math.max(0.12, Number(design.logoScale || 0.2)));
    if (design.logoMode && design.logoMode !== "none") {
      const box = Math.max(5, size * logoScale);
      const x = layout.qrX + size / 2 - box / 2;
      const y = layout.qrY + size / 2 - box / 2;
      parts.push(
        '<rect x="' +
          (x - 0.6) +
          '" y="' +
          (y - 0.6) +
          '" width="' +
          (box + 1.2) +
          '" height="' +
          (box + 1.2) +
          '" rx="1.2" fill="' +
          bg +
          '"/>'
      );
      if (design.logoMode === "custom" && renderData.logoData) {
        parts.push(
          '<image href="' +
            esc(renderData.logoData) +
            '" x="' +
            x +
            '" y="' +
            y +
            '" width="' +
            box +
            '" height="' +
            box +
            '" preserveAspectRatio="xMidYMid meet"/>'
        );
      } else {
        const label = String(renderData.type || "QR")
          .replace(/[^a-z0-9]/gi, "")
          .slice(0, 2)
          .toUpperCase();
        parts.push(
          '<circle cx="' +
            (x + box / 2) +
            '" cy="' +
            (y + box / 2) +
            '" r="' +
            box / 2 +
            '" fill="' +
            fg +
            '"/>' +
            '<text x="' +
            (x + box / 2) +
            '" y="' +
            (y + box / 2 + box * 0.13) +
            '" text-anchor="middle" font-family="Arial,sans-serif" font-size="' +
            box * 0.33 +
            '" font-weight="700" fill="' +
            bg +
            '">' +
            esc(label) +
            "</text>"
        );
      }
    }

    if (layout.label) {
      const label = design.frameText || "SCAN ME";
      parts.push(
        '<text x="' +
          layout.width / 2 +
          '" y="' +
          (layout.height - 2.1) +
          '" text-anchor="middle" font-family="Arial,sans-serif" font-size="2.1" font-weight="700" fill="' +
          fg +
          '">' +
          esc(label) +
          "</text>"
      );
    }

    parts.push("</svg>");
    return parts.join("");
  }

  function filename(renderData, ext) {
    const base = String(renderData.title || "qr")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9_-]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80);
    return (base || "qr") + "." + ext;
  }

  function save(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
  }

  async function canvas(renderData, pixels = 1024) {
    const source = svg(renderData);
    const blob = new Blob([source], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    try {
      const image = await new Promise((resolve, reject) => {
        const item = new Image();
        item.onload = () => resolve(item);
        item.onerror = reject;
        item.src = url;
      });
      const ratio = image.naturalHeight / image.naturalWidth;
      const canvas = document.createElement("canvas");
      canvas.width = pixels;
      canvas.height = Math.max(1, Math.round(pixels * ratio));
      const context = canvas.getContext("2d");
      context.fillStyle = renderData.design?.background || "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function bytes(dataUrl) {
    const binary = atob(dataUrl.split(",")[1]);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }

  function concat(chunks) {
    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }

  function jpegPdf(jpeg, width, height) {
    const encode = value => new TextEncoder().encode(value);
    const chunks = [];
    const offsets = [];
    let length = 0;
    const push = chunk => {
      chunks.push(chunk);
      length += chunk.length;
    };
    const object = (id, parts) => {
      offsets[id] = length;
      push(encode(id + " 0 obj\n"));
      for (const part of parts) push(typeof part === "string" ? encode(part) : part);
      push(encode("\nendobj\n"));
    };
    const imageBytes = bytes(jpeg);
    const pageW = 595;
    const pageH = 842;
    const scale = Math.min((pageW - 72) / width, (pageH - 72) / height);
    const drawW = width * scale;
    const drawH = height * scale;
    const x = (pageW - drawW) / 2;
    const y = (pageH - drawH) / 2;
    const stream = "q\n" + drawW + " 0 0 " + drawH + " " + x + " " + y + " cm\n/Im0 Do\nQ";

    push(encode("%PDF-1.4\n"));
    object(1, ["<< /Type /Catalog /Pages 2 0 R >>"]);
    object(2, ["<< /Type /Pages /Count 1 /Kids [3 0 R] >>"]);
    object(3, [
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>"
    ]);
    object(4, [
      "<< /Type /XObject /Subtype /Image /Width " +
        width +
        " /Height " +
        height +
        " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " +
        imageBytes.length +
        " >>\nstream\n",
      imageBytes,
      "\nendstream"
    ]);
    object(5, ["<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream"]);
    const xref = length;
    push(encode("xref\n0 6\n0000000000 65535 f \n"));
    for (let id = 1; id <= 5; id++) push(encode(String(offsets[id]).padStart(10, "0") + " 00000 n \n"));
    push(encode("trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF"));
    return new Blob([concat(chunks)], { type: "application/pdf" });
  }

  async function download(renderData, format, pixels = 1024) {
    if (format === "svg") {
      save(new Blob([svg(renderData)], { type: "image/svg+xml;charset=utf-8" }), filename(renderData, "svg"));
      return;
    }
    const output = await canvas(renderData, pixels);
    if (format === "png") {
      const blob = await new Promise(resolve => output.toBlob(resolve, "image/png"));
      save(blob, filename(renderData, "png"));
      return;
    }
    const jpeg = output.toDataURL("image/jpeg", 0.94);
    save(jpegPdf(jpeg, output.width, output.height), filename(renderData, "pdf"));
  }

  function preview(renderData, host) {
    host.innerHTML = svg(renderData);
    const svgNode = host.querySelector("svg");
    if (svgNode) {
      svgNode.classList.add("w-100");
      svgNode.style.maxWidth = "420px";
      svgNode.setAttribute("role", "img");
      svgNode.setAttribute("aria-label", renderData.title || "QR");
    }
  }

  window.QrStudioRender = { svg, preview, download, canvas };
})();
