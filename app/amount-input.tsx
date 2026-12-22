"use client";

import { useState } from "react";
import { parseAmountInput } from "../lib/amount-input";

export default function AmountInput({ value, onChange, onType }: { onType?: () => void; value: number | null; onChange: (cents: number | null) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  return <input type="text" inputMode="decimal" maxLength={12}
    value={typed ?? (value === null ? "" : (value / 100).toFixed(2))}
    onChange={(event) => {
      const input = event.currentTarget;
      const text = input.value;
      onType?.();
      setTyped(text);
      const amount = parseAmountInput(text);
      input.setCustomValidity(amount === undefined ? "請輸入 0 至 100,000 的金額，最多兩位小數。" : "");
      if (amount !== undefined) onChange(amount);
    }}
    onBlur={(event) => {
      if (parseAmountInput(event.currentTarget.value) !== undefined) setTyped(null);
    }}
  />;
}
