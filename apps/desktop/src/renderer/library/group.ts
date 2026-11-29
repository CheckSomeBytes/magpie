import type { LibraryItem } from '../../shared/ipc';

export interface DayGroup {
  key: string;
  label: string;
  items: LibraryItem[];
}

const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();

/** Bucket for a capture: "Today", "Yesterday", "This week", then the month. */
export function bucket(d: Date, now = new Date()): { key: string; label: string } {
  const days = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
  if (days <= 0) return { key: 'today', label: 'Today' };
  if (days === 1) return { key: 'yesterday', label: 'Yesterday' };
  if (days < 7) return { key: 'week', label: 'This week' };
  const sameYear = d.getFullYear() === now.getFullYear();
  return {
    key: `${d.getFullYear()}-${d.getMonth()}`,
    label: d.toLocaleDateString('en-US', { month: 'long', ...(sameYear ? {} : { year: 'numeric' }) }),
  };
}

/** Kept for callers that label a single day. */
export function dayLabel(d: Date, now = new Date()): string {
  return bucket(d, now).label;
}

/** Items arrive pre-sorted; consecutive items in the same bucket share a group. */
export function groupByDay(items: LibraryItem[], _sort: 'newest' | 'oldest', now = new Date()): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const item of items) {
    const b = bucket(new Date(item.createdAt), now);
    const last = groups[groups.length - 1];
    if (last && last.key === b.key) last.items.push(item);
    else groups.push({ ...b, items: [item] });
  }
  return groups;
}
