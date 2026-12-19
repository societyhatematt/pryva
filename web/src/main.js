import "./styles.css";
import "./app.css";
import { initApp } from "./app.js";

const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- routing: landing (#/) vs pay app (#/pay) ---------- */
const landing = document.getElementById("view-landing");
const payView = document.getElementById("view-pay");
let appStarted = false;

function route() {
  const isPay = location.hash.startsWith("#/pay");
  landing.hidden = isPay;
  payView.hidden = !isPay;
  if (isPay) {
    window.scrollTo(0, 0);
    if (!appStarted) { appStarted = true; initApp(); }
  } else if (location.hash.length > 2) {
    document.querySelector(location.hash)?.scrollIntoView({ behavior: reduced ? "auto" : "smooth" });
  }
}
window.addEventListener("hashchange", route);

/* ---------- reveal on scroll ---------- */
const io = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
}, { threshold: 0.15 });
document.querySelectorAll(".reveal, .assemble").forEach((el) => io.observe(el));

/* ---------- nav + progress + parallax ---------- */
const nav = document.getElementById("site-nav");
const progress = document.getElementById("scroll-progress");
const dash = document.querySelector(".dash");
const ghost = document.querySelector(".statement .ghost");
const slideRow = document.getElementById("slide-row");
let lastY = window.scrollY, scrollVel = 0;

function onScroll() {
  const y = window.scrollY;
  scrollVel = Math.min(60, Math.abs(y - lastY));
  lastY = y;
  nav.classList.toggle("scrolled", y > 40);
  const max = document.documentElement.scrollHeight - innerHeight;
  progress.style.width = `${max > 0 ? (y / max) * 100 : 0}%`;
  if (reduced) return;
  if (dash && y < innerHeight * 1.2) {
    const t = Math.min(1, y / (innerHeight * 0.9));
    dash.style.transform = `rotateX(${8 * (1 - t)}deg) translateY(${30 * t}px)`;
  }
  if (ghost) {
    const r = ghost.parentElement.getBoundingClientRect();
    if (r.top < innerHeight && r.bottom > 0) {
      ghost.style.transform = `translateX(${(r.top - innerHeight / 2) * -0.12}px)`;
    }
  }
  if (slideRow) {
    const r = slideRow.parentElement.getBoundingClientRect();
    if (r.top < innerHeight && r.bottom > 0) {
      const t = 1 - (r.top + r.height) / (innerHeight + r.height);
      slideRow.style.transform = `translateX(${-t * 420}px)`;
    }
  }
}
window.addEventListener("scroll", onScroll, { passive: true });
onScroll();

/* hero mouse tilt */
const heroProduct = document.getElementById("hero-product");
if (heroProduct && dash && !reduced && matchMedia("(hover:hover)").matches) {
  heroProduct.addEventListener("mousemove", (e) => {
    const r = heroProduct.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    dash.style.transform = `rotateY(${x * 7}deg) rotateX(${-y * 7 + 4}deg)`;
  });
  heroProduct.addEventListener("mouseleave", () => { dash.style.transform = ""; });
}

/* magnetic buttons */
if (!reduced && matchMedia("(hover:hover)").matches) {
  document.querySelectorAll(".magnetic").forEach((btn) => {
    btn.addEventListener("mousemove", (e) => {
      const r = btn.getBoundingClientRect();
      btn.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * 0.18}px, ${(e.clientY - r.top - r.height / 2) * 0.3}px)`;
    });
    btn.addEventListener("mouseleave", () => { btn.style.transform = ""; });
  });
}

/* hero reveal + gauge + proof bars */
const heroAmount = document.getElementById("hero-amount");
document.getElementById("hero-reveal")?.addEventListener("click", (e) => {
  const shown = heroAmount.classList.toggle("revealed");
  e.currentTarget.textContent = shown ? "Hide" : "Reveal";
});
setTimeout(() => {
  document.getElementById("gauge-fill").style.width = "100%";
  document.getElementById("proof-bar-fill").style.width = "78%";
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

/* marquee (speeds up with scroll velocity) */
const track = document.getElementById("marquee-track");
const words = ["Pay by handle", "Salaries sealed", "Income proof", "Auditor reveal", "Escrow for unclaimed handles", "Zama FHE"];
track.innerHTML = Array(4).fill(words.map((w) => `<span><b>✦</b> ${w}</span>`).join("")).join("");
let marqueeX = 0;
(function marqueeTick() {
  if (!reduced) {
    marqueeX -= 0.7 + scrollVel * 0.12;
    scrollVel *= 0.92;
    const half = track.scrollWidth / 2;
    if (half > 0 && -marqueeX >= half) marqueeX += half;
    track.style.transform = `translateX(${marqueeX}px)`;
  }
  requestAnimationFrame(marqueeTick);
})();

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
  if (!reduced) chip.style.transform = `translate(${t * 160}px, ${Math.sin(t * Math.PI) * -46}px)`;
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
let tabIdx = 0, tabTimer = null;
function showTab(i) {
  tabIdx = i;
  tabs.forEach((t, j) => t.classList.toggle("active", i === j));
  panels.forEach((p, j) => p.classList.toggle("active", i === j));
}
tabs.forEach((t, i) => t.addEventListener("click", () => { showTab(i); clearInterval(tabTimer); }));
if (!reduced) tabTimer = setInterval(() => showTab((tabIdx + 1) % tabs.length), 4200);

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
