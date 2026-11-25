import React from "react";
import ReactDOM from "react-dom/client";
import App from "@/App.jsx";
import { editorReady } from "@/gameix/editor";
import "@/index.css";

// Render only after the editor bridge is ready, so Studio can observe the game from its first frame.
editorReady.then(() => {
  ReactDOM.createRoot(document.getElementById("root")).render(<App />);
});