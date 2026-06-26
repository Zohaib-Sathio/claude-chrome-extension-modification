// loop.js — Auto-send loop/timer for Claude for Chrome side panel.
// Adds a floating panel: set a message + interval; on each tick the message is
// typed into the chat composer (Tiptap/ProseMirror) and submitted (Enter).
// Loaded by sidepanel.html. CSP-safe (external script, inline styles allowed).
(function () {
  "use strict";

  if (window.__clLoopLoaded) return;
  window.__clLoopLoaded = true;

  var LS_KEY = "cl_loop_settings_v1";

  // ---- composer helpers -------------------------------------------------

  function getEditor() {
    var eds = Array.prototype.slice.call(
      document.querySelectorAll('.ProseMirror[contenteditable="true"]')
    );
    // Prefer a visible one (the composer); fall back to first match.
    var visible = eds.filter(function (e) {
      return e.offsetParent !== null;
    });
    return visible[0] || eds[0] || null;
  }

  function findSendButton() {
    var btns = Array.prototype.slice.call(document.querySelectorAll("button[aria-label]"));
    for (var i = 0; i < btns.length; i++) {
      var label = (btns[i].getAttribute("aria-label") || "").toLowerCase();
      if (label.indexOf("send") !== -1 && label.indexOf("stop") === -1) return btns[i];
    }
    return null;
  }

  // Replace the composer contents with `text` using a real DOM edit that
  // ProseMirror observes (execCommand insertText fires beforeinput).
  function setEditorText(ed, text) {
    ed.focus();
    var sel = window.getSelection();
    var range = document.createRange();
    range.selectNodeContents(ed);
    sel.removeAllRanges();
    sel.addRange(range);
    // insertText replaces the current selection (= whole draft).
    document.execCommand("insertText", false, text);
  }

  function pressEnter(ed) {
    var init = {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
      composed: true,
    };
    ed.dispatchEvent(new KeyboardEvent("keydown", init));
    ed.dispatchEvent(new KeyboardEvent("keyup", init));
  }

  // Returns true if the message was handed off to the composer.
  function fire(text, log) {
    var ed = getEditor();
    if (!ed) {
      log("✗ composer not found — skipped");
      return false;
    }
    if (ed.getAttribute("contenteditable") === "false") {
      log("✗ composer disabled (busy?) — skipped");
      return false;
    }
    setEditorText(ed, text);
    setTimeout(function () {
      pressEnter(ed);
      // Verify it sent; if the draft is still there, click Send as a fallback.
      setTimeout(function () {
        if (ed.textContent && ed.textContent.trim().length) {
          var btn = findSendButton();
          if (btn && !btn.disabled) {
            btn.click();
            log("✓ sent (button)");
          } else {
            log("⚠ Enter dispatched; draft still present");
          }
        } else {
          log("✓ sent");
        }
      }, 300);
    }, 80);
    return true;
  }

  // ---- timer engine -----------------------------------------------------

  var state = {
    running: false,
    repeat: true,
    intervalMs: 60000,
    remaining: 0,
    ticker: null,
    count: 0,
  };

  function fmt(ms) {
    if (ms < 0) ms = 0;
    var s = Math.ceil(ms / 1000);
    var m = Math.floor(s / 60);
    s = s % 60;
    return (m < 10 ? "0" + m : m) + ":" + (s < 10 ? "0" + s : s);
  }

  // ---- UI ---------------------------------------------------------------

  var els = {};

  function log(msg) {
    if (!els.log) return;
    var line = document.createElement("div");
    var t = new Date();
    var hh = t.toTimeString().slice(0, 8);
    line.textContent = "[" + hh + "] " + msg;
    els.log.insertBefore(line, els.log.firstChild);
    while (els.log.childNodes.length > 30) els.log.removeChild(els.log.lastChild);
  }

  function save() {
    try {
      localStorage.setItem(
        LS_KEY,
        JSON.stringify({
          msg: els.msg.value,
          val: els.intervalVal.value,
          unit: els.unit.value,
          repeat: els.repeat.checked,
        })
      );
    } catch (e) {}
  }

  function load() {
    try {
      var s = JSON.parse(localStorage.getItem(LS_KEY) || "{}");
      if (s.msg != null) els.msg.value = s.msg;
      if (s.val != null) els.intervalVal.value = s.val;
      if (s.unit != null) els.unit.value = s.unit;
      if (s.repeat != null) els.repeat.checked = s.repeat;
    } catch (e) {}
  }

  function intervalMsFromInputs() {
    var v = parseFloat(els.intervalVal.value);
    if (isNaN(v) || v <= 0) return null;
    var mult = els.unit.value === "min" ? 60000 : 1000;
    return Math.round(v * mult);
  }

  function setStatus(txt, color) {
    els.status.textContent = txt;
    els.status.style.color = color || "#7a7a78";
  }

  function start() {
    var msg = els.msg.value.trim();
    if (!msg) {
      setStatus("Enter a message first", "#c0392b");
      return;
    }
    var ms = intervalMsFromInputs();
    if (ms == null) {
      setStatus("Enter a valid interval", "#c0392b");
      return;
    }
    state.running = true;
    state.repeat = els.repeat.checked;
    state.intervalMs = ms;
    state.remaining = ms;
    state.count = 0;
    els.startBtn.textContent = "Stop";
    els.startBtn.style.background = "#c0392b";
    els.msg.disabled = els.intervalVal.disabled = els.unit.disabled = els.repeat.disabled = true;
    log("▶ started — every " + fmt(ms) + (state.repeat ? " (repeat)" : " (once)"));

    if (state.ticker) clearInterval(state.ticker);
    state.ticker = setInterval(tick, 250);
    render();
  }

  function stop() {
    state.running = false;
    if (state.ticker) clearInterval(state.ticker);
    state.ticker = null;
    els.startBtn.textContent = "Start";
    els.startBtn.style.background = "#3d7d4f";
    els.msg.disabled = els.intervalVal.disabled = els.unit.disabled = els.repeat.disabled = false;
    setStatus("Stopped", "#7a7a78");
    log("■ stopped");
  }

  var lastTick = null;
  function tick() {
    var now = Date.now();
    if (lastTick == null) lastTick = now;
    var dt = now - lastTick;
    lastTick = now;
    state.remaining -= dt;
    if (state.remaining <= 0) {
      state.count++;
      var ok = fire(els.msg.value.trim(), log);
      if (ok) log("tick #" + state.count);
      if (state.repeat) {
        state.remaining = state.intervalMs;
      } else {
        lastTick = null;
        stop();
        return;
      }
    }
    render();
  }

  function render() {
    if (!state.running) return;
    setStatus(
      "Next in " + fmt(state.remaining) + "  ·  sent " + state.count,
      "#3d7d4f"
    );
  }

  function buildUI() {
    var style = document.createElement("style");
    style.textContent =
      "#cl-loop{position:fixed;right:14px;bottom:14px;z-index:2147483647;font-family:ui-sans-serif,system-ui,sans-serif}" +
      "#cl-loop *{box-sizing:border-box}" +
      "#cl-loop-fab{cursor:pointer;background:#d97757;color:#fff;border:none;border-radius:999px;padding:8px 14px;font-size:13px;font-weight:600;box-shadow:0 2px 8px rgba(0,0,0,.25)}" +
      "#cl-loop-panel{display:none;width:300px;background:#fff;color:#1f1f1d;border:1px solid #e3e1dc;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.25);padding:12px;margin-bottom:8px}" +
      "#cl-loop-panel.open{display:block}" +
      "#cl-loop h3{margin:0 0 8px;font-size:13px;font-weight:700;display:flex;justify-content:space-between;align-items:center}" +
      "#cl-loop label{display:block;font-size:11px;color:#6b6b68;margin:8px 0 3px;font-weight:600}" +
      "#cl-loop textarea,#cl-loop input[type=number]{width:100%;border:1px solid #d8d6d0;border-radius:7px;padding:6px 8px;font-size:13px;font-family:inherit;resize:vertical}" +
      "#cl-loop textarea{min-height:54px}" +
      "#cl-loop .row{display:flex;gap:6px;align-items:center}" +
      "#cl-loop select{border:1px solid #d8d6d0;border-radius:7px;padding:6px;font-size:13px}" +
      "#cl-loop .chk{display:flex;align-items:center;gap:6px;font-size:12px;color:#1f1f1d;margin-top:8px;font-weight:500}" +
      "#cl-loop .chk input{margin:0}" +
      "#cl-loop-start{width:100%;margin-top:10px;border:none;border-radius:8px;padding:8px;color:#fff;font-size:13px;font-weight:700;cursor:pointer;background:#3d7d4f}" +
      "#cl-loop-status{margin-top:8px;font-size:12px;font-weight:600;min-height:15px;color:#7a7a78}" +
      "#cl-loop-log{margin-top:8px;max-height:90px;overflow:auto;font-size:10px;color:#8a8a86;font-family:ui-monospace,monospace;line-height:1.5;border-top:1px solid #efece6;padding-top:6px}" +
      "#cl-loop-x{cursor:pointer;border:none;background:none;font-size:16px;color:#9a9a96;line-height:1}";
    document.head.appendChild(style);

    var root = document.createElement("div");
    root.id = "cl-loop";
    root.innerHTML =
      '<div id="cl-loop-panel">' +
      '<h3>⏱ Auto-send loop<button id="cl-loop-x" title="Close">×</button></h3>' +
      '<label>Message / instruction</label>' +
      '<textarea id="cl-loop-msg" placeholder="e.g. continue, and run the tests"></textarea>' +
      '<label>Interval</label>' +
      '<div class="row"><input id="cl-loop-int" type="number" min="1" step="1" value="60" style="flex:1">' +
      '<select id="cl-loop-unit"><option value="sec">seconds</option><option value="min">minutes</option></select></div>' +
      '<label class="chk"><input id="cl-loop-rep" type="checkbox" checked> Repeat (loop). Unchecked = fire once.</label>' +
      '<button id="cl-loop-start">Start</button>' +
      '<div id="cl-loop-status"></div>' +
      '<div id="cl-loop-log"></div>' +
      "</div>" +
      '<button id="cl-loop-fab">⏱ Loop</button>';
    document.body.appendChild(root);

    els.panel = root.querySelector("#cl-loop-panel");
    els.fab = root.querySelector("#cl-loop-fab");
    els.close = root.querySelector("#cl-loop-x");
    els.msg = root.querySelector("#cl-loop-msg");
    els.intervalVal = root.querySelector("#cl-loop-int");
    els.unit = root.querySelector("#cl-loop-unit");
    els.repeat = root.querySelector("#cl-loop-rep");
    els.startBtn = root.querySelector("#cl-loop-start");
    els.status = root.querySelector("#cl-loop-status");
    els.log = root.querySelector("#cl-loop-log");

    els.fab.addEventListener("click", function () {
      els.panel.classList.toggle("open");
    });
    els.close.addEventListener("click", function () {
      els.panel.classList.remove("open");
    });
    els.startBtn.addEventListener("click", function () {
      if (state.running) stop();
      else start();
    });
    ["input", "change"].forEach(function (ev) {
      [els.msg, els.intervalVal, els.unit, els.repeat].forEach(function (el) {
        el.addEventListener(ev, save);
      });
    });

    load();
    log("ready — composer " + (getEditor() ? "found ✓" : "not found yet"));
  }

  // Wait for the side panel app to mount before injecting UI.
  function init() {
    if (!document.body) {
      requestAnimationFrame(init);
      return;
    }
    buildUI();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
