import { DomainError } from "../errors";

export function likePattern(value: string): string {
  return `%${value.replace(/[\\%_]/g, "\\$&")}%`;
}

export function checkRevision(actual: number, expected?: number): void {
  if (expected !== undefined && actual !== expected) throw new DomainError("内容已在其他页面修改，请刷新后重新编辑", 409);
}
