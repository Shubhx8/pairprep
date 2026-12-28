(function () {
  var lightThemes = {
    light: true,
    "high-contrast-light": true,
    "github-light": true,
    "catppuccin-latte": true,
    "solarized-light": true,
  };
  var t = null;
  try {
    var rawBoot = localStorage.getItem("pairprep:appearance-boot");
    if (rawBoot) {
      var parsed = JSON.parse(rawBoot);
      if (parsed && typeof parsed.theme === "string") {
        if (parsed.theme === "system") {
          t =
            window.matchMedia &&
            window.matchMedia("(prefers-color-scheme: light)").matches
              ? "light"
              : "dark";
        } else {
          t = Object.prototype.hasOwnProperty.call(lightThemes, parsed.theme)
            ? "light"
            : "dark";
        }
      }
    }
  } catch (e) {
    // ignore storage errors
  }
  if (t !== "light" && t !== "dark") {
    try {
      var pp = localStorage.getItem("pp-theme") || localStorage.getItem("pairprep_theme");
      if (pp === "light" || pp === "dark") t = pp;
    } catch (e) {
      // ignore storage errors
    }
  }
  if (t !== "light" && t !== "dark") {
    t = "dark";
  }
  document.documentElement.setAttribute("data-theme", t);
})();
