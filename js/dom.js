const NS = "http://www.w3.org/2000/svg";

export function el(tag, attrs, children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value == null || value === false) continue;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = value;
      else if (key === "hidden") node.hidden = !!value;
      else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
      else if (key === "disabled") node.disabled = !!value;
      else node.setAttribute(key, value === true ? "" : String(value));
    }
  }
  append(node, children);
  return node;
}

export function append(node, children) {
  for (const child of [].concat(children || [])) {
    if (child == null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function clear(node) {
  node.replaceChildren();
  return node;
}

export function svgIcon(name) {
  const paths = {
    mic: ["M12 14a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3z", "M19 11a7 7 0 0 1-14 0", "M12 18v3", "M8 21h8"],
    book: ["M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5z", "M4 5.5A2.5 2.5 0 0 1 6.5 8H20"],
    home: ["M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1z"],
    more: ["M6 7h12", "M6 12h12", "M6 17h8"],
    people: ["M9 11a3 3 0 1 0-3-3 3 3 0 0 0 3 3z", "M17 11a2.5 2.5 0 1 0-2.5-2.5A2.5 2.5 0 0 0 17 11z", "M3.5 19a5.5 5.5 0 0 1 11 0", "M14 19a4.5 4.5 0 0 1 6.5-4"],
    plus: ["M12 5v14", "M5 12h14"],
    back: ["M15 5 8 12l7 7"],
  };
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon");
  for (const d of paths[name] || []) {
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
}

export function brandMark() {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 48 48");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("brand-mark");
  const rect = document.createElementNS(NS, "rect");
  rect.setAttribute("x", "3");
  rect.setAttribute("y", "6");
  rect.setAttribute("width", "42");
  rect.setAttribute("height", "36");
  rect.setAttribute("rx", "8");
  rect.setAttribute("fill", "#6E2B22");
  const left = document.createElementNS(NS, "path");
  left.setAttribute("d", "M14 14h8.5a6 6 0 0 1 6 6v14H16a4 4 0 0 1-4-4V16a2 2 0 0 1 2-2z");
  left.setAttribute("fill", "#FBF6EE");
  const right = document.createElementNS(NS, "path");
  right.setAttribute("d", "M24.5 16H33a3 3 0 0 1 3 3v15H28a5 5 0 0 1-5-5V16z");
  right.setAttribute("fill", "#F3E7D6");
  const spine = document.createElementNS(NS, "path");
  spine.setAttribute("d", "M24 15.5v18");
  spine.setAttribute("stroke", "#6E2B22");
  spine.setAttribute("stroke-width", "1.6");
  svg.append(rect, left, right, spine);
  return svg;
}

export function field(label, control) {
  return el("label", { class: "field" }, [el("span", { class: "field-label", text: label }), control]);
}

export function progressBlock(label, done, total) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  const bar = el("div", { class: "bar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(total), "aria-valuenow": String(done) });
  const fill = el("span");
  fill.style.width = `${pct}%`;
  if (done > 0) fill.style.minWidth = "16px";
  bar.append(fill);
  return el("div", { class: "progress" }, [
    el("div", { class: "progress-row" }, [el("span", { text: label }), el("strong", { text: `${done} van ${total}` })]),
    bar,
  ]);
}
