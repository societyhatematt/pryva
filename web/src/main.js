import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/jetbrains-mono";
import "./styles.css";
import "./app.css";
import { initAnalytics, track, trackPageview } from "./analytics.js";
import { clearChunkReloadGuard, reloadOnceForChunk } from "./chunk-retry.js";

// Vite fires this when a lazy chunk preload fails, typically a stale
// cached index.html after a deploy. Reload once to pick up fresh chunks.
window.addEventListener("vite:preloadError", (event) => {
  if (reloadOnceForChunk(event.payload || new Error("Failed to fetch dynamically imported module"))) {
    event.preventDefault();
  }
});

initAnalytics();
// Landing calls to action into the app.
document.addEventListener("click", (e) => {
  if (e.target.closest('a[href^="#/"]')) track("landing_start_click");
});

const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- routing: landing (#/) vs app tabs (#/setup, #/pay, ...) ---------- */
const APP_ROUTES = ["setup", "pay", "payroll", "history", "proof"];
function appTabFromHash() {
  const legacy = location.hash.match(/[?&]tab=([a-z]+)/)?.[1];
  if (legacy && APP_ROUTES.includes(legacy)) return legacy;
  const m = location.hash.match(/^#\/(setup|pay|payroll|history|proof)(?:[?/]|$)/);
  return m ? m[1] : null;
}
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
function scrollToAnchor(target, behavior = reduced ? "auto" : "smooth") {
  if (!target) return;
  if (target.id === "about") {
    // Land where the scroll-lit statement is fully readable, not at
    // its faded first frame.
    const travel = Math.max(0, target.offsetHeight - window.innerHeight);
    const top = target.getBoundingClientRect().top + window.scrollY + travel * 0.99;
    window.scrollTo({ top, behavior });
    return;
  }
  target.scrollIntoView({ behavior, block: "start" });
}
function clearToast() {
  const el = document.getElementById("toast");
  if (el) { el.className = ""; el.textContent = ""; }
}
function paintTab(tab) {
  // Synchronous tab paint before the app chunk loads, so a reload on
  // #/pay never flashes the Setup tab that is active in the markup.
  for (const name of APP_ROUTES) {
    const btn = document.getElementById(`tab-btn-${name}`);
    const panel = document.getElementById(`panel-${name}`);
    const active = name === tab;
    if (btn) {
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
      btn.tabIndex = active ? 0 : -1;
    }
    if (panel) panel.hidden = !active;
  }
}
function route() {
  const tab = appTabFromHash();
  const isPay = Boolean(tab);
  if (isPay && location.hash.includes("tab=")) history.replaceState(null, "", `#/${tab}`);
  trackPageview(isPay ? `/${tab}` : "/");
  if (isPay) paintTab(tab);
  else clearToast(); // app toasts (MetaMask etc.) never linger on landing
  landing.hidden = isPay;
  payView.hidden = !isPay;
  if (isPay) {
    if (!wasPay) jumpToTop();
    if (!appStarted) {
      appStarted = true;
      // App + ethers chunk loads only on the pay page, landing stays light.
      import("./app.js").then((m) => { clearChunkReloadGuard(); m.initApp(); }).catch((e) => {
        if (reloadOnceForChunk(e)) return;
        console.error("app load", e);
        appStarted = false;
        const st = document.getElementById("tx-status");
        if (st) { st.hidden = false; st.textContent = "App failed to load. Tap a tab or refresh to retry."; }
      });
    }
  } else if (location.hash.length > 2 && !location.hash.startsWith("#/")) {
    const st = document.getElementById("tx-status"); if (st) { st.hidden = true; st.textContent = ""; }
    scrollToAnchor(document.querySelector(location.hash));
  } else {
    jumpToTop();
  }
  wasPay = isPay;
}
window.addEventListener("hashchange", route);
window.addEventListener("popstate", route);
document.addEventListener("click", (e) => {
  const a = e.target.closest('a[href^="#"]:not([href^="#/"])');
  if (!a) return;
  const target = document.querySelector(a.getAttribute("href"));
  if (!target) return;
  e.preventDefault();
  history.pushState(null, "", a.getAttribute("href"));
  scrollToAnchor(target);
});

/* Landing Sign in: enter the app and open Privy as soon as it loads. */
document.getElementById("nav-signin")?.addEventListener("click", () => {
  try { sessionStorage.setItem("pryva-open-signin", "1"); } catch {}
  track("signup_open", { from: "landing_nav" });
  if (location.hash === "#/setup") route();
  else location.hash = "#/setup";
});

/* ---------- reveal on scroll ---------- */
const io = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
}, { threshold: 0.15 });
document.querySelectorAll(".reveal, .assemble").forEach((el) => io.observe(el));

/* Landing header is absolute and scrolls away, matching the approved mock. */

/* Word-by-word blur reveal in the hero */
function splitWords(el, baseDelay = 0) {
  if (!el || reduced) return;
  let index = 0;
  const walk = (node) => {
    [...node.childNodes].forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        const frag = document.createDocumentFragment();
        child.textContent.split(/(\s+)/).forEach((part) => {
          if (!part) return;
          if (/^\s+$/.test(part)) frag.append(document.createTextNode(" "));
          else {
            const span = document.createElement("span");
            span.className = "word";
            span.style.setProperty("--d", `${baseDelay + index++ * 55}ms`);
            span.textContent = part;
            frag.append(span);
          }
        });
        child.replaceWith(frag);
      } else if (child.nodeType === Node.ELEMENT_NODE && child.tagName !== "BR") walk(child);
    });
  };
  walk(el);
}
splitWords(document.querySelector(".hero-title"));
splitWords(document.querySelector(".hero-sub"), 260);

