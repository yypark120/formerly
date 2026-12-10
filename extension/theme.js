// Applies the saved theme to extension pages before first paint.
chrome.storage.local.get({ theme: "auto" }).then(({ theme }) => {
  if (theme === "auto") document.documentElement.removeAttribute("data-theme"); else document.documentElement.dataset.theme = theme;
});
