"use strict";
(() => {
  const t = (key, vars) => App.t(["affiliate", key].join("."), vars),
    node = (tag, text = "", cls = "") => {
      const e = document.createElement(tag);
      e.textContent = text;
      e.className = cls;
      return e;
    };
  const money = v =>
    new Intl.NumberFormat(document.documentElement.lang || "vi", {
      style: "currency",
      currency: "VND",
      maximumFractionDigits: 0
    }).format(v);

  function create(host, { admin = false, write = false } = {}) {
    let disposed = false,
      loading = null,
      dirty = false,
      busy = false,
      summary = null,
      data = null,
      pagerActive = false,
      commissionInfinite = null;
    const formDrafts = [];
    const reads = new Set();
    const toast = (...args) => {
      if (!disposed) App.toast(...args);
    };
    const request = async (url, options = {}) => {
      if (disposed) throw new DOMException("View disposed", "AbortError");
      if (options.method && !["GET", "HEAD"].includes(options.method)) return (await App.request(url, options)).data;
      const controller = new AbortController(),
        abort = () => controller.abort();
      options.signal?.addEventListener("abort", abort, { once: true });
      if (options.signal?.aborted) abort();
      reads.add(controller);
      try {
        return (await App.request(url, { ...options, signal: controller.signal })).data;
      } finally {
        reads.delete(controller);
        options.signal?.removeEventListener("abort", abort);
      }
    };
    const base = admin ? "/api/admin/affiliate" : "/api/affiliate";
    const header = node("div", "", "mb-5"),
      body = node("div");
    const commissionList = node("div", "", "d-flex flex-column gap-3");
    commissionList.dataset.ui3AffiliateCommissions = "1";
    body.append(node("h2", t("commissions"), "fs-4 my-5"), commissionList);
    host.replaceChildren(header, body);
    const fail = e => {
      if (!disposed) toast(e.message || t("failed"), true);
    };
    const button = (label, fn) => {
      const b = node("button", label, "btn btn-sm btn-light-primary");
      b.type = "button";
      b.addEventListener("click", fn);
      b.disabled = busy;
      return b;
    };
    function input(form, key, value, type = "text") {
      const label = node("label", "", "d-block mb-4"),
        el = node("input", "", "form-control form-control-sm");
      el.name = key;
      el.type = type;
      if (type === "checkbox") {
        el.className = "form-check-input";
        el.checked = !!value;
      } else el.value = value;
      label.append(node("span", t(key), "form-label d-block"), el);
      form.append(label);
      return el;
    }
    async function action(fn) {
      if (busy || disposed) return;
      busy = true;
      render();
      const controls = [...header.querySelectorAll("input,select,button")];
      const disabled = controls.map(control => control.disabled);
      controls.forEach(control => {
        control.disabled = true;
      });
      try {
        const result = await fn();
        if (result !== false) toast(t("saved"));
      } catch (e) {
        fail(e);
      } finally {
        busy = false;
        controls.forEach((control, i) => {
          control.disabled = disabled[i];
        });
        await refresh().catch(fail);
      }
    }
    function policyForms() {
      if (!write) return;
      const form = node("form", "", "card card-body mb-5");
      const settingsRevision = data.settings.revision;
      form.dataset.affiliateSettings = "1";
      form.dataset.editModal = "admin.edit";
      form.dataset.affiliateRevision = String(data.settings.revision);
      form.append(node("h2", t("settings"), "fs-4"));
      const enabled = input(form, "enabled", data.settings.enabled, "checkbox"),
        days = input(form, "windowDays", data.settings.windowDays, "number");
      days.min = "1";
      days.max = "365";
      const save = button(t("save"), () => {});
      save.type = "submit";
      form.append(save);
      form.addEventListener("submit", async e => {
        e.preventDefault();
        if (busy || disposed) return;
        const values = { enabled: enabled.checked, windowDays: Number(days.value), revision: settingsRevision };
        if (!(await App.confirm(t("confirm_policy")))) return;
        await action(async () => {
          if (!(await App.ensureRecentAuth()) || disposed) return false;
          await request(base + "/policies/global", { method: "PUT", body: values });
          App.markFormClean?.(form);
        });
      });
      header.append(form);
      const globalDraft = App.watchFormDraft?.(form);
      if (globalDraft) formDrafts.push(globalDraft);
      for (const p of data.products) {
        const policy = data.policies.find(x => x._id === String(p._id)) || { mode: "off", value: 0, revision: 0 },
          f = node("form", "", "card card-body mb-4");
        f.dataset.affiliateProduct = String(p._id);
        f.dataset.editModal = "admin.edit";
        f.dataset.affiliateRevision = String(policy.revision);
        f.append(node("h3", p.name + " · " + money(p.price), "fs-5"));
        const label = node("label", "", "d-block mb-4"),
          mode = node("select", "", "form-select form-select-sm");
        mode.name = "mode";
        for (const k of ["off", "percent", "fixed"]) {
          const o = node("option", t(k));
          o.value = k;
          mode.append(o);
        }
        mode.value = policy.mode;
        label.append(node("span", t("mode"), "form-label d-block"), mode);
        f.append(label);
        const value = input(f, "value", policy.mode === "percent" ? policy.value / 100 : policy.value, "number");
        value.min = "0";
        value.step = "0.01";
        f.append(node("p", t("policy_hint"), "text-muted fs-7"));
        const b = button(t("save"), () => {});
        b.type = "submit";
        f.append(b);
        f.addEventListener("submit", async e => {
          e.preventDefault();
          if (busy || disposed) return;
          const numeric = Number(value.value),
            values = {
              revision: policy.revision,
              mode: mode.value,
              value: mode.value === "off" ? 0 : mode.value === "percent" ? Math.round(numeric * 100) : numeric
            };
          if (
            !Number.isFinite(numeric) ||
            (mode.value === "percent" && Math.abs(numeric * 100 - values.value) > 0.000001)
          ) {
            toast(t("invalid_policy"), true);
            return;
          }
          const target = String(p._id);
          if (!(await App.confirm(t("confirm_policy")))) return;
          await action(async () => {
            if (!(await App.ensureRecentAuth()) || disposed) return false;
            await request(base + "/policies/" + target, { method: "PUT", body: values });
            App.markFormClean?.(f);
          });
        });
        header.append(f);
        const productDraft = App.watchFormDraft?.(f);
        if (productDraft) formDrafts.push(productDraft);
      }
      if (data.nextProducts)
        header.append(
          button(t("more"), async () => {
            if (busy || disposed) return;
            busy = true;
            try {
              const page = await request(base + "/policies?before=" + data.nextProducts);
              data.products.push(...page.products);
              data.policies.push(...page.policies);
              data.nextProducts = page.nextProducts;
            } catch (e) {
              fail(e);
            } finally {
              busy = false;
              render();
            }
          })
        );
    }
    function render() {
      if (disposed || formDrafts.some(draft => draft.isDirty())) return;
      if (
        admin &&
        header.contains(document.activeElement) &&
        ["INPUT", "SELECT"].includes(document.activeElement.tagName)
      )
        return;
      formDrafts.splice(0).forEach(draft => draft.destroy());
      header.replaceChildren();
      if (admin && data) {
        header.append(node("p", t(data.settings.enabled ? "enabled_hint" : "disabled_hint"), "text-muted"));
        policyForms();
      }
      if (!admin && summary) {
        header.append(node("p", t(summary.settings.enabled ? "enabled_hint" : "disabled_hint"), "text-muted"));
        const link = node("input", "", "form-control form-control-sm mb-3");
        link.readOnly = true;
        link.value = location.origin + summary.path;
        link.dataset.affiliateLink = "1";
        link.setAttribute("aria-label", t("copy"));
        const share = node("div", "", "affiliate-share");
        share.append(
          link,
          button(t("copy"), async () => {
            await App.copyText(() => link.value, {
              isActive: () => !disposed && link.isConnected && header.contains(link)
            });
          })
        );
        header.append(share);
        header.append(node("p", t("stats", { clicks: summary.clicks, users: summary.users }), "mt-5 text-muted"));
        const totals = node("dl", "", "affiliate-totals");
        for (const status of ["pending", "available", "paid", "canceled", "debt"]) {
          const total = status === "debt" ? summary.debt : summary.totals.find(x => x._id === status)?.amount || 0;
          const item = node("div");
          item.append(node("dt", t(status)), node("dd", money(total), status === "debt" ? "text-danger" : ""));
          totals.append(item);
        }
        header.append(totals);
      }
      header.append(button(t("refresh"), () => refresh().catch(fail)));
    }
    function renderCommission(c) {
      const card = node("article", "", "card card-body mb-4");
      card.dataset.affiliateCommission = c.id;
      card.append(
        node("h3", c.reference, "fs-5 text-break"),
        node("strong", money(c.amount), "fs-3 text-primary"),
        node("span", t(c.status), "badge badge-light-primary align-self-start my-3")
      );
      for (const p of c.policy)
        card.append(
          node(
            "p",
            p.sku +
              " · " +
              t(p.mode) +
              " " +
              (p.mode === "percent" ? p.value / 100 + "%" : money(p.value)) +
              " · " +
              money(p.amount),
            "text-muted fs-7"
          )
        );
      if (c.reason) card.append(node("p", c.reason, "text-break"));
      if (c.status === "paid" || c.recovered || c.debtAdded)
        card.append(
          node(
            "p",
            t("settlement", {
              paid: money(c.paidAmount),
              offset: money(c.offset),
              recovered: money(c.recovered),
              debt: money(c.debtAdded)
            }),
            "fs-7"
          )
        );
      if (admin) card.append(node("p", t("actors", { buyer: c.buyerId, referrer: c.referrerId }), "fs-7 text-break"));
      if (admin && write && c.status === "pending")
        for (const decision of ["approve", "cancel"]) {
          const b = button(t(decision), async () => {
            if (busy || disposed) return;
            const reason = await App.prompt(t("reason"), "");
            if (typeof reason !== "string" || !reason.trim()) return;
            const target = c.id;
            if (!(await App.confirm(t("confirm_decision")))) return;
            await action(async () => {
              if (!(await App.ensureRecentAuth()) || disposed) return false;
              await request(base + "/commissions/" + target + "/decision", {
                method: "POST",
                body: { decision, reason: reason.trim() }
              });
            });
          });
          b.dataset.affiliateDecision = decision;
          card.append(b);
        }
      if (!admin && c.status === "available") {
        const b = button(t("transfer"), async () => {
          if (busy || disposed) return;
          const target = c.id;
          if (!(await App.confirm(t("confirm_transfer", { amount: money(c.amount) })))) return;
          await action(async () => {
            if (!(await App.ensureRecentAuth()) || disposed) return false;
            await request(base + "/commissions/" + target + "/transfer", { method: "POST", body: {} });
          });
        });
        b.dataset.affiliateTransfer = "1";
        card.append(b);
      }
      commissionList.append(card);
    }
    commissionInfinite = App.ui.remoteTable({
      target: commissionList,
      mode: "cursor",
      limit: 20,
      isActive: () => pagerActive && !disposed && host.isConnected,
      fetchPage: async ({ cursor, signal }) => {
        const query = new URLSearchParams();
        if (cursor) query.set("before", cursor);
        const result = await request(base + "/commissions" + (query.size ? "?" + query : ""), { signal });
        return { items: result.items, nextCursor: result.next };
      },
      append: items => items.forEach(renderCommission),
      onEmpty: () => commissionList.append(node("p", t("empty"), "text-muted")),
      onError: fail
    });
    async function refresh() {
      if (disposed) return;
      if (loading) {
        dirty = true;
        return loading;
      }
      loading = (async () => {
        do {
          dirty = false;
          const result = await request(admin ? base + "/policies" : base);
          if (disposed) return;
          if (admin) data = result;
          else summary = result;
          render();
          pagerActive = true;
          await commissionInfinite.reload();
        } while (dirty && !disposed);
      })().finally(() => {
        loading = null;
      });
      return loading;
    }
    const event = () => refresh().catch(fail),
      topic = admin ? "admin:affiliate-changed" : "affiliate:changed";
    App.socket?.on(topic, event);
    App.socket?.on("connect", event);
    return {
      refresh,
      cleanup() {
        disposed = true;
        for (const c of reads) c.abort();
        reads.clear();
        commissionInfinite?.destroy();
        formDrafts.splice(0).forEach(draft => draft.destroy());
        App.socket?.off(topic, event);
        App.socket?.off("connect", event);
      }
    };
  }
  window.AffiliateView = { create };
  function init() {
    const page = document.querySelector("[data-affiliate-page]");
    if (!page || page.dataset.ready) return;
    window.__affiliateCleanup?.();
    page.dataset.ready = "1";
    const view = create(page.querySelector("[data-affiliate-host]"));
    const loaded = () => {
      if (!page.isConnected) cleanup();
    };
    let unregisterCleanup = () => {};
    function cleanup() {
      unregisterCleanup();
      view.cleanup();
      window.removeEventListener("app:page-loaded", loaded);
      if (window.__affiliateCleanup === cleanup) window.__affiliateCleanup = null;
    }
    window.__affiliateCleanup = cleanup;
    unregisterCleanup = App.onPageCleanup?.(cleanup) || (() => {});
    window.addEventListener("app:page-loaded", loaded);
    view.refresh().catch(e => {
      if (page.isConnected && e.name !== "AbortError") App.toast(e.message, true);
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
  if (window.__affiliateInit) window.removeEventListener("app:page-loaded", window.__affiliateInit);
  window.__affiliateInit = init;
  window.addEventListener("app:page-loaded", init);
})();
