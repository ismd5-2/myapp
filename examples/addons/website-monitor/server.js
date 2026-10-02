exports.handle = async request => ({ action: request.body?.action || "website-monitor", status: true });
