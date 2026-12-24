"use client";

import { useState } from "react";
import { useMediaQuery } from "@/hooks/use-media-query";
import { Button } from "@/components/ui/button";
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from "@/components/ui/command";
import { Drawer, DrawerContent, DrawerTitle, DrawerTrigger } from "@/components/ui/drawer";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Currencies } from "@/lib/currencies";

export default function CurrencyComboBox({
  value, onChange, disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const currency = Currencies.find((currency) => currency.value === value);
  const trigger = (
    <Button type="button" variant="outline" className="w-full justify-start" disabled={disabled} aria-label="Account currency">
      {currency?.label ?? "Choose a currency"}
    </Button>
  );
  const options = (
    <Command>
      <CommandInput placeholder="Filter currency…" aria-label="Filter currency" />
      <CommandList>
        <CommandEmpty>No results found.</CommandEmpty>
        <CommandGroup>
          {Currencies.map(({ value, label }) => (
            <CommandItem key={value} value={`${value} ${label}`} onSelect={() => {
              onChange(value);
              setOpen(false);
            }}>
              {label}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );

  if (isDesktop) {
    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        <PopoverContent className="w-[200px] p-0" align="start">{options}</PopoverContent>
      </Popover>
    );
  }

  return (
    <Drawer open={open} onOpenChange={setOpen}>
      <DrawerTrigger asChild>{trigger}</DrawerTrigger>
      <DrawerContent aria-describedby={undefined}>
        <DrawerTitle className="px-4 pt-4 text-base font-medium">Account currency</DrawerTitle>
        <div className="mt-2 border-t">{options}</div>
      </DrawerContent>
    </Drawer>
  );
}
