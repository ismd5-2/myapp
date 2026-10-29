/** Validate the admin composer without dispatching a notification. */
const validation = require("./validation");
const AppError = require("./appError");

function normalize(input = {}) {
  validation.objectId(input.userId);
  const title = validation.text(input.title, { min: 1, max: 160 });
  const message = validation.text(input.message, { min: 1, max: 2000 });
  const url = input.url === undefined || input.url === "" ? "/" : input.url;
  const category = input.category ?? "messages"; // Existing callers retain their sender/preferences.
  const type = input.type ?? "info";
  if (
    !title ||
    !message ||
    !["system", "messages"].includes(category) ||
    !["info", "success", "warning", "danger"].includes(type) ||
    typeof url !== "string" ||
    url.length > require("./adminEditorPolicy").cap(500) ||
    !url.startsWith("/") ||
    url.startsWith("//") ||
    /[\\\x00-\x20\x7f]/.test(url)
  )
    throw new AppError(400, "errors.validation");
  return { userId: input.userId, title, message, url, category, type };
}

module.exports = { normalize };
