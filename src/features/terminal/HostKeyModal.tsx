import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { HostKeyPromptPayload } from "@/types/ssh";

interface HostKeyModalProps {
  prompt: HostKeyPromptPayload | null;
  onRespond: (trust: boolean) => void;
}

export function HostKeyModal({ prompt, onRespond }: HostKeyModalProps) {
  const isMismatch = prompt?.status === "mismatch";

  return (
    <Dialog
      open={Boolean(prompt)}
      onOpenChange={(isOpen) => !isOpen && onRespond(false)}
    >
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldAlert
              className={`size-4 ${isMismatch ? "text-destructive" : "text-primary"}`}
            />
            {isMismatch
              ? "WARNING: Remote Host Key Changed"
              : "Verify SSH Host Key"}
          </DialogTitle>
          <DialogDescription>
            {isMismatch
              ? `The host key for ${prompt?.hostKey} does not match the previously trusted fingerprint. This could indicate a Man-in-the-Middle attack or a server key rotation.`
              : `The authenticity of host ${prompt?.hostKey} cannot be established yet.`}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2 py-2 text-xs">
          <div className="border bg-muted p-3 font-mono break-all">
            <div className="text-muted-foreground mb-1">
              Presented Fingerprint:
            </div>
            <div>{prompt?.fingerprint}</div>
          </div>
          {isMismatch && prompt?.previousFingerprint && (
            <div className="border bg-muted p-3 font-mono break-all">
              <div className="text-muted-foreground mb-1">
                Previously Trusted Fingerprint:
              </div>
              <div>{prompt.previousFingerprint}</div>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onRespond(false)}
          >
            Reject
          </Button>
          <Button
            type="button"
            variant={isMismatch ? "destructive" : "default"}
            onClick={() => onRespond(true)}
          >
            {isMismatch ? "Update & Connect" : "Trust & Connect"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
