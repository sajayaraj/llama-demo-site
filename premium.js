(function (global) {
  var STORAGE_KEY = "llama.checkout_session_id";

  var CARDS = [
    {
      icon: "🗺️",
      title: "Unlimited AI trip plans",
      kicker: "Kyoto · 5 days",
      lines: ["Day 1 · Fushimi Inari at sunrise", "Day 2 · Nishiki Market, then tea in Gion"]
    },
    {
      icon: "✈️",
      title: "Live flight-disruption rebooking",
      kicker: "JL 412 · delayed 90 min",
      lines: ["Dinner moved to 8:30 in Gion.", "Your evening walk stays put."]
    },
    {
      icon: "📥",
      title: "Offline itineraries",
      kicker: "Lisbon weekend",
      lines: ["Saved on this device.", "Open it on the tram, with or without signal."]
    },
    {
      icon: "💬",
      title: "Priority concierge chat",
      kicker: "Tonight, near the river",
      lines: ["You · A quiet table for two?", "Llama · Booked at 7:15. Pin is in your trip."]
    },
    {
      icon: "💸",
      title: "Price-drop alerts on saved trips",
      kicker: "Amalfi hotel",
      lines: ["Was $210 · now $162", "Saved trip · Positano"]
    }
  ];

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function paymentSupport() {
    var p = el("p", "payment-support");
    p.appendChild(document.createTextNode("Questions or issues with your payment? Call "));
    var tel = el("a", null, "(555) 010-0123");
    tel.href = "tel:+1-555-010-0123";
    p.appendChild(tel);
    p.appendChild(document.createTextNode(" or email "));
    var mail = el("a", null, "support@example.com");
    mail.href = "mailto:support@example.com";
    p.appendChild(mail);
    return p;
  }

  function remember(sessionId) {
    if (!sessionId) return;
    try { localStorage.setItem(STORAGE_KEY, sessionId); } catch (err) {}
  }

  function read() {
    try { return localStorage.getItem(STORAGE_KEY) || ""; } catch (err) { return ""; }
  }

  function mount(root, options) {
    if (!root) return;
    var opts = options || {};
    var locked = opts.mode !== "active";
    root.textContent = "";

    var head = el("div", "plus-head");
    if (opts.kicker) head.appendChild(el("span", "plus-kicker", opts.kicker));
    var title = el("h2");
    title.id = "llama-plus-title";
    title.appendChild(document.createTextNode(opts.title || "Llama Plus"));
    head.appendChild(title);
    if (opts.sub) head.appendChild(el("p", null, opts.sub));
    if (!locked && opts.manageHref) {
      var manage = el("p", "plus-manage");
      var link = el("a", null, "Manage subscription");
      link.href = opts.manageHref;
      manage.appendChild(link);
      head.appendChild(manage);
    }
    if (opts.support !== false) head.appendChild(paymentSupport());

    var stage = el("div", "plus-stage" + (locked ? " is-locked" : "") + (opts.animate ? " is-celebrate" : ""));
    var grid = el("div", "plus-grid");
    CARDS.forEach(function (card) {
      var item = el("article", "plus-card");
      item.appendChild(el("div", "icon", card.icon));
      item.appendChild(el("span", locked ? "locked-badge" : "unlocked-badge", locked ? "Locked" : "Unlocked"));
      item.appendChild(el("h3", null, card.title));
      item.appendChild(el("p", "kicker", card.kicker));
      card.lines.forEach(function (line) {
        item.appendChild(el("p", "line", line));
      });
      grid.appendChild(item);
    });
    stage.appendChild(grid);

    if (locked) {
      var lock = el("div", "plus-lock");
      var panel = el("div", "plus-lock-card");
      panel.appendChild(el("div", "lock", "🔒"));
      panel.appendChild(el("h3", null, "Unlock Llama Plus"));
      panel.appendChild(el("p", null, "Unlimited plans, live rebooking, offline trips, concierge chat, and price-drop alerts."));
      var upgrade = el("a", "btn btn-primary", "Upgrade to Llama Plus");
      upgrade.href = opts.upgradeHref || "#pricing";
      panel.appendChild(upgrade);
      lock.appendChild(panel);
      stage.appendChild(lock);
    }

    root.appendChild(head);
    root.appendChild(stage);
  }

  function loginEmail() {
    try { return localStorage.getItem("llama.login_email") || ""; } catch (err) { return ""; }
  }

  function storedStatus() {
    try { return localStorage.getItem("llama.plus_status") || ""; } catch (err) { return ""; }
  }

  function activeCopy(status) {
    var trialing = status === "trialing";
    return {
      kicker: trialing ? "Llama Plus trialing" : "Llama Plus active",
      sub: trialing
        ? "Your free trial is underway. Unlimited plans, live rebooking, and a concierge when the day changes."
        : "Unlimited plans, live rebooking, and a concierge when the day changes."
    };
  }

  function welcomeFromPortal(section) {
    if (!section) return;
    var params;
    try { params = new URLSearchParams(location.search); } catch (err) { return; }
    if (params.get("from") !== "portal") return;
    if (document.getElementById("portal-return")) return;

    var banner = el("div", "portal-return");
    banner.id = "portal-return";
    banner.setAttribute("role", "status");
    var text = el("p");
    text.appendChild(el("strong", null, "Welcome back to Llama."));
    text.appendChild(document.createTextNode(" Your subscription is right here."));
    banner.appendChild(text);

    var container = section.querySelector(".container");
    var root = document.getElementById("llama-plus-root");
    if (container && root && container.contains(root)) container.insertBefore(banner, root);
    else if (container) container.insertBefore(banner, container.firstChild);
    else section.insertBefore(banner, section.firstChild);

    var reduce = false;
    try { reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (err) {}
    var scroll = function () {
      section.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    };
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(function () { requestAnimationFrame(scroll); });
    } else {
      scroll();
    }
  }

  function watchIndex(root) {
    var sessionId = read();
    var email = loginEmail();
    if (!sessionId && email) {
      var cached = activeCopy(storedStatus());
      mount(root, {
        mode: "active",
        kicker: cached.kicker,
        title: "Your premium tools",
        sub: cached.sub,
        manageHref: "/api/portal?email=" + encodeURIComponent(email)
      });
      return;
    }
    if (!sessionId) {
      mount(root, {
        mode: "locked",
        kicker: "Llama Plus",
        title: "Ready when you are",
        sub: "These tools stay locked on the free plan."
      });
      return;
    }

    fetch("/api/status?session_id=" + encodeURIComponent(sessionId), { cache: "no-store" })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (data && data.is_premium) {
          var live = activeCopy(data.status);
          mount(root, {
            mode: "active",
            kicker: live.kicker,
            title: "Your premium tools",
            sub: live.sub,
            manageHref: "/api/portal?session_id=" + encodeURIComponent(sessionId)
          });
          return;
        }
        mount(root, {
          mode: "locked",
          kicker: "Llama Plus",
          title: "Ready when you are",
          sub: "These tools stay locked until your subscription is active."
        });
      })
      .catch(function () {
        mount(root, {
          mode: "locked",
          kicker: "Llama Plus",
          title: "Ready when you are",
          sub: "These tools stay locked on the free plan."
        });
      });
  }

  global.LlamaPlus = {
    STORAGE_KEY: STORAGE_KEY,
    remember: remember,
    read: read,
    mount: mount,
    watchIndex: watchIndex,
    welcomeFromPortal: welcomeFromPortal
  };
})(window);
