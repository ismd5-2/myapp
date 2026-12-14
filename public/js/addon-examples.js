"use strict";
/** Admin Utility Library for trusted bundled utilities and grouped tool suites. */
(() => {
  async function init() {
    const root = document.querySelector("[data-addon-examples]");
    if (!root || root.dataset.ready === "1") return;
    root.dataset.ready = "1";

    const vi = root.dataset.lang === "vi";

    const list = root.querySelector("[data-example-list]");
    const search = root.querySelector("[data-example-search]");

    const node = (tag, text = "", classes = "") => {
      const element = document.createElement(tag);
      element.className = classes;
      element.textContent = text;
      return element;
    };
    const request = async (path, options = {}) => (await App.request("/api/admin/addons" + path, options)).data;

    function status(item) {
      if (item.kind === "group") {
        if (item.action === "install")
          return App.t("frontend.addon_examples.tools_installed", {
            installedCount: item.installedCount,
            total: item.total
          });
        if (item.action === "update") return App.t("frontend.addon_examples.some_tools_have_updates");
        if (item.action === "newer") return App.t("frontend.addon_examples.newer_component_version_installed");
        return App.t("frontend.addon_examples.all_tools_installed", { total: item.total });
      }
      if (item.action === "install") return App.t("frontend.addon_examples.not_installed");
      if (item.action === "update")
        return App.t("frontend.addon_examples.installed_available", {
          installedVersion: item.installedVersion,
          version: item.version
        });
      if (item.action === "newer")
        return App.t("frontend.addon_examples.a_newer_version_is_installed", {
          installedVersion: item.installedVersion
        });
      return App.t("frontend.addon_examples.installed", { installedVersion: item.installedVersion });
    }

    function primaryLabel(item) {
      if (item.action === "install") return App.t("frontend.addon_examples.install");
      if (item.action === "update") return App.t("frontend.addon_examples.update");
      if (item.action === "newer") return App.t("frontend.addon_examples.newer_version_installed");
      return App.t("frontend.addon_examples.installed_2");
    }

    function fullyInstalled(item) {
      return item.kind === "group"
        ? item.total > 0 && item.installedCount === item.total
        : Boolean(item.installedVersion);
    }

    async function install(item, button) {
      button.disabled = true;
      const old = button.textContent;
      button.textContent =
        item.action === "update"
          ? App.t("frontend.addon_examples.updating")
          : App.t("frontend.addon_examples.installing");
      try {
        const diff = item.capabilityDiff || {};
        let capabilityApproval;
        if (item.action === "update" && diff.requiresApproval) {
          const changes = [
            ...(diff.addedPermissions || []).map(
              value => "• " + App.t("frontend.addon_examples.new_permission") + value
            ),
            ...(diff.addedRoutes || []).map(value => "• " + App.t("frontend.addon_examples.new_route") + value),
            ...(diff.accessExpanded ? ["• " + App.t("frontend.addon_examples.access_audience_expanded")] : []),
            ...(diff.nativeAdded ? ["• " + App.t("frontend.addon_examples.adds_native_node_code")] : []),
            ...(diff.homepageAdded ? ["• " + App.t("frontend.addon_examples.can_replace_homepage")] : []),
            ...(diff.dataVersionChanged
              ? [
                  "• " +
                    App.t("frontend.addon_examples.data_schema_change") +
                    ` v${diff.fromDataVersion} → v${diff.toDataVersion}`
                ]
              : [])
          ];
          const approved = await App.confirm(
            App.t("frontend.addon_examples.this_update_requests_new_capabilities_approve_update", {
              value: changes.join("\n")
            })
          );
          if (!approved) {
            button.disabled = false;
            button.textContent = old;
            return;
          }
          capabilityApproval = diff.fingerprint;
        }
        if (!(await App.ensureRecentAuth()) || !button.isConnected) {
          button.disabled = false;
          button.textContent = old;
          return;
        }
        await request("/examples/" + encodeURIComponent(item.id) + "/install", {
          method: "POST",
          body: { capabilityApproval }
        });
        App.toast(
          item.kind === "group"
            ? App.t("frontend.addon_examples.installed_utility_group", { name: item.name })
            : item.action === "update"
              ? App.t("frontend.addon_examples.updated", { name: item.name })
              : App.t("frontend.addon_examples.installed_3", { name: item.name })
        );
        await refresh();
      } catch (error) {
        App.toast(error.message || App.t("frontend.addon_examples.unable_to_install_utility"), true);
        button.disabled = false;
        button.textContent = old;
      }
    }

    async function setEnabled(item, toggle, label) {
      const desired = toggle.checked;
      toggle.disabled = true;
      try {
        if (!(await App.ensureRecentAuth()) || !toggle.isConnected) {
          toggle.checked = !desired;
          return;
        }
        const path =
          item.kind === "group"
            ? "/examples/" + encodeURIComponent(item.id) + "/enabled"
            : "/" + encodeURIComponent(item.id) + "/enabled";
        await request(path, { method: "POST", body: { enabled: desired } });
        item.enabled = desired;
        label.textContent = desired ? App.t("frontend.addon_examples.enabled") : App.t("common.disabled");
        App.toast(
          desired ? App.t("frontend.addon_examples.utility_enabled") : App.t("frontend.addon_examples.utility_disabled")
        );
      } catch (error) {
        toggle.checked = !desired;
        label.textContent = toggle.checked ? App.t("frontend.addon_examples.enabled") : App.t("common.disabled");
        App.toast(error.message, true);
      } finally {
        toggle.disabled = false;
      }
    }

    function card(item) {
      const article = node("article", "", "card border border-gray-200 shadow-sm");
      article.dataset.search = [
        item.name,
        item.description,
        item.id,
        ...(item.members || []).flatMap(member => [member.name, member.description, member.id])
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      const body = node("div", "", "card-body p-5 p-lg-6");
      const layout = node("div", "", "d-flex flex-column flex-lg-row align-items-lg-center gap-5");

      const info = node("div", "", "flex-grow-1 min-w-0");
      const head = node("div", "", "d-flex flex-wrap align-items-center gap-2 mb-2");
      head.append(
        node("h2", item.name, "fs-4 fw-bold mb-0"),
        node(
          "span",
          item.kind === "group"
            ? App.t("frontend.addon_examples.tools", { total: item.total })
            : item.action === "install"
              ? App.t("frontend.addon_examples.library")
              : App.t("frontend.addon_examples.installed_4"),
          "badge " +
            (item.kind === "group"
              ? "badge-light-primary"
              : item.action === "install"
                ? "badge-light-info"
                : "badge-light-success")
        )
      );
      if (item.kind === "addon")
        head.append(node("span", App.t("frontend.addon_examples.official"), "badge badge-light-success"));
      info.append(head, node("p", item.description || "", "text-gray-700 mb-2"));
      if (item.kind === "group" && item.members?.length) {
        const names = item.members.map(member => member.name).join(" · ");
        info.append(node("div", names, "text-muted fs-8 text-truncate mb-2"));
      }
      info.append(node("div", status(item), "text-muted fs-7"));
      if (item.action === "update" && item.capabilityDiff?.requiresApproval)
        info.append(
          node(
            "div",
            App.t("frontend.addon_examples.update_has_new_capabilities_requiring_approval"),
            "text-warning fw-semibold fs-7 mt-2"
          )
        );

      const controls = node("div", "", "d-flex flex-column flex-sm-row align-items-sm-center gap-3 flex-shrink-0");
      const switchWrap = node("label", "", "form-check form-switch form-check-custom form-check-solid m-0");
      const toggle = document.createElement("input");
      toggle.type = "checkbox";
      toggle.className = "form-check-input";
      toggle.checked = item.enabled === true;
      toggle.disabled = !fullyInstalled(item);
      toggle.setAttribute("aria-label", App.t("frontend.addon_examples.toggle_utility", { name: item.name }));
      const switchLabel = node(
        "span",
        toggle.checked
          ? App.t("frontend.addon_examples.enabled")
          : fullyInstalled(item)
            ? App.t("common.disabled")
            : App.t("frontend.addon_examples.install_first"),
        "form-check-label fw-semibold text-nowrap"
      );
      switchWrap.append(toggle, switchLabel);
      if (!toggle.disabled) toggle.addEventListener("change", () => setEnabled(item, toggle, switchLabel));

      const actions = node("div", "", "d-flex align-items-center gap-2");
      const button = node(
        "button",
        primaryLabel(item),
        "btn btn-sm " + (["install", "update"].includes(item.action) ? "btn-primary" : "btn-light")
      );
      button.type = "button";
      button.disabled = !["install", "update"].includes(item.action);
      if (!button.disabled) button.addEventListener("click", () => install(item, button));

      const menuItems = [
        ...(item.kind === "addon"
          ? [
              {
                label: App.t("frontend.addon_examples.download_zip"),
                href: "/api/admin/addons/examples/" + encodeURIComponent(item.id) + ".zip",
                download: item.filename || true
              }
            ]
          : []),
        ...(fullyInstalled(item)
          ? [
              {
                label: App.t("frontend.addon_examples.open_utility_manager"),
                href: "/admin?tab=addons"
              }
            ]
          : [])
      ];
      if (menuItems.length)
        actions.append(button, App.actionMenu(menuItems, { label: App.t("login_security.actions") }));
      else actions.append(button);

      controls.append(switchWrap, actions);
      layout.append(info, controls);
      body.append(layout);
      article.append(body);
      return article;
    }

    function filter() {
      const query = String(search?.value || "")
        .trim()
        .toLowerCase();
      let visible = 0;
      for (const card of list.querySelectorAll("article[data-search]")) {
        const show = !query || card.dataset.search.includes(query);
        card.classList.toggle("d-none", !show);
        if (show) visible++;
      }
      let empty = list.querySelector("[data-search-empty]");
      if (!visible && query) {
        if (!empty) {
          empty = node("div", App.t("frontend.addon_examples.no_matching_utilities_found"), "alert alert-light mb-0");
          empty.dataset.searchEmpty = "1";
          list.append(empty);
        }
      } else empty?.remove();
    }

    async function refresh() {
      App.skeleton.show(list, { compact: true, label: App.t("frontend.addon_examples.loading_utility_library") });
      try {
        const items = await request("/examples");
        if (!root.isConnected) return;
        list.replaceChildren(...items.map(card));
        if (!items.length)
          list.append(
            node("div", App.t("frontend.addon_examples.the_library_has_no_utilities"), "alert alert-light mb-0")
          );
        filter();
      } finally {
        App.skeleton.hide(list);
      }
    }

    search?.addEventListener("input", filter);
    await refresh();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
