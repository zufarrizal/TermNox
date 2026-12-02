import { invoke } from "@tauri-apps/api/core";
import type { SnippetInput, SnippetRecord } from "../types/snippet";

export async function listSnippets(): Promise<SnippetRecord[]> {
  return invoke<SnippetRecord[]>("list_snippets");
}

export async function saveSnippet(input: SnippetInput): Promise<SnippetRecord> {
  return invoke<SnippetRecord>("save_snippet", { input });
}

export async function deleteSnippet(id: string): Promise<void> {
  return invoke<void>("delete_snippet", { id });
}
