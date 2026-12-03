"use client";

import { createContext, useContext } from "react";
import type { Task } from "@/lib/types";

export interface WorkspaceContextValue {
  openNewReminder: () => void;
  openEditReminder: (task: Task) => void;
  openDuplicateReminder: (task: Task) => void;
  openReminderDetails: (task: Task) => void;
  openCommandPalette: () => void;
  refreshWorkspace: () => void;
  notifyChange: () => void;
}

export const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error("useWorkspace must be used within Workspace");
  return context;
}
