"use client";

import { Globe, Link2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const URL_INPUT_ID = "import-url-input";
const URL_HINT_ID = "import-url-hint";
const URL_PLACEHOLDER = "https://api.example.com/openapi.json";

type UrlImportTabProps = {
  value: string;
  isFetching: boolean;
  maxSizeLabel: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
};

/** "URL" input for the import dialog: the server fetches the link, then the shared scanner detects the format. */
export function UrlImportTab({
  value,
  isFetching,
  maxSizeLabel,
  onChange,
  onSubmit,
}: UrlImportTabProps) {
  return (
    <div
      aria-busy={isFetching}
      className={cn(
        "flex min-h-[180px] flex-col justify-center gap-4 rounded-lg border p-4 transition-colors duration-200 sm:p-6",
        isFetching
          ? "border-theme-accent/40 bg-theme-accent/5"
          : "border-border bg-muted/20",
      )}
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted">
          <Globe
            className={cn(
              "h-4 w-4 transition-transform duration-300 motion-reduce:transition-none",
              isFetching
                ? "scale-110 text-theme-accent-text motion-safe:animate-pulse"
                : "text-muted-foreground",
            )}
            aria-hidden
          />
        </div>
        <div className="min-w-0 space-y-0.5">
          <label htmlFor={URL_INPUT_ID} className="text-sm font-medium">
            Import from a link
          </label>
          <p className="text-xs text-muted-foreground">
            A public OpenAPI, Swagger, Postman or Insomnia file.
          </p>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="relative">
          <Link2
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            id={URL_INPUT_ID}
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            aria-describedby={URL_HINT_ID}
            className="h-9 pl-8 font-mono text-xs md:text-xs"
            placeholder={URL_PLACEHOLDER}
            value={value}
            disabled={isFetching}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              onSubmit();
            }}
          />
        </div>
        <p id={URL_HINT_ID} className="text-xs text-muted-foreground">
          {isFetching
            ? "Fetching from the server…"
            : `Fetched by the Requestr server. Public hosts only, up to ${maxSizeLabel}.`}
        </p>
      </div>
    </div>
  );
}
