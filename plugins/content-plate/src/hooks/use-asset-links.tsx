"use client";

import { createContext, useContext, type ReactNode } from "react";

import type { AssetLink, AssetUrls } from "@headless-lms/editor";

const AssetLinksContext = createContext<AssetUrls>({});

export function AssetLinksProvider({
  assetUrls,
  children,
}: {
  assetUrls: AssetUrls;
  children: ReactNode;
}) {
  return <AssetLinksContext.Provider value={assetUrls}>{children}</AssetLinksContext.Provider>;
}

export function useAssetLink(assetId: string | undefined): AssetLink | undefined {
  const links = useContext(AssetLinksContext);
  return assetId === undefined ? undefined : links[assetId];
}
