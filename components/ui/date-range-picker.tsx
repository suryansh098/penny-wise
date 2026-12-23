"use client";

import { useState } from "react";
import { isValid, parseISO, subMonths } from "date-fns";
import { CalendarDays, Check, ChevronDown, ChevronUp } from "lucide-react";
import { useMediaQuery } from "@/hooks/use-media-query";
import { CalendarRange, calendarDate, datePresets } from "@/lib/dates";
import { OverviewQuerySchema } from "@/schema/overview";
import { Button } from "./button";
import { Calendar } from "./calendar";
import { Input } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";

function displayDate(date: string) {
  return parseISO(date).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function DateRangePicker({
  range,
  onUpdate,
}: {
  range: CalendarRange;
  onUpdate: (range: CalendarRange) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(range);
  const [error, setError] = useState("");
  const smallScreen = useMediaQuery("(max-width: 1023px)");
  const presets = datePresets(new Date());
  const selectedPreset = presets.find(({ range }) => range.from === draft.from && range.to === draft.to);
  const from = parseISO(draft.from);
  const to = parseISO(draft.to);

  function changeDraft(next: CalendarRange) {
    setDraft(next);
    setError("");
  }

  function apply() {
    if (!draft.from || !draft.to) {
      setError("Choose both a start and an end date.");
      return;
    }
    const result = OverviewQuerySchema.safeParse(draft);
    if (!result.success) {
      setError(result.error.issues[0].message);
      return;
    }
    onUpdate(draft);
    setOpen(false);
  }

  return (
    <Popover modal open={open} onOpenChange={(next) => {
      if (next) changeDraft(range);
      setOpen(next);
    }}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          aria-label={`Date range, ${displayDate(range.from)} to ${displayDate(range.to)}`}
          className="h-auto min-h-11 w-full justify-between whitespace-normal px-3 text-left sm:w-auto md:min-h-9"
        >
          <CalendarDays aria-hidden="true" />
          <span>{displayDate(range.from)} – {displayDate(range.to)}</span>
          {open ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[var(--radix-popover-content-available-height)] w-auto max-w-[calc(100vw-1rem)] overflow-auto overscroll-contain p-2">
        <div className="flex gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center justify-center gap-2 p-2">
              {(["from", "to"] as const).map((endpoint) => (
                <Input
                  key={endpoint}
                  aria-label={endpoint === "from" ? "Start date" : "End date"}
                  type="date"
                  value={draft[endpoint]}
                  onChange={(event) => changeDraft({ ...draft, [endpoint]: event.target.value })}
                  className="w-auto max-w-full"
                />
              ))}
            </div>
            {smallScreen && (
              <Select value={selectedPreset?.label ?? ""} onValueChange={(label) => {
                const preset = presets.find((preset) => preset.label === label);
                if (preset) changeDraft(preset.range);
              }}>
                <SelectTrigger aria-label="Date range preset" className="mx-auto mb-2 h-11 w-44">
                  <SelectValue placeholder="Choose a preset" />
                </SelectTrigger>
                <SelectContent>
                  {presets.map(({ label }) => <SelectItem key={label} value={label}>{label}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            <Calendar
              mode="range"
              selected={{ from: isValid(from) ? from : undefined, to: isValid(to) ? to : undefined }}
              onSelect={(value) => changeDraft({
                from: value?.from ? calendarDate(value.from) : "",
                to: value?.to ? calendarDate(value.to) : "",
              })}
              numberOfMonths={smallScreen ? 1 : 2}
              defaultMonth={isValid(from) ? from : subMonths(new Date(), smallScreen ? 0 : 1)}
            />
          </div>
          {!smallScreen && (
            <div className="flex flex-col items-end gap-1 p-2">
              {presets.map(({ label, range }) => (
                <Button key={label} variant="ghost" aria-pressed={selectedPreset?.label === label} onClick={() => changeDraft(range)}>
                  {selectedPreset?.label === label && <Check aria-hidden="true" />}
                  {label}
                </Button>
              ))}
            </div>
          )}
        </div>
        {error && <p role="alert" className="px-2 text-sm font-medium">{error}</p>}
        <div className="flex justify-end gap-2 p-2">
          <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={apply}>Update</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
