(function (global) {
  var EMAIL_KEY = "llama.login_email";
  var SESSION_KEY = "llama.checkout_session_id";
  var STATUS_KEY = "llama.plus_status";
  var PLAN_KEY = "llama.plus_plan";
  // Same public fallbacks as lib/supabase-public.js. Used when /api/auth-config
  // is unreachable (opening the HTML without the Vercel functions).
  var FALLBACK_URL = "https://bxtogiimkoalqgrlxuwu.supabase.co";
  var FALLBACK_KEY = "sb_publishable_qMlBYQQ4yG5bv-QfT7cmcw_uB1hSIIr";

  var client = null;
  var currentEmail = "";
  var currentAccessToken = "";
  var readyResolve = null;
  var readyPromise = new Promise(function (resolve) { readyResolve = resolve; });
  var mode = "signin";
  var modal;
  var message;
  var title;
  var note;
  var submitButton;
  var emailInput;
  var passwordInput;
  var switchText;
  var switchButton;
  var magicButton;
  var arrivalError = "";
  var arrivedWithToken = false;
  var authSettled = false;

  function read(key) {
    try { return localStorage.getItem(key) || ""; } catch (err) { return ""; }
  }

  function write(key, value) {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch (err) {}
  }

  function captureArrival() {
    var hash = new URLSearchParams(String(location.hash || "").replace(/^#/, ""));
    var query = new URLSearchParams(location.search || "");
    arrivedWithToken = hash.has("access_token") || query.has("access_token");
    if (global.LlamaAuthMessages) {
      arrivalError = global.LlamaAuthMessages.redirectError(hash) || global.LlamaAuthMessages.redirectError(query);
    }
  }

  function isSecretKey(key) {
    if (/^sb_secret_/i.test(key)) return true;
    var parts = String(key).split(".");
    if (parts.length >= 2) {
      try {
        var padded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
        while (padded.length % 4) padded += "=";
        var payload = JSON.parse(atob(padded));
        if (payload && payload.role === "service_role") return true;
      } catch (err) {}
    }
    return /service_role/i.test(key);
  }

  function cleanAuthUrl() {
    var url = new URL(location.href);
    var dirty = false;
    ["error", "error_code", "error_description", "access_token", "refresh_token", "expires_in", "expires_at", "token_type", "type", "code"].forEach(function (key) {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key);
        dirty = true;
      }
    });
    var hash = new URLSearchParams(url.hash.replace(/^#/, ""));
    if (hash.has("access_token") || hash.has("refresh_token") || hash.has("error") || hash.has("error_code") || hash.has("error_description")) {
      url.hash = "";
      dirty = true;
    }
    if (dirty) history.replaceState({}, "", url.pathname + (url.search || "") + url.hash);
  }

  function showBanner(text, isError) {
    if (!text) return;
    var banner = document.getElementById("auth-banner");
    if (!banner) {
      banner = document.createElement("div");
      banner.id = "auth-banner";
      var header = document.querySelector("header");
      if (header) header.insertBefore(banner, header.firstChild);
      else document.body.insertBefore(banner, document.body.firstChild);
    }
    banner.className = "auth-banner" + (isError ? " is-error" : "");
    banner.setAttribute("role", isError ? "alert" : "status");
    banner.textContent = text;
  }

  function refreshPlus() {
    var root = document.getElementById("llama-plus-root");
    if (root && global.LlamaPlus && global.LlamaPlus.watchIndex) global.LlamaPlus.watchIndex(root);
  }

  function portalHref() {
    var sessionId = read(SESSION_KEY);
    var email = read(EMAIL_KEY);
    if (sessionId) return "/api/portal?session_id=" + encodeURIComponent(sessionId);
    if (email) return "/api/portal?email=" + encodeURIComponent(email);
    return "";
  }

  function subscriptionStatus(data) {
    var status = data && data.status ? String(data.status).toLowerCase() : "";
    if (status === "active" || status === "trialing") return status;
    return "";
  }

  function showSubscription(data) {
    if (!global.showLlamaSubscription) return;
    global.showLlamaSubscription({
      status: subscriptionStatus(data),
      plan: data && data.plan,
      portal_url: (data && data.portal_url) || portalHref()
    });
  }

  function hideSubscription() {
    write(STATUS_KEY, "");
    write(PLAN_KEY, "");
    if (global.clearLlamaSubscription) global.clearLlamaSubscription();
  }

  function syncPremium(email) {
    if (!currentAccessToken) {
      write(EMAIL_KEY, "");
      hideSubscription();
      render();
      refreshPlus();
      return Promise.resolve();
    }
    return fetch("/api/subscription", {
      cache: "no-store",
      headers: { Authorization: "Bearer " + currentAccessToken }
    }).then(function (res) {
      return res.json().then(function (data) {
        return { ok: res.ok, status: res.status, data: data || {} };
      });
    }).then(function (result) {
      if (result.status === 401) {
        write(EMAIL_KEY, "");
        hideSubscription();
        render();
        refreshPlus();
        return;
      }
      if (!result.ok) return;
      var status = subscriptionStatus(result.data);
      if (result.data.found && status) {
        write(EMAIL_KEY, email);
        write(STATUS_KEY, status);
        write(PLAN_KEY, result.data.plan || "");
        if (result.data.checkout_session_id) write(SESSION_KEY, result.data.checkout_session_id);
        showSubscription(result.data);
      } else {
        write(EMAIL_KEY, "");
        hideSubscription();
      }
      render();
      refreshPlus();
    }).catch(function () {});
  }

  function render() {
    var slots = document.querySelectorAll("[data-login-slot]");
    for (var i = 0; i < slots.length; i++) {
      var slot = slots[i];
      slot.textContent = "";
      if (!currentEmail) {
        var button = document.createElement("button");
        button.type = "button";
        button.className = "header-login";
        button.textContent = "Log in";
        button.addEventListener("click", openModal);
        slot.appendChild(button);
        continue;
      }
      var area = document.createElement("span");
      area.className = "account-area";
      var name = document.createElement("span");
      name.className = "account-name";
      name.textContent = currentEmail;
      name.title = currentEmail;
      var out = document.createElement("button");
      out.type = "button";
      out.className = "header-logout";
      out.textContent = "Log out";
      out.addEventListener("click", logout);
      area.appendChild(name);
      var href = portalHref();
      if (href) {
        var manage = document.createElement("a");
        manage.className = "account-manage";
        manage.href = href;
        manage.textContent = "Manage subscription";
        area.appendChild(manage);
      }
      area.appendChild(out);
      slot.appendChild(area);
    }
    var freeButtons = document.querySelectorAll("[data-free-start]");
    for (var f = 0; f < freeButtons.length; f++) {
      freeButtons[f].textContent = currentEmail ? "You're signed in" : "Get started free";
      freeButtons[f].disabled = !!currentEmail;
    }
  }

  function logout() {
    write(EMAIL_KEY, "");
    write(STATUS_KEY, "");
    write(PLAN_KEY, "");
    var finish = function () { location.reload(); };
    if (!client) {
      finish();
      return;
    }
    client.auth.signOut().then(finish, finish);
  }

  function showMessage(text, kind) {
    if (!message) return;
    message.className = "login-message" + (kind ? " is-" + kind : "");
    message.setAttribute("role", kind === "error" ? "alert" : "status");
    message.textContent = text || "";
  }

  function setMode(next) {
    mode = next === "signup" ? "signup" : "signin";
    if (title) title.textContent = mode === "signup" ? "Create your account" : "Log in";
    if (note) {
      note.textContent = mode === "signup"
        ? "Use the email you want on your Llama account. We send a confirmation link that brings you back here and signs you in."
        : "Use your password, or email yourself a sign-in link. An account from checkout uses the email you paid with.";
    }
    if (submitButton) submitButton.textContent = mode === "signup" ? "Create account" : "Sign in";
    if (switchText) switchText.textContent = mode === "signup" ? "Already have an account? " : "New here? ";
    if (switchButton) switchButton.textContent = mode === "signup" ? "Sign in" : "Create an account";
    if (passwordInput) passwordInput.autocomplete = mode === "signup" ? "new-password" : "current-password";
    if (magicButton) magicButton.hidden = mode !== "signin";
    showMessage("", "");
  }

  function openSignup() {
    ensureModal();
    setMode("signup");
    modal.hidden = false;
    if (emailInput) emailInput.focus();
  }

  function sendMagicLink() {
    var email = emailInput ? emailInput.value.trim() : "";
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showMessage("Enter a valid email address.", "error");
      return;
    }
    if (!client) {
      showMessage("Sign-in is still loading. Try again in a moment.", "error");
      return;
    }
    magicButton.disabled = true;
    client.auth.signInWithOtp({
      email: email,
      options: { emailRedirectTo: global.LlamaAuthMessages.confirmationRedirect(location.origin) }
    }).then(function (result) {
      if (result && result.error) {
        showMessage(global.LlamaAuthMessages.messageFor(result.error), "error");
        return;
      }
      showMessage(global.LlamaAuthMessages.MAGIC_LINK, "info");
    }).catch(function () {
      showMessage("We could not send that sign-in link. Try again.", "error");
    }).then(function () {
      if (magicButton) magicButton.disabled = false;
    });
  }

  function openModal() {
    ensureModal();
    showMessage("", "");
    modal.hidden = false;
    if (emailInput) emailInput.focus();
  }

  function closeModal() {
    if (modal) modal.hidden = true;
  }

  function submit(event) {
    event.preventDefault();
    var email = emailInput ? emailInput.value.trim() : "";
    var password = passwordInput ? passwordInput.value : "";
    var issue = global.LlamaAuthMessages.clientIssues(email, password);
    if (issue) {
      showMessage(issue, "error");
      return;
    }
    if (!client) {
      showMessage("Sign-in is still loading. Try again in a moment.", "error");
      return;
    }
    submitButton.disabled = true;
    var redirectTo = global.LlamaAuthMessages.confirmationRedirect(location.origin);
    var pending = mode === "signup"
      ? client.auth.signUp({
          email: email,
          password: password,
          options: { emailRedirectTo: redirectTo }
        })
      : client.auth.signInWithPassword({ email: email, password: password });

    pending.then(function (result) {
      var error = result && result.error;
      var data = result && result.data;
      if (error) {
        if (mode === "signup" && global.LlamaAuthMessages.isExistingAccountError(error)) setMode("signin");
        showMessage(global.LlamaAuthMessages.messageFor(error), "error");
        return;
      }
      if (mode === "signup" && global.LlamaAuthMessages.existingAccount(data)) {
        setMode("signin");
        showMessage(global.LlamaAuthMessages.EXISTING_ACCOUNT, "error");
        return;
      }
      if (mode === "signup" && !(data && data.session)) {
        showMessage(global.LlamaAuthMessages.CHECK_EMAIL, "info");
        return;
      }
      location.reload();
    }).catch(function () {
      showMessage("We could not reach sign-in just now. Try again.", "error");
    }).then(function () {
      if (submitButton) submitButton.disabled = false;
    });
  }

  function ensureModal() {
    if (modal) return;
    modal = document.createElement("div");
    modal.className = "login-modal";
    modal.hidden = true;
    modal.addEventListener("click", function (event) {
      if (event.target === modal) closeModal();
    });

    var card = document.createElement("div");
    card.className = "login-card";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-labelledby", "login-title");

    title = document.createElement("h2");
    title.id = "login-title";
    note = document.createElement("p");
    note.className = "login-note";

    var form = document.createElement("form");
    form.noValidate = true;

    var emailLabel = document.createElement("label");
    emailLabel.htmlFor = "login-email";
    emailLabel.textContent = "Email";
    emailInput = document.createElement("input");
    emailInput.id = "login-email";
    emailInput.type = "email";
    emailInput.autocomplete = "email";
    emailInput.required = true;

    var passwordLabel = document.createElement("label");
    passwordLabel.htmlFor = "login-password";
    passwordLabel.textContent = "Password";
    passwordInput = document.createElement("input");
    passwordInput.id = "login-password";
    passwordInput.type = "password";
    passwordInput.required = true;

    submitButton = document.createElement("button");
    submitButton.className = "btn btn-primary";
    submitButton.type = "submit";

    message = document.createElement("p");
    message.className = "login-message";

    var switchRow = document.createElement("p");
    switchRow.className = "login-switch";
    switchText = document.createTextNode("");
    switchButton = document.createElement("button");
    switchButton.type = "button";
    switchButton.addEventListener("click", function () {
      setMode(mode === "signup" ? "signin" : "signup");
      if (emailInput) emailInput.focus();
    });
    switchRow.appendChild(switchText);
    switchRow.appendChild(switchButton);

    magicButton = document.createElement("button");
    magicButton.type = "button";
    magicButton.className = "login-magic";
    magicButton.textContent = "Email me a sign-in link";
    magicButton.addEventListener("click", sendMagicLink);

    var close = document.createElement("button");
    close.type = "button";
    close.className = "login-close";
    close.textContent = "Close";
    close.addEventListener("click", closeModal);

    form.addEventListener("submit", submit);
    form.appendChild(emailLabel);
    form.appendChild(emailInput);
    form.appendChild(passwordLabel);
    form.appendChild(passwordInput);
    form.appendChild(submitButton);

    card.appendChild(title);
    card.appendChild(note);
    card.appendChild(form);
    card.appendChild(message);
    card.appendChild(switchRow);
    card.appendChild(magicButton);
    card.appendChild(close);
    modal.appendChild(card);
    document.body.appendChild(modal);
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") closeModal();
    });
    setMode("signin");
  }

  function applySession(session) {
    var email = session && session.user && session.user.email ? String(session.user.email) : "";
    currentEmail = email;
    currentAccessToken = session && session.access_token ? String(session.access_token) : "";
    render();
    if (email && currentAccessToken) syncPremium(email);
    else {
      write(EMAIL_KEY, "");
      hideSubscription();
      refreshPlus();
    }
  }

  function loadConfig() {
    return fetch("/api/auth-config", { cache: "no-store" }).then(function (res) {
      if (!res.ok) throw new Error("config");
      return res.json();
    }).then(function (data) {
      var url = data && data.url ? String(data.url).trim().replace(/\/+$/, "") : "";
      var key = data && data.publishableKey ? String(data.publishableKey).trim() : "";
      if (!url || !key || isSecretKey(key)) throw new Error("config");
      return { url: url, publishableKey: key };
    }).catch(function () {
      return { url: FALLBACK_URL, publishableKey: FALLBACK_KEY };
    });
  }

  function settle(clientOrNull) {
    authSettled = true;
    if (readyResolve) readyResolve(clientOrNull);
  }

  function boot() {
    captureArrival();
    if (arrivalError) showBanner(arrivalError, true);
    var cachedStatus = read(STATUS_KEY);
    if (read(EMAIL_KEY) && (cachedStatus === "active" || cachedStatus === "trialing")) {
      showSubscription({ status: cachedStatus, plan: read(PLAN_KEY), portal_url: portalHref() });
    }
    render();
    if (!global.supabase || !global.supabase.createClient || !global.LlamaAuthMessages) {
      showBanner("Sign-in failed to load.", true);
      return;
    }
    loadConfig().then(function (config) {
      client = global.supabase.createClient(config.url, config.publishableKey, {
        auth: {
          flowType: "implicit",
          detectSessionInUrl: true,
          persistSession: true,
          autoRefreshToken: true
        }
      });
      client.auth.onAuthStateChange(function (event, session) {
        if (event === "SIGNED_OUT") {
          currentEmail = "";
          currentAccessToken = "";
          write(EMAIL_KEY, "");
          hideSubscription();
          render();
          refreshPlus();
          return;
        }
        if (event === "SIGNED_IN" || event === "INITIAL_SESSION" || event === "USER_UPDATED") {
          applySession(session);
        }
      });
      return client.auth.getSession().then(function (result) {
        var session = result && result.data && result.data.session;
        if (result && result.error && !arrivalError) showBanner(global.LlamaAuthMessages.messageFor(result.error), true);
        if (!currentEmail) applySession(session);
        if (session && session.user && session.user.email && arrivedWithToken && !arrivalError) {
          showBanner("Email confirmed. You're signed in as " + session.user.email + ".", false);
        }
        cleanAuthUrl();
        settle(client);
      });
    }).catch(function () {
      showBanner("Sign-in is unavailable right now.", true);
      settle(null);
    });
  }

  function whenReady() {
    return readyPromise;
  }

  function subscriberVisible() {
    var card = document.getElementById("subscriber-card");
    return !!(card && !card.hidden);
  }

  function openPortalInstead() {
    var manage = document.getElementById("manage-subscription");
    var href = (manage && manage.getAttribute("href")) || portalHref();
    if (href && href.indexOf("/api/portal") !== -1) location.href = href;
  }

  function startSignedInCheckout(link) {
    fetch(link.href, {
      method: "POST",
      headers: { Authorization: "Bearer " + currentAccessToken }
    }).then(function (res) {
      return res.text().then(function (text) {
        var data = {};
        try { data = text ? JSON.parse(text) : {}; } catch (err) { data = {}; }
        return { ok: res.ok, status: res.status, data: data };
      });
    }).then(function (result) {
      if (result.data && result.data.already_subscribed) {
        var status = subscriptionStatus(result.data) || "active";
        write(EMAIL_KEY, currentEmail);
        write(STATUS_KEY, status);
        write(PLAN_KEY, result.data.plan || "");
        showSubscription({
          status: status,
          plan: result.data.plan,
          portal_url: result.data.portal_url || portalHref()
        });
        render();
        refreshPlus();
        if (result.data.portal_url) location.href = result.data.portal_url;
        else openPortalInstead();
        return;
      }
      if (result.ok && result.data.url) {
        location.href = result.data.url;
        return;
      }
      showBanner(result.data && result.data.error ? result.data.error : "We couldn't open checkout. Please try again.", true);
    }).catch(function () {
      showBanner("We couldn't open checkout. Please try again.", true);
    });
  }

  document.addEventListener("click", function (event) {
    var free = event.target && event.target.closest && event.target.closest("[data-free-start]");
    if (free) {
      event.preventDefault();
      if (currentEmail || free.disabled) return;
      openSignup();
      return;
    }
    var link = event.target && event.target.closest && event.target.closest(".subscribe-link");
    if (!link || link.getAttribute("data-placeholder") === "true") return;
    if (!link.href || link.href.indexOf("/api/checkout") === -1) return;

    function decide() {
      if (subscriberVisible()) {
        openPortalInstead();
        return;
      }
      if (currentAccessToken) {
        startSignedInCheckout(link);
        return;
      }
      location.href = link.href;
    }

    if (!authSettled) {
      event.preventDefault();
      whenReady().then(decide);
      return;
    }
    if (currentAccessToken || subscriberVisible()) {
      event.preventDefault();
      decide();
    }
  });

  // A confirmation link only changes the hash when this site is already open.
  // Supabase reads that hash on a fresh load, so reload once to pick it up.
  window.addEventListener("hashchange", function () {
    var hash = new URLSearchParams(String(location.hash || "").replace(/^#/, ""));
    if (hash.has("access_token") || hash.has("refresh_token") || hash.has("error") || hash.has("error_code") || hash.has("error_description")) {
      location.reload();
    }
  });

  global.LlamaAccount = {
    refresh: render,
    whenReady: whenReady,
    accessToken: function () { return currentAccessToken; },
    claimCheckout: function (tokenHash, type) {
      if (!client || !tokenHash) return Promise.reject(new Error("Sign-in is not ready."));
      return client.auth.verifyOtp({
        token_hash: tokenHash,
        type: type || "magiclink"
      }).then(function (result) {
        if (result && result.error) throw result.error;
        return result && result.data;
      });
    },
    rememberEmail: function (email) {
      if (email) write(EMAIL_KEY, String(email).trim().toLowerCase());
      render();
      refreshPlus();
    }
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})(window);
