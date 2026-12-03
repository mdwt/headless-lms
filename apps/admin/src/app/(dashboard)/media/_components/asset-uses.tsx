"use client";

import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { useEffect, useState } from "react";

import { isRefusal, UNREACHABLE } from "@/lib/api/refusal";
import type { AssetUse } from "@/lib/api/types";

import { listAssetUsesAction } from "../actions";

type Item = NonNullable<AssetUse["item"]>;

const ITEM_LABEL: Record<Item["type"], string> = {
  course: "Course",
  download: "Download",
  community: "Community",
  event: "Event",
  space: "Space",
  activity: "Lesson",
  post: "Post",
};

const KIND_LABEL: Record<AssetUse["kind"], string> = {
  thumbnail: "thumbnail",
  file: "file",
  cover: "cover",
  background: "background",
  icon: "icon",
  body: "body",
  attachment: "attachment",
  profile_photo: "profile photo",
};

function hrefOf(item: Item): string | null {
  switch (item.type) {
    case "course":
      return `/courses/${item.id}`;
    case "download":
      return `/downloads/${item.id}`;
    case "community":
      return `/communities/${item.id}`;
    case "event":
      return `/events/${item.id}`;
    case "space":
      return item.parentId ? `/communities/${item.parentId}/spaces/${item.id}/settings` : null;
    case "activity":
      return item.parentId ? `/courses/${item.parentId}/content/${item.id}` : null;
    case "post":
      return null;
  }
}

function UseRow({ use }: { use: AssetUse }) {
  if (!use.item) {
    return (
      <li className="text-ink-2">
        {use.kind === "profile_photo" ? "A profile photo" : "A chat message"}
      </li>
    );
  }
  const href = hrefOf(use.item);
  const title = use.item.title.trim() || "Untitled";
  return (
    <li className="flex min-w-0 items-baseline gap-1.5">
      {href ? (
        <Link href={href} className="truncate text-ink underline underline-offset-2">
          {title}
        </Link>
      ) : (
        <span className="truncate text-ink">{title}</span>
      )}
      <span className="shrink-0 text-ink-3">
        {ITEM_LABEL[use.item.type]} {KIND_LABEL[use.kind]}
      </span>
    </li>
  );
}

export function AssetUses({ assetId }: { assetId: string }) {
  const [result, setResult] = useState<{
    assetId: string;
    uses: AssetUse[];
    error: string | null;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listAssetUsesAction(assetId)
      .then((res) => {
        if (cancelled) return;
        setResult(
          isRefusal(res)
            ? { assetId, uses: [], error: res.refused }
            : { assetId, uses: res, error: null },
        );
      })
      .catch((e: unknown) => {
        unstable_rethrow(e);
        if (cancelled) return;
        setResult({ assetId, uses: [], error: UNREACHABLE });
      });
    return () => {
      cancelled = true;
    };
  }, [assetId]);

  if (result?.assetId !== assetId) {
    return <span className="text-ink-4">Loading…</span>;
  }
  if (result.error) {
    return <span className="text-danger">{result.error}</span>;
  }
  if (result.uses.length === 0) {
    return <span className="text-ink-3">Not used anywhere</span>;
  }
  return (
    <ul role="list" className="flex flex-col gap-1">
      {result.uses.map((use, i) => (
        <UseRow key={`${use.kind}-${use.item?.id ?? i}`} use={use} />
      ))}
    </ul>
  );
}
