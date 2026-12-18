// Runs only on the Mouse Mood website. Tells the page the helper is installed,
// and passes "open this link with Mouse Mood" on to the extension.
document.documentElement.dataset.mouseMoodHelper = '1';
window.addEventListener('message', e => {
  if (e.source !== window || !e.data || e.data.mouseMood !== 'open') return;
  try { const u = new URL(e.data.url); if (!/^https?:$/.test(u.protocol)) return; chrome.runtime.sendMessage({ type: 'open', url: u.href }); } catch { }
});
