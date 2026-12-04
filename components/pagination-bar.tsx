"use client";

import { Button, Input, Pagination } from "@heroui/react";
import { useState, type FormEvent } from "react";
import { Glyph } from "./icons";
import { useTranslations } from "./locale-provider";

export function PaginationBar({
  page,
  pageSize,
  total,
  onPageChange,
  label,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (nextPage: number) => void;
  label?: string;
}) {
  const { t } = useTranslations();
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const [jumpValue, setJumpValue] = useState("");

  if (total <= pageSize && page === 1) {
    return null;
  }

  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);

  const pages: Array<number | "ellipsis-left" | "ellipsis-right"> = [];
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i += 1) pages.push(i);
  } else {
    pages.push(1);
    if (page > 3) pages.push("ellipsis-left");
    for (let i = Math.max(2, page - 1); i <= Math.min(totalPages - 1, page + 1); i += 1) {
      pages.push(i);
    }
    if (page < totalPages - 2) pages.push("ellipsis-right");
    pages.push(totalPages);
  }

  function handleJump(event: FormEvent) {
    event.preventDefault();
    const target = Number(jumpValue);
    if (!Number.isSafeInteger(target) || target < 1 || target > totalPages) return;
    onPageChange(target);
    setJumpValue("");
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
      <Pagination aria-label={label ?? t("records.listPagination")} className="w-full justify-between">
        <Pagination.Summary className="text-muted text-xs tabular-nums">
          {t("records.summary", { start, end, total })}
        </Pagination.Summary>

        <div className="flex flex-wrap items-center gap-2">
          <Pagination.Content>
            <Pagination.Item>
              <Pagination.Previous
                aria-label={t("records.previous")}
                isDisabled={page <= 1}
                onPress={() => onPageChange(Math.max(1, page - 1))}
              >
                <Glyph name="chevronLeft" size={14} />
              </Pagination.Previous>
            </Pagination.Item>

            {pages.map((entry) =>
              typeof entry === "number" ? (
                <Pagination.Item key={entry}>
                  <Pagination.Link
                    isActive={entry === page}
                    onPress={() => onPageChange(entry)}
                  >
                    {entry}
                  </Pagination.Link>
                </Pagination.Item>
              ) : (
                <Pagination.Item key={entry}>
                  <Pagination.Ellipsis />
                </Pagination.Item>
              ),
            )}

            <Pagination.Item>
              <Pagination.Next
                aria-label={t("records.next")}
                isDisabled={page >= totalPages}
                onPress={() => onPageChange(Math.min(totalPages, page + 1))}
              >
                <Glyph name="chevronRight" size={14} />
              </Pagination.Next>
            </Pagination.Item>
          </Pagination.Content>

          {totalPages > 5 && (
            <form className="flex items-center gap-1.5" onSubmit={handleJump}>
              <Input
                aria-label={t("records.pageNumber")}
                className="h-8 w-16 text-center text-xs"
                inputMode="numeric"
                placeholder={String(page)}
                value={jumpValue}
                variant="secondary"
                onChange={(e) => setJumpValue(e.target.value)}
              />
              <Button size="sm" type="submit" variant="outline">
                {t("records.go")}
              </Button>
            </form>
          )}
        </div>
      </Pagination>
    </div>
  );
}
