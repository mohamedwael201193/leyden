import type { Payment, Status } from '@leyden/pay';
import { useQuery } from '@tanstack/react-query';

import { provider } from './config';

export const useStatus = () => useQuery<Status>({ queryKey: ['status'], queryFn: () => provider.status(), refetchInterval: 12_000, retry: 2 });
export const useLatest = (limit = 20) => useQuery<Payment[]>({ queryKey: ['latest', limit], queryFn: () => provider.latest(limit), refetchInterval: 12_000, retry: 2 });

export const stepOf = (p: Payment, name: string) => p.steps.find((s) => s.name === name);
export const paidMs = (p: Payment) => {
  const a = stepOf(p, 'locked')?.at;
  const b = stepOf(p, 'shop_paid')?.at;
  return a && b ? (b - a) * 1000 : null;
};
