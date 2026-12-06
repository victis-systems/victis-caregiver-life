/*
 * Victis Care core: the ICE (In Case of Emergency) card.
 *
 * The card lives on the phone. The person picks which lines show on the lock-screen picture, because anyone who
 * picks up the phone can read a lock screen. The picture is drawn here on a canvas; nothing is sent anywhere.
 */
(function (root) {
  "use strict";
  var VC = (root.VictisCare = root.VictisCare || {});
  var U = VC.util;

  /** Fields in the order they show. `lock` is whether the field is on the lock screen by default. */
  var FIELDS = [
    { key: "name", label: "Name", lock: true, max: 80 },
    { key: "dob", label: "Born", lock: false, max: 40 },
    { key: "blood", label: "Blood type", lock: true, max: 12 },
    { key: "allergies", label: "Allergies", lock: true, max: 300 },
    { key: "conditions", label: "Conditions", lock: true, max: 300 },
    { key: "meds", label: "Medicines", lock: true, max: 300 },
    { key: "devices", label: "Implants or devices", lock: true, max: 200 },
    { key: "language", label: "Language", lock: false, max: 60 },
    { key: "doctor", label: "Doctor", lock: false, max: 120 },
    { key: "notes", label: "Other notes", lock: false, max: 300 },
  ];
  var MAX_CONTACTS = 3;

  function blank() {
    var show = {};
    FIELDS.forEach(function (f) { show[f.key] = f.lock; });
    show.contacts = true;
    return { contacts: [], show: show };
  }

  /** Tidies a card from the form or a backup. */
  function clean(c) {
    c = c || {};
    var out = blank();
    FIELDS.forEach(function (f) {
      var v = String(c[f.key] == null ? "" : c[f.key]).trim().slice(0, f.max);
      if (v) out[f.key] = v;
    });
    (Array.isArray(c.contacts) ? c.contacts : []).slice(0, MAX_CONTACTS).forEach(function (k) {
      var name = String(k && k.name || "").trim().slice(0, 60), phone = String(k && k.phone || "").trim().slice(0, 30);
      if (name || phone) out.contacts.push({ name: name, relation: String(k.relation || "").trim().slice(0, 40), phone: phone });
    });
    if (c.show && typeof c.show === "object") Object.keys(out.show).forEach(function (k) { if (k in c.show) out.show[k] = !!c.show[k]; });
    return out;
  }

  function get(data, personId) { return clean(data.ice[personId]); }
  function set(data, personId, card) { data.ice[personId] = clean(card); return data.ice[personId]; }

  function isEmpty(card) {
    return !FIELDS.some(function (f) { return card[f.key]; }) && !card.contacts.length;
  }

  /** The lines of the card. With lockOnly, only those picked for the lock screen. */
  function lines(card, lockOnly) {
    var out = [];
    FIELDS.forEach(function (f) {
      if (card[f.key] && (!lockOnly || card.show[f.key])) out.push({ label: f.label, value: card[f.key] });
    });
    if (!lockOnly || card.show.contacts) {
      card.contacts.forEach(function (k) {
        out.push({ label: "Call" + (k.relation ? " (" + k.relation + ")" : ""), value: [k.name, k.phone].filter(Boolean).join("  ") });
      });
    }
    return out;
  }

  /** The card for the screen or a printout. */
  function html(card) {
    var e = U.esc;
    var ls = lines(card, false);
    if (!ls.length) return '<p class="soft">Nothing on the card yet.</p>';
    return '<div class="ice-card"><div class="ice-head">IN CASE OF EMERGENCY</div><dl>' + ls.map(function (l) {
      return "<dt>" + e(l.label) + "</dt><dd>" + e(l.value) + "</dd>";
    }).join("") + "</dl></div>";
  }

  /** Splits text into lines that fit `width` on the canvas. */
  function wrap(ctx, text, width) {
    var words = String(text).split(/\s+/), out = [], line = "";
    words.forEach(function (w) {
      var t = line ? line + " " + w : w;
      if (ctx.measureText(t).width <= width || !line) line = t;
      else { out.push(line); line = w; }
    });
    if (line) out.push(line);
    return out;
  }

  /**
   * Draws the lock-screen picture on `canvas` (sized to the phone's screen) and returns how many lines fit.
   * The top third is left plain so the clock and notifications don't cover the card.
   */
  function drawLockScreen(canvas, card, opts) {
    opts = opts || {};
    var w = canvas.width, h = canvas.height, ctx = canvas.getContext("2d");
    var bg = opts.background || "#0A0A0F";
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    var ls = lines(card, true);
    var pad = Math.round(w * 0.07), inner = w - pad * 4;
    var size = Math.round(w * 0.04), lab = Math.round(size * 0.72), gap = Math.round(size * 0.5);
    var font = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
    // Measure first, so the card can sit in the lower part of the screen.
    var rows = [];
    ls.forEach(function (l) {
      ctx.font = "600 " + size + "px " + font;
      rows.push({ label: l.label, lines: wrap(ctx, l.value, inner) });
    });
    var head = Math.round(size * 1.2);
    var height = pad + head + gap * 2;
    rows.forEach(function (r) { height += lab + 6 + r.lines.length * (size + 8) + gap; });
    height += pad - gap;
    var maxH = h * 0.62, fitted = rows.length;
    while (height > maxH && fitted > 1) {
      var r = rows[--fitted];
      height -= lab + 6 + r.lines.length * (size + 8) + gap;
    }
    var top = Math.max(Math.round(h * 0.34), h - height - Math.round(h * 0.12));
    ctx.fillStyle = "#FFFFFF";
    roundRect(ctx, pad, top, w - pad * 2, height, Math.round(w * 0.03));
    ctx.fill();
    ctx.fillStyle = "#B3261E";
    roundRect(ctx, pad, top, w - pad * 2, head + gap * 2, Math.round(w * 0.03));
    ctx.fill();
    ctx.fillRect(pad, top + head, w - pad * 2, gap * 2);
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 " + head + "px " + font;
    ctx.textBaseline = "top";
    ctx.fillText("IN CASE OF EMERGENCY", pad * 2, top + gap);
    var y = top + head + gap * 3;
    for (var i = 0; i < fitted; i++) {
      ctx.fillStyle = "#555555";
      ctx.font = "500 " + lab + "px " + font;
      ctx.fillText(rows[i].label.toUpperCase(), pad * 2, y);
      y += lab + 6;
      ctx.fillStyle = "#111111";
      ctx.font = "600 " + size + "px " + font;
      rows[i].lines.forEach(function (t) { ctx.fillText(t, pad * 2, y); y += size + 8; });
      y += gap;
    }
    return { shown: fitted, total: rows.length };
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  VC.ice = { FIELDS: FIELDS, MAX_CONTACTS: MAX_CONTACTS, blank: blank, clean: clean, get: get, set: set, isEmpty: isEmpty, lines: lines, html: html, drawLockScreen: drawLockScreen };
})(typeof window !== "undefined" ? window : globalThis);
