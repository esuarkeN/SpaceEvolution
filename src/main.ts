import "./styles.css";
import { startApplication } from "./app/bootstrap/startApplication";

const root = document.querySelector<HTMLDivElement>("#app");

if (!root) {
  throw new Error("Application root was not found.");
}

void startApplication(root);
