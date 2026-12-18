import { describe, it, expect, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { commissionPercentForCount, computeCommissions, nextTier, type CommissionSale } from "./commission";

describe("commissionPercentForCount", () => {
  it.each([
    [0, 0], [4, 0], [5, 10], [74, 10], [75, 12], [84, 12], [85, 14], [200, 14],
  ])("%i celulares → %i%%", (count, pct) => {
    expect(commissionPercentForCount(count)).toBe(pct);
  });
});

describe("nextTier", () => {
  it("indica quantos faltam", () => {
    expect(nextTier(3)).toEqual({ min: 5, percent: 10, missing: 2 });
    expect(nextTier(74)).toEqual({ min: 75, percent: 12, missing: 1 });
    expect(nextTier(84)).toEqual({ min: 85, percent: 14, missing: 1 });
    expect(nextTier(85)).toBeNull();
  });
});

const mk = (n: number, seller: string, month: string, profit: number, prefix = seller): CommissionSale[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}-${month}-${i}`, seller, createdAt: `${month}-15T12:00:00`, profit }));

describe("computeCommissions", () => {
  it("abaixo de 5 celulares não há comissão", () => {
    const r = computeCommissions(mk(4, "ana", "2026-11", 500));
    expect(r.bySellerMonth.get("ana|2026-11")!.commission).toBe(0);
  });

  it("a faixa vale sobre o lucro de TODAS as vendas do mês", () => {
    const r = computeCommissions(mk(75, "ana", "2026-11", 100));
    const m = r.bySellerMonth.get("ana|2026-11")!;
    expect(m.percent).toBe(12);
    expect(m.commission).toBeCloseTo(75 * 100 * 0.12);
    expect(r.bySale.get("ana-2026-11-0")!.value).toBeCloseTo(12);
  });

  it("85 ou mais → 14%", () => {
    const m = computeCommissions(mk(85, "ana", "2026-11", 100)).bySellerMonth.get("ana|2026-11")!;
    expect(m.commission).toBeCloseTo(85 * 100 * 0.14);
  });

  it("separa por vendedora e por mês", () => {
    const r = computeCommissions([...mk(5, "ana", "2026-10", 100), ...mk(4, "ana", "2026-11", 100), ...mk(5, "bia", "2026-11", 200)]);
    expect(r.bySellerMonth.get("ana|2026-10")!.percent).toBe(10);
    expect(r.bySellerMonth.get("ana|2026-11")!.percent).toBe(0);
    expect(r.bySellerMonth.get("bia|2026-11")!.commission).toBeCloseTo(100);
  });

  it("lucro mensal negativo não gera comissão negativa", () => {
    const m = computeCommissions(mk(5, "ana", "2026-11", -50)).bySellerMonth.get("ana|2026-11")!;
    expect(m.commission).toBe(0);
  });

  it("mês com lucro total negativo não mostra comissão em nenhuma venda", () => {
    const r = computeCommissions([...mk(4, "ana", "2026-11", 100), ...mk(1, "ana", "2026-11", -1000, "perda")]);
    expect(r.bySellerMonth.get("ana|2026-11")!.commission).toBe(0);
    expect(r.bySale.get("ana-2026-11-0")!.value).toBe(0);
  });
});
