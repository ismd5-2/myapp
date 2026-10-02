exports.handle = async request => ({ action: request.body?.action || "media-studio", status: true });
