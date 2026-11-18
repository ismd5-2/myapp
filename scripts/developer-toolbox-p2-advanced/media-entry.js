/* Build-only entry: QR and phone formatting work offline without remote requests. */
import QRCode from "qrcode";
import { parsePhoneNumberFromString } from "libphonenumber-js/min";
async function qrSvg(text, options = {}) {
  if (typeof text !== "string" || text.length > 2000) throw Error("QR content max 2000 characters.");
  const level = options.level || "M",
    size = options.size || 320;
  if (!["L", "M", "Q", "H"].includes(level) || !Number.isInteger(size) || size < 128 || size > 1024)
    throw Error("Invalid QR parameters.");
  return QRCode.toString(text, { type: "svg", errorCorrectionLevel: level, margin: 2, width: size });
}
function wifiPayload(input) {
  if (!input || typeof input.ssid !== "string" || !input.ssid || input.ssid.length > 128)
    throw Error("SSID required (max 128 characters).");
  const auth = input.auth || "WPA";
  if (!["WPA", "WEP", "nopass"].includes(auth)) throw Error("WiFi auth must be WPA/WEP/nopass.");
  if (auth !== "nopass" && (typeof input.password !== "string" || !input.password))
    throw Error("WiFi password required.");
  const escape = s => String(s).replace(/([\\;,:"])/g, "\\$1");
  return (
    "WIFI:T:" +
    auth +
    ";S:" +
    escape(input.ssid) +
    ";P:" +
    escape(input.password || "") +
    ";H:" +
    (input.hidden ? "true" : "false") +
    ";;"
  );
}
function phone(text, defaultCountry = "VN") {
  if (typeof text !== "string" || text.length > 100 || !/^[A-Z]{2}$/.test(defaultCountry))
    throw Error("Invalid phone or ISO country.");
  const value = parsePhoneNumberFromString(text, defaultCountry);
  if (!value) return { parsed: false, possible: false, valid: false };
  return {
    parsed: true,
    possible: value.isPossible(),
    valid: value.isValid(),
    country: value.country || null,
    callingCode: value.countryCallingCode,
    e164: value.number,
    national: value.formatNational(),
    international: value.formatInternational(),
    note: "Number syntax validity is not proof of active service or ownership."
  };
}
globalThis.DeveloperToolboxP2MediaVendor = {
  qrSvg,
  wifiPayload,
  phone,
  versions: { qrcode: "1.5.4", libphonenumber: "1.13.16" }
};
