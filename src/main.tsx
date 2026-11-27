import ReactDOM from "react-dom/client";
import App from "./App";
import "@fontsource-variable/inter";
import "@fontsource-variable/roboto-flex";
import "./index.css";
import "./themes.css";
import { initPlatform } from "./lib/platform";

initPlatform();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(<App />);

