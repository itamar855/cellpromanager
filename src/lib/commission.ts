import { supabase } from "@/integrations/supabase/client";

/**
 * Comissão de vendas de celulares — faixas mensais por vendedora(or).
 *
 * A faixa é definida pela QUANTIDADE de celulares vendidos pela pessoa no mês
 * e o percentual da faixa vale sobre o LUCRO de TODAS as vendas de celular dela
 * naquele mês (não só das vendas acima do limite da faixa).
 *
 *   < 5 celulares  → 0%
 *   5  a 74        → 10%
 *   75 a 84        → 12%
 *   85 ou mais     → 14%
 *
 * Vale para todos que vendem (inclusive admin). Comissão de técnicos sobre
 * serviços (35% do lucro) é outra regra e não passa por aqui.
 */
export const COMMISSION_TIERS = [
  { min: 85, percent: 14 },
  { min: 75, percent: 12 },
  { min: 5, percent: 10 },
  { min: 0, percent: 0 },
] as const;

export function commissionPercentForCount(count: number): number {
  for (const t of COMMISSION_TIERS) if (count >= t.min) return t.percent;
  return 0;
}

/** Quantos celulares faltam para a próxima faixa (null se já está na última). */
export function nextTier(count: number): { min: number; percent: number; missing: number } | null {
  const ascending = [...COMMISSION_TIERS].reverse();
  const next = ascending.find(t => t.min > count);
  return next ? { min: next.min, percent: next.percent, missing: next.min - count } : null;
}

export type CommissionSale = {
  id: string;
  seller: string; // seller_id ?? created_by
  createdAt: string; // ISO
  profit: number; // sale_price - cost_price
  storeId?: string | null;
};

/** Chave do mês (YYYY-MM) no fuso do navegador, que é o do uso diário da loja. */
export function monthKey(date: string | Date): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export type SellerMonth = {
  seller: string;
  month: string;
  count: number;
  percent: number;
  profit: number;
  /** Comissão do mês: lucro total × percentual, nunca negativa. */
  commission: number;
};

export type CommissionResult = {
  /** Comissão atribuída a cada venda (lucro da venda × % da faixa do mês; 0 se o mês não rendeu comissão). */
  bySale: Map<string, { percent: number; value: number }>;
  bySellerMonth: Map<string, SellerMonth>; // chave `${seller}|${month}`
};

export const sellerMonthKey = (seller: string, month: string) => `${seller}|${month}`;

/** `sales` precisa conter TODAS as vendas do mês de cada vendedor, de todas as lojas. */
export function computeCommissions(sales: CommissionSale[]): CommissionResult {
  const groups = new Map<string, CommissionSale[]>();
  for (const s of sales) {
    const k = sellerMonthKey(s.seller, monthKey(s.createdAt));
    const g = groups.get(k);
    if (g) g.push(s); else groups.set(k, [s]);
  }

  const bySale: CommissionResult["bySale"] = new Map();
  const bySellerMonth: CommissionResult["bySellerMonth"] = new Map();

  groups.forEach((group, k) => {
    const [seller, month] = k.split("|");
    const count = group.length;
    const percent = commissionPercentForCount(count);
    const profit = group.reduce((acc, s) => acc + s.profit, 0);
    const commission = Math.max(0, (profit * percent) / 100);
    bySellerMonth.set(k, { seller, month, count, percent, profit, commission });
    // Mês sem lucro total não paga nada: nenhuma venda individual mostra comissão
    for (const s of group) bySale.set(s.id, { percent, value: commission > 0 ? (s.profit * percent) / 100 : 0 });
  });

  return { bySale, bySellerMonth };
}

type SaleRow = { id: string; product_id: string; sale_price: number; created_at: string; created_by: string; seller_id: string | null; store_id: string };

/** Lê todas as vendas (paginado, o Supabase corta em 1000 linhas) e o custo dos aparelhos. */
export async function fetchCommissionSales(fromIso?: string, toIso?: string): Promise<CommissionSale[]> {
  const PAGE = 1000;
  const rows: SaleRow[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = supabase
      .from("sales")
      .select("id, product_id, sale_price, created_at, created_by, seller_id, store_id")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (fromIso) q = q.gte("created_at", fromIso);
    if (toIso) q = q.lte("created_at", toIso);
    const { data, error } = await q;
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }

  const costs = new Map<string, number>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("products")
      .select("id, cost_price")
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    (data ?? []).forEach(p => costs.set(p.id, Number(p.cost_price || 0)));
    if (!data || data.length < PAGE) break;
  }

  return rows.map(s => ({
    id: s.id,
    seller: s.seller_id ?? s.created_by,
    createdAt: s.created_at,
    profit: Number(s.sale_price) - (costs.get(s.product_id) ?? 0),
    storeId: s.store_id,
  }));
}

/** Primeiro instante do mês de `d` e último do mês de `d`, em ISO. */
export function monthBounds(d: Date): { start: string; end: string } {
  return {
    start: new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0).toISOString(),
    end: new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999).toISOString(),
  };
}
