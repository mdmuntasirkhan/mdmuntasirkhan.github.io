/* Contact buttons.
   The email address is not written in the page. It is put together here only when someone clicks.
   If ACCESS_KEY is filled in, the envelope opens a message window and the message is sent to the
   address behind that key, so the visitor never sees the address.
   If ACCESS_KEY is empty, the envelope opens a small window with the address and a COPY button. */
(function () {
  "use strict";
  var ACCESS_KEY = "";                                  // paste your Web3Forms access key between the quotes
  var ADDRESS = ["md.muntasir.khan", "hotmail.com"];    // only used when ACCESS_KEY is empty

  var openBtn = document.getElementById("mail-open");
  var dlg = document.getElementById("mail-dialog");
  if (!openBtn || !dlg) return;
  var form = document.getElementById("mail-form");
  var status = document.getElementById("mail-status");
  var sendBtn = document.getElementById("mail-send");

  function say(text, kind) { status.textContent = text; status.className = "mail-status" + (kind ? " " + kind : ""); }

  /* The address window: shows the address, with a copy button, for people who have no email app. */
  var addrDlg = document.getElementById("addr-dialog");
  var addrField = document.getElementById("addr-field");
  var addrStatus = document.getElementById("addr-status");
  function showAddress() {
    var addr = ADDRESS.join("@");                       // only put together now, on the click
    addrField.value = addr;
    document.getElementById("addr-open").setAttribute("href", "mailto:" + addr);
    addrStatus.textContent = ""; addrStatus.className = "mail-status";
    if (typeof addrDlg.showModal === "function") addrDlg.showModal(); else window.location.href = "mailto:" + addr;
    addrField.focus(); addrField.select();
  }
  document.getElementById("addr-copy").addEventListener("click", function () {
    var done = function (ok) {
      addrStatus.textContent = ok ? "Copied." : "Select the address and press Ctrl+C.";
      addrStatus.className = "mail-status " + (ok ? "ok" : "bad");
    };
    addrField.focus(); addrField.select();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(addrField.value).then(function () { done(true); }, function () { done(document.execCommand && document.execCommand("copy")); });
    } else { done(document.execCommand && document.execCommand("copy")); }
  });
  document.getElementById("addr-close").addEventListener("click", function () { addrDlg.close(); });
  addrDlg.addEventListener("click", function (e) { if (e.target === addrDlg) addrDlg.close(); });

  openBtn.addEventListener("click", function () {
    if (!ACCESS_KEY || typeof dlg.showModal !== "function") { showAddress(); return; }
    say("");
    dlg.showModal();
    form.elements.name.focus();
  });
  document.getElementById("mail-close").addEventListener("click", function () { dlg.close(); });
  dlg.addEventListener("click", function (e) { if (e.target === dlg) dlg.close(); });   // click outside closes it

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var f = form.elements;
    if (!f.name.value.trim() || !f.email.value.trim() || !f.message.value.trim()) { say("Please fill in all three boxes.", "bad"); return; }
    if (f.email.validity && !f.email.validity.valid) { say("That email address does not look right.", "bad"); return; }
    sendBtn.disabled = true; say("Sending...");
    fetch("https://api.web3forms.com/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({
        access_key: ACCESS_KEY,
        subject: "Portfolio message from " + f.name.value.trim(),
        name: f.name.value.trim(), email: f.email.value.trim(), message: f.message.value.trim(),
        botcheck: f.botcheck.value
      })
    }).then(function (r) { return r.json(); }).then(function (data) {
      if (data && data.success) { say("Sent. Thank you, I will reply soon.", "ok"); form.reset(); }
      else { say("It did not send. Please try again in a moment.", "bad"); }
    }).catch(function () {
      say("It did not send. Please check your connection and try again.", "bad");
    }).then(function () { sendBtn.disabled = false; });
  });
})();
