/*
 * Victis Care core: the hand-off sheet, written on the phone in plain code. No AI.
 *
 * build()  what the next family member needs to know about one person: what needs attention, the medicines with
 *          their times and when each was last given, what happened in the period, the next appointments, the notes,
 *          and the About card (allergies, conditions, doctor, who to call).
 * text()   the same as plain lines. With { anonymous: true } it holds no names at all (not the person's, not the
 *          family's), and no About card: that's exactly what the optional AI block sends.
 * html()   the printable sheet, with the QR codes that carry the log to the next phone when they're given.
 */
(function (root) {
  "use strict";
  var VC = (root.VictisCare = root.VictisCare || {});
  var U = VC.util, L = VC.log, C = VC.care, I = VC.ice;

  var TAG_WORDS = { eating: "Eating and drinking", sleep: "Sleep", pain: "Pain", fall: "Fall or injury", behavior: "Mood or behavior", bathroom: "Bathroom" };
  var MAX_NOTES = 30;

  /**
   * @param {object} data
   * @param {string} personId
   * @param {{ from: string, to: string, now?: Date, by?: string }} opts days as "YYYY-MM-DD"
   */
  function build(data, personId, opts) {
    var now = opts.now ? new Date(opts.now) : new Date();
    var sum = L.summarize(data, personId, opts.from, opts.to);
    var list = L.between(data, personId, opts.from, opts.to);
    var meds = C.medsOf(data, personId).map(function (m) {
      var inPeriod = list.filter(function (e) { return e.kind === "med" && e.medId === m.id; });
      return {
        med: m,
        last: C.lastGiven(data, m.id),
        given: inPeriod.filter(function (e) { return e.status === "given"; }).length,
        missed: inPeriod.filter(function (e) { return e.status === "missed"; }),
        refused: inPeriod.filter(function (e) { return e.status === "refused"; }),
      };
    });
    var oneOff = list.filter(function (e) { return e.kind === "med" && (!e.medId || !C.byId(data.meds, e.medId)); });
    var notes = list.filter(function (e) { return e.kind === "note"; });
    var important = notes.filter(function (e) { return e.important; });
    var appts = C.apptsOf(data, personId);
    var fromT = U.startOfDay(opts.from).getTime();
    return {
      name: C.personName(data, personId),
      personId: personId,
      from: opts.from, to: opts.to, now: now, by: opts.by || "",
      sum: sum,
      meds: meds,
      oneOff: oneOff,
      doses: C.dosesToday(data, personId, now),
      notes: notes,
      important: important,
      past: appts.filter(function (a) { var t = new Date(a.at).getTime(); return t >= fromT && t < now.getTime() - 3600000; }),
      next: C.upcoming(data, personId, now, 30),
      card: I.get(data, personId),
    };
  }

  function who(e, anonymous) { return !anonymous && e.by ? " by " + e.by : ""; }
  function medName(m) { return m.dose ? m.name + " " + m.dose : m.name; }
  function when(m) {
    if (m.asNeeded) return "Only when needed" + (m.minHours ? ", at least " + m.minHours + " hours apart" : "");
    return m.times.map(C.fmtClock).join(", ");
  }
  function lastWords(x, now, anonymous) {
    if (!x.last) return "not given yet";
    return U.fmtDay(x.last.at, now) + " " + U.fmtTime(x.last.at) + who(x.last, anonymous);
  }
  function apptLine(a, now, anonymous) {
    return U.fmtDay(a.at, now) + " " + U.fmtTime(a.at) + ": " + (anonymous ? "a doctor or clinic" : a.with) +
      (a.why ? " (" + a.why + ")" : "") + (!anonymous && a.where ? ", at " + a.where : "") + (!anonymous && a.ride ? ". Ride: " + a.ride : "");
  }

  /** What needs the next person's attention, as plain sentences. */
  function attention(h, anonymous) {
    var out = [], now = h.now;
    h.important.forEach(function (n) { out.push(U.fmtDay(n.at, now) + ": " + n.text + who(n, anonymous)); });
    h.meds.forEach(function (x) {
      if (x.refused.length) out.push(medName(x.med) + " was refused " + U.plural(x.refused.length, "time") + " (" + x.refused.map(function (e) { return U.fmtDate(e.at, now); }).join(", ") + ").");
      if (x.missed.length) out.push(medName(x.med) + " was missed " + U.plural(x.missed.length, "time") + " (" + x.missed.map(function (e) { return U.fmtDate(e.at, now); }).join(", ") + ").");
    });
    h.doses.forEach(function (d) {
      if (d.state === "late") out.push(medName(d.med) + " was due at " + C.fmtClock(d.time) + " today and isn't marked given.");
    });
    h.next.filter(function (a) { return new Date(a.at).getTime() - now.getTime() < 7 * 86400000; }).forEach(function (a) {
      out.push("Appointment " + apptLine(a, now, anonymous) + ".");
    });
    if (h.sum.questions.length) out.push(U.plural(h.sum.questions.length, "question") + " waiting for the next appointment.");
    return out;
  }

  function text(h, opts) {
    opts = opts || {};
    var anon = !!opts.anonymous, now = h.now, out = [];
    out.push("Hand-off covering " + U.fmtRange(h.from, h.to, now) + (anon || !h.by ? "" : ", from " + h.by) + ".");
    var att = attention(h, anon);
    if (att.length) { out.push("Needs attention:"); att.forEach(function (l) { out.push("- " + l); }); }
    if (h.meds.length) {
      out.push("Medicines:");
      h.meds.forEach(function (x) {
        var bits = [when(x.med), "last given " + lastWords(x, now, anon)];
        if (x.given) bits.push("given " + U.plural(x.given, "time") + " in this period");
        if (x.med.instructions) bits.push(x.med.instructions);
        out.push("- " + medName(x.med) + ": " + bits.join("; ") + ".");
      });
    }
    if (h.oneOff.length) {
      out.push("Other medicine doses:");
      h.oneOff.forEach(function (e) { out.push("- " + U.fmtDay(e.at, now) + " " + U.fmtTime(e.at) + ": " + (e.status === "given" ? "gave " : e.status + " ") + medName(e) + who(e, anon)); });
    }
    if (h.sum.symptoms.length) {
      out.push("Symptoms (0 to 10):");
      h.sum.symptoms.forEach(function (s) {
        out.push("- " + s.name + ": " + U.plural(s.days, "day") + ", usually " + s.usual + "/10, worst " + s.worst + "/10 on " + U.fmtDate(s.worstAt, now) + (s.trend ? ", " + s.trend : "") + ".");
      });
    }
    if (h.sum.mood) out.push("Mood: average " + h.sum.mood.avg + " of 5 over " + U.plural(h.sum.mood.count, "check-in") + ".");
    if (h.past.length) {
      out.push("Appointments in this period:");
      h.past.forEach(function (a) { out.push("- " + apptLine(a, now, anon) + (a.outcome ? ". How it went: " + a.outcome : a.done ? "." : ". Nothing written yet about how it went.")); });
    }
    if (h.next.length) {
      out.push("Coming up:");
      h.next.forEach(function (a) { out.push("- " + apptLine(a, now, anon)); });
    }
    if (h.sum.questions.length) {
      out.push("Questions for the next appointment:");
      h.sum.questions.forEach(function (q) { out.push("- " + q.text); });
    }
    var others = h.notes.filter(function (n) { return !n.important; }).slice(-MAX_NOTES);
    if (others.length) {
      out.push("Notes:");
      others.forEach(function (n) {
        out.push("- " + U.fmtDay(n.at, now) + (n.tag ? " [" + TAG_WORDS[n.tag] + "]" : "") + ": " + n.text + who(n, anon));
      });
    }
    if (!anon) {
      var c = h.card, basics = [];
      if (c.allergies) basics.push("Allergies: " + c.allergies);
      if (c.conditions) basics.push("Conditions: " + c.conditions);
      if (c.doctor) basics.push("Doctor: " + c.doctor);
      c.contacts.forEach(function (k) { basics.push("Call: " + [k.name, k.relation ? "(" + k.relation + ")" : "", k.phone].filter(Boolean).join(" ")); });
      if (basics.length) { out.push("About " + (h.name || "them") + ":"); basics.forEach(function (l) { out.push("- " + l); }); }
    }
    return out.join("\n");
  }

  /**
   * The printable sheet.
   * @param {object} h from build()
   * @param {{ codes?: string[], locked?: boolean, ai?: string, app?: string }} extra codes: SVG strings
   */
  function html(h, extra) {
    extra = extra || {};
    var e = U.esc, now = h.now, out = [];
    out.push('<article class="vc-summary vc-handoff">');
    out.push("<header><h1>Care hand-off" + (h.name ? ": " + e(h.name) : "") + "</h1>");
    out.push('<p class="vc-meta">' + [h.by ? "From " + e(h.by) : "", e(U.fmtDay(now, now)) + " " + e(U.fmtTime(now)), "Covers " + e(U.fmtRange(h.from, h.to, now))].filter(Boolean).join(" · ") + "</p></header>");
    var c = h.card;
    if (c.allergies || c.conditions) {
      out.push('<section class="vc-basics">' + (c.allergies ? "<p><b>Allergies:</b> " + e(c.allergies) + "</p>" : "<p><b>Allergies:</b> none written down</p>") +
        (c.conditions ? "<p><b>Conditions:</b> " + e(c.conditions) + "</p>" : "") + "</section>");
    }
    var att = attention(h, false);
    out.push('<section class="vc-att"><h2>Needs attention</h2>' + (att.length ? "<ul>" + att.map(function (l) { return "<li>" + e(l) + "</li>"; }).join("") + "</ul>" : "<p>Nothing flagged.</p>") + "</section>");
    if (extra.ai) {
      out.push('<section class="vc-ai"><h2>This week <small>(written by AI from the log; check it against the details below)</small></h2>' +
        extra.ai.split(/\n+/).map(function (l) { return "<p>" + e(l) + "</p>"; }).join("") + "</section>");
    }
    if (h.meds.length) {
      out.push('<section><h2>Medicines</h2><table><thead><tr><th>Medicine</th><th>When</th><th>Last given</th><th>This period</th></tr></thead><tbody>');
      h.meds.forEach(function (x) {
        var period = [x.given ? x.given + " given" : "", x.missed.length ? x.missed.length + " missed" : "", x.refused.length ? x.refused.length + " refused" : ""].filter(Boolean).join(", ") || "none logged";
        out.push("<tr><td><b>" + e(medName(x.med)) + "</b>" + (x.med.instructions ? '<br><span class="vc-small">' + e(x.med.instructions) + "</span>" : "") + "</td><td>" + e(when(x.med)) +
          "</td><td>" + e(lastWords(x, now, false)) + "</td><td>" + e(period) + "</td></tr>");
      });
      out.push("</tbody></table></section>");
    }
    if (h.doses.length) {
      out.push("<section><h2>Today's doses</h2><ul>" + h.doses.map(function (d) {
        var s = d.entry ? (d.state === "done" ? "given " + U.fmtTime(d.entry.at) + who(d.entry) : d.state + who(d.entry)) : d.state === "late" ? "NOT MARKED GIVEN" : "not yet";
        return "<li>" + e(C.fmtClock(d.time)) + " " + e(medName(d.med)) + ": " + e(s) + "</li>";
      }).join("") + "</ul></section>");
    }
    if (h.next.length) out.push("<section><h2>Coming up</h2><ul>" + h.next.map(function (a) { return "<li>" + e(apptLine(a, now, false)) + "</li>"; }).join("") + "</ul></section>");
    if (h.past.length) {
      out.push("<section><h2>Appointments in this period</h2><ul>" + h.past.map(function (a) {
        return "<li>" + e(apptLine(a, now, false)) + (a.outcome ? "<br>How it went: " + e(a.outcome) : "") + "</li>";
      }).join("") + "</ul></section>");
    }
    if (h.sum.symptoms.length || h.sum.mood) {
      out.push("<section><h2>Symptoms and mood</h2><ul>" + h.sum.symptoms.map(function (s) {
        return "<li>" + e(s.name) + ": " + U.plural(s.days, "day") + ", usually " + s.usual + "/10, worst " + s.worst + "/10 (" + e(U.fmtDate(s.worstAt, now)) + ")" + (s.trend ? ", " + e(s.trend) : "") + "</li>";
      }).join("") + (h.sum.mood ? "<li>Mood: average " + h.sum.mood.avg + " of 5 over " + U.plural(h.sum.mood.count, "check-in") + "</li>" : "") + "</ul></section>");
    }
    if (h.sum.questions.length) out.push('<section><h2>Questions for the next appointment</h2><ul class="vc-qs">' + h.sum.questions.map(function (q) { return "<li>☐ " + e(q.text) + "</li>"; }).join("") + "</ul></section>");
    var others = h.notes.filter(function (n) { return !n.important; }).slice(-MAX_NOTES);
    if (others.length) {
      out.push("<section><h2>Notes</h2><ul>" + others.map(function (n) {
        return "<li>" + e(U.fmtDay(n.at, now)) + (n.tag ? " · " + e(TAG_WORDS[n.tag]) : "") + ": " + e(n.text) + (n.by ? ' <span class="vc-small">(' + e(n.by) + ")</span>" : "") + "</li>";
      }).join("") + "</ul></section>");
    }
    if (c.doctor || c.contacts.length || c.notes) {
      out.push("<section><h2>Who to call</h2><ul>" + (c.doctor ? "<li>Doctor: " + e(c.doctor) + "</li>" : "") + c.contacts.map(function (k) {
        return "<li>" + e([k.name, k.relation ? "(" + k.relation + ")" : "", k.phone].filter(Boolean).join(" ")) + "</li>";
      }).join("") + (c.notes ? "<li>" + e(c.notes) + "</li>" : "") + "</ul></section>");
    }
    if (extra.codes && extra.codes.length) {
      out.push('<section class="vc-codes"><h2>Carry the log to another phone</h2><p>Open Caregiver Life, tap Hand off, then Receive, and scan ' +
        (extra.codes.length > 1 ? "all " + extra.codes.length + " codes in any order" : "this code") + "." +
        (extra.locked ? " The codes are locked: ask for the word." : " Anyone who scans these can read the log, so keep this sheet like a medical record.") + '</p><div class="vc-grid">' +
        extra.codes.map(function (svg, i) { return '<figure>' + svg + "<figcaption>" + (i + 1) + " of " + extra.codes.length + "</figcaption></figure>"; }).join("") + "</div></section>");
    }
    out.push("<footer>Made with " + e(extra.app || "Caregiver Life") + " from the family's care log. It records what the family noted; it isn't medical advice.</footer>");
    out.push("</article>");
    return out.join("");
  }

  var CSS = VC.summary.CSS +
    ".vc-handoff .vc-basics{background:#fff4e5;border:1px solid #f0c27a;border-radius:6px;padding:4px 10px;margin:8px 0}" +
    ".vc-handoff .vc-att{background:#fdecee;border:1px solid #f0a6b0;border-radius:6px;padding:2px 10px 6px;margin:8px 0}" +
    ".vc-handoff .vc-att h2{border:none;margin-top:6px}.vc-handoff .vc-small{color:#555;font-size:12px}" +
    ".vc-handoff .vc-grid{display:flex;flex-wrap:wrap;gap:12px}.vc-handoff figure{margin:0;width:170px;text-align:center;break-inside:avoid}" +
    ".vc-handoff figure svg{width:170px;height:170px;display:block}.vc-handoff figcaption{font-size:12px;color:#444}" +
    "@media print{.vc-handoff .vc-codes{break-before:auto}}";

  function documentHtml(h, extra) {
    return '<!doctype html><html><head><meta charset="utf-8"><title>Care hand-off</title><style>body{margin:0;background:#fff}' + CSS +
      "</style></head><body>" + html(h, extra) + "</body></html>";
  }

  VC.handoff = { build: build, text: text, html: html, documentHtml: documentHtml, attention: attention, CSS: CSS, TAG_WORDS: TAG_WORDS };
})(typeof window !== "undefined" ? window : globalThis);
