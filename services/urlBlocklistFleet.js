const { fresh } = require("./managementNodes");

function observed(nodes, revision, digest, local, minimumCapability = 2) {
  const serving = nodes.filter(node => !node.draining);
  const verified = serving.filter(node => {
    const evidence = node.urlBlocklist;
    return (
      fresh(node) &&
      evidence?.ready === true &&
      evidence.capability >= minimumCapability &&
      evidence.verified === revision &&
      evidence.digest === digest &&
      !evidence.lastError
    );
  }).length;
  const localVerified =
    local.ready &&
    local.capability >= minimumCapability &&
    local.verified === revision &&
    local.digest === digest &&
    !local.lastError;
  return {
    desired: revision,
    observed: serving.length,
    verified,
    state:
      !serving.length || nodes.length > 100
        ? "inventory_unconfirmed"
        : localVerified && verified === serving.length
          ? "observed_in_sync"
          : "pending"
  };
}

module.exports = { observed };
