import { useState } from "react";
import { Lock } from "lucide-react";
import { toast } from "sonner";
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
import { setupMasterPassword, unlockVault } from "@/services/vault";

interface VaultLockModalProps {
  open: boolean;
  initialized: boolean;
  onUnlocked: () => void;
}

export function VaultLockModal({
  open,
  initialized,
  onUnlocked,
}: VaultLockModalProps) {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!initialized && password !== confirmPassword) {
      toast.error("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      if (initialized) {
        await unlockVault(password);
        toast.success("Vault unlocked.");
      } else {
        await setupMasterPassword(password);
        toast.success("Master password configured.");
      }
      setPassword("");
      setConfirmPassword("");
      onUnlocked();
    } catch (err) {
      toast.error(String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open}>
      <DialogContent
        className="sm:max-w-[420px]"
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Lock className="size-4" />
            {initialized ? "Unlock TermNox Vault" : "Create Master Password"}
          </DialogTitle>
          <DialogDescription>
            {initialized
              ? "Enter your master password to decrypt hosts and snippets."
              : "Set a master password (minimum 6 characters) to encrypt your local vault with Argon2id + AES-256-GCM."}
          </DialogDescription>
        </DialogHeader>
        <form id="vault-lock-form" className="grid gap-3 py-2" onSubmit={handleSubmit}>
          <div className="grid gap-1.5">
            <Label htmlFor="master-password">Master Password</Label>
            <Input
              id="master-password"
              type="password"
              autoFocus
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          {!initialized && (
            <div className="grid gap-1.5">
              <Label htmlFor="confirm-master-password">
                Confirm Master Password
              </Label>
              <Input
                id="confirm-master-password"
                type="password"
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
              />
            </div>
          )}
        </form>
        <DialogFooter>
          <Button type="submit" form="vault-lock-form" disabled={submitting}>
            {submitting
              ? "Decrypting..."
              : initialized
                ? "Unlock Vault"
                : "Set Master Password"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
