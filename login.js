(function (global) {
  var EMAIL_KEY = "llama.login_email";
  var SESSION_KEY = "llama.checkout_session_id";

  function read(key) {
    try { return localStorage.getItem(key) || ""; } catch (err) { return ""; }
  }

  function write(key, value) {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch (err) {}
  }

  function maskEmail(email) {
    var at = String(email || "").indexOf("@");
    if (at < 1) return "Llama Plus";
    return email.charAt(0) + "***" + email.slice(at);
  }

  function manageHref() {
    var sessionId = read(SESSION_KEY);
    var email = read(EMAIL_KEY);
    if (sessionId) return "/api/portal?session_id=" + encodeURIComponent(sessionId);
    if (email) return "/api/portal?email=" + encodeURIComponent(email);
    return "/api/portal";
  }

  function signedIn() {
    return !!(read(SESSION_KEY) || read(EMAIL_KEY));
  }

  function logout() {
    write(SESSION_KEY, "");
    write(EMAIL_KEY, "");
    location.reload();
  }

  function render() {
    var slots = document.querySelectorAll("[data-login-slot]");
    for (var i = 0; i < slots.length; i++) {
      var slot = slots[i];
      slot.textContent = "";
      if (!signedIn()) {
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
      name.textContent = read(EMAIL_KEY) ? maskEmail(read(EMAIL_KEY)) : "Llama Plus";
      var manage = document.createElement("a");
      manage.className = "account-manage";
      manage.href = manageHref();
      manage.textContent = "Manage subscription";
      var out = document.createElement("button");
      out.type = "button";
      out.className = "header-logout";
      out.textContent = "Log out";
      out.addEventListener("click", logout);
      area.appendChild(name);
      area.appendChild(manage);
      area.appendChild(out);
      slot.appendChild(area);
    }
  }

  var modal;
  var message;

  function openModal() {
    ensureModal();
    message.textContent = "";
    modal.hidden = false;
    var input = modal.querySelector("input");
    if (input) input.focus();
  }

  function closeModal() {
    if (modal) modal.hidden = true;
  }

  function showMiss(text, href) {
    message.textContent = "";
    message.appendChild(document.createTextNode(text + " "));
    var link = document.createElement("a");
    link.href = href || "/#pricing";
    link.textContent = "Get Llama Plus";
    message.appendChild(link);
  }

  function submit(event) {
    event.preventDefault();
    var input = modal.querySelector("input");
    var email = input ? input.value.trim() : "";
    message.textContent = "";
    fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: email })
    }).then(function (res) {
      return res.json().then(function (data) { return { ok: res.ok, status: res.status, data: data }; });
    }).then(function (result) {
      var data = result.data || {};
      if (!result.ok) {
        message.textContent = data.error || "We couldn't sign you in.";
        return;
      }
      if (!data.found) {
        showMiss(data.message || "We couldn't find a Llama Plus subscription for that email.", data.subscribe_url);
        return;
      }
      if (!data.is_premium) {
        showMiss("We found that email, but Llama Plus isn't active right now.", "/#pricing");
        return;
      }
      if (data.checkout_session_id) write(SESSION_KEY, data.checkout_session_id);
      write(EMAIL_KEY, email);
      location.reload();
    }).catch(function () {
      message.textContent = "We couldn't sign you in right now.";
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
    var title = document.createElement("h2");
    title.id = "login-title";
    title.textContent = "Log in";
    var note = document.createElement("p");
    note.className = "login-note";
    note.textContent = "Demo sign-in: no password, for this interview demo only.";
    var form = document.createElement("form");
    var label = document.createElement("label");
    label.htmlFor = "login-email";
    label.textContent = "Email";
    var input = document.createElement("input");
    input.id = "login-email";
    input.type = "email";
    input.autocomplete = "email";
    input.required = true;
    var button = document.createElement("button");
    button.className = "btn btn-primary";
    button.type = "submit";
    button.textContent = "Continue";
    message = document.createElement("p");
    message.className = "login-message";
    var close = document.createElement("button");
    close.type = "button";
    close.className = "login-close";
    close.textContent = "Close";
    close.addEventListener("click", closeModal);
    form.addEventListener("submit", submit);
    form.appendChild(label);
    form.appendChild(input);
    form.appendChild(button);
    card.appendChild(title);
    card.appendChild(note);
    card.appendChild(form);
    card.appendChild(message);
    card.appendChild(close);
    modal.appendChild(card);
    document.body.appendChild(modal);
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") closeModal();
    });
  }

  global.LlamaAccount = {
    refresh: render,
    rememberEmail: function (email) {
      if (email) write(EMAIL_KEY, String(email).trim().toLowerCase());
      render();
    }
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", render);
  else render();
})(window);
