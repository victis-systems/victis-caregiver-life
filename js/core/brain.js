/*
 * Victis Care core: the optional AI block, through the Victis brain.
 *
 * Nothing here runs until the person taps a button that says what will be sent. The app works fully without it.
 * Calls: POST /api/key (a new anonymous AI key), GET /api/wallet (the balance), POST /api/wallet/redeem (add a block
 * code), POST /api/ai/{feature} (one AI answer), DELETE /api/key (remove the key), DELETE /api/ai/teach (delete what
 * this key taught the Victis AI). The key is a random string; it isn't tied to a name or an email.
 *
 * Help teach the Victis AI (Derek, 2026-12-06: "No free AI calls on any app unless they allow us to teach the brain with
 * it", "an opt-in is 3 cents. And it's a one-time opt-in."): a switch, off unless the person turns it on, kept only on
 * the phone (localStorage "victis.teachBrain" = "1"). Only then does an AI request carry teach: true, which lets the
 * brain keep the words sent and the reply up to a year under an anonymous id, and gives the key a one-time 3 cent free
 * start. Turning it off deletes what was taught; offline, "victis.teachForgetPending" keeps the delete for the next AI
 * call or app start. A feature the brain marks noTeach (Doctor Visit Life's, which shares this core) never teaches and
 * never gets the free start, whatever is sent; an app without the switch never sends teach.
 */
