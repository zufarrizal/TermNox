import { useMemo } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowUpDown, MoreHorizontal, Play } from "lucide-react";
import { DataTable } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { SnippetRecord } from "@/types/snippet";

interface SnippetsViewProps {
  snippets: SnippetRecord[];
  loading: boolean;
  onRun: (snippet: SnippetRecord) => void;
  onEdit: (snippet: SnippetRecord) => void;
  onDelete: (snippet: SnippetRecord) => void;
}

export function SnippetsView({
  snippets,
  loading,
  onRun,
  onEdit,
  onDelete,
}: SnippetsViewProps) {
  const columns = useMemo<ColumnDef<SnippetRecord>[]>(
    () => [
      {
        id: "select",
        header: ({ table }) => (
          <Checkbox
            checked={
              table.getIsAllPageRowsSelected() ||
              (table.getIsSomePageRowsSelected() && "indeterminate")
            }
            onCheckedChange={(value) =>
              table.toggleAllPageRowsSelected(!!value)
            }
            aria-label="Select all"
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(!!value)}
            aria-label="Select row"
          />
        ),
        enableSorting: false,
        enableHiding: false,
      },
      {
        accessorKey: "name",
        header: ({ column }) => (
          <Button
            variant="ghost"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Name
            <ArrowUpDown className="ml-2 size-4" />
          </Button>
        ),
        cell: ({ row }) => (
          <span className="font-medium">{row.original.name}</span>
        ),
      },
      {
        accessorKey: "category",
        header: ({ column }) => (
          <Button
            variant="ghost"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Category
            <ArrowUpDown className="ml-2 size-4" />
          </Button>
        ),
        cell: ({ row }) => (
          <Badge variant="secondary">
            {row.original.category || "General"}
          </Badge>
        ),
      },
      {
        accessorKey: "command",
        header: "Command",
        cell: ({ row }) => (
          <span className="font-mono text-xs">{row.original.command}</span>
        ),
      },
      {
        id: "actions",
        enableHiding: false,
        header: () => <div className="text-right">Actions</div>,
        cell: ({ row }) => {
          const snippet = row.original;
          return (
            <div className="flex items-center justify-end gap-1.5">
              <Button size="sm" onClick={() => onRun(snippet)}>
                <Play className="size-3.5" />
                Run
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" className="size-8 p-0">
                    <span className="sr-only">Open menu</span>
                    <MoreHorizontal className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>Snippet Actions</DropdownMenuLabel>
                  <DropdownMenuItem onClick={() => onRun(snippet)}>
                    Run in Terminal
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onEdit(snippet)}>
                    Edit Snippet
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => onDelete(snippet)}
                  >
                    Delete Snippet
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        },
      },
    ],
    [onRun, onEdit, onDelete]
  );

  return (
    <DataTable
      columns={columns}
      data={snippets}
      searchPlaceholder="Search snippet name, category, or command..."
      emptyMessage={
        loading
          ? "Loading snippets..."
          : "No snippets saved. Click 'New Snippet' to create one."
      }
    />
  );
}
