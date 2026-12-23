import { beforeEach, describe, expect, it, vi } from "vitest";

const fromMock = vi.hoisted(() => vi.fn());

vi.mock("@/app/providers/supabase/client", () => ({
  supabase: { from: fromMock },
}));

import { listNotifications } from "@/features/pemberitahuan/service";

type QueryResult = { data: unknown[]; error: null; count?: number | null };

function makeQuery(result: QueryResult) {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    order: vi.fn(() => query),
    range: vi.fn(() => query),
    is: vi.fn(() => query),
    ...result,
  };
  return query;
}

describe("Notification list pagination", () => {
  beforeEach(() => {
    fromMock.mockReset();
  });

  it("uses a bounded database range and exact total only when requested", async () => {
    const rowsQuery = makeQuery({ data: [], error: null, count: 27 });
    const unreadQuery = makeQuery({ data: [], error: null, count: 4 });
    fromMock.mockReturnValueOnce(rowsQuery).mockReturnValueOnce(unreadQuery);

    await expect(listNotifications("usaha-1", "admin-1", 10, 3, true)).resolves.toEqual({
      items: [],
      totalCount: 27,
      unreadCount: 4,
    });

    expect(fromMock).toHaveBeenNthCalledWith(1, "pemberitahuan");
    expect(rowsQuery.select).toHaveBeenCalledWith(
      expect.stringContaining("pemberitahuan_id"),
      { count: "exact" },
    );
    expect(rowsQuery.range).toHaveBeenCalledWith(20, 29);
    expect(rowsQuery.order).toHaveBeenCalledWith("created_at", { ascending: false });
    expect(unreadQuery.is).toHaveBeenCalledWith("dibaca_at", null);
  });

  it("keeps dashboard's limited read lightweight without requesting a total count", async () => {
    const rowsQuery = makeQuery({ data: [], error: null, count: null });
    const unreadQuery = makeQuery({ data: [], error: null, count: 0 });
    fromMock.mockReturnValueOnce(rowsQuery).mockReturnValueOnce(unreadQuery);

    await expect(listNotifications("usaha-1", "admin-1", 8)).resolves.toMatchObject({
      items: [],
      totalCount: 0,
      unreadCount: 0,
    });

    expect(rowsQuery.select).toHaveBeenCalledWith(expect.stringContaining("pemberitahuan_id"), undefined);
    expect(rowsQuery.range).toHaveBeenCalledWith(0, 7);
  });
});
