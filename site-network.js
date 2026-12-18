(() => {
  const page = document.querySelector(".network-page");
  if (!page) return;
  const root = document.documentElement;
  if (page.classList.contains("station-page")) {
    const particles = localStorage.getItem("morse-live-station-particles");
    if (particles === "off" || particles === "subtle") root.dataset.stationParticles = particles;
  }

  const motion = window.matchMedia("(prefers-reduced-motion: no-preference)");
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) return;

  canvas.className = "network-canvas";
  canvas.setAttribute("aria-hidden", "true");
  page.prepend(canvas);

  let width = 0;
  let height = 0;
  let connectionRange = 0;
  let points = [];
  let frame = null;
  let previousTime = null;
  let elapsed = 0;
  const between = (min, max) => min + Math.random() * (max - min);

  function resize() {
    if (!page.classList.contains("network-animated")) return;
    const newWidth = canvas.clientWidth;
    const newHeight = canvas.clientHeight;
    if (!newWidth || !newHeight || (newWidth === width && newHeight === height)) return;
    width = newWidth;
    height = newHeight;

    const scale = Math.min(window.devicePixelRatio || 1, 1.5, 2100 / width, 1400 / height);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);

    const compact = width <= 720;
    connectionRange = Math.max(102, Math.min(150, width * .19));
    const count = Math.min(58, Math.max(28, Math.round(width * height / 22000)));
    points = Array.from({ length: count }, (_, index) => ({
      homeX: between(index < count * .72 ? .4 : .02, .99) * width,
      homeY: between(.01, compact && index < count / 3 ? .36 : .99) * height,
      travelX: between(.06, .17) * Math.min(width, 550),
      travelY: between(.07, .17) * Math.min(height, 500),
      phaseX: between(0, Math.PI * 2),
      phaseY: between(0, Math.PI * 2),
      speedX: between(.24, .52),
      speedY: between(.21, .5),
      radius: between(1.05, 2.15),
      hue: index % 4 === 0 ? "183, 166, 242" : "155, 190, 245"
    }));
  }

  function draw() {
    context.clearRect(0, 0, width, height);
    for (const point of points) {
      point.x = point.homeX + Math.sin(elapsed * point.speedX + point.phaseX) * point.travelX;
      point.y = point.homeY + Math.cos(elapsed * point.speedY + point.phaseY) * point.travelY;
      point.strength = .36 + .64 * Math.max(0, Math.min(1, point.x / width));
    }

    context.lineWidth = .85;
    context.strokeStyle = "#94b2ea";
    const rangeSquared = connectionRange ** 2;
    for (const [index, a] of points.entries()) {
      for (let next = index + 1; next < points.length; next += 1) {
        const b = points[next];
        const distanceSquared = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
        if (distanceSquared >= rangeSquared) continue;

        const proximity = 1 - distanceSquared / rangeSquared;
        context.globalAlpha = proximity ** 1.5 * .35 * Math.min(a.strength, b.strength);
        context.beginPath();
        context.moveTo(a.x, a.y);
        context.lineTo(b.x, b.y);
        context.stroke();
      }
    }

    for (const point of points) {
      context.fillStyle = `rgb(${point.hue})`;
      context.globalAlpha = .1 * point.strength;
      context.beginPath();
      context.arc(point.x, point.y, point.radius * 2.4, 0, Math.PI * 2);
      context.fill();
      context.globalAlpha = .65 * point.strength;
      context.beginPath();
      context.arc(point.x, point.y, point.radius, 0, Math.PI * 2);
      context.fill();
    }
    context.globalAlpha = 1;
  }

  function animate(now) {
    if (previousTime === null || now - previousTime >= 31) {
      if (previousTime !== null) elapsed += Math.min(now - previousTime, 70) / 1000;
      previousTime = now;
      draw();
    }
    frame = window.requestAnimationFrame(animate);
  }

  function stop() {
    if (frame !== null) window.cancelAnimationFrame(frame);
    frame = null;
    previousTime = null;
  }

  function updateMotion() {
    const active = motion.matches && root.dataset.stationBackground !== "contrast" && root.dataset.stationParticles !== "off";
    page.classList.toggle("network-animated", active);
    if (!active || document.hidden) {
      stop();
    } else if (frame === null) {
      resize();
      frame = window.requestAnimationFrame(animate);
    }
  }

  window.addEventListener("resize", resize);
  document.addEventListener("visibilitychange", updateMotion);
  window.addEventListener("pagehide", stop);
  window.addEventListener("pageshow", updateMotion);
  motion.addEventListener("change", updateMotion);
  new MutationObserver(updateMotion).observe(root, {
    attributes: true,
    attributeFilter: ["data-station-background", "data-station-particles"]
  });
  updateMotion();
})();
