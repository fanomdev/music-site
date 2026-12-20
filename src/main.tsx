import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "glisse/styles.css";
import "./styles/base.css";
import "./styles/views.css";
import "./styles/now.css";
import App from "./App";
import { store } from "./state/store";

async function boot(): Promise<void> {
  try {
    await store.init();
  } catch (error) {
    console.error("[Side B] startup failed", error);
  }
  const container = document.getElementById("root");
  if (!container) return;
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );

  // Offline-first: register the service worker in production builds only, so dev hot reload stays untouched.
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch((error) => console.warn("[Side B] service worker not registered", error));
    });
  }
}

void boot();
