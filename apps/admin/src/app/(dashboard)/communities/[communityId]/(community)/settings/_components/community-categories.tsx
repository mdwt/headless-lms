"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { CategoryListEditor } from "@/components/notification-categories/category-list-editor";
import type { CategorySpace } from "@/components/notification-categories/category-dialog";
import { appendPage, type OrderedPage } from "@/lib/api/ordered-page";
import type { NotificationCategoryList, NotificationTypeInfo } from "@/lib/api/types";

import {
  communitySpacesPageAction,
  replaceCommunityCategoriesAction,
  resetCommunityCategoriesAction,
} from "../../../../actions";

export function CommunityCategories({
  communityId,
  list,
  types,
  channels,
  spaces,
}: {
  communityId: string;
  list: NotificationCategoryList;
  types: NotificationTypeInfo[];
  channels: string[];
  spaces: OrderedPage<CategorySpace>;
}) {
  const [loaded, setLoaded] = useState(spaces);
  const [loading, startLoading] = useTransition();

  function load() {
    startLoading(async () => {
      try {
        const next = await communitySpacesPageAction(communityId, loaded.page + 1);
        setLoaded((current) =>
          appendPage(
            current,
            { ...next, rows: next.rows.map((space) => ({ id: space.id, name: space.name })) },
            (space) => space.id,
          ),
        );
      } catch (err) {
        toast.error("Couldn't load more spaces", { description: (err as Error).message });
      }
    });
  }

  return (
    <CategoryListEditor
      scope="community"
      list={list}
      types={types}
      channels={channels}
      spaces={loaded.rows}
      moreSpaces={loaded.more ? { loading, load } : null}
      save={(categories) => replaceCommunityCategoriesAction(communityId, categories)}
      reset={() => resetCommunityCategoriesAction(communityId)}
    />
  );
}
