// Umami analytics, privacy friendly and off unless configured.
// No cookies, no amounts, no wallet addresses, no handles, no emails.
// Events are coarse product steps only, for example payment_sent.
import { CONFIG } from "./config.js";

const queue = [];
let loaded = false;
let lastPath = null;

const doNotTrack = () =>
  navigator.doNotTrack === "1" || window.doNotTrack === "1";

export function initAnalytics() {
  const id = CONFIG.umamiWebsiteId;
  if (!id || doNotTrack() || document.querySelector("script[data-website-id]")) return;
  const script = document.createElement("script");
  script.defer = true;
  script.src = "https://cloud.umami.is/script.js";
  script.dataset.websiteId = id;
  script.dataset.doNotTrack = "true";
  // Manual pageviews so hash routes count as clean paths like
  // /pay?tab=payroll, never raw hashes or sensitive query values.
  script.dataset.autoTrack = "false";
  script.addEventListener("load", () => {
    loaded = true;
    for (const [name, data] of queue.splice(0)) send(name, data);
  });
  document.head.appendChild(script);
}

function send(name, data) {
  try {
    if (name === "__pageview") {
      window.umami?.track((props) => ({ ...props, url: data.path, title: "Pryva" }));
    } else if (data) {
      window.umami?.track(name, data);
    } else {
      window.umami?.track(name);
    }
  } catch { /* analytics must never break the app */ }
}

export function track(name, data) {
  if (!CONFIG.umamiWebsiteId || doNotTrack()) return;
  if (!loaded || !window.umami) { queue.push([name, data]); return; }
  send(name, data);
}

export function trackPageview(path) {
  if (path === lastPath) return;
  lastPath = path;
  track("__pageview", { path });
}