/* Scroll-lit statement: words fill from gray to dark, then release. */
const statement = document.querySelector(".scroll-statement");
const statementText = document.getElementById("scroll-statement-text");
if (statement && statementText && !reduced) {
  statementText.innerHTML = statementText.textContent.trim().split(/\s+/)
    .map((word) => `<span class="s-word">${word}</span>`).join(" ");
  const words = [...statementText.querySelectorAll(".s-word")];
  const updateStatement = () => {
    const rect = statement.getBoundingClientRect();
    const travel = Math.max(1, statement.offsetHeight - window.innerHeight);
    const progress = Math.min(1, Math.max(0, -rect.top / travel));
    const lit = Math.round(progress * words.length);
    words.forEach((word, i) => { word.style.opacity = i < lit ? "1" : ".32"; });
  };
  window.addEventListener("scroll", updateStatement, { passive: true });
  window.addEventListener("resize", updateStatement);
  updateStatement();
}


/* hex cipher scramble */
function scrambleText(el,targetText,durationMs=280){
  if(!el) return;
  if(reduced){el.textContent=targetText;return;}
  const chars="0123456789abcdef"; const start=performance.now();
  const frame=(now)=>{
    const t=Math.min(1,(now-start)/durationMs);
    const resolved=Math.floor(t*targetText.length);
    el.textContent=targetText.split("").map((c,i)=>i<resolved||c===" "||c==="."||c==="$"||c==="…" ? c : chars[Math.floor(Math.random()*16)]).join("");
    if(t<1) requestAnimationFrame(frame); else el.textContent=targetText;
  };
  requestAnimationFrame(frame);
}

/* hero reveal + gauge + proof bars */
const heroAmount = document.getElementById("hero-amount");
document.getElementById("hero-reveal")?.addEventListener("click", (e) => {
  const shown = heroAmount.classList.toggle("revealed");
  e.currentTarget.textContent = shown ? "Hide" : "Reveal";
  scrambleText(heroAmount, "$250.00");
});

/* Why Pryva before/after toggle */
const baBtns=[...document.querySelectorAll(".ba-btn")];
function setBa(mode){
  const sealed=mode==="pryva";
  baBtns.forEach(b=>{const on=b.dataset.ba===mode;b.classList.toggle("active",on);b.setAttribute("aria-pressed",String(on));});
  const activeBtn=baBtns.find(b=>b.dataset.ba===mode), thumb=document.querySelector(".ba-thumb");
  if(activeBtn&&thumb){thumb.style.width=activeBtn.offsetWidth+"px";thumb.style.transform=`translateX(${activeBtn.offsetLeft-5}px)`;}
  document.getElementById("ba-card")?.classList.toggle("sealed",sealed);
  const head=document.getElementById("ba-head"), chip=document.getElementById("ba-chip"),
    amt=document.getElementById("ba-amount"), cap=document.getElementById("ba-caption");
  if(head) head.textContent=sealed?"Pryva payment":"Block explorer";
  if(chip) chip.textContent=sealed?"Sealed":"Public";
  if(amt){amt.classList.remove("blurred");amt.style.color=sealed?"var(--accent)":"";scrambleText(amt,sealed?"0x8f3a…c41d":"250.00 USDC");}
  document.querySelectorAll(".ba-amt").forEach(el=>el.classList.toggle("blurred",sealed));
  if(cap) cap.textContent=sealed
    ?"Ciphertext onchain. Handles stay public, amounts stay sealed. Only sender and receiver can reveal it."
    :"Visible to anyone with the link. Competitors, coworkers, strangers, everyone.";
}
baBtns.forEach(b=>b.addEventListener("click",()=>setBa(b.dataset.ba)));
window.addEventListener("resize",()=>setBa(document.querySelector(".ba-btn.active")?.dataset.ba||"public"));
setBa("public");

/* Stats are static in the approved redesign. */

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
  proofHeadline.textContent = `Received over $${Number(v).toLocaleString()} through Pryva`;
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
  const note = document.getElementById("billing-note");
  if (note) note.textContent = b.dataset.billing === "annual"
    ? "Billed annually. $60 per person per year."
    : "Billed monthly. Cancel anytime.";
}));

route();

// Preload the pay app chunk when intent is clear, so the click feels instant.
for (const el of document.querySelectorAll('a[href^="#/"]')) {
  const preload = () => { import("./app.js").catch(() => {}); };
  el.addEventListener("pointerenter", preload, { once: true });
  el.addEventListener("touchstart", preload, { once: true, passive: true });
}

/* Fallback: tabs + sign up stay clickable even if app chunk fails */
document.addEventListener("click", (e) => {
  if (window.__pryvaAppReady) return;
  const tab = e.target.closest(".app-tab");
  if (tab) {
    const name = tab.dataset.appTab;
    document.querySelectorAll(".app-tab").forEach((b) => {
      const on = b === tab; b.classList.toggle("active", on); b.setAttribute("aria-selected", String(on));
    });
    document.querySelectorAll(".app-panel").forEach((pn) => { pn.hidden = pn.dataset.appPanel !== name; });
    history.pushState(null, "", `#/${name}`);
    route();
    return;
  }
  if (e.target.closest("#btn-connect")) route();
});
