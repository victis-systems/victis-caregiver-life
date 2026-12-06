/*
 * Victis Care core: small helpers shared by Doctor Visit Life and, later, Caregiver Life.
 * Plain browser JavaScript, no build step, no libraries. Everything here runs on the phone.
 */
(function (root) {
  "use strict";
  var VC = (root.VictisCare = root.VictisCare || {});

  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  function pad(n) { return (n < 10 ? "0" : "") + n; }

  /** A Date from an ISO string or a Date. */
  // A bare "YYYY-MM-DD" day is that local day: new Date("2026-12-06") would be midnight UTC, which west of London is
  // still the day before (a hand-off for Nov 6 to Dec 4 read "Nov 5 to Dec 3").
  function toDate(v) {
    if (v instanceof Date) return new Date(v.getTime());
    if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
      var p = v.split("-");
      return new Date(+p[0], +p[1] - 1, +p[2]);
    }
    return new Date(v);
  }

  /** The local calendar day as "YYYY-MM-DD". */
  function dayKey(v) {
    var d = toDate(v);
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }

  /** Midnight at the start of a local day, from "YYYY-MM-DD" or a date. */
  function startOfDay(v) {
    if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
      var p = v.split("-");
      return new Date(+p[0], +p[1] - 1, +p[2]);
    }
    var d = toDate(v);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  function addDays(v, n) {
    var d = startOfDay(v);
    d.setDate(d.getDate() + n);
    return d;
  }

  /** "Dec 4" (with the year when it isn't this year). */
  function fmtDate(v, now) {
    var d = toDate(v), n = now ? toDate(now) : new Date();
    return MONTHS[d.getMonth()] + " " + d.getDate() + (d.getFullYear() !== n.getFullYear() ? ", " + d.getFullYear() : "");
  }

  /** "Thu, Dec 4". */
  function fmtDay(v, now) { return DAYS[toDate(v).getDay()] + ", " + fmtDate(v, now); }

  /** "3:05 PM". */
  function fmtTime(v) {
    var d = toDate(v), h = d.getHours(), m = d.getMinutes();
    return ((h + 11) % 12 + 1) + ":" + pad(m) + (h < 12 ? " AM" : " PM");
  }

  /** "Nov 6 to Dec 4". */
  function fmtRange(from, to, now) { return fmtDate(from, now) + " to " + fmtDate(to, now); }

  /** The value for an <input type="datetime-local">. */
  function localInput(v) {
    var d = toDate(v);
    return dayKey(d) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function uid() {
    var a = new Uint8Array(8);
    if (root.crypto && root.crypto.getRandomValues) root.crypto.getRandomValues(a);
    else for (var i = 0; i < 8; i++) a[i] = Math.floor(Math.random() * 256);
    return Array.prototype.map.call(a, function (b) { return pad(b.toString(16)).slice(-2); }).join("");
  }

  function median(nums) {
    if (!nums.length) return null;
    var s = nums.slice().sort(function (a, b) { return a - b; }), m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : Math.round(((s[m - 1] + s[m]) / 2) * 10) / 10;
  }

  function round1(n) { return Math.round(n * 10) / 10; }

  function plural(n, one, many) { return n + " " + (n === 1 ? one : many || one + "s"); }

  VC.util = {
    dayKey: dayKey, startOfDay: startOfDay, addDays: addDays, fmtDate: fmtDate, fmtDay: fmtDay, fmtTime: fmtTime,
    fmtRange: fmtRange, localInput: localInput, esc: esc, uid: uid, median: median, round1: round1, plural: plural,
  };
})(typeof window !== "undefined" ? window : globalThis);
