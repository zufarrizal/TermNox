import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { SnippetRecord } from "@/types/snippet";

interface DeleteSnippetModalProps {
  snippet: SnippetRecord | null;
  onClose: () => void;
  onConfirm: (id: string) => Promise<void>;
}

export function DeleteSnippetModal({
  snippet,
  onClose,
  onConfirm,
}: DeleteSnippetModalProps) {
  const [deleting, setDeleting] = useState(false);

  const handleDelete = async () => {
    if (!snippet) return;
    setDeleting(true);
    try {
      await onConfirm(snippet.id);
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Dialog
      open={Boolean(snippet)}
      onOpenChange={(isOpen) => !isOpen && onClose()}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete Snippet</DialogTitle>
          <DialogDescription>
            Delete snippet <strong>{snippet?.name}</strong>?
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={deleting}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={handleDelete}
            disabled={deleting}
          >
            {deleting ? "Deleting..." : "Delete"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
