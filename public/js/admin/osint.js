"use strict";
/** Centralized connection management for the single installed OSINT addon. */
(() => {
  window.renderAdminOsint = async panel => {
    const host = document.createElement("section");
    host.dataset.adminOsint = "";
    panel.replaceChildren(host);
    const t = key => App.t(["osint", key].join("."));
    const names = [
      ["sherlock", "Sherlock"],
      ["spiderfoot", "SpiderFoot"],
      ["theharvester", "theHarvester"],
      ["amass", "OWASP Amass"],
      ["epieos", "Epieos"]
    ];
    const node = (tag, label = "", className = "") => {
      const el = document.createElement(tag);
      el.className = className;
      el.textContent = label;
      return el;
    };
    const title = node("h2", t("adminTitle"), "fs-3 fw-bold mb-2");
    const intro = node("p", t("adminIntro"), "text-muted mb-5");
    const nav = node("div", "", "nav nav-pills flex-wrap gap-2 mb-5");
    nav.setAttribute("role", "tablist");
    const card = node("section", "", "card border bg-body");
    const content = node("div", "", "card-body p-4 p-lg-6");
    card.append(content);
    host.append(title, intro);
    const shared = node("div", "", "card border mb-5");
    const sharedBody = node("div", "", "card-body p-4");
    sharedBody.append(node("h3", t("adminSharedTitle"), "fs-5 mb-2"));
    sharedBody.append(node("p", t("adminSharedHelp"), "text-muted mb-3"));
    const sharedInput = node("input", "", "form-control form-control-sm mw-500px mb-3");
    sharedInput.type = "password";
    sharedInput.autocomplete = "new-password";
    sharedInput.placeholder = t("adminSharedKey");
    sharedInput.setAttribute("aria-label", t("adminSharedKey"));
    sharedBody.append(sharedInput);
    const sharedApply = node("button", t("adminApplyAll"), "btn btn-sm btn-primary");
    sharedApply.type = "button";
    sharedApply.addEventListener("click", async () => {
      const key = sharedInput.value.trim();
      if (!key || busy) return;
      if (!(await App.confirm(t("adminApplyConfirm")))) return;
      busy = true;
      sharedApply.disabled = true;
      let count = 0;
      try {
        for (const [id] of names.filter(([name]) => name !== "epieos")) {
          await request(id, "/settings", {
            method: "PUT",
            body: { endpoint: "http://osint-" + id + ":8765/", token: key, header: "Authorization", bearer: true }
          });
          count++;
        }
        sharedInput.value = "";
        App.toast(t("adminApplied", { count, total: 4 }));
      } catch (error) {
        App.toast(t("adminApplied", { count, total: 4 }) + " " + error.message, true);
      } finally {
        busy = false;
        sharedApply.disabled = false;
        await load();
      }
    });
    sharedBody.append(sharedApply);
    shared.append(sharedBody);
    host.append(shared, nav, card);
    let selected = "sherlock";
    let sequence = 0;
    let busy = false;
    const request = async (tool, path, options) =>
      (await App.request("/api/addons/osint/tools/" + tool + path, options || {})).data;
    const field = (form, label, value, name, type = "text") => {
      const wrap = node("label", "", "d-block mb-4");
      wrap.append(node("span", label, "form-label"));
      const input = node("input", "", "form-control form-control-sm");
      input.name = name;
      input.type = type;
      input.value = value || "";
      wrap.append(input);
      form.append(wrap);
      return input;
    };
    const action = (label, className, fn) => {
      const btn = node("button", label, className);
      btn.type = "button";
      btn.addEventListener("click", async () => {
        if (busy) return;
        busy = true;
        btn.disabled = true;
        try {
          await fn();
        } catch (error) {
          App.toast(error.message, true);
        } finally {
          busy = false;
          btn.disabled = false;
        }
      });
      return btn;
    };
    const renderTabs = () => {
      nav.replaceChildren();
      names.forEach(([id, label]) => {
        const button = action(
          label,
          "btn btn-sm " + (selected === id ? "btn-primary" : "btn-light-primary"),
          async () => {
            selected = id;
            renderTabs();
            await load();
          }
        );
        button.setAttribute("role", "tab");
        button.setAttribute("aria-selected", String(selected === id));
        nav.append(button);
      });
    };
    const load = async () => {
      const seq = ++sequence;
      const tool = selected;
      content.replaceChildren(node("span", t("adminLoading"), "text-muted"));
      try {
        const [settings, overview] = await Promise.all([request(tool, "/settings"), request(tool, "/")]);
        if (!host.isConnected || seq !== sequence) return;
        const heading = node("div", "", "d-flex align-items-center flex-wrap gap-3 mb-5");
        heading.append(
          node("h3", names.find(([id]) => id === tool)[1], "fs-5 mb-0"),
          node("span", t(overview.provider), "badge badge-light-primary")
        );
        if (overview.version) heading.append(node("span", overview.version, "text-muted fs-8"));
        const form = node("form", "", "mw-700px");
        const worker = tool !== "epieos";
        const endpoint = field(form, t(worker ? "workerEndpoint" : "apiEndpoint"), settings.endpoint, "endpoint");
        endpoint.readOnly = worker;
        endpoint.required = true;
        const token = field(form, t(settings.hasToken ? "tokenKeep" : "token"), "", "token", "password");
        token.autocomplete = "new-password";
        const headerLabel = node("label", "", "d-block mb-4");
        headerLabel.append(node("span", t("adminHeader"), "form-label"));
        const header = node("select", "", "form-select form-select-sm");
        ["Authorization", "X-API-Key"].forEach(value => {
          const option = node("option", value);
          option.value = value;
          header.append(option);
        });
        header.value = settings.header;
        headerLabel.append(header);
        form.append(headerLabel);
        const switchLabel = node("label", "", "form-check form-switch mb-4");
        const bearer = node("input", "", "form-check-input");
        bearer.type = "checkbox";
        bearer.checked = settings.bearer;
        switchLabel.append(bearer, node("span", t("bearer"), "form-check-label"));
        form.append(switchLabel);
        const extras = {};
        if (!worker) {
          extras.emailField = field(form, t("emailField"), settings.emailField, "emailField");
          extras.phoneField = field(form, t("phoneField"), settings.phoneField, "phoneField");
        }
        const foot = node("div", "", "d-flex flex-wrap gap-2");
        const save = node("button", t("save"), "btn btn-sm btn-primary");
        save.type = "submit";
        foot.append(save);
        foot.append(
          action(t("clearToken"), "btn btn-sm btn-light-danger", async () => {
            if (!(await App.confirm(t("clearTokenConfirm")))) return;
            await request(tool, "/settings", {
              method: "PUT",
              body: {
                endpoint: endpoint.value,
                header: header.value,
                bearer: bearer.checked,
                emailField: extras.emailField?.value,
                phoneField: extras.phoneField?.value,
                clearToken: true
              }
            });
            App.toast(t("saved"));
            await load();
          })
        );
        foot.append(action(t("refresh"), "btn btn-sm btn-light-primary", load));
        form.append(foot);
        form.addEventListener("submit", async event => {
          event.preventDefault();
          if (busy) return;
          busy = true;
          save.disabled = true;
          try {
            await request(tool, "/settings", {
              method: "PUT",
              body: {
                endpoint: endpoint.value,
                token: token.value,
                header: header.value,
                bearer: bearer.checked,
                ...(worker ? {} : { emailField: extras.emailField.value, phoneField: extras.phoneField.value })
              }
            });
            token.value = "";
            App.toast(t("saved"));
            await load();
          } catch (error) {
            App.toast(error.message, true);
          } finally {
            busy = false;
            save.disabled = false;
          }
        });
        content.replaceChildren(heading, form);
        content.append(node("p", t(worker ? "adminWorkerHelp" : "epieosHelp"), "text-muted fs-7 mt-5"));
      } catch (error) {
        if (!host.isConnected || seq !== sequence) return;
        content.replaceChildren(
          node("p", t("adminMissing"), "text-muted"),
          node("p", error.message, "text-danger fs-8")
        );
        content.append(action(t("refresh"), "btn btn-sm btn-light-primary", load));
      }
    };
    renderTabs();
    await load();
  };
})();
