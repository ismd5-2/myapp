/** Sample backend: the host chooses the owner from the authenticated session. */
exports.handle = async (request, api) => {
  if (request.body.action === "save") {
    if (typeof request.body.text !== "string" || request.body.text.length > 10000)
      throw new Error("Ghi chú tối đa 10.000 ký tự / Notes: 10,000 characters maximum");
    await api.data.set("note", request.body.text);
  } else if (request.body.action !== "load") throw new Error("Unsupported action");
  return { heading: request.settings.heading, text: (await api.data.get("note")) || "" };
};
