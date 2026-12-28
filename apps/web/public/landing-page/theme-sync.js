(function () {
  var origin = window.location.origin;

  function sendTheme() {
    var theme = document.documentElement.getAttribute("data-theme");
    if (theme !== "light" && theme !== "dark") return;
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: "pairprep:landing-theme", theme: theme }, origin);
    }
  }

  var observer = new MutationObserver(function (mutations) {
    for (var i = 0; i < mutations.length; i++) {
      if (mutations[i].attributeName === "data-theme") {
        sendTheme();
        break;
      }
    }
  });
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });

  window.addEventListener("message", function (event) {
    if (event.origin !== origin) return;
    var data = event.data;
    if (!data || data.type !== "pairprep:set-theme") return;
    if (data.theme !== "light" && data.theme !== "dark") return;
    try {
      localStorage.setItem("pp-theme", data.theme);
    } catch (e) {
      // ignore storage errors
    }
    if (document.documentElement.getAttribute("data-theme") !== data.theme) {
      document.documentElement.setAttribute("data-theme", data.theme);
    }
  });
})();
