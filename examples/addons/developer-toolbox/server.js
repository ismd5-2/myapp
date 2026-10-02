exports.handle = async request => ({ action: request.body?.action || "developer-toolbox", status: true });
