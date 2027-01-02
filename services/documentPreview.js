"use strict";
const templates = require("./documentTemplates"),
  html = require("./documentHtml"),
  config = require("./config"),
  noticeEmail = require("./noticeEmail");
function sample(language = "vi") {
  return {
    name: "Preview",
    appName: String(config.get("app_name", "Application")),
    link: "https://example.com/preview",
    expiry: "10 min",
    time: new Date().toISOString(),
    message: "Example",
    ip: "192.0.2.1",
    userAgent: "Preview",
    code: "123456",
    language: require("./languageTags").canonical(language) || "vi",
    year: new Date().getFullYear(),
    title: "Preview",
    description: "Preview",
    requestId: "preview-request"
  };
}
function emailSample(kind, variables) {
  const language = variables.language || config.get("site_language", "vi");
  const notice = noticeEmail.sample(kind, language, variables.time);
  return notice ? { ...variables, notice, message: noticeEmail.details(notice) } : variables;
}
function render(id, source, language, { editor = false } = {}) {
  const draft = templates.validate(id, source),
    variables = sample(language);
  const { match } = require("./languageTags");
  const htmlLanguage = match(variables.language, Object.keys(draft.html || {}), "vi");
  variables.subject =
    draft.subjects?.[match(variables.language, Object.keys(draft.subjects || {}), "vi")] || draft.subject || "Preview";
  if (editor) return { html: html.document(draft.html[htmlLanguage], draft.css, {}, [], { editor: true }) };
  return templates.definition(id).layout
    ? {
        subject: variables.subject,
        text: "Preview",
        html: html.document(
          draft.html[htmlLanguage],
          draft.css,
          { ...variables, body: "<h1>Preview</h1><p>Example</p>" },
          ["body"]
        )
      }
    : require("./emailTemplates").render(id.slice(6), emailSample(id.slice(6), variables), draft);
}
module.exports = { sample, emailSample, render };
