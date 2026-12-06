/*
 * Victis Care core: the one-page visit summary, built on the phone from the log. Plain code, no AI.
 *
 * text()  the summary as plain lines. This is also exactly what the optional AI block sends to the brain, so the
 *         person can read every word before it goes. It never holds their name, birth date, contacts or doctor.
 * html()  the printable page, for the printer, a PDF, or showing the screen at the visit.
 */
(function (root) {
  "use strict";
  var VC = (root.VictisCare = root.VictisCare || {});
  var U = VC.util, L = VC.log;

  var MAX_NOTES = 6;

  function trendWords(t) {
    return t === "worse" ? "worse in the second half" : t === "better" ? "better in the second half" : t === "about the same" ? "about the same throughout" : "";
  }

  function symptomLine(s, now) {
    var parts = ["logged " + U.plural(s.count, "time") + " on " + U.plural(s.days, "day")];
    parts.push("usually " + s.usual + "/10, worst " + s.worst + "/10 on " + U.fmtDate(s.worstAt, now));
    var tw = trendWords(s.trend);
    if (tw) parts.push(tw);
    return s.name + ": " + parts.join("; ") + ".";
  }

  function medLine(m, now) {
    var t = (m.dose ? m.name + " " + m.dose : m.name) + ": ";
    var bits = [];
    if (m.taken) bits.push("taken " + U.plural(m.taken, "time"));
    if (m.missed) bits.push("missed " + U.plural(m.missed, "time") + " (" + m.missedDays.map(function (d) { return U.fmtDate(d, now); }).join(", ") + ")");
    if (m.refused) bits.push("refused " + U.plural(m.refused, "time") + " (" + m.refusedDays.map(function (d) { return U.fmtDate(d, now); }).join(", ") + ")");
    return t + bits.join("; ") + ".";
  }

  function moodLine(mo, now) {
    var t = U.plural(mo.count, "check-in") + ", average " + mo.avg + " of 5 (1 is very low, 5 is very good)";
    if (mo.lowDays.length) t += "; low on " + mo.lowDays.slice(0, 8).map(function (d) { return U.fmtDate(d, now); }).join(", ");
    return t + ".";
  }

  /**
   * @param {object} data the store's data
   * @param {string} personId
   * @param {{ from: string, to: string, now?: Date }} opts days as "YYYY-MM-DD"
   */
  function build(data, personId, opts) {
    var now = opts.now || new Date();
    return { sum: L.summarize(data, personId, opts.from, opts.to), from: opts.from, to: opts.to, now: now };
  }

  /** Plain lines: what the log shows. Nothing that names the person. */
  function text(b) {
    var s = b.sum, now = b.now, out = [];
    out.push("Period: " + U.fmtRange(b.from, b.to, now) + ". Logged on " + U.plural(s.days, "day") + ".");
    if (s.symptoms.length) {
      out.push("Symptoms (severity 0 to 10):");
      s.symptoms.forEach(function (x) {
        out.push("- " + symptomLine(x, now));
        x.notes.slice(-2).forEach(function (n) { out.push("  " + U.fmtDate(n.at, now) + " note: " + n.note); });
      });
    } else out.push("Symptoms: none logged.");
    if (s.mood) out.push("Mood: " + moodLine(s.mood, now));
    if (s.meds.length) {
      out.push("Medicines marked taken or missed:");
      s.meds.forEach(function (m) { out.push("- " + medLine(m, now)); });
    }
    if (s.questions.length) {
      out.push("My questions:");
      s.questions.forEach(function (q) { out.push("- " + q.text); });
    }
    if (s.notes.length) {
      out.push("My notes:");
      s.notes.slice(-MAX_NOTES).forEach(function (n) { out.push("- " + U.fmtDate(n.at, now) + ": " + n.text); });
    }
    return out.join("\n");
  }

  /**
   * The printable page.
   * @param {object} b from build()
   * @param {{ name?, dob?, allergies?, conditions?, meds?: Array<{name,dose}>, visitDate?, doctor?, reason?, ai?, app? }} extra
   */
  // Doctor Visit Life writes as the patient ("My questions"). Caregiver Life writes as the family (voice "they").
  var WORDS = {
    me: { why: "Why I'm here", qs: "My questions", notes: "My notes", take: "I take:", from: "from my own log. It records what I noted" },
    they: { why: "Why we're here", qs: "Questions to ask", notes: "Notes from the family", take: "Takes:", from: "from the family's care log. It records what we noted" },
  };

  function html(b, extra) {
    extra = extra || {};
    var s = b.sum, now = b.now, e = U.esc, h = [], W = WORDS[extra.voice] || WORDS.me;
    h.push('<article class="vc-summary">');
    h.push('<header><h1>Visit summary</h1><p class="vc-who">' +
      [extra.name ? e(extra.name) : "", extra.dob ? "Born " + e(extra.dob) : ""].filter(Boolean).join(" · ") + "</p>");
    h.push('<p class="vc-meta">' + [
      extra.visitDate ? "Visit: " + e(U.fmtDay(extra.visitDate, now)) : "",
      extra.doctor ? "With: " + e(extra.doctor) : "",
      "Log: " + e(U.fmtRange(b.from, b.to, now)) + " (" + U.plural(s.days, "day") + " logged)",
    ].filter(Boolean).join(" · ") + "</p></header>");
    if (extra.reason) h.push("<section><h2>" + e(W.why) + "</h2><p>" + e(extra.reason) + "</p></section>");
    if (extra.ai) {
      h.push('<section class="vc-ai"><h2>Summary <small>(written by AI from the log; check it against the details below)</small></h2>' +
        extra.ai.split(/\n+/).map(function (l) { return "<p>" + e(l) + "</p>"; }).join("") + "</section>");
    }
    h.push("<section><h2>Symptoms</h2>");
    if (s.symptoms.length) {
      h.push('<table><thead><tr><th>Symptom</th><th>Days</th><th>Usual</th><th>Worst</th><th>Trend</th></tr></thead><tbody>');
      s.symptoms.forEach(function (x) {
        h.push("<tr><td>" + e(x.name) + "</td><td>" + x.days + "</td><td>" + x.usual + "/10</td><td>" + x.worst + "/10 (" +
          e(U.fmtDate(x.worstAt, now)) + ")</td><td>" + e(x.trend || "") + "</td></tr>");
      });
      h.push("</tbody></table>");
      var sn = [];
      s.symptoms.forEach(function (x) { x.notes.slice(-2).forEach(function (n) { sn.push(x.name + ", " + U.fmtDate(n.at, now) + ": " + n.note); }); });
      if (sn.length) h.push('<ul class="vc-notes">' + sn.slice(0, MAX_NOTES).map(function (l) { return "<li>" + e(l) + "</li>"; }).join("") + "</ul>");
    } else h.push("<p>None logged.</p>");
    h.push("</section>");
    if (s.mood) h.push("<section><h2>Mood</h2><p>" + e(moodLine(s.mood, now)) + "</p></section>");
    var meds = extra.meds || [];
    if (meds.length || s.meds.length) {
      h.push("<section><h2>Medicines</h2>");
      if (meds.length) h.push("<p><b>" + e(W.take) + "</b> " + meds.map(function (m) { return e(m.dose ? m.name + " " + m.dose : m.name); }).join("; ") + "</p>");
      if (s.meds.length) h.push("<ul>" + s.meds.map(function (m) { return "<li>" + e(medLine(m, now)) + "</li>"; }).join("") + "</ul>");
      h.push("</section>");
    }
    if (extra.allergies || extra.conditions) {
      h.push("<section><h2>Health basics</h2>" +
        (extra.allergies ? "<p><b>Allergies:</b> " + e(extra.allergies) + "</p>" : "") +
        (extra.conditions ? "<p><b>Conditions:</b> " + e(extra.conditions) + "</p>" : "") + "</section>");
    }
    if (s.questions.length) {
      h.push('<section><h2>' + e(W.qs) + '</h2><ul class="vc-qs">' + s.questions.map(function (q) {
        return "<li>☐ " + e(q.text) + "</li>";
      }).join("") + "</ul></section>");
    }
    if (s.notes.length) {
      h.push("<section><h2>" + e(W.notes) + "</h2><ul>" + s.notes.slice(-MAX_NOTES).map(function (n) {
        return "<li>" + e(U.fmtDate(n.at, now)) + ": " + e(n.text) + "</li>";
      }).join("") + "</ul></section>");
    }
    h.push('<footer>Made with ' + e(extra.app || "Doctor Visit Life") + " on " + e(U.fmtDate(now, now)) +
      " " + W.from + "; it isn't a diagnosis.</footer>");
    h.push("</article>");
    return h.join("");
  }

  /** The page's own styles, shared by the screen preview, the printout and the PDF. */
  var CSS =
    ".vc-summary{font:14px/1.45 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:#111;background:#fff;padding:24px;max-width:760px;margin:0 auto}" +
    ".vc-summary h1{font-size:22px;margin:0}.vc-summary h2{font-size:15px;margin:14px 0 4px;border-bottom:1px solid #ccc;padding-bottom:2px}" +
    ".vc-summary h2 small{font-weight:normal;color:#555;font-size:12px}" +
    ".vc-summary p{margin:4px 0}.vc-summary ul{margin:4px 0;padding-left:20px}.vc-summary .vc-qs{list-style:none;padding-left:4px}" +
    ".vc-summary table{border-collapse:collapse;width:100%;font-size:13px}.vc-summary th,.vc-summary td{text-align:left;border-bottom:1px solid #e3e3e3;padding:3px 6px 3px 0}" +
    ".vc-summary .vc-who{font-size:16px;font-weight:600}.vc-summary .vc-meta{color:#444}.vc-summary .vc-ai{background:#f3f6fa;padding:4px 10px;border-radius:6px}" +
    ".vc-summary .vc-notes{color:#333;font-size:13px}.vc-summary footer{margin-top:14px;color:#666;font-size:11px}" +
    "@media print{.vc-summary{padding:0}@page{margin:14mm}}";

  /** A whole HTML document of the page, for the Android printer or a saved file. */
  function documentHtml(b, extra) {
    return '<!doctype html><html><head><meta charset="utf-8"><title>Visit summary</title><style>body{margin:0;background:#fff}' + CSS +
      "</style></head><body>" + html(b, extra) + "</body></html>";
  }

  VC.summary = { build: build, text: text, html: html, documentHtml: documentHtml, CSS: CSS };
})(typeof window !== "undefined" ? window : globalThis);
