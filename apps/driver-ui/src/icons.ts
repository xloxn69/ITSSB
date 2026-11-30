/** Local vector marks: no icon-font request or network dependency. */
export type IconName = "bus" | "play" | "pin" | "qr" | "students" | "home" | "route" | "device" | "driver" | "wifi" | "cloud" | "messages" | "settings";
const paths: Record<IconName, string[]> = {
  wifi: ["M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M8 16a6 6 0 0 1 8 0M12 20h.01"],
  cloud: ["M6 19h12a4 4 0 0 0 1-8 7 7 0 0 0-14-1 5 5 0 0 0 1 9Z"],
  messages: ["M21 11a9 9 0 0 1-9 9H4l-3 2 2-6a9 9 0 1 1 18-5ZM8 11h.01M12 11h.01M16 11h.01"],
  settings: ["M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8ZM9 2h6l1 3 3 1 3 3v6l-3 3-3 1-1 3H9l-1-3-3-1-3-3V9l3-3 3-1 1-3Z"],
  bus: ["M5 17V6c0-2 2-3 7-3s7 1 7 3v11H5Z", "M5 11h14M8 6h8M8 15h.01M16 15h.01M7 17v3M17 17v3M3 7v5M21 7v5"],
  play: ["m8 4 13 8-13 8V4Z"],
  pin: ["M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"],
  qr: ["M3 3h6v6H3ZM15 3h6v6h-6ZM3 15h6v6H3ZM15 15h2v2h-2ZM20 14v3M14 20h3v-3M20 20h1v1"],
  students: ["M15 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM6 21v-3a6 6 0 0 1 12 0v3M3 8a2 2 0 0 1 0 4M21 8a2 2 0 0 0 0 4M1 20v-3a3 3 0 0 1 3-3M23 20v-3a3 3 0 0 0-3-3"],
  home: ["m3 11 9-8 9 8M5 10v11h5v-7h4v7h5V10"],
  route: ["m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2V5ZM9 3v16M15 5v16"],
  device: ["M4 3h16v14H4ZM8 21h8M12 17v4M8 8h8M8 12h5"],
  driver: ["M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 22v-3a8 8 0 0 1 16 0v3"],
};
export function icon(name: IconName): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", `icon icon-${name}`);
  svg.setAttribute("fill", "none"); svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8"); svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round"); svg.setAttribute("aria-hidden", "true");
  for (const d of paths[name]) { const p = document.createElementNS(ns, "path"); p.setAttribute("d", d); svg.append(p); }
  if (name === "play" || name === "home") { svg.setAttribute("fill", "currentColor"); svg.setAttribute("stroke-width", "1"); }
  if (name === "pin") { svg.setAttribute("fill", "currentColor"); svg.setAttribute("fill-rule", "evenodd"); svg.setAttribute("stroke", "none"); }
  if (name === "students") {
    svg.replaceChildren(); svg.setAttribute("fill", "currentColor"); svg.setAttribute("stroke", "none");
    for (const d of ["M12 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8M4 5a3 3 0 1 1 0 6 3 3 0 0 1 0-6M20 5a3 3 0 1 1 0 6 3 3 0 0 1 0-6M5 22v-4a7 7 0 0 1 14 0v4ZM0 20v-3a5 5 0 0 1 5-5h1a9 9 0 0 0-3 8ZM24 20h-3a9 9 0 0 0-3-8h1a5 5 0 0 1 5 5Z"]) { const p = document.createElementNS(ns, "path"); p.setAttribute("d", d); svg.append(p); }
  }
  return svg;
}
