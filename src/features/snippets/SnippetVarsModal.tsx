import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { SnippetRecord } from "@/types/snippet";

export interface SnippetVarSpec {
  name: string;
  defaultValue?: string;
  options?: string[];
}

const VAR_REGEX = /\{\{\s*([a-zA-Z0-9_]+)(?:\s*([|=])\s*([^}]+))?\s*\}\}/g;

export function extractSnippetVars(command: string): SnippetVarSpec[] {
  const matches = command.matchAll(VAR_REGEX);
  const byName = new Map<string, SnippetVarSpec>();
  for (const m of matches) {
    const name = m[1];
    if (byName.has(name)) continue;
    const sep = m[2];
    const extra = m[3]?.trim();
    if (sep === "|" && extra) {
      const options = extra
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      byName.set(name, { name, options, defaultValue: options[0] ?? "" });
    } else if (sep === "=" && extra !== undefined) {
      byName.set(name, { name, defaultValue: extra });
    } else {
      byName.set(name, { name });
    }
  }
  return Array.from(byName.values());
}

export function interpolateSnippet(
  command: string,
  values: Record<string, string>
): string {
  return command.replace(VAR_REGEX, (_, key: string) => values[key] ?? "");
}

interface SnippetVarsModalProps {
  snippet: SnippetRecord | null;
  variables: SnippetVarSpec[];
  onClose: () => void;
  onExecute: (resolvedCommand: string) => void;
}

export function SnippetVarsModal({
  snippet,
  variables,
  onClose,
  onExecute,
}: SnippetVarsModalProps) {
  const [values, setValues] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!snippet) return;
    const init: Record<string, string> = {};
    for (const v of variables) {
      init[v.name] = v.defaultValue ?? "";
    }
    setValues(init);
  }, [snippet, variables]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!snippet) return;
    onExecute(interpolateSnippet(snippet.command, values));
    onClose();
  };

  return (
    <Dialog
      open={Boolean(snippet)}
      onOpenChange={(isOpen) => !isOpen && onClose()}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Run Snippet — {snippet?.name}</DialogTitle>
          <DialogDescription>
            Provide values for the template variables before executing.
          </DialogDescription>
        </DialogHeader>
        <form
          id="snippet-vars-form"
          className="grid gap-3 py-2"
          onSubmit={handleSubmit}
        >
          {variables.map((v) => (
            <div key={v.name} className="grid gap-1.5">
              <Label htmlFor={`var-${v.name}`}>{v.name}</Label>
              {v.options && v.options.length > 0 ? (
                <Select
                  value={values[v.name] ?? v.options[0]}
                  onValueChange={(val) =>
                    setValues((prev) => ({ ...prev, [v.name]: val }))
                  }
                >
                  <SelectTrigger id={`var-${v.name}`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {v.options.map((opt) => (
                      <SelectItem key={opt} value={opt}>
                        {opt}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  id={`var-${v.name}`}
                  value={values[v.name] ?? ""}
                  onChange={(e) =>
                    setValues((prev) => ({
                      ...prev,
                      [v.name]: e.target.value,
                    }))
                  }
                  required
                />
              )}
            </div>
          ))}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="snippet-vars-form">
            Run Command
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
