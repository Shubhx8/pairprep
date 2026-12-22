/* global window, document */
(function () {
  try {
    var raw = window.localStorage.getItem("pairprep:appearance-boot");
    var data = raw ? JSON.parse(raw) : null;
    var theme = data && typeof data.theme === "string" ? data.theme : "dark";
    var uiScale =
      data &&
      typeof data.uiScale === "number" &&
      data.uiScale >= 80 &&
      data.uiScale <= 150
        ? data.uiScale
        : 100;

    var validThemes = {
      dark: "dark",
      "high-contrast-dark": "dark",
      "one-dark-pro": "dark",
      dracula: "dark",
      "github-dark": "dark",
      "tokyo-night": "dark",
      "catppuccin-mocha": "dark",
      nord: "dark",
      "solarized-dark": "dark",
      light: "light",
      "high-contrast-light": "light",
      "github-light": "light",
      "catppuccin-latte": "light",
      "solarized-light": "light",
    };

    var resolved = theme;
    if (theme === "system") {
      var prefersDark =
        window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
      resolved = prefersDark ? "dark" : "light";
    }

    if (!Object.prototype.hasOwnProperty.call(validThemes, resolved)) {
      resolved = "dark";
    }

    var polarity = validThemes[resolved];
    var root = document.documentElement;
    root.setAttribute("data-theme", resolved);
    root.setAttribute("data-theme-polarity", polarity);
    root.style.colorScheme = polarity;
    if (uiScale !== 100) {
      root.style.fontSize = (uiScale / 100) * 16 + "px";
    }
  } catch {
    // Fallback safely to default dark theme from CSS :root
  }

  try {
    // Fallback client-side route guard: noindex, nofollow on sensitive app paths
    var path = window.location.pathname;
    if (
      path.indexOf("/r/") === 0 ||
      path === "/dashboard" ||
      path.indexOf("/dashboard/") === 0
    ) {
      var meta = document.createElement("meta");
      meta.name = "robots";
      meta.content = "noindex, nofollow";
      document.head.appendChild(meta);
    }
  } catch {
    // Ignore if document.head is unavailable
  }
})();
