const svg = (paths: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.33" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;

export const COCKPIT_ICON_SVG = svg(
  `<path d="M4.82 15.51A7.33 7.33 0 1 1 15.18 15.51"/><path d="M10.94 9.39 13.3 7.03"/><circle cx="10" cy="10.33" r="1"/>`,
);

export const PANEL_ICON_SVG = svg(
  `<rect x="2.67" y="3.33" width="14.67" height="13.33" rx="2.67"/><path d="M9.33 3.33v13.33"/><path d="M11.67 13v-2.67M14.67 13V7.33"/>`,
);
