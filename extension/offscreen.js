// Hidden document that runs Chrome's built-in language model for drafts (the background worker can't).
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || msg.type !== "ja-offscreen-prompt") return false;
  (async () => {
    if (typeof LanguageModel === "undefined") throw new Error("this browser doesn't have Chrome's built-in AI");
    const avail = await LanguageModel.availability();
    if (avail !== "available") throw new Error(avail === "unavailable" ? "Chrome's built-in AI can't run on this computer" : "the built-in model isn't downloaded yet: press Test in Settings to download it");
    const session = await LanguageModel.create({ initialPrompts: [{ role: "system", content: msg.system }] });
    try { return { text: await session.prompt(msg.ask) }; } finally { session.destroy(); }
  })().then(reply, (e) => reply({ error: String(e.message || e) }));
  return true;
});