(function (root) {
  "use strict";
  var VC = (root.VictisCare = root.VictisCare || {});

  var BASE = "https://systems-api.victis.systems/api";
  var TEACH_KEY = "victis.teachBrain";
  var FORGET_KEY = "victis.teachForgetPending";

  /**
   * @param {{ settings: { aiKey: string, balance: number|null } }} holder object whose settings keep the key
   * @param {() => void} save
   * @param {typeof fetch} [fetcher]
   * @param {{ storage?: Storage, onGift?: () => void }} [opts] where the teach switch is kept (localStorage), and what
   *   to do the one time the free start is given
   */
  function create(holder, save, fetcher, opts) {
    var f = fetcher || (root.fetch ? root.fetch.bind(root) : null);
    opts = opts || {};
    var ls = opts.storage || (function () { try { return root.localStorage || null; } catch (e) { return null; } })();
    function lsGet(k) { try { return ls ? ls.getItem(k) : null; } catch (e) { return null; } }
    function lsSet(k, v) { try { if (!ls) return; if (v === null) ls.removeItem(k); else ls.setItem(k, v); } catch (e) { /* storage full or blocked */ } }

    function call(method, path, body) {
      var headers = {};
      if (holder.settings.aiKey) headers.Authorization = "Key " + holder.settings.aiKey;
      if (body !== undefined) headers["Content-Type"] = "application/json";
      if (!f) return Promise.resolve({ status: 0, body: { error: "This browser can't reach the AI server." } });
      return f(BASE + path, { method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body) }).then(
        function (res) {
          return res.text().then(function (t) {
            var j = null;
            try { j = t ? JSON.parse(t) : null; } catch (e) { j = null; }
            return { status: res.status, body: j || {} };
          });
        },
        function () { return { status: 0, body: { error: "Couldn't reach the AI server. Check your connection." } }; }
      );
    }

    function keep(balance) {
      if (typeof balance === "number") { holder.settings.balance = balance; save(); }
    }

    /** Keeps what the brain says of the one-time free start. True only on the answer that gave it. */
    function keepGift(body) {
      var g = body && body.teachGift;
      if (!g || typeof g !== "object") return false;
      holder.settings.teachGift = { given: !!g.given, creditsLeft: Number(g.creditsLeft) || 0, centsLeft: Number(g.centsLeft) || 0 };
      save();
      return g.givenNow === true;
    }

    /** Whether Help teach the Victis AI is on. Off unless the stored value is exactly "1". */
    function teachOn() { return lsGet(TEACH_KEY) === "1"; }
    function forgetPending() { return lsGet(FORGET_KEY) === "1"; }

    /** Deletes what this key taught. Resolves true when the server has done it (or there's nothing to delete). */
    function forgetTeaching() {
      if (!holder.settings.aiKey) { lsSet(FORGET_KEY, null); return Promise.resolve(true); }
      return call("DELETE", "/ai/teach").then(function (r) {
        var ok = (r.status >= 200 && r.status < 300) || r.status === 401 || r.status === 404;
        lsSet(FORGET_KEY, ok ? null : "1");
        return ok;
      });
    }
    /** A delete that couldn't reach the server before is tried again (before an AI call, and when the app starts). */
    function flushForget() { return forgetPending() ? forgetTeaching() : Promise.resolve(true); }

    /**
     * Turns the switch on (no server call) or off (deletes what was taught). Resolves
     * { on, deleted: true | false (offline, kept pending) | null (no key, so nothing was taught) }.
     */
    function setTeach(on) {
      if (on) { lsSet(TEACH_KEY, "1"); return Promise.resolve({ on: true, deleted: null }); }
      lsSet(TEACH_KEY, null);
      if (!holder.settings.aiKey) { lsSet(FORGET_KEY, null); return Promise.resolve({ on: false, deleted: null }); }
      return forgetTeaching().then(function (ok) { return { on: false, deleted: ok }; });
    }

    function ensureKey() {
      if (holder.settings.aiKey) return Promise.resolve(true);
      return call("POST", "/key").then(function (r) {
        if (r.status === 201 && r.body.key) {
          holder.settings.aiKey = r.body.key;
          holder.settings.balance = r.body.balance || 0;
          save();
          return true;
        }
        throw new Error(r.body.error || "Couldn't set up AI blocks.");
      });
    }

    function balance() {
      if (!holder.settings.aiKey) return Promise.resolve(null);
      return call("GET", "/wallet").then(function (r) {
        if (r.status === 200) { keep(r.body.balance); keepGift(r.body); return r.body.balance; }
        throw new Error(r.body.error || "Couldn't check the balance.");
      });
    }

    function redeem(code) {
      code = String(code || "").trim();
      if (!code) return Promise.reject(new Error("Type the block code first."));
      return ensureKey().then(function () { return call("POST", "/wallet/redeem", { code: code }); }).then(function (r) {
        if (r.status === 200) { keep(r.body.balance); return r.body.balance; }
        throw new Error(r.body.error || "That code didn't work.");
      });
    }

    /**
     * Asks one AI feature. Resolves { ok, reply, offTopic } or rejects with a plain sentence.
     * A 402 (out of credits) rejects with err.outOfCredits set (and err.teach when the request was teaching, so the
     * server's own words are shown). teach: true goes only when Help teach the Victis AI is on.
     */
    function ask(feature, input) {
      var teach = false;
      return ensureKey().then(flushForget).then(function () {
        var body = { input: input };
        teach = teachOn();
        if (teach) body.teach = true;
        return call("POST", "/ai/" + feature, body);
      }).then(function (r) {
        keep(r.body.balance);
        if (keepGift(r.body) && opts.onGift) { try { opts.onGift(); } catch (e) { /* only a thank-you */ } }
        if (r.status === 200) return { ok: !!r.body.ok, reply: String(r.body.reply || ""), offTopic: !!r.body.offTopic };
        var err = new Error(r.body.error || "The AI didn't answer. You weren't charged.");
        if (r.status === 402) err.outOfCredits = true;
        if (teach) err.teach = true;
        throw err;
      });
    }

    /** Deletes the AI key and its balance from the server, then from the phone. */
    function forget() {
      if (!holder.settings.aiKey) return Promise.resolve();
      return call("DELETE", "/key").then(function (r) {
        if (r.status !== 204 && r.status !== 200) throw new Error(r.body.error || "Couldn't remove the AI key.");
        holder.settings.aiKey = "";
        holder.settings.balance = null;
        holder.settings.teachGift = null;
        lsSet(FORGET_KEY, null); // deleting the key deletes what it taught too
        save();
      });
    }

    return {
      ensureKey: ensureKey, balance: balance, redeem: redeem, ask: ask, forget: forget, BASE: BASE,
      teachOn: teachOn, setTeach: setTeach, flushForget: flushForget, forgetPending: forgetPending,
    };
  }

  /** "12,300 credits" */
  function creditsText(n) { return Number(n).toLocaleString("en-US") + " credits"; }

  /** "Free start left: 2.5¢" while some of the one-time free start is left, else "". */
  function freeStartText(settings) {
    var g = settings && settings.teachGift;
    if (!g || !g.given || !(g.creditsLeft > 0)) return "";
    var c = Number(g.centsLeft);
    return "Free start left: " + (isFinite(c) ? Math.round(c * 10) / 10 : 0) + "¢";
  }

  VC.brain = { create: create, creditsText: creditsText, freeStartText: freeStartText, BASE: BASE, TEACH_KEY: TEACH_KEY, FORGET_KEY: FORGET_KEY };
})(typeof window !== "undefined" ? window : globalThis);
