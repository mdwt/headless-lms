import type { AssetLink, AssetUrls } from "@headless-lms/editor";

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

function withoutLink({ url: _url, delivery: _delivery, status: _status, ...node }: Node): Node {
  return node;
}

export function linkProps({ url, delivery, status }: AssetLink) {
  return {
    ...(url !== null && delivery !== null && { url, delivery }),
    ...(status !== undefined && status !== "ready" && { status }),
  };
}

export function withAssetUrls<T>(nodes: T[], assetUrls: AssetUrls): T[] {
  return mapNodes(nodes, (node) => {
    if (typeof node.assetId !== "string") {
      return node;
    }
    const link = assetUrls[node.assetId];
    return link ? { ...withoutLink(node), ...linkProps(link) } : withoutLink(node);
  });
}

export function withoutAssetUrls<T>(nodes: T[]): T[] {
  return mapNodes(nodes, (node) => (typeof node.assetId === "string" ? withoutLink(node) : node));
}
