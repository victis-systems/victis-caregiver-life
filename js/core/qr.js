/*
 * Victis Care core: drawing QR codes and reading them with the camera, all on the phone.
 *
 * Drawing uses qrcode-generator (MIT, lib/qrcode.js) and reading uses jsQR (Apache-2.0, lib/jsQR.js). Both are plain
 * JavaScript copied from npm by scripts/vendor-libs.mjs, so nothing is loaded from the internet and nothing from Google
 * is used: no ML Kit, no Play services barcode scanner.
 */
(function (root) {
  "use strict";
  var VC = (root.VictisCare = root.VictisCare || {});

  function make(text) {
    if (typeof root.qrcode !== "function") throw new Error("The QR code maker didn't load.");
    var q = root.qrcode(0, "M");
    q.addData(text, "Byte");
    q.make();
    return q;
  }

  /** Draws a QR code on a canvas, black on white with a quiet zone, as big as fits in `px`. */
  function draw(canvas, text, px) {
    var q = make(text), n = q.getModuleCount(), quiet = 4;
    var scale = Math.max(2, Math.floor((px || 320) / (n + quiet * 2)));
    var size = (n + quiet * 2) * scale;
    canvas.width = size;
    canvas.height = size;
    var c = canvas.getContext && canvas.getContext("2d");
    if (!c) throw new Error("no-canvas");
    c.fillStyle = "#fff";
    c.fillRect(0, 0, size, size);
    c.fillStyle = "#000";
    for (var r = 0; r < n; r++) for (var col = 0; col < n; col++) if (q.isDark(r, col)) c.fillRect((col + quiet) * scale, (r + quiet) * scale, scale, scale);
    return { modules: n, size: size };
  }

  /** The QR code as an SVG string, for the printed sheet (sharp at any size, works with scripts off). */
  function svg(text, label) {
    var q = make(text), n = q.getModuleCount(), quiet = 4, size = n + quiet * 2, d = [];
    for (var r = 0; r < n; r++) for (var col = 0; col < n; col++) if (q.isDark(r, col)) d.push("M" + (col + quiet) + " " + (r + quiet) + "h1v1h-1z");
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + " " + size + '" shape-rendering="crispEdges" role="img" aria-label="' +
      String(label || "QR code").replace(/[<>&"]/g, "") + '"><rect width="' + size + '" height="' + size + '" fill="#fff"/><path fill="#000" d="' + d.join("") + '"/></svg>';
  }

  /** Reads one QR code from RGBA pixels. Null when there isn't one. */
  function readPixels(rgba, w, h) {
    if (typeof root.jsQR !== "function") throw new Error("The QR code reader didn't load.");
    var r = root.jsQR(rgba, w, h, { inversionAttempts: "attemptBoth" });
    return r ? r.data : null;
  }

  /** Reads a QR code from a picture file (a photo of the sheet, or a screenshot). Resolves the text or null. */
  function readImageFile(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file), img = new root.Image();
      img.onload = function () {
        try {
          var max = 1600, s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
          var w = Math.max(1, Math.round(img.naturalWidth * s)), h = Math.max(1, Math.round(img.naturalHeight * s));
          var c = root.document.createElement("canvas");
          c.width = w; c.height = h;
          var x = c.getContext("2d");
          x.drawImage(img, 0, 0, w, h);
          resolve(readPixels(x.getImageData(0, 0, w, h).data, w, h));
        } catch (e) { reject(e); } finally { URL.revokeObjectURL(url); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("That picture couldn't be opened.")); };
      img.src = url;
    });
  }

  /**
   * Reads QR codes from the camera until stop() is called. Calls onText for every code it reads (the same code
   * can come many times; the caller keeps track). Resolves the scanner once the camera is on.
   */
  function startCamera(video, onText) {
    var md = root.navigator && root.navigator.mediaDevices;
    if (!md || !md.getUserMedia) return Promise.reject(new Error("This device can't use a camera here. Use \"Scan from a picture\" instead."));
    var stream = null, stopped = false, timer = null;
    var canvas = root.document.createElement("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true });
    function tick() {
      if (stopped) return;
      if (video.readyState >= 2 && video.videoWidth) {
        var s = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
        var w = Math.round(video.videoWidth * s), h = Math.round(video.videoHeight * s);
        if (canvas.width !== w) { canvas.width = w; canvas.height = h; }
        ctx.drawImage(video, 0, 0, w, h);
        var t = null;
        try { t = readPixels(ctx.getImageData(0, 0, w, h).data, w, h); } catch (e) { t = null; }
        if (t) onText(t);
      }
      timer = setTimeout(tick, 120);
    }
    var api = {
      stop: function () {
        stopped = true;
        clearTimeout(timer);
        if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
        try { video.srcObject = null; } catch (e) { /* already gone */ }
      },
    };
    return md.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }).then(function (s) {
      stream = s;
      if (stopped) { s.getTracks().forEach(function (t) { t.stop(); }); return api; }
      video.setAttribute("playsinline", "");
      video.muted = true;
      video.srcObject = s;
      var played = video.play();
      if (played && played.catch) played.catch(function () {});
      tick();
      return api;
    }, function (err) {
      var name = err && err.name;
      throw new Error(name === "NotAllowedError" || name === "SecurityError"
        ? "The camera isn't allowed. Allow it in your phone's settings for Caregiver Life, or use \"Scan from a picture\"."
        : name === "NotFoundError" ? "No camera was found. Use \"Scan from a picture\" or open a hand-off file." : "The camera couldn't start. Use \"Scan from a picture\" instead.");
    });
  }

  VC.qr = { draw: draw, svg: svg, readPixels: readPixels, readImageFile: readImageFile, startCamera: startCamera };
})(typeof window !== "undefined" ? window : globalThis);
