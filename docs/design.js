// MuxPort design layer, original implementation of filtered patterns:
// rotating multicolour particle globe dispersing on scroll, kinetic
// headline words. Reduced motion and offscreen pause respected.
(function () {
  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Kinetic typography: split the signature headline into words that
  // rise in sequence. Text content is unchanged for screen readers via
  // aria-label on the parent.
  var lede = document.querySelector(".lede.kinetic");
  if (lede && !reduced) {
    var text = lede.textContent;
    lede.setAttribute("aria-label", text);
    lede.textContent = "";
    text.split(" ").forEach(function (word, i) {
      var span = document.createElement("span");
      span.className = "kw";
      span.setAttribute("aria-hidden", "true");
      span.style.animationDelay = (i * 45) + "ms";
      span.textContent = word;
      lede.appendChild(span);
      lede.appendChild(document.createTextNode(" "));
    });
  }

  // Particle globe in the masthead: signal-flag colours on dark ink,
  // slow rotation, disperses as the page scrolls.
  var canvas = document.getElementById("globe");
  if (!canvas) return;
  var ctx = canvas.getContext("2d");
  var colours = ["#ff4d2e", "#ffc400", "#19d99a", "#37c8ff", "#ff3d9a", "#7b2ff7"];
  var pts = [];
  var W = 0, H = 0, running = true, visible = true;

  function size() {
    var rect = canvas.parentElement.getBoundingClientRect();
    W = canvas.width = Math.max(320, Math.floor(rect.width));
    H = canvas.height = Math.max(160, Math.floor(rect.height));
    var count = W < 640 ? 150 : 300;
    pts = [];
    for (var i = 0; i < count; i++) {
      var t = i / count;
      var phi = Math.acos(1 - 2 * t);
      var theta = Math.PI * (1 + Math.sqrt(5)) * i;
      pts.push({ phi: phi, theta: theta, col: colours[i % colours.length] });
    }
  }
  size();
  window.addEventListener("resize", size);

  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (entries) {
      visible = entries[0].isIntersecting;
    }).observe(canvas);
  }
  document.addEventListener("visibilitychange", function () {
    running = !document.hidden;
  });

  function draw(now) {
    requestAnimationFrame(draw);
    if (!running || !visible) return;
    ctx.clearRect(0, 0, W, H);
    var scroll = Math.min(window.scrollY / 600, 1);
    var spread = 1 + scroll * 1.6;
    var fade = 1 - scroll * 0.75;
    var cx = W * 0.82, cy = H * 0.5;
    var R = Math.min(H * 0.62, 150) * spread;
    var rot = reduced ? 0.6 : now * 0.00012;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i];
      var x = Math.sin(p.phi) * Math.cos(p.theta + rot);
      var y = Math.cos(p.phi);
      var z = Math.sin(p.phi) * Math.sin(p.theta + rot);
      var scale = 0.72 + (z + 1) * 0.22;
      ctx.globalAlpha = Math.max(0.08, (0.35 + (z + 1) * 0.32) * fade);
      ctx.fillStyle = p.col;
      ctx.beginPath();
      ctx.arc(cx + x * R, cy + y * R * 0.82, 2.1 * scale, 0, 6.2832);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  requestAnimationFrame(draw);
})();
