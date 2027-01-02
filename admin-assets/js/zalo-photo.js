"use strict";
(() => {
  const mb = 1024 * 1024;
  const mime = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };
  const fail = key => {
    throw new Error(key);
  };
  const read = blob =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reader.onabort = () => reject(new Error("fileRead"));
      reader.readAsDataURL(blob);
    });
  function detect(bytes) {
    const match = (offset, values) => values.every((v, i) => bytes[offset + i] === v);
    if (match(0, [255, 216, 255])) return "jpg";
    if (match(0, [137, 80, 78, 71, 13, 10, 26, 10])) return "png";
    if (match(0, [82, 73, 70, 70]) && match(8, [87, 69, 66, 80])) return "webp";
  }
  async function prepare(file) {
    if (!file.size) fail("fileEmpty");
    const header = new Uint8Array(await file.slice(0, 32).arrayBuffer());
    const format = detect(header);
    if (!format) {
      if (/\.(jpe?g|png|webp|heic|heif|avif)$/i.test(file.name)) fail("photoFormat");
      return null;
    }
    if (file.size > 10 * mb) fail("photoLarge");
    if (format === "webp" && header[15] === 88 && header[20] & 2) fail("photoAnimated");
    const raw = file.slice(0, file.size, mime[format]);
    const image = new Image(),
      url = URL.createObjectURL(raw);
    try {
      image.src = url;
      await image.decode().catch(() => fail("photoDecode"));
      const w = image.naturalWidth,
        h = image.naturalHeight;
      if (!w || !h) fail("photoDecode");
      const trailer = new Uint8Array(await raw.slice(-2).arrayBuffer());
      const strip = format === "jpg" && (trailer[0] !== 255 || trailer[1] !== 217);
      const scale = Math.min(1, 2560 / Math.max(w, h));
      let blob = raw;
      // Render just the decoded still for motion photos and large camera images.
      // Smaller files keep their original pixels until the server validates and re-encodes them.
      if (strip || scale < 1) {
        const canvas = document.createElement("canvas");
        try {
          canvas.width = Math.max(1, Math.round(w * scale));
          canvas.height = Math.max(1, Math.round(h * scale));
          const ctx = canvas.getContext("2d");
          if (!ctx) fail("photoDecode");
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
          blob = await new Promise(resolve => canvas.toBlob(resolve, format === "jpg" ? mime.jpg : mime.webp, 0.92));
          if (!blob || !blob.size) fail("photoDecode");
          if (blob.size > 10 * mb) fail("photoLarge");
        } finally {
          canvas.width = canvas.height = 1;
        }
      }
      const data = await read(blob);
      const actual = Object.keys(mime).find(key => mime[key] === blob.type);
      if (!actual) fail("photoFormat");
      return {
        media: { format: actual, base64: data.split(",")[1] },
        src: data,
        bytes: blob.size,
        converted:
          blob !== raw ||
          !file.name
            .toLowerCase()
            .replace(/\.jpeg$/, ".jpg")
            .endsWith("." + actual)
      };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  window.ZaloPhoto = { prepare };
})();
