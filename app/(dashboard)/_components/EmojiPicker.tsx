"use client";

import Picker from "@emoji-mart/react";
import data from "@emoji-mart/data";
import { useTheme } from "next-themes";

export default function EmojiPicker({ onSelect }: { onSelect: (icon: string) => void }) {
  const { resolvedTheme } = useTheme();
  return (
    <Picker
      data={data}
      theme={resolvedTheme}
      perLine={7}
      onEmojiSelect={(emoji: { native: string }) => onSelect(emoji.native)}
    />
  );
}
