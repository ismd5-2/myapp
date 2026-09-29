/** Sample UI uses text nodes and the existing authenticated CSRF request adapter. */
(() => {
  const root = document.querySelector('[data-addon-page="personal-notes"]');
  if (!root || root.dataset.ready) return;
  root.dataset.ready = "1";
  const host = root.querySelector("[data-addon-mount]"),
    vi = root.dataset.lang === "vi";
  const title = document.createElement("h2"),
    form = document.createElement("form"),
    input = document.createElement("textarea"),
    button = document.createElement("button"),
    notice = document.createElement("p");
  input.className = "form-control mb-4";
  input.rows = 8;
  input.maxLength = 10000;
  input.setAttribute("aria-label", vi ? "Nội dung ghi chú" : "Note text");
  button.type = "submit";
  button.className = "btn btn-sm btn-primary";
  button.textContent = vi ? "Lưu ghi chú" : "Save note";
  notice.className = "mt-4 text-gray-800";
  notice.setAttribute("role", "status");
  form.append(input, button);
  host.append(title, form, notice);
  const call = async body => (await App.request("/api/addons/personal-notes/run", { method: "POST", body })).data;
  input.disabled = true;
  button.disabled = true;
  call({ action: "load" })
    .then(data => {
      title.textContent = data.heading;
      input.value = data.text;
      input.disabled = false;
      button.disabled = false;
    })
    .catch(error => {
      notice.textContent = error.message;
    });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    button.disabled = true;
    try {
      await call({ action: "save", text: input.value });
      notice.textContent = vi ? "Đã lưu." : "Saved.";
    } catch (error) {
      notice.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
})();
