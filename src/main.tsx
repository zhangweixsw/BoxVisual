import RenderBoundary from "./RenderBoundary";
import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./style.css";
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <RenderBoundary>
      <App />
    </RenderBoundary>
  </React.StrictMode>,
);
