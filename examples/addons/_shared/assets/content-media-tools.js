/** Client-only content and media utilities for Markdown, text, images and favicons. */
(() => {
  const FAVICON_SIZES = [16, 32, 180, 192, 512];

  function init(root, tool) {
    if (!root || root.dataset.contentMediaReady) return;
    root.dataset.contentMediaReady = "1";
    const mount = root.querySelector("[data-addon-mount]");
    if (!mount) return;

    const vi = root.dataset.lang === "vi";
    const t = (vn, en) => (vi ? vn : en);
    const node = (tag, value = "", classes = "") => {
      const item = document.createElement(tag);
      item.className = classes;
      item.textContent = value;
      return item;
    };
    const toast = (message, error = false) => App.toast(message, error);

    const card = node("section", "", "card border");
    const header = node("div", "", "card-header");
    const title = node("div", "", "card-title flex-column align-items-start gap-1");
    const body = node("div", "", "card-body");
    card.append(header, body);
    mount.replaceChildren(card);

    const downloadBlob = (blob, name) => {
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    };
    const downloadText = (value, name, type = "text/plain;charset=utf-8") =>
      downloadBlob(new Blob([value], { type }), name);
    const copyText = async value => {
      await navigator.clipboard.writeText(value || "");
      toast(t("Đã sao chép.", "Copied."));
    };
    const bytesLabel = bytes => {
      const value = Number(bytes || 0);
      if (value < 1024) return value + " B";
      if (value < 1024 * 1024) return (value / 1024).toFixed(1) + " KiB";
      return (value / 1024 / 1024).toFixed(2) + " MiB";
    };

    function appendInline(parent, value) {
      const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\))/g;
      let index = 0;
      for (const match of value.matchAll(pattern)) {
        if (match.index > index) parent.append(document.createTextNode(value.slice(index, match.index)));
        const token = match[0];
        if (token.startsWith("`")) parent.append(node("code", token.slice(1, -1)));
        else if (token.startsWith("**")) parent.append(node("strong", token.slice(2, -2)));
        else if (token.startsWith("*")) parent.append(node("em", token.slice(1, -1)));
        else {
          const parts = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(token);
          if (parts) {
            const link = node("a", parts[1]);
            link.href = parts[2];
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            parent.append(link);
          } else parent.append(document.createTextNode(token));
        }
        index = match.index + token.length;
      }
      if (index < value.length) parent.append(document.createTextNode(value.slice(index)));
    }

    function renderMarkdown(value, target) {
      target.replaceChildren();
      const lines = String(value || "")
        .replace(/\r\n/g, "\n")
        .split("\n");
      let code = false;
      let codeLines = [];
      let list = null;
      let listType = "";

      const flushList = () => {
        list = null;
        listType = "";
      };
      const flushCode = () => {
        const pre = document.createElement("pre");
        const codeNode = node("code", codeLines.join("\n"));
        pre.className = "bg-light rounded p-4 overflow-auto";
        pre.append(codeNode);
        target.append(pre);
        codeLines = [];
      };

      for (const line of lines) {
        if (/^\s*```/.test(line)) {
          flushList();
          if (code) flushCode();
          code = !code;
          continue;
        }
        if (code) {
          codeLines.push(line);
          continue;
        }

        const heading = /^(#{1,6})\s+(.+)$/.exec(line);
        if (heading) {
          flushList();
          const h = document.createElement("h" + heading[1].length);
          appendInline(h, heading[2]);
          target.append(h);
          continue;
        }

        const unordered = /^\s*[-*+]\s+(.+)$/.exec(line);
        const ordered = /^\s*\d+[.)]\s+(.+)$/.exec(line);
        if (unordered || ordered) {
          const type = unordered ? "ul" : "ol";
          if (!list || listType !== type) {
            list = document.createElement(type);
            list.className = "mb-3";
            target.append(list);
            listType = type;
          }
          const li = document.createElement("li");
          appendInline(li, (unordered || ordered)[1]);
          list.append(li);
          continue;
        }

        flushList();
        const quote = /^>\s?(.*)$/.exec(line);
        if (quote) {
          const block = document.createElement("blockquote");
          block.className = "border-start border-3 ps-4 text-muted";
          appendInline(block, quote[1]);
          target.append(block);
          continue;
        }

        if (/^---+$/.test(line.trim())) {
          target.append(document.createElement("hr"));
          continue;
        }

        if (!line.trim()) {
          target.append(document.createElement("br"));
          continue;
        }

        const paragraph = document.createElement("p");
        paragraph.className = "mb-3";
        appendInline(paragraph, line);
        target.append(paragraph);
      }
      if (code) flushCode();
    }

    function setupMarkdown() {
      title.append(
        node("h2", "Markdown Editor", "fw-bold mb-0"),
        node(
          "span",
          t(
            "Soạn Markdown, xem trước an toàn, sao chép HTML và tải tệp .md ngay trên trình duyệt.",
            "Write Markdown, preview it safely, copy HTML and download .md entirely in-browser."
          ),
          "text-muted fs-7"
        )
      );
      const grid = node("div", "", "row g-4");
      const left = node("div", "", "col-12 col-xl-6");
      const right = node("div", "", "col-12 col-xl-6");
      const input = document.createElement("textarea");
      input.className = "form-control font-monospace";
      input.rows = 20;
      input.placeholder = "# Markdown\n\n**Xin chào**";
      const preview = node("div", "", "border rounded p-4 min-h-300px");
      left.append(node("label", t("Markdown", "Markdown"), "form-label fw-semibold"), input);
      right.append(node("label", t("Xem trước", "Preview"), "form-label fw-semibold"), preview);
      grid.append(left, right);

      const actions = node("div", "", "d-flex flex-wrap justify-content-end gap-2 mt-4");
      const render = node("button", t("Xem trước", "Preview"), "btn btn-sm btn-primary");
      render.type = "button";
      render.addEventListener("click", () => {
        renderMarkdown(input.value, preview);
        toast(t("Đã cập nhật bản xem trước.", "Preview updated."));
      });
      actions.append(
        render,
        App.actionMenu(
          [
            { label: t("Sao chép Markdown", "Copy Markdown"), action: () => copyText(input.value) },
            {
              label: t("Sao chép HTML", "Copy HTML"),
              action: () => {
                renderMarkdown(input.value, preview);
                return copyText(preview.innerHTML);
              }
            },
            {
              label: t("Tải file .md", "Download .md"),
              action: () => downloadText(input.value, "document.md", "text/markdown;charset=utf-8")
            }
          ],
          { label: t("Thao tác", "Actions") }
        )
      );
      body.append(grid, actions);
      renderMarkdown(input.value, preview);
    }

    function setupText() {
      title.append(
        node("h2", "Text Tools", "fw-bold mb-0"),
        node(
          "span",
          t(
            "Đếm ký tự/từ/dòng, đổi kiểu chữ, xóa dòng trùng, sort, trim và tìm/thay thế.",
            "Count characters/words/lines, change case, deduplicate, sort, trim and find/replace."
          ),
          "text-muted fs-7"
        )
      );
      const input = document.createElement("textarea");
      input.className = "form-control font-monospace";
      input.rows = 13;
      input.placeholder = t("Nhập văn bản...", "Enter text...");
      const stats = node("div", "", "row g-3 mt-2");
      const findRow = node("div", "", "row g-3 mt-2");
      const findGroup = node("div", "", "col-12 col-md-6");
      const replaceGroup = node("div", "", "col-12 col-md-6");
      const find = document.createElement("input");
      const replacement = document.createElement("input");
      find.className = replacement.className = "form-control form-control-sm";
      find.placeholder = t("Tìm", "Find");
      replacement.placeholder = t("Thay bằng", "Replace with");
      findGroup.append(node("label", t("Tìm", "Find"), "form-label fw-semibold"), find);
      replaceGroup.append(node("label", t("Thay bằng", "Replace with"), "form-label fw-semibold"), replacement);
      findRow.append(findGroup, replaceGroup);

      const output = document.createElement("textarea");
      output.className = "form-control font-monospace mt-4";
      output.rows = 13;
      output.readOnly = true;
      const actions = node("div", "", "d-flex flex-wrap justify-content-end gap-2 mt-4");

      const analyze = () => {
        const value = input.value;
        const words = value.trim() ? value.trim().split(/\s+/).length : 0;
        const lines = value ? value.split(/\r?\n/).length : 0;
        const entries = [
          [t("Ký tự", "Characters"), value.length],
          [t("Ký tự không khoảng trắng", "Characters without spaces"), value.replace(/\s/g, "").length],
          [t("Từ", "Words"), words],
          [t("Dòng", "Lines"), lines],
          [t("Dung lượng UTF-8", "UTF-8 bytes"), bytesLabel(new TextEncoder().encode(value).length)]
        ];
        stats.replaceChildren();
        for (const [label, valueText] of entries) {
          const col = node("div", "", "col-6 col-lg");
          const box = node("div", "", "border rounded p-3 h-100");
          box.append(node("div", label, "text-muted fs-8"), node("div", String(valueText), "fw-bold fs-5"));
          col.append(box);
          stats.append(col);
        }
        output.value = value;
        toast(t("Đã phân tích văn bản.", "Text analyzed."));
      };

      const transform = mode => {
        let value = input.value;
        if (mode === "upper") value = value.toUpperCase();
        else if (mode === "lower") value = value.toLowerCase();
        else if (mode === "title")
          value = value.toLowerCase().replace(/(^|\s)(\S)/g, (_, prefix, char) => prefix + char.toUpperCase());
        else if (mode === "dedupe") value = [...new Set(value.split(/\r?\n/))].join("\n");
        else if (mode === "sort")
          value = value
            .split(/\r?\n/)
            .sort((a, b) => a.localeCompare(b))
            .join("\n");
        else if (mode === "sort-desc")
          value = value
            .split(/\r?\n/)
            .sort((a, b) => b.localeCompare(a))
            .join("\n");
        else if (mode === "trim")
          value = value
            .split(/\r?\n/)
            .map(line => line.trim())
            .join("\n")
            .trim();
        else if (mode === "collapse") value = value.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n");
        else if (mode === "replace") {
          if (!find.value) throw new Error(t("Hãy nhập nội dung cần tìm.", "Enter text to find."));
          value = value.split(find.value).join(replacement.value);
        }
        output.value = value;
        toast(t("Đã xử lý văn bản.", "Text processed."));
      };

      const analyzeButton = node("button", t("Phân tích", "Analyze"), "btn btn-sm btn-primary");
      analyzeButton.type = "button";
      analyzeButton.addEventListener("click", analyze);
      actions.append(
        analyzeButton,
        App.actionMenu(
          [
            { label: t("CHỮ HOA", "UPPERCASE"), action: () => transform("upper") },
            { label: t("chữ thường", "lowercase"), action: () => transform("lower") },
            { label: t("Viết Hoa Đầu Từ", "Title Case"), action: () => transform("title") },
            { divider: true },
            { label: t("Xóa dòng trùng", "Remove duplicate lines"), action: () => transform("dedupe") },
            { label: t("Sort A → Z", "Sort A → Z"), action: () => transform("sort") },
            { label: t("Sort Z → A", "Sort Z → A"), action: () => transform("sort-desc") },
            { label: t("Trim khoảng trắng", "Trim whitespace"), action: () => transform("trim") },
            { label: t("Thu gọn khoảng trắng", "Collapse whitespace"), action: () => transform("collapse") },
            {
              label: t("Tìm & thay thế", "Find & replace"),
              action: () => {
                try {
                  transform("replace");
                } catch (error) {
                  toast(error.message, true);
                }
              }
            },
            { divider: true },
            { label: t("Sao chép kết quả", "Copy result"), action: () => copyText(output.value || input.value) },
            { label: t("Tải TXT", "Download TXT"), action: () => downloadText(output.value || input.value, "text.txt") }
          ],
          { label: t("Xử lý", "Transform") }
        )
      );
      body.append(input, stats, findRow, output, actions);
      analyze();
    }

    function loadImage(file) {
      return new Promise((resolve, reject) => {
        if (
          !file ||
          !/^image\/(png|jpeg|webp)$/.test(file.type) ||
          file.size > (App.addonLimit?.(root, "clientImageBytes", 20971520) ?? 20971520)
        )
          return reject(
            new Error(
              t(
                "Chỉ hỗ trợ PNG/JPEG/WebP trong giới hạn ảnh hiện tại.",
                "Use PNG/JPEG/WebP within the current image limit."
              )
            )
          );
        const url = URL.createObjectURL(file);
        const image = new Image();
        image.onload = () => {
          URL.revokeObjectURL(url);
          resolve(image);
        };
        image.onerror = () => {
          URL.revokeObjectURL(url);
          reject(new Error(t("Không thể đọc ảnh.", "Unable to read image.")));
        };
        image.src = url;
      });
    }

    function canvasBlob(canvas, type, quality) {
      return new Promise((resolve, reject) =>
        canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error("encode_failed"))), type, quality)
      );
    }

    function setupImage() {
      title.append(
        node("h2", "Image Tools", "fw-bold mb-0"),
        node(
          "span",
          t(
            "Resize, crop, rotate, đổi PNG/JPEG/WebP và nén ảnh hoàn toàn trên trình duyệt.",
            "Resize, crop, rotate, convert PNG/JPEG/WebP and compress images entirely in-browser."
          ),
          "text-muted fs-7"
        )
      );

      const file = document.createElement("input");
      file.type = "file";
      file.accept = "image/png,image/jpeg,image/webp";
      file.className = "form-control form-control-sm";
      const meta = node("div", "", "text-muted fs-7 mt-3");

      const controls = node("div", "", "row g-3 mt-1");
      const field = (label, input, classes = "col-6 col-lg-3") => {
        const group = node("div", "", classes);
        group.append(node("label", label, "form-label fw-semibold"), input);
        controls.append(group);
      };
      const numberInput = placeholder => {
        const input = document.createElement("input");
        input.type = "number";
        input.min = "0";
        input.step = "1";
        input.placeholder = placeholder;
        input.className = "form-control form-control-sm";
        return input;
      };
      const width = numberInput(t("Rộng", "Width"));
      const height = numberInput(t("Cao", "Height"));
      const cropX = numberInput("X");
      const cropY = numberInput("Y");
      const cropW = numberInput(t("Crop rộng", "Crop width"));
      const cropH = numberInput(t("Crop cao", "Crop height"));
      const rotation = document.createElement("select");
      rotation.className = "form-select form-select-sm";
      for (const value of ["0", "90", "180", "270"]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = value + "°";
        rotation.append(option);
      }
      const format = document.createElement("select");
      format.className = "form-select form-select-sm";
      for (const [value, label] of [
        ["image/webp", "WebP"],
        ["image/jpeg", "JPEG"],
        ["image/png", "PNG"]
      ]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        format.append(option);
      }
      const quality = document.createElement("input");
      quality.type = "range";
      quality.min = "10";
      quality.max = "100";
      quality.value = "85";
      quality.className = "form-range";

      field(t("Rộng đầu ra", "Output width"), width);
      field(t("Cao đầu ra", "Output height"), height);
      field(t("Xoay", "Rotate"), rotation);
      field(t("Định dạng", "Format"), format);
      field("Crop X", cropX);
      field("Crop Y", cropY);
      field(t("Crop rộng", "Crop width"), cropW);
      field(t("Crop cao", "Crop height"), cropH);
      field(t("Chất lượng JPEG/WebP", "JPEG/WebP quality"), quality, "col-12");

      const preview = node("div", "", "border rounded p-3 mt-4 text-center d-none");
      const previewImage = document.createElement("img");
      previewImage.className = "img-fluid rounded";
      previewImage.style.maxHeight = "420px";
      preview.append(previewImage);
      const actions = node("div", "", "d-flex flex-wrap justify-content-end gap-2 mt-4");

      let source = null;
      let sourceFile = null;
      let resultBlob = null;
      let resultName = "image.webp";
      let previewUrl = "";

      file.addEventListener("change", async () => {
        const selected = file.files?.[0];
        if (!selected) return;
        try {
          source = await loadImage(selected);
          sourceFile = selected;
          width.value = String(source.naturalWidth);
          height.value = String(source.naturalHeight);
          cropX.value = "0";
          cropY.value = "0";
          cropW.value = String(source.naturalWidth);
          cropH.value = String(source.naturalHeight);
          meta.textContent =
            selected.name +
            " · " +
            selected.type +
            " · " +
            bytesLabel(selected.size) +
            " · " +
            source.naturalWidth +
            "×" +
            source.naturalHeight;
          toast(t("Đã đọc ảnh.", "Image loaded."));
        } catch (error) {
          toast(error.message, true);
          file.value = "";
        }
      });

      const process = async () => {
        if (!source || !sourceFile) return toast(t("Hãy chọn ảnh trước.", "Choose an image first."), true);
        try {
          const sx = Math.max(0, Number(cropX.value || 0));
          const sy = Math.max(0, Number(cropY.value || 0));
          const sw = Math.min(source.naturalWidth - sx, Number(cropW.value || source.naturalWidth));
          const sh = Math.min(source.naturalHeight - sy, Number(cropH.value || source.naturalHeight));
          if (!(sw > 0 && sh > 0)) throw new Error(t("Vùng crop không hợp lệ.", "Invalid crop area."));

          let outW = Number(width.value || 0);
          let outH = Number(height.value || 0);
          if (!outW && !outH) {
            outW = sw;
            outH = sh;
          } else if (!outW) outW = Math.max(1, Math.round((sw / sh) * outH));
          else if (!outH) outH = Math.max(1, Math.round((sh / sw) * outW));
          outW = Math.max(1, Math.min(8192, Math.round(outW)));
          outH = Math.max(1, Math.min(8192, Math.round(outH)));

          const degrees = Number(rotation.value);
          const rotated = degrees === 90 || degrees === 270;
          const canvas = document.createElement("canvas");
          canvas.width = rotated ? outH : outW;
          canvas.height = rotated ? outW : outH;
          const ctx = canvas.getContext("2d");
          ctx.save();
          ctx.translate(canvas.width / 2, canvas.height / 2);
          ctx.rotate((degrees * Math.PI) / 180);
          ctx.drawImage(source, sx, sy, sw, sh, -outW / 2, -outH / 2, outW, outH);
          ctx.restore();

          resultBlob = await canvasBlob(canvas, format.value, Number(quality.value) / 100);
          const ext = format.value === "image/jpeg" ? "jpg" : format.value.split("/")[1];
          resultName = sourceFile.name.replace(/\.[^.]+$/, "") + "." + ext;
          if (previewUrl) URL.revokeObjectURL(previewUrl);
          previewUrl = URL.createObjectURL(resultBlob);
          previewImage.src = previewUrl;
          preview.classList.remove("d-none");
          meta.textContent += " → " + canvas.width + "×" + canvas.height + " · " + bytesLabel(resultBlob.size);
          toast(t("Đã xử lý ảnh.", "Image processed."));
        } catch (error) {
          toast(error.message || t("Không thể xử lý ảnh.", "Unable to process image."), true);
        }
      };

      const processButton = node("button", t("Xử lý ảnh", "Process image"), "btn btn-sm btn-primary");
      processButton.type = "button";
      processButton.addEventListener("click", process);
      actions.append(
        processButton,
        App.actionMenu(
          [
            {
              label: t("Tải ảnh kết quả", "Download result"),
              action: () =>
                resultBlob
                  ? downloadBlob(resultBlob, resultName)
                  : toast(t("Hãy xử lý ảnh trước.", "Process the image first."), true)
            },
            {
              label: t("Đặt lại crop", "Reset crop"),
              action: () => {
                if (!source) return;
                cropX.value = cropY.value = "0";
                cropW.value = String(source.naturalWidth);
                cropH.value = String(source.naturalHeight);
              }
            }
          ],
          { label: t("Thao tác", "Actions") }
        )
      );
      body.append(file, meta, controls, preview, actions);
    }

    function uint32(value) {
      return value >>> 0;
    }

    function crc32(bytes) {
      let crc = 0xffffffff;
      for (const byte of bytes) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
      }
      return uint32(crc ^ 0xffffffff);
    }

    function concatBytes(parts) {
      const length = parts.reduce((sum, part) => sum + part.length, 0);
      const output = new Uint8Array(length);
      let offset = 0;
      for (const part of parts) {
        output.set(part, offset);
        offset += part.length;
      }
      return output;
    }

    function zipStore(files) {
      const encoder = new TextEncoder();
      const locals = [];
      const centrals = [];
      let offset = 0;
      const now = new Date();
      const dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() / 2) & 31);
      const dosDate =
        (((now.getFullYear() - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);

      for (const file of files) {
        const name = encoder.encode(file.name);
        const data = file.data instanceof Uint8Array ? file.data : new Uint8Array(file.data);
        const crc = crc32(data);

        const local = new Uint8Array(30 + name.length);
        const lv = new DataView(local.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true);
        lv.setUint16(6, 0x0800, true);
        lv.setUint16(8, 0, true);
        lv.setUint16(10, dosTime, true);
        lv.setUint16(12, dosDate, true);
        lv.setUint32(14, crc, true);
        lv.setUint32(18, data.length, true);
        lv.setUint32(22, data.length, true);
        lv.setUint16(26, name.length, true);
        lv.setUint16(28, 0, true);
        local.set(name, 30);
        locals.push(local, data);

        const central = new Uint8Array(46 + name.length);
        const cv = new DataView(central.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint16(8, 0x0800, true);
        cv.setUint16(10, 0, true);
        cv.setUint16(12, dosTime, true);
        cv.setUint16(14, dosDate, true);
        cv.setUint32(16, crc, true);
        cv.setUint32(20, data.length, true);
        cv.setUint32(24, data.length, true);
        cv.setUint16(28, name.length, true);
        cv.setUint16(30, 0, true);
        cv.setUint16(32, 0, true);
        cv.setUint16(34, 0, true);
        cv.setUint16(36, 0, true);
        cv.setUint32(38, 0, true);
        cv.setUint32(42, offset, true);
        central.set(name, 46);
        centrals.push(central);

        offset += local.length + data.length;
      }

      const centralBytes = concatBytes(centrals);
      const end = new Uint8Array(22);
      const ev = new DataView(end.buffer);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(4, 0, true);
      ev.setUint16(6, 0, true);
      ev.setUint16(8, files.length, true);
      ev.setUint16(10, files.length, true);
      ev.setUint32(12, centralBytes.length, true);
      ev.setUint32(16, offset, true);
      ev.setUint16(20, 0, true);
      return concatBytes([...locals, centralBytes, end]);
    }

    function createIco(entries) {
      const header = new Uint8Array(6 + entries.length * 16);
      const view = new DataView(header.buffer);
      view.setUint16(0, 0, true);
      view.setUint16(2, 1, true);
      view.setUint16(4, entries.length, true);
      let offset = header.length;
      entries.forEach((entry, index) => {
        const base = 6 + index * 16;
        view.setUint8(base, entry.size >= 256 ? 0 : entry.size);
        view.setUint8(base + 1, entry.size >= 256 ? 0 : entry.size);
        view.setUint8(base + 2, 0);
        view.setUint8(base + 3, 0);
        view.setUint16(base + 4, 1, true);
        view.setUint16(base + 6, 32, true);
        view.setUint32(base + 8, entry.bytes.length, true);
        view.setUint32(base + 12, offset, true);
        offset += entry.bytes.length;
      });
      return concatBytes([header, ...entries.map(entry => entry.bytes)]);
    }

    async function pngAtSize(image, size) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, size, size);
      ctx.drawImage(image, 0, 0, size, size);
      return new Uint8Array(await (await canvasBlob(canvas, "image/png", 1)).arrayBuffer());
    }

    function setupFavicon() {
      title.append(
        node("h2", "Favicon Generator", "fw-bold mb-0"),
        node(
          "span",
          t(
            "Tạo favicon.ico, PNG 16/32/180/192/512, web manifest và gói ZIP ngay trên trình duyệt.",
            "Generate favicon.ico, PNG 16/32/180/192/512, web manifest and a ZIP package in-browser."
          ),
          "text-muted fs-7"
        )
      );
      const file = document.createElement("input");
      file.type = "file";
      file.accept = "image/png,image/jpeg,image/webp";
      file.className = "form-control form-control-sm";
      const help = node(
        "div",
        t("Nên dùng ảnh vuông, nền trong suốt nếu cần.", "Use a square image, preferably with transparency."),
        "form-text"
      );
      const preview = node("div", "", "row g-3 mt-3");
      const actions = node("div", "", "d-flex flex-wrap justify-content-end gap-2 mt-4");
      let generated = [];

      const generate = async () => {
        const selected = file.files?.[0];
        if (!selected) return toast(t("Hãy chọn ảnh trước.", "Choose an image first."), true);
        try {
          const image = await loadImage(selected);
          generated = [];
          preview.replaceChildren();
          for (const size of FAVICON_SIZES) {
            const bytes = await pngAtSize(image, size);
            generated.push({ size, bytes });
            const col = node("div", "", "col-4 col-md-2");
            const box = node("div", "", "border rounded p-3 text-center h-100");
            const img = document.createElement("img");
            const blob = new Blob([bytes], { type: "image/png" });
            const url = URL.createObjectURL(blob);
            img.src = url;
            img.width = Math.min(size, 96);
            img.height = Math.min(size, 96);
            img.className = "img-fluid";
            img.addEventListener("load", () => URL.revokeObjectURL(url), { once: true });
            box.append(img, node("div", size + "×" + size, "text-muted fs-8 mt-2"));
            col.append(box);
            preview.append(col);
          }
          toast(t("Đã tạo bộ favicon.", "Favicon set generated."));
        } catch (error) {
          toast(error.message, true);
        }
      };

      const packageFiles = async () => {
        if (!generated.length) throw new Error(t("Hãy tạo favicon trước.", "Generate the favicon set first."));
        const bySize = size => generated.find(item => item.size === size).bytes;
        const ico = createIco([
          { size: 16, bytes: bySize(16) },
          { size: 32, bytes: bySize(32) }
        ]);
        const manifest = JSON.stringify(
          {
            name: "",
            short_name: "",
            icons: [
              { src: "/android-chrome-192x192.png", sizes: "192x192", type: "image/png" },
              { src: "/android-chrome-512x512.png", sizes: "512x512", type: "image/png" }
            ],
            theme_color: "#ffffff",
            background_color: "#ffffff",
            display: "standalone"
          },
          null,
          2
        );
        const links = [
          '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">',
          '<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">',
          '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">',
          '<link rel="manifest" href="/site.webmanifest">'
        ].join("\n");
        return {
          ico,
          files: [
            { name: "favicon.ico", data: ico },
            { name: "favicon-16x16.png", data: bySize(16) },
            { name: "favicon-32x32.png", data: bySize(32) },
            { name: "apple-touch-icon.png", data: bySize(180) },
            { name: "android-chrome-192x192.png", data: bySize(192) },
            { name: "android-chrome-512x512.png", data: bySize(512) },
            { name: "site.webmanifest", data: new TextEncoder().encode(manifest) },
            { name: "favicon-links.html", data: new TextEncoder().encode(links) }
          ]
        };
      };

      const generateButton = node("button", t("Tạo favicon", "Generate favicon"), "btn btn-sm btn-primary");
      generateButton.type = "button";
      generateButton.addEventListener("click", generate);
      const menu = App.actionMenu(
        [
          {
            label: t("Tải gói ZIP", "Download ZIP"),
            action: async () => {
              try {
                const pack = await packageFiles();
                downloadBlob(new Blob([zipStore(pack.files)], { type: "application/zip" }), "favicons.zip");
              } catch (error) {
                toast(error.message, true);
              }
            }
          },
          {
            label: t("Tải favicon.ico", "Download favicon.ico"),
            action: async () => {
              try {
                const pack = await packageFiles();
                downloadBlob(new Blob([pack.ico], { type: "image/x-icon" }), "favicon.ico");
              } catch (error) {
                toast(error.message, true);
              }
            }
          },
          { divider: true },
          ...FAVICON_SIZES.map(size => ({
            label: t("Tải PNG ", "Download PNG ") + size + "×" + size,
            action: () => {
              const item = generated.find(entry => entry.size === size);
              if (!item) return toast(t("Hãy tạo favicon trước.", "Generate the favicon set first."), true);
              downloadBlob(new Blob([item.bytes], { type: "image/png" }), "favicon-" + size + "x" + size + ".png");
            }
          }))
        ],
        { label: t("Tải xuống", "Download") }
      );
      actions.append(generateButton, menu);
      body.append(file, help, preview, actions);
    }

    if (tool === "markdown-editor") setupMarkdown();
    else if (tool === "text-tools") setupText();
    else if (tool === "image-tools") setupImage();
    else if (tool === "favicon-generator") setupFavicon();
  }

  window.ContentMediaTools = { init };
})();
