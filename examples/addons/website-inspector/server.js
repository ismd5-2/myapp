exports.handle = async request => ({ action: request.body?.action || "website-inspector", status: true });
