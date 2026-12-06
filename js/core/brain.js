/*
 * Victis Care core: the optional AI block, through the Victis brain.
 *
 * Nothing here runs until the person taps a button that says what will be sent. The app works fully without it.
 * Calls: POST /api/key (a new anonymous AI key), GET /api/wallet (the balance), POST /api/wallet/redeem (add a block
 * code), POST /api/ai/{feature} (one AI answer), DELETE /api/key (remove the key). The key is a random string; it isn't tied to a name or an email.
 */
(function (root) {
  "use strict";
  var VC = (root.VictisCare = root.VictisCare || {});

  var BASE = "https://systems-api.victis.systems/api";

  /**
   * @param {{ settings: { aiKey: string, balance: number|null } }} holder object whose settings keep the key
   * @param {() => void} save
   * @param {typeof fetch} [fetcher]
   */
  function create(holder, save, fetcher) {
    var f = fetcher || (root.fetch ? root.fetch.bind(root) : null);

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
        if (r.status === 200) { keep(r.body.balance); return r.body.balance; }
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
     * A 402 (out of credits) rejects with err.outOfCredits set.
     */
    function ask(feature, input) {
      return ensureKey().then(function () { return call("POST", "/ai/" + feature, { input: input }); }).then(function (r) {
        keep(r.body.balance);
        if (r.status === 200) return { ok: !!r.body.ok, reply: String(r.body.reply || ""), offTopic: !!r.body.offTopic };
        var err = new Error(r.body.error || "The AI didn't answer. You weren't charged.");
        if (r.status === 402) err.outOfCredits = true;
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
        save();
      });
    }

    return { ensureKey: ensureKey, balance: balance, redeem: redeem, ask: ask, forget: forget, BASE: BASE };
  }

  /** "12,300 credits" */
  function creditsText(n) { return Number(n).toLocaleString("en-US") + " credits"; }

  VC.brain = { create: create, creditsText: creditsText, BASE: BASE };
})(typeof window !== "undefined" ? window : globalThis);
