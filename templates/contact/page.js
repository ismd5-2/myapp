(() => {
  const channel = document.querySelector(".contact-channel[data-email]");
  const button = channel?.querySelector("[data-copy-email]");
  if (!button || !channel.dataset.email || !navigator.clipboard?.writeText) return;
  const label = button.textContent;
  const status = channel.querySelector('[role="status"]');
  let timer;
  button.hidden = false;
  button.addEventListener("click", async () => {
    clearTimeout(timer);
    button.disabled = true;
    try {
      await navigator.clipboard.writeText(channel.dataset.email);
      button.textContent = button.dataset.copied;
    } catch {
      button.textContent = button.dataset.failed;
    } finally {
      button.disabled = false;
    }
    if (status) status.textContent = button.textContent;
    timer = setTimeout(() => {
      button.textContent = label;
      if (status) status.textContent = "";
    }, 2500);
  });
})();
