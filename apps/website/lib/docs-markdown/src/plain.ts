const fencePattern = /^\s*(```|~~~)/;
const linkPattern = /\]\((\/(?!\/)[^)\s]*)\)/g;
const widgetPattern = /^<([A-Z]\w*)\s*\/>$/;

function outsideFences(body: string, change: (line: string) => string) {
  let fenced = false;
  return body
    .split("\n")
    .map((line) => {
      if (fencePattern.test(line)) {
        fenced = !fenced;
        return line;
      }
      return fenced ? line : change(line);
    })
    .join("\n");
}

export function absoluteLinks(body: string, siteUrl: string) {
  return outsideFences(body, (line) =>
    line.replace(linkPattern, (_, path: string) => `](${siteUrl}${path})`),
  );
}

export function widgetNotes(body: string, pageUrl: string) {
  return outsideFences(body, (line) =>
    widgetPattern.test(line) ? `This part of the page is interactive: ${pageUrl}` : line,
  );
}
