exports.handle = async request => ({ action: request.body?.action || "quick-share", status: true });
