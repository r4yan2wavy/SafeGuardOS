import React from "react";
import { createRoot } from "react-dom/client";
import "@shared/ui/ui.css";
import "./styles.css";
import { App } from "./App";

document.documentElement.dataset.theme = "dark";

const root = document.getElementById("root");
if (!root) throw new Error("Missing renderer root");

createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
