"use client";

import CurrencyComboBox from "@/components/CurrencyComboBox";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { UpdateUserCurrency } from "./_actions/userSettings";

export default function CurrencySetup() {
  const [currency, setCurrency] = useState("INR");
  const [error, setError] = useState("");
  const queryClient = useQueryClient();
  const router = useRouter();
  const save = useMutation({
    mutationFn: UpdateUserCurrency,
    onSuccess: (result) => {
      if (result.error) {
        setError(result.error);
        return;
      }
      queryClient.setQueryData(["userSettings"], result.settings);
      router.replace("/");
    },
    onError: () => setError("Could not save your currency. Try again."),
  });

  return (
    <form className="w-full space-y-4" onSubmit={(event) => {
      event.preventDefault();
      if (save.isPending) return;
      setError("");
      save.mutate(currency);
    }}>
      <Card>
        <CardHeader>
          <CardTitle>Currency</CardTitle>
          <CardDescription>You can change your currency until you record your first transaction or save a budget limit.</CardDescription>
        </CardHeader>
        <CardContent><CurrencyComboBox value={currency} onChange={setCurrency} disabled={save.isPending} /></CardContent>
      </Card>
      {error && <p role="alert" className="text-sm">{error}</p>}
      <Button className="w-full" type="submit" disabled={save.isPending}>
        {save.isPending ? "Saving…" : "Continue to dashboard"}
      </Button>
    </form>
  );
}
