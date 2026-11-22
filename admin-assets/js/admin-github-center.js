"use strict";

window.renderGithubCenter = (host, { vi, has, loadScript }) => {
  const text = key => App.t(["github_center", key].join("."));
  const node = (tag, label = "", cls = "") => {
    const el = document.createElement(tag);
    el.textContent = label;
    el.className = cls;
    return el;
  };
  const browse = "/api/admin/system/updates/github";
  const sections = ["branches", "commits", "issues", "pulls", "runs", "releases"];
  const card = node("div", "", "card mb-6");
  const content = node("div", "", "card-body");
  const controls = node("div", "", "d-flex flex-wrap gap-3 align-items-center mb-4");
  const identity = node("p", "", "fw-semibold text-break");
  const data = node("ul", "", "list-group list-group-flush");
  const status = node("p", "", "text-muted mt-3");
  status.setAttribute("role", "status");
  const picker = node("select", "", "form-select form-select-sm w-auto");
  picker.setAttribute("aria-label", text("title"));
  for (const kind of sections) {
    const option = node("option", text(kind));
    option.value = kind;
    picker.append(option);
  }
  const more = node("button", text("more"), "btn btn-sm btn-light mt-3");
  more.type = "button";
  more.hidden = true;
  const create = node("button", text("create_issue"), "btn btn-sm btn-light-primary");
  create.type = "button";
  create.hidden = true;
  controls.append(picker, create);
  if (has("layout.code")) {
    const editor = node("a", text("editor"), "btn btn-sm btn-light");
    editor.href = "/admin?tab=core&coreTab=codeEditor";
    controls.append(editor);
  }
  content.append(controls, identity, data, status, more);
  card.append(content);
  const update = node("details", "", "mb-5");
  const updateHost = node("div", "", "mt-5");
  update.append(node("summary", text("production"), "fw-semibold py-3"), updateHost);
  host.append(card, update);
  let controller,
    page = 1,
    disposed = false,
    stopUpdates,
    opening = false;
  const visible = () => !disposed && host.isConnected;
  async function render(reset) {
    if (reset) {
      controller?.abort();
      data.replaceChildren();
      page = 1;
    }
    const request = new AbortController();
    controller = request;
    const kind = picker.value;
    create.hidden = kind !== "issues" || !has("updates.write");
    more.disabled = true;
    more.hidden = true;
    status.textContent = "";
    try {
      const result = (await App.request(browse + "?" + new URLSearchParams({ kind, page }), { signal: request.signal }))
        .data;
      if (!visible() || request.signal.aborted) return;
      identity.textContent = result.repository + " · " + result.branch + " · #" + result.repositoryId;
      for (const row of result.rows) {
        const item = node("li", "", "list-group-item px-0 d-flex flex-wrap gap-2 justify-content-between");
        const title = row.number ? "#" + row.number + " " + row.title : row.title;
        if (row.url.startsWith("https://github.com/" + result.repository + "/")) {
          const link = node("a", title, "text-break");
          link.href = row.url;
          link.target = "_blank";
          link.rel = "noopener";
          item.append(link);
        } else item.append(node("span", title, "text-break"));
        if (row.status) item.append(node("code", row.status, "text-muted"));
        data.append(item);
      }
      if (!data.children.length) status.textContent = text("empty");
      more.hidden = !result.next;
      page++;
    } catch (error) {
      if (visible() && !request.signal.aborted) {
        status.textContent = error.message;
        more.hidden = false;
      }
    } finally {
      if (controller === request) more.disabled = false;
    }
  }
  picker.onchange = () => void render(true);
  more.onclick = () => void render(false);
  create.onclick = async () => {
    if (create.disabled || !visible()) return;
    create.disabled = true;
    try {
      const title = await App.prompt(text("issue_title"), "");
      if (typeof title !== "string" || !title.trim() || !visible() || !(await App.ensureRecentAuth())) return;
      await App.request(browse + "/issues", { method: "POST", body: { title: title.trim() } });
      if (visible()) await render(true);
    } catch (error) {
      if (visible()) App.toast(error.message, true);
    } finally {
      create.disabled = false;
    }
  };
  update.addEventListener("toggle", async () => {
    if (!update.open || stopUpdates || opening || !visible()) return;
    opening = true;
    try {
      await loadScript("/api/admin/assets/js/admin-updates.js");
      if (visible())
        stopUpdates = window.renderSystemUpdates(updateHost, vi, {
          canWrite: has("updates.write"),
          canManageSecrets: has("secrets.write")
        });
    } catch (error) {
      if (visible()) App.toast(error.message, true);
    } finally {
      opening = false;
    }
  });
  void render(true);
  return () => {
    disposed = true;
    controller?.abort();
    stopUpdates?.();
  };
};
