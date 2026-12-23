import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Root element #root not found");
}

const root = createRoot(rootEl);
if (location.pathname === "/lab") {
  document.title = "Rehearsal Lab · Demo Twin";
  void import("./lab/Lab").then(({ Lab }) =>
    root.render(
      <StrictMode>
        <Lab />
      </StrictMode>
    )
  );
} else {
  void Promise.all([import("./App"), import("./styles.css")]).then(([{ App }]) =>
    root.render(
      <StrictMode>
        <App />
      </StrictMode>
    )
  );
}
