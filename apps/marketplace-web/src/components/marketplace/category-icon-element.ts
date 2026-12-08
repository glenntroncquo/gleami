import { categoryIconPaths, type CategoryIconKey } from "./category-icons";

/** The same path data powers Mapbox's DOM markers. */
export function createCategoryIconElement(key: CategoryIconKey): SVGSVGElement {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  for (const [name, value] of Object.entries({
    viewBox: "0 0 24 24",
    width: "20",
    height: "20",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.65",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
    focusable: "false",
  })) svg.setAttribute(name, value);
  for (const d of categoryIconPaths[key]) {
    const path = document.createElementNS(namespace, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
}
