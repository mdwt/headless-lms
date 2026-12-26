import { BaseTogglePlugin } from "@platejs/toggle";
import { createSlatePlugin } from "platejs";

import { TOGGLE_GROUP } from "../../toggle-groups";
import { ToggleElementStatic, ToggleGroupElementStatic } from "../../ui/toggle-node-static";

export const BaseToggleKit = [
  BaseTogglePlugin.withComponent(ToggleElementStatic),
  createSlatePlugin({ key: TOGGLE_GROUP, node: { isElement: true } }).withComponent(
    ToggleGroupElementStatic,
  ),
];
