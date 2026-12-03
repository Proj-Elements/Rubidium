"use client";

import { Chip } from "@heroui/react";
import type { Delivery, TaskStatus } from "@/lib/types";
import { useTranslations } from "./locale-provider";

const TASK_STATUS_COLOR: Record<TaskStatus, "success" | "warning" | "default"> = {
  active: "success",
  paused: "warning",
  completed: "default",
  archived: "default",
};

export function TaskStatusChip({ status }: { status: TaskStatus }) {
  const { t } = useTranslations();
  return (
    <Chip color={TASK_STATUS_COLOR[status]} size="sm" variant="soft">
      <span
        aria-hidden="true"
        className={`size-1.5 rounded-full ${
          status === "active"
            ? "bg-success"
            : status === "paused"
              ? "bg-warning"
              : "bg-muted"
        }`}
      />
      <Chip.Label>{t(`taskStatus.${status}`)}</Chip.Label>
    </Chip>
  );
}

export function DeliveryStatusChip({ delivery }: { delivery: Pick<Delivery, "status" | "attempts" | "manualOnly"> }) {
  const { t } = useTranslations();

  if (delivery.status === "pending" && delivery.manualOnly) {
    return (
      <Chip color="danger" size="sm" variant="soft">
        <span aria-hidden="true" className="bg-danger size-1.5 rounded-full" />
        <Chip.Label>{t("deliveryStatus.needsAttention")}</Chip.Label>
      </Chip>
    );
  }

  if (delivery.status === "pending" && delivery.attempts > 0) {
    return (
      <Chip color="warning" size="sm" variant="soft">
        <span aria-hidden="true" className="bg-warning size-1.5 rounded-full" />
        <Chip.Label>{t("deliveryStatus.retrying")}</Chip.Label>
      </Chip>
    );
  }

  const colorMap: Record<Delivery["status"], "default" | "accent" | "success" | "warning" | "danger"> = {
    pending: "accent",
    sending: "accent",
    sent: "success",
    cancelled: "default",
    expired: "danger",
  };

  const dotMap: Record<Delivery["status"], string> = {
    pending: "bg-accent",
    sending: "bg-accent",
    sent: "bg-success",
    cancelled: "bg-muted",
    expired: "bg-danger",
  };

  return (
    <Chip color={colorMap[delivery.status]} size="sm" variant="soft">
      <span aria-hidden="true" className={`size-1.5 rounded-full ${dotMap[delivery.status]}`} />
      <Chip.Label>{t(`deliveryStatus.${delivery.status}`)}</Chip.Label>
    </Chip>
  );
}
