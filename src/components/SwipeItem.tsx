"use client";

import { useSyncExternalStore } from "react";
import { readSwipe, swipeResult, undoValues, type SwipeAction, type SwipeSide } from "@/lib/swipes";
import type { Item } from "@/lib/types";
import { useApp } from "./AppShell";
import SwipeRow, { type RowAction } from "./SwipeRow";

const noSubscribe = () => () => {};

/** A to-do that can be swiped either way. What each way does is chosen in Settings. */
export default function SwipeItem({ item, onChange, onEdit, children }: { item: Item; onChange: (values: Partial<Item>) => void | Promise<void>; onEdit: () => void; children: React.ReactNode }) {
  const { notify } = useApp();
  const right = useSyncExternalStore(noSubscribe, () => readSwipe("right"), () => "off" as SwipeAction);
  const left = useSyncExternalStore(noSubscribe, () => readSwipe("left"), () => "off" as SwipeAction);
  const side = (action: SwipeAction): RowAction | undefined => {
    const result = swipeResult(action, item);
    if (!result) return undefined;
    const { label, tone, values, said } = result;
    return {
      name: label, tone,
      run: () => {
        if (!values) return onEdit();
        if (said) notify(said, () => onChange(undoValues(item, values)));
        return onChange(values);
      },
    };
  };
  const actions: Record<SwipeSide, RowAction | undefined> = { right: side(right), left: side(left) };
  return <SwipeRow label={item.text} right={actions.right} left={actions.left} full>{children}</SwipeRow>;
}
