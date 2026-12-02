"use client";

import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { SettingRow, SettingsSection } from "@/components/forms/settings-section";
import { Switch } from "@/components/ui/switch";
import { isRefusal, UNREACHABLE } from "@/lib/api/refusal";
import type { SpaceSettings } from "@/lib/api/types";

import { updateSpaceAction } from "../../../../../actions";

const RULES: { key: keyof SpaceSettings; label: string; hint: string }[] = [
  {
    key: "requireReview",
    label: "Review before publishing",
    hint: "Hold members' posts until staff or a moderator approves them.",
  },
  { key: "comments", label: "Comments", hint: "Let members comment on posts." },
  { key: "reactions", label: "Reactions", hint: "Let members react to posts." },
];

export function PostRules({ spaceId, settings }: { spaceId: string; settings: SpaceSettings }) {
  const [value, setValue] = useState(settings);
  const [isPending, startTransition] = useTransition();

  function update(key: keyof SpaceSettings, checked: boolean) {
    const previous = value;
    setValue({ ...value, [key]: checked });
    startTransition(async () => {
      try {
        const space = await updateSpaceAction(spaceId, {
          settings: { [key]: checked },
        });
        if (isRefusal(space)) {
          toast.error("Couldn't save", { description: space.refused });
          setValue(previous);
          return;
        }
        setValue(space.settings);
      } catch (e) {
        unstable_rethrow(e);
        setValue(previous);
        toast.error("Couldn't save", { description: UNREACHABLE });
      }
    });
  }

  return (
    <SettingsSection title="Posts" description="The defaults for every post in this space.">
      {RULES.map(({ key, label, hint }) => (
        <SettingRow key={key} id={`space-${key}`} label={label} hint={hint}>
          <Switch
            id={`space-${key}`}
            checked={value[key]}
            disabled={isPending}
            onCheckedChange={(checked) => update(key, checked)}
          />
        </SettingRow>
      ))}
    </SettingsSection>
  );
}
