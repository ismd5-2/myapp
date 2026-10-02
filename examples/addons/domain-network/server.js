exports.handle = async request => ({ action: request.body?.action || "domain-network", status: true });
