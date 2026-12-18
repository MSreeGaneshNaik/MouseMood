// Opens a pasted link in a new tab and injects Mouse Mood into it, again after each page load in that tab.
const watched = new Set();
const inject = tabId => chrome.scripting.executeScript({ target: { tabId }, files: ['mouse-mood-hud.js'] }).catch(() => {});

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === 'open' && /^https?:\/\//.test(msg.url)) {
    chrome.tabs.create({ url: msg.url, index: sender.tab ? sender.tab.index + 1 : undefined }, tab => watched.add(tab.id));
  }
});
chrome.tabs.onUpdated.addListener((tabId, info) => { if (watched.has(tabId) && info.status === 'complete') inject(tabId); });
chrome.tabs.onRemoved.addListener(tabId => watched.delete(tabId));
// Toolbar button: turn it on for the current tab (and keep it on as you browse in that tab).
chrome.action.onClicked.addListener(tab => { watched.add(tab.id); inject(tab.id); });
