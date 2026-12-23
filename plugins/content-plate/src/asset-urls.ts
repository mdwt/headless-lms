import { KEYS } from "platejs";

import type { AssetUrls } from "@headless-lms/editor";

type Node = Record<string, unknown> & { children?: unknown };

function mapNodes<T>(nodes: T[], at: (node: Node) => Node): T[] {
  return nodes.map((node) => {
    if (typeof node !== "object" || node === null) {
      return node;
    }
    const mapped = at(node as Node);
    return (
      Array.isArray(mapped.children)
        ? { ...mapped, children: mapNodes(mapped.children, at) }
        : mapped
    ) as T;
  });
}

function withoutLink({
  url: _url,
  delivery: _delivery,
  downloadUrl: _downloadUrl,
  ...node
}: Node): Node {
  return node;
}

export function withAssetUrls<T>(nodes: T[], assetUrls: AssetUrls): T[] {
  return mapNodes(nodes, (node) => {
    if (typeof node.assetId !== "string") {
      return node;
    }
    const link = assetUrls[node.assetId];
    if (!link) {
      return withoutLink(node);
    }
    return {
      ...withoutLink(node),
      url: link.url,
      delivery: link.delivery,
      ...(node.type === KEYS.file ? { downloadUrl: link.downloadUrl } : {}),
    };
  });
}

export function withoutAssetUrls<T>(nodes: T[]): T[] {
  return mapNodes(nodes, (node) => (typeof node.assetId === "string" ? withoutLink(node) : node));
}
