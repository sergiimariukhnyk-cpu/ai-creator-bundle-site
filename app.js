/* app.js — renders content from window.APP_CONFIG and wires behavior. Vanilla JS, no dependencies. */
(function () {
  "use strict";
  var C = window.APP_CONFIG;
  if (!C) { return; }
  var doc = document;
  var TODO_RE = /^\[TODO_[A-Z0-9_]+\]$/;
  var state = { inited: false, issues: [], menuOpen: false, flags: {}, handlers: [], ticking: false, timers: [] };

  /* ---------- helpers ---------- */
  function isTodo(v) { return v === undefined || v === null || v === "" || v === "NONE" || (typeof v === "string" && TODO_RE.test(v)); }
  function isHttps(u) { try { return new URL(u).protocol === "https:"; } catch (e) { return false; } }
  function isProd() { return C.environment === "production"; }
  function $(s, r) { return (r || doc).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || doc).querySelectorAll(s)); }
  function el(tag, cls, text) { var e = doc.createElement(tag); if (cls) { e.className = cls; } if (text !== undefined && text !== null) { e.textContent = text; } return e; }
  function get(path) { return path.split(".").reduce(function (o, k) { return o == null ? undefined : o[k]; }, C); }
  function store(k, v) { try { if (v === undefined) { return localStorage.getItem(k); } localStorage.setItem(k, v); } catch (e) { return null; } return v; }
  var reduceMotion = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var confirmed = (C.products || []).filter(function (p) { return p.status === "confirmed"; });
  function priceKnown() { var p = C.product.currentPrice; return typeof p === "number" && isFinite(p) && p > 0; }
  function money(n) { return new Intl.NumberFormat(C.locale || "en-US", { style: "currency", currency: C.currencyCode || "USD", minimumFractionDigits: n % 1 ? 2 : 0 }).format(n); }
  function parseEnd() { var s = C.sale && C.sale.endAt; if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(s)) { return null; } var t = Date.parse(s); return isFinite(t) ? t : null; }
  function saleExpired() { var S = C.sale, e = parseEnd(); return !!(S && S.enabled && S.timerMode !== "daily" && e && Date.now() >= e && S.expiredBehavior !== "hideBanner"); }
  function oldShown() { var P = C.product; return priceKnown() && typeof P.oldPrice === "number" && P.oldPrice > P.currentPrice && (!isProd() || P.oldPriceConfirmed === true) && !saleExpired(); }
  function paymentReady() { return !isTodo(C.paymentUrl) && isHttps(C.paymentUrl); }
  function domainOk() { return !isTodo(C.domain) && isHttps(C.domain); }
  function toast(msg) {
    var t = $("#toast"); if (!t) { return; }
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toast.t); toast.t = setTimeout(function () { t.classList.remove("show"); }, 4200);
  }
  function whenNear(node, cb, margin) {
    if (!("IntersectionObserver" in window)) { cb(); return; }
    var io = new IntersectionObserver(function (es) {
      if (es.some(function (e) { return e.isIntersecting; })) { io.disconnect(); cb(); }
    }, { rootMargin: margin || "300px" });
    io.observe(node);
  }

  /* ---------- validateConfig ---------- */
  function validateConfig() {
    var issues = [];
    function add(level, key, msg) { issues.push({ level: level, key: key, msg: msg }); }
    if (!priceKnown()) { add("blocker", "product.currentPrice", "Price not set"); }
    if (!paymentReady()) { add("blocker", "paymentUrl", "Payment URL not set (https required)"); }
    if (!confirmed.length) { add("blocker", "products", "No confirmed products"); }
    [["product.access", "Access type"], ["product.guarantee", "Refund/guarantee details"], ["product.delivery", "Delivery method"],
      ["product.platform", "Course platform"], ["product.language", "Course language"], ["support.email", "Support email"],
      ["company.name", "Company name"], ["company.address", "Company address"], ["company.number", "Company number"],
      ["company.jurisdiction", "Jurisdiction"]].forEach(function (k) {
      var v = get(k[0]);
      if (isTodo(v) && !(k[0] === "product.guarantee" && v === "NONE")) { add("blocker", k[0], k[1] + " not set"); }
    });
    if (isProd() && !domainOk()) { add("blocker", "domain", "Valid https domain required in production"); }
    var P = C.product;
    if (typeof P.oldPrice === "number" && priceKnown()) {
      if (P.oldPrice <= P.currentPrice) { add("blocker", "product.oldPrice", "Old price must exceed current price"); }
      else if (typeof P.discountPct === "number" && Math.abs(Math.round((1 - P.currentPrice / P.oldPrice) * 100) - P.discountPct) > 1) {
        add("blocker", "product.discountPct", "discountPct contradicts prices");
      }
    }
    if (typeof P.oldPrice === "number" && P.oldPriceConfirmed !== true) { add("blocker", "product.oldPriceConfirmed", "Confirm the old price basis; in production the discount stays hidden until oldPriceConfirmed is true"); }
    if (C.sale && C.sale.enabled && C.sale.timerMode !== "daily" && !parseEnd()) { add("blocker", "sale.endAt", "Fixed sale enabled without a valid endAt"); }
    if (C.sale && C.sale.enabled && C.sale.timerMode === "daily" && !validTz(C.sale.timezone)) { add("blocker", "sale.timezone", "Daily timer needs a valid IANA timezone"); }
    if (C.sale && !C.sale.enabled) { add("warn", "sale.enabled", "Sale bar is off"); }
    if (isTodo(P.loginUrl)) { add("warn", "product.loginUrl", "Course login URL not set"); }
    if (!(C.realLesson && C.realLesson.enabled)) { add("warn", "realLesson", "Real lesson section is hidden (no material yet)"); }
    if (isTodo(C.tracking && C.tracking.metaPixelId)) { add("warn", "tracking.metaPixelId", "Meta Pixel not set (tracking disabled)"); }
    state.issues = issues; window.APP_READINESS = issues;
    var blockers = issues.filter(function (i) { return i.level === "blocker"; });
    if (blockers.length && window.console) {
      (isProd() ? console.error : console.info)("[APP_CONFIG] " + blockers.length + " launch blocker(s):", blockers.map(function (b) { return b.key; }).join(", "));
    }
    return issues;
  }

  /* ---------- media renderer ---------- */
  function buildSlider(nodes, label, autoplay) {
    var root = el("div", "slider"), track = el("div", "slider-track");
    root.setAttribute("role", "region"); root.setAttribute("aria-roledescription", "carousel"); root.setAttribute("aria-label", label || "Gallery");
    track.tabIndex = 0;
    nodes.forEach(function (n, i) { var s = el("div", "slider-slide"); s.setAttribute("role", "group"); s.setAttribute("aria-label", (i + 1) + " of " + nodes.length); s.appendChild(n); track.appendChild(s); });
    root.appendChild(track);
    if (nodes.length > 1) {
      var ctrl = el("div", "slider-ctrl"), prev = el("button", "slider-btn", "‹"), next = el("button", "slider-btn", "›"), dots = [];
      prev.type = next.type = "button"; prev.setAttribute("aria-label", "Previous slide"); next.setAttribute("aria-label", "Next slide");
      ctrl.appendChild(prev);
      nodes.forEach(function (_, i) {
        var d = el("button", "slider-dot"); d.type = "button"; d.setAttribute("aria-label", "Go to slide " + (i + 1));
        d.addEventListener("click", function () { go(i); }); dots.push(d); ctrl.appendChild(d);
      });
      ctrl.appendChild(next); root.appendChild(ctrl);
      var idx = 0;
      var go = function (i) { idx = (i + nodes.length) % nodes.length; track.scrollTo({ left: track.clientWidth * idx, behavior: reduceMotion ? "auto" : "smooth" }); mark(); };
      var mark = function () { dots.forEach(function (d, i) { d.setAttribute("aria-current", i === idx ? "true" : "false"); }); };
      prev.addEventListener("click", function () { go(idx - 1); });
      next.addEventListener("click", function () { go(idx + 1); });
      track.addEventListener("keydown", function (e) { if (e.key === "ArrowRight") { go(idx + 1); } else if (e.key === "ArrowLeft") { go(idx - 1); } });
      if ("IntersectionObserver" in window) {
        var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { idx = Array.prototype.indexOf.call(track.children, e.target); mark(); } }); }, { root: track, threshold: 0.6 });
        Array.prototype.forEach.call(track.children, function (s) { io.observe(s); });
      }
      mark();
      if (autoplay && !reduceMotion) { // off by default; pauses on hover/focus/hidden tab/out of view
        var paused = false, visible = false;
        root.addEventListener("mouseenter", function () { paused = true; }); root.addEventListener("mouseleave", function () { paused = false; });
        root.addEventListener("focusin", function () { paused = true; }); root.addEventListener("focusout", function () { paused = false; });
        if ("IntersectionObserver" in window) { new IntersectionObserver(function (es) { visible = es[0].isIntersecting; }).observe(root); }
        state.timers.push(setInterval(function () { if (!paused && visible && !doc.hidden) { go(idx + 1); } }, 5000));
      }
    }
    return root;
  }
  function imgNode(m) {
    var i = new Image(); i.src = m.src; i.alt = m.alt || ""; if (m.width) { i.width = m.width; } if (m.height) { i.height = m.height; }
    i.loading = "lazy"; i.decoding = "async"; return i;
  }
  function renderMedia(m) {
    var wrap = el("div", "media");
    if (!m || m.type === "placeholder" || (isTodo(m.src) && !m.items)) {
      wrap.className = "media media-ph";
      if (m && m.alt) { wrap.setAttribute("role", "img"); wrap.setAttribute("aria-label", m.alt); } else { wrap.setAttribute("aria-hidden", "true"); }
      return wrap;
    }
    if (m.type === "image") { wrap.appendChild(imgNode(m)); }
    else if (m.type === "localVideo") {
      var v = doc.createElement("video"); v.controls = true; v.playsInline = true; v.preload = m.preload || "none"; if (m.poster) { v.poster = m.poster; }
      (m.sources || [{ src: m.src, type: m.mime }]).forEach(function (s) { var so = el("source"); so.src = s.src; if (s.type) { so.type = s.type; } v.appendChild(so); });
      (m.captions || []).forEach(function (c) { var t = el("track"); t.kind = "captions"; t.src = c.src; t.srclang = c.lang || "en"; t.label = c.label || "English"; v.appendChild(t); });
      wrap.appendChild(v);
    } else if (m.type === "vimeo") {
      var mk = function () {
        var f = el("iframe"); f.src = "https://player.vimeo.com/video/" + encodeURIComponent(m.id) + (m.autoplay ? "?autoplay=1" : "");
        f.title = m.title || "Video"; f.allow = "fullscreen; picture-in-picture"; f.loading = "lazy"; wrap.textContent = ""; wrap.appendChild(f);
      };
      if (C.videoMode === "lazy") { whenNear(wrap, mk); }
      else {
        var b = el("button", "vimeo-facade"); b.type = "button"; b.setAttribute("aria-label", "Play video: " + (m.title || "video"));
        if (m.poster) { var p = imgNode({ src: m.poster, alt: "" }); b.appendChild(p); }
        b.appendChild(el("span", "play", "▶"));
        b.addEventListener("click", function () { m.autoplay = true; mk(); var f = $("iframe", wrap); if (f) { f.focus(); } }, { once: true });
        wrap.appendChild(b);
      }
    } else if (m.type === "gallery") {
      wrap.className = "media gallery"; (m.items || []).forEach(function (it) { wrap.appendChild(imgNode(it)); });
    } else if (m.type === "slider") {
      wrap = buildSlider((m.items || []).map(imgNode), m.label, m.autoplay);
    } else if (m.type === "beforeAfter" && m.before && m.after) {
      wrap.className = "media ba"; var base = imgNode(m.after); wrap.appendChild(base);
      var top = el("div", "ba-top"); top.appendChild(imgNode(m.before)); wrap.appendChild(top);
      var r = el("input"); r.type = "range"; r.min = 0; r.max = 100; r.value = 50; r.setAttribute("aria-label", "Compare before and after");
      r.addEventListener("input", function () { top.style.clipPath = "inset(0 " + (100 - r.value) + "% 0 0)"; }); wrap.appendChild(r);
    }
    if (m.caption) { var cap = el("p", "fine", m.caption); var box = el("div"); box.appendChild(wrap); box.appendChild(cap); return box; }
    return wrap;
  }

  /* ---------- renderContent ---------- */
  function renderContent() {
    $$("[data-bind]").forEach(function (n) {
      var v = get(n.getAttribute("data-bind"));
      if (isTodo(v)) { if (isProd() && n.hasAttribute("data-hide-if-todo")) { n.hidden = true; } else if (!n.hasAttribute("data-keep")) { /* keep static text */ } else { n.textContent = v || ""; } return; }
      n.textContent = String(v);
    });
    var hi = C.hero && C.hero.image, hp = $("#hero-picture");
    if (hi && hp && hi.desktop && hi.mobile) {
      var hs = $("source", hp), him = $("#hero-img");
      hs.srcset = hi.desktop.src; hs.setAttribute("width", hi.desktop.width); hs.setAttribute("height", hi.desktop.height);
      him.src = hi.mobile.src; him.setAttribute("width", hi.mobile.width); him.setAttribute("height", hi.mobile.height); him.alt = hi.alt || "";
    }
    var hb = $("#hero-bullets");
    if (hb && C.hero.bullets) { hb.textContent = ""; C.hero.bullets.forEach(function (b) { hb.appendChild(el("li", "", b)); }); }

    // catalog
    var cat = $("#catalog");
    if (cat && confirmed.length) {
      cat.textContent = "";
      confirmed.forEach(function (p, i) {
        var a = el("article", "card module reveal");
        a.appendChild(renderMedia(p.media));
        var top = el("div", "module-top");
        top.appendChild(el("p", "module-num", "Course " + (i + 1) + " of " + confirmed.length));
        top.appendChild(el("h3", "", p.title));
        top.appendChild(el("p", "module-meta", (p.lessons ? p.lessons.length + " lessons" : "")));
        if (typeof p.price === "number") {
          var CP = C.compare || {}, mp = el("p", "module-price");
          mp.appendChild(el("span", "mp-solo", (CP.courseLine || "{coursePrice} individually").replace("{coursePrice}", money(p.price))));
          mp.appendChild(el("span", "mp-in", CP.included || "Included in the bundle"));
          top.appendChild(mp);
        }
        if (p.outcome) { top.appendChild(el("p", "module-outcome", p.outcome)); }
        top.appendChild(el("p", "", p.description));
        if (p.points && p.points.length) { var pl = el("ul", "ticks points"); p.points.forEach(function (x) { pl.appendChild(el("li", "", x)); }); top.appendChild(pl); }
        a.appendChild(top);
        if (p.sections && p.sections.length) {
          p.sections.forEach(function (sc) {
            var d = el("details", "lessons"), s = el("summary"); s.appendChild(el("span", "", sc.title + " · " + sc.lessons.length + " lessons"));
            d.appendChild(s); var ol = el("ol");
            sc.lessons.forEach(function (l) { var li = el("li"); li.appendChild(el("span", "", l.title)); ol.appendChild(li); });
            d.appendChild(ol); a.appendChild(d);
          });
        }
        cat.appendChild(a);
      });
    }

    // reviews: only real ones
    var rs = $("#results"), rl = $("#reviews-list"), revs = (C.reviews || []).filter(function (r) { return r && !isTodo(r.text); });
    if (rs && rl && revs.length) {
      rl.textContent = "";
      revs.forEach(function (r) { var c = el("figure", "card"); var q = el("blockquote"); q.appendChild(el("p", "", r.text)); c.appendChild(q); c.appendChild(el("figcaption", "fine", r.name || "")); rl.appendChild(c); });
      rs.hidden = false;
    }

    // bonuses / updates
    var ex = $("#extras"), exl = $("#extras-list"), items = (C.bonuses || []).filter(function (b) { return b && b.title; });
    var hasUpd = false; // future updates are not promised anywhere on the page
    if (ex && exl && (items.length || hasUpd)) {
      exl.textContent = "";
      items.forEach(function (b) { var c = el("article", "card"); c.appendChild(el("h3", "", b.title)); if (b.text) { c.appendChild(el("p", "", b.text)); } exl.appendChild(c); });
            ex.hidden = false;
    }

    renderHeroFacts(); renderCtas(); renderHeroInfo(); renderShowcase(); renderTools(); renderRealLesson();
    renderPricing(); renderFaq(); renderFooter();
    var y = $("#year"); if (y) { y.textContent = String(new Date().getFullYear()); }
  }

  function renderHeroFacts() {
    var p = $("#hero-facts"); if (!p || !confirmed.length || isTodo(C.product.numberOfLessons)) { return; }
    var t = (C.hero && C.hero.valueLine) || "{courses} courses · {lessons} video lessons";
    p.textContent = t.replace("{courses}", String(confirmed.length)).replace("{lessons}", String(C.product.numberOfLessons));
  }
  /* Hero accordion (config.heroInfo). Native details elements: keyboard and screen reader friendly, several can be open at once. */
  function renderHeroInfo() {
    var box = $("#hero-info"); if (!box) { return; }
    box.textContent = "";
    var items = ((C.heroInfo && C.heroInfo.items) || []).filter(function (i) { return i && i.visible === true && !isTodo(i.text) && !isTodo(i.title); });
    items.forEach(function (i) {
      var d = el("details", "hi-item"); d.id = i.id || ""; var s = el("summary"); s.appendChild(el("span", "", i.title));
      d.appendChild(s); d.appendChild(el("p", "", i.text)); box.appendChild(d);
    });
    box.hidden = !items.length;
    // nav links that point at a hidden or missing accordion item are hidden too
    $$("#site-nav a[href^='#']").forEach(function (l) { if (!doc.getElementById(l.getAttribute("href").slice(1))) { l.hidden = true; } });
    function openFromHash() { var id = decodeURIComponent(location.hash.slice(1)), t = id ? doc.getElementById(id) : null; if (t && t.tagName === "DETAILS") { t.open = true; } }
    if (!renderHeroInfo.bound) {
      renderHeroInfo.bound = true;
      window.addEventListener("hashchange", openFromHash);
      doc.addEventListener("click", function (e) {
        var l = e.target.closest && e.target.closest("a[href^='#']"); if (!l || l.getAttribute("href").length < 2) { return; }
        var t = doc.getElementById(l.getAttribute("href").slice(1)); if (t && t.tagName === "DETAILS") { t.open = true; }
      });
    }
    openFromHash();
  }
  /* Purchase button labels come from config (cta.text / cta.shortText) plus the current price. */
  function renderCtas() {
    var K = C.cta || {}, tail = priceKnown() ? " — " + money(C.product.currentPrice) : "";
    $$("[data-cta]").forEach(function (a) {
      var t = ((a.getAttribute("data-cta") === "short" ? K.shortText : K.text) || "Get the bundle").replace("{courses}", String(confirmed.length));
      a.textContent = t + tail;
    });
  }
  function byId(id) { var r = null; (C.showcase || []).forEach(function (x) { if (x.id === id) { r = x; } }); return r; }

  /* ---------- showcase + lightbox ---------- */
  var lb = { i: 0, trigger: null };
  function renderShowcase() {
    var grid = $("#show-grid"), sec = $("#showcase"); if (!grid) { return; }
    var items = C.showcase || [];
    if (!items.length) { sec.hidden = true; return; }
    grid.textContent = "";
    var hasMore = items.some(function (x) { return x.featured; }) && items.some(function (x) { return !x.featured; });
    items.forEach(function (it, idx) {
      var extra = hasMore && !it.featured;
      var li = el("li", "show-card" + (extra ? " is-extra" : " reveal")); li.setAttribute("data-cat", it.category); if (extra) { li.hidden = true; }
      var b = el("button", "show-open"); b.type = "button"; b.setAttribute("data-idx", String(idx)); b.setAttribute("aria-label", "Enlarge: " + it.title);
      b.appendChild(imgNode(it)); var z = el("span", "show-zoom"); z.setAttribute("aria-hidden", "true"); z.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21M10.5 8v5M8 10.5h5"/></svg>'; b.appendChild(z);
      li.appendChild(b);
      var t = el("div", "show-text"); t.appendChild(el("p", "show-cat", it.category)); t.appendChild(el("h3", "", it.title)); t.appendChild(el("p", "", it.task));
      li.appendChild(t); grid.appendChild(li);
    });
    var o = $("#show-origin"); if (o) { o.textContent = C.showcaseOrigin || ""; }
    var tg = $("#show-more"), wrap = $("#show-more-wrap"), TG = C.showcaseToggle || {};
    if (tg && wrap && hasMore) {
      wrap.hidden = false; tg.textContent = TG.more || "View all examples"; tg.setAttribute("aria-expanded", "false");
      if (!renderShowcase.bound) {
        renderShowcase.bound = true;
        tg.addEventListener("click", function () {
          var open = tg.getAttribute("aria-expanded") === "true", before = tg.getBoundingClientRect().top;
          $$(".show-card.is-extra").forEach(function (li) { li.hidden = open; });
          tg.setAttribute("aria-expanded", String(!open)); tg.textContent = open ? (TG.more || "View all examples") : (TG.less || "Show fewer examples");
          if (open) { window.scrollBy({ top: tg.getBoundingClientRect().top - before, left: 0, behavior: "instant" }); }
        });
      }
    }
    initShowcase();
  }
  function visibleItems() { return $$(".show-card:not([hidden]) .show-open"); }
  function initShowcase() {
    if (initShowcase.bound) { return; } initShowcase.bound = true;
    var grid = $("#show-grid"), dlg = $("#lightbox");
    function show(n) {
      var list = visibleItems(); if (!list.length) { return; }
      lb.i = (n + list.length) % list.length;
      var it = (C.showcase || [])[+list[lb.i].getAttribute("data-idx")];
      var img = $("#lb-img"); img.src = it.src; img.alt = it.alt || ""; img.width = it.width; img.height = it.height;
      $("#lb-cap").textContent = it.title + ": " + it.task + " " + (C.showcaseOrigin || "");
    }
    grid.addEventListener("click", function (e) {
      var b = e.target.closest(".show-open"); if (!b || !dlg || !dlg.showModal) { return; }
      lb.trigger = b; show(visibleItems().indexOf(b)); dlg.showModal();
    });
    if (!dlg) { return; }
    $("#lb-close").addEventListener("click", function () { dlg.close(); });
    $("#lb-prev").addEventListener("click", function () { show(lb.i - 1); });
    $("#lb-next").addEventListener("click", function () { show(lb.i + 1); });
    dlg.addEventListener("keydown", function (e) { if (e.key === "ArrowLeft") { show(lb.i - 1); } else if (e.key === "ArrowRight") { show(lb.i + 1); } });
    dlg.addEventListener("click", function (e) { if (e.target === dlg) { dlg.close(); } });
    dlg.addEventListener("close", function () { if (lb.trigger && doc.contains(lb.trigger)) { lb.trigger.focus(); } });
  }

  function renderTools() {
    var T = C.tools, sec = $("#toolkit"); if (!sec) { return; }
    if (!T) { sec.hidden = true; return; }
    var ul = $("#tools-dirs"); if (!ul) { return; } ul.textContent = "";
    (T.directions || []).forEach(function (d) { ul.appendChild(el("li", "", d)); });
  }

  /* Optional real lesson / workflow demo: hidden unless realLesson.enabled and a source exists. Uses the existing video engine (facade, on-demand loading). */
  function renderRealLesson() {
    var R = C.realLesson, sec = $("#real-lesson"); if (!sec) { return; }
    sec.hidden = true; if (!R || !R.enabled) { return; }
    var m = null;
    if (R.videoEmbed && !isTodo(R.videoEmbed.vimeoId)) { m = { type: "vimeo", id: R.videoEmbed.vimeoId, poster: R.poster, title: R.title }; }
    else if (R.localVideo && !isTodo(R.localVideo.src)) { m = { type: "localVideo", src: R.localVideo.src, mime: R.localVideo.mime, poster: R.poster, captions: R.localVideo.captions }; }
    if (!m) { return; }
    if (R.caption) { m.caption = R.caption; }
    $("#rl-title").textContent = R.title || "See the workflow before you start.";
    var d = $("#rl-desc"); if (d) { d.textContent = R.description || ""; d.hidden = !R.description; }
    var box = $("#rl-media"); box.textContent = ""; box.appendChild(renderMedia(m)); sec.hidden = false;
  }

  function pctOff() { var P = C.product; return Math.round((1 - P.currentPrice / P.oldPrice) * 100); }
  function renderPricing() {
    var P = C.product, box = $("#price-line"); if (!box) { return; }
    box.textContent = "";
    var has = priceKnown() && oldShown(), pct = has ? pctOff() : 0, save = has ? P.oldPrice - P.currentPrice : 0, K = C.compare || {};
    function fill(t) { return String(t || "").replace("{old}", has ? money(P.oldPrice) : "").replace("{price}", priceKnown() ? money(P.currentPrice) : "").replace("{courses}", String(confirmed.length)).replace("{save}", money(save)).replace("{pct}", String(pct)); }
    if (priceKnown()) {
      box.classList.remove("is-pending");
      if (has) { var r1 = el("div", "sum-row sum-sep"); r1.appendChild(el("span", "", K.separateLabel || "Purchased separately")); r1.appendChild(el("span", "sum-val", money(P.oldPrice))); box.appendChild(r1); }
      var r2 = el("div", "sum-row sum-bundle"); r2.appendChild(el("span", "", K.bundleLabel || "Complete bundle")); r2.appendChild(el("span", "price-now", money(P.currentPrice))); box.appendChild(r2);
      if (has) { box.appendChild(el("p", "sum-save", fill(K.saveLine))); }
      [["#hero-price", "Complete bundle"], ["#final-price", ""]].forEach(function (x) {
        var n = $(x[0]); if (!n) { return; } n.textContent = "";
        if (x[1]) { n.appendChild(el("span", "price-label", x[1])); }
        n.appendChild(el("span", "price-now", money(P.currentPrice)));
        if (has) { n.appendChild(el("s", "price-was", money(P.oldPrice))); n.appendChild(el("span", "price-badge", "Save " + pct + "%")); }
        n.hidden = false;
      });
      ["#hero-compare", "#final-compare"].forEach(function (id) { var n = $(id); if (!n) { return; } n.textContent = has ? fill(K.compareText) : ""; n.hidden = !has; });
    } else { box.classList.add("is-pending"); box.textContent = "Price to be confirmed"; }
    var list = $("#price-list"); list.textContent = "";
    var sum = $("#price-sum"); if (sum && confirmed.length) { sum.textContent = confirmed.length + " courses · " + P.numberOfLessons + " video lessons"; }
    confirmed.forEach(function (p) {
      var li = el("li"), t = el("span", "cp-title", p.title); if (p.lessons) { t.appendChild(el("small", "", p.lessons.length + " lessons")); }
      li.appendChild(t); if (typeof p.price === "number") { li.appendChild(el("span", "cp-price", money(p.price))); } list.appendChild(li);
    });
    (C.bonuses || []).forEach(function (b) { if (b && b.title) { list.appendChild(el("li", "", "Bonus: " + b.title)); } });
    var meta = $("#price-meta"); meta.textContent = "";
    function row(k, v) { var d = el("div"); d.appendChild(el("dt", "", k)); var dd = el("dd"); if (isTodo(v)) { if (isProd()) { return; } dd.appendChild(el("span", "todo", "To be confirmed")); } else { dd.textContent = v; } d.appendChild(dd); meta.appendChild(d); }
    row("Access", P.accessShort || P.access); row("Access delivery", P.deliveryShort || P.delivery);
    var gl = $("#guarantee-line"); if (gl) { if (!isTodo(P.guarantee)) { $("#guarantee-text").textContent = P.guarantee; gl.hidden = false; } else { gl.hidden = true; } }
  }

  function renderFaq() {
    var box = $("#faq-list"); if (!box) { return; }
    box.textContent = ""; var P = C.product;
    var map = {
      "@included": function () { return confirmed.length + " courses with " + P.numberOfLessons + " video lessons: " + confirmed.map(function (p) { return p.title; }).join("; ") + "."; },
      "@tools": function () { return "The hands-on lessons use OpenArt, an all-in-one platform for AI images, video and audio. The lesson “What AI Video Creation Costs” explains what to budget for."; },
      "@language": function () { return P.language; },
      "@access": function () { return (isTodo(P.delivery) || isTodo(P.access)) ? "[TODO_ACCESS_DETAILS]" : (isTodo(P.platform) ? "" : "Lessons are hosted on " + P.platform + ". ") + P.delivery + " " + P.access; },
      "@savings": function () {
        if (!oldShown()) { return "[TODO_SAVINGS]"; }
        var pr = confirmed.map(function (p) { return p.price; }), same = pr.every(function (x) { return x === pr[0]; });
        var per = same ? "Each course costs " + money(pr[0]) + " individually" : "The courses cost " + pr.map(money).join(", ") + " individually";
        return per + ", bringing the total to " + money(P.oldPrice) + ". The complete bundle includes all " + (confirmed.length === 3 ? "three" : confirmed.length) + " for " + money(P.currentPrice) + ", saving you " + money(P.oldPrice - P.currentPrice) + "—approximately " + pctOff() + "%.";
      },
      "@refund": function () { return isTodo(P.guarantee) ? "[TODO_REFUND_DETAILS]" : P.guarantee; }
    };
    (C.faq || []).forEach(function (f) {
      var a = map[f.a] ? map[f.a]() : f.a, pending = isTodo(a);
      if (pending && isProd()) { return; }
      var d = el("details", "reveal"), s = el("summary"); s.appendChild(el("span", "", f.q));
      if (pending) { s.firstChild.appendChild(el("span", "pending-flag", "pending")); }
      d.appendChild(s); d.appendChild(el("p", "", pending ? "This answer will be added once the details are confirmed." : a)); box.appendChild(d);
    });
  }

  function renderFooter() {
    var f = $("#footer-company"); if (!f) { return; }
    f.textContent = "";
    [["name", ""], ["address", ""], ["number", "Company no. "]].forEach(function (k) { var v = C.company[k[0]]; if (!isTodo(v)) { f.appendChild(el("p", "", k[1] + v)); } });
    var em = C.support.email;
    if (!isTodo(em) && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { var p = el("p"), a = el("a", "", em); a.href = "mailto:" + em; p.appendChild(a); f.appendChild(p); }
    if (!f.children.length && !isProd()) { f.appendChild(el("p", "", "Company and support details to be added before launch.")); }
  }

  /* ---------- payment ---------- */
  function initPaymentLinks() {
    var ready = paymentReady();
    $$("[data-pay]").forEach(function (a) {
      if (ready) { a.href = C.paymentUrl; a.target = "_blank"; a.rel = "noopener"; a.removeAttribute("aria-disabled"); }
      else if (a.hasAttribute("data-fallback-href")) { a.href = a.getAttribute("data-fallback-href"); a.textContent = a.getAttribute("data-fallback-text") || a.textContent; }
      else { a.setAttribute("aria-disabled", "true"); }
    });
    if (initPaymentLinks.bound) { return; }
    initPaymentLinks.bound = true;
    doc.addEventListener("click", function (e) {
      var a = e.target.closest && e.target.closest("[data-pay]"); if (!a) { return; }
      if (!paymentReady()) {
        if (a.hasAttribute("data-fallback-href")) { return; }
        e.preventDefault();
        if (isProd()) { toast("Checkout is temporarily unavailable. Please contact support."); }
        else { toast("Preview: checkout isn't connected yet. Set paymentUrl in config.js."); var pr = $("#pricing"); if (pr && !a.closest("#pricing")) { pr.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth" }); } }
        return;
      }
      track("InitiateCheckout");
    });
  }

  /* ---------- scroll dispatcher ---------- */
  function onScroll(fn) { state.handlers.push(fn); }
  function initScroll() {
    if (initScroll.done) { return; } initScroll.done = true;
    window.addEventListener("scroll", function () {
      if (state.ticking) { return; } state.ticking = true;
      requestAnimationFrame(function () { var y = window.scrollY; state.handlers.forEach(function (h) { h(y); }); state.ticking = false; });
    }, { passive: true });
  }
  function initHeader() {
    var h = $(".site-header"); if (!h) { return; }
    onScroll(function (y) { h.classList.toggle("is-scrolled", y > 8); });
    h.classList.toggle("is-scrolled", window.scrollY > 8);
  }

  /* ---------- mobile menu ---------- */
  function initMobileMenu() {
    var b = $("#burger"), nav = $("#site-nav"); if (!b || !nav || initMobileMenu.done) { return; } initMobileMenu.done = true;
    var mq = matchMedia("(max-width: 820px)");
    function set(open, focusBack) {
      state.menuOpen = open; nav.classList.toggle("is-open", open); b.setAttribute("aria-expanded", String(open)); b.setAttribute("aria-label", open ? "Close menu" : "Open menu");
      doc.body.classList.toggle("menu-open", open); syncSticky(); if (!open && focusBack) { b.focus(); }
    }
    b.addEventListener("click", function () { set(!state.menuOpen); });
    nav.addEventListener("click", function (e) { if (e.target.closest("a")) { set(false); } });
    doc.addEventListener("keydown", function (e) { if (e.key === "Escape" && state.menuOpen) { set(false, true); } });
    (mq.addEventListener ? mq.addEventListener.bind(mq, "change") : mq.addListener.bind(mq))(function () { if (!mq.matches) { set(false); } });
  }

  function initFaq() {
    var box = $("#faq-list"); if (!box || initFaq.done) { return; } initFaq.done = true;
    box.addEventListener("toggle", function (e) {
      if (!e.target.open) { return; }
      $$("details[open]", box).forEach(function (d) { if (d !== e.target) { d.open = false; } });
    }, true);
  }

  function initReveal() {
    var items = $$(".reveal"); if (!items.length) { return; }
    if (!("IntersectionObserver" in window)) { items.forEach(function (n) { n.classList.add("is-visible"); }); return; }
    var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("is-visible"); io.unobserve(e.target); } }); }, { rootMargin: "0px 0px -8% 0px" });
    items.forEach(function (n) { io.observe(n); });
  }

  function initMedia() { /* media is built in renderContent via renderMedia; videos pause on hidden tab (see initVisibilityHandling) */ }
  function initSliders() { /* sliders are created by renderMedia({type:"slider"}) with their own controls */ }

  /* ---------- sticky CTA ---------- */
  function syncSticky() {
    var s = $("#sticky-cta"); if (!s) { return; }
    var f = state.flags, show = f.heroGone && !f.pricing && !f.footer && !state.menuOpen;
    s.hidden = !show; doc.body.classList.toggle("has-sticky", show);
  }
  function initStickyCta() {
    if (!("IntersectionObserver" in window) || initStickyCta.done) { return; } initStickyCta.done = true;
    [["#hero-cta", "heroGone", true], ["#pricing", "pricing"], ["#footer", "footer"]].forEach(function (x) {
      var n = $(x[0]); if (!n) { return; }
      new IntersectionObserver(function (es) {
        var e = es[0]; state.flags[x[1]] = x[2] ? (!e.isIntersecting && e.boundingClientRect.top < 0) : e.isIntersecting; syncSticky();
      }).observe(n);
    });
  }

  /* ---------- sale (one real deadline for everyone; remaining time = endAt - Date.now()) ---------- */
  function syncOffset() {
    var hd = $(".site-header"), bar = $("#sale-bar"), desk = window.matchMedia("(min-width: 821px)").matches;
    var px = (hd ? hd.offsetHeight : 64) + (desk && bar && !bar.hidden ? bar.offsetHeight : 0) + 12;
    doc.documentElement.style.setProperty("--scroll-pad", px + "px");
  }
  /* Daily mode: next midnight in an IANA zone, DST-safe, independent of the visitor's device zone. */
  function wallParts(ts, tz) {
    var f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }), o = {};
    f.formatToParts(new Date(ts)).forEach(function (p) { o[p.type] = +p.value; });
    return o;
  }
  function tzOffset(ts, tz) { var t = ts - ts % 1000, p = wallParts(t, tz); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t; }
  function nextMidnight(now, tz) {
    var p = wallParts(now, tz), g = Date.UTC(p.year, p.month - 1, p.day + 1, 0, 0, 0);
    var t = g - tzOffset(g, tz); return g - tzOffset(t, tz);
  }
  function validTz(tz) { if (isTodo(tz)) { return false; } try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch (e) { return false; } }

  function initSale() {
    var bar = $("#sale-bar"), ht = $("#hero-timer"); if (!bar) { return; }
    if (ht) { ht.hidden = true; }
    clearInterval(state.saleTimer); state.saleTimer = null; state.saleTick = null; bar.hidden = true;
    var S = C.sale, P = C.product, daily = !!S && S.timerMode === "daily", end = parseEnd();
    var discount = priceKnown() && typeof P.oldPrice === "number" && P.oldPrice > P.currentPrice && (!isProd() || P.oldPriceConfirmed === true);
    if (!S || !S.enabled || !discount) { syncOffset(); return; }
    if (daily ? !validTz(S.timezone) : (!end || Date.now() >= end)) { syncOffset(); return; }
    var pct = Math.round((1 - P.currentPrice / P.oldPrice) * 100);
    function vars(t) { return String(t || "").replace("{pct}", String(pct)).replace("{price}", money(P.currentPrice)).replace("{oldPrice}", money(P.oldPrice)).replace("{courses}", String(confirmed.length)); }
    $("#sale-badge").textContent = vars(S.badgeText || "SAVE {pct}%");
    $("#sale-text").textContent = vars(S.mainText); $("#sale-short").textContent = vars(S.shortText || S.mainText);
    $("#sale-label").textContent = S.label || (daily ? "Daily countdown" : "Offer ends in");
    $("#sale-cta").textContent = (S.ctaText || "Get the bundle") + " — " + money(P.currentPrice);
    var sr;
    if (daily) {
      sr = vars(S.noteText || "Refreshes daily at midnight. The {price} price stays the same.");
    } else {
      var when = new Date(end).toUTCString();
      try { when = new Intl.DateTimeFormat(C.locale || "en-US", { year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: validTz(S.timezone) ? S.timezone : undefined, timeZoneName: "short" }).format(new Date(end)); } catch (e) { /* keep UTC text */ }
      sr = "Offer ends " + when + ".";
    }
    $("#sale-sr").textContent = daily ? "" : sr; $("#sale-timer").title = sr;
    var cells = {}; ["d", "h", "m", "s"].forEach(function (u) { cells[u] = $("[data-u=" + u + "]", bar); });
    var target = daily ? nextMidnight(Date.now(), S.timezone) : end;
    function pad(n) { return (n < 10 ? "0" : "") + n; }
    function tick() {
      var now = Date.now();
      if (daily) { target = nextMidnight(now, S.timezone); }
      var ms = target - now;
      if (!daily && ms <= 0) { clearInterval(state.saleTimer); state.saleTimer = null; state.saleTick = null; bar.hidden = true; if (ht) { ht.hidden = true; } renderPricing(); syncOffset(); return; }
      var s = Math.max(0, Math.floor(ms / 1000)), d = daily ? 0 : Math.floor(s / 86400);
      cells.d.hidden = d === 0;
      [["d", d], ["h", daily ? Math.floor(s / 3600) : Math.floor(s % 86400 / 3600)], ["m", Math.floor(s % 3600 / 60)], ["s", s % 60]].forEach(function (x) {
        var b = $("b", cells[x[0]]), t = pad(x[1]); if (b.textContent !== t) { b.textContent = t; }
      });
      if (ht) {
        [["h", Math.floor(s / 3600)], ["m", Math.floor(s % 3600 / 60)], ["s", s % 60]].forEach(function (x) {
          var b = $("[data-h=" + x[0] + "]", ht), t = pad(x[1]); if (b && b.textContent !== t) { b.textContent = t; }
        });
      }
    }
    state.saleTick = tick; tick();
    bar.hidden = false;
    if (ht) { ht.hidden = !daily; }
    state.saleTimer = setInterval(tick, 1000);
    syncOffset();
    if (!initSale.bound) {
      initSale.bound = true;
      doc.addEventListener("visibilitychange", function () { if (!doc.hidden && state.saleTick) { state.saleTick(); } });
      window.addEventListener("resize", syncOffset);
    }
  }

  /* ---------- tracking (Meta Pixel, consent-aware, lazy) ---------- */
  var tq = [], pixelLoaded = false;
  function track(ev) { if (store("avic-consent") === "denied") { return; } if (pixelLoaded && window.fbq) { window.fbq("track", ev); } else { tq.push(ev); } }
  function loadPixel(id) {
    if (pixelLoaded) { return; } pixelLoaded = true;
    var f = window.fbq = function () { f.callMethod ? f.callMethod.apply(f, arguments) : f.queue.push(arguments); };
    if (!window._fbq) { window._fbq = f; }
    f.push = f; f.loaded = true; f.version = "2.0"; f.queue = [];
    var s = el("script"); s.async = true; s.src = "https://connect.facebook.net/en_US/fbevents.js"; doc.head.appendChild(s);
    f("init", id); f("track", "PageView"); tq.splice(0).forEach(function (e) { f("track", e); });
  }
  function initTracking() {
    var T = C.tracking || {}; if (!T.enabled || !/^\d{8,20}$/.test(String(T.metaPixelId || "")) || initTracking.done) { return; } initTracking.done = true;
    var link = $("#cookie-settings");
    var start = function () { var idle = window.requestIdleCallback || function (f) { setTimeout(f, 1500); }; idle(function () { loadPixel(String(T.metaPixelId)); }); };
    function closeBox(box, focusLink) { box.remove(); if (focusLink && link) { link.focus(); } }
    /* Consent dialog: shown on the first visit and again whenever the visitor opens "Cookie settings". */
    function showConsent(reopen) {
      var old = $(".consent"); if (old) { old.remove(); }
      var box = el("div", "consent"); box.setAttribute("role", "dialog"); box.setAttribute("aria-label", "Cookie settings");
      box.appendChild(el("p", "", "We'd like to use Meta Pixel to measure ads. It's optional; choose what works for you."));
      if (reopen) { var cur = store("avic-consent"); box.appendChild(el("p", "fine", "Your current choice: " + (cur === "granted" ? "accepted" : cur === "denied" ? "declined" : "not set") + ".")); }
      var row = el("div", "cta-row"), ok = el("button", "btn btn-primary btn-sm", "Accept"), no = el("button", "btn btn-ghost btn-sm", "Decline");
      ok.type = no.type = "button"; row.appendChild(ok); row.appendChild(no);
      if (reopen) { var cl = el("button", "btn btn-ghost btn-sm", "Close"); cl.type = "button"; cl.addEventListener("click", function () { closeBox(box, true); }); row.appendChild(cl); }
      box.appendChild(row); doc.body.appendChild(box);
      ok.addEventListener("click", function () {
        store("avic-consent", "granted"); closeBox(box, reopen);
        if (pixelLoaded && window.fbq) { window.fbq("consent", "grant"); } else { start(); }
      });
      no.addEventListener("click", function () {
        store("avic-consent", "denied"); tq.length = 0; closeBox(box, reopen);
        if (pixelLoaded && window.fbq) { window.fbq("consent", "revoke"); }
      });
      box.addEventListener("keydown", function (e) { if (e.key === "Escape" && reopen) { closeBox(box, true); } });
      if (reopen) { ok.focus(); }
    }
    if (link) { link.hidden = false; link.addEventListener("click", function () { showConsent(true); }); }
    var consent = store("avic-consent");
    if (consent === "denied") { return; }
    if (!T.requireConsent || consent === "granted") { start(); return; }
    showConsent(false);
  }

  /* ---------- visibility ---------- */
  function initVisibilityHandling() {
    if (initVisibilityHandling.done) { return; } initVisibilityHandling.done = true;
    doc.addEventListener("visibilitychange", function () { if (doc.hidden) { $$("video").forEach(function (v) { v.pause(); }); } });
  }

  /* ---------- SEO / schema (production only, once domain & facts are valid) ---------- */
  function initSeo() {
    if (!isProd() || !domainOk()) { return; }
    var base = C.domain.replace(/\/$/, "");
    var rb = $("meta[name=robots]"); if (rb) { rb.setAttribute("content", "index, follow"); }
    function link(rel, href) { var l = el("link"); l.rel = rel; l.href = href; doc.head.appendChild(l); }
    function meta(p, v) { var m = $("meta[property='" + p + "']"); if (!m) { m = el("meta"); m.setAttribute("property", p); doc.head.appendChild(m); } m.content = v; }
    if (location.pathname.replace(/index\.html$/, "") === "/" || location.pathname === "/") {
      link("canonical", base + "/"); meta("og:url", base + "/");
      if (C.seo.ogImage) { meta("og:image", base + C.seo.ogImage); var tw = $("meta[name='twitter:image']"); if (tw) { tw.content = base + C.seo.ogImage; } }
      var graph = [{ "@type": "WebSite", name: C.brand.name, url: base + "/" }];
      var course = { "@type": "Course", name: C.product.name, description: C.seo.description, hasPart: confirmed.map(function (p) { return { "@type": "Course", name: p.title, description: p.description }; }) };
      if (!isTodo(C.company.name)) { course.provider = { "@type": "Organization", name: C.company.name, url: base + "/" }; graph.push(course.provider); }
      if (priceKnown()) { course.offers = { "@type": "Offer", price: String(C.product.currentPrice), priceCurrency: C.currencyCode, url: base + "/", availability: "https://schema.org/InStock" }; }
      graph.push(course);
      var faqs = $$("#faq-list details").filter(function (d) { return !$(".pending-flag", d); });
      if (faqs.length) { graph.push({ "@type": "FAQPage", mainEntity: faqs.map(function (d) { return { "@type": "Question", name: $("summary span", d).textContent, acceptedAnswer: { "@type": "Answer", text: $("p", d).textContent } }; }) }); }
      var sc = el("script"); sc.type = "application/ld+json"; sc.textContent = JSON.stringify({ "@context": "https://schema.org", "@graph": graph }); doc.head.appendChild(sc);
    }
  }

  /* ---------- init ---------- */
  function init() {
    if (state.inited) { return; } state.inited = true;
    validateConfig();
    try { renderContent(); } catch (e) { if (window.console) { console.error(e); } }
    initPaymentLinks(); initScroll(); initHeader(); initMobileMenu(); initFaq(); initReveal(); initMedia(); initSliders();
    initStickyCta(); initSale(); initTracking(); initVisibilityHandling(); initSeo();
  }
  window.APP = { init: init, validateConfig: validateConfig, initSale: initSale, renderPricing: renderPricing, syncOffset: syncOffset, nextMidnight: nextMidnight };
  if (doc.readyState === "loading") { doc.addEventListener("DOMContentLoaded", init); } else { init(); }
})();
