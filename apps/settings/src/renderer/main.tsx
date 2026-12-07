import React from "react";
import { createRoot } from "react-dom/client";
import "@shared/ui/ui.css";
import "./styles.css";
import { App } from "./App";

const container = document.getElementById("root");
if (!container) throw new Error("Settings root element missing");

createRoot(container).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
