(function (global) {
  function maskEmail(email) {
    var at = String(email || "").indexOf("@");
    if (at < 1) return "Llama Plus";
    return email.charAt(0) + "***" + email.slice(at);
  }

  function render(account) {
    var slots = document.querySelectorAll("[data-login-slot]");
    for (var i = 0; i < slots.length; i++) {
      var slot = slots[i];
      slot.textContent = "";
      if (!account || !account.authenticated) {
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
      name.textContent = account.email ? maskEmail(account.email) : "Llama Plus";
      area.appendChild(name);
      if (account.is_premium) {
        var manage = document.createElement("a");
        manage.className = "account-manage";
        manage.href = "/api/portal";
        manage.textContent = "Manage subscription";
        area.appendChild(manage);
      }
      var out = document.createElement("button");
      out.type = "button";
      out.className = "header-logout";
      out.textContent = "Log out";
      out.addEventListener("click", logout);
      area.appendChild(out);
      slot.appendChild(area);
    }
  }

  function refresh() {
    return fetch("/api/me", { credentials: "same-origin", cache: "no-store" })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        render(data || { authenticated: false });
        return data;
      })
      .catch(function () {
        render({ authenticated: false });
        return { authenticated: false, is_premium: false };
      });
  }

  function logout() {
    fetch("/api/logout", { method: "POST", credentials: "same-origin" })
      .then(function () { location.reload(); })
      .catch(function () { location.reload(); });
  }

  var modal;
  var message;
  var mode = "login";

  function openModal() {
    ensureModal();
    setMode("login");
    message.textContent = "";
    modal.hidden = false;
    var input = modal.querySelector("input[type=email]");
    if (input) input.focus();
  }

  function closeModal() {
    if (modal) modal.hidden = true;
  }

  function setMode(next) {
    mode = next;
    var title = document.getElementById("login-title");
    var submit = document.getElementById("login-submit");
    var toggle = document.getElementById("login-toggle");
    if (title) title.textContent = mode === "signup" ? "Create account" : "Log in";
    if (submit) submit.textContent = mode === "signup" ? "Create account" : "Log in";
    if (toggle) toggle.textContent = mode === "signup" ? "Already have an account? Log in" : "Need an account? Sign up";
  }

  function showError(text) {
    message.textContent = text;
  }

  function submit(event) {
    event.preventDefault();
    var email = modal.querySelector("input[type=email]").value.trim();
    var password = modal.querySelector("input[type=password]").value;
    message.textContent = "";
    var path = mode === "signup" ? "/api/signup" : "/api/login";
    fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: email, password: password })
    }).then(function (res) {
      return res.json().then(function (data) { return { ok: res.ok, data: data }; });
    }).then(function (result) {
      if (!result.ok) {
        showError((result.data && result.data.error) || "We couldn't sign you in.");
        return;
      }
      location.reload();
    }).catch(function () {
      showError("We couldn't sign you in right now.");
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
    note.textContent = "At least 8 characters. No email verification on this demo.";
    var form = document.createElement("form");
    var emailLabel = document.createElement("label");
    emailLabel.htmlFor = "login-email";
    emailLabel.textContent = "Email";
    var email = document.createElement("input");
    email.id = "login-email";
    email.type = "email";
    email.autocomplete = "email";
    email.required = true;
    var passwordLabel = document.createElement("label");
    passwordLabel.htmlFor = "login-password";
    passwordLabel.textContent = "Password";
    var password = document.createElement("input");
    password.id = "login-password";
    password.type = "password";
    password.autocomplete = "current-password";
    password.minLength = 8;
    password.required = true;
    var button = document.createElement("button");
    button.className = "btn btn-primary";
    button.type = "submit";
    button.id = "login-submit";
    button.textContent = "Log in";
    message = document.createElement("p");
    message.className = "login-message";
    var toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "login-close";
    toggle.id = "login-toggle";
    toggle.textContent = "Need an account? Sign up";
    toggle.addEventListener("click", function () {
      setMode(mode === "signup" ? "login" : "signup");
      password.autocomplete = mode === "signup" ? "new-password" : "current-password";
    });
    var close = document.createElement("button");
    close.type = "button";
    close.className = "login-close";
    close.textContent = "Close";
    close.addEventListener("click", closeModal);
    form.addEventListener("submit", submit);
    form.appendChild(emailLabel);
    form.appendChild(email);
    form.appendChild(passwordLabel);
    form.appendChild(password);
    form.appendChild(button);
    card.appendChild(title);
    card.appendChild(note);
    card.appendChild(form);
    card.appendChild(message);
    card.appendChild(toggle);
    card.appendChild(close);
    modal.appendChild(card);
    document.body.appendChild(modal);
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") closeModal();
    });
  }

  global.LlamaAccount = { refresh: refresh };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", refresh);
  else refresh();
})(window);
