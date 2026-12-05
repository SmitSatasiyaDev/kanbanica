import { describe, expect, it, vi } from "vitest";
import { customFieldValue } from "@/db/schema";
import { insertCustomFieldValues } from "@/lib/services/custom-field-service";

function fakeTx() {
  const values = vi.fn().mockResolvedValue(undefined);
  const insert = vi.fn(() => ({ values }));
  return { tx: { insert } as never, insert, values };
}

describe("insertCustomFieldValues", () => {
  it("writes nothing for no values", async () => {
    const { tx, insert } = fakeTx();
    await insertCustomFieldValues(tx, "t1", []);
    expect(insert).not.toHaveBeenCalled();
  });

  it("inserts one custom_field_value row per value in one statement", async () => {
    const { tx, insert, values } = fakeTx();
    await insertCustomFieldValues(tx, "t1", [
      { fieldId: "f1", value: "high" },
      { fieldId: "f2", value: null },
    ]);
    expect(insert).toHaveBeenCalledExactlyOnceWith(customFieldValue);
    expect(values).toHaveBeenCalledExactlyOnceWith([
      { id: expect.any(String), taskId: "t1", fieldId: "f1", value: "high" },
      { id: expect.any(String), taskId: "t1", fieldId: "f2", value: null },
    ]);
    const ids = values.mock.calls[0][0].map((row: { id: string }) => row.id);
    expect(new Set(ids).size).toBe(2);
  });
});
