// Opens a pasted link in a new tab and injects Mouse Mood into it, again after each page load in that tab.
// The list of tabs lives in storage.session: Chrome stops this worker after ~30 s idle, and an
// in-memory list would be lost, so later pages in the tab would load without Mouse Mood.
const KEY = 'watched';
const getWatched = async () => new Set((await chrome.storage.session.get(KEY))[KEY] || []);
const setWatched = s => chrome.storage.session.set({ [KEY]: [...s] });
// One change at a time: two changes that read the list together would each write back their own copy, and one would be lost.
let queue = Promise.resolve();
const change = fn => (queue = queue.then(async () => { const s = await getWatched(); if (fn(s) !== false) await setWatched(s); }).catch(() => {}));
const watch = id => change(s => { s.add(id); });
const inject = tabId => chrome.scripting.executeScript({ target: { tabId }, files: ['mouse-mood-hud.js'] }).catch(() => {});

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === 'open' && /^https?:\/\//.test(msg.url)) {
    chrome.tabs.create({ url: msg.url, index: sender.tab ? sender.tab.index + 1 : undefined }, tab => watch(tab.id));
  }
});
chrome.tabs.onUpdated.addListener(async (tabId, info) => { if (info.status === 'complete') { await queue; if ((await getWatched()).has(tabId)) inject(tabId); } });
chrome.tabs.onRemoved.addListener(tabId => change(s => s.delete(tabId)));
// Toolbar button: turn it on for the current tab (and keep it on as you browse in that tab).
chrome.action.onClicked.addListener(async tab => { await watch(tab.id); inject(tab.id); });
