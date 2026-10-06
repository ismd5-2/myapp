"use strict";

const PROBE_PATH =
  /(?:^|\/)(?:\.env(?:\.[^/]*)?|\.git(?:\/|$)|\.svn(?:\/|$)|\.hg(?:\/|$)|wp-config\.php(?:$|[/?])|composer\.(?:json|lock)(?:$|[/?])|package-lock\.json(?:$|[/?]))|^\/(?:@fs|@id)(?:\/|$)/i;

function isProbePath(value) {
  const path = String(value || "/");
  return PROBE_PATH.test(path);
}

function isBot(userAgent) {
  return /bot|crawler|spider|slurp|bingpreview|facebookexternalhit|headless|preview|lighthouse|pagespeed|pingdom|uptimerobot|curl|wget|python-requests|go-http-client|node-fetch|undici|axios|postmanruntime|insomnia/i.test(
    String(userAgent || "")
  );
}

module.exports = { PROBE_PATH, isProbePath, isBot };
