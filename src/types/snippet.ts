export interface SnippetRecord {
  id: string;
  name: string;
  command: string;
  category: string;
  createdAt: number;
  updatedAt: number;
}

export interface SnippetInput {
  id?: string;
  name: string;
  command: string;
  category: string;
}
