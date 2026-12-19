import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/jetbrains-mono";
import "./styles.css";
import "./app.css";
import { initAnalytics, track, trackPageview } from "./analytics.js";

initAnalytics();
// Landing calls to action into the app.
document.addEventListener("click", (e) => {
  if (e.target.closest('a[href="#/pay"]')) track("landing_start_click");
});

const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- routing: landing (#/) vs pay app (#/pay) ---------- */
const landing = document.getElementById("view-landing");
const payView = document.getElementById("view-pay");
let appStarted = false;

function jumpToTop() {
  const html = document.documentElement;
  const prev = html.style.scrollBehavior;
  html.style.scrollBehavior = "auto";
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  requestAnimationFrame(() => { html.style.scrollBehavior = prev; });
}

let wasPay = false;
function route() {
  const isPay = location.hash.startsWith("#/pay");
  const tab = location.hash.match(/[?&]tab=([a-z]+)/)?.[1];
  trackPageview(isPay ? `/pay${tab ? `?tab=${tab}` : ""}` : "/");
  landing.hidden = isPay;
  payView.hidden = !isPay;
  if (isPay) {
    if (!wasPay) jumpToTop();
    if (!appStarted) {
      appStarted = true;
      // App + ethers chunk loads only on the pay page, landing stays light.
      import("./app.js").then((m) => m.initApp()).catch((e) => console.error("app load", e));
    }
  } else if (location.hash.length > 2 && !location.hash.startsWith("#/")) {
    document.querySelector(location.hash)?.scrollIntoView({ behavior: reduced ? "auto" : "smooth" });
  } else {
    jumpToTop();
  }
  wasPay = isPay;
}
window.addEventListener("hashchange", route);

/* ---------- reveal on scroll ---------- */
const io = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
}, { threshold: 0.15 });
document.querySelectorAll(".reveal, .assemble").forEach((el) => io.observe(el));

/* ---------- nav ---------- */
const nav = document.getElementById("site-nav");

function onScroll() {
  const y = window.scrollY;
  nav.classList.toggle("scrolled", y > 40);
}
window.addEventListener("scroll", onScroll, { passive: true });
onScroll();

/* hero reveal + gauge + proof bars */
const heroAmount = document.getElementById("hero-amount");
document.getElementById("hero-reveal")?.addEventListener("click", (e) => {
  const shown = heroAmount.classList.toggle("revealed");
  e.currentTarget.textContent = shown ? "Hide" : "Reveal";
});
setTimeout(() => {
  document.getElementById("gauge-fill").style.width = "100%";
  const num = document.getElementById("gauge-num");
  const start = performance.now();
  const tick = (now) => {
    const t = Math.min(1, (now - start) / 1600);
    num.textContent = `${Math.round(t * 100)}%`;
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}, 500);

/* payout feed */
const feedItems = [
  ["@designer", "salary sealed"], ["@mattdreams", "tip received"], ["@editor", "invoice paid"],
  ["@dev", "salary sealed"], ["@creator", "subscription"], ["@writer", "bounty paid"],
];
const feed = document.getElementById("payout-feed");
let feedIdx = 0;
function pushFeed() {
  const [handle, what] = feedItems[feedIdx++ % feedItems.length];
  const li = document.createElement("li");
  li.innerHTML = `<span><strong>${handle}</strong> · ${what}</span><span class="blurred">$•••</span>`;
  feed.prepend(li);
  while (feed.children.length > 4) feed.lastChild.remove();
}
pushFeed(); pushFeed(); pushFeed();
if (!reduced) setInterval(pushFeed, 2600);

/* pinned 01/02/03 story */
const story = document.getElementById("story");
const steps = [...document.querySelectorAll(".story-step")];
const railFill = document.getElementById("story-rail-fill");
const storyAmount = document.getElementById("story-amount");
const storyCaption = document.getElementById("story-caption");
const dangerRow = document.querySelector(".explorer-row.danger");
const chip = document.getElementById("travel-chip");
const captions = [
  "Visible to anyone with the link.",
  "The handle is public. The amount should not be.",
  "Ciphertext onchain. Only the receiver reveals it.",
];
function storyTick() {
  const r = story.getBoundingClientRect();
  const total = story.offsetHeight - innerHeight;
  const t = Math.min(1, Math.max(0, -r.top / total));
  const active = Math.min(2, Math.floor(t * 3));
  steps.forEach((s, i) => s.classList.toggle("active", i === active));
  railFill.style.width = `${t * 100}%`;
  dangerRow.classList.toggle("sealed", active === 2);
  storyAmount.textContent = active === 2 ? "0x8f3a…c41d" : "250.00 USDC";
  storyCaption.textContent = captions[active];
  if (!reduced) {
    const travel = innerWidth <= 640
      ? Math.max(0, chip.parentElement.clientWidth - chip.offsetWidth - 12)
      : 160;
    chip.style.transform = `translateX(${t * travel}px)`;
  }
  document.getElementById("travel-amount").textContent = t > 0.55 ? "sealed" : "$250";
}
window.addEventListener("scroll", storyTick, { passive: true });
storyTick();

/* count-ups */
const countIo = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    countIo.unobserve(e.target);
    const target = Number(e.target.dataset.count);
    const start = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - start) / 1300);
      e.target.textContent = Math.round(target * (1 - Math.pow(1 - t, 3)));
      if (t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}, { threshold: 0.5 });
document.querySelectorAll("[data-count]").forEach((el) => countIo.observe(el));

/* tabs (auto-rotate until clicked) */
const tabs = [...document.querySelectorAll(".tab")];
const panels = [...document.querySelectorAll(".tab-panel")];
let tabIdx = 0;
function showTab(i) {
  tabIdx = i;
  tabs.forEach((t, j) => t.classList.toggle("active", i === j));
  panels.forEach((p, j) => p.classList.toggle("active", i === j));
}
tabs.forEach((t, i) => t.addEventListener("click", () => showTab(i)));

/* income proof thresholds */
const proofHeadline = document.getElementById("proof-headline");
const proofBig = document.getElementById("proof-bar-big");
function setThreshold(v) {
  proofHeadline.textContent = `Earned over $${Number(v).toLocaleString()}`;
  proofBig.style.width = `${Math.min(96, 30 + Number(v) / 40)}%`;
}
document.querySelectorAll(".threshold").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".threshold").forEach((x) => x.classList.toggle("active", x === b));
  setThreshold(b.dataset.threshold);
}));
const proofIo = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) setThreshold(1000); }), { threshold: 0.4 });
proofIo.observe(document.getElementById("proof"));

/* pricing toggle */
document.querySelectorAll(".billing").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".billing").forEach((x) => x.classList.toggle("active", x === b));
  document.querySelectorAll("[data-price]").forEach((el) => { el.textContent = el.dataset[b.dataset.billing]; });
}));

route();

// Preload the pay app chunk when intent is clear, so the click feels instant.
for (const el of document.querySelectorAll('a[href="#/pay"], a[href^="#/pay?"]')) {
  const preload = () => { import("./app.js").catch(() => {}); };
  el.addEventListener("pointerenter", preload, { once: true });
  el.addEventListener("touchstart", preload, { once: true, passive: true });
}
