export function hostOf(domain: string): string {
  return URL.canParse(domain) ? new URL(domain).host : domain;
}
