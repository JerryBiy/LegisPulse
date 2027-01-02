// BrowserRouter has no framework route manifest for Link prefetch. Load the
// same lazy module on intent, without mounting the form or starting a query.
function preloadLegivo() {
  void import("@/pages/Legivo").catch(() => {});
}

export const legivoIntent = {onPointerEnter:preloadLegivo, onFocus:preloadLegivo};
