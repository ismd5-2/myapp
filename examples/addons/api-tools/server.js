exports.handle = async request => ({ action: request.body?.action || "api-tools", status: true });
