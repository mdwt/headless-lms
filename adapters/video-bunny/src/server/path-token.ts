import { createHmac } from "node:crypto";

export function signPath(tokenKey: string, path: string, expires: number): string {
  const token = createHmac("sha256", tokenKey)
    .update(`${path}${expires}token_path=${path}`)
    .digest("base64url");
  return `HS256-${token}`;
}
