"use strict";
(() => {
  const root = document.querySelector("[data-personal-profile]");
  if (!root) return;
  App.mountAddon(root, ctx => {
    const { t } = ctx;
    const find = selector => root.querySelector(selector);
    const form = find("[data-profile-editor]");
    const loadState = find("[data-profile-load]");
    const state = find("[data-profile-state]");
    const sample = find("[data-profile-live]");
    const upload = find("[data-profile-upload]");
    const basic = find("[data-profile-basic]");
    const slug = find("[data-field=slug]");
    const accent = find("[data-field=accent]");
    const request = async (path, options) => (await ctx.request("/api/addons/personal-profile" + path, options)).data;
    const node = (tag, text = "", cls = "") => {
      const element = document.createElement(tag);
      element.textContent = text;
      element.className = cls;
      return element;
    };
    const icon = cls => {
      const element = node("i", "", cls);
      element.setAttribute("aria-hidden", "true");
      return element;
    };
    let data, avatar, frame;
    let dirty = false,
      pending = false;
    const run = action => async () => {
      if (pending || !ctx.isActive()) return;
      pending = true;
      try {
        await action();
      } catch (error) {
        if (ctx.isActive()) App.toast(error.message, true);
      } finally {
        pending = false;
      }
    };
    function button(label, action, cls = "btn btn-sm btn-light-primary") {
      const el = node("button", label, cls);
      el.type = "button";
      el.addEventListener("click", run(action));
      return el;
    }
    const files = new Map();
    const abort = new AbortController();
    function releaseTrack(row) {
      const file = files.get(row);
      if (file) URL.revokeObjectURL(file.src);
      files.delete(row);
      row.querySelector("audio")?.pause();
    }
    function releaseTracks() {
      for (const row of root.querySelectorAll("[data-profile-group=audio] [data-profile-row]")) releaseTrack(row);
    }
    const groups = {
      links: {
        icon: "ki-link",
        limit: 30,
        fields: [
          ["label", "linkName", 100],
          ["url", "url", 1000]
        ]
      },
      information: {
        icon: "ki-information-2",
        limit: 30,
        fields: [
          ["label", "label", 100],
          ["value", "value", 500, "textarea"]
        ]
      },
      skills: {
        icon: "ki-chart-simple",
        limit: 30,
        fields: [
          ["label", "skill", 100],
          ["level", "level", 3, "number"]
        ]
      },
      sections: {
        icon: "ki-briefcase",
        limit: 20,
        fields: [
          ["heading", "heading", 150],
          ["body", "body", 5000, "textarea"]
        ]
      },
      audio: { icon: "ki-music", limit: 5, fields: [["title", "trackTitle", 150]] },
      videos: {
        icon: "ki-youtube",
        limit: 6,
        fields: [
          ["title", "videoTitle", 150],
          ["url", "videoUrl", 1000, "url"]
        ]
      }
    };
    const values = parent =>
      Object.fromEntries(
        [...parent.querySelectorAll("[data-field]")].map(e => [
          e.dataset.field,
          e.type === "checkbox" ? e.checked : e.type === "number" && e.value ? Number(e.value) : e.value
        ])
      );
    function read() {
      const content = { ...values(basic), avatar, accent: accent.value, cover: form.elements.cover.value };
      for (const key of Object.keys(groups)) {
        const section = find('[data-profile-group="' + key + '"]');
        const entries = [...section.querySelectorAll("[data-profile-row]")].map(values);
        if (key === "audio") {
          const settings = values(section.querySelector("[data-audio-settings]"));
          content.audio = {
            tracks: entries,
            autoplay: settings.playMusic,
            loop: settings.loopMusic,
            player: settings.player
          };
        } else content[key] = entries;
      }
      return content;
    }

    const sampleAvatar = node("img", "", "profile-editor-avatar");
    sampleAvatar.alt = "";

    // Unsaved content stays in this document. Never navigate to a draft URL or load a player here.
    function preview() {
      const content = read();
      root.style.setProperty("--profile-accent", content.accent);
      find("[data-profile-color]").textContent = content.accent.toUpperCase();
      for (const swatch of root.querySelectorAll("[data-color]"))
        swatch.setAttribute("aria-pressed", String(swatch.dataset.color === content.accent));
      find("[data-profile-url]").textContent = "/share/personal-profile/" + content.slug;
      const cover = node("div", "", "profile-cover");
      cover.dataset.cover = content.cover;
      const intro = node("div", "", "profile-sample-intro");
      intro.append(sampleAvatar);
      if (content.status) intro.append(node("span", content.status, "badge badge-light-success profile-status"));
      intro.append(node("h3", content.name || t("name"), "fs-2 fw-bolder mt-3 mb-1"));
      if (content.title) intro.append(node("div", content.title, "fw-semibold fs-6 text-gray-700"));
      if (content.location) {
        const place = node("div", content.location, "text-gray-600 mt-2");
        place.prepend(icon("ki-outline ki-geolocation me-1"));
        intro.append(place);
      }
      if (content.bio) intro.append(node("p", content.bio, "profile-paragraph text-gray-700 mt-4 mb-0"));
      const links = node("div", "", "d-flex gap-2 justify-content-center flex-wrap");
      for (const link of content.links)
        if (link.visible && link.label) links.append(node("span", link.label, "profile-link mt-4"));
      intro.append(links);
      const nodes = [cover, intro];
      for (const track of content.audio.tracks) {
        if (!track.visible || content.audio.player === "hidden") continue;
        const block = node("div", "", "profile-sample-block");
        block.append(icon("fas fa-music me-2 text-primary"), node("strong", track.title));
        nodes.push(block);
        if (content.audio.player === "mini") break;
      }
      for (const key of ["information", "skills", "sections", "videos"]) {
        for (const item of content[key]) {
          const label = item.label || item.heading || item.title;
          if (!item.visible || !label) continue;
          const block = node("div", "", "profile-sample-block");
          if (key === "videos") block.append(icon("fab fa-youtube me-2 text-danger"));
          block.append(node("strong", label));
          if (key === "skills") {
            const level = Math.max(0, Math.min(100, Number(item.level)));
            const bar = node("div", "", "progress h-6px mt-2");
            const fill = node("div", "", "progress-bar profile-skill");
            fill.style.width = level + "%";
            bar.append(fill);
            block.append(node("span", " · " + level + "%", "text-gray-600"), bar);
          } else if (item.body || item.value) {
            block.append(node("p", item.body || item.value, "profile-paragraph text-gray-700 mt-2 mb-0"));
          }
          nodes.push(block);
        }
      }
      sample.replaceChildren(...nodes);
    }
    function changed() {
      if (!dirty) {
        dirty = true;
        drawState();
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(preview);
    }
    function check(parent, key, value) {
      const label = node("label", "", "form-check form-switch m-0");
      const input = node("input", "", "form-check-input");
      input.type = "checkbox";
      input.dataset.field = key;
      input.checked = value;
      label.append(input, node("span", t(key), "form-check-label"));
      parent.append(label);
    }
    function addRow(key, list, item, after) {
      const group = groups[key];
      const row = node("div", "", "profile-item");
      row.dataset.profileRow = "";
      const head = node("div", "", "d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3");
      check(head, "visible", item.visible !== false);
      const move = direction => {
        const sibling = direction < 0 ? row.previousElementSibling : row.nextElementSibling;
        if (!sibling) return;
        if (direction < 0) sibling.before(row);
        else sibling.after(row);
        changed();
        row.querySelector("button").focus();
      };
      const menu = App.actionMenu(
        [
          { label: t("up"), action: () => move(-1) },
          { label: t("down"), action: () => move(1) },
          ...(key === "audio"
            ? []
            : [{ label: t("duplicate"), action: run(() => insert(key, list, values(row), row)) }]),
          { divider: true },
          {
            label: t("deleteItem"),
            danger: true,
            action: run(async () => {
              if (!(await App.confirm(t("confirmItem"))) || !ctx.isActive()) return;
              if (key === "audio") releaseTrack(row);
              row.remove();
              count(list);
              changed();
              list.nextElementSibling.focus();
            })
          }
        ],
        { label: t("actions"), fixed: true }
      );
      head.append(menu);
      row.append(head);
      const fields = node("div", "", key === "skills" ? "profile-fields" : "d-grid gap-3");
      for (const [name, caption, max, type = "text"] of group.fields) {
        const label = node("label");
        const input = node(type === "textarea" ? "textarea" : "input", "", "form-control");
        input.dataset.field = name;
        if (type === "textarea") input.rows = 3;
        else input.type = type;
        input.value = item[name] ?? "";
        input.required = true;
        if (type === "number") {
          input.min = "0";
          input.max = "100";
        } else {
          input.maxLength = max;
          input.dataset.uiMaxlength = "";
        }
        label.append(node("span", t(caption), "form-label"), input);
        fields.append(label);
      }
      row.append(fields);
      if (key === "videos") {
        const options = node("div", "", "d-flex flex-wrap gap-4 mt-4");
        const label = node("label", "", "w-100");
        const mode = node("select", "", "form-select");
        mode.dataset.field = "mode";
        mode.dataset.uiSelect = "plain";
        for (const key of ["manual", "muted", "sound"]) mode.add(new Option(t(key), key));
        mode.value = item.mode || (item.autoplay ? "muted" : "manual");
        mode.addEventListener("change", changed);
        label.append(node("span", t("playback"), "form-label"), mode);
        options.append(label, node("span", t("soundHint"), "form-text mt-0"));

        check(options, "loop", item.loop);
        row.append(options);
      } else if (key === "audio") {
        const id = node("input");
        id.type = "hidden";
        id.dataset.field = "id";
        id.value = item.id || "";
        const player = node("audio", "", "w-100 mt-3");
        player.controls = true;
        player.preload = "none";
        player.setAttribute("aria-label", t("previewTrack"));
        if (item.file) {
          const src = URL.createObjectURL(item.file);
          files.set(row, { src, file: item.file });
          player.src = src;
        } else player.src = "/api/addons/personal-profile/audio/" + id.value;
        player.addEventListener("play", () => {
          for (const other of list.querySelectorAll("audio")) if (other !== player) other.pause();
        });
        row.append(id, player);
      }
      if (after) after.after(row);
      else list.append(row);
      return row;
    }
    function count(list) {
      const section = list.closest("details");
      const limit = groups[section.dataset.profileGroup].limit;
      section.querySelector(".badge").textContent = list.childElementCount + " / " + limit;
      list.nextElementSibling.disabled = list.childElementCount >= limit;
    }
    function insert(key, list, item, after) {
      const limit = groups[key].limit;
      if (list.childElementCount >= limit) throw Error(t("limit", { count: limit }));
      const row = addRow(key, list, item, after);
      count(list);
      changed();
      row.querySelector("input:not([type=checkbox])").focus();
    }
    function audioPicker(section, list, add) {
      const audio = data.draft.audio || { autoplay: true, loop: true, tracks: [] };
      const settings = node("div", "", "d-flex flex-wrap gap-4 mb-4");
      settings.dataset.audioSettings = "";
      const label = node("label", "", "w-100");
      const player = node("select", "", "form-select");
      player.dataset.field = "player";
      player.dataset.uiSelect = "plain";
      player.add(new Option(t("playerFull"), "full"));
      player.add(new Option(t("playerMini"), "mini"));
      player.add(new Option(t("playerHidden"), "hidden"));
      player.value = audio.player || "full";
      player.addEventListener("change", changed);
      label.append(node("span", t("musicPlayer"), "form-label"), player);
      settings.append(label);
      check(settings, "playMusic", audio.autoplay);
      check(settings, "loopMusic", audio.loop);
      settings.append(node("span", t("autoplayHint"), "form-text mt-0"));
      const input = node("input");
      input.type = "file";
      input.multiple = true;
      input.hidden = true;
      input.accept = ".mp3,.m4a,.ogg,.opus,.wav";
      input.dataset.profileAudio = "";
      input.addEventListener(
        "change",
        run(() => {
          const selected = [...input.files];
          input.value = "";
          const limit = groups.audio.limit;
          if (list.childElementCount + selected.length > limit) throw Error(t("limit", { count: limit }));
          for (const file of selected) {
            if (!file.size || file.size > 8 * 1024 * 1024) throw Error(t("audioSize"));
            if (!/\.(mp3|m4a|ogg|opus|wav)$/i.test(file.name)) throw Error(t("badAudio"));
          }
          for (const file of selected)
            addRow("audio", list, { file, title: file.name.replace(/\.[^.]+$/, "").slice(0, 150) });
          if (selected.length) {
            count(list);
            changed();
          }
        })
      );
      add.addEventListener("click", () => input.click());
      const progress = node("div", "", "form-text");
      progress.dataset.audioProgress = "";
      progress.setAttribute("role", "status");
      section.append(node("p", t("musicHint"), "text-gray-600 fs-7"), settings, input, list, add, progress);
      for (const item of audio.tracks) addRow("audio", list, item);
    }
    async function uploadTracks() {
      const progress = find("[data-audio-progress]");
      try {
        for (const [row, { file }] of files) {
          const id = row.querySelector("[data-field=id]");
          if (id.value) continue;
          progress.textContent = t("uploadingTrack", { name: file.name });
          const response = await fetch("/api/addons/personal-profile/audio/" + data.version, {
            method: "POST",
            credentials: "same-origin",
            signal: abort.signal,
            headers: {
              Accept: "application/json",
              "Content-Type": "application/octet-stream",
              "X-CSRF-Token": App.csrfToken()
            },
            body: file
          });
          const result = await response.json().catch(() => null);
          if (!response.ok || !result?.data?.id)
            throw Error(result?.message || t(response.status === 413 ? "audioSize" : "badAudio"));
          id.value = result.data.id;
        }
      } finally {
        progress.textContent = "";
      }
    }
    function drawGroups() {
      releaseTracks();
      const panel = find("#pp-content");
      const opened = new Set([...panel.querySelectorAll("details[open]")].map(el => el.dataset.profileGroup));
      panel.replaceChildren();
      for (const [key, group] of Object.entries(groups)) {
        const section = node("details", "", "profile-group");
        section.dataset.profileGroup = key;
        section.addEventListener("toggle", () => {
          if (section.open) window.autosize?.update(section.querySelectorAll("textarea"));
        });
        section.open = opened.has(key);
        const head = node("summary", "", "fw-bold fs-6");
        head.append(
          icon("ki-outline " + group.icon + " fs-2 text-primary"),
          node("span", t(key)),
          node("span", "", "badge badge-light ms-auto"),
          icon("ki-outline ki-down fs-4")
        );
        const list = node("div");
        const add =
          key === "audio"
            ? node("button", t("addMusic"), "btn btn-sm btn-light-primary")
            : button(t("add"), () => insert(key, list, { level: 80, autoplay: true }));
        add.type = "button";
        add.prepend(icon("ki-outline ki-plus fs-3"));
        section.append(head);
        if (key === "videos") section.append(node("p", t("videoHint"), "text-gray-600 fs-7"));
        if (key === "audio") audioPicker(section, list, add);
        else {
          section.append(list, add);
          for (const item of data.draft[key]) addRow(key, list, item);
        }
        count(list);
        panel.append(section);
      }
    }
    function showField(input) {
      const pane = input.closest(".tab-pane");
      if (!pane.classList.contains("active"))
        bootstrap.Tab.getOrCreateInstance(find("#pp-tab-" + pane.id.slice(3))).show();
      const group = input.closest("details");
      if (group) group.open = true;
      input.focus();
      input.scrollIntoView({ block: "center" });
      input.reportValidity();
    }
    function validate() {
      for (const field of form.querySelectorAll("[data-field][required]")) {
        field.setCustomValidity(!field.value.trim() ? t("required") : "");
        if (field === slug && field.validity.patternMismatch) field.setCustomValidity(t("slugHint"));
        if (field.dataset.field === "url" && field.value.trim()) {
          const video = field.type === "url";
          const format = video
            ? /^https:\/\/(?:youtu\.be|(?:(?:www|m)\.)?youtube\.com|www\.youtube-nocookie\.com)\//i
            : /^(?:https:\/\/|mailto:|tel:|sms:)\S+$/i;
          if (!format.test(field.value.trim())) field.setCustomValidity(t(video ? "badVideo" : "badLink"));
        }
        if (!field.validity.valid) {
          showField(field);
          throw Error(t("invalid"));
        }
      }
    }
    async function save() {
      validate();
      form.inert = true;
      form.setAttribute("aria-busy", "true");
      try {
        await uploadTracks();
        const content = read();
        data = await request("/draft", { method: "PUT", body: { version: data.version, content } });
        draw();
      } finally {
        form.inert = false;
        form.removeAttribute("aria-busy");
      }
    }
    async function publish() {
      if (dirty || !data.hasDraft) await save();
      const changedPath = data.publicUrl && data.publicUrl !== "/share/personal-profile/" + data.draft.slug;
      if (!(await App.confirm(t(changedPath ? "confirmChange" : "confirmPublish")))) return;
      data = await request("/publish", { method: "POST", body: { version: data.version, confirm: true } });
      drawState();
      App.toast(t("published"));
    }
    async function homepage() {
      if (!(await App.confirm(t(data.homepage ? "confirmOff" : "confirmOn")))) return;
      const result = await request("/homepage", { method: "PUT", body: { enabled: !data.homepage, confirm: true } });
      // Updating site settings must not advance the revision of a draft open in another tab.
      data.homepage = result.homepage;
      drawState();
      App.toast(t("updatedHome"));
    }
    async function unpublish() {
      if (!(await App.confirm(t("confirmHide")))) return;
      data = await request("/unpublish", { method: "POST", body: { version: data.version, confirm: true } });
      drawState();
      App.toast(t("hidden"));
    }
    async function remove() {
      if (!(await App.confirm(t("confirmDelete")))) return;
      data = await request("/me", { method: "DELETE", body: { version: data.version, confirm: true } });
      draw();
      App.toast(t("deleted"));
    }
    const mayDiscard = () => !dirty || App.confirm(t("discard"));
    function drawState() {
      const status = dirty
        ? "dirty"
        : !data.hasDraft
          ? "newDraft"
          : data.published && data.hasUnpublishedChanges
            ? "unpublished"
            : "saved";
      state.replaceChildren(
        node(
          "span",
          t(data.published ? "public" : "private"),
          "badge " + (data.published ? "badge-light-success" : "badge-light")
        ),
        node("span", t(status), "fw-semibold " + (dirty ? "text-warning-emphasis" : "text-gray-600"))
      );
      if (data.homepage) state.append(node("span", t("homepage"), "badge badge-light-primary"));
      find("[data-profile-preview]").hidden = !data.hasDraft;
      const published = find("[data-profile-public]");
      published.replaceChildren();
      if (data.publicUrl) {
        const link = node("a", data.publicUrl, "link-primary fw-semibold text-break");
        link.href = data.publicUrl;
        link.target = "_blank";
        link.rel = "noopener";
        link.title = t("open");
        link.append(icon("ki-outline ki-arrow-up-right ms-2"));
        const copy = button("", () => App.copyText(link.href, ctx));
        copy.setAttribute("aria-label", t("copy"));
        copy.title = t("copy");
        copy.append(icon("ki-outline ki-copy fs-4"), node("span", t("copy")));
        published.append(link, copy);
      }
      const actions = [
        { label: t("publish"), action: run(publish) },
        {
          label: t("reload"),
          action: run(async () => {
            if (await mayDiscard()) await load();
          })
        }
      ];
      if (data.canSetHomepage && (data.published || data.homepage))
        actions.push({ label: t(data.homepage ? "homeOff" : "homeOn"), action: run(homepage) });
      if (data.hasDraft || data.published) actions.push({ divider: true });
      if (data.published) actions.push({ label: t("unpublish"), danger: true, action: run(unpublish) });
      if (data.hasDraft) actions.push({ label: t("delete"), danger: true, action: run(remove) });
      find("[data-profile-menu]").replaceChildren(App.actionMenu(actions, { label: t("actions"), fixed: true }));
    }
    function photo(value) {
      avatar = value;
      find("[data-profile-avatar]").src = sampleAvatar.src = avatar || root.dataset.logo;
      find("[data-profile-remove]").hidden = !avatar;
    }
    async function choosePhoto() {
      const file = upload.files[0];
      upload.value = "";
      if (!file) return;
      if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024)
        throw Error(t("imageError"));
      const bitmap = await createImageBitmap(file).catch(() => {
        throw Error(t("imageError"));
      });
      try {
        if (!ctx.isActive()) return;
        const canvas = document.createElement("canvas");
        const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        photo(canvas.toDataURL("image/webp", 0.85));
        changed();
      } finally {
        bitmap.close();
      }
    }
    function draw() {
      dirty = false;
      for (const field of basic.querySelectorAll("[data-field]")) {
        field.value = data.draft[field.dataset.field];
        field.setCustomValidity("");
      }
      form.elements.cover.value = data.draft.cover || "none";
      accent.value = data.draft.accent;
      photo(data.draft.avatar);
      drawGroups();
      drawState();
      preview();
      window.autosize?.update(find("[data-field=bio]"));
    }
    async function load() {
      if (data) form.inert = true;
      try {
        data = await request("/me");
        loadState.hidden = true;
        form.hidden = false;
        draw();
      } catch (error) {
        if (!data) loadState.replaceChildren(button(t("retry"), load));
        throw error;
      } finally {
        form.inert = false;
      }
    }
    ctx.listen(find("[data-profile-jump]"), "click", () => {
      sample.focus({ preventScroll: true });
      sample.closest("aside").scrollIntoView({ block: "start" });
    });
    ctx.listen(find("[data-profile-choose]"), "click", () => upload.click());
    ctx.listen(upload, "change", run(choosePhoto));
    ctx.listen(find("[data-profile-remove]"), "click", () => {
      photo("");
      changed();
    });
    ctx.listen(find("[data-profile-slug]"), "click", () => {
      const suggestion = find("[data-field=name]")
        .value.toLowerCase()
        .normalize("NFD")
        .replace(/đ/g, "d")
        .replace(/\p{M}/gu, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^[^a-z]+/, "")
        .slice(0, 50)
        .replace(/-+$/, "");
      if (suggestion.length < 3) return App.toast(t("slugHint"), true);
      slug.value = suggestion;
      slug.setCustomValidity("");
      changed();
    });
    for (const swatch of root.querySelectorAll("[data-color]"))
      ctx.listen(swatch, "click", () => {
        accent.value = swatch.dataset.color;
        changed();
      });
    ctx.listen(form, "input", event => {
      if (event.target.type === "file") return;
      event.target.setCustomValidity?.("");
      changed();
    });
    ctx.listen(form, "submit", event => {
      event.preventDefault();
      run(async () => {
        await save();
        App.toast(t("saved"));
      })();
    });
    ctx.listen(window, "beforeunload", event => {
      if (dirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
    ctx.onCleanup(App.addNavigationGuard(mayDiscard));
    ctx.onCleanup(() => {
      abort.abort();
      releaseTracks();
      cancelAnimationFrame(frame);
      for (const tab of root.querySelectorAll('[role="tab"]')) bootstrap.Tab.getInstance(tab)?.dispose();
    });
    run(load)();
  });
})();
