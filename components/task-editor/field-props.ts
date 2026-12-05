import type { TaskFormDraft } from "@/lib/task-draft";

export interface DraftFieldsProps {
  draft: TaskFormDraft;
  onChange: (patch: Partial<TaskFormDraft>) => void;
}
