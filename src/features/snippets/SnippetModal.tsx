import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { SnippetInput, SnippetRecord } from "@/types/snippet";

interface SnippetModalProps {
  open: boolean;
  initialSnippet: SnippetRecord | null;
  onClose: () => void;
  onSave: (input: SnippetInput) => Promise<void>;
}

export function SnippetModal({
  open,
  initialSnippet,
  onClose,
  onSave,
}: SnippetModalProps) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState("General");
  const [command, setCommand] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (initialSnippet) {
      setName(initialSnippet.name);
      setCategory(initialSnippet.category || "General");
      setCommand(initialSnippet.command);
    } else {
      setName("");
      setCategory("General");
      setCommand("");
    }
  }, [open, initialSnippet]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onSave({
        id: initialSnippet?.id,
        name: name.trim(),
        category: category.trim() || "General",
        command: command.trim(),
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>
            {initialSnippet ? "Edit Snippet" : "New Snippet"}
          </DialogTitle>
        </DialogHeader>
        <form
          id="snippet-form"
          className="grid gap-4 py-2"
          onSubmit={handleSubmit}
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="snippet-name">Name</Label>
              <Input
                id="snippet-name"
                placeholder="Disk Usage"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="snippet-category">Category</Label>
              <Input
                id="snippet-category"
                placeholder="System"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="snippet-command">Command</Label>
            <Textarea
              id="snippet-command"
              className="font-mono text-xs"
              rows={4}
              placeholder="df -h"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              required
            />
          </div>
        </form>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={submitting}
          >
            Cancel
          </Button>
          <Button type="submit" form="snippet-form" disabled={submitting}>
            {submitting
              ? "Saving..."
              : initialSnippet
                ? "Save Changes"
                : "Create Snippet"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
