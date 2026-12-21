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

    var resolved = theme;
    if (theme === "system") {
      var prefersDark =
        window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
      resolved = prefersDark ? "dark" : "light";
    }

    var lightThemes = {
      light: true,
      "high-contrast-light": true,
      "github-light": true,
      "catppuccin-latte": true,
      "solarized-light": true,
    };

    var polarity = lightThemes[resolved] ? "light" : "dark";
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
})();
