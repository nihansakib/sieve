// An invisible page that keeps the model loaded. A service worker can't: Chrome
// stops it after half a minute. background.js opens this page when it is needed,
// and it closes itself to free the memory when Facebook has been quiet for a while.
const IDLE_MS = 10 * 60 * 1000;

const worker = new Worker("worker.js", { type: "module" });
const waiting = new Map();
let nextId = 0;
let idleTimer = null;

const answer = (id, value) => {
  waiting.get(id)?.(value);
  waiting.delete(id);
};
worker.addEventListener("message", ({ data: { id, ...value } }) => answer(id, value));
worker.addEventListener("error", (event) => {
  for (const id of [...waiting.keys()]) answer(id, { error: event.message || "The AI could not start." });
});

function stayAwake() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => close(), IDLE_MS);
}
stayAwake();

chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (message.to !== "ai") return;
  stayAwake();
  const id = nextId++;
  waiting.set(id, respond);
  worker.postMessage({ ...message, id });
  return true; // The answer comes later.
});
