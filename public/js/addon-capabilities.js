"use strict";
// Keep the ZIP preview and the library confirmation aligned with capabilityDiff.
window.addonCapabilityChanges = diff => {
  const lines = [
    ...(diff.addedPermissions || []).map(value => App.t("frontend.addon_examples.new_permission") + value),
    ...(diff.addedRoutes || []).map(value => App.t("frontend.addon_examples.new_route") + value),
    ...(diff.removedPermissions || []).map(value => App.t("frontend.addon_examples.removed_permission") + value),
    ...(diff.removedRoutes || []).map(value => App.t("frontend.addon_examples.removed_route") + value),
    ...(diff.publicAssetsAdded || []).map(value => App.t("frontend.addon_manager.new_public_asset") + value)
  ];
  if (diff.accessExpanded) lines.push(App.t("frontend.addon_examples.access_audience_expanded"));
  if (diff.nativeAdded) lines.push(App.t("frontend.addon_examples.adds_native_node_code"));
  if (diff.homepageAdded) lines.push(App.t("frontend.addon_examples.can_replace_homepage"));
  if (diff.dataVersionChanged)
    lines.push(
      App.t("frontend.addon_manager.data_schema_v_v", {
        fromDataVersion: diff.fromDataVersion,
        toDataVersion: diff.toDataVersion
      })
    );
  if (diff.executionChanged) {
    const modes = {
      worker: "frontend.r6.mode_worker",
      process: "frontend.r6.mode_process",
      in_process: "frontend.r6.mode_in_process"
    };
    lines.push(
      App.t("frontend.addon_examples.execution_changed", {
        from: App.t(modes[diff.before.execution]),
        to: App.t(modes[diff.after.execution])
      })
    );
  }
  if (diff.mcpChanged) {
    const tools = snapshot =>
      snapshot.mcp?.tools.map(tool => tool.name + " (" + tool.projection + ")").join(", ") ||
      App.t("frontend.addon_examples.no_tools");
    lines.push(App.t("frontend.addon_examples.mcp_changed", { from: tools(diff.before), to: tools(diff.after) }));
  }
  return lines;
};
