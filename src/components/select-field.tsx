"use client";
/**
 * ==========================================================
 * MODUL       : src/components/select-field.tsx
 * KLASIFIKASI : UI
 * TUJUAN      : Pengganti <select> HTML bawaan dengan shadcn Select (Radix) memakai API sederhana
 *               berbasis array opsi — agar seluruh dropdown aplikasi seragam (tema, glass, dark mode).
 * DIPANGGIL   : form & filter di app/(app)/* dan components/* (lihat grep "SelectField")
 * MEMANGGIL   : components/ui/select (shadcn)
 * DATA MASUK  : options [{ value, label }], value/defaultValue (string; "" = kosong)
 * DATA KELUAR : onValueChange(string) — "" bila opsi kosong dipilih; input hidden `name` untuk form GET/POST
 * RISIKO      : Radix Select MELARANG item bernilai "" (runtime error). Nilai kosong dipetakan ke sentinel
 *               EMPTY di dalam komponen ini; pemanggil TIDAK PERNAH melihat sentinel tersebut.
 * ==========================================================
 */
import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

// Sentinel internal untuk nilai "" (lihat RISIKO di header). Diawali "__" agar tidak bentrok dengan id cuid/enum.
const EMPTY = "__empty__";
const toRadix = (v: string) => (v === "" ? EMPTY : v);
const fromRadix = (v: string) => (v === EMPTY ? "" : v);

export type SelectOption = { value: string; label: ReactNode; disabled?: boolean };

type Props = {
  options: SelectOption[];
  /** Mode terkontrol. Bila tidak diisi, komponen menyimpan state sendiri dari `defaultValue`. */
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Label opsi kosong (mis. "Semua user", "—"). Bila diisi, opsi bernilai "" ditambahkan paling atas. */
  emptyLabel?: ReactNode;
  placeholder?: string;
  /** Nama field form. Dirender sebagai <input type="hidden"> berisi nilai ASLI (bukan sentinel),
   *  sehingga form GET (filter server component) & FormData tetap menerima "" untuk kosong. */
  name?: string;
  id?: string;
  size?: "sm" | "default";
  className?: string;
  disabled?: boolean;
  invalid?: boolean;
  "aria-label"?: string;
  onBlur?: () => void;
};

export function SelectField({ options, value, defaultValue = "", onValueChange, emptyLabel, placeholder, name, id, size, className, disabled, invalid, onBlur, ...rest }: Props) {
  const [inner, setInner] = useState(defaultValue);
  const current = value ?? inner;
  return (
    <>
      <Select
        value={current === "" && emptyLabel === undefined ? undefined : toRadix(current)}
        onValueChange={(v) => {
          const real = fromRadix(v);
          if (value === undefined) setInner(real);
          onValueChange?.(real);
        }}
        onOpenChange={(open) => !open && onBlur?.()}
        disabled={disabled}
      >
        <SelectTrigger id={id} size={size} aria-label={rest["aria-label"]} aria-invalid={invalid || undefined} className={cn("w-full", className)}>
          <SelectValue placeholder={placeholder ?? "— pilih —"} />
        </SelectTrigger>
        <SelectContent>
          {emptyLabel !== undefined && <SelectItem value={EMPTY}>{emptyLabel}</SelectItem>}
          {options.map((o) => (
            <SelectItem key={o.value} value={toRadix(o.value)} disabled={o.disabled}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {name && <input type="hidden" name={name} value={current} />}
    </>
  );
}

/** Helper: Record<kode, label> (mis. PRIORITY_LABEL) → SelectOption[]. */
export const optionsFrom = (rec: Record<string, string>, exclude: string[] = []): SelectOption[] =>
  Object.entries(rec)
    .filter(([k]) => !exclude.includes(k))
    .map(([value, label]) => ({ value, label }));
