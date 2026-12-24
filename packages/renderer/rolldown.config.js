import { packageConfig } from "../../rolldown.shared.js";
import { domStyles } from "./dom-stylex.js";

const config = packageConfig(import.meta.dirname);
export default { ...config, plugins: [domStyles()] };
