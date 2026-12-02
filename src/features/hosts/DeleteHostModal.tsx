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
import type { HostRecord } from "@/types/host";

interface DeleteHostModalProps {
  host: HostRecord | null;
  onClose: () => void;
  onConfirm: (id: string) => Promise<void>;
}

export function DeleteHostModal({
  host,
  onClose,
  onConfirm,
}: DeleteHostModalProps) {
  const [deleting, setDeleting] = useState(false);

  const handleDelete = async () => {
    if (!host) return;
    setDeleting(true);
    try {
      await onConfirm(host.id);
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Dialog open={Boolean(host)} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete Host</DialogTitle>
          <DialogDescription>
            Remove <strong>{host?.label}</strong> ({host?.username}@
            {host?.hostname}) from the vault?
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
